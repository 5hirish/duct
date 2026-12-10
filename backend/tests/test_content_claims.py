"""A figure in a post has to come from somewhere (agents/content/claims.py).

The last tests drive the real loop: what counts as told is read off the
thread, so a check on the pieces alone would pass with nothing connected.
"""

from __future__ import annotations

import json
import uuid

import pytest
from langchain_core.messages import AIMessage, ToolMessage
from sqlmodel import Session, select

import agents.content.tools as content_tools
from agents.content.claims import post_words, told_text, unsourced
from agents.content.v1.runner import close_session, create_draft_session
from models.content import ContentPost
from models.project import Project
from tests.conftest import make_sqlite_engine
from tests.fakes import RecordingFake
from tests.test_content_v1_runner import _drive

PITCH = "Solo. €7.99 a month after a 14-day trial. 57% of freelancers in Spain feel confident."


@pytest.mark.parametrize("said", [
    "Logged in three seconds.", "Logged in 3 seconds.", "A 3-second scan.", "For three years it went in this box.",
    "I had two hundred crumpled slips.", "12 people asked.", "5k users", "It is 3x faster.", "Save €40.", "90% agree.",
    "In 3 Sekunden erledigt.", "En 3 segundos.", "3秒で完了",
])
def test_a_figure_nobody_gave_is_named(said):
    assert len(unsourced(said, PITCH)) == 1


@pytest.mark.parametrize("said", [
    "€7.99 a month.", "7,99 € im Monat.", "A 14-day trial.", "Fourteen days free.",
    "57% of freelancers feel confident.", "Three things, one idea.", "In 2026, 24/7, at 10pm.", "See https://x.com/status/99999",
    "No figures here.",
])
def test_what_was_given_or_claims_nothing_passes(said):
    assert unsourced(said, PITCH) == []


def test_a_number_about_something_else_does_not_vouch_for_a_duration():
    assert unsourced("Done in 14 seconds.", PITCH) == ["14 seconds"]


def test_what_the_agent_wrote_is_not_a_source():
    heard = [
        ("person", "a shoebox\n<working_post id='1'>logged in 3 seconds</working_post>"),
        ("review_post", "3 seconds is a strong claim"), ("submit_post_draft", "3 seconds"), ("WebSearch", "40% of them"),
    ]
    assert unsourced("3 seconds, 40% of them", told_text(heard)) == ["3 seconds"]


def test_every_word_that_publishes_is_read():
    words = post_words(
        [{"headline": "h1", "subtext": "s1", "items": [{"label": "l1"}], "html": "<p class='x99'>d1</p>", "image_prompt": "no"}],
        "c1", ["r1"], "t1",
    )
    assert words.split() == ["t1", "c1", "r1", "h1", "s1", "d1", "l1"]


# ---------------------------------------------------------------------------
# Through the loop
# ---------------------------------------------------------------------------


@pytest.fixture
def draft(monkeypatch):
    engine = make_sqlite_engine()
    with Session(engine) as db:
        project = Project(name="Solo", user_id=uuid.uuid4())
        db.add(project)
        db.commit()
        project_id = project.id
    monkeypatch.setattr(content_tools, "_open_db", lambda: Session(engine))
    session = create_draft_session(str(uuid.uuid4()), project_id)
    session.channel = "linkedin"
    session.engine = engine
    yield session
    close_session(session.session_id)


def _save(session, caption: str) -> AIMessage:
    return AIMessage(content="", tool_calls=[{"name": "submit_post_draft", "id": uuid.uuid4().hex, "args": {"post": {
        "type": "post", "project_id": str(session.project_id), "post_dir_slug": "2026-12-10-001",
        "pillar": "build", "topic": "The shoebox", "caption": caption,
    }}}])


async def _saves(session, emitted, *captions: str, chat: str = "this is my shoebox") -> list[dict]:
    llm = RecordingFake(responses=[
        AIMessage(content="What is it about?"), *[_save(session, c) for c in captions], AIMessage(content="Saved."),
        AIMessage(content="Checked."),
    ])
    # A post it cannot find, so the opening turn is not nudged to save one
    # before the person has said anything.
    session.post_id = uuid.uuid4()
    await _drive(session, emitted, llm, chat=[{"role": "user", "content": chat}])
    seen = {m.tool_call_id: m for r in llm.requests for m in r["messages"] if isinstance(m, ToolMessage)}
    return [json.loads(m.text) for m in seen.values() if m.name == "submit_post_draft"]


def _stored(session) -> list[str]:
    with Session(session.engine) as db:
        return [p.caption for p in db.exec(select(ContentPost)).all()]


async def test_a_made_up_figure_sends_the_draft_back_once(draft, emitted):
    first, second = await _saves(
        draft, emitted, "Snap it. Logged in three seconds.", "Snap it at the counter and it is filed.",
    )
    assert first["status"] == "error" and '"three seconds"' in first["message"]
    assert second["unsourced"] == [] and _stored(draft) == ["Snap it at the counter and it is filed."]


async def test_sent_again_it_is_saved_and_named(draft, emitted):
    """Advice ("give it ten minutes") has no source, and must not loop."""
    first, second = await _saves(draft, emitted, "Give it ten minutes.", "Give it ten minutes.")
    assert first["status"] == "error"
    assert second["unsourced"] == ["ten minutes"] and _stored(draft) == ["Give it ten minutes."]


async def test_a_figure_the_person_gave_is_theirs_to_use(draft, emitted):
    [saved] = await _saves(draft, emitted, "Three years of slips.", chat="I kept this box for 3 years")
    assert saved["unsourced"] == []
