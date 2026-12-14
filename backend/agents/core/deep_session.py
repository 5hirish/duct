"""The ``deepagents`` session shape every session runner shares.

Insights and content are the same kind of thing: a deep agent with a durable
thread, driven turn by turn from a chat queue, that can park on a question,
take a message mid-turn, compact once when the provider says the request is
too long, and resume tomorrow where it stopped. The first runner (insights)
wrote that loop; the second (content) copied it. This is the extraction on
the second consumer, per the ports rule — the third copy is how the
twenty-three ``_utcnow()`` definitions started.

Two pieces, kept separate because they answer different questions:

* ``build_deep_session_agent`` / ``build_session_agent`` — **assembly**, on
  the ``deepagents`` rung and the plain ``create_agent`` rung. The middleware
  stack (``session_middleware``, one list for both), the runaway guards, the
  fallback chain and the checkpointer, in the order the harness needs them;
  the virtual filesystem on the deep rung only. A runner supplies what is
  *its own*: tools, sub-agents, the system prompt, and its ``RunLimits``.
* ``DeepSession`` — **the loop.** One object per live session: opening turn
  or resume, pauses, steers, compaction, the chat loop, and the failure
  posture (one bad turn is a row, not the end). A runner plugs in what is
  *its own* through hooks: what an artifact means, what the finish event
  carries, what to do after a turn (content nudges), what to do on a resume
  with no checkpoint (content re-primes).

Deliberately not an ``AgentHarness`` interface (``agents/core/ports``): both
runners are on the same harness, so this is a shared implementation, not an
abstraction over harnesses. The harness stays harness-shaped in here.

**The rung is chosen; the middleware is not.** Both builders mount the same
``session_middleware`` list plus provider prompt caching. The audit was a bare
``create_agent`` from 2026-08-16 to 2026-09-27: its ``RunLimits`` were declared
and never enforced and Anthropic never cached its prefix, all tests green.
``tests/test_agent_assembly.py`` now fails a graph built anywhere else; a
bounded one-shot pass (the two enrichment modules) is listed there and must
still pass ``prompt_caching_middleware()``.

Input typed during a turn is steered or queued, never refused: a harness that
can hand the model a message at its next call sets ``steer_queue`` (insights
and content, via ``SteerMiddleware``); the rest fall back to ``chat_queue``. The
route decides; the runner reports ``user_input_consumed`` when it dequeues so
the client can drop the "queued" mark. There is no 409 for a busy session.
"""

from __future__ import annotations

import asyncio
import json
import logging
import time
from collections.abc import Awaitable, Callable, Iterable
from dataclasses import dataclass
from datetime import date
from typing import Any

from deepagents import FilesystemMiddleware, create_deep_agent
from deepagents.backends import CompositeBackend, StateBackend
from deepagents.middleware.patch_tool_calls import PatchToolCallsMiddleware
from langchain.agents import create_agent
from langchain.agents.middleware import (
    AgentMiddleware,
    ClearToolUsesEdit,
    ContextEditingMiddleware,
    ModelCallLimitMiddleware,
    ModelFallbackMiddleware,
    TodoListMiddleware,
    ToolCallLimitMiddleware,
    ToolErrorMiddleware,
)
from langchain_core.messages import HumanMessage, ToolMessage
from langgraph.types import Command
from langgraph.errors import GraphBubbleUp

from agents.core.answer_check import is_check_note
from agents.core.checkpoint import get_checkpointer
from agents.core.decisions import NEWS_WAKE, WAKE_FOR_DECISION, take_decision_notice
from agents.core.deferred_tools import LOAD_TOOLS
from agents.core.device import FOLDERS_ROOT
from agents.core.dials import NextRun, Rebuilt, take_next_run
from agents.core.errors import ErrorCode, classify_error, error_payload, is_retryable, safe_excerpt
from agents.core.events import AgentEvent, AgentStep, StepStatus, run_context
from agents.core.tool_calls import executing_tool_call
from agents.core.lc import (
    AnswerCheckMiddleware,
    PortableHistoryMiddleware,
    RefusalMiddleware,
    ReportedRetryMiddleware,
    SeenImagePruneMiddleware,
    TOOL_RESULT_IMAGE_PROVIDERS,
    ToolImagesInUserTurnMiddleware,
    SteerMiddleware,
    billed,
    chat_message_content,
    merge_chat_contents,
    compact_thread,
    drain_steers,
    live_pauses,
    prompt_caching_middleware,
    resolve_chat_model,
    stream_agent,
    usage_from_messages,
)
from agents.core.session import BaseAgentSession, take_client_id
from agents.core.turn import current_date_block, states_date
from agents.core.web_tools import PROVIDER_SEARCH
from agents.engines import Engine, resolve_fallback_models
from agents.models import ModelName, Provider, run_model_fields

logger = logging.getLogger(__name__)

EmitFn = Callable[[dict], Awaitable[None]]
Pauses = list[dict]

# The lowest summarization trigger deepagents will pick: its no-profile
# default, which is also 0.85 × a 200k window. A prune trigger must stay under
# it or the cheap pass silently never runs — see RunLimits.__post_init__ and
# tests/test_insights_middleware.py for the threshold relationship.
SUMMARIZATION_FLOOR_TOKENS = 170_000

# How much a prune clears at once, as a share of the trigger. LangChain's
# `ClearToolUsesEdit` with no `clear_at_least` clears every result older than
# `keep` on every call past the trigger: the one result that just aged out of
# the keep window is rewritten each call, so the cached prefix diverges there
# and the provider re-prefills the last `keep` results at write price on
# every call for the rest of the run. Clearing a quarter of the trigger at a
# time drops the count back under the trigger, and the prefix then holds
# until that much new context has accumulated.
PRUNE_BATCH_DIVISOR = 4

# The scratch-space verbs an agent gets, and the one it does not.
#
# `deepagents` mounts an `execute` tool alongside these — a shell. It is inert
# under `StateBackend` (which does not implement SandboxBackendProtocol), but
# "inert because of which backend happens to be configured" is not a
# guarantee: swapping in a sandbox backend later would silently hand every
# agent a shell. Naming the tools explicitly omits it from the dispatchable
# tool node entirely, which makes the isolation structural. `delete` is left
# out for the same reason of minimal surface — nothing needs it.
FILESYSTEM_TOOLS = ("ls", "read_file", "write_file", "edit_file", "glob", "grep")

# What one model call costs in LangGraph supersteps on this assembly. Every
# middleware hook is a node — deepagents' own stack plus the six mounted
# below — so measured against `build_deep_session_agent` with a fake model
# the minimum recursion_limit is 15 for 2 calls, 29 for 4, 50 for 7: a slope
# of 7. `tests/test_deep_session.py` pins that the derived budget admits
# every call the model-call guard allows; re-measure when the stack changes.
SUPERSTEPS_PER_MODEL_CALL = 7
# Headroom for the nodes around the final answer and the limit's own exit.
RECURSION_SLACK = 20

# Tools whose results the context pruner must never clear. A cleared
# AskUserQuestion answer reads as the user never having replied, and the
# agent asks again.
# And LoadTools' result is the guidance for a tool set the chat is still
# holding (agents/core/deferred_tools.py): cleared, the tools stay and the
# rules for using them go.
NEVER_PRUNED = ("AskUserQuestion", LOAD_TOOLS)


@dataclass(frozen=True)
class RunLimits:
    """Runaway guards for one deep agent, not budgets.

    The model and tool counts are what actually cost money: per *run* means
    one user turn, per *thread* the whole conversation, which is what makes
    them meaningful now that a thread survives a restart. ``recursion`` is
    LangGraph's superstep ceiling for the turn and is *derived* from the
    model-call guard: it was a hand-picked number once, and at 7 supersteps
    per call a "generous" 100 admitted 14 model calls — the graph error fired
    long before the guard that was meant to, and reached the browser as
    "Something went wrong".
    ``exit_behavior="end"`` on the model limit ends the turn with an AI
    message saying so; the tool limit refuses the offending call with an
    error the model can react to and lets the turn proceed.

    ``tool_result_prune_trigger`` / ``tool_results_kept`` drive the cheap
    context pass: prune old tool results before an LLM compaction is needed.
    """

    model_calls_per_run: int
    model_calls_per_thread: int
    tool_calls_per_run: int
    tool_calls_per_thread: int
    tool_result_prune_trigger: int
    tool_results_kept: int
    #: ``(tool name, calls per run)`` for a tool that costs real money per call
    #: — a video clip is dollars, not tokens — so a runaway loop meets its own
    #: ceiling long before the general tool guard. Refused calls come back to
    #: the model as errors it can read, and the turn goes on.
    per_tool_run_limits: tuple[tuple[str, int], ...] = ()
    #: Tokens one prune clears before it stops, so a prune buys several calls
    #: of a stable prefix (PRUNE_BATCH_DIVISOR). Derived from the trigger
    #: when left at 0.
    tool_results_clear_at_least: int = 0

    def __post_init__(self) -> None:
        if self.tool_results_clear_at_least == 0:
            object.__setattr__(
                self, "tool_results_clear_at_least",
                self.tool_result_prune_trigger // PRUNE_BATCH_DIVISOR,
            )
        if self.tool_results_clear_at_least >= self.tool_result_prune_trigger:
            raise ValueError(
                f"tool_results_clear_at_least ({self.tool_results_clear_at_least}) must stay "
                f"below tool_result_prune_trigger ({self.tool_result_prune_trigger})"
            )
        # Ordering here is by threshold, not by position: deepagents mounts
        # SummarizationMiddleware in its base stack and user middleware lands
        # after it, so summarization gets the request first and delegates
        # straight through below its trigger. Above the floor, pruning never
        # sees an untouched request and silently stops happening.
        if self.tool_result_prune_trigger >= SUMMARIZATION_FLOOR_TOKENS:
            raise ValueError(
                f"tool_result_prune_trigger ({self.tool_result_prune_trigger}) must stay "
                f"below deepagents' summarization floor ({SUMMARIZATION_FLOOR_TOKENS})"
            )
        if self.model_calls_per_run >= self.model_calls_per_thread:
            raise ValueError("a run's model-call limit must be below the thread's")
        if self.tool_calls_per_run >= self.tool_calls_per_thread:
            raise ValueError("a run's tool-call limit must be below the thread's")

    @property
    def recursion(self) -> int:
        """Supersteps that admit every model call the run guard allows."""
        return self.model_calls_per_run * SUPERSTEPS_PER_MODEL_CALL + RECURSION_SLACK


# ---------------------------------------------------------------------------
# Assembly
# ---------------------------------------------------------------------------


class _NoFallback(GraphBubbleUp):
    """Carries a failure past the fallback loop untouched: LangChain's loop
    re-raises a GraphBubbleUp without trying the next model."""

    def __init__(self, exc: BaseException) -> None:
        super().__init__(str(exc))
        self.exc = exc


def _another_model_could_serve(exc: BaseException) -> bool:
    return is_retryable(exc) or classify_error(exc) == ErrorCode.MODEL_NOT_FOUND


class ClassifiedFallbackMiddleware(ModelFallbackMiddleware):
    """Fall back only on a failure another model could survive.

    LangChain's `ModelFallbackMiddleware` falls back on every exception. A
    rejected key, a malformed request and a request past the context window
    were each sent again to the cheaper sibling, which failed the same way a
    minute later and billed for it; a 400 about a thinking block the primary
    emitted went to a model that never saw one. After `ReportedRetryMiddleware`
    has given up on a transient failure — a rate limit, an overload, an
    upstream error, a timeout, a network drop — another model is worth a try;
    for anything else the first answer is the answer. Rulebook gap 4.

    One non-transient failure also falls back: a model this credential cannot
    use (`model_not_found`). The step down is a different model, so it can
    succeed where the first never would; a ChatGPT plan whose catalogue lacks
    the picked Sol still has Luna.
    """

    def wrap_model_call(self, request, handler):
        def guarded(req):
            try:
                return handler(req)
            except GraphBubbleUp:
                raise
            except Exception as exc:
                if _another_model_could_serve(exc):
                    raise
                raise _NoFallback(exc) from exc

        try:
            return super().wrap_model_call(request, guarded)
        except _NoFallback as stop:
            raise stop.exc from None

    async def awrap_model_call(self, request, handler):
        async def guarded(req):
            try:
                return await handler(req)
            except GraphBubbleUp:
                raise
            except Exception as exc:
                if _another_model_could_serve(exc):
                    raise
                raise _NoFallback(exc) from exc

        try:
            return await super().awrap_model_call(request, guarded)
        except _NoFallback as stop:
            raise stop.exc from None


def fallback_chain(
    provider: Provider,
    model: ModelName | str,
    api_key: str,
    temperature: float = 1.0,
    *,
    thinking: str = "",
    cache_key: str = "",
) -> list[Any]:
    """The models to fall back to when ``model`` errors, as chat models.

    Provider outages and 429/529s end an autonomous run that may already have
    spent several minutes working. One same-provider step down keeps it alive
    on the key the caller supplied — see MODEL_FALLBACK in agents/models.py
    for why the chain is one step and never crosses a provider. Empty for a
    model at the bottom of its family or a raw OpenRouter slug, so the caller
    mounts no middleware at all rather than an empty one. ``cache_key`` is the
    thread's, the same one the primary carries: a fallen-back OpenAI loop
    without it rebuilt its prefix on every call.
    """
    return [
        resolve_chat_model(provider, name, api_key, temperature, thinking=thinking, cache_key=cache_key)
        for name in resolve_fallback_models(Engine.V1, provider, model)
    ]


def build_deep_session_agent(
    *,
    llm: Any,
    tools: list[Any],
    system_prompt: str,
    limits: RunLimits,
    subagents: list[Any] | None = None,
    session: BaseAgentSession | None = None,
    fallbacks: list[Any] | None = None,
    checkpointer: Any = None,
    prune_seen_images: bool = False,
    planning: bool = True,
    identity: str = "",
    provider: Provider | None = None,
    model: ModelName | str | None = None,
    device: Any = None,
    middleware: list[Any] | None = None,
) -> Any:
    """One deep agent, assembled the way every Duct session needs it.

    ``fallbacks`` is what ``fallback_chain`` returned, or nothing: a runner
    that was handed its model (a test's fake, a caller that already decided)
    passes none, because second-guessing an injected model here would fire
    real provider calls out of a fake-model test. ``prune_seen_images`` is
    for a runner whose tools hand the model pictures: the bytes leave the
    durable thread after the model call that looked at them.

    ``planning`` mounts ``write_todos``. Content keeps it: the checklist is
    the deliverable's own progress. Insights turns it off, measured: in a
    198-second brief, two of five model turns did nothing but rewrite the
    todo list, at 11 and 25 seconds each, and the workspace already shows
    every fetch and the verifier as steps derived from the tool traffic.

    ``identity`` and ``provider`` are how a final rate limit gets recorded
    against the credential that hit it (``agents/core/quota.py``), so the next
    run resolves to a tier that can actually serve. A runner that injected its
    own model passes neither: there is no credential of ours to attribute the
    limit to. ``provider`` and ``model`` are also what a thread begun on another
    provider is made readable for (``lc.portable_history``).

    ``middleware`` is what one runner adds for itself, built by this layer's
    factories (``task_brief_middleware``, ``deferred_tools``): a runner names
    what it wants and never imports the framework. It goes outermost, so what
    it changes about a model call holds for every retry and fallback inside.
    """
    # One backend for the whole agent. `create_deep_agent` defaults to its
    # own StateBackend when none is passed, which left the first runner with
    # two instances — one for FilesystemMiddleware and an internal one the
    # summarization middleware offloads evicted history to. Passing one makes
    # the offloaded transcript (`/conversation_history/*.md`) reachable by the
    # `read_file` tool this agent mounts. Still virtual: state, not disk.
    backend: Any = StateBackend()
    # ``device`` is the person's attached folders (agents/core/device_backend.py),
    # mounted under /folders/ beside the scratch space. Same tools, same
    # verbs: a path decides whether a read is graph state or their disk.
    if device is not None:
        backend = CompositeBackend(default=backend, routes={FOLDERS_ROOT: device})
    return create_deep_agent(
        model=llm,
        tools=tools,
        backend=backend,
        subagents=list(subagents or []),
        system_prompt=system_prompt,
        middleware=[
            # Planning is opt-in since deepagents 0.7, and per runner here —
            # see the docstring for which agent wants it and why.
            *(middleware or []),
            *([TodoListMiddleware()] if planning else []),
            # Explicit rather than default, to drop the shell tool — see
            # FILESYSTEM_TOOLS.
            FilesystemMiddleware(backend=backend, tools=list(FILESYSTEM_TOOLS)),
            *session_middleware(
                limits,
                session=session,
                fallbacks=fallbacks,
                prune_seen_images=prune_seen_images,
                identity=identity,
                provider=provider,
                model=model,
            ),
        ],
        # Continuity across turns, durable: the saver is opened once by the
        # app lifespan and follows DATABASE_URL; in-memory outside a server.
        checkpointer=checkpointer if checkpointer is not None else get_checkpointer(),
    )


def build_session_agent(
    *,
    llm: Any,
    tools: list[Any],
    system_prompt: str,
    limits: RunLimits,
    session: BaseAgentSession | None = None,
    fallbacks: list[Any] | None = None,
    checkpointer: Any = None,
    identity: str = "",
    provider: Provider | None = None,
    model: ModelName | str | None = None,
) -> Any:
    """The same session on the ``create_agent`` rung.

    For an agent that needs none of what ``deepagents`` adds (planning,
    sub-agents, the scratch filesystem) but is still a durable, multi-turn
    thread driven by ``DeepSession``: the audit. It gets the loop's whole
    middleware stack, not just a model and tools. It was a bare
    ``create_agent`` from 2026-08-16 to 09-27: no pruning, no call guards
    (its ``RunLimits``, added 09-06, were declared and never enforced), no
    fallback, no retry events, and no prompt caching, which
    ``create_deep_agent`` appends for its own graphs and ``create_agent`` does
    not. ``tests/test_agent_assembly.py`` keeps graphs from being built
    anywhere else.

    No automatic summarisation, unlike the deep rung: the pruning pass and
    ``DeepSession``'s one emergency compaction on a ``context_window`` refusal
    cover a thread whose long turn is the first one.
    """
    return create_agent(
        model=llm,
        tools=tools,
        system_prompt=system_prompt,
        middleware=[
            # A turn ended by Stop can leave a tool call with no result in
            # the thread, which every provider refuses on the next call.
            # ``create_deep_agent`` adds this for its own graphs.
            PatchToolCallsMiddleware(),
            *session_middleware(
                limits,
                session=session,
                fallbacks=fallbacks,
                identity=identity,
                provider=provider,
                model=model,
            ),
            *prompt_caching_middleware(),
        ],
        checkpointer=checkpointer if checkpointer is not None else get_checkpointer(),
    )


def tool_error_message(exc: Exception, request: Any) -> str:
    """A tool that raised, as a result the model can read and move past.

    Duct's tools return their failures as payloads, so a raise is a bug in a
    tool or a sub-agent that died, and it used to end the turn with
    "Something went wrong" — after minutes of fetching. The model gets the
    tool's name, the exception's type and the sanitised sentence, and the
    rule every payload already carries: say what you could not do, carry on,
    do not retry the same call. Never `str(exc)` whole: `safe_excerpt` drops
    URLs and key-shaped tokens.
    """
    name, args = "", {}
    try:
        name = request.tool_call["name"]
        args = request.tool_call.get("args") or {}
    except (AttributeError, KeyError, TypeError):
        pass
    if classify_error(exc) is ErrorCode.REFUSED:
        # A sub-agent whose model declined (``RefusalMiddleware``). It did no
        # work, which is not what "failed" says, and sending the same task
        # again gets the same answer.
        who = f"The {args.get(TASK_SUBAGENT_ARG)} sub-agent's model" if name == TASK_TOOL else f"The model behind {name or 'the tool'}"
        return (
            f"{who} declined this task and did none of it. Do that part yourself or reword the task, "
            "and if it stays undone say so plainly; do not send the same task again."
        )
    return (
        f"{name or 'The tool'} failed ({type(exc).__name__}): {safe_excerpt(exc)}. "
        "Say what you could not do and carry on; do not retry the same call."
    )


def tool_error_middleware() -> ToolErrorMiddleware:
    return ToolErrorMiddleware(on_error=tool_error_message)


class ToolCallBinder(AgentMiddleware):
    """Names the executing tool call to the tool body (agents/core/tool_calls).

    A writer keyed on the call id survives the one replay LangGraph makes:
    a run cut between the tool's commit and its checkpoint, continued from
    the checkpoint. The id is the one in the model's message, so the second
    execution carries the same one. LangChain's own route to it,
    ``InjectedToolCallId``, would put the id in every writer's schema and
    refuse the plain invocation the tool tests use; a context variable set
    here costs the tools nothing.
    """

    def wrap_tool_call(self, request, handler):
        with executing_tool_call(_tool_call_id(request)):
            return handler(request)

    async def awrap_tool_call(self, request, handler):
        with executing_tool_call(_tool_call_id(request)):
            return await handler(request)


class _TaskBrief(AgentMiddleware):
    """Adds to the task one named sub-agent is handed (``task_brief_middleware``)."""

    def __init__(self, subagent: str, brief: Callable[[], Awaitable[str]]) -> None:
        super().__init__()
        self._subagent = subagent
        self._brief = brief

    @property
    def name(self) -> str:
        # LangChain refuses two middlewares of one name, and an agent may
        # brief more than one of its sub-agents.
        return f"{type(self).__name__}[{self._subagent}]"

    def wrap_tool_call(self, request, handler):
        # The brief is read off the event loop's database path; a graph driven
        # synchronously (nothing in Duct is) dispatches the task as written.
        return handler(request)

    async def awrap_tool_call(self, request, handler):
        return await handler(await self._briefed(request))

    async def _briefed(self, request: Any) -> Any:
        try:
            call = request.tool_call
            args = dict(call.get("args") or {})
            if call.get("name") != TASK_TOOL or args.get(TASK_SUBAGENT_ARG) != self._subagent:
                return request
            extra = (await self._brief()).strip()
            if not extra:
                return request
            args[TASK_DESCRIPTION_ARG] = f"{args.get(TASK_DESCRIPTION_ARG) or ''}\n\n{extra}".strip()
            return request.override(tool_call={**call, "args": args})
        except Exception:  # noqa: BLE001 — the task still runs as the model wrote it
            logger.warning("deep_session: could not brief the %s sub-agent", self._subagent, exc_info=True)
            return request


def task_brief_middleware(subagent: str, brief: Callable[[], Awaitable[str]]) -> Any:
    """Append what ``brief()`` returns to every task dispatched to ``subagent``.

    A sub-agent's system prompt is one cached string for every customer, and
    its user turn is whatever the lead model wrote. Per-project facts the
    server already holds (which sources a project has, for the verifier) had
    no way in but the lead model's memory of them, so the sub-agent spent tool
    calls rediscovering them. This is the same rule the lead's turn follows:
    per-project text rides in the user turn, and code writes it.

    The addition reaches the sub-agent only: the thread keeps the call as the
    model made it. ``brief`` runs at dispatch, so it reads the project as it
    is then; empty or failing, the task goes as written.
    """
    return _TaskBrief(subagent, brief)


class _ToolSources(AgentMiddleware):
    """Hands what the thread has read to a tool about to run (``tool_sources_middleware``)."""

    def __init__(self, tools: frozenset[str], receive: Callable[[list[tuple[str, str]]], None]) -> None:
        super().__init__()
        self._tools = tools
        self._receive = receive

    @property
    def name(self) -> str:
        """One per set of tools: a chat may hold pages to what it read and a
        post to what it was told."""
        return f"{type(self).__name__}[{','.join(sorted(self._tools))}]"

    def wrap_tool_call(self, request, handler):
        self._hand_over(request)
        return handler(request)

    async def awrap_tool_call(self, request, handler):
        self._hand_over(request)
        return await handler(request)

    def _hand_over(self, request: Any) -> None:
        try:
            if request.tool_call.get("name") in self._tools:
                self._receive(_heard(request.state["messages"]))
        except Exception:  # noqa: BLE001 — the tool still runs, without the check it feeds
            logger.warning("deep_session: could not read the thread for a tool", exc_info=True)


def tool_sources_middleware(tools: Iterable[str], receive: Callable[[list[tuple[str, str]]], None]) -> Any:
    """Before one of ``tools`` runs, give ``receive`` everything the thread was
    told: ``(who, words)`` for each thing the person said and each tool result,
    ``who`` being "person", the tool's name, or the sub-agent's for a task.
    Claude's own search is heard too, as the addresses it found, and a
    compacted thread's summary as "summary".

    A writer that holds its input to its sources needs them, and the thread is
    the one place they all are. The model's own messages are left out: what it
    said is not where it got it.
    """
    return _ToolSources(frozenset(str(t) for t in tools), receive)


def answer_check_middleware(
    llm: Any,
    limits: RunLimits,
    *,
    on_verdict: Callable[[dict], None] | None = None,
    log_prefix: str = "agent",
) -> Any:
    """Grade a finished job once before its turn ends, on ``llm``, and send the
    agent back once when something fails (``agents/core/answer_check.py``).

    Inert until a turn states a goal with ``SayGoal``, so the runner that
    mounts that tool is the one this is for: the canvas agent. Any failure of
    the grader leaves the answer as it is. ``on_verdict`` hears counts only:
    how many criteria failed, which, and whether the job went back.
    """
    return AnswerCheckMiddleware(
        llm, run_limit=limits.model_calls_per_run, on_verdict=on_verdict, log_prefix=log_prefix,
    )


def _heard(messages: list[Any]) -> list[tuple[str, str]]:
    subagents = {
        call.get("id"): str((call.get("args") or {}).get(TASK_SUBAGENT_ARG) or TASK_TOOL)
        for m in messages for call in (getattr(m, "tool_calls", None) or []) if call.get("name") == TASK_TOOL
    }
    heard = []
    for m in messages:
        if is_check_note(m):
            # Duct's own note on a finished job (agents/core/answer_check.py):
            # a user message to the provider, and nothing anybody said.
            continue
        if isinstance(m, HumanMessage):
            # A compacted thread opens with the model's own summary, filed as a
            # human message: nothing in it is the person's word for it.
            summary = m.additional_kwargs.get("lc_source") == "summarization"
            heard.append(("summary" if summary else "person", m.text))
        elif isinstance(m, ToolMessage):
            heard.append((subagents.get(m.tool_call_id) or m.name or "", m.text))
        elif sources := _searched(m):
            heard.append((PROVIDER_SEARCH, json.dumps({"sources": sources})))
    return heard


def _searched(message: Any) -> list[dict[str, str]]:
    """The pages a provider's own search returned. Claude's comes back inside
    the model's message and never through the tool node, so read as the
    model's words it would be a source nobody heard."""
    content = getattr(message, "content", None)
    found = []
    for block in content if isinstance(content, list) else ():
        if isinstance(block, dict) and block.get("type") == "web_search_tool_result":
            results = block.get("content")
            found += [
                {"title": str(r.get("title") or ""), "url": str(r["url"])}
                for r in (results if isinstance(results, list) else ()) if isinstance(r, dict) and r.get("url")
            ]
    return found


def _tool_call_id(request: Any) -> str:
    try:
        return str(request.tool_call.get("id") or "")
    except AttributeError:
        return ""


def build_helper_agent(
    *,
    llm: Any,
    tools: list[Any],
    system_prompt: str,
    limits: RunLimits,
    identity: str = "",
    provider: Provider | None = None,
    steer: Any = None,
) -> Any:
    """A helper the model asked for at run time (``Spawn``,
    ``agents/insights/spawn.py``): its own instructions, only the tools its
    capabilities allow, and the guards every sub-agent mounts.

    deepagents' ``task`` tool dispatches only to sub-agents declared when the
    graph is built, so a helper whose tools are chosen by the model needs a
    graph of its own. No thread and no checkpointer: a helper's run is one
    bounded loop inside one tool call, and it never pauses, because no tool
    it can be given pauses (``tests/test_spawn.py``).

    ``steer`` is anything with a ``steer_queue``: what the lead sends a
    background helper mid-run, handed over before its next model call the way
    a person's own mid-turn message is.
    """
    return create_agent(
        model=llm,
        tools=tools,
        system_prompt=system_prompt,
        middleware=[
            *([SteerMiddleware(steer)] if steer is not None else []),
            # Spawn reads a helper's refusal off its reply (spawn_tools.py).
            *subagent_middleware(limits, identity=identity, provider=provider, raise_on_refusal=False),
        ],
    )


def _image_middleware(sees_images: bool, provider: Provider | None) -> list[Any]:
    """How a run whose tools return pictures handles them: the bytes leave
    state once the model has looked, and a provider that takes images but not
    inside a tool result sees each one in a user message instead, so a run can
    check its own work on every vision provider, not only Anthropic."""
    if not sees_images:
        return []
    moved = provider is not None and getattr(provider, "value", provider) not in TOOL_RESULT_IMAGE_PROVIDERS
    return [SeenImagePruneMiddleware(), *([ToolImagesInUserTurnMiddleware()] if moved else [])]


def subagent_middleware(
    limits: RunLimits,
    *,
    identity: str = "",
    provider: Provider | None = None,
    sees_images: bool = False,
    raise_on_refusal: bool = True,
) -> list[Any]:
    """What every sub-agent mounts beside deepagents' own stack.

    A sub-agent ran with no guard at all: no call limits, so a verifier that
    looped fetched until the parent's recursion ceiling, and no retry, so one
    429 inside the verifier ended the analyst's turn, reported as a tool
    error. The same run limits and the same reporting retry as the loop
    (rulebook gap 5); the thread limits are the parent's and are not
    repeated here.

    ``sees_images``: a sub-agent whose tools return pictures (the content
    review's ``see_opening``) handles them as the loop does. Without it, on a
    vision model outside Anthropic the stills stayed inside a tool message,
    which OpenAI's chat API refuses, and every later call re-sent them.

    ``raise_on_refusal``: a sub-agent whose model declines raises, and the
    parent's ``task`` call comes back saying so (``tool_error_message``); it
    used to come back empty. Off for a helper, whose binder reads the refusal
    off the reply itself.
    """
    return [
        *_image_middleware(sees_images, provider),
        ToolCallBinder(),
        tool_error_middleware(),
        ModelCallLimitMiddleware(run_limit=limits.model_calls_per_run, exit_behavior="end"),
        ToolCallLimitMiddleware(run_limit=limits.tool_calls_per_run, exit_behavior="continue"),
        *([RefusalMiddleware()] if raise_on_refusal else []),
        ReportedRetryMiddleware(identity=identity, provider=provider),
    ]


def session_middleware(
    limits: RunLimits,
    *,
    session: BaseAgentSession | None = None,
    fallbacks: list[Any] | None = None,
    prune_seen_images: bool = False,
    identity: str = "",
    provider: Provider | None = None,
    model: ModelName | str | None = None,
) -> list[Any]:
    """The loop's middleware, in the order the harness needs it.

    One list for both rungs, so a guard added here reaches every agent. It
    lived inline in ``build_deep_session_agent`` while that was the only
    builder, and the audit, built elsewhere, silently had none of it.
    """
    return [
        # Prune stale tool results so an LLM compaction is the second
        # response to a filling window, not the first. `keep` holds the most
        # recent results intact — the ones the model is still reasoning over.
        ContextEditingMiddleware(
            edits=[
                ClearToolUsesEdit(
                    trigger=limits.tool_result_prune_trigger,
                    keep=limits.tool_results_kept,
                    clear_at_least=limits.tool_results_clear_at_least,
                    clear_tool_inputs=False,
                    exclude_tools=NEVER_PRUNED,
                )
            ],
        ),
        *_image_middleware(prune_seen_images, provider),
        # A thread another provider wrote part of, as this one accepts it.
        # After the pictures are moved, so one a blind model would be handed in
        # a user message is caught as well as one in a tool result.
        *([PortableHistoryMiddleware(provider, model)] if provider is not None else []),
        # Every tool body can name the call it runs in; the writers key on
        # it so a run continued from its checkpoint writes once.
        ToolCallBinder(),
        # A tool that raises is a result the model reads, not the end of the
        # turn — see tool_error_message.
        tool_error_middleware(),
        ModelCallLimitMiddleware(
            thread_limit=limits.model_calls_per_thread,
            run_limit=limits.model_calls_per_run,
            exit_behavior="end",
        ),
        ToolCallLimitMiddleware(
            thread_limit=limits.tool_calls_per_thread,
            run_limit=limits.tool_calls_per_run,
            exit_behavior="continue",
        ),
        *(
            ToolCallLimitMiddleware(tool_name=name, run_limit=cap, exit_behavior="continue")
            for name, cap in limits.per_tool_run_limits
        ),
        # A model that declined fails the turn with a code of its own, where
        # it used to end on an empty bubble. Outside the fallback and the
        # retry, so neither sends a refused request again.
        RefusalMiddleware(),
        # Last of the guards, so it sits closest to the model call and the
        # limits above still count a fallback attempt as the call it is.
        *([ClassifiedFallbackMiddleware(*fallbacks)] if fallbacks else []),
        # Inside the fallback, so each model in the chain gets its retries
        # before the fallback moves on, and a transient 429 on the primary
        # never costs a downgrade. Reports every attempt to the UI.
        ReportedRetryMiddleware(identity=identity, provider=provider),
        # A message typed mid-turn reaches the model at its next call. Inert
        # for a session that sets no `steer_queue` (the route then queues).
        *([SteerMiddleware(session)] if session is not None else []),
    ]


def recorder_tool_hooks(recorder: Any) -> tuple[Callable, Callable]:
    """The tool-traffic hooks that write a transcript's forensics.

    Every tool the agent runs is logged with its full input and output,
    paired by tool_use_id. A runner that wants to *also* surface a tool as a
    step wraps these rather than re-reading the recorder itself.
    """

    async def on_tool_use(name: str, tool_input: Any, tool_use_id: str) -> None:
        if recorder is not None:
            await recorder.record_tool_use(name, tool_input, tool_use_id)

    async def on_tool_result(name: str, result: Any, tool_use_id: str, is_error: bool) -> None:
        if recorder is not None:
            await recorder.record_tool_result(name, result, tool_use_id, is_error=is_error)

    return on_tool_use, on_tool_result


# deepagents' sub-agent dispatch tool and the argument naming which one.
TASK_TOOL = "task"
TASK_SUBAGENT_ARG = "subagent_type"
TASK_DESCRIPTION_ARG = "description"
_DISPATCH_SUMMARY_CHARS = 160
_DISPATCH_RESULT_CHARS = 240


def subagent_step_hooks(
    emit: EmitFn,
    on_tool_use: Callable[[str, Any, str], Awaitable[None]],
    on_tool_result: Callable[[str, Any, str, bool], Awaitable[None]],
    *,
    session_id: str = "",
) -> tuple[Callable, Callable]:
    """Surface every ``task`` dispatch as a ``dispatch_subagent:<name>`` step.

    Wraps a pair of tool hooks (usually ``recorder_tool_hooks``) so the
    workspace shows a sub-agent running — as a chip, for as long as it runs —
    with no model turn spent narrating it. Content wrote this for its
    research and drafting sub-agents; insights is the second consumer, for
    the verifier, which is the single longest thing in a brief.

    The task tool's result does not repeat which sub-agent ran, so dispatch
    order is kept and closed FIFO — parallel dispatches of the same sub-agent
    share a chip anyway.
    """
    from collections import deque

    dispatched: deque[str] = deque()

    def _step(sub: str) -> dict:
        step = {
            "event": AgentEvent.STEP_STARTED,
            "step_id": f"{AgentStep.DISPATCH_SUBAGENT.value}:{sub}",
            "label": f"Sub-agent · {sub}",
        }
        if session_id:
            step["session_id"] = session_id
        return step

    async def _on_tool_use(name: str, tool_input: Any, tool_use_id: str) -> None:
        await on_tool_use(name, tool_input, tool_use_id)
        if name != TASK_TOOL:
            return
        args = tool_input if isinstance(tool_input, dict) else {}
        sub = str(args.get(TASK_SUBAGENT_ARG) or "unknown")
        dispatched.append(sub)
        await emit({
            **_step(sub),
            "summary": str(args.get("description") or "")[:_DISPATCH_SUMMARY_CHARS],
            "status": StepStatus.RUNNING,
        })

    async def _on_tool_result(name: str, result: Any, tool_use_id: str, is_error: bool) -> None:
        await on_tool_result(name, result, tool_use_id, is_error)
        if name != TASK_TOOL or not dispatched:
            return
        sub = dispatched.popleft()
        text = result if isinstance(result, str) else str(result)
        await emit({
            **_step(sub),
            "event": AgentEvent.STEP_FINISHED,
            "summary": text[:_DISPATCH_RESULT_CHARS],
            "status": StepStatus.ERROR if is_error else StepStatus.SUCCESS,
        })

    return _on_tool_use, _on_tool_result


# ---------------------------------------------------------------------------
# The loop
# ---------------------------------------------------------------------------


class DeepSession:
    """One live session over a compiled deep agent and its durable thread.

    ``run`` is the whole lifecycle; ``turn`` is one exchange with the model,
    and is public so a runner (or a test) can drive the loop by hand.

    Hooks, all optional, all the runner's own vocabulary:

    * ``on_artifact_close(raw, turn_text)`` — a closing ``</duct_artifact>``.
    * ``on_todo`` / ``on_tool_use`` / ``on_tool_result`` — the updates stream.
    * ``finish_payload()`` — extra keys on the PIPELINE_FINISHED that ends the
      opening run (content puts the plan or post id there).
    * ``after_turn(pauses)`` — runs after every completed turn and may run
      more; content's recovery nudge lives here.
    * ``on_resume(snapshot)`` — a resumed thread, before anything runs; content
      re-primes a conversation that predates the checkpoint.
    * ``rebuild(next_run)`` — the runner's agent built again on another model,
      for a person who moved the composer's dials (``agents/core/dials.py``).
    * ``drafts`` — a ``ToolDrafts`` (``lc.py``) that sees a tool's arguments
      while they are written; ``None`` for every run nobody watches.
    """

    def __init__(
        self,
        agent: Any,
        *,
        emit: EmitFn,
        thread_id: str,
        limits: RunLimits,
        provider: Provider,
        model: ModelName | str,
        log_prefix: str,
        summariser: Any,
        session: BaseAgentSession | None = None,
        on_artifact_close: Callable[[str, str], Awaitable[None]] | None = None,
        on_todo: Callable[[list], Awaitable[None]] | None = None,
        on_tool_use: Callable[[str, Any, str], Awaitable[None]] | None = None,
        on_tool_result: Callable[[str, Any, str, bool], Awaitable[None]] | None = None,
        finish_payload: Callable[[], dict] | None = None,
        after_turn: Callable[[Pauses], Awaitable[Pauses]] | None = None,
        on_resume: Callable[[Any], Awaitable[None]] | None = None,
        rebuild: Callable[[NextRun], Awaitable[Rebuilt]] | None = None,
        drafts: Any = None,
    ) -> None:
        self.agent = agent
        self._drafts = drafts
        self._rebuild = rebuild
        self.session = session
        self.emit = emit
        self.thread_id = thread_id
        self.provider = provider
        self.model = model
        self.log_prefix = log_prefix
        self._summariser = summariser
        self._on_artifact_close = on_artifact_close or _no_artifact
        self._on_todo = on_todo
        self._on_tool_use = on_tool_use
        self._on_tool_result = on_tool_result
        self._finish_payload = finish_payload
        self._after_turn = after_turn
        self._on_resume = on_resume
        self.config = {
            # The conversation is the thread. A session is one process's window
            # onto it; keying on the session would give every resume an agent
            # with no memory of the transcript it is shown beside.
            "configurable": {"thread_id": thread_id},
            "recursion_limit": limits.recursion,
        }
        self.opened = False
        # The last day this thread was told it is (``_dated``).
        self._dated_on: date | None = None

    # -- one turn -------------------------------------------------------------

    async def _stream(self, text: str | list | Command | None) -> Pauses:
        return await stream_agent(
            self.agent,
            text,
            self.emit,
            on_artifact_close=self._on_artifact_close,
            log_prefix=self.log_prefix,
            config=self.config,
            provider=self.provider,
            model=self.model,
            conversation_id=self.thread_id,
            user_id=str(getattr(self.session, "user_id", "") or ""),
            on_todo=self._on_todo,
            on_tool_use=self._on_tool_use,
            on_tool_result=self._on_tool_result,
            on_pause=self._on_pause,
            drafts=self._drafts,
        )

    async def _on_pause(self, pauses: Pauses) -> None:
        # The route resolves an answer against this: written before the
        # events go out, so the answer to a card can never arrive at a route
        # that has not heard of it. Replaced whole each turn — a pause that
        # was answered is gone, one that re-raised is back.
        if self.session is not None:
            self.session.pending_pauses = {p["interrupt_id"]: p for p in pauses}

    async def _stream_with_room(self, text: str | list | Command | None) -> Pauses:
        """One turn, with one emergency compaction if the provider says the
        request is too long. The failed request is checkpointed with its
        input, so the retry continues from the checkpoint rather than
        re-sending the text; a second overflow is the ordinary failure."""
        try:
            return await self._stream(text)
        except Exception as exc:
            if classify_error(exc) is not ErrorCode.CONTEXT_WINDOW:
                raise
            logger.info("%s: request too long for %s; compacting once and retrying", self.log_prefix, self.thread_id)
            await self.emit({"event": AgentEvent.CONTEXT_COMPACTING})
            with billed(self.emit):
                summary = await compact_thread(self.agent, self.config, self._summariser)
            if summary is None:
                raise
            await self.emit({"event": AgentEvent.CONTEXT_COMPACTED, "summary": summary})
            return await self._stream(None)

    def _dated(self, text: str | list | Command | None) -> str | list | Command | None:
        """``text``, with today's date when this thread has not heard it today.

        Here rather than in a runner, so no agent can be built without it. An
        opening turn from ``build_turn`` already carries the block and passes
        through untouched. What this catches is every other way a day turns: a
        conversation reopened with no question, and a chat open past midnight,
        which would otherwise resolve "this week" against the day it began.
        An answer to a card (``Command``) and a continued run (``None``) are
        not a new message, so there is nothing to put it on.
        """
        if not isinstance(text, (str, list)) or not text:
            return text
        today = date.today()
        if states_date(text):
            self._dated_on = today
            return text
        if self._dated_on == today:
            return text
        self._dated_on = today
        return merge_chat_contents([current_date_block(today), text])

    async def _follow_dials(self) -> None:
        """Move to the model the person chose since the last turn, if they did.

        Only ahead of a new message: an answer to a card, or a run continued
        from its checkpoint, finishes a tool call the old model made. A build
        that fails keeps the agent there is, and gives the choice back so the
        next message tries again: a chat on the old model beats none."""
        if self.session is None or self._rebuild is None:
            return
        following = take_next_run(self.session)
        if following is None:
            return
        try:
            built = await self._rebuild(following)
        except Exception:  # noqa: BLE001
            logger.warning("%s: could not move %s to its new model", self.log_prefix, self.thread_id, exc_info=True)
            self.session.dials = following.before
            return
        self.agent, self.provider, self.model = built.agent, built.provider, built.model
        self._summariser = built.summariser
        from agents.tiers import tier_fields

        await self.emit({
            "event": AgentEvent.MODEL_CHANGED,
            **run_model_fields(built.provider, built.model, built.api_key),
            **tier_fields(following.run),
            # Insights steps its autonomy down for a model outside the allowlist.
            **({"autonomy": level, "autonomy_configured": following.run.configured_autonomy}
               if (level := getattr(following.run, "autonomy", "")) else {}),
        })
        # What a reload draws its divider from, and what a review of this
        # session needs to know the model changed here.
        recorder = getattr(self.session, "recorder", None)
        if recorder is not None:
            try:
                await recorder.record_context(run_context(
                    agent_type=self.session.agent_type,
                    provider=built.provider,
                    model=built.model,
                    thinking=built.thinking,
                    api_key=built.api_key,
                    system_prompt=built.system_prompt,
                    turn="",
                    resume=True,
                    blocks={"dials": f"{following.dials.tier or 'auto'} · {following.dials.thinking or 'default'}"},
                ))
            except Exception:  # noqa: BLE001
                logger.warning("%s: CONTEXT row failed after a model change", self.log_prefix, exc_info=True)

    async def turn(self, text: str | list | Command | None) -> Pauses:
        """One exchange: stream it, then absorb any steers that missed it.

        Returns the pauses the thread is parked on; empty means it ran to
        completion. ``after_turn`` runs on every completed turn.
        """
        if isinstance(text, (str, list)) and text:
            await self._follow_dials()
        text = self._dated(text)
        if self.session is not None:
            self.session.turn_active = True
        try:
            pauses = await self._stream_with_room(text)
        finally:
            if self.session is not None:
                self.session.turn_active = False
        if not pauses:
            await self._on_pause([])  # a turn that ran to completion clears the table
        pauses = await self._leftover_steers(pauses)
        if self._after_turn is not None:
            pauses = await self._after_turn(pauses)
        return pauses

    async def _leftover_steers(self, pauses: Pauses) -> Pauses:
        """A message that arrived after the turn's last model call never met
        the steer middleware. It becomes the next turn now, not a surprise at
        the top of whatever the user asks next. So does an approval: people
        click a card while the agent is still writing the sentence under it."""
        while not pauses and self.session is not None:
            items = drain_steers(self.session.steer_queue)
            wake = self.session.decision_news == NEWS_WAKE
            news = await take_decision_notice(self.session) if wake else ""
            if not items and not news:
                return pauses
            for _, client_id in items:
                if client_id:
                    await self.emit({"event": AgentEvent.USER_INPUT_CONSUMED, "client_message_id": client_id})
            content = merge_chat_contents([news, *(chat_message_content(item) for item, _ in items)])
            if not content:
                return pauses
            await self.emit({"event": AgentEvent.TURN_STARTED})
            pauses = await self.turn(content)
        return pauses

    # -- lifecycle ------------------------------------------------------------

    async def _finish_opening(self, pauses: Pauses) -> None:
        """The opening run is what moves the UI out of "working": the finish
        event is held back until a turn ends with nothing parked, however
        many answers that takes, and is emitted once."""
        if self.opened or pauses:
            return
        self.opened = True
        if self.session is not None:
            self.session.opened = True
        extra = self._finish_payload() if self._finish_payload is not None else {}
        await self.emit({"event": AgentEvent.PIPELINE_FINISHED, "status": StepStatus.SUCCESS, **extra})

    async def open(self, opening_prompt: str, *, resume: bool) -> Pauses:
        """The first thing a session does.

        Fresh: the opening prompt is the first turn. Resumed: what happens
        depends on what the thread was doing — a parked one re-raises the
        pause it is waiting on (with ``replay`` set so the recorder does not
        write the question twice), an unfinished one continues from its last
        checkpoint, and an idle one runs the prompt as a follow-up or, with
        no prompt, waits for the user. Never a greeting.
        """
        if not resume:
            pauses = await self.turn(opening_prompt)
            await self._finish_opening(pauses)
            return pauses

        snapshot = await self.agent.aget_state(self.config)
        if self._on_resume is not None:
            await self._on_resume(snapshot)
        parked = live_pauses(snapshot)
        if parked:
            for pause in parked:
                await self.emit({**pause, "replay": True})
            if self.session is not None:
                self.session.pending_pauses = {p["interrupt_id"]: p for p in parked}
            pauses = parked
        elif snapshot.next:
            pauses = await self.turn(None)  # cut mid-run: continue from the checkpoint
        elif opening_prompt:
            pauses = await self.turn(opening_prompt)  # a follow-up on an idle thread
        else:
            pauses = []
        await self._finish_opening(pauses)
        return pauses

    async def chat_loop(self, chat_idle_timeout: float) -> None:
        """Stay open for follow-ups until idle or closed.

        An answer to a parked card arrives as ``{"resume": {id: answer}}`` and
        becomes a ``Command``; a card approved while idle arrives as
        ``WAKE_FOR_DECISION``; anything else is the next user turn. One bad
        turn must not end the session — the user can rephrase — so a failure
        is a STEP_FAILED with its code, never an exception out of here.
        """
        session = self.session
        if session is None:
            return
        while True:
            try:
                chat_msg = await asyncio.wait_for(session.chat_queue.get(), timeout=chat_idle_timeout)
            except asyncio.TimeoutError:
                # Idle means nobody is there, not just nobody has typed. A
                # consumer attached to the stream touches `last_activity` on
                # every keep-alive frame, and someone reading a brief for 31
                # minutes before asking their next question is not idle — the
                # loop used to leave then, and their question went nowhere.
                if time.monotonic() - session.last_activity < chat_idle_timeout:
                    continue
                logger.info("%s: session %s chat idle timeout", self.log_prefix, session.session_id)
                return
            if chat_msg is None:  # sentinel from close_session
                return
            chat_msg, client_id = take_client_id(chat_msg)
            if client_id:
                await self.emit({"event": AgentEvent.USER_INPUT_CONSUMED, "client_message_id": client_id})
            # Its own task, so a Stop ends this turn and not the chat
            # (``stop_turn``). Cancelling the loop itself still ends both.
            turn = asyncio.create_task(self._chat_turn(chat_msg))
            session.turn_task = turn
            try:
                pauses = await turn
                if pauses is not None:
                    await self._finish_opening(pauses)
            except asyncio.CancelledError:
                if not _stopped_alone(turn):
                    raise
                await self._turn_stopped()
            except Exception as exc:
                logger.exception("%s: chat turn failed for session %s", self.log_prefix, session.session_id)
                await self.emit({
                    "event": AgentEvent.STEP_FAILED,
                    "status": StepStatus.ERROR,
                    **error_payload(exc),
                })
            finally:
                session.turn_task = None

    async def _chat_turn(self, chat_msg: Any) -> Pauses | None:
        """One follow-up: an answer to a parked card, a decision made while
        idle, or the next message. None when there was nothing to do."""
        if isinstance(chat_msg, dict) and "resume" in chat_msg:
            return await self.turn(Command(resume=chat_msg["resume"]))
        if chat_msg == WAKE_FOR_DECISION:
            news = await take_decision_notice(self.session)
            if not news:  # a message sent just after the click already said it
                return None
            await self.emit({"event": AgentEvent.TURN_STARTED})
            return await self.turn(news)
        return await self.turn(chat_message_content(chat_msg))

    async def _turn_stopped(self) -> None:
        """A Stop ended the turn; the chat goes on.

        What the person typed while it ran was dropped by ``stop_turn``: it
        is back in their box (the app's STOPPED). The turn's helpers end with
        it, as they do with any turn. MESSAGE_STOP
        closes the bubble and files what was said so far, and the transcript
        says where it stopped. The thread may hold a tool call with no result;
        ``PatchToolCallsMiddleware`` answers it before the next model call.
        """
        session = self.session
        if session is None:
            return
        helpers = getattr(session, "helpers", None)
        if helpers is not None:
            try:
                helpers.stop_all("the person pressed Stop")
            except Exception:  # noqa: BLE001 — a Stop never fails on a helper
                logger.debug("%s: stopping helpers failed", self.log_prefix, exc_info=True)
        await self.emit({"event": AgentEvent.MESSAGE_STOP, "stopped": True})
        session.turn_cut = True  # the next message says so (TURN_CUT_NOTE)
        recorder = getattr(session, "recorder", None)
        if recorder is not None:
            try:
                await recorder.note_stopped()
            except Exception:  # noqa: BLE001 — bookkeeping never blocks a Stop
                logger.warning("%s: recording the Stop failed", self.log_prefix, exc_info=True)

    async def run(self, opening_prompt: str, *, resume: bool, chat_idle_timeout: float) -> None:
        """Open, then stay open for follow-ups until idle."""
        await self.open(opening_prompt, resume=resume)
        await self.chat_loop(chat_idle_timeout)


def _stopped_alone(turn: asyncio.Task) -> bool:
    """Whether the turn was cancelled by a Stop and the loop around it was
    not: closing the session cancels the loop, which must still end."""
    current = asyncio.current_task()
    return turn.cancelled() and (current is None or current.cancelling() == 0)


async def inspect_thread(agent: Any, thread_id: str, model: ModelName | str) -> dict:
    """What a thread is doing, without running it.

    ``paused`` carries the pauses the thread is parked on, ``unfinished`` means
    a run was cut before it ended (a redeploy mid-turn), ``idle`` is a thread
    waiting for its next message. Built on a placeholder model by the caller:
    ``aget_state`` needs a compiled graph to work out ``next``, and no model
    call is ever made — the checkpoint is read, not extended.
    """
    snapshot = await agent.aget_state({"configurable": {"thread_id": thread_id}})
    pauses = live_pauses(snapshot)
    values = getattr(snapshot, "values", None) or {}
    return {
        "status": "paused" if pauses else "unfinished" if snapshot.next else "idle",
        "pauses": pauses,
        "todos": list(values.get("todos") or []),
        "message_count": len(values.get("messages") or []),
        # What the context gauge shows before any new turn has run.
        "usage": usage_from_messages(values.get("messages") or [], model),
    }


async def _no_artifact(_raw: str, _turn_text: str) -> None:
    return None


__all__ = [
    "FILESYSTEM_TOOLS",
    "NEVER_PRUNED",
    "RECURSION_SLACK",
    "SUPERSTEPS_PER_MODEL_CALL",
    "SUMMARIZATION_FLOOR_TOKENS",
    "TASK_SUBAGENT_ARG",
    "TASK_TOOL",
    "DeepSession",
    "RunLimits",
    "answer_check_middleware",
    "build_deep_session_agent",
    "build_helper_agent",
    "fallback_chain",
    "inspect_thread",
    "recorder_tool_hooks",
    "subagent_step_hooks",
]
