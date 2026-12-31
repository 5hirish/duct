"""AutonomousInsightsRunner — insights as a session, on ``deepagents`` (V1).

Replaced the shape of ``agents/insights/v1/agent.py``, and now the file too: that
two-call pipeline (tool loop → one structured-output call) still serves
``POST /api/insights/generate`` and the saved-routine refresh until the phase
plan retires it. Nothing here touches it.

Why ``create_deep_agent`` rather than ``create_agent``
-----------------------------------------------------
``backend/CLAUDE.md``'s rung rule says to pick the lowest layer that works, and
it classified insights as a ``create_agent`` job. That was right for a pipeline
with one tool loop. The autonomous shape needs what ``create_agent`` does not
have: subagents for the verification pass, the virtual scratch space, and the
``interrupt_on`` upgrade path for human review. So the rung moves up for this
agent, deliberately.

The planning loop (``write_todos``) was a fourth reason and is now off for
this agent: measured on a real brief, two of five model turns did nothing but
rewrite the checklist, 36 seconds of a 198-second run. Progress is derived
from the tool traffic instead — every fetch is a step, and the verifier's
dispatch is a chip — so the person sees the same thing without the model
spending a turn to say it.

Two safety properties worth stating, because they are the reason an autonomous
loop is shippable here at all:

* **The filesystem is virtual and there is no shell.** ``ls`` / ``read_file`` /
  ``write_file`` / ``edit_file`` / ``glob`` / ``grep`` run over graph state
  (``StateBackend``), not the disk, so the agent cannot read Duct's source or
  the host. ``deepagents`` also mounts an ``execute`` (shell) tool by default;
  it is dropped explicitly here rather than left to be inert — see
  ``FILESYSTEM_TOOLS``.
* **Execution stays gated in code.** When the execution tools mount (a later
  phase) the destructive gate and the auto-apply allowlist in
  ``service/execution/policy.py`` still decide what applies. There is no
  agent-facing approve tool, so no amount of autonomy talks past review.

Conversation continuity comes from a LangGraph checkpointer keyed on the
**conversation** id, so a follow-up turn continues the same thread instead of
replaying a message list — and a session opened tomorrow on the same
conversation continues it too. It was keyed on the session id once, which made
"resume" a transcript the user could see and the agent could not.

The same checkpoint is where a pause lives. A clarifying question, a connector
to authorize or an account to choose is a LangGraph ``interrupt()`` raised from
inside the tool (``agents/core/lc.interrupt_pause``): the thread parks, the
answer arrives as a ``Command(resume=...)`` through the chat queue, and a
session that reconnects — or a new one that resumes the conversation — is shown
the pause it is still waiting on. No timeout, no Future, nothing lost on a
redeploy. See ``agents/core/session.py`` for the port this implements.
"""

from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass, field
from typing import Any, Callable
from uuid import UUID, uuid4

from agents.core.artifact_tools import GET_ARTIFACT_TOOL, build_artifact_tools_lc
from agents.core.connector_tools import build_connector_tools_lc
from agents.core.deferred_tools import deferred_tools
from agents.core.activity import activity_hooks, announce_context
from agents.core.deep_session import (
    subagent_middleware,
    FILESYSTEM_TOOLS,
    SUMMARIZATION_FLOOR_TOKENS,
    DeepSession,
    RunLimits,
    answer_check_middleware,
    build_deep_session_agent,
    fallback_chain,
    inspect_thread,
    recorder_tool_hooks,
    subagent_step_hooks,
    TASK_TOOL,
    task_brief_middleware,
    tool_sources_middleware,
)
from agents.core import device
from agents.core.device_backend import DeviceBackend, build_trash_tool_lc
from agents.core.dials import NextRun, Rebuilt, moving
from agents.core.events import AgentEvent, StepStatus, run_context
from agents.core.goal_tool import build_say_goal_tool_lc
from agents.core.lc import (
    build_ask_user_tool,
    inspection_chat_model,
    interrupt_pause,
    resolve_chat_model,
    stream_agent,
)
from agents.core.mcp_tools import build_mcp_tools_lc
from agents.core.memory_tools import build_memory_tools_lc
from agents.core.quota import credential_identity
from agents.core.session import BaseAgentSession, take_turn_cut
from agents.core.tool_calls import current_tool_call_id
from agents.core.turn import current_date_block
from agents.core.web_reach import WebReach
from agents.core.web_tools import WEB_FETCH_TOOL, build_web_search_tool_lc, build_web_tools_lc
from agents.artifacts.look import Look
from agents.insights.brief import DEFAULT_FORMAT, parse_brief
from agents.insights.artifact_run import RUN_FORMAT, ParsedRun, parse_run
from agents.insights.data_tools import build_data_tools_lc, build_skill_tools_lc
from agents.insights.report_tools import BUILD_REPORT_TOOL, ReportDrafts, build_report_tools_lc
from agents.insights.scratch_pages import ScratchPages
from agents.insights.spawn import SPAWN_TOOL
from agents.insights.setup import reachable_catalogs_block, verify_coverage_block
from agents.insights.subagents import (
    VERIFY_SUBAGENT_NAME,
    build_general_purpose_subagent,
    build_verify_subagent,
    pick_read_tools,
)
from agents.insights.prompts.autonomous import (
    CAPABILITIES_PHASE_3,
    CAPABILITIES_UNATTENDED,
    DELIVERABLE_BRIEF,
    DELIVERABLE_RUN,
    TOOLSET_CHANGES,
    TOOLSET_GUIDANCE,
    TOOLSET_HELPERS,
    TOOLSET_REPORT,
    build_insights_system_prompt,
    build_insights_user_prompt,
    deliverable_format_block,
)
from agents.tools.execution_tools import build_execution_tools_lc
from agents.models import ModelName, Provider, model_sees_images
from agents.registry import AgentType
from models.execution import AUTONOMY_ASK

logger = logging.getLogger(__name__)

# Runaway guards, not budgets. LangGraph's superstep ceiling is a graph-shape
# limit, not a spend one, and RunLimits derives it from the model-call guard
# (a hand-picked 60 admitted 8 calls, ending real runs before any guard
# below could). These count the things that actually cost money.
#
# `exit_behavior="end"` on the model limit ends the turn with an AI message
# saying so, which the existing stream renders like any other reply — a
# truncated brief the user can read and re-ask beats a 500. The tool limit uses
# "continue": the offending tool is refused with an error the model can react
# to, while the rest of the turn proceeds.
#
# Per *run* means one user turn; per *thread* means the whole conversation,
# which is what makes these meaningful now that a thread survives a restart.
MODEL_CALLS_PER_RUN = 60
MODEL_CALLS_PER_THREAD = 400
TOOL_CALLS_PER_RUN = 120
TOOL_CALLS_PER_THREAD = 600

# Prune old tool results at this many tokens, keeping the most recent few.
#
# This agent's tools return whole GA4/Ads/Mixpanel payloads, so a long run's
# context is mostly *old tool output* — the cheapest thing in it to drop, and
# the least missed once a finding has been written down. Must stay below
# deepagents' summarization floor or the cheap pass silently never runs;
# `RunLimits` refuses to build otherwise, and `tests/test_insights_middleware.py`
# pins the floor to deepagents' own value.
TOOL_RESULT_PRUNE_TRIGGER = 120_000
TOOL_RESULTS_KEPT = 5

LIMITS = RunLimits(
    model_calls_per_run=MODEL_CALLS_PER_RUN,
    model_calls_per_thread=MODEL_CALLS_PER_THREAD,
    tool_calls_per_run=TOOL_CALLS_PER_RUN,
    tool_calls_per_thread=TOOL_CALLS_PER_THREAD,
    tool_result_prune_trigger=TOOL_RESULT_PRUNE_TRIGGER,
    tool_results_kept=TOOL_RESULTS_KEPT,
)

# Re-exported: the scratch-space verbs and the summarization floor are the
# shared session's (agents/core/deep_session.py); tests read them from here.
__all__ = ["AutonomousInsightsRunner", "FILESYSTEM_TOOLS", "LIMITS", "ReportResult", "SUMMARIZATION_FLOOR_TOKENS"]

# How many times a refused run goes back to the model: once. What a schema
# refuses is named exactly (``/queries/rows/0/ctr: 4.2 is greater than the
# maximum of 1``), so the
# second try is a correction and not a guess; a run that fails it twice is a
# model that cannot fill this artifact, and a third try is the person's money.
RUN_REPAIR_TURNS = 1


@dataclass
class ReportResult:
    """What a report run produced: the validated report, or why not."""

    report: dict | None = None
    problems: list[str] = field(default_factory=list)
    versions: int = 0
    repaired: bool = False
    #: For a run of an artifact: what was taken out so it fits, one line each.
    adjusted: list[str] = field(default_factory=list)


# How long a session waits for a follow-up before closing itself. Matches audit
# and content; the route's own inactivity pruner is the longer backstop.
CHAT_IDLE_TIMEOUT = 1800.0

ASK_USER_DESCRIPTION = (
    "Ask the user up to 3 clarifying questions when their answer would materially "
    "change your analysis — which account or property to look at, which of two "
    "readings of their question is right, what a target actually is. Ask early, ask "
    "once, and never ask for something already in the project memory or business "
    "context. If you can state an assumption and continue, do that instead."
)


class AutonomousInsightsRunner:
    """Insight generation as a live session: chat, planning, memory, questions.

    Public surface mirrors the other session runners so ``routes/agents.py``
    drives it the same way it drives audit and content.
    """

    def __init__(
        self,
        api_key: str,
        provider: Provider = Provider.ANTHROPIC,
        model: ModelName | str = ModelName.CLAUDE_SONNET,
        temperature: float = 1.0,
        thinking: str = "",
        verify_provider: Provider | None = None,
        verify_model: ModelName | str | None = None,
        verify_api_key: str = "",
        canvas: bool = False,
        gemini_api_key: str = "",
        website: str = "",
        answer_check: bool = True,
    ) -> None:
        # The canvas agent's finished job is read once more before its turn
        # ends (agents/core/answer_check.py). Off only for an eval that
        # measures the agent without it; it does nothing off the canvas.
        self._answer_check = answer_check
        # A chat on /canvas: the canvas agent (``prompts/canvas.py``). The chat's
        # tools, events and thread, and the open web besides.
        self._canvas = canvas
        # Whether the agent built last mounts BuildReport on the canvas, so
        # its arguments stream to the board (``ReportDrafts``).
        self._drafted = False
        # Backs Duct's own WebSearch where the model has none (web_tools.py).
        self._gemini_api_key = gemini_api_key
        # What the canvas agent may open pages of (agents/core/web_reach.py).
        self._website = website
        self._project_facts = ""
        self._opening = ""
        self.provider = provider
        self.model = model
        self._api_key = api_key
        self._temperature = temperature
        # A Duct level ("quick" … "exhaustive"), translated per model in
        # agents/thinking.py. Empty leaves the model on its own default.
        self._thinking = thinking
        # The verifier's own model (Job.VERIFICATION's tier), or the analyst's
        # when unset. A subagent that reasons over twelve checks on the
        # heaviest rung is the slowest thing in a run; see agents/insights/setup.py.
        self._verify: tuple[Provider, ModelName | str, str] | None = (
            (verify_provider, verify_model, verify_api_key or api_key)
            if verify_provider is not None and verify_model is not None
            else None
        )

    # -----------------------------------------------------------------------
    # Assembly
    # -----------------------------------------------------------------------

    def build_agent(
        self,
        *,
        llm: Any = None,
        session: BaseAgentSession | None = None,
        session_id: str = "",
        emit: Callable | None = None,
        project_id: UUID | None = None,
        user_id: UUID | None = None,
        conversation_id: UUID | None = None,
        remember: bool = True,
        execute: bool = True,
        interactive: bool = True,
        compress: bool = True,
        system_prompt: str = "",
        on_system_prompt: Callable[[str], None] | None = None,
        replay: dict[tuple[str, str, str], str] | None = None,
        deliverable: str = DELIVERABLE_BRIEF,
        connected_tools: bool | None = None,
    ) -> Any:
        """Assemble the agent: memory tools, mid-run questions, planning.

        ``project_id`` arrives already membership-checked — ``routes/agents.py``
        stamps ``artifact_project_id`` on the session only after verifying the
        caller belongs to the project, and that is the id passed here. An
        unremembered session gets no memory tools at all: the agent cannot write
        what it cannot reach.

        ``llm`` is resolved from the runner's provider/model when omitted; the
        parameter exists so tests can drive the agent with a fake chat model, the
        same seam ``build_audit_agent`` uses.

        ``execute`` mounts the staged-execution tools. They need a user AND a
        membership-checked project, so the binder returns nothing without both;
        the flag exists for the caller that has both and still wants a
        read-only session.

        ``interactive=False`` is the unattended shape: no AskUserQuestion, and
        no connector tool that would pause the run waiting for a human. The
        system prompt says so in its own words, because an agent that plans
        around a question it will never get to ask produces a brief with a hole
        in it rather than a stated assumption.

        ``replay`` seeds FetchData with a stored session's tool bodies and
        closes the connectors (see ``build_data_tools_lc``); the replay script
        is its one caller.

        ``on_system_prompt`` receives the prompt text the agent was built with.
        The prompt depends on what got mounted (execution tools, the
        interactive shape), which only this function knows; the caller that
        records a run's context needs its fingerprint without re-deriving
        those decisions.

        ``deliverable`` picks the contract the prompt ends with: a brief, or
        a growth report's run (``agents/insights/artifact_run.py``).

        ``connected_tools`` mounts the user's MCP servers. ``None`` keeps the
        rule interactive sessions have always had (mounted when there is a
        session to approve a call, never on a replay). A report run passes
        ``True`` deliberately: the person chose OpenSEO or PostHog as a
        source, both are presets whose read-only tools Duct trusts, and with
        no pause to mount, every other tool answers ``needs_approval`` rather
        than running (``agents/core/mcp_tools.py``).
        """
        # Recorded before the default is filled in: a caller-supplied model is
        # a deliberate choice (tests, and any caller that already resolved one),
        # and the fallback chain below must not override it.
        injected_llm = llm is not None
        # One conversation, one prompt cache: every call this thread makes
        # carries the same key, so the provider keeps them on the machine
        # that already holds the prefix (agents/core/lc.resolve_chat_model).
        cache_key = str(conversation_id or session_id or "")
        if llm is None:
            llm = resolve_chat_model(
                self.provider,
                self.model,
                self._api_key,
                self._temperature,
                thinking=self._thinking,
                cache_key=cache_key,
            )
        verify_llm: Any = None
        if not injected_llm and self._verify is not None:
            v_provider, v_model, v_key = self._verify
            verify_llm = resolve_chat_model(
                v_provider, v_model, v_key, self._temperature,
                thinking=self._thinking, cache_key=cache_key,
            )

        # A chat that answers in a brief: the one shape that sizes the work to
        # the question. Everything it changes (the prompt's wording, the
        # catalog in the turn, the tool sets loaded on request, the verifier's
        # coverage) hangs off this flag, so an unattended run is built exactly
        # as it was before the lane existed.
        chat = interactive and deliverable == DELIVERABLE_BRIEF

        tools: list[Any] = []
        if remember:
            async def _on_memory_written(entry: dict) -> None:
                if emit is not None:
                    await emit({"event": AgentEvent.MEMORY_WRITTEN, "memory": entry})

            tools += build_memory_tools_lc(
                project_id,
                user_id=user_id,
                conversation_id=conversation_id,
                agent_type=str(AgentType.INSIGHTS),
                on_memory=_on_memory_written,
            )
        # Connector discovery. ListDataSources needs only a user; the two that
        # pause or bind need a project and a live session, and the binder mounts
        # only what it can actually serve.
        # An unattended run gets the read-only half by passing no session: the
        # binder mounts a pause tool only when there is somebody to pause for.
        # The pause tools park on the checkpoint (interrupt_pause), so the
        # session is only scoping here; an unattended run passes no pause and
        # gets the read-only tool alone.
        tools += build_connector_tools_lc(
            project_id,
            user_id=user_id,
            session=session if interactive else None,
            session_id=session_id,
            emit=emit,
            log_prefix="insights-v1",
            pause=interrupt_pause if interactive and session is not None else None,
            # What the listed sources hold: a chat's opening turn carries it,
            # and a source connected mid-chat gets it from the tool. Any other
            # run reads every catalog in its system prompt.
            describe_sources=(
                (lambda rows: {"entity_catalogs": reachable_catalogs_block(rows)}) if chat else None
            ),
        )
        # Tools the session's user connected over MCP (agents/core/mcp_tools.py),
        # theirs and never the project owner's. Interactive sessions only: a scheduled brief has nobody to approve a
        # call that writes, and should not spend anyone's vendor credits
        # unattended. A replay keeps every outside connection closed. The
        # binder mounts nothing when no server is connected, so most sessions
        # keep the prefix they had.
        mcp_tools: list[Any] = []
        mount_mcp = (
            connected_tools
            if connected_tools is not None
            else (interactive and session is not None and replay is None)
        )
        if mount_mcp and replay is None:
            mcp_tools = build_mcp_tools_lc(
                user_id,
                pause=interrupt_pause if interactive and session is not None else None,
                log_prefix="insights-v1",
                project_id=project_id,
            )
            tools += mcp_tools
        # Data reach. The verifier gets the SAME tool objects, so it inherits
        # the parent's project scoping and credential closure rather than
        # resolving its own — there is one place credentials are resolved.
        # No per-pull STEP events any more: every fetch is a TOOL_ACTIVITY
        # card in the transcript, where the reader is already looking, and the
        # ladder's copy of it was the same line said twice — once as a step
        # whose label was English built in Python, once in the pane beside it.
        data_tools = build_data_tools_lc(
            project_id,
            user_id=user_id,
            compress=compress,
            log_prefix="insights-v1",
            replay=replay,
            # A live chat only: choosing an account is a write to the project,
            # and an unattended run makes none with nobody there to see it.
            auto_account=interactive and session is not None and replay is None,
        )
        tools += data_tools
        # A run that fills an artifact reads how to from a skill
        # (agents/artifacts). Mounted for that run alone: in a chat there is
        # nothing yet for the one skill to be used for, and a tool with no use
        # is a tool the model tries.
        if deliverable == DELIVERABLE_RUN:
            tools += build_skill_tools_lc(log_prefix="insights-v1")

        if chat and self._canvas and emit is not None:
            tools.append(build_say_goal_tool_lc(emit))

        # The open web, for the canvas agent alone: it is the one whose job runs
        # past the person's own accounts. Because it also holds those accounts,
        # what it may open is decided in code (agents/core/web_reach.py). A
        # helper never gets the provider's search, whose results the reach
        # could not see; it gets Duct's where there is a key.
        web_tools: list[Any] = []
        helper_web: list[Any] = []
        reach = WebReach(site=self._website, facts=self._project_facts, opening=self._opening)
        if chat and self._canvas and replay is None:
            web_tools = build_web_tools_lc(
                self.provider, self.model, self._gemini_api_key,
                fetch_redirect=reach.refuse, on_sources=reach.found,
            )
            helper_web = [t for t in web_tools if not isinstance(t, dict)]
            if len(helper_web) < len(web_tools) and (
                search := build_web_search_tool_lc(self._gemini_api_key, on_sources=reach.found)
            ):
                helper_web.append(search)

        # Acting. The agent proposes; whether a proposal applies without a
        # click is decided in service/execution/policy.py and never here —
        # there is deliberately no approve or apply tool to mount.
        execution_tools: list[Any] = []
        if execute:
            async def _on_change_set(card: dict) -> None:
                if emit is not None:
                    await emit({"event": AgentEvent.EXECUTION_PROPOSED, "change_set": card})

            execution_tools = build_execution_tools_lc(
                user_id=user_id,
                project_id=project_id,
                conversation_id=conversation_id,
                agent_type=str(AgentType.INSIGHTS),
                on_change_set=_on_change_set,
                log_prefix="insights-v1",
            )
            tools += execution_tools

        # Folders the person attached (issue #603): only a live chat has a
        # desktop app on the other end to answer, and a replay reaches
        # nothing outside its bundle. The same checkpointed pause as the
        # questions: editing a file Duct did not make, and the Trash, wait
        # for the person's yes on a card.
        device_backend = (
            DeviceBackend(session, emit, pause=interrupt_pause)
            if interactive and session is not None and emit is not None and replay is None
            else None
        )
        if device_backend is not None:
            tools.append(build_trash_tool_lc(device_backend))

        # A report the agent designs for a question no shipped report answers
        # (agents/artifacts/runtime.py). A chat only: an unattended run fills
        # a shipped artifact, and the person is here to keep what it builds.
        report_tools: list[Any] = []
        if interactive and deliverable == DELIVERABLE_BRIEF and emit is not None:
            async def _on_report(card: dict) -> None:
                await emit({"event": AgentEvent.ARTIFACT_UPDATED, "artifact": card})

            def _on_built(facts: dict) -> None:
                from service.analytics import capture_event

                capture_event("artifact_created", {"origin": "runtime", "agent": "insights", **facts})

            # The last refused page or app, which a repair patches with edits:
            # the session's, so a rebuilt agent (a new model mid-chat) keeps it.
            kept = getattr(session, "report_drafts", None) if session is not None else None
            if session is not None and kept is None:
                kept = session.report_drafts = {}
            report_args = dict(
                user_id=user_id,
                conversation_id=conversation_id,
                agent_type=str(AgentType.INSIGHTS),
                on_artifact=_on_report,
                on_built=_on_built,
                kept=kept,
                # The canvas watches the report form (``ReportDrafts``).
                stream_arguments=self._canvas,
                on_a_board=self._canvas,
                frames_read=getattr(session, "frames_read", None),
            )
            # Beside an app, the chat may change how that app works for the
            # person asking, after their yes to ChangeApp's card (#982). The
            # yes is the session's, so BuildReport reads the same one.
            app_changes = None
            if self._canvas and session is not None and user_id is not None and replay is None and getattr(session, "beside_app", None) is not None:
                from agents.insights.app_change_tools import AppChanges, build_change_app_tool_lc

                app_changes = getattr(session, "app_changes", None) or AppChanges()
                session.app_changes = app_changes
                tools.append(build_change_app_tool_lc(
                    project_id, user_id=user_id, beside=lambda: getattr(session, "beside_app", None),
                    changes=app_changes, pause=interrupt_pause, model=self.model,
                ))
            report_tools = build_report_tools_lc(
                project_id, **report_args, look=self._looks(session, emit), app_changes=app_changes,
            )
            tools += report_tools
        # The canvas draws a report while it is written (``ReportDrafts``);
        # read by the chat loop below, which streams nothing without it.
        self._drafted = bool(report_tools) and self._canvas

        # The canvas agent opens the frames on its board: ``<board>`` gives it
        # one line on each and says GetArtifact reads the rest. Until
        # 2026-12-15 it said so to an agent that had no such tool. The read
        # alone: what is on the board is written by BuildReport and the files.
        if chat and self._canvas and replay is None:
            read = getattr(session, "frames_read", None)
            # With whose chat it is: their own version of an app (#982) is theirs to read, and nobody else's.
            tools += [t for t in build_artifact_tools_lc(
                project_id, user_id=user_id, on_read=read.append if read is not None else None,
            ) if t.name == GET_ARTIFACT_TOOL]

        # Helpers the model describes itself (agents/insights/spawn.py): a
        # live chat only, where someone watches what they read. Built after
        # BuildReport so an edit_report helper can be given it, and before
        # AskUserQuestion, which no helper may have.
        spawn_tools: list[Any] = []
        roster: Any = None
        if interactive and deliverable == DELIVERABLE_BRIEF and emit is not None and replay is None:
            from agents.insights.spawn import Roster
            from agents.insights.spawn_tools import build_spawn_tool_lc

            # The canvas agent may start a helper and carry on (``background``),
            # so it also gets the tools that look at one, redirect it and stop
            # it. The roster is the session's: it outlives a rebuilt agent.
            if chat and self._canvas and session is not None:
                roster = getattr(session, "helpers", None) or Roster()
                session.helpers = roster
            # A helper's BuildReport shows it nothing: it may run on a model
            # that reads no images, and its loop would keep the pictures.
            unseeing = build_report_tools_lc(project_id, **report_args) if report_tools else []
            spawn_tools = build_spawn_tool_lc(
                tools=[*(t for t in tools if t not in report_tools), *unseeing, *helper_web],
                llm=verify_llm or llm,
                model=(self._verify[1] if verify_llm is not None and self._verify else self.model),
                emit=emit,
                limits=LIMITS,
                identity="" if injected_llm else credential_identity(self._api_key),
                provider=None if injected_llm else self.provider,
                on_done=_helper_finished,
                prior_spend=_helper_spend(conversation_id),
                roster=roster,
                recorder=getattr(session, "recorder", None),
            )
            tools += spawn_tools

        # The skills the canvas agent can load (agents/skills): what each works
        # with is built here and hidden until it is asked for, so a chat that
        # plans no posts pays a line for it. After Spawn, like the sets below:
        # a helper is never handed one.
        skills: Any = None
        audit_web: tuple[str, ...] = ()
        if chat and self._canvas and session is not None and project_id is not None and emit is not None and replay is None:
            from agents.audit.v1.canvas import AUDIT_WEB_TOOLS, build_audit_skill_lc
            from agents.content.v1.skills import build_canvas_skills

            audit_web = AUDIT_WEB_TOOLS
            skills = build_canvas_skills(
                session, project_id, emit,
                api_key=self._api_key, provider=self.provider, model=self.model, thinking=self._thinking,
                gemini_api_key=self._gemini_api_key, web_tools=helper_web, llm=llm, injected_llm=injected_llm,
                guards=subagent_middleware(
                    LIMITS,
                    identity="" if injected_llm else credential_identity(self._api_key),
                    provider=None if injected_llm else self.provider,
                    sees_images=model_sees_images(self.model),
                ),
                # The site audit is the audit's own crawl and report tools,
                # built by it and mounted here: a skill of this chat, never a
                # call into the audit's agent. It opens what this chat may
                # open (``reach``), and its report's digest runs on this run's
                # key, which a caller that brought its own model did not give.
                audit=build_audit_skill_lc(
                    session, project_id, emit, user_id=user_id, conversation_id=conversation_id,
                    api_key="" if injected_llm else self._api_key, provider=self.provider, model=self.model,
                    refuse=reach.refuse,
                ),
            )
            tools += skills.tools
        skill_sets = skills.sets if skills else {}

        # The sets a chat loads on request (agents/core/deferred_tools.py):
        # changes, the designed report and helpers. Everything a lookup needs
        # stays mounted. Chats only: an unattended run has no slow first
        # answer to protect, and its prompt and tools stay as they were.
        # After Spawn, so no helper is ever handed LoadTools.
        toolsets = {
            TOOLSET_CHANGES: execution_tools,
            TOOLSET_REPORT: report_tools,
            TOOLSET_HELPERS: spawn_tools,
        }
        deferred: tuple[str, ...] = ()
        own_middleware: list[Any] = []
        if chat:
            # On the canvas a report is the common turn, not a rare one: a
            # frame is where an analysis ends, so BuildReport stays mounted.
            # Helpers too: behind a load they were asked for in none of 142
            # saved runs, wide jobs included (2026-12-11).
            if self._canvas:
                toolsets.pop(TOOLSET_REPORT)
                toolsets.pop(TOOLSET_HELPERS)
            load_tools, hide_unloaded = deferred_tools(
                {name: (members, TOOLSET_GUIDANCE[name]) for name, members in toolsets.items()} | skill_sets,
                log_prefix="insights-v1",
                words_only=skills.words_only if skills else (),
                companions=skills.companions if skills else None,
            )
            tools += load_tools
            own_middleware += hide_unloaded
            deferred = tuple(name for name, members in toolsets.items() if members and load_tools)

        # What this project's sources can answer, appended to the verifier's
        # task so it stops fetching to find out (checks.coverage_block). With
        # the chat's verifier only: the other wording never reads the block.
        async def _verify_coverage() -> str:
            return await asyncio.to_thread(verify_coverage_block, project_id, user_id)

        helper_tools = pick_read_tools([*tools, *helper_web])
        if web_tools:
            tools += web_tools
            # Before a page is opened, by this agent, a helper it sends or
            # the audit it runs as a skill.
            own_middleware.append(
                tool_sources_middleware((WEB_FETCH_TOOL, SPAWN_TOOL, TASK_TOOL, *audit_web), reach.hear)
            )

        if skills:
            own_middleware += skills.middleware

        if roster is not None:
            from agents.insights.spawn_tools import helpers_end_with_the_turn

            own_middleware.append(helpers_end_with_the_turn(roster))

        if chat:
            own_middleware.append(task_brief_middleware(VERIFY_SUBAGENT_NAME, _verify_coverage))

        # Where SayGoal is mounted, and nowhere else: the canvas agent in a
        # live chat. A lookup states no goal and is never graded; an
        # unattended run and the insights chat never mount this. On the
        # verifier's cheaper model when there is one. Last of this list, so it
        # reads the job before anything else that waits for the turn to end.
        if chat and self._canvas and self._answer_check and emit is not None:
            own_middleware.append(answer_check_middleware(
                verify_llm or llm, skills.limits(LIMITS) if skills else LIMITS,
                on_verdict=_answer_checked, log_prefix="insights-v1",
            ))

        if interactive and session is not None and emit is not None:
            tools.append(
                build_ask_user_tool(
                    session,
                    session_id,
                    emit,
                    # Checkpointed: the question outlives the process that asked
                    # it. This agent always has a checkpointer (below).
                    pause=interrupt_pause,
                    log_prefix="insights-v1",
                    description=ASK_USER_DESCRIPTION,
                )
            )

        # Provider outages and 429/529s end an autonomous run that may already
        # have spent several minutes fetching; one same-provider step down
        # keeps it alive (agents/core/deep_session.fallback_chain). Skipped
        # entirely when the caller injected its own `llm` — that seam is for
        # tests and for callers that have already decided which model to use.
        fallbacks: list[Any] = []
        if not injected_llm:
            fallbacks = fallback_chain(
                self.provider, self.model, self._api_key, self._temperature,
                thinking=self._thinking, cache_key=cache_key,
            )

        # Every sub-agent gets the loop's guards: run limits and the reporting
        # retry, on the same credential identity as the parent.
        guards = subagent_middleware(
            LIMITS,
            identity="" if injected_llm else credential_identity(self._api_key),
            provider=None if injected_llm else self.provider,
        )

        prompt_text = system_prompt or build_insights_system_prompt(
            capabilities=(
                CAPABILITIES_PHASE_3 if interactive else CAPABILITIES_UNATTENDED
            ),
            can_execute=bool(execution_tools),
            can_use_connected_tools=bool(mcp_tools),
            can_build_reports=bool(report_tools),
            can_spawn=bool(spawn_tools),
            deliverable=deliverable,
            sized=chat,
            deferred=deferred,
            canvas=self._canvas,
            web=bool(web_tools),
            can_search=len(web_tools) > 1,
            skills=tuple(skill_sets),
        )
        if on_system_prompt is not None:
            on_system_prompt(prompt_text)

        return build_deep_session_agent(
            llm=llm,
            tools=tools,
            # Integrity checking runs in its own context: the analyst is looking
            # for what matters, the verifier for what is wrong with the data, and
            # mixing the two costs the analyst its whole window before it writes
            # a word. See agents/insights/subagents/verify.py.
            # And the harness's default helper, supplied so it is read-only:
            # left to deepagents it carries every parent tool, the writers and
            # the pause tools included (agents/insights/subagents/general_purpose.py).
            # On the verifier's cheaper model when one was resolved.
            subagents=[
                build_verify_subagent(data_tools, model=verify_llm, middleware=guards, chat=chat),
                build_general_purpose_subagent(helper_tools, model=verify_llm or llm, middleware=guards),
                *(skills.subagents if skills else ()),
            ],
            system_prompt=prompt_text,
            limits=skills.limits(LIMITS) if skills else LIMITS,
            session=session,
            fallbacks=fallbacks,
            prune_seen_images=bool(skills and skills.sees_images),
            planning=False,  # see the module docstring
            middleware=own_middleware,
            # Same condition as the fallback chain, for the same reason: a
            # caller that handed us its own model handed us no credential, so
            # there is nobody to cool down when the provider says no.
            identity="" if injected_llm else credential_identity(self._api_key),
            provider=None if injected_llm else self.provider,
            model=None if injected_llm else self.model,
            device=device_backend,
        )

    # -----------------------------------------------------------------------
    # Run
    # -----------------------------------------------------------------------

    async def run_session(
        self,
        session_id: str,
        emit: Callable,
        *,
        llm: Any = None,
        session: BaseAgentSession | None = None,
        prompt: str = "",
        business_context: str = "",
        user_context: str = "",
        memory: str = "",
        data_sources: str = "",
        about_post: str = "",
        project_id: UUID | None = None,
        user_id: UUID | None = None,
        conversation_id: UUID | None = None,
        remember: bool = True,
        artifact_format: str = DEFAULT_FORMAT,
        autonomy: str = AUTONOMY_ASK,
        start_version: int = 0,
        chat_idle_timeout: float = CHAT_IDLE_TIMEOUT,
        resume: bool = False,
        compress: bool = True,
        replay: dict[tuple[str, str, str], str] | None = None,
        interactive: bool = True,
        execute: bool = True,
    ) -> None:
        """Run the opening turn, then stay open for follow-ups until idle.

        ``resume`` means the conversation already has a thread. What happens
        first depends on what that thread was doing: a parked one re-raises
        the pause it is waiting on (so the UI shows the card again, with
        ``replay`` set so it is not recorded twice), an unfinished one picks up
        from its last checkpoint, and an idle one runs ``prompt`` as a plain
        follow-up — or nothing at all when there is no prompt, which is what
        opening a thread from the desk asks for. Never a greeting.

        Per-project context (memory digest, business context, the user's actual
        question) is assembled into the USER turn — never the system prompt —
        so the cached system prefix stays byte-identical across customers.
        ``artifact_format`` is the user's declared preference and rides there
        for the same reason.

        ``about_post`` names the post a canvas chat was started from. A block
        of its own and never part of ``prompt``: an address in a post's words
        is not one the person pasted, and only those may be opened
        (``agents/core/web_reach.py``).

        ``start_version`` is the highest brief version already stored for this
        conversation, so a resumed session numbers its next brief v(n+1) rather
        than colliding with v1 — the artifact store's (group_id, version) pair
        is unique, and a collision would drop the brief.

        ``autonomy`` is the level this run *operates at* — the route resolves
        it through ``effective_autonomy``, so a model outside the allowlist has
        already been stepped down before it reaches here. It shapes how freely
        the agent asks; what may auto-apply is decided in
        ``service/execution/policy.py`` at propose time, not from this string.
        """
        system_prompt_used = {"text": ""}
        self._project_facts, self._opening = business_context, prompt

        def _build() -> Any:
            return self.build_agent(
                llm=llm,
                session=session,
                session_id=session_id,
                emit=emit,
                project_id=project_id,
                user_id=user_id,
                conversation_id=conversation_id,
                remember=remember,
                compress=compress,
                on_system_prompt=lambda text: system_prompt_used.update(text=text),
                replay=replay,
                interactive=interactive,
                execute=execute,
            )

        async def _rebuild(following: NextRun) -> Rebuilt:
            with moving(self):
                run = following.run
                self.provider, self.model, self._api_key = run.provider, run.model, run.api_key
                self._thinking = following.dials.thinking
                self._verify = (
                    (run.verify_provider, run.verify_model, run.verify_api_key or run.api_key)
                    if run.verify_provider is not None and run.verify_model is not None
                    else None
                )
                return Rebuilt(
                    agent=_build(), provider=self.provider, model=self.model,
                    summariser=self._summariser_model(llm), system_prompt=system_prompt_used["text"],
                    thinking=self._thinking, api_key=self._api_key,
                )

        agent = _build()

        # Three jobs, one pair of hooks, wrapped outermost first: the recorder
        # writes the forensics, the sub-agent hooks move the ladder, and
        # `activity_hooks` emits the cards the transcript shows for the tools
        # on its allowlist — a data pull, a search, a page read, a dispatch.
        on_tool_use, on_tool_result = activity_hooks(
            emit,
            *subagent_step_hooks(
                emit,
                *recorder_tool_hooks(getattr(session, "recorder", None)),
                session_id=session_id,
            ),
        )

        # Version counter for this session's brief. One artifact group per
        # session (the route mints or resumes the group id); each closing tag
        # is the next version of it.
        version = {"n": start_version}
        filed = ScratchPages()

        async def _on_artifact(raw: str, turn_text: str) -> None:
            if await _publish_brief(raw, emit, version) is not None:
                filed.wrapped(raw)

        # On the canvas a table or picture the agent wrote is a frame of the board.
        board = _file_board(session, user_id) if interactive else None

        async def _publish_filed(pauses: list[dict]) -> list[dict]:
            # A turn parked on a card is not over: the page may still be wrapped.
            if not pauses:
                await _publish_scratch(loop.agent, loop.config, filed, emit, version, board=board)
            return pauses

        loop = DeepSession(
            agent,
            session=session,
            emit=emit,
            thread_id=str(conversation_id or session_id),
            limits=LIMITS,
            provider=self.provider,
            model=self.model,
            log_prefix="insights-v1",
            summariser=self._summariser_model(llm),
            on_artifact_close=_on_artifact,
            on_tool_use=_noting(filed, on_tool_use),
            on_tool_result=on_tool_result,
            after_turn=_publish_filed,
            rebuild=_rebuild,
            drafts=ReportDrafts(emit) if self._drafted and emit is not None else None,
        )
        # A resumed thread takes the raw prompt as a follow-up (or nothing, which
        # is what opening a thread from the desk asks for); a fresh one takes the
        # assembled opening turn with the per-project blocks.
        is_resume = resume and conversation_id is not None
        # A resumed thread's history holds the preference it opened with,
        # which may be days old and since changed — one opened under markdown
        # refused HTML twice after the default moved. The current preference
        # rides ahead of the follow-up; with no prompt the route restates it
        # at the first message instead (``_refresh_format``).
        reports = self._canvas and project_id is not None
        opening = _resumed_opening(prompt, artifact_format, memory, reports=reports, cut=take_turn_cut(session) if prompt else "") if is_resume else build_insights_user_prompt(
            prompt=prompt,
            business_context=business_context,
            user_context=user_context,
            memory=memory,
            data_sources=data_sources,
            artifact_format=artifact_format,
            autonomy=autonomy,
            about_post=about_post,
            chat=True,
            reports=reports,
        )
        # A reopened chat comes back with its folders (#603). An opening with
        # no words is no turn at all, so then the first message says it.
        if isinstance(opening, str) and opening.strip() and session is not None:
            note = device.folders_change_note(session)
            if note:
                opening = f"{note}\n\n{opening}"
        # The transcript's USER row is the sentence the person typed. The
        # model read this whole turn, built from blocks the route resolved
        # (memory digest, connector list, profile), under a system prompt that
        # changes with the code. Written down here so a session can be
        # reviewed or replayed against what its answer was actually a
        # function of — see scripts/session_bundle.py and the session-audit
        # skill. Best-effort like every recorder write.
        await announce_context(
            getattr(session, "recorder", None),
            emit,
            run_context(
                agent_type=str(AgentType.INSIGHTS),
                provider=self.provider,
                model=self.model,
                thinking=self._thinking,
                system_prompt=system_prompt_used["text"],
                turn=opening,
                resume=is_resume,
                api_key=self._api_key,
                blocks={
                    "prompt": prompt,
                    "business_context": business_context,
                    "user_context": user_context,
                    "memory": memory,
                    "data_sources": data_sources,
                    "artifact_format": artifact_format,
                    "autonomy": autonomy,
                    "compress": compress,
                },
            ),
        )
        if is_resume and session is not None and getattr(session, "planner", None) is not None:
            from agents.content.v1.skills import restore_board

            await restore_board(session, emit)
        if is_resume and session is not None and getattr(session, "audit", None) is not None:
            from agents.audit.v1.canvas import restore_audit

            await restore_audit(session)
        await loop.run(opening, resume=is_resume, chat_idle_timeout=chat_idle_timeout)

    def _looks(self, session: Any, emit: Callable | None) -> Callable | None:
        """What shows the canvas agent a piece it designed
        (``agents/artifacts/look.py``), or None where nobody's app could draw
        it or the model could not see it."""
        if not self._canvas or session is None or emit is None or not model_sees_images(self.model):
            return None

        async def _look(row: Any, answer: str) -> Look | None:
            # The piece is stored: its frame stops saying it is being written
            # while the agent waits for the picture.
            await ReportDrafts(emit).result(current_tool_call_id() or "", BUILD_REPORT_TOOL, answer, False)
            return await session.looks.at(
                emit, artifact_id=str(row.id), group_id=str(row.group_id), app=bool((row.meta or {}).get("app")),
            )

        return _look

    def _summariser_model(self, llm: Any) -> Any:
        """The model an emergency compaction summarises with: the injected one
        when there is one (a test's fake must not fire a real call), else the
        runner's own."""
        if llm is not None:
            return llm
        return resolve_chat_model(
            self.provider, self.model, self._api_key, self._temperature, thinking=self._thinking
        )

    # -----------------------------------------------------------------------
    # Inspection
    # -----------------------------------------------------------------------

    async def thread_state(self, conversation_id: UUID) -> dict:
        """What a conversation's thread is doing, without running it.

        ``paused`` carries the pauses the thread is parked on, ``unfinished``
        means a run was cut before it ended (a redeploy mid-turn), ``idle`` is
        a thread waiting for its next message. The UI reads this on open so a
        parked question is on screen before any session exists; the desk can
        badge a thread that is waiting on its owner.

        Built on a placeholder model: ``aget_state`` needs a compiled graph to
        work out ``next``, and no model call is ever made. Only what shapes the
        graph matters, so the tools that need a session or a project are left
        out — the checkpoint is read, not extended.
        """
        agent = self.build_agent(
            llm=inspection_chat_model(), remember=False, execute=False, interactive=False
        )
        return await inspect_thread(agent, str(conversation_id), self.model)

    # -----------------------------------------------------------------------
    # Unattended
    # -----------------------------------------------------------------------

    async def run_once(
        self,
        emit: Callable,
        *,
        llm: Any = None,
        prompt: str = "",
        business_context: str = "",
        user_context: str = "",
        memory: str = "",
        data_sources: str = "",
        project_id: UUID | None = None,
        user_id: UUID | None = None,
        conversation_id: UUID | None = None,
        remember: bool = True,
        artifact_format: str = DEFAULT_FORMAT,
        autonomy: str = AUTONOMY_ASK,
        start_version: int = 0,
        compress: bool = True,
    ) -> dict:
        """One turn, nobody watching. Returns the brief it wrote.

        The entry point for a scheduled brief. ``backend/CLAUDE.md`` is explicit
        that the scheduled brief is the product and it can never block on a
        human, so this shape exists to make blocking *impossible* rather than
        discouraged: the tools that pause are not mounted, and the system
        prompt says there is nobody to ask.

        ``emit`` still matters even with no SSE consumer — the caller wraps it
        with ``ArtifactPersister``, so emitting ARTIFACT_VERSION is what stores
        the brief. The return value is for the caller's response body; the
        durable output is the artifact.
        """
        agent = self.build_agent(
            llm=llm,
            session=None,
            emit=emit,
            project_id=project_id,
            user_id=user_id,
            conversation_id=conversation_id,
            remember=remember,
            interactive=False,
            compress=compress,
        )
        written: list[dict] = []
        version = {"n": start_version}
        filed = ScratchPages()

        async def _on_artifact(raw: str, turn_text: str) -> None:
            payload = await _publish_brief(raw, emit, version)
            if payload is not None:
                filed.wrapped(raw)
                written.append(payload)

        thread_id = str(conversation_id or uuid4())
        config = {
            "configurable": {"thread_id": thread_id},
            "recursion_limit": LIMITS.recursion,
        }
        await stream_agent(
            agent,
            build_insights_user_prompt(
                prompt=prompt,
                business_context=business_context,
                user_context=user_context,
                memory=memory,
                data_sources=data_sources,
                artifact_format=artifact_format,
                autonomy=autonomy,
            ),
            emit,
            on_artifact_close=_on_artifact,
            on_tool_use=_noting(filed),
            log_prefix="insights-v1",
            config=config,
            provider=self.provider,
            model=self.model,
            conversation_id=thread_id,
            user_id=str(user_id or ""),
        )
        written += await _publish_scratch(agent, config, filed, emit, version)
        await emit({"event": AgentEvent.PIPELINE_FINISHED, "status": StepStatus.SUCCESS})
        # A run that reached no conclusion worth keeping is reported as such
        # rather than dressed up as an empty brief.
        return written[-1] if written else {}


    async def run_report(
        self,
        emit: Callable,
        *,
        llm: Any = None,
        prompt: str,
        artifact_plan: str,
        artifact_id: str,
        template: str = "",
        business_context: str = "",
        user_context: str = "",
        memory: str = "",
        data_sources: str = "",
        project_id: UUID | None = None,
        user_id: UUID | None = None,
        remember: bool = True,
        connected_tools: bool = False,
        compress: bool = True,
        start_version: int = 0,
        repair_turns: int = RUN_REPAIR_TURNS,
        parse: Callable[[str], ParsedRun] | None = None,
    ) -> ReportResult:
        """One unattended turn that writes a growth report: a run of the
        template's artifact (#645, #646).

        The same agent and tools as ``run_once``, three differences: the
        prompt ends with the run contract instead of the brief's, the
        artifact's plan and data schema ride in the user turn
        (``artifact_plan``, ``prompts/autonomous.artifact_plan_block``), and
        the closing tag is a run held to that schema
        (``agents/insights/artifact_run.py``). A run the schema refuses is not
        lost quietly: the exact problems go back to the model as one more turn
        on the same thread, up to ``repair_turns`` times. A run that still
        fails is not emitted, so nothing is stored and the person keeps the
        report they had. The thread is new each run: a report is a snapshot,
        not a conversation.

        ``emit`` is wrapped by ``ArtifactPersister`` upstream, so emitting
        ARTIFACT_VERSION with the validated run is what stores it.
        ``start_version`` is the version the template's artifact group already
        holds, so a refresh is v(n+1) of the same group rather than a
        collision on ``(group_id, version)`` that drops the new report.

        ``parse`` reads a payload into a run when the artifact is not one Duct
        ships: a report the agent designed is held to the schema its own
        sections derive (``artifact_run.parse_designed_run``), and the caller's
        ``emit`` stores it, because no registered artifact describes it.
        """
        agent = self.build_agent(
            llm=llm,
            session=None,
            emit=emit,
            project_id=project_id,
            user_id=user_id,
            remember=remember,
            interactive=False,
            # A report proposes nothing: the tab reads, the chat acts.
            execute=False,
            compress=compress,
            deliverable=DELIVERABLE_RUN,
            connected_tools=connected_tools,
        )
        result = ReportResult(versions=start_version)

        async def _on_artifact(raw: str, turn_text: str) -> None:
            parsed = parse(raw) if parse is not None else parse_run(raw, artifact_id)
            result.adjusted = parsed.adjusted
            if not parsed.ok:
                result.problems = parsed.problems
                logger.warning("insights: run of %s refused — %s", artifact_id, "; ".join(parsed.problems)[:400])
                return
            result.report = parsed.run
            result.problems = []
            result.versions += 1
            take = result.versions - start_version
            await emit({
                "event": AgentEvent.ARTIFACT_VERSION,
                "version_id": result.versions,
                "label": "Report" if take == 1 else f"Report, take {take}",
                "payload": {
                    "title": parsed.title,
                    "format": RUN_FORMAT,
                    "template": template,
                    "artifact_id": artifact_id,
                    "run": parsed.run,
                    "adjusted": parsed.adjusted,
                },
            })
            logger.info("insights: run of %s %r, %d adjusted", artifact_id, parsed.title, len(parsed.adjusted))

        thread_id = str(uuid4())
        config = {"configurable": {"thread_id": thread_id}, "recursion_limit": LIMITS.recursion}
        common = dict(
            emit=emit,
            on_artifact_close=_on_artifact,
            log_prefix="insights-v1",
            config=config,
            provider=self.provider,
            model=self.model,
            conversation_id=thread_id,
            user_id=str(user_id or ""),
        )
        await stream_agent(
            agent,
            build_insights_user_prompt(
                prompt=prompt,
                business_context=business_context,
                user_context=user_context,
                memory=memory,
                data_sources=data_sources,
                artifact_plan=artifact_plan,
            ),
            **common,
        )
        repairs = 0
        while result.report is None and repairs < repair_turns:
            repairs += 1
            result.repaired = True
            await stream_agent(agent, _repair_prompt(result.problems), **common)
        await emit({"event": AgentEvent.PIPELINE_FINISHED, "status": StepStatus.SUCCESS})
        return result


def _helper_spend(conversation_id: UUID | None) -> Callable | None:
    """What this conversation's helpers spent before this session, for the
    helper budget (agents/insights/spawn.py): the chat's own usage rows. A
    session with no conversation yet has no earlier ones."""
    if conversation_id is None:
        return None

    async def _read() -> float:
        from agents.insights.spawn import HELPER_SCOPE
        from service.usage import scope_spend_usd

        return await asyncio.to_thread(scope_spend_usd, conversation_id, HELPER_SCOPE)

    return _read


def _answer_checked(facts: dict) -> None:
    """One finished job was graded (agents/core/answer_check.py): counts only,
    for the read on how often a job goes back and for which criterion."""
    from service.analytics import capture_event

    capture_event("answer_checked", {"agent": "insights", **facts})


def _helper_finished(facts: dict) -> None:
    """One helper is done (agents/insights/spawn_tools.py): counts only, for
    the read on whether helpers get used and what a fan-out costs."""
    from service.analytics import capture_event

    capture_event("helper_finished", {"agent": "insights", **facts})


def _repair_prompt(problems: list[str]) -> str:
    listed = "\n".join(f"- {p}" for p in problems) or "- the payload was not a JSON object"
    return (
        "The run you wrote does not fit the artifact's data schema, so the app could not "
        "draw it. Each line is where and what:\n"
        f"{listed}\n\n"
        "Write the whole run again inside <duct_artifact> … </duct_artifact> with "
        "`format: run`, as one JSON object and nothing else: the same numbers, with these "
        "fixed. Do not fetch anything again. This is the one retry: if it still does not "
        "fit, nothing is stored."
    )


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _resumed_opening(prompt: str, artifact_format: str, memory: str = "", *, reports: bool = False, cut: str = "") -> str:
    """The follow-up a resumed thread opens with: refreshed memory when the
    route found it stale, then the format preference, that the last turn was
    cut when it was, then the ask."""
    if not prompt:
        return ""
    # A thread reopened days later still believes the date its first turn
    # carried, so the date rides on every resume, after the cached thread.
    parts = [memory.strip(), deliverable_format_block(artifact_format, reports=reports), current_date_block(), cut.strip(), prompt]
    return "\n\n".join(p for p in parts if p)


def _noting(filed: ScratchPages, then: Callable | None = None) -> Callable:
    """The tool hook ``then``, with every call shown to ``filed`` first."""
    async def _on_tool_use(name: str, args: Any, call_id: str) -> None:
        filed.saw(name, args)
        if then is not None:
            await then(name, args, call_id)

    return _on_tool_use


async def _publish_scratch(
    agent: Any, config: dict, filed: ScratchPages, emit: Callable, version: dict,
    board: Callable | None = None,
) -> list[dict]:
    """The turn is over: publish the pages it filed and never showed
    (``scratch_pages``), and on the canvas put the tables and pictures it
    wrote on the board (``board``). Read from the thread, so a page edited
    after it was written is published as it ended up."""
    if not filed.waiting:
        return []
    try:
        files = ((await agent.aget_state(config)).values or {}).get("files")
    except Exception:  # noqa: BLE001 — the write's own text is still in hand
        logger.warning("insights: could not read the scratch files", exc_info=True)
        files = None
    published = [await _publish_brief(page, emit, version) for page in filed.take(files)]
    if published:
        logger.info("insights: published %d page(s) the agent had only filed", len(published))
    for path, content_type, text in filed.take_files(files):
        card = await board(path, content_type, text) if board is not None else None
        if card:
            await emit({"event": AgentEvent.ARTIFACT_UPDATED, "artifact": card})
    return [payload for payload in published if payload is not None]


def _file_board(session: Any, user_id: UUID | None) -> Callable | None:
    """How a file the agent wrote reaches the canvas's board, or None off the
    canvas (an insights chat, a run with no project or no stored thread)."""
    project_id = getattr(session, "artifact_project_id", None)
    conversation_id = getattr(session, "conversation_id", None)
    if not getattr(session, "reports_first", False) or project_id is None or conversation_id is None:
        return None

    async def _keep(path: str, content_type: str, text: str) -> dict | None:
        from agents.core.artifact_tools import artifact_card
        from service.artifact_store import FILE_WRITTEN, store_file

        try:
            row = await asyncio.to_thread(
                store_file,
                project_id=project_id, user_id=user_id, conversation_id=conversation_id,
                agent_type=str(AgentType.INSIGHTS), name=path, content_type=content_type,
                data=text.encode("utf-8"), source=FILE_WRITTEN,
            )
        except Exception:  # noqa: BLE001 — the file is still in the agent's scratch space
            logger.warning("insights: could not put a written file on the board", exc_info=True)
            return None
        return artifact_card(row) if row is not None else None

    return _keep


async def _publish_brief(raw: str, emit: Callable, version: dict) -> dict | None:
    """A closing </duct_artifact>: publish it as the next brief version.

    ``ArtifactPersister`` is wrapped around ``emit`` by the caller, so emitting
    is all it takes to store one — the runner never touches the database.
    Returns the payload, or None when the payload was empty (an empty version
    would be a blank brief in the artifacts list forever).
    """
    brief = parse_brief(raw)
    if not brief.body.strip():
        logger.warning("insights: empty <duct_artifact> payload — nothing to version")
        return None
    version["n"] += 1
    n = version["n"]
    payload = {
        "title": brief.title,
        "format": brief.format,
        "content": brief.body,
        "declared_format": brief.declared_format,
    }
    await emit({
        "event": AgentEvent.ARTIFACT_VERSION,
        "version_id": n,
        "label": brief.label or ("Initial brief" if n == 1 else f"Update {n}"),
        "payload": payload,
    })
    logger.info(
        "insights: brief v%d — %r, %s, %d chars", n, brief.title, brief.format, len(brief.body)
    )
    return payload


