"""An answer reaches the card it was given to, or that card is asked again.

A paused tool re-runs from its start on resume, and LangGraph hands each
resume to the interrupt at the same position in the re-run. When the path
changed in between (a sign-in landed, so the connection card is no longer on
it), the next card took the previous card's answer: the account picker read
"I signed in" as "nothing chosen" (2026-12-14). The route stamps each answer
with its card (``addressed``) and ``interrupt_pause`` checks the stamp.
"""

from __future__ import annotations

import pytest

import agents.core.lc as lc
from agents.core.events import AgentEvent
from agents.core.session import ANSWERED_CARD, WROTE_INSTEAD, addressed

PICKER = AgentEvent.ACCOUNT_SELECTION_REQUIRED
CONNECT = AgentEvent.CONNECTION_REQUIRED


@pytest.fixture
def resumes(monkeypatch):
    """The re-run's interrupts, answered in order; what each one asked."""
    asked: list[str] = []
    queue: list = []

    def interrupt(card):
        asked.append(card["event"])
        return queue.pop(0)

    monkeypatch.setattr(lc, "interrupt", interrupt)
    return queue, asked


async def test_an_answer_to_this_card_is_its_answer_without_the_stamp(resumes):
    queue, asked = resumes
    queue.append(addressed({"account_id": "1"}, {"event": PICKER}))
    assert await lc.interrupt_pause(PICKER, {}) == {"account_id": "1"}
    assert asked == [PICKER]


async def test_another_cards_answer_makes_this_card_ask_for_its_own(resumes):
    queue, asked = resumes
    queue.extend([addressed({"connected": True}, {"event": CONNECT}), addressed({"account_id": "2"}, {"event": PICKER})])
    assert await lc.interrupt_pause(PICKER, {}) == {"account_id": "2"}
    assert asked == [PICKER, PICKER]


async def test_a_message_typed_instead_passes_whichever_card_it_meets(resumes):
    queue, _ = resumes
    queue.append(addressed(dict(WROTE_INSTEAD), {"event": CONNECT}))
    answer = await lc.interrupt_pause(PICKER, {})
    assert answer["wrote_instead"] is True and ANSWERED_CARD not in answer


async def test_an_answer_stored_before_the_stamp_is_taken_as_it_was(resumes):
    queue, _ = resumes
    queue.append({"approved": True})
    assert await lc.interrupt_pause(AgentEvent.TOOL_APPROVAL_REQUIRED, {}) == {"approved": True}


# ---------------------------------------------------------------------------
# A cut turn is told to the model once, with the next message
# ---------------------------------------------------------------------------


def test_a_cut_turn_is_said_once_with_the_next_message():
    import asyncio as _asyncio
    import uuid

    from agents.core.session import TURN_CUT_NOTE, BaseAgentSession, take_turn_cut

    session = BaseAgentSession(session_id=str(uuid.uuid4()), event_queue=_asyncio.Queue(), chat_queue=_asyncio.Queue())
    assert take_turn_cut(session) == ""
    session.turn_cut = True
    assert take_turn_cut(session) == TURN_CUT_NOTE
    assert take_turn_cut(session) == ""


def test_a_resumed_question_after_a_cut_opens_with_the_note():
    from agents.core.session import TURN_CUT_NOTE
    from agents.insights.v1.runner import _resumed_opening

    opening = _resumed_opening("And GA4?", "html", cut=TURN_CUT_NOTE)
    assert "<turn_interrupted>" in opening and opening.endswith("And GA4?")
    assert "<turn_interrupted>" not in _resumed_opening("And GA4?", "html")
