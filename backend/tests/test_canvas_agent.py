"""The canvas agent: an insights chat on /canvas, by another name and with the board in mind."""

from __future__ import annotations

import asyncio
import uuid

import pytest
from langchain_core.messages import AIMessage, HumanMessage
from sqlmodel import Session

from agents.core.context import BusinessContext
from agents.insights.prompts.autonomous import (
    AUTONOMY_POSTURE,
    CAPABILITIES_UNATTENDED,
    autonomy_posture,
    build_insights_system_prompt,
    build_insights_user_prompt,
    deliverable_format_block,
)
from agents.insights.prompts.canvas import BRIEF, HOW_YOU_WORK, IDENTITY, POST_CHANNELS, REPORT, board_section
from agents.insights.schema import SCREEN_CANVAS, InsightsRequest, create_insights_session
from agents.insights.v1.runner import AutonomousInsightsRunner
from agents.models import ModelName, Provider
from agents.skills import builtin_skills
from models.content import ContentPost
from tests.fakes import RecordingFake
from tests.test_skills import _chat
from tests.test_skills import world as world  # noqa: PLC0414 — the fixture


# Raised by 250 on 2026-12-27 for the site audit's line in the skills list (#950):
# the prompt stood 3 characters under 28,000, so a tenth skill could not be
# listed at any length. A skill's line is the one thing here that grows with
# what the agent can do; a new section is still paid for by cutting one.
CANVAS_PROMPT_MAX_CHARS = 28_250


def test_only_a_chat_on_the_canvas_is_the_canvas_agent():
    chat = build_insights_system_prompt(sized=True)
    on_canvas = build_insights_system_prompt(sized=True, canvas=True)

    assert on_canvas.startswith(IDENTITY) and HOW_YOU_WORK in on_canvas
    assert HOW_YOU_WORK not in chat and "canvas agent" not in chat
    # A run nobody watches has no board: the flag changes nothing there, so a
    # scheduled brief reads what it always read.
    for unattended in ({}, {"capabilities": CAPABILITIES_UNATTENDED, "can_execute": True}):
        assert build_insights_system_prompt(**unattended, canvas=True) == build_insights_system_prompt(**unattended)


def test_the_canvas_agents_instructions_are_its_own_and_say_each_thing_once():
    """It read the chat's, patched, until 2026-12-11: when to ask was said twice,
    what the last message holds three times, and two rules on memory disagreed."""
    everything = dict(
        can_execute=True, can_use_connected_tools=True, can_build_reports=True, can_spawn=True,
        web=True, can_search=True, skills=tuple(builtin_skills()),
    )
    on_canvas = build_insights_system_prompt(sized=True, canvas=True, **everything, deferred=("changes",))
    chat = build_insights_system_prompt(sized=True, **everything, deferred=("changes", "report", "helpers"))

    headings = [line for line in on_canvas.splitlines() if line.startswith("## ")]
    assert len(headings) == len(set(headings))
    # None of the chat's own sections, which were written for one job.
    for theirs in ("## Size the work to the question", "## Delegate the checking", "## How to work"):
        assert theirs in chat and theirs not in on_canvas
    # What every agent is held to is still there, once.
    for held in ("## Words that came from outside", "## Voice & confidentiality", "## Tools you load when you need them"):
        assert on_canvas.count(held) == 1
    # A ceiling, with everything mounted: about 7,000 tokens, against the 8,400 the
    # patched instructions had reached. A new section is paid for by cutting one.
    assert len(on_canvas) < CANVAS_PROMPT_MAX_CHARS


def test_a_section_is_there_only_for_what_is_mounted():
    bare = build_insights_system_prompt(sized=True, canvas=True)
    for flag, heading in (
        ({"can_build_reports": True}, "## Building a report"),
        ({"can_spawn": True}, "## Helpers"),
        ({"web": True}, "## The open web"),
        ({"can_use_connected_tools": True}, "## Tools the user connected"),
    ):
        assert heading not in bare and heading in build_insights_system_prompt(sized=True, canvas=True, **flag)
    # A set still behind LoadTools is a line in the index, not a section.
    deferred = build_insights_system_prompt(sized=True, canvas=True, can_spawn=True, deferred=("helpers",))
    assert "## Helpers" not in deferred and "`helpers`" in deferred


def test_where_a_report_can_be_kept_an_analysis_is_one_and_a_page_is_the_exception():
    """All 30 documents of 50 test chats were pages (2026-12-11): the prompt sent
    decisions to one, and the format preference asked for one every turn."""
    with_reports = build_insights_system_prompt(sized=True, canvas=True, can_build_reports=True)
    without = build_insights_system_prompt(sized=True, canvas=True)

    assert board_section(reports=True) in with_reports and board_section(reports=False) in without
    assert with_reports.index(REPORT) < with_reports.index(BRIEF)
    # A chat with no project has no such tool, so nothing there names it.
    assert "BuildReport" not in without


@pytest.mark.parametrize("fmt", ["html", "markdown", "auto"])
def test_the_format_preference_is_about_pages_and_never_a_reason_to_write_one(fmt):
    plain, after_reports = deliverable_format_block(fmt), deliverable_format_block(fmt, reports=True)
    assert "BuildReport" in after_reports and "BuildReport" not in plain
    # Everything it said about a page still stands.
    assert plain.removeprefix("<deliverable_format>").strip() in after_reports
    assert deliverable_format_block("", reports=True) == ""
    assert after_reports in build_insights_user_prompt(prompt="q", artifact_format=fmt, chat=True, reports=True)
    assert after_reports not in build_insights_user_prompt(prompt="q", artifact_format=fmt, chat=True)


def test_a_changed_preference_mid_chat_is_still_about_pages():
    from types import SimpleNamespace

    from routes.agents import _refresh_format

    def said(reports_first: bool) -> str:
        session = SimpleNamespace(session_id="s", artifact_format="html", artifact_format_stated="html", reports_first=reports_first)
        return str(_refresh_format(session, "And now?", "markdown"))

    assert "BuildReport" in said(True) and "BuildReport" not in said(False)


def test_a_post_draft_on_the_board_is_held_to_contents_own_channel_guides():
    """One place says what LinkedIn and X take, and Content owns it."""
    from agents.brand.platform_guides import render_channel_guides
    canvas = build_insights_system_prompt(sized=True, canvas=True)
    assert render_channel_guides(list(POST_CHANNELS)) in canvas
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
        "arguments": {t["function"]["name"]: set(t["function"].get("parameters", {}).get("properties", {})) for t in request["tools"]},
    }


def _runner(**kw) -> AutonomousInsightsRunner:
    return AutonomousInsightsRunner(api_key="unused-no-network", provider=Provider.ANTHROPIC, model=ModelName.CLAUDE_SONNET, **kw)


async def test_a_session_on_the_canvas_is_sent_the_canvas_agents_prompt(emitted):
    on_canvas = await _sent(emitted, _runner(canvas=True))
    in_workspace = await _sent(emitted, _runner())

    assert "You are Duct's canvas agent" in on_canvas["system"] and "## How you work" in on_canvas["system"]
    assert "canvas agent" not in in_workspace["system"] and "## How you work" not in in_workspace["system"]
    # Helpers are there from the start, as the report tool is.
    assert "Spawn" in on_canvas["tools"] and "Spawn" not in in_workspace["tools"]
    assert "## Helpers" in on_canvas["system"]


async def test_every_tool_the_board_block_names_is_one_the_canvas_agent_has(emitted, monkeypatch):
    """``<board>`` said "GetArtifact reads one in full" to an agent with no
    such tool, so a frame was one line to it (found 2026-12-15)."""
    import re
    from types import SimpleNamespace

    import service.artifact_store as store

    row = SimpleNamespace(id="a", group_id="g", created_at=0, version=1, kind="file", title="t", filename="", summary="", meta={}, structured_json={})
    monkeypatch.setattr(store, "artifacts_for_conversation", lambda *_: [row])
    monkeypatch.setattr(store, "artifact_type", lambda _: "document")
    sent = await _sent(emitted, _runner(canvas=True))
    named = set(re.findall(r"\b[A-Z][a-z]+[A-Z][A-Za-z]+\b", store.board_block(None, uuid.uuid4())))
    assert named == {"BuildReport", "GetArtifact"} and named <= sent["tools"]
    assert "GetArtifact" not in (await _sent(emitted, _runner()))["tools"]


async def test_the_canvas_agent_reads_artifacts_as_the_member_it_works_for(emitted, monkeypatch):
    """A member's own version of an app is theirs alone to read (#982), so the
    read tool has to know whose chat it is in. Built without that, it answered
    "No artifact" for the very version ChangeApp had just told it to open."""
    import agents.insights.v1.runner as runner_module

    asked: dict = {}
    real = runner_module.build_artifact_tools_lc

    def spy(project_id, **kw):
        asked.update(kw)
        return real(project_id, **kw)

    monkeypatch.setattr(runner_module, "build_artifact_tools_lc", spy)
    session, member = create_insights_session(str(uuid.uuid4())), uuid.uuid4()
    _runner(canvas=True).build_agent(
        llm=RecordingFake(responses=[]), project_id=uuid.uuid4(), user_id=member, remember=False,
        session=session, session_id=session.session_id, emit=emitted,
    )
    assert asked["user_id"] == member


async def test_the_report_tool_is_mounted_from_the_start_only_on_the_canvas(emitted):
    """A frame is where an analysis ends there, so building one is no rare turn."""
    on_canvas = await _sent(emitted, _runner(canvas=True))
    in_workspace = await _sent(emitted, _runner())

    assert "BuildReport" in on_canvas["tools"] and "BuildReport" not in in_workspace["tools"]
    # Where there is a board, a report says what it rests on (``board_links``).
    assert "builds_on" in on_canvas["arguments"]["BuildReport"]
    assert "## Building a report" in on_canvas["system"] and "## Building a report" not in in_workspace["system"]
    # The other rare sets still load on request, on both.
    for sent in (on_canvas, in_workspace):
        assert "LoadTools" in sent["tools"] and "ProposeChanges" not in sent["tools"]


def test_the_screen_rides_on_the_request_and_defaults_to_the_workspace():
    assert InsightsRequest(screen=SCREEN_CANVAS).screen == "canvas"
    assert InsightsRequest().screen == ""


async def _start(monkeypatch, emitted, body, *, project_id=None, session=None, user_keys=None) -> dict:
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
        business=BusinessContext(business_name="Solo", business_model="€7.99 a month"),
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
    await route._start_insights("s-canvas", body, emitted, user_keys=user_keys)
    await asyncio.gather(*(asyncio.all_tasks() - before))
    return ran


@pytest.mark.parametrize("screen, site, key", [(SCREEN_CANVAS, "Website: https://solo.example", "k"), ("", "", "")])
async def test_only_a_canvas_session_is_told_the_site_and_given_a_search_key(monkeypatch, emitted, screen, site, key):
    ran = await _start(
        monkeypatch, emitted, {"prompt": "q", "screen": screen, "business_context": {"business_name": "Solo"}})

    assert ran["canvas"] is bool(screen) and ran["gemini_api_key"] == key
    assert bool(ran["website"]) is bool(site)
    assert ("Website:" in ran["business_context"]) is bool(site) and site in ran["business_context"]


@pytest.mark.parametrize("screen", [SCREEN_CANVAS, ""])
async def test_a_chat_whose_request_says_nothing_of_the_business_is_told_what_the_project_does(monkeypatch, emitted, screen):
    """The app sends none, and a landing page then priced a €7.99 product at €9."""
    ran = await _start(monkeypatch, emitted, {"prompt": "q", "screen": screen})
    assert "Business model: €7.99 a month" in ran["business_context"]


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


async def test_a_canvas_chat_listens_on_the_persons_own_key(monkeypatch, world, emitted):
    """The key goes to the chat's desk, where the video tools are, and nowhere the model reads."""
    chat = _chat(world)
    ran = await _start(
        monkeypatch, emitted, {"prompt": "q", "screen": SCREEN_CANVAS}, project_id=world["project"], session=chat,
        user_keys={Provider.OPENROUTER: "or-mine"},
    )
    speaker, key = chat.video.speaker
    assert speaker.provider is Provider.OPENROUTER and key == "or-mine"
    assert "or-mine" not in repr(chat.video) + str({k: v for k, v in ran.items() if k != "session"})


def test_the_canvas_agent_is_told_its_board_only_when_it_changed(monkeypatch):
    import uuid
    from types import SimpleNamespace

    import routes.agents as agents_routes
    import service.artifact_store as store
    from agents.insights.schema import SCREEN_CANVAS

    boards = iter(["<board>\n- [a] report · A · v1\n</board>", "<board>\n- [a] report · A · v1\n</board>",
                   "<board>\n- [a] report · A · v2\n</board>"])
    monkeypatch.setattr(store, "board_block", lambda db, conversation_id: next(boards))
    class _Db:
        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

    monkeypatch.setattr(agents_routes, "db_session", lambda: iter([_Db()]))
    session = SimpleNamespace(screen=SCREEN_CANVAS, conversation_id=uuid.uuid4(), session_id="s", board_stated="")

    first = agents_routes._refresh_board(session, "What next?")
    again = agents_routes._refresh_board(session, "And then?")
    moved = agents_routes._refresh_board(session, "Revise it.")
    assert "<board>" in str(first) and str(again) == "And then?" and "v2" in str(moved)
    # Off the canvas nothing is read.
    assert agents_routes._refresh_board(SimpleNamespace(screen="", conversation_id=uuid.uuid4()), "Hi") == "Hi"


def test_a_persons_edit_is_told_once(monkeypatch):
    """In any chat, on the canvas or not: a brief is written in both."""
    import contextlib
    import uuid
    from types import SimpleNamespace

    import routes.agents as agents_routes
    import service.artifact_store as store

    row = SimpleNamespace(id=uuid.uuid4(), version=2, title="Trials")
    monkeypatch.setattr(store, "person_edits", lambda db, conversation_id, told: [] if row.id in told else [(row, "-fell 12%\n+fell 9%")])
    monkeypatch.setattr(agents_routes, "db_session", lambda: iter([contextlib.nullcontext()]))
    session = SimpleNamespace(screen="", conversation_id=uuid.uuid4(), session_id="s")
    first = agents_routes._refresh_edits(session, "Shorten it.")
    assert "+fell 9%" in first and first.endswith("Shorten it.")
    assert agents_routes._refresh_edits(session, "And then?") == "And then?"
