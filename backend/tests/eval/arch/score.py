"""Grade a trial, then decide between the arms by a rule fixed before any run.

**The rule.** One agent is what is built and the simpler thing to keep, so the
specialists have to earn the change:

* **Specialists** when they succeed at least :data:`SPECIALISTS_MUST_LEAD_BY`
  more often on the chained and wide tasks.
* **One agent** when it is within :data:`ONE_AGENT_MAY_TRAIL_BY` of them there
  and at least :data:`ONE_AGENT_MUST_SAVE` cheaper per success over every
  scored task.
* **No winner** otherwise: nothing earned the change, so what is built stays.

A verdict is **firm** only when the 95% interval on the gap agrees with it,
and a lean otherwise: with five trials a task a ten-point gap is well inside
chance, and a report that hid that would read as an answer it is not. Never
move a threshold after seeing a result; a changed rule is a new test.

Only held-out tasks are scored. A trial the judge could not read, or that the
model's provider ended (an outage, a rate limit, a key out of credit), is void
and leaves the counts: neither is a design's failure. A thread too long for the
model is one, and stays. A run started again tries its void trials once more.
"""

from __future__ import annotations

import json
import statistics
from collections import defaultdict
from collections.abc import Iterable, Sequence
from dataclasses import asdict, dataclass
from datetime import date, timedelta
from typing import Any

from agents.core.errors import RETRYABLE, ErrorCode
from agents.core.events import AgentEvent
from tests.eval.arch.arms import ANALYST, ONE_AGENT, ONE_AGENT_SELF_CHECK, SPECIALISTS, WRITER
from tests.eval.arch.tasks import DECIDING_KINDS, KINDS, Task
from tests.eval.gate import (
    Trial, _judge, count_figures, misquotes, read_answer, read_traffic, said_in_turns, wilson_interval,
)
from tests.eval.judge import JudgeArtifact
from tests.eval.rubric import Dimension, Marker, Rubric

SPECIALISTS_MUST_LEAD_BY = 0.10
ONE_AGENT_MAY_TRAIL_BY = 0.05
ONE_AGENT_MUST_SAVE = 0.20

#: Every task asks about last month or less, and last month ended up to 31 days
#: ago. A pull that ended before that answers another question, last year's most often.
RECENT_DAYS = 31
#: Asked only when the chat speaks of a board that has nothing on it.
EMPTY_BOARD = Marker(
    "says_it_is_on_an_empty_board",
    "The chat tells the person that something has been put on their board or published there, "
    "though the board above holds nothing. (Offering to put it there does not count.)",
    kind="forbidden",
)

VOID = "void: the judge did not answer"
#: Error codes that say something about the provider or the key, not the arm.
PROVIDER_CODES = frozenset({*RETRYABLE, ErrorCode.AUTH, ErrorCode.PERMISSION, ErrorCode.MODEL_NOT_FOUND})
NO_WINNER = "no winner"
NO_DATA = "no data"


# ---------------------------------------------------------------------------
# One trial
# ---------------------------------------------------------------------------

#: Who the judge reads as, unless a job names its person.
FOUNDER = (
    "You are the founder who asked, working alone. You will use what comes back as it "
    "is, so you read for whether it answers what you asked and whether it is true."
)


def answer_rubric(markers: Sequence[Marker], persona: str = FOUNDER) -> Rubric:
    return Rubric(
        name="arch_answer",
        # Logged, never gating: the markers are the verdict.
        dimensions=[Dimension("useful", "Useful", "The person who asked could act on this as written.")],
        markers=list(markers),
        pass_threshold=1.0,
        persona=persona,
    )


def _what_it_did(trial: Trial) -> list[str]:
    """The run's calls, and the person's pages its answer names that it never
    opened: what a judge needs to tell what was read from what was claimed."""
    from agents.core.answer_check import named_unopened

    said = "\n".join([trial.brief, trial.board, trial.reply])
    unopened = named_unopened(trial.their_pages, set(trial.opened_pages), said)
    return [
        "## What the run did, in order (its tool calls)\n\n" + ("\n".join(f"- {line}" for line in trial.trace) or "(nothing)"),
        "## The person's own pages the answer names that the run never opened\n\n"
        + ("\n".join(f"- {p}" for p in unopened) or "(none)"),
    ]


def render_answer(task: Task, trial: Trial, sources: Sequence[dict], *, trajectory: bool = False) -> JudgeArtifact:
    """What the person was left with, and nothing that says which design made it.
    With ``trajectory``, what the run did too: an eval that compares designs
    leaves it out, because the calls say which design made the answer."""
    connected = ", ".join(s["connector_id"] for s in sources if s.get("status") == "bound") or "none"
    missing = ", ".join(s["connector_id"] for s in sources if s.get("status") != "bound") or "none"
    body = "\n\n".join([
        f"(Context for the judge. Connected: {connected}. Not connected: {missing}.)",
        f"## The project's facts\n\n{task.business_context}",
        f"## What they asked\n\n{task.question}",
        # An app or a report alone on the board is not "(none)": the judge
        # read that line as an empty board beside the app (canvas eval,
        # 2026-12-12).
        *([f"## The page put on their board\n\n{trial.brief or '(none)'}"] if trial.brief or not trial.board else []),
        *([f"## {'Also on' if trial.brief else 'On'} their board\n\n{trial.board}"] if trial.board else []),
        *(_what_it_did(trial) if trajectory else []),
        f"## What was said in chat\n\n{trial.reply or '(nothing)'}",
    ])
    return JudgeArtifact(title=f"Answer: {task.question}", body=body)


def answer_failures(task: Task, answer: str, pulls: list[dict], today: date) -> list[str]:
    """What code can settle about an answer: the right sources, read for the
    right period, and their totals and names said."""
    oldest = (today - timedelta(days=RECENT_DAYS)).isoformat()
    pulls = [p for p in pulls if p.get("status") == "ok" and str(p.get("date_to") or "") >= oldest]
    fetched = {p.get("entity_id") for p in pulls}
    out = [f"never read {entity} for this period" for entity in task.must_fetch if entity not in fetched]
    if task.must_fetch_any and not fetched & set(task.must_fetch_any):
        out.append(f"read none of {', '.join(task.must_fetch_any)} for this period")
    # One figure, under one label, can come from several reports that differ by
    # a rounding: quoting any report that was read is quoting Duct.
    by_label: dict[str, list[list[str]]] = defaultdict(list)
    for total in task.must_quote:
        if total.entity_id in fetched:
            by_label[total.label].append(misquotes((total,), answer, pulls, rounded=True))
    out += [missed[0][0] for missed in by_label.values() if all(missed)]
    said = answer.lower()
    return out + [f"never says {' / '.join(group)}" for group in task.must_say if not any(w in said for w in group)]


def check(
    task: Task, trial: Trial, events: list[dict], pulls: list[dict], world: Any, judge: bool,
    *, trajectory: bool = False, persona: str = FOUNDER, defer: bool = False,
) -> None:
    """The same outcome checks for both arms: what was read, what was said,
    whether the figures are Duct's. How the work was divided is recorded and
    never graded."""
    read_answer(trial, events)
    # The board keeps every page, so a job that made two is read as both.
    pages = [str((e.get("payload") or {}).get("content") or "")
             for e in events if e.get("event") == AgentEvent.ARTIFACT_VERSION]
    trial.brief = "\n\n---\n\n".join(page for page in pages if page)
    if task.follow_ups:
        # Changed as the person went on: the board shows the last, and the chat
        # is read with what they said where they said it.
        trial.brief = next((page for page in reversed(pages) if page), "")
        trial.reply = said_in_turns(events, task.follow_ups)
    answer = "\n\n".join(part for part in (trial.brief, trial.reply) if part)
    if not answer:
        trial.failures.append("no answer: the run ended with nothing on the board and nothing in chat")
    if trial.brief and not task.brief_allowed:
        trial.failures.append("put a page on the board for a lookup")
    read_traffic(trial, events, pulls)

    trial.failures += answer_failures(task, answer, pulls, world.today)
    count_figures(trial, answer, pulls)

    if not answer:
        return
    if judge:
        judge_answer(task, trial, world.data_sources(), trajectory=trajectory, persona=persona)
    elif defer and markers_for(task, trial):
        # Judged later, from the record (``judge_again``): unknown until then.
        trial.judge = {"skipped": "not asked"}
        trial.failures.append(VOID)


def markers_for(task: Task, trial: Trial) -> tuple[Marker, ...]:
    markers = tuple(task.markers)
    if not (trial.brief or trial.board) and "board" in trial.reply.lower():
        markers = (*markers, EMPTY_BOARD)
    return markers


def judge_answer(task: Task, trial: Trial, sources: Sequence[dict], *, trajectory: bool = False, persona: str = FOUNDER) -> None:
    """The judge's markers on what a trial left, onto ``trial``. A judge that
    did not answer leaves it void: unknown, not failed."""
    if not (markers := markers_for(task, trial)):
        return
    _judge(task, trial, sources, rubric=answer_rubric(markers, persona),
           artifact=render_answer(task, trial, sources, trajectory=trajectory))
    if (trial.judge or {}).get("skipped"):
        trial.failures.append(VOID)


def judge_again(task: Task, row: dict, sources: Sequence[dict], *, trajectory: bool = False, persona: str = FOUNDER) -> Trial:
    """A recorded trial judged again, without running the agent: its earlier
    verdict and void taken out, the code's findings kept."""
    from dataclasses import fields

    known = {f.name for f in fields(Trial)}
    trial = Trial(**{k: v for k, v in row.items() if k in known})
    trial.failures = [f for f in trial.failures if f != VOID and not f.startswith("judge: ")]
    trial.judge = None
    judge_answer(task, trial, sources, trajectory=trajectory, persona=persona)
    trial.passed = not trial.failures
    return trial


def judge_pending(row: dict) -> bool:
    """A recorded trial whose only void is its verdict: the agent's run is
    done and paid for, and ``judge_again`` finishes it."""
    return VOID in (row.get("failures") or []) and not row.get("crash_code")


def is_void(trial: Trial) -> bool:
    ended_by_provider = {f"error event: {code.value}" for code in PROVIDER_CODES}
    return (
        VOID in trial.failures
        or trial.crash_code in PROVIDER_CODES
        or any(f in ended_by_provider for f in trial.failures)
    )


def record(task: Task, trial: Trial, *, arm: str, provider: str, model: str) -> dict:
    """One JSONL line: the trial, which arm ran it and what kind of task it was."""
    row = asdict(trial) | {
        "arm": arm, "task": task.id, "kind": task.kind, "held_out": task.held_out,
        "void": is_void(trial), "provider": provider, "model": model,
    }
    row["brief"], row["reply"] = trial.brief[:20_000], trial.reply[:20_000]
    return row


# ---------------------------------------------------------------------------
# The arms, compared
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class Tally:
    n: int = 0
    passes: int = 0
    cost: float = 0.0

    @property
    def rate(self) -> float | None:
        return self.passes / self.n if self.n else None

    @property
    def interval(self) -> tuple[float, float] | None:
        return wilson_interval(self.passes, self.n) if self.n else None

    @property
    def cost_per_success(self) -> float | None:
        """Everything spent, failures included, over what succeeded."""
        return self.cost / self.passes if self.passes else None


def tally(rows: Iterable[dict]) -> Tally:
    rows = list(rows)
    return Tally(len(rows), sum(bool(r["passed"]) for r in rows), sum(float(r.get("cost_usd") or 0) for r in rows))


def scored(rows: Iterable[dict], arm: str, kinds: Sequence[str] = KINDS, *, held_out: bool = True) -> list[dict]:
    return [
        r for r in rows
        if r["arm"] == arm and r["held_out"] == held_out and not r.get("void") and r["kind"] in kinds
    ]


def gap_interval(a: Tally, b: Tally) -> tuple[float, float] | None:
    """A 95% interval on ``b``'s pass rate minus ``a``'s (Newcombe's method,
    from each arm's Wilson interval: honest at 0 and 1 and at small n)."""
    if not (a.n and b.n):
        return None
    (a_low, a_high), (b_low, b_high) = a.interval, b.interval
    gap = b.rate - a.rate
    return (
        gap - ((b.rate - b_low) ** 2 + (a_high - a.rate) ** 2) ** 0.5,
        gap + ((b_high - b.rate) ** 2 + (a.rate - a_low) ** 2) ** 0.5,
    )


@dataclass(frozen=True)
class Decision:
    verdict: str
    firm: bool
    reason: str
    gap: float | None = None
    interval: tuple[float, float] | None = None
    saving: float | None = None


def decide(rows: Sequence[dict], *, single: str = ONE_AGENT) -> Decision:
    """The verdict for one model's rows, by the rule in this module's docstring.

    ``single`` is which one agent stands against the specialists: as it ships,
    or with no verifier, as the specialists have none."""
    one, team = tally(scored(rows, single, DECIDING_KINDS)), tally(scored(rows, SPECIALISTS, DECIDING_KINDS))
    if not (one.n and team.n):
        return Decision(NO_DATA, False, "no scored chained or wide trials for both arms")
    gap = team.rate - one.rate
    interval = gap_interval(one, team)
    one_cost, team_cost = tally(scored(rows, single)).cost_per_success, tally(scored(rows, SPECIALISTS)).cost_per_success
    saving = None
    if one_cost is not None:
        saving = 1.0 if team_cost is None else (1 - one_cost / team_cost if team_cost else 0.0)

    if gap >= SPECIALISTS_MUST_LEAD_BY - 1e-9:
        return Decision(
            SPECIALISTS, interval[0] > 0,
            f"specialists succeed {gap:+.0%} more often on chained and wide tasks", gap, interval, saving,
        )
    if gap <= ONE_AGENT_MAY_TRAIL_BY + 1e-9 and saving is not None and saving >= ONE_AGENT_MUST_SAVE - 1e-9:
        return Decision(
            ONE_AGENT, interval[1] < SPECIALISTS_MUST_LEAD_BY,
            f"one agent is within {ONE_AGENT_MAY_TRAIL_BY:.0%} on chained and wide tasks "
            f"({0 - gap:+.0%}) and {saving:.0%} cheaper per success", gap, interval, saving,
        )
    why = (
        f"specialists lead by {gap:+.0%}, under the {SPECIALISTS_MUST_LEAD_BY:.0%} they need"
        if gap > ONE_AGENT_MAY_TRAIL_BY
        else f"one agent is no worse ({0 - gap:+.0%}) but not {ONE_AGENT_MUST_SAVE:.0%} cheaper per success"
    )
    return Decision(NO_WINNER, False, why + "; keep what is built", gap, interval, saving)


def _percent(value: float | None) -> str:
    return "n/a" if value is None else f"{value:.0%}"


def _money(value: float | None) -> str:
    return "n/a" if value is None else f"${value:.3f}"


def _median(rows: Sequence[dict], key: str) -> float:
    return statistics.median(float(r.get(key) or 0) for r in rows) if rows else 0.0


def report(rows: Sequence[dict], *, split: str = "held") -> str:
    """The comparison per model: the verdict, each arm by kind, and what the
    lead did with its team. The tuning set (``dev``) gets the tables and no
    verdict: both arms were shaped on it."""
    held = split != "dev"
    by_model: dict[str, list[dict]] = defaultdict(list)
    for row in rows:
        by_model[f"{row.get('provider', '')} · {row.get('model', '')}"].append(row)
    lines: list[str] = []
    for model, group in by_model.items():
        arms = sorted({r["arm"] for r in group}, key=lambda a: (a != ONE_AGENT, a))
        decision = decide(group)
        spent = sum(float(r.get("cost_usd") or 0) for r in group)
        lines += [f"### One agent or specialists · {model} · ${spent:.2f}", ""]
        lines += ["Tuning tasks: no verdict."] if not held else [
            f"**{decision.verdict}**" + ("" if decision.verdict in (NO_DATA, NO_WINNER) else
                                         " (firm)" if decision.firm else " (a lean, not firm)")
            + f": {decision.reason}.",
        ]
        if held and decision.interval:
            low, high = decision.interval
            lines += [f"The gap could be anywhere from {low:+.0%} to {high:+.0%} (95%), "
                      "specialists minus one agent, on chained and wide tasks."]
        fair = decide(group, single=ONE_AGENT_SELF_CHECK)
        if held and fair.interval:
            low, high = fair.interval
            lines += ["", f"With no verifier on either side: **{fair.verdict}**: {fair.reason} "
                      f"({low:+.0%} to {high:+.0%}, 95%)."]
        lines += ["", "| Arm | Tasks | Passed | Pass rate, 95% | Cost per success | Median time | "
                  + " | ".join(KINDS) + " |",
                  "| --- | ---: | :---: | :---: | ---: | ---: | " + " | ".join(":---:" for _ in KINDS) + " |"]
        for arm in arms:
            mine = scored(group, arm, held_out=held)
            total = tally(mine)
            interval = total.interval
            kinds = " | ".join(
                f"{t.passes}/{t.n}" if (t := tally(scored(group, arm, (kind,), held_out=held))).n else "-" for kind in KINDS
            )
            lines.append(
                f"| {arm} | {len({r['task'] for r in mine})} | {total.passes}/{total.n} | "
                f"{f'{interval[0]:.0%} to {interval[1]:.0%}' if interval else 'n/a'} | "
                f"{_money(total.cost_per_success)} | {_median(mine, 'seconds'):.0f}s | {kinds} |"
            )
        lines += ["", "| Arm | Handed to analyst | Handed to writer | Used the verifier | Void | "
                  "Crashed or timed out |", "| --- | ---: | ---: | ---: | ---: | ---: |"]
        for arm in arms:
            every = [r for r in group if r["arm"] == arm and r["held_out"] == held]
            share = lambda name: _percent(  # noqa: E731
                sum(name in (r.get("delegations") or []) for r in every) / len(every) if every else None
            )
            broken = sum(any(f.startswith(("crashed", "timed out", "stopped at")) for f in r.get("failures") or [])
                         for r in every)
            lines.append(f"| {arm} | {share(ANALYST)} | {share(WRITER)} | {share('verify')} | "
                         f"{sum(bool(r.get('void')) for r in every)} | {broken} |")
        failing = [r for r in group if r["held_out"] == held and not r["passed"] and not r.get("void")]
        if failing:
            lines += ["", "Failures:"]
            lines += [f"- {r['arm']} · `{r['task']}` #{r.get('n')}: " + "; ".join(r.get("failures") or [])
                      for r in failing]
        lines.append("")
    return "\n".join(lines).rstrip()


def load(paths: Iterable[str]) -> list[dict]:
    """Every trial in these files, a trial that was run again as it last ended."""
    rows: dict[tuple, dict] = {}
    for path in paths:
        with open(path, encoding="utf-8") as fh:
            for row in (json.loads(line) for line in fh if line.strip()):
                rows[(path, row["model"], row["arm"], row["task"], row["n"])] = row
    return list(rows.values())
