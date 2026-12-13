"""Tool sets a session loads on request: ``LoadTools`` and its middleware.

A tool's schema and the prompt section that explains it are read on every
model call of every turn, used or not. Measured on the insights chat
(2026-12-08): thirteen Duct tools at about 4,400 tokens, of which the four
change tools, BuildReport and Spawn were about 2,000, beside 600 tokens of
guidance for them, on a turn that asked what last week's sessions were.
Codex, Claude Code and Hermes all keep rarely used tools behind a search or
load step for the same reason
(``docs/engineering/agent-harness-references.md``).

How it works here:

* Every tool is still **registered** when the graph is built, so the tool
  node can run any of them and nothing about scoping or credentials changes.
* The middleware hides the deferred sets from the **model's** tool list
  until the thread asks for them.
* ``LoadTools(sets=[...])`` returns each set's guidance. From the next model
  call the set's tools are listed.

**What is loaded is read from the thread, never kept beside it.** A set is
loaded when an earlier assistant message called ``LoadTools`` for it, or
called one of its tools. So a resumed conversation, a second worker and a
thread written before this module existed all agree without a new column.
If a compaction ever drops those messages the set is hidden again and the
system prompt's index says how to ask; the cost is one call.

**A load costs one cache miss.** Tools sit ahead of the system prompt in a
provider's cached prefix, so the call after a load re-reads the prefix at
full price, once. That is the trade: every turn that never acts is cheaper
and reads fewer tools; a turn that acts pays one uncached call. It is why
the common tools (data, accounts, memory, questions) are never deferred.

Framework-facing, so listed in ``tests/test_harness_boundaries.py``. A runner
passes plain data in (set names, tool objects, guidance text) and gets a
tool and a middleware back; it imports no framework to do so.
"""

from __future__ import annotations

import json
import logging
from collections import Counter
from typing import Annotated, Any

from langchain.agents.middleware import AgentMiddleware
from langchain_core.tools import StructuredTool
from langgraph.prebuilt import InjectedState
from pydantic import BaseModel, Field, WithJsonSchema

from agents.core.telemetry import tool_span

logger = logging.getLogger(__name__)

LOAD_TOOLS = "LoadTools"
#: The argument naming the sets to load. One call may name several.
LOAD_TOOLS_ARG = "sets"


def _tool_name(tool: Any) -> str:
    """A tool's name whether it is a tool object or a provider's dict spec."""
    if isinstance(tool, dict):
        return str(tool.get("name") or "")
    return str(getattr(tool, "name", "") or "")


def _expand(asked: Any, companions: dict[str, tuple[str, ...]] | None) -> list[str]:
    """``asked`` and the sets each brings with it, in order, each once.
    A skill names its companions (``agents/skills``: ``report`` brings
    ``ui-ux``, ``readability`` and ``accessibility``); every other set has none."""
    out: list[str] = []
    todo = [str(a).strip().lower() for a in ((asked,) if isinstance(asked, str) else asked or ())]
    while todo:
        name = todo.pop(0)
        if name not in out:
            out.append(name)
            todo.extend((companions or {}).get(name, ()))
    return out


def loaded_sets(
    messages: Any, members: dict[str, tuple[str, ...]], companions: dict[str, tuple[str, ...]] | None = None
) -> set[str]:
    """Which of ``members``' sets a thread has loaded, from its own messages.

    ``members`` maps a set's name to its tools' names. A set counts as loaded
    once an assistant message asked for it with LoadTools or called one of
    its tools (a thread older than this module, or a model that named a tool
    it had seen in an earlier turn).
    """
    # A tool two sets share says nothing about which one was loaded.
    shared = Counter(tool for tools in members.values() for tool in tools)
    by_tool = {tool: name for name, tools in members.items() for tool in tools if shared[tool] == 1}
    loaded: set[str] = set()
    for message in messages or ():
        for call in getattr(message, "tool_calls", None) or ():
            name = str(call.get("name") or "")
            if name == LOAD_TOOLS:
                loaded.update(_expand((call.get("args") or {}).get(LOAD_TOOLS_ARG), companions))
            elif name in by_tool:
                loaded.add(by_tool[name])
    return loaded & set(members)


def _in_view(messages: Any, companions: dict[str, tuple[str, ...]] | None = None) -> set[str]:
    """The sets whose rules are still in the thread: asked for by a LoadTools
    call whose answer is there too. A compaction that dropped either leaves
    the set out, so asking again brings the rules back."""
    answered = {getattr(m, "tool_call_id", None) for m in messages or ()} - {None}
    asked = [
        call for message in messages or () for call in getattr(message, "tool_calls", None) or ()
        if call.get("name") == LOAD_TOOLS and call.get("id") in answered
    ]
    return {name for call in asked for name in _expand((call.get("args") or {}).get(LOAD_TOOLS_ARG), companions)}


class _DeferredTools(AgentMiddleware):
    """Hides each deferred set's tools from the model until the thread loads it."""

    def __init__(self, members: dict[str, tuple[str, ...]], companions: dict[str, tuple[str, ...]] | None = None) -> None:
        super().__init__()
        self._members = members
        self._companions = companions

    def _visible(self, request: Any) -> Any:
        try:
            loaded = loaded_sets(request.messages, self._members, self._companions)
            hidden = {
                tool for name, tools in self._members.items() if name not in loaded for tool in tools
            } - {tool for name in loaded for tool in self._members[name]}
            if not hidden:
                return request
            kept = [tool for tool in request.tools if _tool_name(tool) not in hidden]
            return request.override(tools=kept) if len(kept) != len(request.tools) else request
        except Exception:  # noqa: BLE001 — every tool listed is the safe failure
            logger.warning("deferred_tools: could not filter the tool list", exc_info=True)
            return request

    def wrap_model_call(self, request, handler):  # type: ignore[override]
        return handler(self._visible(request))

    async def awrap_model_call(self, request, handler):  # type: ignore[override]
        return await handler(self._visible(request))


def deferred_tools(
    sets: dict[str, tuple[list[Any], str]],
    *,
    log_prefix: str = "agent",
    words_only: tuple[str, ...] = (),
    companions: dict[str, tuple[str, ...]] | None = None,
) -> tuple[list[Any], list[Any]]:
    """``(tools, middleware)`` for a session that defers ``sets``.

    ``sets`` maps a set's name to its tool objects and the guidance LoadTools
    returns for it. A set with no tools is dropped, unless it is named in
    ``words_only``: a skill whose tools are already mounted, which loads its
    words and hides nothing. With none left both lists are empty, so a
    session with nothing to defer mounts nothing. The caller still passes
    every tool to the graph: this adds LoadTools and the middleware that
    hides the rest until asked.

    ``companions`` maps a set to the sets that load with it, in the same call:
    asking for one loads them all, and the thread counts them all as loaded.
    """
    live = {
        name: (tools, guidance) for name, (tools, guidance) in sets.items() if tools or (name in words_only and guidance)
    }
    if not live:
        return [], []
    members = {name: tuple(_tool_name(t) for t in tools) for name, (tools, _g) in live.items()}
    # Only companions that are live here: a skill this chat lacks is not loaded with another.
    joined = {name: tuple(c for c in (companions or {}).get(name, ()) if c in live) for name in live}

    # The names there are, in the schema, so none is made up; one that is made
    # up anyway is still answered, below, not refused.
    SetName = Annotated[str, WithJsonSchema({"type": "string", "enum": list(live)})]

    class LoadToolsArgs(BaseModel):
        sets: list[SetName] = Field(
            description=f"The tool sets to load. Any of: {', '.join(live)}.",
        )
        messages: Annotated[list, InjectedState("messages")] = Field(default_factory=list)

    async def load_tools(sets: list[str], messages: list | None = None) -> str:
        with tool_span(tool_name=LOAD_TOOLS, agent_name=log_prefix):
            asked = [str(s).strip().lower() for s in sets or ()]
            unknown = [s for s in asked if s not in live]
            named = [s for s in dict.fromkeys(asked) if s in live]
            if not named:
                return json.dumps({"status": "unknown_set", "asked": asked, "available": list(live)})
            known = _expand(named, joined)
            brought = [s for s in known if s not in named]
            label = ", ".join(named) + (f", with {', '.join(brought)}" if brought else "")
            callable_now = [t for s in known for t in members[s]]
            parts = [
                f"Loaded: {label}. Yours to call now, in this same turn: "
                f"{', '.join(callable_now)}. Loading is not "
                "news for the person: if the request needs one of these, call it "
                "before you reply, never end the turn saying you will."
                if callable_now
                else f"Loaded: {label}. Its tools are already yours; work by it now, in this same turn."
            ]
            if unknown:
                parts.append(f"No such set: {', '.join(unknown)}. Available: {', '.join(live)}.")
            # Rules already above are pointed at, not said twice: two copies
            # cost twice for the rest of the chat and read as two sets of rules.
            above = _in_view(messages, joined)
            if again := [s for s in known if s in above]:
                parts.append(f"The rules for {', '.join(again)} are above, from when you loaded it: they still hold.")
            parts += [live[s][1] for s in known if live[s][1] and s not in above]
            return "\n\n".join(parts)

    tool = StructuredTool.from_function(
        coroutine=load_tools,
        name=LOAD_TOOLS,
        description=(
            "Load tool sets that are not mounted yet. Returns how to use each set; its "
            "tools are callable as soon as this returns, in the same turn. Call it in the same response as "
            "your other calls, the moment you know a set will be needed. Loading a set "
            "that is already loaded is harmless."
        ),
        args_schema=LoadToolsArgs,
    )
    return [tool], [_DeferredTools(members, joined)]


__all__ = ["LOAD_TOOLS", "LOAD_TOOLS_ARG", "deferred_tools", "loaded_sets"]
