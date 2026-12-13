"""A connection card waits for the answer to what the person asked."""

from __future__ import annotations

import asyncio
import json
import uuid

import pytest

from agents.core.connector_tools import ANSWER_FIRST, OFFER_IN_WORDS, build_connector_tools_lc
from agents.registry import AgentType
from agents.core.session import Asked, close_session
from routes import agents as agents_routes
from tests.test_comment_pins import _post
from tests.test_model_input_contract import rig  # noqa: F401 — the fixture


@pytest.fixture
def connect(rig, monkeypatch):  # noqa: F811
    """RequestConnection on the rig's session, and the cards it showed."""
    monkeypatch.setattr("agents.core.connector_tools._source_sync", lambda connector_id, **_k: {
        "status": "not_connected", "label": connector_id, "auth_kind": "oauth"})
    shown: list[str] = []

    async def pause(_event, body, **_kwargs):
        shown.append(body["connector_id"])
        return {"skipped": True}

    [tool] = [t for t in build_connector_tools_lc(uuid.uuid4(), user_id=uuid.uuid4(), session=rig.session, pause=pause)
              if t.name == "RequestConnection"]

    async def call(connector_id: str) -> dict:
        return json.loads(await tool.ainvoke({"connector_id": connector_id, "reason": "to see more"}))

    call.shown = shown
    return call


async def test_a_question_is_answered_before_its_card(rig, connect):  # noqa: F811
    """Raised mid-analysis, the card kept the first words back (2026-12-10)."""
    await _post(rig, type="chat", content="which of these should I fix first?")

    held = await connect("gsc")
    assert held["status"] == "not_shown" and held["message"] == ANSWER_FIRST and connect.shown == []
    # Once: a connection worth interrupting for is one more call away.
    assert (await connect("gsc"))["status"] == "skipped" and connect.shown == ["gsc"]

    await _post(rig, type="chat", content="and what about the titles?")
    assert (await connect("gsc"))["status"] == "not_shown"


@pytest.mark.parametrize("said, connector", [
    ("how many are still opening the app? that's all in mixpanel", "mixpanel"),
    ("what does Search Console say about that page?", "gsc"),
    ("pull last month's Google Ads spend", "google_ads"),
    ("ok, connect it", "ga4"),
])
async def test_a_card_they_asked_for_is_shown_at_once(rig, connect, said, connector):  # noqa: F811
    await _post(rig, type="chat", content=said)
    assert (await connect(connector))["status"] == "skipped" and connect.shown == [connector]


async def test_two_cards_in_one_response_both_wait(rig, connect):  # noqa: F811
    await _post(rig, type="chat", content="why did sign-ups fall last week?")
    both = await asyncio.gather(connect("ga4"), connect("stripe"))
    assert [r["status"] for r in both] == ["not_shown", "not_shown"] and connect.shown == []


async def test_a_run_nobody_typed_into_holds_nothing(rig, connect):  # noqa: F811
    """An audit offers Search Console after its report, with no message to wait behind."""
    assert rig.session.asked is None
    assert (await connect("gsc"))["status"] == "skipped" and connect.shown == ["gsc"]


async def test_an_audit_offers_a_connection_in_words_and_a_yes_brings_the_card(rig, connect):  # noqa: F811
    """The report is what an audit is asked for. Its offer of Search Console
    came up as a card with the report, ahead of her next question."""
    session_id = str(uuid.uuid4())
    try:
        assert agents_routes._create_session_for(AgentType.SEO_AUDIT, session_id, {"url": "https://example.com"}).asked.offer_in_words
    finally:
        close_session(session_id)

    rig.session.asked = Asked(offer_in_words=True)
    held = await connect("gsc")
    assert held["status"] == "not_shown" and held["message"] == OFFER_IN_WORDS and connect.shown == []

    # A long question after the offer is a question: it is answered first.
    await _post(rig, type="chat", content="which of the nine categories matters most for a blog like mine?")
    assert (await connect("gsc"))["message"] == ANSWER_FIRST
    # A few words after it are its answer.
    await _post(rig, type="chat", content="yes please")
    assert (await connect("gsc"))["status"] == "skipped" and connect.shown == ["gsc"]


async def test_typing_while_a_connection_card_waits_passes_on_it(rig):  # noqa: F811
    """A card waits ten minutes for a click. A question typed meanwhile sat
    behind an offer to connect Search Console (2026-12-10)."""
    rig.session.pending_pauses = {
        "card": {"event": "connection_required", "connector_id": "gsc"},
        "pick": {"event": "account_selection_required", "connector_id": "ga4"},
    }

    sent = await _post(rig, type="chat", content="which one thing do I fix tonight?")

    assert sent["delivery"] == "steer" and sent["skipped"] == ["card"]
    # The message is waiting before the run resumes, so the model call after
    # the skip reads it; an account pick is what the run needs, and stays.
    assert not rig.session.steer_queue.empty()
    assert rig.session.chat_queue.get_nowait() == {"resume": {"card": {"skipped": True}}}
    assert list(rig.session.pending_pauses) == ["pick"]


async def test_a_card_parked_in_process_is_passed_on_too_and_a_question_is_not(rig):  # noqa: F811
    """The audit parks on a Future and cannot steer: its turn ends on the
    skip, and the message starts the next."""
    rig.session.steer_queue = None
    loop = asyncio.get_running_loop()

    rig.session.answer_future = loop.create_future()
    rig.session.parked_on = {"event": "connection_required", "connector_id": "gsc"}
    sent = await _post(rig, type="chat", content="how do I add the byline?")
    assert sent["skipped"] == ["gsc"] and rig.session.answer_future.result() == {"skipped": True}
    assert rig.session.chat_queue.get_nowait()["role"] == "user"

    rig.session.answer_future = loop.create_future()
    rig.session.parked_on = {"event": "questions_required"}
    sent = await _post(rig, type="chat", content="not sure, what do you think?")
    assert "skipped" not in sent and not rig.session.answer_future.done()


def test_an_opening_prompt_is_a_question_too():
    session_id = str(uuid.uuid4())
    try:
        session = agents_routes._create_session_for("insights", session_id, {"prompt": " why did traffic drop? "})
        assert session.asked == Asked(words="why did traffic drop?")
        assert agents_routes._create_session_for("insights", str(uuid.uuid4()), {}).asked is None
    finally:
        close_session(session_id)
