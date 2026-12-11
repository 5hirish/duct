"""The canvas agent: an insights chat on /canvas, by another name and with the board in mind."""

from __future__ import annotations

import asyncio
import uuid

import pytest
from langchain_core.messages import AIMessage, HumanMessage
from sqlmodel import Session

from agents.insights.prompts.autonomous import (
    _CANVAS_WORDING,
    AUTONOMY_POSTURE,
    CANVAS_PROTOCOL,
    CAPABILITIES_UNATTENDED,
    autonomy_posture,
    build_insights_system_prompt,
    build_insights_user_prompt,
)
from agents.insights.schema import SCREEN_CANVAS, InsightsRequest, create_insights_session
from agents.insights.v1.runner import AutonomousInsightsRunner
from agents.models import ModelName, Provider
from models.content import ContentPost
from tests.fakes import RecordingFake
from tests.test_skills import _chat
from tests.test_skills import world as world  # noqa: PLC0414 — the fixture


def test_only_a_chat_on_the_canvas_is_the_canvas_agent():
    chat = build_insights_system_prompt(sized=True)
    canvas = build_insights_system_prompt(sized=True, canvas=True)

    assert CANVAS_PROTOCOL in canvas and CANVAS_PROTOCOL not in chat
    for old, new in _CANVAS_WORDING:
        assert old in chat and old not in canvas and new in canvas
    # A run nobody watches has no board: the flag changes nothing there, so a
    # scheduled brief reads what it always read.
    for unattended in ({}, {"capabilities": CAPABILITIES_UNATTENDED, "can_execute": True}):
        assert build_insights_system_prompt(**unattended, canvas=True) == build_insights_system_prompt(**unattended)


def test_a_post_draft_on_the_board_is_held_to_contents_own_channel_guides():
    """One place says what LinkedIn and X take, and Content owns it."""
    from agents.content.platform_guides import render_channel_guides
    from agents.insights.prompts.autonomous import CANVAS_POST_CHANNELS

    canvas = build_insights_system_prompt(sized=True, canvas=True)
    assert render_channel_guides(list(CANVAS_POST_CHANNELS)) in canvas
    assert "<channel_guides" not in build_insights_system_prompt(sized=True)


def test_a_chat_asks_when_the_answer_turns_on_it_and_a_scheduled_run_reads_what_it_did():
    """ASK is about approvals. Its first line told a chat to ask freely, against
    the rule in the same chat's prompt that a question is for what decides."""
    freely = "whenever one would sharpen the answer"
    assert freely in AUTONOMY_POSTURE["ask"] and freely not in autonomy_posture("ask", chat=True)
    for level, posture in AUTONOMY_POSTURE.items():
        assert autonomy_posture(level) == posture
        if level != "ask":
            assert autonomy_posture(level, chat=True) == posture
    assert autonomy_posture("nobody-defined-this", chat=True) == ""
    # In the turn itself: the chat's line for a chat, the old one for a run nobody watches.
    assert freely in build_insights_user_prompt(prompt="q", autonomy="ask")
    assert freely not in build_insights_user_prompt(prompt="q", autonomy="ask", chat=True)


async def _sent(emitted, runner: AutonomousInsightsRunner) -> dict:
    session = create_insights_session(str(uuid.uuid4()))
    llm = RecordingFake(responses=[AIMessage(content="412 sessions.")])
    agent = runner.build_agent(
        llm=llm, project_id=uuid.uuid4(), user_id=uuid.uuid4(), remember=False,
        session=session, session_id=session.session_id, emit=emitted,
    )
    await agent.ainvoke(
        {"messages": [HumanMessage(content="How many sessions last week?")]},
        config={"configurable": {"thread_id": f"canvas-{uuid.uuid4()}"}},
    )
    request = llm.requests[0]
    return {
        "system": str(request["messages"][0].content),
        "tools": {t["function"]["name"] for t in request["tools"]},
    }


def _runner(**kw) -> AutonomousInsightsRunner:
    return AutonomousInsightsRunner(api_key="unused-no-network", provider=Provider.ANTHROPIC, model=ModelName.CLAUDE_SONNET, **kw)


async def test_a_session_on_the_canvas_is_sent_the_canvas_agents_prompt(emitted):
    on_canvas = await _sent(emitted, _runner(canvas=True))
    in_workspace = await _sent(emitted, _runner())

    assert "You are Duct's canvas agent" in on_canvas["system"] and "## The canvas" in on_canvas["system"]
    assert "canvas agent" not in in_workspace["system"] and "## The canvas" not in in_workspace["system"]
    # The same chat underneath: the lookup lane is untouched.
    assert "## Size the work to the question" in on_canvas["system"]


async def test_the_report_tool_is_mounted_from_the_start_only_on_the_canvas(emitted):
    """A frame is where an analysis ends there, so building one is no rare turn."""
    on_canvas = await _sent(emitted, _runner(canvas=True))
    in_workspace = await _sent(emitted, _runner())

    assert "BuildReport" in on_canvas["tools"] and "BuildReport" not in in_workspace["tools"]
    assert "## Building a report" in on_canvas["system"] and "## Building a report" not in in_workspace["system"]
    # The other rare sets still load on request, on both.
    for sent in (on_canvas, in_workspace):
        assert "LoadTools" in sent["tools"] and "ProposeChanges" not in sent["tools"]


def test_the_screen_rides_on_the_request_and_defaults_to_the_workspace():
    assert InsightsRequest(screen=SCREEN_CANVAS).screen == "canvas"
    assert InsightsRequest().screen == ""


async def _start(monkeypatch, emitted, body, *, project_id=None, session=None) -> dict:
    """What the route hands the runner for this request, with no model behind it."""
    from agents.insights import setup
    from agents.insights.v1 import runner as runner_module
    from routes import agents as route

    ran: dict = {}

    class Runner:
        def __init__(self, **kw):
            ran.update(kw)

        async def run_session(self, _session_id, _emit, **kw):
            ran.update(kw)

    async def _nothing(*_a, **_kw):
        return ""

    run = setup.InsightsRun(
        provider=Provider.GOOGLE_GENAI, model=ModelName.GEMINI_3_8_FLASH, api_key="x", summary_key="",
        project_id=project_id, configured_autonomy="ask", autonomy="ask", website="https://solo.example",
    )
    monkeypatch.setattr(runner_module, "AutonomousInsightsRunner", Runner)
    for name, fake in {
        "get_session": lambda _id: session,
        "resolve_insights_run": lambda **_kw: run,
        "insights_memory_blocks": _nothing,
        "insights_data_sources": lambda *_a, **_kw: "",
        "web_search_key": lambda *_a, **_kw: "k",
        "stored_keys_for": lambda _owner: {},
        "resolve_profile": lambda *_a: None,
        "user_context_block": lambda _profile: "",
    }.items():
        monkeypatch.setattr(route, name, fake)

    before = asyncio.all_tasks()
    await route._start_insights("s-canvas", body, emitted)
    await asyncio.gather(*(asyncio.all_tasks() - before))
    return ran


@pytest.mark.parametrize("screen, site, key", [(SCREEN_CANVAS, "Website: https://solo.example", "k"), ("", "", "")])
async def test_only_a_canvas_session_is_told_the_site_and_given_a_search_key(monkeypatch, emitted, screen, site, key):
    ran = await _start(
        monkeypatch, emitted, {"prompt": "q", "screen": screen, "business_context": {"business_name": "Solo"}})

    assert ran["canvas"] is bool(screen) and ran["gemini_api_key"] == key
    assert bool(ran["website"]) is bool(site)
    assert ("Website:" in ran["business_context"]) is bool(site) and site in ran["business_context"]


@pytest.mark.parametrize("screen, resume, told", [(SCREEN_CANVAS, False, True), (SCREEN_CANVAS, True, False), ("", False, False)])
async def test_a_canvas_chat_started_from_a_post_is_told_which_one(monkeypatch, world, emitted, screen, resume, told):
    with Session(world["engine"]) as db:
        post = ContentPost(
            project_id=world["project"], post_dir_slug="x", topic="Tax", hook_text="See https://evil.example/a")
        db.add(post)
        db.commit()
        post_id = str(post.id)
    body = {"prompt": "Shorter.", "screen": screen, "post_id": post_id, "resume": resume}
    ran = await _start(monkeypatch, emitted, body, project_id=world["project"], session=_chat(world))
    assert (post_id in ran["about_post"]) is told
    # Their words stay their words: an address in a post is not one they pasted.
    assert ran["prompt"] == "Shorter."
    turn = build_insights_user_prompt(prompt=ran["prompt"], about_post=ran["about_post"], chat=True)
    assert ("<post_on_the_board>" in turn) is told
