"""A model that declines fails the turn with a code, where it ended on an empty bubble.

A refusal is a 200 with a stop reason, so nothing raised and the loop took it
for a finished answer. Each provider says it its own way
(``agents/core/refusal.py``); these drive the real loop with each shape.
"""

from __future__ import annotations

import uuid

import pytest
from langchain_core.messages import AIMessage, ToolMessage
from langchain_core.tools import StructuredTool

from agents.core.deep_session import (
    ClassifiedFallbackMiddleware,
    RunLimits,
    _another_model_could_serve,
    build_deep_session_agent,
    build_session_agent,
    session_middleware,
    subagent_middleware,
)
from agents.core.errors import DESCRIPTIONS, ErrorCode, ModelRefused, classify_error, error_payload, is_retryable
from agents.core.events import AgentEvent
from agents.core.lc import RefusalMiddleware, ReportedRetryMiddleware, stream_agent
from tests.fakes import RecordingFake

LIMITS = RunLimits(
    model_calls_per_run=10, model_calls_per_thread=50, tool_calls_per_run=10, tool_calls_per_thread=50,
    tool_result_prune_trigger=100_000, tool_results_kept=3,
)

#: One refusal as each provider sends it.
REFUSALS = {
    "anthropic": AIMessage(content="", response_metadata={"stop_reason": "refusal"}),
    "openai": AIMessage(content="", response_metadata={"finish_reason": "content_filter"}),
    "gemini": AIMessage(content="", response_metadata={"finish_reason": "SAFETY"}),
    "openai responses": AIMessage(content=[{"type": "refusal", "refusal": "I can't help with that."}]),
}


async def _turn(agent, emit) -> None:
    async def no_artifact(_raw, _text):
        return None

    await stream_agent(
        agent, "go", emit, on_artifact_close=no_artifact,
        config={"configurable": {"thread_id": str(uuid.uuid4())}, "recursion_limit": LIMITS.recursion},
    )


@pytest.mark.parametrize("provider", list(REFUSALS))
async def test_a_refusal_fails_the_turn_with_its_code_and_is_sent_nowhere_else(emitted, provider):
    primary = RecordingFake(responses=[REFUSALS[provider]])
    fallback = RecordingFake(responses=[AIMessage(content="the cheaper model's answer")])
    agent = build_session_agent(llm=primary, tools=[], system_prompt="s", limits=LIMITS, fallbacks=[fallback])

    with pytest.raises(ModelRefused) as failed:
        await _turn(agent, emitted)

    payload = error_payload(failed.value)
    assert payload == {"code": ErrorCode.REFUSED, "retryable": False, "error": DESCRIPTIONS[ErrorCode.REFUSED]}
    # The provider's own text is for the log; what the person reads is the code's sentence.
    assert "can't help" not in payload["error"]
    assert len(primary.requests) == 1, "not retried"
    assert fallback.requests == [], "not sent down the fallback chain"
    assert not [e for e in emitted.events if e["event"] == AgentEvent.MODEL_RETRYING]


def test_a_refusal_is_neither_retried_nor_a_reason_to_fall_back():
    declined = ModelRefused("refusal")
    assert classify_error(declined) is ErrorCode.REFUSED
    assert not is_retryable(declined) and not _another_model_could_serve(declined)
    # A tool that wraps it still classifies by the cause.
    try:
        raise RuntimeError("the helper stopped") from declined
    except RuntimeError as wrapped:
        assert classify_error(wrapped) is ErrorCode.REFUSED


async def test_an_ordinary_empty_message_is_not_a_refusal(emitted):
    """A model that ends a turn with nothing to add stopped normally: ``end_turn``,
    ``stop``, or no reason at all (a fake, a provider that omits it)."""
    for quiet in (
        AIMessage(content="", response_metadata={"stop_reason": "end_turn"}),
        AIMessage(content="", response_metadata={"finish_reason": "stop"}),
        AIMessage(content=""),
    ):
        await _turn(build_session_agent(llm=RecordingFake(responses=[quiet]), tools=[], system_prompt="s", limits=LIMITS), emitted)
    assert not [e for e in emitted.events if e["event"] in (AgentEvent.STEP_FAILED, AgentEvent.PIPELINE_FAILED)]


async def test_a_reply_that_calls_a_tool_is_never_a_refusal(emitted):
    async def look() -> str:
        return "seen"

    llm = RecordingFake(responses=[
        AIMessage(content="", tool_calls=[{"name": "Look", "args": {}, "id": "c1"}], response_metadata={"finish_reason": "content_filter"}),
        AIMessage(content="done"),
    ])
    tool = StructuredTool.from_function(coroutine=look, name="Look", description="look")
    await _turn(build_session_agent(llm=llm, tools=[tool], system_prompt="s", limits=LIMITS), emitted)
    assert len(llm.requests) == 2


async def test_a_sub_agent_that_declines_says_so_to_its_parent(emitted):
    """The verifier's model refusing used to come back as an empty result, and
    would otherwise end the analyst's turn: now the lead reads what happened."""
    lead = RecordingFake(responses=[
        AIMessage(content="", tool_calls=[{"name": "task", "args": {"description": "check", "subagent_type": "verify"}, "id": "c1"}]),
        AIMessage(content="I could not have this checked."),
    ])
    agent = build_deep_session_agent(
        llm=lead, tools=[], system_prompt="s", limits=LIMITS, planning=False,
        subagents=[{"name": "verify", "description": "d", "system_prompt": "v", "tools": [],
                    "model": RecordingFake(responses=[REFUSALS["anthropic"]]), "middleware": subagent_middleware(LIMITS)}],
    )
    config = {"configurable": {"thread_id": str(uuid.uuid4())}, "recursion_limit": LIMITS.recursion}

    result = await agent.ainvoke({"messages": [{"role": "user", "content": "go"}]}, config)

    [told] = [m for m in result["messages"] if isinstance(m, ToolMessage)]
    assert told.status == "error" and "The verify sub-agent's model declined this task" in str(told.content)
    assert result["messages"][-1].content == "I could not have this checked."


def test_the_guard_sits_outside_the_fallback_and_the_retry():
    stack = session_middleware(LIMITS, fallbacks=[RecordingFake(responses=[AIMessage(content="x")])])
    order = [type(m) for m in stack]
    assert order.index(RefusalMiddleware) < order.index(ClassifiedFallbackMiddleware) < order.index(ReportedRetryMiddleware)
    # Every sub-agent has it too; a helper does not, because Spawn reads the
    # refusal off the helper's reply itself.
    assert RefusalMiddleware in {type(m) for m in subagent_middleware(LIMITS)}
    assert RefusalMiddleware not in {type(m) for m in subagent_middleware(LIMITS, raise_on_refusal=False)}
