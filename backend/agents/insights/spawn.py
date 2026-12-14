"""Spawn: the insights agent brings in helpers it describes itself (D, canvas plan).

deepagents' ``task`` tool dispatches only to helpers declared when the graph
is built, and a fixed roster is the wrong shape for "read Google Ads and
Search Console side by side, then fix the report". With **Spawn** the model
writes the helper's instructions and names what it may reach; Duct turns the
names into tools from the parent's own set, so a helper shares the parent's
project scope and credentials and never gets a tool the parent lacks.

The rules, each enforced here or by ``tests/test_spawn.py`` rather than by the
prompt:

* **Capabilities are names, tools are Duct's.** ``CAPABILITY_TOOLS`` is the
  only route from a capability to a tool. Nothing on it writes outside the
  one report ``edit_report`` names, asks the person, pauses, proposes a
  change or remembers. Publishing and drafting are not offered: a publish
  must pause for a person, and a pause raised inside a helper has never been
  proven to come back through the parent.
* **Helpers cannot spawn.** ``Spawn`` is on no capability's list.
* **At most four at once.** Parallel readers are where helpers pay; a fifth
  waits for a slot rather than failing.
* **A budget per chat.** Helpers' model calls are added up as they happen; at
  ``COST_CAP_USD`` a running helper stops after its current step and no new
  one starts, for the rest of the conversation. The sum is the chat's own
  usage rows (``model_usage``, scope ``HELPER_SCOPE``), read once when a
  session first spawns, so it survives an idle timeout, a reload and a
  reopened thread without a second record to drift. The parent keeps its own
  run limits.
* **A helper in the background is still the lead's to manage.** Started with
  ``background``, a helper runs while the lead works, and the lead can look
  (``WaitForHelpers``), redirect (``SteerHelper``) and stop (``StopHelper``).
  Before 2026-12-11 Spawn only ever blocked: the lead saw nothing until every
  helper had finished, so it could not drop the rest once one answer settled
  the question. Nothing outlives its owner: a helper still running when the
  turn ends, or when the chat closes, is stopped by code (``Roster``).
* **A finished report is never left unread.** A helper can finish while the
  lead's turn is parked on a question for the person, or after the lead
  stopped looking. Nothing wakes the lead for it: a helper never starts a turn
  or answers for the person. The report waits, and the lead's next model call
  gets it once, as Duct's note (``helper_note``), the way ``WaitForHelpers``
  hands one over. Before 2026-12-14 such a report sat in the roster unread.

Framework-free; the LangChain half is ``agents/insights/spawn_tools.py``.
"""

from __future__ import annotations

import asyncio
import json
from dataclasses import dataclass, field
from enum import StrEnum
from typing import Any

from agents.core.web_tools import WEB_FETCH_TOOL, WEB_SEARCH_TOOL

SPAWN_TOOL = "Spawn"
# agents/insights/report_tools.BUILD_REPORT_TOOL, named here so this module
# stays free of the binder's imports; tests/test_spawn.py holds them equal.
BUILD_REPORT_TOOL = "BuildReport"

WAIT_TOOL = "WaitForHelpers"
STEER_TOOL = "SteerHelper"
STOP_TOOL = "StopHelper"

MAX_PARALLEL = 4
#: How long one WaitForHelpers call may hold the lead: under the idle limits
#: a provider puts on a stream, and short enough to look again.
MAX_WAIT_SECONDS = 240
DEFAULT_WAIT_SECONDS = 120
#: The plan's default (docs/engineering/2026-12-05-canvas-plan.md): covers the
#: estimated 40-cent question with room, and stops a fan-out on a dear model.
COST_CAP_USD = 1.00
#: The usage scope of a helper's model call (``_usage_scope`` in
#: agents/core/lc.py names the others). Its own value, not ``subagent``, so
#: the chat's helper spend can be added up apart from the verifier's.
HELPER_SCOPE = "helper"
MAX_TASK_CHARS = 4000
MAX_NAME_CHARS = 60
#: What a helper's answer may bring back into the parent's context.
MAX_ANSWER_CHARS = 8000
#: How many reports one note to the lead may carry; the rest come at its next
#: model call. Each is already cut at ``MAX_ANSWER_CHARS``.
MAX_NOTE_REPORTS = MAX_PARALLEL
#: ``additional_kwargs.lc_source`` on that note, the way the answer check and
#: both summarisers mark the messages they write: Duct's, not the person's.
HELPER_NOTE_SOURCE = "duct_helper_reports"
#: The note opens with this tag. A message that opens with a tag is Duct's
#: words to the web reach (``agents/core/web_reach._typed``), so an address a
#: helper read cannot pass for one the person typed.
HELPER_NOTE_TAG = "helper_reports"
_HELPER_NOTE = (
    "This is a note from Duct, not a message from the person. Helpers you started in the background "
    f"finished and you had not collected them with {WAIT_TOOL}, so their reports are above, handed over "
    "once, as that tool hands them over. Each is the helper's own account: check its figures before you use them."
)


class Capability(StrEnum):
    READ_DATA = "read_data"
    READ_WEB = "read_web"
    READ_FILES = "read_files"
    EDIT_REPORT = "edit_report"


CAPABILITY_TOOLS: dict[Capability, tuple[str, ...]] = {
    Capability.READ_DATA: ("FetchData", "ReadConnectorNotes", "ListDataSources", "ReadSkill"),
    Capability.READ_WEB: (WEB_SEARCH_TOOL, WEB_FETCH_TOOL),
    Capability.READ_FILES: ("ListArtifacts", "GetArtifact", "SearchMemory", "GetMemory"),
    Capability.EDIT_REPORT: (BUILD_REPORT_TOOL,),
}

CAPABILITY_USE = {
    Capability.READ_DATA: "pull numbers from the person's connected tools",
    Capability.READ_WEB: "search the web and read pages",
    Capability.READ_FILES: "read this project's documents and memory",
    Capability.EDIT_REPORT: "revise the one report named in `report` with BuildReport",
}


def capability_lines() -> str:
    return "\n".join(f"- {c.value}: {CAPABILITY_USE[c]}" for c in Capability)


def check_request(name: str, task: str, capabilities: Any, report: str = "") -> list[str]:
    """What stops a helper from being started, one line each, worded for the
    model to fix and call again."""
    problems: list[str] = []
    if not (name or "").strip():
        problems.append("name: give the helper a short name, shown to the person")
    elif len(name) > MAX_NAME_CHARS:
        problems.append(f"name: at most {MAX_NAME_CHARS} characters, and this one is {len(name)}")
    if not (task or "").strip():
        problems.append("task: say what the helper must do and what to bring back")
    elif len(task) > MAX_TASK_CHARS:
        problems.append(f"task: at most {MAX_TASK_CHARS} characters, and this one is {len(task)}")
    if not isinstance(capabilities, list) or not capabilities:
        problems.append("capabilities: name at least one of " + ", ".join(c.value for c in Capability))
        return problems
    known = {c.value for c in Capability}
    for cap in capabilities:
        if cap not in known:
            problems.append(f"capabilities: {cap!r} is not one of " + ", ".join(sorted(known)))
    if Capability.EDIT_REPORT.value in capabilities and not (report or "").strip():
        problems.append("report: edit_report needs the artifact_id of the report the helper may revise")
    if (report or "").strip() and Capability.EDIT_REPORT.value not in capabilities:
        problems.append("report: only an edit_report helper takes a report")
    return problems


def tool_names_for(capabilities: list[str]) -> set[str]:
    names: set[str] = set()
    for cap in capabilities:
        names.update(CAPABILITY_TOOLS.get(Capability(cap), ()))
    return names


def helper_tools(tools: list[Any], capabilities: list[str]) -> list[Any]:
    """The parent's own tool objects the capabilities allow, in its order. A
    capability whose tools the parent lacks gives nothing, never a new tool."""
    wanted = tool_names_for(capabilities)
    return [t for t in tools if getattr(t, "name", "") in wanted]


def helper_prompt(capabilities: list[str], report: str = "") -> str:
    """The helper's system prompt. One fixed text per set of capabilities,
    plus the report id when it may edit one."""
    lines = [
        "You are a helper a marketing analyst brought in for one task. Do only that task with "
        "the tools you have, then answer in a short report: what you found, each number with "
        "its source and window, and what you could not read.",
        "",
        "- Never invent a number. If a tool cannot answer, say so and move on.",
        "- You cannot ask the person anything, bring in other helpers, propose changes or "
        "remember facts. The analyst does those with your report.",
        "- Write for the analyst, not the person: no greeting, no advice on what to do next "
        "unless the task asks for it.",
        "",
        "What you may do: " + "; ".join(CAPABILITY_USE[Capability(c)] for c in capabilities) + ".",
    ]
    if report:
        lines += [
            "",
            f"The one report you may revise is {report}. Revise it with BuildReport, by edits when "
            "only parts change; it is stored as that report's next version, and only that report.",
        ]
    return "\n".join(lines)


class HelperStatus(StrEnum):
    RUNNING = "running"
    DONE = "done"
    FAILED = "failed"
    STOPPED = "stopped"


@dataclass
class HelperRun:
    """One helper started in the background, from start to its report."""

    id: str
    name: str
    #: The Spawn call that started it: the id of its row in the transcript.
    call_id: str
    task: Any = None
    #: What the lead sent it mid-run (SteerHelper), read at its next step.
    notes: Any = None
    #: Filled as it works: steps taken, the last thing it did, what it cost.
    facts: dict = field(default_factory=dict)
    status: HelperStatus = HelperStatus.RUNNING
    report: str = ""
    #: Whether the lead has been handed the report. It is handed over once.
    collected: bool = False

    def line(self) -> dict[str, Any]:
        """What the lead is told about it: never the report, which is long."""
        return {
            "helper": self.id, "name": self.name, "status": str(self.status),
            "steps": int(self.facts.get("tool_calls") or 0), "last": str(self.facts.get("last") or ""),
        }


class Roster:
    """The helpers one chat has in the background. One per session, so it
    outlives a rebuilt agent and a helper started in one turn can still be
    answered for in the next.

    What it holds stays small: at most ``MAX_PARALLEL`` run at once, the
    chat's budget ends new ones, and a finished report is handed to the lead
    at its next model call (``helper_note``). Closing the chat stops what
    runs and leaves finished reports unread, because the roster goes with
    the session: there is no lead left to read them."""

    def __init__(self) -> None:
        self._runs: dict[str, HelperRun] = {}

    def add(self, name: str, call_id: str) -> HelperRun:
        run = HelperRun(id=f"h{len(self._runs) + 1}", name=name.strip(), call_id=call_id, notes=asyncio.Queue())
        self._runs[run.id] = run
        return run

    def get(self, helper: str) -> HelperRun | None:
        return self._runs.get((helper or "").strip())

    def running(self) -> list[HelperRun]:
        return [r for r in self._runs.values() if r.status == HelperStatus.RUNNING]

    def uncollected(self) -> list[HelperRun]:
        """Running, or finished with a report nobody has read."""
        return [r for r in self._runs.values() if r.status == HelperStatus.RUNNING or not r.collected]

    def unread(self) -> list[HelperRun]:
        """Finished, with a report nobody has read."""
        return [r for r in self._runs.values() if r.status != HelperStatus.RUNNING and not r.collected]

    def collect(self, runs: list[HelperRun]) -> list[dict[str, Any]]:
        """What the lead is told about ``runs``: each one's line, with the
        report of each finished one, which is then collected and never sent
        again. ``WaitForHelpers`` and the note both say it this way."""
        out = []
        for run in runs:
            line = run.line()
            if run.status != HelperStatus.RUNNING and not run.collected:
                run.collected = True
                line["report"] = run.report
            out.append(line)
        return out

    def pick(self, helpers: list[str] | None) -> tuple[list[HelperRun], list[str]]:
        """The runs these ids name (all not yet collected, for none), and the ids that name nothing."""
        if not helpers:
            return self.uncollected(), []
        found = [self._runs[h.strip()] for h in helpers if h.strip() in self._runs]
        return found, [h for h in helpers if h.strip() not in self._runs]

    async def wait(self, runs: list[HelperRun], *, first: bool, seconds: float) -> None:
        """Until one (``first``) or all of ``runs`` have finished, or ``seconds`` pass."""
        pending = [r.task for r in runs if r.status == HelperStatus.RUNNING and r.task is not None and not r.task.done()]
        seconds = max(0.0, min(float(seconds), MAX_WAIT_SECONDS))
        if pending and seconds:
            await asyncio.wait(pending, timeout=seconds, return_when=asyncio.FIRST_COMPLETED if first else asyncio.ALL_COMPLETED)

    def stop(self, run: HelperRun, why: str) -> bool:
        """Stop a running helper. False when it had already finished."""
        if run.status != HelperStatus.RUNNING:
            return False
        run.status = HelperStatus.STOPPED
        run.report = f"Stopped before it finished: {why.strip() or 'no longer needed'}."
        if run.task is not None and not run.task.done():
            run.task.cancel()
        return True

    def stop_all(self, why: str) -> list[HelperRun]:
        return [run for run in self.running() if self.stop(run, why)]


def helper_note(roster: Roster) -> str:
    """Duct's note to the lead with the reports nobody collected, at most
    ``MAX_NOTE_REPORTS`` of them, or "" when there are none. Each report it
    carries is collected, so none is sent twice."""
    runs = roster.unread()[:MAX_NOTE_REPORTS]
    if not runs:
        return ""
    reports = json.dumps({"helpers": roster.collect(runs)}, ensure_ascii=False)
    return f"<{HELPER_NOTE_TAG}>\n{reports}\n</{HELPER_NOTE_TAG}>\n{_HELPER_NOTE}"


@dataclass
class Budget:
    """What this chat's helpers have spent, against the cap. One per session
    (the Spawn tool is built once and serves every follow-up until the
    session goes idle), shared by every helper it starts, so four in parallel
    draw on one sum. ``spawn_tools`` adds what earlier sessions of the same
    conversation spent before the first helper starts."""

    cap: float = COST_CAP_USD
    spent: float = 0.0

    def add(self, cost: float | None) -> None:
        if cost:
            self.spent += float(cost)

    @property
    def exhausted(self) -> bool:
        return self.spent >= self.cap


__all__ = [
    "BUILD_REPORT_TOOL",
    "CAPABILITY_TOOLS",
    "COST_CAP_USD",
    "DEFAULT_WAIT_SECONDS",
    "HELPER_NOTE_SOURCE",
    "HELPER_NOTE_TAG",
    "HELPER_SCOPE",
    "MAX_ANSWER_CHARS",
    "MAX_NOTE_REPORTS",
    "MAX_PARALLEL",
    "MAX_WAIT_SECONDS",
    "SPAWN_TOOL",
    "STEER_TOOL",
    "STOP_TOOL",
    "WAIT_TOOL",
    "Budget",
    "Capability",
    "HelperRun",
    "HelperStatus",
    "Roster",
    "capability_lines",
    "check_request",
    "helper_note",
    "helper_prompt",
    "helper_tools",
    "tool_names_for",
]
