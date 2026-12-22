"""The agent eval gate: run each case k times, check it, and decide.

Tier 1 of docs/engineering/2026-09-27-agent-eval-gating-design.md. What it
adds to the rubric and judge beside it is the plumbing the design found
missing: repeated trials, a three-valued verdict, a budget, and a baseline to
compare against. Deliberately small and ours, because the frameworks each
want to own the agent loop, and the point is to run Duct's own harness.

One trial is one real insights session on a synthetic account
(``tests/eval/cases/``) with the connectors answered by that account and no
database, recorder, memory or execution tools. It passes when every
deterministic check holds and every binary judge marker does; the judge's
1–5 dimensions are logged, never gated.

Verdicts, per case:

* **PASS** — the case passed as often as its baseline says it does.
* **INCONCLUSIVE** — one trial short of that, or the median cost or model
  calls moved more than :data:`DRIFT` either way from the baseline. The CLI
  runs three more trials once before settling on it. Not a block; the PR says
  in one line why it is acceptable.
* **FAIL** — two or more trials short: the change broke the case.

A case's trials run at once, each on its own thread. A cost, call or time
cap stops a trial, a trial that will not stop is abandoned, and the run
budget is checked before each batch.
"""

from __future__ import annotations

import asyncio
import json
import logging
import queue
import re
import statistics
import threading
import time
import uuid
from collections.abc import Sequence
from contextvars import ContextVar
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any, Callable

from tests.eval.rubric import Marker

logger = logging.getLogger(__name__)

PASS = "PASS"
INCONCLUSIVE = "INCONCLUSIVE"
FAIL = "FAIL"

DEFAULT_TRIALS = 3
#: A median cost or call count moving this much, either way, is worth a look:
#: an effort downgrade shows up first as a cost drop with no visible change.
DRIFT = 0.30
BASELINES = Path(__file__).with_name("baselines.json")
#: z for a two-sided 95% interval.
Z_95 = 1.96
#: A judge verdict is one call; a minute is slow, five is a stalled stream.
JUDGE_SECONDS = 300.0
#: A verdict that leaves markers out is asked for again this many times in all.
JUDGE_ATTEMPTS = 2
_MISSING = "missing from judge verdict"

# Figures worth tracing: three or more significant digits, the size of number
# a reader repeats. Percentages, abbreviations (10.7k) and dates are skipped:
# a delta is derived, a rounded restatement cannot be traced, and a date is
# not a figure.
_FIGURE = re.compile(
    r"(?<![\w.%/-])(?:€|\$|£)?(\d{1,3}(?:[,\u202f ]\d{3})+|\d+)(?:\.(\d+))?(?![\d%/kKmM-])"
)
_MIN_SIGNIFICANT = 3


@dataclass(frozen=True)
class QuotedTotal:
    """A figure the brief must quote exactly, read from the pulls the run made.

    ``paths`` are dotted paths into a pull's envelope (``totals.sessions``,
    ``subtotals.channel.Organic Search.sessions``); any window, any one of them.
    """

    entity_id: str
    paths: tuple[str, ...]
    label: str


@dataclass(frozen=True)
class Case:
    id: str
    agent: str
    question: str
    business_context: str
    world: Callable[[], Any]
    must_fetch: tuple[str, ...] = ()
    must_quote: tuple[QuotedTotal, ...] = ()
    markers: tuple[Marker, ...] = ()
    cost_cap_usd: float = 1.0
    max_model_calls: int = 40
    #: A wall clock beside the cost and call caps. OpenRouter keeps a stalled
    #: stream alive with keep-alive bytes, so no read timeout ever fires and
    #: one call hung a six-trial run for three hours on 2026-09-28. A slow
    #: trial has taken eight minutes.
    max_seconds: float = 900.0
    #: A chat, with the prompt and tools a chat has (the lookup lane, the tool
    #: sets loaded on request). Off is the unattended brief every case was.
    interactive: bool = False
    #: Whether the answer is a brief. A lookup's is not: its answer is the
    #: chat reply, a brief written for it is the failure, and the figures are
    #: read from the reply instead.
    expects_brief: bool = True
    #: Tools the run must not have called, the verifier's dispatch above all:
    #: the size of the work is part of what a lookup case grades.
    forbid_tools: tuple[str, ...] = ()


@dataclass
class Trial:
    case_id: str
    n: int
    passed: bool = False
    failures: list[str] = field(default_factory=list)
    cost_usd: float = 0.0
    model_calls: int = 0
    # Summed over the trial's model calls, from TOKEN_USAGE. Input counts the
    # cached tokens too (as LangChain's usage does), so the cache share is
    # cache_read_tokens / input_tokens.
    input_tokens: int = 0
    output_tokens: int = 0
    cache_read_tokens: int = 0
    #: The characters every model call was sent, by part and summed over the
    #: run, its sub-agents included (``tests/eval/meter.sent_chars``).
    sent_chars: dict[str, int] = field(default_factory=dict)
    tool_calls: int = 0
    seconds: float = 0.0
    #: How long the person looked at nothing but progress rows.
    first_words_s: float = 0.0
    fetches: list[list[str]] = field(default_factory=list)
    duplicate_pulls: int = 0
    unknown_entities: list[str] = field(default_factory=list)
    figures: int = 0
    figures_traced: int = 0
    judge: dict | None = None
    #: What grading it cost. Beside ``cost_usd``, never in it: a baseline's
    #: median is the agent's alone.
    judge_cost_usd: float = 0.0
    brief: str = ""
    #: What else sits on the board beside pages (a proposed plan), in words for the judge.
    board: str = ""
    reply: str = ""
    tools: list[str] = field(default_factory=list)
    #: Who the lead handed work to, in order: each ``task`` call's sub-agent.
    delegations: list[str] = field(default_factory=list)
    files: list[str] = field(default_factory=list)
    #: What ended a trial that crashed, as Duct classifies it (``auth``, …).
    crash_code: str = ""
    #: Why each try at a report was refused, in order: BuildReport's own lines,
    #: so a report's first-try rate can be diagnosed from the record.
    refusals: list[list[str]] = field(default_factory=list)
    #: What each BuildReport call sent, in order: the characters of its
    #: arguments and whether it was edits, so a patch's saving is a number.
    report_calls: list[dict] = field(default_factory=list)
    #: The model the agent ran on, so the judge can be of another family.
    agent_model: str = ""
    #: What the run did, in order, as the judge is shown it: each tool call's
    #: name and its arguments, clipped (``trace_line``). Kept so a trial can
    #: be judged again from its record (``tests/eval/arch/score.judge_again``).
    trace: list[str] = field(default_factory=list)
    #: The person's own pages the run's data named, and every page path any
    #: call opened (``agents/core/answer_check.pages_seen``).
    their_pages: list[str] = field(default_factory=list)
    opened_pages: list[str] = field(default_factory=list)
    #: Every address the run's calls sent or its tools returned: what an
    #: answer may cite as read (``cited_unread``).
    urls_seen: list[str] = field(default_factory=list)
    #: Pictures of each page or app the run stored, as drawn (paths on disk).
    shots: list[str] = field(default_factory=list)
    #: On a job that starts from a board: the frames it opened, by title, and
    #: what each frame it built says it rests on. Recorded, never graded.
    frames_opened: list[str] = field(default_factory=list)
    frame_links: list[dict] = field(default_factory=list)
    #: The frames its answer names, of those the job's answer turns on.
    frames_named: list[str] = field(default_factory=list)

    @property
    def provenance(self) -> float | None:
        return self.figures_traced / self.figures if self.figures else None


@dataclass
class CaseResult:
    case_id: str
    verdict: str
    reason: str
    trials: list[Trial]

    @property
    def passes(self) -> int:
        return sum(t.passed for t in self.trials)

    def median(self, attr: str) -> float:
        values = [getattr(t, attr) for t in self.trials]
        return statistics.median(values) if values else 0.0

    @property
    def cost_per_pass(self) -> float | None:
        """Everything the case spent, failed trials included, over the briefs
        that passed: what one good brief costs. None when nothing passed,
        because a cost per nothing is not a number worth printing as one."""
        if not self.passes:
            return None
        return sum(t.cost_usd for t in self.trials) / self.passes

    @property
    def cache_share(self) -> float | None:
        """The share of input tokens read from the provider's cache, over all
        trials. None when no trial reported input: a provider that reports no
        usage is unknown, not a cache that missed everything."""
        read = sum(t.cache_read_tokens for t in self.trials)
        total = sum(t.input_tokens for t in self.trials)
        return read / total if total else None

    @property
    def sent_share(self) -> dict[str, float] | None:
        """What the case's requests were made of: each part's share of the
        characters sent, over all trials. None when no request was seen."""
        from tests.eval.meter import PARTS

        total = sum(sum(t.sent_chars.values()) for t in self.trials)
        if not total:
            return None
        return {part: sum(t.sent_chars.get(part, 0) for t in self.trials) / total for part in PARTS}

    def pass_interval(self) -> tuple[float, float] | None:
        """A 95% Wilson interval on the pass rate. Three trials are few, and
        the interval says how few: 3/3 is 44% to 100%, which is why a single
        run's pass rate is never the whole story."""
        n = len(self.trials)
        if not n:
            return None
        return wilson_interval(self.passes, n)


# ---------------------------------------------------------------------------
# Trials
# ---------------------------------------------------------------------------

#: How long a trial past its clock may take to stop before it is abandoned.
#: On 2026-09-28 a trial cancelled on a stalled OpenRouter stream never
#: finished stopping, and ``asyncio.wait_for`` and ``asyncio.run``'s cleanup
#: both wait for a cancelled task to finish, so the run hung with it.
STOP_GRACE_SECONDS = 60.0

# Each trial's pulls, recorded by one wrapper around ``fetch_entity``: the
# trials of a case run at once, and a context variable is what follows a
# trial into the executor threads its tools run on.
_PULLS: ContextVar[list[dict] | None] = ContextVar("eval_pulls", default=None)


def run_trials(
    case: Case,
    ns: Any,
    *,
    provider: Any,
    model: str,
    api_key: str,
    llm: Any = None,
    judge: bool = True,
    on_done: Callable[[Trial], None] | None = None,
    make_runner: Callable[..., Any] | None = None,
    check: Callable[..., None] | None = None,
    meter_all: bool = False,
) -> list[Trial]:
    """Trials ``ns`` of one case, all at once, each on its own thread and loop.

    At once because a trial is minutes of waiting on a model, and six in a
    row took half an hour. On threads because a thread can be abandoned: one
    still running past its clock, :data:`STOP_GRACE_SECONDS` and the judge's
    is recorded as timed out and left to die with the process. ``on_done``
    sees each trial as it finishes. ``llm`` is the offline seam: a scripted
    fake drives the same harness, so the gate's own plumbing is tested for
    free on every PR.

    ``make_runner`` and ``check`` are for a test that compares two ways of
    building the agent on the same cases (``tests/eval/arch``): the first
    builds the runner a trial drives, the second replaces the brief's checks
    and judge with its own. Without them a trial is the insights gate's.

    ``meter_all`` bills a trial for every model call it made, its sub-agents'
    included (``tests/eval/meter.py``). The gate leaves it off and counts
    the lead's calls only, because its baselines were measured that way.
    """
    from agents.insights import data_tools

    world = case.world()
    real_fetch = data_tools.fetch_entity

    def recording_fetch(entity_id: str, **kw: Any) -> dict:
        result = real_fetch(entity_id, **kw)
        if (pulls := _PULLS.get()) is not None:
            pulls.append(result)
        return result

    working = {n: Trial(case_id=case.id, n=n) for n in ns}
    finished: queue.Queue[Trial] = queue.Queue()

    def run(trial: Trial) -> None:
        try:
            asyncio.run(_run_one(case, trial, world, provider=provider, model=model,
                                 api_key=api_key, llm=llm, judge=judge,
                                 make_runner=make_runner, check=check, meter_all=meter_all))
        except Exception as exc:  # noqa: BLE001 — one trial's crash is that trial's failure
            from agents.core.errors import classify_error

            trial.crash_code = classify_error(exc).value
            trial.failures.append(f"crashed: {type(exc).__name__}: {exc}")
        finished.put(trial)

    done: dict[int, Trial] = {}
    started = time.monotonic()
    deadline = started + case.max_seconds + STOP_GRACE_SECONDS + (JUDGE_SECONDS if judge else 0.0)
    data_tools.fetch_entity = recording_fetch
    try:
        with world.install():
            for trial in working.values():
                threading.Thread(target=run, args=(trial,), name=f"trial-{trial.n}", daemon=True).start()
            while len(done) < len(working):
                try:
                    trial = finished.get(timeout=max(0.0, deadline - time.monotonic()))
                except queue.Empty:
                    break
                done[trial.n] = trial
                if on_done is not None:
                    on_done(trial)
    finally:
        data_tools.fetch_entity = real_fetch

    for n, trial in working.items():
        if n in done:
            continue
        # A copy: the abandoned thread still holds its trial and may write to it.
        done[n] = Trial(
            case_id=case.id, n=n, cost_usd=round(trial.cost_usd, 4), model_calls=trial.model_calls,
            seconds=round(time.monotonic() - started, 1),
            failures=[f"timed out after {case.max_seconds:.0f}s and did not stop; abandoned"],
        )
        if on_done is not None:
            on_done(done[n])
    return [done[n] for n in ns]


def run_trial(case: Case, n: int, **kwargs: Any) -> Trial:
    """One trial, the same way :func:`run_trials` runs several."""
    return run_trials(case, [n], **kwargs)[0]


def _insights_runner(*, provider: Any, model: str, api_key: str) -> Any:
    """The runner every gate trial drives: analyst and verifier on one model."""
    from agents.insights.v1.runner import AutonomousInsightsRunner

    return AutonomousInsightsRunner(
        api_key=api_key, provider=provider, model=model, thinking="",
        verify_provider=provider, verify_model=model, verify_api_key=api_key,
    )


async def _run_one(
    case: Case, trial: Trial, world: Any, *, provider: Any, model: str, api_key: str, llm: Any, judge: bool,
    make_runner: Callable[..., Any] | None = None, check: Callable[..., None] | None = None,
    meter_all: bool = False,
) -> None:
    """One real session on the case's synthetic account, then the checks."""
    from agents.core.events import AgentEvent
    from agents.insights.setup import render_data_sources
    from models.execution import AUTONOMY_ASK
    from tests.eval.models import call_cost

    trial.agent_model = str(getattr(model, "value", model) or "")
    events: list[dict] = []
    pulls: list[dict] = []
    _PULLS.set(pulls)
    runner = (make_runner or _insights_runner)(provider=provider, model=model, api_key=api_key)
    task: asyncio.Task | None = None

    def bill(usage: dict) -> None:
        trial.model_calls += 1
        trial.cost_usd += float(usage.get("cost_usd") or 0.0) or call_cost(
            trial.agent_model, **{k: int(usage.get(k) or 0) for k in ("input_tokens", "output_tokens", "cache_read_tokens")}
        )
        trial.input_tokens += int(usage.get("input_tokens") or 0)
        trial.output_tokens += int(usage.get("output_tokens") or 0)
        trial.cache_read_tokens += int(usage.get("cache_read_tokens") or 0)
        over = trial.cost_usd > case.cost_cap_usd or trial.model_calls > case.max_model_calls
        if over and task is not None and not task.done():
            task.cancel()

    async def emit(event: dict) -> None:
        events.append(event)
        if event.get("event") == AgentEvent.AGENT_MESSAGE_CHUNK and not trial.first_words_s:
            trial.first_words_s = round(time.monotonic() - started, 1)
        # The baselines were recorded when Duct's own count left sub-agents out,
        # so the gate compares the lead alone until they are recorded again.
        if event.get("event") == AgentEvent.TOKEN_USAGE and event.get("scope") != "subagent" and not meter_all:
            bill(event)

    from tests.eval.meter import meter, unwatch, watch

    # Before the task is made: it is created with a copy of this context.
    watch(trial.sent_chars)
    if meter_all:
        meter(model, bill)

    started = time.monotonic()
    session_id = f"eval-{case.id}-{trial.n}-{uuid.uuid4().hex[:6]}"
    task = asyncio.ensure_future(runner.run_session(
        session_id,
        emit,
        llm=llm,
        prompt=case.question,
        business_context=case.business_context,
        data_sources=render_data_sources(world.data_sources(), chat=case.interactive),
        project_id=None,
        user_id=uuid.uuid4(),
        conversation_id=None,
        remember=False,
        artifact_format="markdown",
        autonomy=AUTONOMY_ASK,
        chat_idle_timeout=1.0,
        interactive=case.interactive,
        execute=False,
    ))
    try:
        await asyncio.wait_for(task, timeout=case.max_seconds)
    except asyncio.CancelledError:
        trial.failures.append(
            f"stopped at ${trial.cost_usd:.2f} / {trial.model_calls} model calls "
            f"(caps ${case.cost_cap_usd:.2f} / {case.max_model_calls})"
        )
    except TimeoutError:
        trial.failures.append(f"timed out after {case.max_seconds:.0f}s and {trial.model_calls} model calls")
    unwatch()
    trial.seconds = round(time.monotonic() - started, 1)
    trial.cost_usd = round(trial.cost_usd, 4)
    trial.tools, trial.delegations, trial.files, trial.refusals, trial.report_calls = await _thread_trace(
        # A run on a stored conversation is kept under the conversation's id.
        runner, getattr(runner, "thread_id", "") or session_id, trial=trial,
    )

    if check is not None:
        check(case, trial, events, pulls, world, judge)
    else:
        _check(case, trial, events, pulls)
        if judge and trial.brief:
            _judge(case, trial, world.data_sources())
    trial.passed = not trial.failures


def read_answer(trial: Trial, events: list[dict]) -> None:
    """What the run left the person: the last brief it published, and its chat."""
    from agents.core.events import AgentEvent

    versions = [e for e in events if e.get("event") == AgentEvent.ARTIFACT_VERSION]
    trial.brief = str(((versions[-1].get("payload") or {}).get("content")) or "") if versions else ""
    # The chat side of the run. Without a brief it is the only account of why:
    # the first CI run lost two briefs out of six and could not say how.
    trial.reply = "".join(
        str(e.get("text") or "") for e in events if e.get("event") == AgentEvent.AGENT_MESSAGE_CHUNK
    ).strip()


def said_in_turns(events: list[dict], follow_ups: Sequence[str]) -> str:
    """The chat with the person's later messages where they came, so a reader
    can tell an answer that was right then from the one that stands. Each was
    queued with its number as its id, which the loop echoes as it takes it."""
    from agents.core.events import AgentEvent

    parts: list[str] = []
    for e in events:
        if e.get("event") == AgentEvent.AGENT_MESSAGE_CHUNK:
            parts.append(str(e.get("text") or ""))
        elif e.get("event") == AgentEvent.USER_INPUT_CONSUMED and str(e.get("client_message_id")).isdigit():
            parts.append(f"\n\n**The person then wrote:** {follow_ups[int(e['client_message_id'])]}\n\n**Duct:** ")
    return "".join(parts).strip()


def read_traffic(trial: Trial, events: list[dict], pulls: list[dict]) -> None:
    """What the run did: an error event is a failure, and its calls and pulls
    are counted."""
    from agents.core.events import AgentEvent

    errors = [e for e in events if e.get("event") in (AgentEvent.PIPELINE_FAILED, AgentEvent.STEP_FAILED)]
    if errors:
        trial.failures.append(f"error event: {errors[0].get('code') or errors[0].get('error')}")

    # The lead agent's calls; the verifier's run in a sub-graph and are not
    # drawn as activity, though its pulls are counted below with the rest.
    # A report's frame while it is written (kind ``draft``) is not a call.
    trial.tool_calls = len({
        e.get("activity_id") for e in events if e.get("event") == AgentEvent.TOOL_ACTIVITY and e.get("kind") != "draft"
    })
    trial.fetches = [[p.get("entity_id", ""), p.get("date_from", ""), p.get("date_to", "")] for p in pulls]
    # The session cache answers a repeat before fetch_entity runs, so a
    # duplicate here is one the cache keyed differently.
    trial.duplicate_pulls = len(trial.fetches) - len({tuple(f) for f in trial.fetches})
    trial.unknown_entities = sorted(
        {p.get("entity_id", "") for p in pulls if p.get("status") == "unknown_entity"}
    )


def misquotes(
    want: Sequence[QuotedTotal], answer: str, pulls: list[dict], *, rounded: bool = False,
) -> list[str]:
    """Each total ``answer`` should quote as Duct returned it and does not.
    ``rounded`` also takes the nearest whole number: €3,894 for 3893.69."""
    out = []
    for total in want:
        truths = [
            value for p in pulls if p.get("entity_id") == total.entity_id and p.get("status") == "ok"
            for path in total.paths if (value := dig(p, path)) is not None
        ]
        if truths and not any(quotes(answer, v) or (rounded and quotes(answer, round(v))) for v in truths):
            out.append(f"does not quote {total.label} as Duct totalled it (any of {sorted(set(truths))})")
    return out


def count_figures(trial: Trial, answer: str, pulls: list[dict]) -> None:
    """How many of the answer's figures some pull returned."""
    known = numbers_in(pulls)
    figures = figures_in(answer)
    trial.figures = len(figures)
    trial.figures_traced = sum(1 for f in figures if f in known)


def _check(case: Case, trial: Trial, events: list[dict], pulls: list[dict]) -> None:
    from agents.core.events import AgentEvent

    read_answer(trial, events)
    if not case.expects_brief:
        if trial.brief:
            trial.failures.append("wrote a brief for a lookup")
        if not trial.reply:
            trial.failures.append("no answer: the run ended without a reply")
    elif not trial.brief:
        # The stream parser drops a <duct_artifact> that never closes, and the
        # runner an empty one, so a started brief leaves chunks and no version.
        started = any(e.get("event") == AgentEvent.ARTIFACT_CHUNK for e in events)
        why = "one was started and never published" if started else "the run ended without an artifact"
        if trial.files:
            why += f", having written {', '.join(trial.files)} to its scratch files"
        trial.failures.append(f"no brief: {why}")
    read_traffic(trial, events, pulls)

    fetched_ok = {p.get("entity_id") for p in pulls if p.get("status") == "ok"}
    for entity in case.must_fetch:
        if entity not in fetched_ok:
            trial.failures.append(f"never read {entity}")
    for name in case.forbid_tools:
        if name in trial.tools:
            trial.failures.append(f"called {name}, which this question does not need")

    # Where the answer is: the brief, or the reply when none is expected.
    answer = trial.brief if case.expects_brief else trial.reply

    trial.failures += misquotes(case.must_quote, answer, pulls)
    count_figures(trial, answer, pulls)


#: How BuildReport begins a refusal (``agents/insights/report_tools.py``).
_REFUSED = "The report was not stored"


#: How much of a call's arguments the judge is shown, and how many calls.
TRACE_ARGS_CHARS = 240
TRACE_CALLS = 60
_ADDRESS = re.compile(r"https?://[^\s\"'<>)\]}]+")


def trace_line(name: str, args: Any) -> str:
    text = json.dumps(args or {}, ensure_ascii=False, default=str)
    return f"{name}({text[:TRACE_ARGS_CHARS]}{'…' if len(text) > TRACE_ARGS_CHARS else ''})"


def addresses_in(text: str) -> set[str]:
    """Each address in ``text``, without the punctuation a sentence ends it with."""
    return {a.rstrip(".,;:!?*_`'\"").rstrip("/") for a in _ADDRESS.findall(text or "")}


def _trajectory(trial: Trial, messages: Sequence[Any]) -> None:
    """What the run did and read, onto ``trial``: the calls in order, the
    person's pages its data named, the pages it opened and every address it
    met. The judge reads the first; code reads the rest."""
    from agents.core.answer_check import pages_seen

    calls = [c for m in messages for c in (getattr(m, "tool_calls", None) or ()) if isinstance(c, dict)]
    trial.trace = [trace_line(str(c.get("name") or ""), c.get("args")) for c in calls][-TRACE_CALLS:]
    theirs, opened = pages_seen(list(messages))
    trial.their_pages, trial.opened_pages = theirs, sorted(opened)
    seen: set[str] = set()
    for message in messages:
        seen |= addresses_in(str(getattr(message, "content", "") or ""))
    for call in calls:
        seen |= addresses_in(json.dumps(call.get("args") or {}, ensure_ascii=False, default=str))
    trial.urls_seen = sorted(seen)


async def _thread_trace(
    runner: Any, thread_id: str, *, trial: Trial | None = None,
) -> tuple[list[str], list[str], list[str], list[list[str]], list[dict]]:
    """The tools a run called, in order, the sub-agents it handed work to, the
    files left in its virtual filesystem, each refused BuildReport's lines and
    what each BuildReport call sent, read back from the thread's state.

    Not from the event stream: the file tools draw no activity row, so a
    brief written to ``/brief.md`` instead of a ``<duct_artifact>`` left no
    trace there at all. Read the way ``thread_state`` reads a thread, on a
    placeholder model that is never called.
    """
    from agents.core.lc import inspection_chat_model

    try:
        agent = runner.build_agent(llm=inspection_chat_model(), remember=False, execute=False, interactive=False)
        values = (await agent.aget_state({"configurable": {"thread_id": thread_id}})).values or {}
    except Exception:  # noqa: BLE001 — a trace is diagnosis, never a verdict
        logger.warning("gate: could not read the thread of %s", thread_id, exc_info=True)
        return [], [], [], [], []
    if trial is not None:
        _trajectory(trial, values.get("messages") or ())
    calls = [
        call
        for message in values.get("messages") or ()
        for call in getattr(message, "tool_calls", None) or ()
    ]
    tools = [str(call.get("name", "")) for call in calls]
    delegations = [
        str((call.get("args") or {}).get("subagent_type", ""))
        for call in calls if call.get("name") == "task"
    ]
    refusals = [
        [line[2:] for line in text.splitlines() if line.startswith("- ")] or [text[:300]]
        for message in values.get("messages") or ()
        if getattr(message, "type", "") == "tool" and getattr(message, "name", "") == "BuildReport"
        and (text := str(getattr(message, "content", ""))).startswith(_REFUSED)
    ]
    sent = [
        {"chars": len(json.dumps(call.get("args") or {}, ensure_ascii=False)), "edits": (call.get("args") or {}).get("edits") is not None}
        for call in calls if call.get("name") == "BuildReport"
    ]
    return tools, delegations, sorted(values.get("files") or {}), refusals, sent


def _judge(
    case: Case, trial: Trial, sources: Sequence[dict] = (), *, rubric: Any = None, artifact: Any = None,
) -> None:
    """The judge's markers on a trial. The brief against the insights rubric,
    unless a caller hands in another ``rubric`` and the ``artifact`` it reads."""
    from tests.eval.client import choose_text_judge
    from tests.eval.judge import evaluate
    from tests.eval.meter import meter
    from tests.eval.rubrics.insights_brief import insights_brief_rubric, render_brief_artifact

    outcome: dict[str, Any] = {}

    def bill(usage: dict) -> None:
        trial.judge_cost_usd += usage["cost_usd"]

    def verdict() -> None:
        # A verdict that leaves markers out is the judge failing, not the
        # brief: on 2026-09-28 one came back with all eight missing and the
        # gate failed a brief the judge never read.
        try:
            # This thread's own context, so the agent's calls are not billed here.
            meter(choose_text_judge(trial.agent_model).model, bill)
            for _ in range(JUDGE_ATTEMPTS):
                outcome["card"] = evaluate(
                    rubric or insights_brief_rubric(case.markers),
                    artifact or render_brief_artifact(trial.brief, question=case.question, sources=sources),
                    agent_model=trial.agent_model,
                )
                if not any(_MISSING in f for f in outcome["card"].failures):
                    return
            outcome["error"] = IncompleteVerdict()
        except Exception as exc:  # noqa: BLE001 — a judge outage is not the agent's failure
            outcome["error"] = exc

    # The judge is a blocking call, so no asyncio deadline reaches it. A
    # daemon thread can be abandoned when it stalls, and does not hold the
    # process open at exit the way an executor's worker would.
    worker = threading.Thread(target=verdict, name=f"judge-{trial.n}", daemon=True)
    worker.start()
    worker.join(JUDGE_SECONDS)
    if worker.is_alive() or "error" in outcome:
        reason = "Timeout" if worker.is_alive() else type(outcome["error"]).__name__
        logger.warning("gate: judge unavailable for %s #%d: %s", case.id, trial.n, reason)
        trial.judge = {"skipped": reason}
        return
    card = outcome["card"]
    trial.judge = card.as_dict()
    trial.failures += [f"judge: {f}" for f in card.failures if "marker" in f]


class IncompleteVerdict(Exception):
    """The judge answered, but not about every marker."""


# ---------------------------------------------------------------------------
# Figures
# ---------------------------------------------------------------------------

def dig(envelope: dict, path: str) -> float | None:
    node: Any = envelope
    for part in path.split("."):
        if not isinstance(node, dict) or part not in node:
            return None
        node = node[part]
    return float(node) if isinstance(node, (int, float)) and not isinstance(node, bool) else None


def spellings(value: float) -> set[str]:
    """How a brief may write an exact figure: 10662, 10,662, 10 662, 10.662,
    10,662.00, and one-decimal thousands (10.7k) when that is how it was rounded."""
    out: set[str] = set()
    if float(value).is_integer():
        n = int(value)
        out |= {str(n), f"{n:,}", f"{n:,}".replace(",", " "), f"{n:,}".replace(",", ".")}
        # A whole total written to the cent, as money is: €3,902.00.
        out |= {f"{n}.00", f"{n:,}.00"}
        if n >= 10_000:
            out.add(f"{n / 1000:.1f}k")
    else:
        out |= {f"{value:.2f}", f"{value:,.2f}", f"{value:.1f}"}
    return out


def quotes(text: str, value: float) -> bool:
    return any(re.search(rf"(?<![\d.,]){re.escape(s)}(?!\d|[.,]\d)", text) for s in spellings(value))


def figures_in(text: str) -> list[float]:
    """Figures of three or more significant digits a reader would repeat."""
    out = []
    for match in _FIGURE.finditer(text or ""):
        whole, decimals = re.sub(r"[,\u202f ]", "", match.group(1)), match.group(2) or ""
        if len(whole.lstrip("0")) + len(decimals) < _MIN_SIGNIFICANT:
            continue
        value = float(f"{whole}.{decimals}") if decimals else float(whole)
        if 1900 <= value <= 2100 and not decimals and "," not in match.group(1):
            continue  # a year
        out.append(round(value, 2))
    return out


def numbers_in(pulls: list[dict]) -> set[float]:
    """Every number any pull returned, envelope and rows alike, to two places."""
    found: set[float] = set()

    def walk(node: Any) -> None:
        if isinstance(node, bool):
            return
        if isinstance(node, (int, float)):
            found.add(round(float(node), 2))
        elif isinstance(node, dict):
            for value in node.values():
                walk(value)
        elif isinstance(node, list):
            for value in node:
                walk(value)

    for pull in pulls:
        walk(pull)
    return found


# ---------------------------------------------------------------------------
# Verdicts
# ---------------------------------------------------------------------------

def wilson_interval(passes: int, n: int, z: float = Z_95) -> tuple[float, float]:
    """The Wilson score interval for ``passes`` out of ``n``.

    Chosen over the normal approximation because it stays inside 0 to 1 and
    does not collapse to a zero-width interval at 0/n or n/n, the two results
    a three-trial case produces most."""
    p = passes / n
    denom = 1 + z * z / n
    centre = (p + z * z / (2 * n)) / denom
    half = z * ((p * (1 - p) + z * z / (4 * n)) / n) ** 0.5 / denom
    return max(0.0, centre - half), min(1.0, centre + half)


def baseline_mismatch(baseline: dict | None, model: str) -> str | None:
    """Why ``baseline`` cannot judge a run on ``model``, or None.

    A pass rate and a cost measured on one model say nothing about another.
    When the gate moved from DeepSeek V4 Pro to V4 Flash, about a sixth of the
    cost, every run would have been INCONCLUSIVE on cost drift alone, and each
    would have paid for three more trials to reach the same answer."""
    recorded = (baseline or {}).get("model")
    if recorded and model and recorded != model:
        return f"the baseline was measured on {recorded}; record one on {model} with --write-baseline"
    return None


def decide(case_id: str, trials: list[Trial], baseline: dict | None, *, model: str = "") -> tuple[str, str]:
    """The case's verdict from its trials and its baseline, with the reason."""
    if not trials:
        return INCONCLUSIVE, "no trials ran (budget)"
    if why := baseline_mismatch(baseline, model):
        return INCONCLUSIVE, why
    k = len(trials)
    passes = sum(t.passed for t in trials)
    expected = float((baseline or {}).get("pass_rate", 1.0))
    short = expected * k - passes
    if short >= 2 - 1e-9:
        return FAIL, f"{passes}/{k} passed; the baseline passes {expected:.0%}"
    if short >= 1 - 1e-9:
        return INCONCLUSIVE, f"{passes}/{k} passed; the baseline passes {expected:.0%}"
    for attr, key in (("cost_usd", "median_cost_usd"), ("model_calls", "median_model_calls")):
        base = float((baseline or {}).get(key) or 0)
        if base:
            now = statistics.median(getattr(t, attr) for t in trials)
            if abs(now - base) / base > DRIFT:
                return INCONCLUSIVE, f"median {attr} {now:g} against a baseline of {base:g}"
    return PASS, f"{passes}/{k} passed"


# OpenRouter answers an account that cannot pay for the call with a 402
# ("This request requires more credits, or fewer max_tokens"), which the SDK
# raises as PaymentRequiredResponseError; Google answers a project past its
# own limit with a 429 that names the "monthly spending cap", beside 429s that
# are only a busy minute. Not the agent's failure, and not a reason to show
# the gate red: the run says it was skipped.
_OUT_OF_CREDITS = re.compile(
    r"PaymentRequired|requires more credits|insufficient credits|spending cap|\b402\b", re.I
)


def names_no_credit(text: str) -> bool:
    """Whether a provider's refusal says the account cannot pay."""
    return bool(_OUT_OF_CREDITS.search(text))


def out_of_credits(trials: list[Trial]) -> bool:
    """Whether the account emptied during these trials: any one that crashed on
    it leaves too few to judge the agent by."""
    return any(
        t.crash_code and any(names_no_credit(f) for f in t.failures if f.startswith("crashed:"))
        for t in trials
    )


def baseline_key(baselines: dict, case_id: str, model: str, *, primary: str = "") -> str:
    """Where a case's baseline on ``model`` is kept. The plain case id belongs
    to the model the gate runs on (``primary``, or whichever was measured
    first); any other model's sits beside it as ``case@model``, so a run on
    it is judged against its own numbers and never takes the primary's
    place on a case the primary has not been measured on yet."""
    first = baselines.get(case_id)
    if first:
        return case_id if first.get("model") in (None, model) else f"{case_id}@{model}"
    return case_id if not primary or model == primary else f"{case_id}@{model}"


def baseline_for(baselines: dict, case_id: str, model: str) -> dict | None:
    """The case's baseline measured on ``model``, or the primary's (which
    ``decide`` then calls a mismatch)."""
    return baselines.get(f"{case_id}@{model}") or baselines.get(case_id)


def load_baselines(path: Path = BASELINES) -> dict:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def baseline_entry(result: CaseResult, *, provider: str, model: str, recorded: str) -> dict:
    return {
        "pass_rate": round(result.passes / len(result.trials), 3) if result.trials else 0.0,
        "median_cost_usd": round(result.median("cost_usd"), 4),
        "median_model_calls": result.median("model_calls"),
        "trials": len(result.trials),
        "provider": provider,
        "model": model,
        "recorded": recorded,
    }


# ---------------------------------------------------------------------------
# Report
# ---------------------------------------------------------------------------

def report(results: list[CaseResult], *, provider: str, model: str, spent: float) -> str:
    lines = [
        f"### Agent eval · {provider} · {model} · ${spent:.2f}",
        "",
        "| Case | Verdict | Passed | Pass rate, 95% | Cost per pass | Median cost | Median calls "
        "| Median tokens in / out | Cache read | Sent: system / tools / results / turns | Median time "
        "| Figures traced |",
        "| --- | --- | :---: | :---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ]
    for r in results:
        traced = [t.provenance for t in r.trials if t.provenance is not None]
        interval = r.pass_interval()
        per_pass, share, sent = r.cost_per_pass, r.cache_share, r.sent_share
        lines.append(
            f"| `{r.case_id}` | **{r.verdict}** | {r.passes}/{len(r.trials)} | "
            f"{f'{interval[0]:.0%} to {interval[1]:.0%}' if interval else 'n/a'} | "
            f"{f'${per_pass:.3f}' if per_pass is not None else 'n/a'} | "
            f"${r.median('cost_usd'):.3f} | {r.median('model_calls'):g} | "
            f"{r.median('input_tokens'):,.0f} / {r.median('output_tokens'):,.0f} | "
            f"{f'{share:.0%}' if share is not None else 'n/a'} | "
            f"{' / '.join(f'{v:.0%}' for v in sent.values()) if sent else 'n/a'} | {r.median('seconds'):.0f}s | "
            f"{(statistics.median(traced) if traced else 0):.0%} |"
        )
    for r in results:
        failing = [t for t in r.trials if t.failures]
        if failing or r.verdict != PASS:
            lines += ["", f"**{r.case_id}** — {r.reason}"]
            for t in failing:
                lines += [f"- trial {t.n}: " + "; ".join(t.failures)]
                if not t.brief:
                    lines += [f"  > ended on: {_tail(t.reply) or '(nothing said in chat)'}"]
    return "\n".join(lines)


def _tail(text: str, limit: int = 280) -> str:
    """The end of a reply on one line: where a run that wrote no brief stopped."""
    flat = " ".join(text.split())
    return flat if len(flat) <= limit else "…" + flat[-limit:]


def trial_record(result: CaseResult, trial: Trial, *, provider: str, model: str) -> str:
    """One JSONL line per trial: what CI keeps as an artifact."""
    row = asdict(trial) | {"verdict": result.verdict, "provider": provider, "model": model}
    row["brief"] = trial.brief[:20_000]
    row["reply"] = trial.reply[:20_000]
    return json.dumps(row, default=str)
