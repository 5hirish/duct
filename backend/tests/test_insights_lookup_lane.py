"""A lookup is answered like a lookup (#535, and the 137-second "how many
sessions last week" of 2026-12-08).

That turn spent 22 s on three model calls to choose an account with one
candidate, 70 s on a verifier running every check against sources the project
never connected, 22 s on a round trip that only wrote a memory, and wrote a
brief nobody asked for. Each test here holds one of the mechanical halves of
the fix; the wording half (when a question is a lookup) is the eval's to
judge (``tests/eval/cases/insights.py``), not a string match on the prompt.
"""

from __future__ import annotations

import json
import uuid

import pytest
from langchain_core.messages import AIMessage, HumanMessage
from langgraph.prebuilt.tool_node import ToolCallRequest

from agents.core import connector_tools
from agents.core.deep_session import TASK_TOOL, task_brief_middleware
from agents.core.deferred_tools import LOAD_TOOLS
from agents.insights import data_tools
from agents.insights.checks import CHECKS, coverage_block
from agents.insights.prompts.autonomous import (
    CAPABILITIES_UNATTENDED,
    CHAT_EXECUTION_CAPABILITY,
    EXECUTION_CAPABILITY,
    REPORT_CAPABILITY,
    SIZE_PROTOCOL,
    SPAWN_CAPABILITY,
    TOOLSET_CHANGES,
    TOOLSET_GUIDANCE,
    TOOLSET_HELPERS,
    TOOLSET_REPORT,
    build_insights_system_prompt,
)
from agents.insights.data_tools import CHAT_FETCH_DESCRIPTION, FETCH_DESCRIPTION
from agents.insights.prompts.autonomous import _CHAT_WORDING
from agents.insights.schema import create_insights_session
from agents.insights.setup import render_data_sources
from agents.insights.subagents.verify import CHAT_SYSTEM_PROMPT, SYSTEM_PROMPT, build_verify_subagent
from agents.insights.v1.runner import AutonomousInsightsRunner
from service.memory_consolidation import ArtifactFinding, _is_gap
from tests.fakes import RecordingFake

RUNNER = AutonomousInsightsRunner(api_key="unused-no-network")
ALL_SETS = (TOOLSET_CHANGES, TOOLSET_REPORT, TOOLSET_HELPERS)
RARE_TOOLS = {"ListExecutableOps", "ProposeChanges", "GetChangeSetStatus", "RollbackChangeSet", "BuildReport", "Spawn"}
# What a lookup needs, and what the maintainer asked to keep mounted: the
# data and account tools. Loading one of these first would cost the round
# trip deferral exists to save.
ALWAYS_TOOLS = {"FetchData", "ReadConnectorNotes", "ListDataSources", "SelectAccount", "task"}


# ---------------------------------------------------------------------------
# The prompt: two shapes, each a fixed string
# ---------------------------------------------------------------------------

def test_only_a_chat_is_told_a_question_may_be_a_lookup():
    """An unattended run is a brief by definition. Telling it a short
    question deserves a short answer is how a scheduled brief comes back as
    one line of chat nobody reads."""
    assert SIZE_PROTOCOL in build_insights_system_prompt(sized=True)
    assert SIZE_PROTOCOL not in build_insights_system_prompt()
    assert SIZE_PROTOCOL not in build_insights_system_prompt(capabilities=CAPABILITIES_UNATTENDED)


def test_the_chats_wording_and_the_catalogs_move_stay_out_of_an_unattended_prompt():
    """The scheduled brief's eval fell from about 73% to 1 in 6 on 2026-12-09
    with the lane's wording in every prompt, and no single sentence was shown
    to be the cause. So the split is total: every sentence reworded for a chat
    is the old sentence anywhere else, and the catalog a chat reads in its
    turn is still in every other system prompt."""
    unsized = build_insights_system_prompt()
    scheduled = build_insights_system_prompt(capabilities=CAPABILITIES_UNATTENDED, can_execute=True)
    for prompt in (unsized, scheduled):
        assert 'entity_id="search_terms"' in prompt           # every connector's catalog
        assert not [new for _old, new in _CHAT_WORDING if new in prompt]
    # Same stanzas as the chat's, so every sentence the chat rewords is here
    # as it was (the scheduled brief's own stanza never held some of them).
    assert not [old for old, _new in _CHAT_WORDING if old not in unsized and not old.startswith("the catalog above")]

    chat = build_insights_system_prompt(sized=True)
    assert 'entity_id="' not in chat                          # it rides in the turn
    assert "<entity_catalogs>" in chat                        # named, so the agent reads it there
    for old, new in _CHAT_WORDING:
        assert old not in chat
        assert new in chat or old.startswith("the catalog above")


def test_only_a_chats_turn_carries_the_catalog_of_what_it_can_reach():
    rows = [
        {"connector_id": "google_ads", "status": "bound", "account_id": "123-456", "account_name": "Acme"},
        {"connector_id": "gsc", "status": "available"},
        {"connector_id": "ga4", "status": "not_connected", "auth_kind": "oauth"},
    ]
    chat = render_data_sources(rows, chat=True)
    # The chosen account's connector and the authorized one, never a source
    # that is not connected.
    assert 'entity_id="search_terms"' in chat and '## Connector "gsc"' in chat
    assert '## Connector "ga4"' not in chat
    # FetchData chooses a lone account in a chat, so the hint does not send
    # the agent to SelectAccount first.
    assert "gsc: available (authorized, no account chosen yet)" in chat

    unattended = render_data_sources(rows)
    assert "<entity_catalogs>" not in unattended
    assert "gsc: available (authorized, no account chosen — SelectAccount resolves it)" in unattended
    assert render_data_sources([], chat=True) == ""


def test_a_deferred_set_trades_its_section_for_a_line_in_the_index():
    mounted = dict(can_execute=True, can_build_reports=True, can_spawn=True)
    eager = build_insights_system_prompt(**mounted)
    lazy = build_insights_system_prompt(**mounted, deferred=ALL_SETS)

    for section in (EXECUTION_CAPABILITY, REPORT_CAPABILITY, SPAWN_CAPABILITY):
        assert section in eager and section not in lazy
    assert LOAD_TOOLS in lazy and LOAD_TOOLS not in eager
    for name in ALL_SETS:
        assert f"`{name}`" in lazy
    # What the index took out is what LoadTools gives back, in a chat's words.
    assert set(TOOLSET_GUIDANCE.values()) == {CHAT_EXECUTION_CAPABILITY, REPORT_CAPABILITY, SPAWN_CAPABILITY}
    # A set the session does not have is not offered.
    only_changes = build_insights_system_prompt(can_execute=True, deferred=(TOOLSET_CHANGES,))
    assert f"`{TOOLSET_REPORT}`" not in only_changes and f"`{TOOLSET_HELPERS}`" not in only_changes
    assert len(lazy) < len(eager)


# ---------------------------------------------------------------------------
# The runner: what the model is actually sent
# ---------------------------------------------------------------------------

async def _first_request(emitted, **build) -> dict:
    llm = RecordingFake(responses=[AIMessage(content="412 sessions.")])
    agent = RUNNER.build_agent(llm=llm, project_id=uuid.uuid4(), user_id=uuid.uuid4(), remember=False, **build)
    await agent.ainvoke(
        {"messages": [HumanMessage(content="How many sessions last week?")]},
        config={"configurable": {"thread_id": f"lookup-{uuid.uuid4()}"}},
    )
    request = llm.requests[0]
    return {
        "tools": {t["function"]["name"] for t in request["tools"]},
        "fetch": next(
            t["function"]["description"] for t in request["tools"] if t["function"]["name"] == "FetchData"
        ),
        "system": str(request["messages"][0].content),
    }


async def test_a_chat_is_sent_the_data_and_account_tools_and_none_of_the_rare_ones(emitted):
    session = create_insights_session(str(uuid.uuid4()))
    sent = await _first_request(emitted, session=session, session_id=session.session_id, emit=emitted)

    assert ALWAYS_TOOLS | {LOAD_TOOLS} <= sent["tools"]
    assert not RARE_TOOLS & sent["tools"]
    assert "## Tools you load when you need them" in sent["system"]
    assert "## Size the work to the question" in sent["system"]
    assert EXECUTION_CAPABILITY not in sent["system"]
    assert 'entity_id="' not in sent["system"]
    assert sent["fetch"] == CHAT_FETCH_DESCRIPTION and "account_chosen" in sent["fetch"]


async def test_an_unattended_run_keeps_every_tool_and_the_prompt_it_had(emitted):
    """Nothing to protect: nobody waits on a scheduled brief's first answer,
    and a run that had to load its change tools could not ask how."""
    sent = await _first_request(emitted, interactive=False)

    assert LOAD_TOOLS not in sent["tools"]
    assert {"ListExecutableOps", "ProposeChanges"} <= sent["tools"]
    assert EXECUTION_CAPABILITY in sent["system"]
    assert "## Size the work to the question" not in sent["system"]
    assert 'entity_id="search_terms"' in sent["system"]
    assert sent["fetch"] == FETCH_DESCRIPTION


# ---------------------------------------------------------------------------
# The account: chosen on the way, when only one fits
# ---------------------------------------------------------------------------

@pytest.fixture
def pulls(monkeypatch):
    """A connector with no account chosen until something chooses one."""
    state = {"bound": False, "pulls": 0, "asked": []}

    def fetch_entity(entity_id, **kw):
        state["pulls"] += 1
        if not state["bound"]:
            return {"status": "needs_account", "entity_id": entity_id, "connector_id": "ga4"}
        return {"status": "ok", "entity_id": entity_id, "data": {"rows": [{"sessions": 412}]}}

    monkeypatch.setattr(data_tools, "fetch_entity", fetch_entity)
    return state


def _fetch_tool(**kw):
    tools = data_tools.build_data_tools_lc(uuid.uuid4(), user_id=uuid.uuid4(), compress=False, **kw)
    return next(t for t in tools if t.name == "FetchData")


async def test_a_chat_fetch_chooses_the_only_account_and_reads_on(pulls, monkeypatch):
    async def choose(connector_id, **kw):
        pulls["asked"].append(connector_id)
        pulls["bound"] = True
        return {"status": "selected", "connector_id": connector_id, "account_id": "properties/1", "account_name": "Acme"}

    monkeypatch.setattr(data_tools, "choose_only_account", choose)
    out = json.loads(await _fetch_tool(auto_account=True).ainvoke({"entity_id": "ga4_landing_pages"}))

    assert out["status"] == "ok" and out["data"]["rows"] == [{"sessions": 412}]
    assert out["account_chosen"]["account_id"] == "properties/1"
    assert out["account_chosen"]["account_name"] == "Acme"
    assert pulls == {"bound": True, "pulls": 2, "asked": ["ga4"]}


async def test_several_accounts_are_still_the_persons_choice(pulls, monkeypatch):
    async def choose(connector_id, **kw):
        return None  # several candidates, or none

    monkeypatch.setattr(data_tools, "choose_only_account", choose)
    out = json.loads(await _fetch_tool(auto_account=True).ainvoke({"entity_id": "ga4_landing_pages"}))

    assert out["status"] == "needs_account" and "account_chosen" not in out
    assert pulls["pulls"] == 1


async def test_an_unattended_fetch_binds_nothing(pulls, monkeypatch):
    async def choose(connector_id, **kw):
        raise AssertionError("an unattended run chose an account")

    monkeypatch.setattr(data_tools, "choose_only_account", choose)
    out = json.loads(await _fetch_tool().ainvoke({"entity_id": "ga4_landing_pages"}))

    assert out["status"] == "needs_account"


@pytest.mark.parametrize("answer, chosen", [
    ({"status": "selected", "connector_id": "ga4", "account_id": "properties/1"}, True),
    ({"status": "ambiguous", "connector_id": "ga4", "candidates": [{}, {}]}, False),
    ({"status": "needs_setup", "connector_id": "ga4"}, False),
    ({"status": "not_connected", "connector_id": "ga4"}, False),
])
async def test_only_a_saved_choice_counts_as_chosen(monkeypatch, answer, chosen):
    seen = {}

    async def select(connector_id, account_id, *, user_id, project_id, pause):
        seen.update(account_id=account_id, pause=pause)
        return answer

    monkeypatch.setattr(connector_tools, "_select_account", select)
    out = await connector_tools.choose_only_account("ga4", user_id=uuid.uuid4(), project_id=uuid.uuid4())

    assert (out is not None) is chosen
    # Never a named account and never a question: one candidate or nothing.
    assert seen == {"account_id": "", "pause": None}


async def test_no_project_means_nothing_to_choose_for(monkeypatch):
    async def select(*a, **kw):
        raise AssertionError("looked for an account with no project to bind it to")

    monkeypatch.setattr(connector_tools, "_select_account", select)
    assert await connector_tools.choose_only_account("ga4", user_id=uuid.uuid4(), project_id=None) is None


# ---------------------------------------------------------------------------
# The verifier: told what the project can answer, in its task
# ---------------------------------------------------------------------------

def test_only_a_chats_verifier_sizes_its_checks_and_reads_coverage():
    """The coverage block and the wording that reads it travel together: the
    runner sets one flag for both (``chat`` in ``build_agent``)."""
    unattended = build_verify_subagent([])
    chat = build_verify_subagent([], chat=True)

    assert unattended["system_prompt"] == SYSTEM_PROMPT and chat["system_prompt"] == CHAT_SYSTEM_PROMPT
    assert "3. Run every check you have the data for." in SYSTEM_PROMPT
    assert "<coverage>" not in SYSTEM_PROMPT and "<coverage>" in CHAT_SYSTEM_PROMPT
    assert "only asks what a number is" in chat["description"]
    assert "only asks what a number is" not in unattended["description"]
    # One template: everything outside the two steps is the same text.
    assert SYSTEM_PROMPT.split("3. Run")[0] == CHAT_SYSTEM_PROMPT.split("3. Run")[0]
    assert SYSTEM_PROMPT.split("## What to report")[1] == CHAT_SYSTEM_PROMPT.split("## What to report")[1]


def test_coverage_names_each_check_once_as_answerable_or_as_its_gap():
    block = coverage_block({"ga4_landing_pages", "ga4_weekly_users"})
    answerable, _, unreachable = block.partition("Checks no connected source can answer")

    for check in CHECKS:
        runnable = set(check.requires) <= {"ga4_landing_pages", "ga4_weekly_users"}
        assert (check.title in answerable) is runnable, check.id
        assert (check.if_skipped in unreachable) is not runnable, check.id
    assert block.startswith("<coverage>") and block.endswith("</coverage>")
    # A project with nothing connected is still a block the verifier can read.
    assert "- none" in coverage_block(set())


def _dispatch(subagent: str, description: str = "Is organic traffic falling?") -> ToolCallRequest:
    call = {"name": TASK_TOOL, "args": {"subagent_type": subagent, "description": description}, "id": "t1"}
    return ToolCallRequest(tool_call=call, tool=None, state={}, runtime=None)


async def _dispatched(middleware, request) -> dict:
    seen = {}

    async def handler(req):
        seen["call"] = req.tool_call
        return "done"

    assert await middleware.awrap_tool_call(request, handler) == "done"
    return seen["call"]


async def test_the_verifiers_task_carries_the_coverage_and_the_thread_does_not():
    async def brief() -> str:
        return "<coverage>\nga4 only\n</coverage>"

    request = _dispatch("verify")
    sent = await _dispatched(task_brief_middleware("verify", brief), request)

    assert sent["args"]["description"] == "Is organic traffic falling?\n\n<coverage>\nga4 only\n</coverage>"
    assert sent["id"] == "t1" and sent["args"]["subagent_type"] == "verify"
    # The call as the model made it is what the thread keeps.
    assert request.tool_call["args"]["description"] == "Is organic traffic falling?"


async def test_another_subagent_and_another_tool_go_as_written():
    async def brief() -> str:
        raise AssertionError("read coverage for a task that is not the verifier's")

    middleware = task_brief_middleware("verify", brief)
    helper = _dispatch("general-purpose")
    assert await _dispatched(middleware, helper) is helper.tool_call
    fetch = ToolCallRequest(tool_call={"name": "FetchData", "args": {}, "id": "f1"}, tool=None, state={}, runtime=None)
    assert await _dispatched(middleware, fetch) is fetch.tool_call


@pytest.mark.parametrize("broken", ["empty", "raises"])
async def test_a_brief_that_cannot_be_read_never_stops_the_verifier(broken):
    async def brief() -> str:
        if broken == "raises":
            raise RuntimeError("database away")
        return "   "

    request = _dispatch("verify")
    assert await _dispatched(task_brief_middleware("verify", brief), request) is request.tool_call


# ---------------------------------------------------------------------------
# ListDataSources: the catalog of what the listed sources hold
# ---------------------------------------------------------------------------

async def test_the_live_list_carries_what_an_agent_adds_and_survives_it_failing(monkeypatch):
    rows = [{"connector_id": "ga4", "status": "bound"}]
    monkeypatch.setattr(connector_tools, "_sources_sync", lambda **kw: {"sources": rows})

    def tool(describe):
        return connector_tools.build_connector_tools_lc(uuid.uuid4(), user_id=uuid.uuid4(), describe_sources=describe)[0]

    seen = []
    out = json.loads(await tool(lambda r: seen.append(r) or {"entity_catalogs": "<x/>", "sources": []}).ainvoke({}))
    assert seen == [rows]
    assert out == {"entity_catalogs": "<x/>", "sources": rows}  # it adds; it cannot replace the list

    def broken(_rows):
        raise RuntimeError("catalog away")

    assert json.loads(await tool(broken).ainvoke({})) == {"sources": rows}
    assert json.loads(await tool(None).ainvoke({})) == {"sources": rows}


# ---------------------------------------------------------------------------
# Memory: a gap is not a finding
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("title, section, gap", [
    ("Paid traffic payment status could not be verified", "What I could not check", True),
    ("Revenue lost to failed payments could not be measured", "Findings", True),
    ("Couldn't verify conversion counts", "Notes", True),
    ("Billing is not connected", "Sources", True),
    ("Organic sessions fell 18% after the March update", "Findings", False),
    ("The pricing page converts at 4.1%", "What happened", False),
    ("Internal traffic inflates sessions by about a tenth", "could_not_check", True),
])
def test_what_a_brief_could_not_check_is_never_filed_as_what_it_found(title, section, gap):
    assert _is_gap(ArtifactFinding(kind="conclusion", title=title, section=section)) is gap


def test_only_a_chat_is_told_that_a_yes_is_not_a_click():
    """An unattended run has nobody to say yes, and reads what it always did."""
    said = "**Proposed is not done.**"
    assert said not in build_insights_system_prompt(can_execute=True)
    assert said in build_insights_system_prompt(can_execute=True, sized=True)
    assert said in TOOLSET_GUIDANCE["changes"]
