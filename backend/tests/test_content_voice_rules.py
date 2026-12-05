"""A project's own voice for text posts (issue #271): writing samples the
writer matches, and the rules it keeps as settings.

What these pin:

  * the rules every project had as constants are the defaults, so a project
    that never edits them drafts exactly as before;
  * the project's values ride in the USER turn, never the cached system prompt;
  * the text writer refuses a banned word the way it refuses an over-length
    post, naming the word, and reads the rule fresh;
  * the Brand tab's caps hold at the route too.
"""

from __future__ import annotations

import asyncio
import json
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlmodel import Session

import agents.content.tools as content_tools
import routes.content as content_routes
import service.auth as auth_service
from agents.content.channels import resolve
from agents.content.prompts import build_orchestrator_system_prompt, build_post_user_prompt
from agents.content.schema import ContentBrandContext
from agents.content.v1.runner import make_session
from agents.content.voice_rules import (
    DEFAULT_BANNED_WORDS,
    MAX_SAMPLES,
    RULES_KEY,
    SAMPLES_KEY,
    VoiceRules,
    banned_words_in,
    voice_rules_of,
    writing_samples_of,
)
from db.session import get_session as get_session_dep
from models.auth import User
from models.content import ContentPost
from models.membership import ProjectMember
from models.project import Project
from service.membership import ROLE_OWNER
from tests.conftest import make_sqlite_engine

SAMPLE = "We shipped the eval gate on a Tuesday.\n\nIt failed us twice before it caught the bug it was built for."


# ---------------------------------------------------------------------------
# The rules as settings
# ---------------------------------------------------------------------------


def test_a_project_that_never_set_them_runs_on_the_old_constants():
    rules = voice_rules_of({"tone": "dry"})

    assert rules.banned_words == list(DEFAULT_BANNED_WORDS)
    assert rules.no_client_names and rules.protect_the_edge


def test_an_empty_banned_list_is_a_choice_and_a_broken_row_is_the_default():
    assert voice_rules_of({RULES_KEY: {"banned_words": []}}).banned_words == []
    assert voice_rules_of({RULES_KEY: "nonsense"}) == VoiceRules()
    assert voice_rules_of({RULES_KEY: {"banned_words": ["  hot   take ", "Hot take", 7]}}).banned_words == ["hot take"]


def test_samples_drop_blanks_and_keep_to_the_cap():
    samples = writing_samples_of({SAMPLES_KEY: ["  ", SAMPLE, *[f"post {i}" for i in range(9)]]})

    assert samples[0] == SAMPLE and len(samples) == MAX_SAMPLES


def test_a_banned_phrase_is_matched_whole_and_case_blind():
    words = ["dive in", "here's a thread", "Game-changer"]

    assert banned_words_in("Let's DIVE   in.", words) == ["dive in"]
    assert banned_words_in("Here’s a thread on pricing", words) == ["here's a thread"]
    assert banned_words_in("a real game-changer", words) == ["Game-changer"]
    assert banned_words_in("We dive into the numbers.", words) == []


@pytest.mark.parametrize(("text", "word"), [
    ("Unlocking growth this quarter", "unlock"),
    ("It unlocked our pipeline", "unlock"),
    ("We were leveraging every channel", "leverage"),
    ("This simplifies onboarding", "simplify"),
    ("Slimming the funnel", "slim"),
    ("Two real game-changers", "game-changer"),
    ("Diving in today", "dive in"),
    ("Two hot takes", "hot take"),
])
def test_a_banned_word_is_caught_in_its_other_forms(text, word):
    assert banned_words_in(text, [word]) == [word]


@pytest.mark.parametrize(("text", "word"), [
    ("Justice for founders", "just"),
    ("A new light fixture", "fix"),
    ("Unlockable achievements", "unlock"),
    ("We dive into the numbers", "dive in"),
    ("Here’s threads of thought", "here's a thread"),
    ("Una idea revolucionaria", "revolucionário"),
    ("See you this evening", "even"),
    ("Big news today", "new"),
    ("Pack your clothes", "cloth"),
])
def test_inflecting_never_reaches_a_different_word(text, word):
    assert banned_words_in(text, [word]) == []


def test_the_word_itself_is_still_caught_beside_a_look_alike():
    assert banned_words_in("This evening, even more", ["even"]) == ["even"]
    assert banned_words_in("News: a new tool", ["new"]) == ["new"]
    assert banned_words_in("Big news", ["news"]) == ["news"]


# ---------------------------------------------------------------------------
# Where they reach the model
# ---------------------------------------------------------------------------


def _brand(**content_brand) -> ContentBrandContext:
    return ContentBrandContext(
        project_id=uuid4(), project_name="Kestrel",
        writing_samples=writing_samples_of(content_brand), voice_rules=voice_rules_of(content_brand),
    )


def test_the_default_text_turn_carries_every_rule_the_system_prompt_used_to():
    turn = build_post_user_prompt(_brand(), None, topic="eval", pillar="build", channel=resolve("twitter"))

    for word in DEFAULT_BANNED_WORDS:
        assert f'"{word}"' in turn
    assert "Never name a customer, client or partner" in turn and "Protect the edge" in turn


def test_the_projects_voice_rides_in_the_user_turn_not_the_cached_prefix():
    brand = _brand(**{
        SAMPLES_KEY: [SAMPLE],
        RULES_KEY: {"banned_words": ["synergy"], "no_client_names": False, "protect_the_edge": False},
    })
    channel = resolve("linkedin")

    turn = build_post_user_prompt(brand, None, topic="eval", pillar="build", channel=channel)
    system = build_orchestrator_system_prompt(brand, "draft_post", channel=channel)

    assert '"synergy"' in turn and SAMPLE in turn
    assert "may be named" in turn and "builds in public" in turn
    assert "synergy" not in system and SAMPLE not in system
    assert "game-changer" not in system   # the constant left the prefix with the rest


def test_a_carousel_caption_hears_the_samples_but_not_the_text_writers_rules():
    turn = build_post_user_prompt(_brand(**{SAMPLES_KEY: [SAMPLE]}), None, topic="eval", pillar="build",
                                  channel=resolve("tiktok"))

    assert SAMPLE in turn and "VOICE RULES" not in turn


# ---------------------------------------------------------------------------
# The writer and the route
# ---------------------------------------------------------------------------


@pytest.fixture
def engine():
    return make_sqlite_engine()


@pytest.fixture
def db(engine):
    with Session(engine) as session:
        yield session


@pytest.fixture
def owner(db):
    row = User(email="writer@example.com")
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


@pytest.fixture
def project(db, owner):
    row = Project(user_id=owner.id, name="Kestrel Studio", slug="kestrel")
    db.add(row)
    db.commit()
    db.refresh(row)
    db.add(ProjectMember(project_id=row.id, user_id=owner.id, role=ROLE_OWNER))
    db.commit()
    return row


def _submit(project, engine, monkeypatch, caption: str, replies: list[str] | None = None) -> tuple[dict, object]:
    monkeypatch.setattr(content_tools, "_open_db", lambda: Session(engine))
    session = make_session(f"voice-{uuid4()}", project.id, "draft_post")
    session.channel = "twitter"

    async def _emit(_event):
        return None

    tools = {t.name: t for t in content_tools.build_content_tools_lc(project.id, _emit, session)}
    draft = {"type": "post", "project_id": str(project.id), "post_dir_slug": f"2026-10-31-{uuid4().hex[:4]}",
             "pillar": "build", "topic": "eval", "caption": caption, "replies": replies or []}
    return json.loads(asyncio.run(tools["submit_post_draft"].ainvoke({"post": draft}))), session


def test_the_writer_refuses_a_default_banned_word_and_names_it(engine, project, monkeypatch):
    result, session = _submit(project, engine, monkeypatch, "Hot take: our eval gate was wrong twice.")

    assert result["status"] == "error" and '"hot take"' in result["message"]
    assert session.post_id is None


def test_the_writer_reads_the_projects_own_list_and_checks_the_reply(engine, db, project, monkeypatch):
    project.content_brand = {RULES_KEY: {"banned_words": ["synergy"]}}
    db.add(project)
    db.commit()

    allowed, _ = _submit(project, engine, monkeypatch, "Hot take: our eval gate was wrong twice.")
    refused, _ = _submit(project, engine, monkeypatch, "Our eval gate was wrong twice.", ["Pure synergy."])

    assert allowed.get("status") != "error", allowed
    assert refused["status"] == "error" and '"synergy"' in refused["message"]
    assert db.query(ContentPost).count() == 1


def _api(db, user) -> TestClient:
    app = FastAPI()
    app.include_router(content_routes.router, prefix="/api")
    app.dependency_overrides[get_session_dep] = lambda: db
    app.dependency_overrides[auth_service.get_current_user] = lambda: user
    return TestClient(app, raise_server_exceptions=False)


def test_the_brand_route_shows_the_defaults_and_keeps_what_was_saved(db, project, owner):
    api = _api(db, owner)

    fresh = api.get(f"/api/content/brand?project_id={project.id}").json()
    saved = api.put(f"/api/content/brand?project_id={project.id}", json={"content_brand": {
        "tone": "dry", SAMPLES_KEY: [SAMPLE], RULES_KEY: {"banned_words": ["synergy"], "protect_the_edge": False},
    }}).json()

    assert fresh["voice_rules"] == fresh["voice_rules_default"] == VoiceRules().model_dump()
    assert saved["voice_rules"] == {"banned_words": ["synergy"], "no_client_names": True, "protect_the_edge": False}
    assert saved["content_brand"][SAMPLES_KEY] == [SAMPLE]


def test_pillars_saved_on_the_brand_tab_are_marked_as_the_persons(db, project, owner):
    """So a crawl or an outside agent's draft never replaces them
    (service/project_draft.py): the Brand tab and drafts share one list."""
    api = _api(db, owner)
    pillars = {"items": [{"id": "color_seasons", "name": "Color seasons", "description": "Typed."}]}

    saved = api.put(f"/api/content/brand?project_id={project.id}", json={"content_pillars": pillars}).json()

    assert saved["content_pillars"] == pillars
    db.refresh(project)
    assert project.provenance["content_pillars"] == "user"


def test_personas_edited_on_the_brand_tab_are_the_projects_one_list(db, project, owner):
    """The Brand tab edits projects.audience.personas, the list setup and an
    MCP draft fill, labelled the person's; the older segment field is kept."""
    project.audience = {"primary_segment": "founders", "personas": [{"name": "Old", "description": "", "priority": "primary"}]}
    db.add(project)
    db.commit()
    api = _api(db, owner)

    saved = api.put(f"/api/content/brand?project_id={project.id}", json={"audience_personas": [
        {"name": "  Priya ", "description": "Solo founder, does marketing alone."},
        {"name": "", "description": "a row left blank"},
        {"name": "Sam", "description": "Fractional marketer, five clients."},
    ]}).json()

    assert saved["audience_personas"] == [
        {"name": "Priya", "description": "Solo founder, does marketing alone.", "priority": "primary", "quotes": []},
        {"name": "Sam", "description": "Fractional marketer, five clients.", "priority": "secondary", "quotes": []},
    ]
    db.refresh(project)
    assert project.audience["primary_segment"] == "founders"
    assert [p["name"] for p in project.audience["personas"]] == ["Priya", "Sam"]
    assert project.provenance["personas"] == "user"
    assert api.get(f"/api/content/brand?project_id={project.id}").json()["audience_personas"] == saved["audience_personas"]

    # A save that leaves them out leaves them alone; an empty list clears them.
    api.put(f"/api/content/brand?project_id={project.id}", json={"tagline": "x"})
    db.refresh(project)
    assert len(project.audience["personas"]) == 2
    api.put(f"/api/content/brand?project_id={project.id}", json={"audience_personas": []})
    db.refresh(project)
    assert project.audience["personas"] == []


def test_the_brand_route_holds_the_persona_caps(db, project, owner):
    api = _api(db, owner)
    person = {"name": "P", "description": "d"}

    too_many = api.put(f"/api/content/brand?project_id={project.id}", json={"audience_personas": [person] * 4})
    too_long = api.put(f"/api/content/brand?project_id={project.id}",
                       json={"audience_personas": [{"name": "P", "description": "x" * 401}]})

    too_many_quotes = api.put(f"/api/content/brand?project_id={project.id}",
                              json={"audience_personas": [{"name": "P", "quotes": ["a", "b", "c", "d"]}]})
    quote_too_long = api.put(f"/api/content/brand?project_id={project.id}",
                             json={"audience_personas": [{"name": "P", "quotes": ["x" * 201]}]})

    assert too_many.status_code == 422 and too_long.status_code == 422
    assert too_many_quotes.status_code == 422 and quote_too_long.status_code == 422


def test_a_personas_quotes_survive_a_writer_that_never_saw_them(db, project, owner):
    """The Brand tab holds the real lines an audience said. An agent editing
    the personas through the MCP server sends names and descriptions only,
    and replacing the list must not wipe what the person pasted."""
    from service.project_draft import edit_fields, persona_rows

    api = _api(db, owner)
    api.put(f"/api/content/brand?project_id={project.id}", json={"audience_personas": [
        {"name": "Priya", "description": "Solo founder.", "quotes": [" Is my ad money working? ", "", "Is my ad money working?"]},
    ]})
    db.refresh(project)
    assert project.audience["personas"][0]["quotes"] == ["Is my ad money working?"]

    edit_fields(project, {"personas": persona_rows([("priya", "Solo founder, 4 hours a week."), ("Sam", "Marketer.")])})
    assert [p.get("quotes") for p in project.audience["personas"]] == [["Is my ad money working?"], None]

    # The Brand tab naming no quotes clears them: the person removed them.
    db.add(project)
    db.commit()
    api.put(f"/api/content/brand?project_id={project.id}", json={"audience_personas": [{"name": "Priya", "quotes": []}]})
    db.refresh(project)
    assert project.audience["personas"][0]["quotes"] == []


def test_brand_fields_an_agent_drafted_are_the_persons_once_saved_on_the_brand_tab(db, project, owner):
    """An MCP draft fills the Brand tab labelled as the person's files; saving
    the tab confirms them, so the next draft keeps what is there."""
    project.tagline, project.provenance = "From the README", {"tagline": "document"}
    db.add(project)
    db.commit()
    api = _api(db, owner)

    api.put(f"/api/content/brand?project_id={project.id}", json={
        "tagline": "My own line", "description": "", "content_brand": {"tone": "dry"},
    })

    db.refresh(project)
    assert project.tagline == "My own line"
    assert project.provenance["tagline"] == "user" and project.provenance["tone"] == "user"
    assert "description" not in project.provenance, "a blank field is not something the person set"


def test_the_brand_route_holds_the_caps(db, project, owner):
    api = _api(db, owner)

    too_many = api.put(f"/api/content/brand?project_id={project.id}",
                       json={"content_brand": {SAMPLES_KEY: ["a post"] * (MAX_SAMPLES + 1)}})
    too_long = api.put(f"/api/content/brand?project_id={project.id}",
                       json={"content_brand": {SAMPLES_KEY: ["x" * 5000]}})

    assert too_many.status_code == 422 and too_long.status_code == 422
