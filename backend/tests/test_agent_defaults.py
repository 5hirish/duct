"""What every live agent has because it is a Duct agent, not because someone
remembered to wire it.

For months the insights agent collected improvements the others did not get:
it alone was told today's date, and only it followed the composer's effort,
loaded rare tools on request and read the person's folders (2026-12-09, found
by asking). This file is the list, held against every active agent in the
registry. A fourth agent fails ``test_every_active_agent_is_held_here`` until
it is added to ``AGENTS``, and then fails the rest until it has them.

The list a person follows is "What every live agent gets" in
``docs/engineering/agent-engineering.md``.
"""

from __future__ import annotations

import inspect
import uuid

import pytest
from langchain_core.messages import AIMessage

import agents.core.mcp_tools as mcp_tools
from agents.audit.crawl import create_audit_session
from agents.audit.schema import CrawlPlan, CrawlResult
from agents.audit.v1.runner import LangChainAuditRunner, build_audit_agent, connected_tools, system_prompt_for
from agents.content.v1.runner import ContentRunner, create_draft_session
from agents.core.device import mount_folders
from agents.core.session import close_session
from agents.insights.schema import create_insights_session
from agents.insights.v1.runner import AutonomousInsightsRunner
from agents.registry import AGENT_REGISTRY, AgentCapability, AgentType, list_specs
from tests.fakes import RecordingFake, tool_names
from tests.test_device_bridge import FakeDesktop

KEY = "unused-no-network"
IDS = {"project_id": uuid.uuid4(), "user_id": uuid.uuid4()}


def _insights(session, emit, llm):
    return AutonomousInsightsRunner(api_key=KEY).build_agent(
        llm=llm, session=session, session_id=session.session_id, emit=emit, **IDS,
    )


def _content(session, emit, llm):
    return ContentRunner(api_key=KEY).build_agent(
        llm=llm, session=session, session_id=session.session_id, emit=emit, mode="draft_post",
        project_id=IDS["project_id"],
    )


def _audit(session, emit, llm):
    connected = connected_tools(session, session.session_id, emit, user_id=IDS["user_id"], with_data=True)
    return build_audit_agent(
        crawl_result=CrawlResult(plan=CrawlPlan(root_url="https://getduct.ai")), llm=llm,
        system_prompt=system_prompt_for(
            "template", "seo_v1", with_data=True, execution=True, connected_tools=bool(connected),
        ),
        session=session, session_id=session.session_id, emit=emit, with_data=True, connected=connected, **IDS,
    )


# agent type -> (its runner, how its session is made, how its live graph is built)
AGENTS = {
    AgentType.INSIGHTS: (AutonomousInsightsRunner, create_insights_session, _insights),
    AgentType.TIKTOK_STUDIO: (ContentRunner, lambda sid: create_draft_session(sid, IDS["project_id"]), _content),
    AgentType.SEO_AUDIT: (LangChainAuditRunner, create_audit_session, _audit),
}
EVERY = pytest.mark.parametrize("agent_type", sorted(AGENTS))


@pytest.fixture
def live(emitted):
    """Build one agent's live graph; returns it with its model and session."""
    made = []

    def build(agent_type, *responses, emit=None):
        _runner, create, graph = AGENTS[agent_type]
        session = create(str(uuid.uuid4()))
        session.user_id = IDS["user_id"]
        made.append(session)
        llm = RecordingFake(responses=list(responses) or [AIMessage(content="ok")])
        return graph(session, emit(session) if emit else emitted, llm), llm, session

    yield build
    for session in made:
        close_session(session.session_id)


async def _say(agent, text="hi"):
    await agent.ainvoke({"messages": [("user", text)]}, {"configurable": {"thread_id": str(uuid.uuid4())}})


def test_every_active_agent_is_held_here():
    assert {spec.type for spec in list_specs(active_only=True)} == set(AGENTS)


@EVERY
def test_it_is_told_what_day_it_is(agent_type):
    assert AGENT_REGISTRY[agent_type].context.current_date


@EVERY
def test_it_can_ask_and_remember(agent_type, live):
    agent, _llm, _session = live(agent_type)
    assert {"AskUserQuestion", "RememberFact", "SearchMemory"} <= tool_names(agent)


@EVERY
@pytest.mark.parametrize("has_servers", [True, False])
async def test_it_reaches_the_tools_the_person_connected_and_says_so_only_then(
    agent_type, has_servers, live, monkeypatch,
):
    monkeypatch.setattr(mcp_tools, "user_has_servers", lambda _user: has_servers)
    agent, llm, _session = live(agent_type)
    assert ({mcp_tools.LIST_TOOL, mcp_tools.CALL_TOOL} <= tool_names(agent)) is has_servers
    await _say(agent)
    system = str(llm.requests[0]["messages"][0].content)
    if agent_type != AgentType.TIKTOK_STUDIO:  # Content's prompt names them in its tool list, "when mounted"
        assert (mcp_tools.CALL_TOOL in system) is has_servers


@EVERY
def test_the_composers_effort_can_reach_it(agent_type):
    runner = AGENTS[agent_type][0]
    assert "thinking" in inspect.signature(runner.__init__).parameters


@EVERY
async def test_the_folders_it_says_it_works_in_are_the_ones_it_reaches(agent_type, live):
    """The registry decides whether the composer may attach a folder at all, so
    the capability and the mount are one fact said twice."""
    desks = []

    def emit(session):
        session.folders = mount_folders([{"grant_id": "g1", "name": "Launch"}])
        desks.append(FakeDesktop(session, {"g1:notes.txt": "ship it"}))
        return desks[0].emit

    agent, llm, _session = live(
        agent_type,
        AIMessage(content="", tool_calls=[
            {"name": "read_file", "args": {"file_path": "/folders/Launch/notes.txt"}, "id": "c1"},
        ]),
        AIMessage(content="done"),
        emit=emit,
    )
    claims = AgentCapability.ATTACHED_FOLDERS in AGENT_REGISTRY[agent_type].capabilities
    await _say(agent, "read my notes")
    assert ("ship it" in str(llm.requests[-1]["messages"][-1].content)) is claims
    assert bool(desks[0].events) is claims
