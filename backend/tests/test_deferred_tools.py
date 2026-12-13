"""Tool sets a chat loads on request (``agents/core/deferred_tools.py``).

The claim under test is narrow and each half matters: a deferred set's tools
are absent from what the model is sent until the thread asks, and present on
every call after, with nothing else about the request changing. The request
invariants test holds that tool schemas never change between calls; this is
the one place they are meant to, so it says exactly when.
"""

from __future__ import annotations

import json
from uuid import uuid4

from langchain_core.messages import AIMessage, HumanMessage, ToolMessage
from langchain_core.tools import StructuredTool

from agents.core.checkpoint import get_checkpointer
from agents.core.deep_session import NEVER_PRUNED, RunLimits, build_deep_session_agent
from agents.core.deferred_tools import LOAD_TOOLS, deferred_tools, loaded_sets
from tests.fakes import RecordingFake

LIMITS = RunLimits(
    model_calls_per_run=20, model_calls_per_thread=100, tool_calls_per_run=20,
    tool_calls_per_thread=100, tool_result_prune_trigger=100_000, tool_results_kept=12,
)


def _tool(name: str) -> StructuredTool:
    def run(topic: str = "") -> str:
        """Do the thing."""
        return json.dumps({"tool": name, "topic": topic})

    return StructuredTool.from_function(func=run, name=name, description=f"{name}: do the thing.")


FETCH, PROPOSE, ROLLBACK, REPORT = (_tool(n) for n in ("Fetch", "Propose", "Rollback", "Report"))
MEMBERS = {"changes": ("Propose", "Rollback"), "report": ("Report",)}


def _names(request: dict) -> set[str]:
    return {t["function"]["name"] for t in request["tools"]}


def _call(name: str, args: dict, call_id: str) -> AIMessage:
    return AIMessage(content="", tool_calls=[{"name": name, "args": args, "id": call_id}])


def test_a_set_is_loaded_once_the_thread_asked_for_it_or_used_it():
    assert loaded_sets([], MEMBERS) == set()
    assert loaded_sets([_call(LOAD_TOOLS, {"sets": ["changes"]}, "a")], MEMBERS) == {"changes"}
    # One call may name several, and a model that sends a bare string is read too.
    assert loaded_sets([_call(LOAD_TOOLS, {"sets": ["Changes", "report"]}, "a")], MEMBERS) == {"changes", "report"}
    assert loaded_sets([_call(LOAD_TOOLS, {"sets": "report"}, "a")], MEMBERS) == {"report"}
    # A thread from before the tools were deferred already proposed a change:
    # it keeps the tools it was using.
    assert loaded_sets([_call("Propose", {}, "a")], MEMBERS) == {"changes"}
    # A set nobody defined is not a way to load anything.
    assert loaded_sets([_call(LOAD_TOOLS, {"sets": ["everything"]}, "a")], MEMBERS) == set()


def test_a_session_with_nothing_to_defer_mounts_nothing():
    assert deferred_tools({}) == ([], [])
    assert deferred_tools({"changes": ([], "how to change things")}) == ([], [])


async def test_load_tools_returns_the_guidance_and_names_what_it_loaded():
    (load,), _ = deferred_tools({
        "changes": ([PROPOSE, ROLLBACK], "## Acting\nNever approve."),
        "report": ([REPORT], "## Reports\nFetch first."),
    })
    out = await load.ainvoke({"sets": ["changes", "nope"]})
    assert "Propose, Rollback" in out and "## Acting" in out
    assert "## Reports" not in out
    assert "No such set: nope" in out
    refused = json.loads(await load.ainvoke({"sets": ["nope"]}))
    assert refused["status"] == "unknown_set" and refused["available"] == ["changes", "report"]


def test_the_guidance_a_set_came_with_is_never_pruned():
    """The pruner clears old tool results. LoadTools' result is the rules for
    tools the chat still holds: cleared, the tools stay and the rules go."""
    assert LOAD_TOOLS in NEVER_PRUNED


async def test_the_model_sees_a_set_only_after_the_thread_loads_it():
    """The real assembly, two turns. Call 1 and 2: the deferred tools are not
    in what the model is sent. The model asks for `changes` beside a fetch;
    from the next call Propose and Rollback are there, Report (never asked
    for) is not, and they are still there on the following turn."""
    load, hide = deferred_tools({
        "changes": ([PROPOSE, ROLLBACK], "## Acting\nNever approve."),
        "report": ([REPORT], "## Reports"),
    })
    llm = RecordingFake(responses=[
        # Turn 1: a lookup. Nothing is loaded.
        _call("Fetch", {"topic": "sessions"}, "c1"),
        AIMessage(content="412 sessions."),
        # Turn 2: the person wants a change. Load beside the fetch, then act.
        AIMessage(content="", tool_calls=[
            {"name": "Fetch", "args": {"topic": "budget"}, "id": "c2"},
            {"name": LOAD_TOOLS, "args": {"sets": ["changes"]}, "id": "c3"},
        ]),
        _call("Propose", {"topic": "budget"}, "c4"),
        AIMessage(content="Proposed."),
        # Turn 3: still loaded.
        AIMessage(content="Yes."),
    ])
    agent = build_deep_session_agent(
        llm=llm, tools=[FETCH, PROPOSE, ROLLBACK, REPORT, *load], system_prompt="You are a test agent.",
        limits=LIMITS, checkpointer=get_checkpointer(), planning=False, middleware=hide,
    )
    config = {"configurable": {"thread_id": f"deferred-{uuid4()}"}}
    for question in ("How many sessions?", "Lower the budget.", "Did it go through?"):
        await agent.ainvoke({"messages": [HumanMessage(content=question)]}, config=config)

    seen = [_names(r) for r in llm.requests]
    assert len(seen) == 6
    deferred = {"Propose", "Rollback", "Report"}
    for before_load in seen[:3]:
        assert {"Fetch", LOAD_TOOLS} <= before_load and not deferred & before_load
    for after_load in seen[3:]:
        assert {"Fetch", LOAD_TOOLS, "Propose", "Rollback"} <= after_load
        assert "Report" not in after_load
    # The one change is the load. Everything the harness itself mounts (the
    # file tools, the sub-agent tool) is the same on every call.
    assert seen[0] == seen[1] == seen[2]
    assert seen[3] == seen[4] == seen[5] == seen[0] | {"Propose", "Rollback"}
    # And the tool the model then called ran: hidden is not unregistered.
    results = [m for m in llm.requests[-1]["messages"] if getattr(m, "tool_call_id", "") == "c4"]
    assert results and json.loads(results[0].content)["tool"] == "Propose"


async def test_rules_already_in_the_chat_are_not_said_again_until_they_are_gone():
    """A chat that comes back to a job loads its skill again. Two copies of the
    rules cost twice on every later call; after a compaction took the first,
    asking brings them back."""
    load, hide = deferred_tools({"changes": ([PROPOSE], "## Acting\nNever approve.")})
    llm = RecordingFake(responses=[
        _call(LOAD_TOOLS, {"sets": ["changes"]}, "c1"), _call(LOAD_TOOLS, {"sets": ["changes"]}, "c2"),
        AIMessage(content="Done."),
    ])
    agent = build_deep_session_agent(
        llm=llm, tools=[PROPOSE, *load], system_prompt="You are a test agent.",
        limits=LIMITS, checkpointer=get_checkpointer(), planning=False, middleware=hide,
    )
    out = await agent.ainvoke(
        {"messages": [HumanMessage(content="Lower the budget.")]},
        config={"configurable": {"thread_id": f"deferred-{uuid4()}"}},
    )
    first, second = [str(m.content) for m in out["messages"] if m.type == "tool"]
    assert "## Acting" in first
    assert "## Acting" not in second and "are above" in second and "Propose" in second
    # The call is in the thread but its answer was compacted away.
    tool = load[0]
    again = await tool.ainvoke({"sets": ["changes"], "messages": [_call(LOAD_TOOLS, {"sets": ["changes"]}, "c1")]})
    assert "## Acting" in again


def test_the_model_is_given_the_names_there_are_and_no_other_argument():
    from langchain_core.utils.function_calling import convert_to_openai_tool

    (tool,), _ = deferred_tools({"changes": ([PROPOSE], ""), "report": ([REPORT], "")})
    schema = convert_to_openai_tool(tool)["function"]["parameters"]
    assert list(schema["properties"]) == ["sets"]
    assert schema["properties"]["sets"]["items"]["enum"] == ["changes", "report"]


async def test_a_set_brings_its_companions_in_the_same_call():
    """A type of artifact brings the craft its page is held to. Asking the model
    to load them too was read only after the first load, cost a second round
    trip and was sometimes skipped (2026-12-12)."""
    (tool,), (middleware,) = deferred_tools(
        {"report": ([], "## Report"), "ui-ux": ([], "## Craft"), "accessibility": ([], "## Contrast"), "changes": ([PROPOSE], "## Acting")},
        words_only=("report", "ui-ux", "accessibility"),
        companions={"report": ("ui-ux",), "ui-ux": ("accessibility",), "changes": ("missing",)},
    )
    said = await tool.ainvoke({"sets": ["report"], "messages": []})
    assert "Loaded: report, with ui-ux, accessibility." in said
    assert all(rules in said for rules in ("## Report", "## Craft", "## Contrast")) and "## Acting" not in said
    # The thread counts all three as loaded, and their rules as already above.
    thread = [_call(LOAD_TOOLS, {"sets": ["report"]}, "c1"), ToolMessage(content=said, tool_call_id="c1")]
    again = await tool.ainvoke({"sets": ["ui-ux"], "messages": thread})
    assert "## Craft" not in again and "are above" in again
    members = {"report": (), "ui-ux": (), "accessibility": (), "changes": ("Propose",)}
    assert loaded_sets(thread, members, {"report": ("ui-ux",), "ui-ux": ("accessibility",)}) == {"report", "ui-ux", "accessibility"}
    # A companion this chat does not have is not loaded with it.
    assert "missing" not in await tool.ainvoke({"sets": ["changes"], "messages": []})
