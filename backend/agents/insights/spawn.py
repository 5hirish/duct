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

Framework-free; the LangChain half is ``agents/insights/spawn_tools.py``.
"""

from __future__ import annotations

from dataclasses import dataclass
from enum import StrEnum
from typing import Any

from agents.core.web_tools import WEB_FETCH_TOOL, WEB_SEARCH_TOOL

SPAWN_TOOL = "Spawn"
# agents/insights/report_tools.BUILD_REPORT_TOOL, named here so this module
# stays free of the binder's imports; tests/test_spawn.py holds them equal.
BUILD_REPORT_TOOL = "BuildReport"

MAX_PARALLEL = 4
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
        problems.append(f"name: at most {MAX_NAME_CHARS} characters")
    if not (task or "").strip():
        problems.append("task: say what the helper must do and what to bring back")
    elif len(task) > MAX_TASK_CHARS:
        problems.append(f"task: at most {MAX_TASK_CHARS} characters")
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
            f"The one report you may revise is {report}. Pass the whole report to BuildReport each "
            "time; it is stored as that report's next version, and only that report.",
        ]
    return "\n".join(lines)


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
    "HELPER_SCOPE",
    "MAX_ANSWER_CHARS",
    "MAX_PARALLEL",
    "SPAWN_TOOL",
    "Budget",
    "Capability",
    "capability_lines",
    "check_request",
    "helper_prompt",
    "helper_tools",
    "tool_names_for",
]
