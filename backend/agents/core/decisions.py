"""How an agent hears what a person did on its cards.

A proposing agent is told to wait and not poll, so a click that approves,
rejects or rolls back its change set is written to the activity log and
nowhere the model reads. Three moments hand it over, all from that one log:

* **the next message** (``routes/agents.py``) carries every decision made since
  the last one;
* **mid-turn**, the loop checks before each model call (``SteerMiddleware`` in
  ``agents/core/lc.py``), so a rollback clicked while the agent writes is not
  answered with "it is live";
* **idle**, an apply wakes the session (``DeepSession.chat_loop``), so nobody
  has to type "Added" to be heard.

The click publishes a signal, never the news itself: :func:`signal_decision`
marks the session, and :func:`read_decisions` reads the log when the model is
about to look. The signal can therefore be lost (a restart, a session on
another instance) at the cost of hearing it at the next message instead.

What they have **not** clicked is handed over too (:func:`waiting_changes`),
with each message and each answered question. "Go ahead" in the chat reads like
an approval and is not one: an agent that asked for a yes, got it, and found
no news of a click told the person their ads had changed when nothing had.

Only an apply wakes an idle agent: there may be a next step waiting on it, or
a failure to explain. A reject or a rollback is the person saying stop, and
stop is not a request for a reply.
"""

from __future__ import annotations

import asyncio
import logging
from typing import Any
from uuid import UUID

from agents.content.persistence import last_user_turn_at, plan_decisions_since
from agents.core.prompts import xml_block
from agents.core.session import latest_session_for, touch_session
from db.session import get_session as db_session
from service.activity import user_decisions_since
from service.execution.service import unapplied_change_sets

logger = logging.getLogger(__name__)

_WAITING_FOR = {"proposed": "waiting for the user's click", "approved": "approved, not applied yet"}

#: ``session.decision_news``: a decision the agent has not read yet.
NEWS_NOTE = "note"  # worth reading if the agent is working anyway
NEWS_WAKE = "wake"  # worth a turn of its own

#: The ``chat_queue`` item that wakes an idle session. It carries no text: the
#: chat loop reads the log when it gets there, so two quick clicks are one turn.
WAKE_FOR_DECISION = {"decision": True}

_ON_ITS_OWN = (
    "This is a notice from Duct, not a message from the user: they clicked a card. "
    "If work they already asked for was waiting on it, carry on with that work. "
    "Otherwise say what happened in one sentence. Start nothing they did not ask for."
)


def read_decisions(session: Any) -> str:
    """What the person did on this thread's cards that the agent has not read.

    Moves the session's cursor, so nothing is said twice. The other half of the
    cursor is the conversation's last user row, which is what covers a resumed
    session and a decision made on /execute.
    """
    conversation_id = getattr(session, "conversation_id", None)
    if not conversation_id:
        return ""
    # Cleared first: a click that lands during the read sets it again.
    session.decision_news = ""
    try:
        with next(db_session()) as db:
            marks = [last_user_turn_at(db, conversation_id), getattr(session, "decisions_read_at", None)]
            since = max((m for m in marks if m is not None), default=None)
            rows = user_decisions_since(db, conversation_id, since)
            plans = plan_decisions_since(db, conversation_id, since)
            if rows or plans:
                session.decisions_read_at = max(r.created_at for r in (*rows, *plans))
            return _render(rows, plans)
    except Exception:  # noqa: BLE001 — a missing reminder must never block a turn
        logger.warning("decisions: unavailable for %s", conversation_id, exc_info=True)
        return ""


def _render(rows: list, plans: list) -> str:
    out = ""
    if rows:
        lines = "\n".join(f"- {r.created_at:%Y-%m-%d %H:%M} UTC: {r.summary}" for r in rows)
        out += xml_block(
            "change_set_decisions",
            "The user acted on your proposed change sets since you last heard from them. "
            "Take these as settled, the latest line last: where anything said in the chat "
            "disagrees, this list is right. Call GetChangeSetStatus for per-change detail. "
            "Duct already remembers what was applied and rolled back, so do not save it again.\n" + lines,
        ) + "\n\n"
    if plans:
        # Accept sends no message (it used to send "Carry on", and the agent
        # went on to draft posts in the plan's pane), so this is how it hears.
        lines = "\n".join(
            f"- {r.created_at:%Y-%m-%d %H:%M} UTC: {(r.data or {}).get('decision', '')} "
            f"\"{(r.data or {}).get('name', '')}\""
            for r in plans
        )
        out += xml_block(
            "plan_decisions",
            "The user decided on the plan you proposed since their last message. Take it as "
            "settled: an accepted plan is saved and on their board, so do not propose it again "
            "or start drafting its posts unless they ask.\n" + lines,
        ) + "\n\n"
    return out


def waiting_changes(session: Any) -> str:
    """This thread's change sets that nobody has applied, or "" for none.

    State, not news: it moves no cursor and is said again for as long as it is
    true, because the thing it prevents is said at any turn.
    """
    conversation_id = getattr(session, "conversation_id", None)
    if not conversation_id:
        return ""
    try:
        with next(db_session()) as db:
            rows = unapplied_change_sets(db, conversation_id)
            lines = "\n".join(f'- "{r.title}" ({r.connector_type}): {_WAITING_FOR[r.status]}' for r in rows)
    except Exception:  # noqa: BLE001 — a missing reminder must never block a turn
        logger.warning("decisions: waiting sets unavailable for %s", conversation_id, exc_info=True)
        return ""
    if not lines:
        return ""
    return xml_block(
        "change_sets_waiting",
        "Nothing in these change sets has happened yet. Only the button on the review card "
        "approves one: a yes in the chat, or picked in a question you asked, does not. If the "
        "user just said yes to one, tell them it is ready and that the button on its card makes "
        "it happen. Never say or remember that it was done.\n" + lines,
    ) + "\n\n"


def read_decision_notice(session: Any) -> str:
    """The same news as a turn of its own, or "" when there is none unread."""
    news = read_decisions(session)
    return news + _ON_ITS_OWN if news else ""


async def signal_decision(conversation_id: UUID | None, user_id: UUID | None, *, wake: bool) -> None:
    """A person just decided on a card: let the conversation's live session know.

    Runs on the event loop, where the session's queues live. No live session
    is the ordinary case for a decision made later on /execute, and needs
    nothing: the next message reads the log.
    """
    session = latest_session_for(conversation_id, user_id)
    if session is None:
        return
    touch_session(session)
    if wake or session.decision_news != NEWS_WAKE:
        session.decision_news = NEWS_WAKE if wake else NEWS_NOTE
    busy = session.turn_active or bool(session.pending_pauses)
    if wake and not busy:
        await session.chat_queue.put(dict(WAKE_FOR_DECISION))


async def take_decisions(session: Any) -> str:
    """What a message should arrive with: the clicks since the last one, and
    the cards still waiting for theirs. Off the event loop: every open stream
    shares it."""
    return await asyncio.to_thread(lambda: read_decisions(session) + waiting_changes(session))


async def take_waiting_changes(session: Any) -> str:
    return await asyncio.to_thread(waiting_changes, session)


async def take_decision_notice(session: Any) -> str:
    return await asyncio.to_thread(read_decision_notice, session)


__all__ = [
    "NEWS_NOTE",
    "NEWS_WAKE",
    "WAKE_FOR_DECISION",
    "read_decision_notice",
    "read_decisions",
    "signal_decision",
    "take_decision_notice",
    "take_decisions",
    "take_waiting_changes",
    "waiting_changes",
]
