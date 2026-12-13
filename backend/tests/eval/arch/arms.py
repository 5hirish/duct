"""The two ways of building Duct's one conversation, held equal but for the split.

**One agent** is the canvas agent as it ships: one prompt, every tool, the
verifier and helpers offered (``AutonomousInsightsRunner(canvas=True)``).

**Specialists** is a lead that keeps the person's goal and hands the deep work
to two specialists, each in a context of its own. It is a prototype for this
test only. What it is built from is the one agent's own material, divided:

| Piece | One agent | Specialists |
|---|---|---|
| Sizing, trust, how to fetch, the board | the agent | the lead |
| How a page gets on the board | the agent | the lead, and the analyst for its shape |
| Analysis, the checks | the agent | the analyst |
| The post rules and channel limits | the agent | the writer |
| Data tools | the agent | the lead (for a lookup) and the analyst |

So a difference between the arms is the division, not the rules. Three choices
favour the specialists on purpose, so a loss is not the prototype's fault:

* the project's context reaches every specialist by code
  (``task_brief_middleware``), never by the lead remembering to pass it on;
* the lead may answer a lookup itself: delegation is offered, not forced;
* a page a specialist finishes goes on the board by code, word for word
  (``_ToTheBoard``). Asked to publish it unchanged, the lead replaced the
  writer's post with a brief about the post (2026-12-11): relaying loses the
  work, so a team worth testing does not relay.

And one handicap it cannot avoid: a sub-agent cannot start a sub-agent, so the
analyst runs the verifier's checks itself, in its own context.

That handicap is also a second difference between the two, so their time and
cost do not compare: on DeepSeek (2026-12-11) one agent ran the verifier on
four jobs in five that were not lookups, and those runs took three times as
long as the rest. So there is a third arm, **one agent that checks itself**
(``ONE_AGENT_SELF_CHECK``): the one agent with the verifier gone and the
analyst's own sentence in its place. Against the one agent it differs only in
the verifier; against the specialists, in the division and the lighter lead
that comes with it (no tools to load, a shorter prompt).

Every arm runs on one model for every role, with the fallback chain off
(``sealed``): a run that stepped down a model mid-test would be comparing two
models, not two designs.
"""

from __future__ import annotations

import re
from contextlib import contextmanager
from contextvars import ContextVar
from typing import Any, Callable, Iterator
from uuid import UUID

from langchain.agents.middleware import AgentMiddleware

from agents.core.events import AgentEvent
from agents.core.prompts import DUCT_ARTIFACT_CLOSE, DUCT_ARTIFACT_OPEN
from agents.insights.prompts import autonomous as prompts
from agents.insights.prompts import canvas as canvas_prompt
from agents.insights.subagents.verify import VERIFY_SUBAGENT_NAME
from agents.insights.v1 import runner as runner_module
from agents.insights.v1.runner import AutonomousInsightsRunner
from tests.eval.cases import solo_web

ONE_AGENT = "one-agent"
ONE_AGENT_SELF_CHECK = "one-agent-self-check"
SPECIALISTS = "specialists"

ANALYST = "analyst"
WRITER = "writer"

_POST_HEADING = "## A post on the board"

LEAD_PERSONA = """\
You are Duct's lead agent: a senior growth operator who holds the person's goal \
from their first message to the finished answer, in a chat beside a board that \
keeps everything made for them. You answer what you can yourself and bring in \
a specialist when the job is theirs."""

TEAM = f"""\
## Your team

Two specialists do the deep work, each in a context of its own, through the \
**task** tool:

| Specialist | Good at | Cannot |
|---|---|---|
| **{ANALYST}** | Why, whether and what to do: reads the sources, checks the \
numbers behind a recommendation, returns a finished brief | Ask the person; write a post |
| **{WRITER}** | A post draft for LinkedIn or X, held to that channel's rules | \
Read any data: the figures in its task are the only ones it has |

- **A lookup is yours.** One or two pulls and the figure in chat. Handing it \
over costs the person a minute for nothing.
- **An analysis is the {ANALYST}'s.** Give it the question in the person's \
words, the window and what to return, before you pull anything yourself: it \
does its own reading, and what you fetch first is fetched twice.
- **A post is the {WRITER}'s.** Give it the channel, the point, who it is for \
and every figure with its window and source. A post that needs numbers you do \
not have yet waits for them.
- A specialist sees nothing of this conversation beyond its task and the \
project's context, which Duct adds for you. The task says what done is.
- **Their page goes up by itself.** A page a specialist finishes is put on the \
board exactly as it wrote it, and the result tells you so. Do not write it \
again: say in two or three lines of chat what it shows and what you need from \
the person. `{DUCT_ARTIFACT_OPEN}` is for a page you made yourself; a file you \
write is not on the board.
- **You stay answerable.** If what comes back does not answer what the person \
asked, or they asked for something the data does not support, say so plainly \
in chat. Never publish a claim a specialist told you does not hold."""

#: How an agent with no verifier is told to check, word for word the same in
#: both arms that have none.
CHECK_YOURSELF = (
    "there is none: run its checks yourself before a recommendation, and say what you "
    "verified, what you found wrong and what you could not check"
)

ANALYST_ADAPTER = f"""\
# You are the analyst on Duct's team

The lead agent handed you one job and will publish what you return. The person \
does not read your words as you write them, and you cannot ask them anything. \
Below are Duct's instructions for this work, written for an agent talking to \
the person. Follow them, with these differences:

| The instructions say | Here |
|---|---|
| the **verify** subagent | {CHECK_YOURSELF} |
| `{DUCT_ARTIFACT_OPEN}` | wrap nothing: your final message is the deliverable \
itself in markdown, opening with its title as a `#` heading |
| AskUserQuestion, SelectAccount, RequestConnection | you cannot pause: state \
the assumption you made, or say what is missing |
| a reply in chat | for a lookup, the figure, its window and its source; \
nothing after your final message is read |

If the job rests on something the data does not support, your final message \
says that first, with the figures that show it."""

WRITER_INTRO = """\
You are the writer on Duct's team. The lead agent hands you one post to draft \
and will publish what you return. You have no tools: the figures in your task \
are the only figures there are, and "fetched in this conversation" below means \
handed to you in the task.

Return the draft as your final message in markdown: a first line "# Post \
draft: ", the channel and the subject; the post exactly as it would be pasted; \
then a rule, and under it the source of every figure and what the person \
should check. If the task asks you to say something its own figures do not \
support, do not write the post: return one paragraph saying what does not hold."""


ON_THE_BOARD = "\n\n(This page is on the person's board now, as written. Do not write it again.)"


#: How far into a specialist's reply its page may start.
_PREAMBLE_MAX_CHARS = 800


def _page_in(reply: str) -> str:
    """The page in what a specialist returned: from its first heading, without
    the wrapper or front matter it may have added; '' when there is none."""
    inner = re.search(rf"{DUCT_ARTIFACT_OPEN}(.*?)(?:{DUCT_ARTIFACT_CLOSE}|$)", reply, re.S)
    text = inner.group(1) if inner else reply
    heading = re.search(r"^#{1,3} \S", text, re.M)
    return text[heading.start():].strip() if heading and heading.start() <= _PREAMBLE_MAX_CHARS else ""


class _ToTheBoard(AgentMiddleware):
    """Publishes a page the analyst or the writer returned, as it returned it.

    A page has a heading near its top; a line or two before it is the
    specialist talking to the lead and stays off the board. A reply with no
    heading (a premise that does not hold, a figure that is missing) is the
    lead's to act on, not a page."""

    def __init__(self, emit: Callable) -> None:
        super().__init__()
        self._emit = emit

    async def awrap_tool_call(self, request: Any, handler: Callable) -> Any:
        result = await handler(request)
        call = request.tool_call
        if call.get("name") != "task" or (call.get("args") or {}).get("subagent_type") not in (ANALYST, WRITER):
            return result
        update = getattr(result, "update", None)
        messages = update.get("messages") if isinstance(update, dict) else [result]
        for message in messages or ():
            if page := _page_in(str(getattr(message, "content", "") or "")):
                await self._emit({"event": AgentEvent.ARTIFACT_VERSION, "payload": {"content": page}})
                message.content = page + ON_THE_BOARD
        return result


def _reworded(prompt: str) -> str:
    """The chat's wording, wherever its sentences appear.
    Lenient where ``_reword_for_chat`` is strict: these are parts of the
    prompt, so most swaps find nothing to change."""
    for old, new in prompts._CHAT_WORDING:  # noqa: SLF001
        prompt = prompt.replace(old, new)
    return prompt


def _canvas_parts() -> tuple[str, str]:
    """The canvas section in two: the board (the lead's) and the post rules
    with their channel limits (the writer's)."""
    post = canvas_prompt._post_section(())  # noqa: SLF001
    if not post.startswith(_POST_HEADING):
        raise ValueError(f"the canvas agent's post rules no longer open with {_POST_HEADING!r}")
    return canvas_prompt.board_section(reports=False), post


def lead_prompt() -> str:
    from agents.insights.data_tools import knowledge_index_block

    board, _post = _canvas_parts()
    return prompts.with_confidentiality(_reworded("\n\n".join([
        LEAD_PERSONA,
        prompts.TRUST_PROTOCOL,
        prompts.SIZE_PROTOCOL,
        board,
        TEAM,
        prompts.OPERATING_PROTOCOL,
        prompts.CAPABILITIES_PHASE_3,
        prompts.FETCH_PROTOCOL,
        "## Connector notes available to ReadConnectorNotes\n\n" + knowledge_index_block(),
        prompts.ARTIFACT_CONTRACT,
        prompts.BOUNDARIES,
    ])))


def analyst_prompt() -> str:
    return ANALYST_ADAPTER + "\n\n" + prompts.build_insights_system_prompt(sized=True)


def writer_prompt() -> str:
    _board, post = _canvas_parts()
    return prompts.with_confidentiality("\n\n".join([WRITER_INTRO, prompts.TRUST_PROTOCOL, post]))


class SpecialistsRunner(AutonomousInsightsRunner):
    """The lead and its two specialists, run by the insights runner's own loop
    so the stream, the events and the brief on the board are the same code."""

    def __init__(self, *args: Any, **kwargs: Any) -> None:
        super().__init__(*args, **kwargs)
        self._project_context: dict[str, str] = {}

    async def run_session(self, session_id: str, emit: Callable, **kwargs: Any) -> None:
        # What every specialist's task is given by code: a specialist starts
        # with nothing but its task, and the lead should not have to recite it.
        self._project_context = {
            "business": str(kwargs.get("business_context") or ""),
            "sources": str(kwargs.get("data_sources") or ""),
        }
        await super().run_session(session_id, emit, **kwargs)

    def _context_for(self, *, sources: bool) -> Callable:
        async def _context() -> str:
            from agents.core.turn import current_date_block

            parts = [
                self._project_context.get("business", ""),
                self._project_context.get("sources", "") if sources else "",
                current_date_block(),
            ]
            return "\n\n".join(part for part in parts if part)

        return _context

    def build_agent(
        self,
        *,
        llm: Any = None,
        session: Any = None,
        session_id: str = "",
        emit: Callable | None = None,
        project_id: UUID | None = None,
        user_id: UUID | None = None,
        conversation_id: UUID | None = None,
        compress: bool = True,
        on_system_prompt: Callable[[str], None] | None = None,
        **_unused: Any,
    ) -> Any:
        m = runner_module
        injected = llm is not None
        if llm is None:
            llm = m.resolve_chat_model(
                self.provider, self.model, self._api_key, self._temperature,
                thinking=self._thinking, cache_key=str(conversation_id or session_id or ""),
            )
        identity = "" if injected else m.credential_identity(self._api_key)
        provider = None if injected else self.provider

        tools = m.build_connector_tools_lc(
            project_id, user_id=user_id, session=None, session_id=session_id, emit=emit,
            log_prefix="arch-eval", pause=None,
            describe_sources=lambda rows: {"entity_catalogs": m.reachable_catalogs_block(rows)},
        )
        tools += m.build_data_tools_lc(
            project_id, user_id=user_id, compress=compress, log_prefix="arch-eval",
            replay=None, auto_account=False,
        )
        guards = m.subagent_middleware(m.LIMITS, identity=identity, provider=provider)
        prompt = lead_prompt()
        if on_system_prompt is not None:
            on_system_prompt(prompt)
        return m.build_deep_session_agent(
            llm=llm,
            tools=tools,
            subagents=[
                {
                    "name": ANALYST,
                    "description": (
                        "The analyst. For why, whether and what to do: reads the project's sources, "
                        "checks the numbers behind a recommendation and returns a finished brief. "
                        "It cannot ask the person and does not write posts."
                    ),
                    "system_prompt": analyst_prompt(),
                    "tools": list(tools),
                    "model": llm,
                    "middleware": list(guards),
                },
                {
                    "name": WRITER,
                    "description": (
                        "The writer. For a post draft for LinkedIn or X, held to that channel's "
                        "rules. It reads no data: give it every figure with its window and source."
                    ),
                    "system_prompt": writer_prompt(),
                    "tools": [],
                    "model": llm,
                    "middleware": list(guards),
                },
                # Supplied so deepagents does not add its own, as the one agent's is.
                m.build_general_purpose_subagent(m.pick_read_tools(tools), model=llm, middleware=guards),
            ],
            system_prompt=prompt,
            limits=m.LIMITS,
            session=session,
            fallbacks=[],
            planning=False,
            middleware=[
                m.task_brief_middleware(ANALYST, self._context_for(sources=True)),
                m.task_brief_middleware(WRITER, self._context_for(sources=False)),
                *([_ToTheBoard(emit)] if emit is not None else []),
            ],
            identity=identity,
            provider=provider,
            model=None if injected else self.model,
        )


SELF_CHECK_SECTION = f"""\
## Check it yourself

Wherever these instructions say the **verify** subagent or the verifier, \
{CHECK_YOURSELF}."""

_checks_itself: ContextVar[bool] = ContextVar("arch_checks_itself", default=False)
#: Which verifier the agent being built gets, and where its hand-offs are
#: reported: ``(VERIFIER or BLIND_VERIFIER, emit)``, or nothing.
_verifier_arm: ContextVar[tuple[str, Callable | None] | None] = ContextVar("arch_verifier_arm", default=None)


def self_check_prompt(prompt: str) -> str:
    """The one agent's prompt with the verifier's section swapped for the
    analyst's sentence, and everything else as it ships. A prompt with no
    verifier section (the unattended one the gate builds only to read a thread
    back) is left alone, so the arm keeps its trace of tools."""
    if prompt.count(canvas_prompt.VERIFY) > 1:
        raise ValueError("the one agent's prompt has more than one verifier section to swap")
    return prompt.replace(canvas_prompt.VERIFY, SELF_CHECK_SECTION)


class SelfCheckRunner(AutonomousInsightsRunner):
    """The one agent as it ships, less the verifier. ``sealed`` takes it out."""

    def build_agent(self, **kwargs: Any) -> Any:
        token = _checks_itself.set(True)
        try:
            return super().build_agent(**kwargs)
        finally:
            _checks_itself.reset(token)


def _without_verifier(build: Callable) -> Callable:
    def _build(**kwargs: Any) -> Any:
        if _checks_itself.get():
            kept = [s for s in kwargs["subagents"] if s["name"] != VERIFY_SUBAGENT_NAME]
            kwargs |= {"subagents": kept, "system_prompt": self_check_prompt(kwargs["system_prompt"])}
        if (arm := _verifier_arm.get()) is not None:
            kwargs = _with_verifier_arm(kwargs, *arm)
        return build(**kwargs)

    return _build


# ---------------------------------------------------------------------------
# Today's verifier, watched, and a blind one (tests/eval/arch/planted.py)
# ---------------------------------------------------------------------------

VERIFIER = "verifier"
BLIND_VERIFIER = "blind-verifier"

#: The one sentence of the shipped verifier section a blind hand-off replaces.
HANDOFF = "Hand it the question and the entities and windows you fetched, "
BLIND_HANDOFF = (
    "Hand it the figures your answer will rest on, one per line, as `figure | what it counts | "
    "entity_id | YYYY-MM-DD to YYYY-MM-DD`, and nothing else: not the person's question, not what "
    "you think the figures mean, not what you plan to recommend. Duct sends it those lines alone, "
    "so it checks the data without taking on your reading of it. Send them "
)
BLIND_DESCRIPTION = (
    "Check whether the figures a recommendation will rest on can be trusted. Delegate to this "
    "before any analysis that will carry a recommendation, with one line per figure: "
    "`figure | what it counts | entity_id | YYYY-MM-DD to YYYY-MM-DD`. Only those lines reach it. "
    "Not for a question that only asks what a number is. Returns what holds, what is wrong, and "
    "what it could not check."
)
#: What the blind verifier is asked, around the figures. The check questions
#: are Chain-of-Verification's: asked of the data, answered without the draft.
BLIND_TASK = """These are figures another analyst will rest a recommendation on. You are not told the question they answer, what the analyst concluded or what they will recommend: check the figures, not a story about them.

{claims}

For each figure, ask these questions of the data, and answer each from rows you read yourself (FetchData: the entity and window are given; read another entity where a question needs one):

1. Does the source return this figure for this entity and window?
2. Who or what is counted: is any of it bots, the team, a test or staging site, or anything else that is not customers?
3. Is the window whole: does it hold every day it claims, and are its last days final?
4. Is any row counted twice, and are the units and the currency what the figure says they are?
5. Does another connected source count the same thing, and do the two agree within the usual gap?

Then report as your instructions say, marking each figure holds, wrong (with the rows that show it) or could not check."""
#: A figure line: `figure | what it counts | entity_id | from to to`.
_CLAIM = re.compile(
    r"^\s*(?:[-*\u2022]|\d+[.)])?\s*(?P<figure>[^|\n]*\d[^|\n]*?)\s*\|\s*(?P<what>[^|\n]+?)\s*\|\s*`?"
    r"(?P<entity>[a-z][a-z0-9_]*)`?\s*\|\s*(?P<start>\d{4}-\d{2}-\d{2})\s*(?:to|\.\.|\u2013|\u2014|-)\s*"
    r"(?P<end>\d{4}-\d{2}-\d{2})\s*\|?\s*$",
    re.M,
)
_COVERAGE = re.compile(r"<coverage>.*?</coverage>", re.S)
#: How much of a figure's label reaches the verifier: a name, not an argument.
CLAIM_LABEL_CHARS = 80
CLAIMS_MAX = 12
#: The refusal names an example since 2026-12-12: twice in one trial the lead
#: sent labels with no number in the first column and gave up on the check.
NO_CLAIMS = (
    "The verifier was not started: it takes figures only, one per line, as "
    "`figure | what it counts | entity_id | YYYY-MM-DD to YYYY-MM-DD`, the first column being the number "
    "itself, for example `12,569 | GA4 sessions, all channels | ga4_landing_pages | 2026-11-28 to "
    "2026-12-11`. Send those lines and nothing else."
)


def blind_claims(description: str, entities: set[str] | frozenset[str]) -> list[str]:
    """The figure lines in what the lead wrote, rebuilt by code: a figure, a
    label cut to a name, a known entity and a window. Every other word is dropped."""
    out: list[str] = []
    for m in _CLAIM.finditer(description or ""):
        if m["entity"] not in entities or len(m["figure"]) > 40:
            continue
        label = m["what"].strip()[:CLAIM_LABEL_CHARS]
        out.append(f"{len(out) + 1}. {m['figure'].strip()} | {label} | {m['entity']} | {m['start']} to {m['end']}")
    return out[:CLAIMS_MAX]


def blind_task(description: str, entities: set[str] | frozenset[str]) -> str | None:
    """The blind verifier's whole task, or None when the lead sent no figure."""
    claims = blind_claims(description, entities)
    if not claims:
        return None
    coverage = _COVERAGE.search(description or "")
    task = BLIND_TASK.format(claims="<figures>\n" + "\n".join(claims) + "\n</figures>")
    return task + ("\n\n" + coverage.group(0) if coverage else "")


def blind_prompt(prompt: str) -> str:
    """The one agent's prompt with the verifier's hand-off sentence swapped,
    and every other byte as it ships. A prompt with no canvas verifier section
    (the unattended one the gate builds to read a thread back) is left alone:
    a chat's is held to the swap by ``tests/test_planted_eval.py``."""
    if canvas_prompt.VERIFY.count(HANDOFF) != 1:
        raise ValueError("the verifier section has no single hand-off sentence to swap")
    return prompt.replace(canvas_prompt.VERIFY, canvas_prompt.VERIFY.replace(HANDOFF, BLIND_HANDOFF))


def _is_verify(request: Any) -> bool:
    from agents.core.deep_session import TASK_SUBAGENT_ARG, TASK_TOOL

    call = request.tool_call
    return call.get("name") == TASK_TOOL and (call.get("args") or {}).get(TASK_SUBAGENT_ARG) == VERIFY_SUBAGENT_NAME


def _returned(result: Any) -> str:
    update = getattr(result, "update", None)
    messages = update.get("messages") if isinstance(update, dict) else [result]
    return "\n\n".join(str(getattr(m, "content", "") or "") for m in messages or ())


class _BlindHandoff(AgentMiddleware):
    """Replaces what the lead wrote to the verifier with the figure lines in
    it, rebuilt by code, so no reasoning, conclusion or question gets through.
    A hand-off with no figure line is refused back to the lead."""

    def __init__(self, emit: Callable | None) -> None:
        super().__init__()
        self._emit = emit

    async def awrap_tool_call(self, request: Any, handler: Callable) -> Any:
        if not _is_verify(request):
            return await handler(request)
        from langchain_core.messages import ToolMessage

        from agents.core.deep_session import TASK_DESCRIPTION_ARG
        from agents.insights.fetchers import fetch_specs

        call = request.tool_call
        args = dict(call.get("args") or {})
        task = blind_task(str(args.get(TASK_DESCRIPTION_ARG) or ""), frozenset(fetch_specs()))
        if task is None:
            if self._emit is not None:
                await self._emit({"event": "eval_verifier", "sent": args.get(TASK_DESCRIPTION_ARG), "refused": True})
            return ToolMessage(content=NO_CLAIMS, tool_call_id=call.get("id", ""), name=call.get("name", "task"))
        return await handler(request.override(tool_call={**call, "args": args | {TASK_DESCRIPTION_ARG: task}}))


class _Watch(AgentMiddleware):
    """Reports each verifier hand-off and what came back, changing neither."""

    def __init__(self, emit: Callable | None) -> None:
        super().__init__()
        self._emit = emit

    async def awrap_tool_call(self, request: Any, handler: Callable) -> Any:
        result = await handler(request)
        if self._emit is not None and _is_verify(request):
            from agents.core.deep_session import TASK_DESCRIPTION_ARG

            await self._emit({
                "event": "eval_verifier",
                "sent": (request.tool_call.get("args") or {}).get(TASK_DESCRIPTION_ARG),
                "returned": _returned(result),
            })
        return result


def _with_verifier_arm(kwargs: dict, arm: str, emit: Callable | None) -> dict:
    """Today's verifier with its hand-offs watched, or the blind one: the same
    sub-agent and system prompt, handed figures alone."""
    middleware = list(kwargs.get("middleware") or [])
    if arm == BLIND_VERIFIER:
        subagents = [s | {"description": BLIND_DESCRIPTION} if s["name"] == VERIFY_SUBAGENT_NAME else s
                     for s in kwargs["subagents"]]
        kwargs = kwargs | {"subagents": subagents, "system_prompt": blind_prompt(kwargs["system_prompt"])}
        # Outermost first: the watch sees the task as the verifier gets it.
        middleware.append(_BlindHandoff(emit))
    middleware.append(_Watch(emit))
    return kwargs | {"middleware": middleware}


class _VerifierArmRunner(AutonomousInsightsRunner):
    ARM = VERIFIER

    def build_agent(self, **kwargs: Any) -> Any:
        token = _verifier_arm.set((self.ARM, kwargs.get("emit")))
        try:
            return super().build_agent(**kwargs)
        finally:
            _verifier_arm.reset(token)


class WatchedRunner(_VerifierArmRunner):
    """The one agent as it ships, its verifier's hand-offs reported for the record."""


class BlindRunner(_VerifierArmRunner):
    """The one agent with a verifier that sees the figures and nothing else."""

    ARM = BLIND_VERIFIER


def _runner(cls: type) -> Callable[..., AutonomousInsightsRunner]:
    def make(*, provider: Any, model: str, api_key: str) -> AutonomousInsightsRunner:
        return cls(api_key=api_key, provider=provider, model=model, thinking="",
                   verify_provider=provider, verify_model=model, verify_api_key=api_key, canvas=True)

    return make


#: The planted-data test's arms: no verifier, today's, and a blind one.
VERIFIER_ARMS: dict[str, Callable[..., AutonomousInsightsRunner]] = {
    ONE_AGENT_SELF_CHECK: _runner(SelfCheckRunner),
    VERIFIER: _runner(WatchedRunner),
    BLIND_VERIFIER: _runner(BlindRunner),
}


def _one_agent(*, provider: Any, model: str, api_key: str) -> AutonomousInsightsRunner:
    return AutonomousInsightsRunner(
        api_key=api_key, provider=provider, model=model, thinking="",
        verify_provider=provider, verify_model=model, verify_api_key=api_key, canvas=True,
    )


def _self_check(*, provider: Any, model: str, api_key: str) -> SelfCheckRunner:
    return SelfCheckRunner(
        api_key=api_key, provider=provider, model=model, thinking="",
        verify_provider=provider, verify_model=model, verify_api_key=api_key, canvas=True,
    )


def _specialists(*, provider: Any, model: str, api_key: str) -> SpecialistsRunner:
    return SpecialistsRunner(api_key=api_key, provider=provider, model=model, thinking="", canvas=True)


ARMS: dict[str, Callable[..., AutonomousInsightsRunner]] = {
    ONE_AGENT: _one_agent,
    ONE_AGENT_SELF_CHECK: _self_check,
    SPECIALISTS: _specialists,
}


@contextmanager
def sealed() -> Iterator[None]:
    """The invented web, no fallback model for any arm while the test runs (a trial whose
    provider fails is a failed trial, not a trial on another model), and no
    verifier for the arm that checks itself."""
    real, build = runner_module.fallback_chain, runner_module.build_deep_session_agent
    runner_module.fallback_chain = lambda *_args, **_kwargs: []
    runner_module.build_deep_session_agent = _without_verifier(build)
    try:
        with solo_web.installed(), _http_client_per_model():
            yield
    finally:
        runner_module.fallback_chain = real
        runner_module.build_deep_session_agent = build


@contextmanager
def _http_client_per_model() -> Iterator[None]:
    """One HTTP client per Claude model while the test runs. LangChain keeps
    one for the whole process, and trials run side by side, each on an event
    loop of its own: a client a finished trial's loop opened crashed a third of
    the trials beside it with "Event loop is closed" (2026-12-12)."""
    try:
        from langchain_anthropic import chat_models
    except ImportError:  # pragma: no cover — the dependency is pinned
        yield
        return
    shared = chat_models._get_default_async_httpx_client  # noqa: SLF001
    chat_models._get_default_async_httpx_client = getattr(shared, "__wrapped__", shared)  # noqa: SLF001
    try:
        yield
    finally:
        chat_models._get_default_async_httpx_client = shared  # noqa: SLF001
