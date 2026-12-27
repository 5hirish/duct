"""Skills: one file each, loaded when the job comes up, and never more authority
than the tools they were given. The first is the content planner on the canvas,
which is Content Studio's own planner working in another chat."""

from __future__ import annotations

import json
import re
import uuid
from datetime import date
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from langchain_core.messages import AIMessage, HumanMessage
from sqlmodel import Session, select

from agents.core.deferred_tools import LOAD_TOOLS
from agents.insights.prompts.autonomous import build_insights_system_prompt
from agents.insights.schema import create_insights_session
from agents.insights.v1.runner import AutonomousInsightsRunner
from agents.models import ModelName, Provider
from agents.skills import (
    CONTENT_PLANNER, POST_WRITER, PUBLISHER_DUCT, VIDEO_EDITOR, VISUALS, builtin_skills, load_skill, skill_guidance, skills_index,
)
from models.auth import User
from models.content import AgentConversation, ContentPlan
from models.membership import ProjectMember
from models.project import Project
from service.membership import ROLE_OWNER
from tests.conftest import make_sqlite_engine
from tests.fakes import RecordingFake

APP_SKILLS = Path(__file__).resolve().parents[2] / "app/src/lib/skills.js"


# -- the files ---------------------------------------------------------------


def test_every_skill_is_whole_published_by_duct_and_says_what_it_is_not_for():
    skills = builtin_skills()
    assert CONTENT_PLANNER in skills
    for skill in skills.values():
        assert skill.publisher == PUBLISHER_DUCT and skill.body and skill.tools
        # Picking between skills goes wrong on the ones that sound alike, and
        # a recipe with no edge gets used for everything near it.
        assert re.search(r"\bNot for\b", skill.description), f"{skill.name} never says what it is not for"
        assert "Done when" in skill.body, f"{skill.name} never says when the job is done"


def test_a_skill_is_short():
    """Under 5,000 tokens with its rules, the ceiling the convention sets;
    long ones measure no better than none (docs/engineering/agent-engineering.md)."""
    from agents.audit.prompts import report_rules
    from agents.content.prompts import planning_rules, post_rules, visual_rules
    from agents.skills import SITE_AUDIT

    rules = {
        CONTENT_PLANNER: planning_rules(), POST_WRITER: post_rules(), VISUALS: visual_rules(vision=False), VIDEO_EDITOR: "",
        SITE_AUDIT: report_rules(),
    }
    for name, skill in builtin_skills().items():
        assert len(skill_guidance(skill, rules.get(name, ""))) / 4 < 5_000


def test_a_skill_with_a_hole_in_it_says_which(tmp_path):
    def skill(folder: str, text: str) -> Path:
        (tmp_path / folder).mkdir()
        (tmp_path / folder / "SKILL.md").write_text(text)
        return tmp_path / folder / "SKILL.md"

    with pytest.raises(ValueError, match="half.*description, publisher, include_tools"):
        load_skill(skill("half", "---\nname: half\nmetadata:\n  title: Half\n---\nDo it.\n"))
    whole = "---\nname: one\ndescription: d\nmetadata:\n  title: H\n  publisher: Duct\n  include_tools: a b\n---\nDo it.\n"
    with pytest.raises(ValueError, match="must match"):
        load_skill(skill("two", whole))
    assert load_skill(skill("one", whole)).tools == ("a", "b")


def test_the_toolbox_names_every_skill_and_no_other():
    """The words for people live in the app, where they are translated."""
    listed = re.findall(r'^\s*name: "([a-z0-9-]+)",$', APP_SKILLS.read_text(encoding="utf-8"), re.M)
    assert sorted(listed) == sorted(builtin_skills())


# -- what the agent is told --------------------------------------------------


def test_only_the_canvas_agent_is_told_of_its_skills():
    line = skills_index((CONTENT_PLANNER,))
    assert line and line in build_insights_system_prompt(sized=True, canvas=True, skills=(CONTENT_PLANNER,))
    assert "## Skills" not in build_insights_system_prompt(sized=True, canvas=True)
    assert build_insights_system_prompt(sized=True, skills=(CONTENT_PLANNER,)) == build_insights_system_prompt(sized=True)
    assert build_insights_system_prompt(canvas=True, skills=(CONTENT_PLANNER,)) == build_insights_system_prompt()


def test_a_type_of_artifact_brings_the_craft_and_the_craft_is_not_a_job():
    """The craft skills come with report, dashboard, document and app in one
    load, and stay out of the prompt's list: none is ever the job itself."""
    from agents.skills import with_companions

    shelf = builtin_skills()
    craft = {name for name, skill in shelf.items() if not skill.listed}
    assert craft == {"ui-ux", "readability", "accessibility"}
    for kind in ("report", "dashboard", "document", "app"):
        assert set(with_companions([kind])) == {kind, *craft}, kind
    index = skills_index(tuple(shelf))
    assert all(f"`{name}`" not in index for name in craft) and "`report`" in index
    # Every companion named is a skill there is.
    assert all(c in shelf for skill in shelf.values() for c in skill.loads)


# -- the planner at work -----------------------------------------------------


@pytest.fixture
def world(monkeypatch):
    """A project with a person in it, and a chat open on its canvas."""
    import agents.content.tools as content_tools
    import db.session as db_session

    engine = make_sqlite_engine()
    monkeypatch.setattr(db_session, "get_engine", lambda: engine)
    monkeypatch.setattr(content_tools, "get_engine", lambda: engine)
    with Session(engine, expire_on_commit=False) as db:
        owner, stranger = User(email="skills-owner@example.com"), User(email="skills-stranger@example.com")
        db.add_all([owner, stranger])
        db.commit()
        project = Project(
            user_id=owner.id, name="Kestrel Studio", slug="kestrel",
            content_pillars={"items": [{"id": "tips", "name": "Tips", "description": "Booking tips"}]},
        )
        db.add(project)
        db.commit()
        db.add(ProjectMember(project_id=project.id, user_id=owner.id, role=ROLE_OWNER))
        conversation = AgentConversation(project_id=project.id, agent_type="insights", mode="chat")
        db.add(conversation)
        db.commit()
        return {"engine": engine, "owner": owner, "stranger": stranger,
                "project": project.id, "conversation": conversation.id}


def _chat(world):
    chat = create_insights_session(str(uuid.uuid4()))
    chat.user_id, chat.conversation_id = world["owner"].id, world["conversation"]
    chat.artifact_project_id = world["project"]
    return chat


def _call(name: str, **args) -> AIMessage:
    return AIMessage(content="", tool_calls=[{"name": name, "args": args, "id": f"c-{uuid.uuid4()}"}])


async def _run(world, chat, emitted, *answers, canvas: bool = True):
    llm = RecordingFake(responses=[*answers, AIMessage(content="Done.")])
    runner = AutonomousInsightsRunner(
        api_key="unused-no-network", provider=Provider.ANTHROPIC, model=ModelName.CLAUDE_SONNET, canvas=canvas)
    agent = runner.build_agent(
        llm=llm, session=chat, session_id=chat.session_id, emit=emitted, project_id=world["project"],
        user_id=world["owner"].id, conversation_id=world["conversation"], remember=False,
    )
    out = await agent.ainvoke(
        {"messages": [HumanMessage(content="What should we post in the first week of October?")]},
        config={"configurable": {"thread_id": f"skills-{uuid.uuid4()}"}},
    )
    tools = [{t["function"]["name"] for t in r["tools"]} for r in llm.requests]
    return out["messages"], tools


def _plan(world, days: int = 7) -> dict:
    return {"type": "plan", "project_id": str(world["project"]), "name": "First week",
            "days": [{"topic": f"topic {i}", "pillar": "tips", "platforms": ["tiktok"], "hook_type": f"h{i}"}
                     for i in range(days)]}


def _plans(world) -> list[ContentPlan]:
    with Session(world["engine"]) as db:
        return list(db.exec(select(ContentPlan)).all())


OPEN = {"start": "2031-10-01", "days": 7}


async def _proposed(world, emitted):
    chat = _chat(world)
    messages, tools = await _run(
        world, chat, emitted,
        _call(LOAD_TOOLS, sets=[CONTENT_PLANNER]), _call("open_plan", **OPEN), _call("submit_plan", plan=_plan(world)),
    )
    return chat, messages, tools


def _client(world, user) -> TestClient:
    import routes.content as content_routes
    import service.auth as auth_service
    from db.session import get_session as get_session_dep

    app = FastAPI()
    app.include_router(content_routes.router, prefix="/api")

    def _db():
        with Session(world["engine"]) as db:
            yield db

    app.dependency_overrides[get_session_dep] = _db
    app.dependency_overrides[auth_service.get_current_user] = lambda: user
    app.dependency_overrides[auth_service.validate_api_key] = lambda: None
    return TestClient(app)


async def test_the_planners_tools_arrive_with_the_skill_and_the_plan_waits_for_a_yes(world, emitted):
    chat, messages, tools = await _proposed(world, emitted)

    mine = set(builtin_skills()[CONTENT_PLANNER].tools)
    assert not mine & tools[0] and mine <= tools[1]
    # Nothing Content can do beyond planning came along with it.
    assert not {"publish_post", "generate_image", "submit_post_draft"} & tools[1]
    loaded, opened, submitted = [str(m.content) for m in messages if m.type == "tool"]
    assert builtin_skills()[CONTENT_PLANNER].body in loaded and "EXACT PlanDraft JSON shape" in loaded
    assert "2031-10-01 to 2031-10-07" in opened and "tips: Tips" in opened and "<plan_review>" in opened
    assert loaded.count(f'<skill name="{CONTENT_PLANNER}">') == 1
    assert "duct_artifact" not in opened
    assert json.loads(submitted)["status"] == "proposed"

    shown = [e for e in emitted.events if e.get("event") == "plan_generated"]
    assert [e["payload"]["status"] for e in shown] == ["proposed"] and len(shown[0]["payload"]["days"]) == 7
    assert _plans(world) == []


async def test_a_plan_needs_its_dates_open_first(world, emitted):
    chat = _chat(world)
    messages, _ = await _run(
        world, chat, emitted, _call(LOAD_TOOLS, sets=[CONTENT_PLANNER]), _call("submit_plan", plan=_plan(world)))
    assert "open_plan first" in str(messages[-2].content)
    assert chat.planner.proposal is None


async def test_accept_on_the_canvas_writes_the_plan_and_only_for_a_member(world, emitted):
    chat, *_ = await _proposed(world, emitted)
    body = {"session_id": chat.session_id, "proposal_id": chat.planner.proposal.proposal_id}

    assert _client(world, world["stranger"]).post("/api/content/plans/accept", json=body).status_code == 404
    assert _plans(world) == []

    accepted = _client(world, world["owner"]).post("/api/content/plans/accept", json=body)
    assert accepted.status_code == 200, accepted.text
    [plan] = _plans(world)
    assert plan.start_date == date(2031, 10, 1) and len(plan.days) == 7
    # The board hears it on the chat's own stream.
    assert chat.event_queue.get_nowait()["payload"]["status"] == "accepted"
    # And the chat stays the chat: it is not filed as that plan's conversation.
    with Session(world["engine"]) as db:
        assert db.get(AgentConversation, world["conversation"]).artifact_type is None


def test_a_chat_that_plans_nothing_has_no_plan_to_accept(world):
    body = {"session_id": _chat(world).session_id, "proposal_id": "p"}
    assert _client(world, world["owner"]).post("/api/content/plans/accept", json=body).status_code == 404


async def test_a_reopened_canvas_has_its_plan_back(world, emitted):
    """Waiting, with its buttons; then, once accepted, as the saved plan."""
    from agents.content.v1.planner import planner_session, restore_planner

    chat, *_ = await _proposed(world, emitted)
    proposal = chat.planner.proposal.proposal_id

    async def reopen() -> tuple:
        again = _chat(world)
        planner_session(again, world["project"])
        emitted.events.clear()
        await restore_planner(again, emitted)
        return again, emitted.events[-1]

    again, shown = await reopen()
    assert (shown["payload"]["status"], shown["payload"]["proposal_id"], shown["replay"]) == ("proposed", proposal, True)

    body = {"session_id": again.session_id, "proposal_id": proposal}
    assert _client(world, world["owner"]).post("/api/content/plans/accept", json=body).status_code == 200
    again, shown = await reopen()
    assert shown["payload"]["status"] == "accepted" and shown["plan_id"] == str(_plans(world)[0].id)


async def test_the_workspace_chat_has_no_skills(world, emitted):
    chat = _chat(world)
    messages, tools = await _run(world, chat, emitted, _call(LOAD_TOOLS, sets=[CONTENT_PLANNER]), canvas=False)
    assert "unknown_set" in str(messages[-2].content) and "open_plan" not in tools[-1] and chat.planner is None


async def test_the_research_pass_opens_only_what_the_chat_may(world, emitted, monkeypatch):
    """The canvas holds the person's accounts, so a research pass started from it
    must not bring a fetch of its own that opens anything."""
    from agents.content import enrichment
    from agents.content.v1 import planner as planner_module

    handed: dict = {}

    async def _enrich(*_a, **kw):
        handed.update(kw)
        return enrichment._degraded(enrichment._local_content_signals(world["project"]), "test", cause="empty")

    monkeypatch.setattr(enrichment, "enrich_content_context", _enrich)
    mine = [object()]
    tools = planner_module.build_planner_tools_lc(
        _chat(world), world["project"], emitted, api_key="k", provider=Provider.ANTHROPIC,
        model=ModelName.CLAUDE_SONNET, web_tools=mine,
    )
    await tools["research_trends"].ainvoke({"focus": "weddings"})
    assert handed["web_tools"] is mine


async def test_research_without_a_search_is_no_research():
    from agents.content.enrichment import enrich_content_context
    from agents.content.schema import ContentBrandContext, ContentResearchContext

    brand = ContentBrandContext(project_id=uuid.uuid4(), project_name="K")
    found = await enrich_content_context(
        brand, "k", base_context=ContentResearchContext(), provider=Provider.ANTHROPIC, web_tools=[])
    assert "no web search" in found.degraded_reason


# -- the eval that asks whether it is picked up ------------------------------


def _trial(task_id: str, *answers):
    from tests.eval.cases import canvas
    from tests.eval.gate import run_trial

    task = canvas.BY_ID[task_id]
    (arm,) = canvas.arms_for(task)
    with canvas.sealed():
        return run_trial(
            task, 1, provider=Provider.OPENROUTER, model="x", api_key="unused", judge=False,
            llm=RecordingFake(responses=[*answers, AIMessage(content="Done.")]),
            make_runner=canvas.ARMS[arm], check=canvas.check,
        )


def test_the_skill_eval_sees_a_plan_changed_and_a_skill_nobody_needed(world):
    """The paid eval's own checks, driven by a fake: the seeded plan opens, one
    day of it changes, and a plan for someone who asked for ideas is a failure."""
    from utils.dates import utcnow

    today = utcnow().date()
    moved = {"date": date.fromordinal(today.toordinal() + 2).isoformat(), "topic": "Quarterly tax dates"}
    good = _trial(
        "canvas/skill-change-one-day",
        _call(LOAD_TOOLS, sets=[CONTENT_PLANNER]), _call("open_plan"), _call("revise_plan_days", changes=[moved]),
    )
    assert good.passed, good.failures
    # The judge is shown the plan, or "it is on your board" reads as untrue.
    assert "Quarterly tax dates (linkedin) [changed]" in good.board
    idle = _trial("canvas/skill-change-one-day")
    assert idle.failures == ["never called open_plan, revise_plan_days"]
    eager = _trial("canvas/skill-three-ideas", _call(LOAD_TOOLS, sets=[CONTENT_PLANNER]), _call("research_trends"))
    assert "research_trends, which this job has no use for" in eager.failures[0]
