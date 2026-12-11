"""Every model call is on the bill once, whoever made it.

LangGraph leaves a nested graph's messages out of the stream the usage count
was read from, so on 2026-12-11 a run whose sub-agent made two of its four
calls was billed for two. These drive the real loop with fake models and count.
"""

from __future__ import annotations

import asyncio
from collections import Counter

import pytest
from langchain_core.messages import AIMessage
from langchain_core.tools import StructuredTool

from agents.core.deep_session import RunLimits, build_deep_session_agent, build_session_agent, subagent_middleware
from agents.core.events import AgentEvent
from agents.core.lc import SCOPE_BACKGROUND, billed, stream_agent
from agents.insights.spawn import HELPER_SCOPE
from agents.insights.spawn_tools import build_spawn_tool_lc
from agents.models import ModelName, cost_usd
from tests.fakes import ToolCallingFake

LIMITS = RunLimits(
    model_calls_per_run=10, model_calls_per_thread=50, tool_calls_per_run=10, tool_calls_per_thread=50,
    tool_result_prune_trigger=100_000, tool_results_kept=3,
)
LEAD, HELPER = ModelName.CLAUDE_SONNET.value, ModelName.CLAUDE_HAIKU.value


def _says(text: str, tokens: int, *calls: dict, model: str = LEAD) -> AIMessage:
    return AIMessage(
        content=text, tool_calls=list(calls),
        usage_metadata={"input_tokens": tokens, "output_tokens": 1, "total_tokens": tokens + 1},
        response_metadata={"model_name": model, "stop_reason": "tool_use" if calls else "end_turn"},
    )


def _tool(name: str, body) -> StructuredTool:
    return StructuredTool.from_function(coroutine=body, name=name, description=name)


async def _turn(agent, emit) -> None:
    async def no_artifact(_raw, _text):
        return None

    await stream_agent(
        agent, "go", emit, on_artifact_close=no_artifact, model=LEAD,
        config={"configurable": {"thread_id": "t"}, "recursion_limit": 100},
    )


def _bill(emitted) -> Counter:
    """Input tokens on the bill, by scope. Each fake call has a size of its own,
    so a call missed or counted twice changes a sum."""
    out: Counter = Counter()
    for event in emitted.events:
        if event["event"] == AgentEvent.TOKEN_USAGE:
            out[event["scope"]] += event["input_tokens"]
    return out


async def test_a_sub_agents_calls_are_billed_at_its_own_models_price(emitted):
    async def look() -> str:
        return "seen"

    verifier = ToolCallingFake(responses=[
        _says("", 10, {"name": "Look", "args": {}, "id": "v1"}, model=HELPER), _says("checked", 20, model=HELPER),
    ])
    lead = ToolCallingFake(responses=[
        _says("", 1, {"name": "task", "args": {"description": "check", "subagent_type": "verify"}, "id": "c1"}),
        _says("done", 2),
    ])
    look_tool = _tool("Look", look)
    await _turn(build_deep_session_agent(
        llm=lead, tools=[look_tool], system_prompt="s", limits=LIMITS, planning=False,
        subagents=[{"name": "verify", "description": "d", "system_prompt": "v", "tools": [look_tool],
                    "model": verifier, "middleware": subagent_middleware(LIMITS)}],
    ), emitted)

    assert _bill(emitted) == {"thread": 3, "subagent": 30}
    nested = [e for e in emitted.events if e.get("scope") == "subagent"]
    assert [e["cost_usd"] for e in nested] == [cost_usd(HELPER, input_tokens=n, output_tokens=1) for n in (10, 20)]
    assert "checked" not in "".join(e.get("text", "") for e in emitted.events), "billed, never shown as the agent's words"


async def test_a_one_shot_call_inside_a_tool_is_billed_once(emitted):
    async def classify() -> str:
        return (await ToolCallingFake(responses=[_says("x", 100)]).ainvoke("?")).text

    lead = ToolCallingFake(responses=[_says("", 1, {"name": "Classify", "args": {}, "id": "c1"}), _says("done", 2)])
    await _turn(build_session_agent(llm=lead, tools=[_tool("Classify", classify)], system_prompt="s", limits=LIMITS), emitted)
    assert _bill(emitted) == {"thread": 3, "subagent": 100}


async def test_work_a_turn_started_and_did_not_wait_for_is_billed(emitted):
    """A stored report's summary and its findings run on after the turn."""
    started: list[asyncio.Task] = []
    release = asyncio.Event()

    async def summarise() -> None:
        await release.wait()
        await ToolCallingFake(responses=[_says("x", 100)]).ainvoke("?")

    async def publish() -> str:
        started.append(asyncio.create_task(summarise()))
        return "published"

    lead = ToolCallingFake(responses=[_says("", 1, {"name": "Publish", "args": {}, "id": "c1"}), _says("done", 2)])
    await _turn(build_session_agent(llm=lead, tools=[_tool("Publish", publish)], system_prompt="s", limits=LIMITS), emitted)
    assert _bill(emitted) == {"thread": 3}
    release.set()
    await started[0]
    assert _bill(emitted) == {"thread": 3, "subagent": 100}


async def test_a_spawned_helper_is_billed_by_spawn_alone(emitted):
    """Spawn counts its helpers against their own budget."""
    async def fetch() -> str:
        return "rows"

    helper = ToolCallingFake(responses=[_says("found", 100, model=HELPER)])
    [spawn] = build_spawn_tool_lc(
        tools=[_tool("FetchData", fetch)], llm=helper, model=HELPER, emit=emitted, limits=LIMITS,
    )
    lead = ToolCallingFake(responses=[
        _says("", 1, {"name": "Spawn", "args": {"name": "Reader", "task": "read", "capabilities": ["read_data"]}, "id": "c1"}),
        _says("done", 2),
    ])
    await _turn(build_session_agent(llm=lead, tools=[spawn], system_prompt="s", limits=LIMITS), emitted)
    assert _bill(emitted) == {"thread": 3, HELPER_SCOPE: 100}


async def test_a_pass_before_the_first_turn_is_billed_and_never_moves_the_gauge(emitted):
    """The research pass is a graph of its own, driven outside any turn."""
    async def look() -> str:
        return "seen"

    agent = build_session_agent(
        llm=ToolCallingFake(responses=[_says("", 5, {"name": "Look", "args": {}, "id": "r"}), _says("ok", 6)]),
        tools=[_tool("Look", look)], system_prompt="s", limits=LIMITS,
    )
    config = {"configurable": {"thread_id": "research"}}
    with billed(emitted):
        await agent.ainvoke({"messages": [("user", "go")]}, config)
    assert _bill(emitted) == {SCOPE_BACKGROUND: 11}

    await ToolCallingFake(responses=[_says("ok", 50)]).ainvoke("?")
    assert _bill(emitted) == {SCOPE_BACKGROUND: 11}, "nobody opened a bill for this one"


@pytest.mark.parametrize("on_plan", [False, True])
async def test_work_with_no_session_lands_on_the_persons_bill(monkeypatch, on_plan):
    import service.usage as usage

    rows: list[dict] = []
    monkeypatch.setattr(usage, "record_usage_event", lambda body, **whose: rows.append({**body, **whose}))
    with usage.recorded(user_id="u", project_id="p", agent_type="editor", provider="anthropic", on_plan=on_plan):
        await ToolCallingFake(responses=[_says("ok", 50)]).ainvoke("?")
    [row] = rows
    assert (row["user_id"], row["agent_type"], row["provider"], row["input_tokens"], row["on_plan"]) == (
        "u", "editor", "anthropic", 50, on_plan)
