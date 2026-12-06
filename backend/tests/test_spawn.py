"""Spawn: helpers the insights agent describes itself (agents/insights/spawn.py).

What must hold, by code rather than by prompt: a helper gets only the
parent's own tools its capabilities name, never a writer, a pause or Spawn
itself; at most four run at once; an edit_report helper reaches exactly one
report; helpers' model calls are priced, emitted and stop at the budget; and
a helper's tool calls are rows under the Spawn row.
"""

from __future__ import annotations

import asyncio
import json
from typing import Any

import pytest
from langchain_core.messages import AIMessage, HumanMessage
from langchain_core.outputs import ChatGeneration, ChatResult
from langchain_core.tools import StructuredTool
from pydantic import BaseModel

from agents.core.activity import ACTIVITY_TOOLS
from agents.core.events import AgentEvent
from agents.core.tool_calls import executing_tool_call
from agents.insights.report_tools import BUILD_REPORT_TOOL, BuildReportArgs
from agents.insights.spawn import (
    HELPER_SCOPE,
    BUILD_REPORT_TOOL as SPAWN_BUILD_REPORT,
    CAPABILITY_TOOLS,
    SPAWN_TOOL,
    Budget,
    check_request,
    helper_prompt,
    helper_tools,
)
from agents.insights.spawn_tools import build_spawn_tool_lc
from tests.fakes import ToolCallingFake

from agents.insights.v1.runner import LIMITS  # noqa: E402 — the limits helpers run under


# ---------------------------------------------------------------------------
# What a helper may reach
# ---------------------------------------------------------------------------

def test_no_capability_reaches_a_writer_a_pause_or_spawn():
    reachable = {name for names in CAPABILITY_TOOLS.values() for name in names}
    writers = {
        "ProposeChanges", "RollbackChangeSet", "RememberFact", "CreateArtifact", "UpdateArtifact",
        "RewriteArtifact", "AskUserQuestion", "RequestConnection", "SelectAccount", "CallConnectedTool",
        "publish_post", "submit_post_draft", SPAWN_TOOL, "task",
    }
    assert reachable & writers == set()
    # The one writer on the list writes one named report, nothing else.
    assert reachable - {SPAWN_BUILD_REPORT} == reachable - {BUILD_REPORT_TOOL}
    assert SPAWN_BUILD_REPORT == BUILD_REPORT_TOOL


class _Args(BaseModel):
    query: str = ""


def _tool(name: str, reply: Any = "ok") -> StructuredTool:
    async def run(query: str = "") -> Any:
        out = await reply({"query": query}) if callable(reply) else reply
        return out if isinstance(out, str) else json.dumps(out)

    return StructuredTool.from_function(coroutine=run, name=name, description=name, args_schema=_Args)


def test_a_helper_gets_only_the_parents_tools_its_capabilities_name():
    parent = [_tool(n) for n in ("FetchData", "WebSearch", "AskUserQuestion", "RememberFact", "GetArtifact", SPAWN_TOOL)]
    assert [t.name for t in helper_tools(parent, ["read_data", "read_web"])] == ["FetchData", "WebSearch"]
    # A capability the parent has no tools for gives nothing, never a new tool.
    assert helper_tools(parent, ["edit_report"]) == []


@pytest.mark.parametrize(
    ("args", "needle"),
    [
        (("", "t", ["read_data"]), "name:"),
        (("n", "", ["read_data"]), "task:"),
        (("n", "t", []), "capabilities:"),
        (("n", "t", ["publish"]), "'publish'"),
        (("n", "t", ["edit_report"]), "report:"),
        (("n", "t", ["read_data"], "abc"), "only an edit_report"),
    ],
)
def test_a_request_duct_cannot_start_is_named(args, needle):
    assert any(needle in p for p in check_request(*args))


def test_the_helper_prompt_names_its_one_report():
    assert "r-1" in helper_prompt(["edit_report"], "r-1")
    assert "revise" not in helper_prompt(["read_data"]).split("What you may do:")[0]


def test_spawn_has_a_row_and_the_insights_prompt_says_when_helpers_pay():
    from agents.insights.prompts.autonomous import build_insights_system_prompt

    assert SPAWN_TOOL in ACTIVITY_TOOLS
    assert "## Helpers" in build_insights_system_prompt(can_spawn=True)
    assert "## Helpers" not in build_insights_system_prompt()


# ---------------------------------------------------------------------------
# The tool, on a real helper loop
# ---------------------------------------------------------------------------

class Scripted(ToolCallingFake):
    """Calls ``tool`` once with ``args``, then answers. One instance serves
    every helper: what it says depends on the helper's own messages."""

    tool: str = "FetchData"
    args: dict = {}
    answer: str = "Google Ads: 14 trials, Nov 1 to Nov 30."
    usage: dict | None = None

    def _generate(self, messages, stop=None, run_manager=None, **kwargs):
        last = messages[-1]
        if isinstance(last, HumanMessage):
            n = sum(1 for m in messages if isinstance(m, HumanMessage))
            reply = AIMessage(content="", tool_calls=[{"name": self.tool, "args": self.args, "id": f"call-{id(messages)}-{n}"}])
        else:
            reply = AIMessage(content=self.answer)
        if self.usage:
            reply.usage_metadata = {"input_tokens": self.usage["in"], "output_tokens": self.usage["out"], "total_tokens": self.usage["in"] + self.usage["out"]}
            reply.response_metadata = {"model_name": "claude-haiku-4-5", "stop_reason": "end_turn"}
        return ChatResult(generations=[ChatGeneration(message=reply)])


def _spawn(tools, llm, events: list, budget: Budget | None = None, on_done=None, prior_spend=None, emit=None):
    async def record(event):
        events.append(event)

    [tool] = build_spawn_tool_lc(
        tools=tools, llm=llm, model="claude-haiku-4-5", emit=emit or record, limits=LIMITS, budget=budget,
        on_done=on_done, prior_spend=prior_spend,
    )
    assert tool.name == SPAWN_TOOL
    return tool


async def _call(tool, args: dict, call_id: str = "spawn-1") -> str:
    with executing_tool_call(call_id):
        return await tool.coroutine(**args)


async def test_a_helper_answers_and_its_calls_are_rows_under_the_spawn_row():
    events: list = []
    tool = _spawn([_tool("FetchData", {"status": "ok", "connector_id": "google_ads", "data": [1, 2, 3]}), _tool("AskUserQuestion")], Scripted(responses=[]), events)
    answer = await _call(tool, {"name": "Ads reader", "task": "Read Google Ads for November.", "capabilities": ["read_data"]})
    assert answer.startswith("Google Ads: 14 trials")
    rows = [e for e in events if e.get("event") == AgentEvent.TOOL_ACTIVITY]
    assert [r["tool"] for r in rows] == ["FetchData", "FetchData"]
    assert {r["parent_id"] for r in rows} == {"spawn-1"}
    assert [r["status"] for r in rows] == ["running", "success"]


async def test_a_refused_request_starts_nothing():
    events: list = []
    tool = _spawn([_tool("FetchData")], Scripted(responses=[]), events)
    out = await _call(tool, {"name": "x", "task": "t", "capabilities": ["publish"]})
    assert out.startswith("No helper was started") and events == []


async def test_at_most_four_helpers_run_at_once():
    live = {"now": 0, "most": 0}

    async def slow(_: dict) -> str:
        live["now"] += 1
        live["most"] = max(live["most"], live["now"])
        await asyncio.sleep(0.05)
        live["now"] -= 1
        return "rows"

    tool = _spawn([_tool("FetchData", slow)], Scripted(responses=[]), [])
    answers = await asyncio.gather(*[
        _call(tool, {"name": f"reader {i}", "task": "read", "capabilities": ["read_data"]}, f"spawn-{i}") for i in range(6)
    ])
    assert len(answers) == 6 and all(a.startswith("Google Ads") for a in answers)
    assert live["most"] == 4


async def test_an_edit_report_helper_revises_only_the_report_it_was_given():
    seen: list[dict] = []

    async def build(**kwargs: Any) -> str:
        seen.append(kwargs)
        return '{"stored": {}}'

    report_tool = StructuredTool.from_function(coroutine=build, name=BUILD_REPORT_TOOL, description="b", args_schema=BuildReportArgs)
    llm = Scripted(responses=[], tool=BUILD_REPORT_TOOL, args={"title": "t", "sections": [], "run": {}, "report": "someone-else"})
    tool = _spawn([report_tool, _tool("FetchData")], llm, [])
    await _call(tool, {"name": "Fixer", "task": "Fix the chart.", "capabilities": ["edit_report"], "report": "r-1"})
    assert [s["report"] for s in seen] == ["r-1"]


async def test_helpers_are_priced_and_stop_at_the_budget():
    events: list = []
    budget = Budget(cap=0.0001)
    llm = Scripted(responses=[], usage={"in": 1000, "out": 200})
    tool = _spawn([_tool("FetchData")], llm, events, budget)
    first = await _call(tool, {"name": "a", "task": "read", "capabilities": ["read_data"]})
    usage = [e for e in events if e.get("event") == AgentEvent.TOKEN_USAGE]
    assert usage and usage[0]["scope"] == HELPER_SCOPE and usage[0]["cost_usd"] > 0
    # Its first model call spent the budget: it stopped there, said so, and
    # the next helper was never started.
    assert "Stopped early" in first and budget.exhausted
    second = await _call(tool, {"name": "b", "task": "read", "capabilities": ["read_data"]}, "spawn-2")
    assert second.startswith("No helper was started")


async def test_the_budget_is_the_chats_so_what_an_earlier_session_spent_counts():
    asked: list[int] = []

    async def spent_before() -> float:
        asked.append(1)
        return 1.0

    llm = Scripted(responses=[], usage={"in": 1000, "out": 200})
    tool = _spawn([_tool("FetchData")], llm, [], Budget(cap=1.0), prior_spend=spent_before)
    refused = await asyncio.gather(*[
        _call(tool, {"name": n, "task": "read", "capabilities": ["read_data"]}, f"spawn-{n}") for n in "abc"
    ])
    # Asked once however many helpers were wanted at once, and none started.
    assert asked == [1]
    assert all(r.startswith("No helper was started") and "in this chat" in r for r in refused)


async def test_a_failed_read_of_earlier_spend_leaves_the_sessions_own_sum():
    async def broken() -> float:
        raise RuntimeError("database is away")

    budget = Budget(cap=1.0)
    llm = Scripted(responses=[], usage={"in": 1000, "out": 200})
    tool = _spawn([_tool("FetchData")], llm, [], budget, prior_spend=broken)
    out = await _call(tool, {"name": "a", "task": "read", "capabilities": ["read_data"]})
    assert not out.startswith("No helper was started") and 0 < budget.spent < 1.0


async def test_a_reopened_chat_remembers_its_helpers_spend(monkeypatch):
    """The whole loop, on a real table: a helper's calls are stored under the
    conversation with the helper scope, and the next session of that
    conversation starts from their sum. Another chat starts from nothing."""
    from uuid import uuid4

    from sqlmodel import Session

    from agents.insights.v1.runner import _helper_spend
    from service import usage
    from tests.conftest import make_sqlite_engine

    engine = make_sqlite_engine()

    def session():
        with Session(engine) as db:
            yield db

    monkeypatch.setattr(usage, "db_session", session)
    chat, other = uuid4(), uuid4()

    async def stored(event):  # what the recorder does with a TOKEN_USAGE event
        if event.get("event") == AgentEvent.TOKEN_USAGE:
            usage.record_usage_event(event, user_id=uuid4(), project_id=None, conversation_id=chat, agent_type="insights")

    llm = Scripted(responses=[], usage={"in": 1000, "out": 200})
    first = _spawn([_tool("FetchData")], llm, [], Budget(cap=0.0001), emit=stored, prior_spend=_helper_spend(chat))
    assert "Stopped early" in await _call(first, {"name": "a", "task": "read", "capabilities": ["read_data"]})

    again = _spawn([_tool("FetchData")], llm, [], Budget(cap=0.0001), emit=stored, prior_spend=_helper_spend(chat))
    assert (await _call(again, {"name": "b", "task": "read", "capabilities": ["read_data"]})).startswith("No helper was started")

    elsewhere = _spawn([_tool("FetchData")], llm, [], Budget(cap=0.0001), prior_spend=_helper_spend(other))
    assert "Stopped early" in await _call(elsewhere, {"name": "c", "task": "read", "capabilities": ["read_data"]})
    assert _helper_spend(None) is None


async def test_each_helper_reports_counts_and_never_its_words():
    done: list[dict] = []
    llm = Scripted(responses=[], usage={"in": 1000, "out": 200})
    tool = _spawn([_tool("FetchData", {"status": "ok", "data": [1]})], llm, [], on_done=done.append)
    await _call(tool, {"name": "Ads reader", "task": "Read Google Ads for November.", "capabilities": ["read_data", "read_data"]})
    await _call(tool, {"name": "x", "task": "t", "capabilities": ["publish"]}, "spawn-2")  # refused: no helper, no count
    assert len(done) == 1
    facts = done[0]
    assert facts["capabilities"] == ["read_data"] and facts["tool_calls"] == 1
    assert facts["cost_usd"] > 0 and facts["stopped"] is False and facts["failed"] is False
    # Counts only: the name and the task are the person's words.
    assert set(facts) == {"capabilities", "tool_calls", "cost_usd", "stopped", "failed"}

