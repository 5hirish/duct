"""Shared in-process session registry + the human-in-the-loop port.

One registry for every streaming agent, so audit / content / insights stop
copy-pasting the identical plumbing. Each agent's session model subclasses
``BaseAgentSession`` to add its own fields.

The pause port
--------------
A run that needs a human — a clarifying question, a connector to authorize, an
account to choose — parks on a ``PauseFn``: ``await pause(event, payload)``
returns whatever the user sent back. Two implementations exist, and which one a
tool gets is decided by the binder that mounts it, never by the tool body:

* ``make_future_pause`` (here) — emit the event over SSE and await an
  ``asyncio.Future`` the messages route resolves. In-process, so it dies with
  the worker and gives up after ``ASK_USER_TIMEOUT``. This is what the Claude
  Agent SDK runners use, and what a LangChain agent without a checkpointer
  (audit v1) uses.
* ``interrupt_pause`` (``agents/core/lc.py``) — LangGraph's ``interrupt()``.
  The pause lives in the thread's checkpoint: it survives a redeploy, has no
  timeout, and the same thread can be resumed from any process. Insights v1
  uses it; ``stream_agent`` is what turns the interrupt into the SSE event.

The registry itself is in-process only (not shared across Railway instances).
"""

from __future__ import annotations

import asyncio
import logging
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Protocol

from agents.core.events import AgentEvent

logger = logging.getLogger(__name__)

EmitFn = Callable[[dict], Awaitable[None]]

# Default wait for an AskUserQuestion answer before giving up. Only the
# in-process pause has a timeout: a checkpointed interrupt waits indefinitely.
ASK_USER_TIMEOUT = 120.0


# What a card resumes with when the person typed a message instead of
# answering it (``routes/agents._pass_on_pauses``). A message always wins: a
# question, an account pick or an approval that held it back left a comment
# "queued" behind a card nobody meant to answer. Each pause reads it as "not
# this, read their message", and an approval as a no.
WROTE_INSTEAD: dict = {"skipped": True, "wrote_instead": True}

# What the model reads in place of an answer, for any card passed that way.
WROTE_INSTEAD_NOTE = (
    "The person wrote a message instead of answering this. It reaches you beside "
    "this result, or as the next message if not. Follow the message; do not guess "
    "the answer you asked for. Ask again only if the work cannot go on without it."
)


def wrote_instead(answer: dict | None) -> bool:
    """True when a card was passed by a message rather than answered."""
    return bool((answer or {}).get("wrote_instead"))


# What the model reads ahead of the next message after a turn was cut short.
# A cut turn leaves no trace the model can see: the tool it called may have
# written, or not, and it went on as if the turn had ended. Codex writes
# ``<turn_aborted>`` into history before announcing the abort, and OpenCode
# marks the message aborted, for the same reason.
TURN_CUT_NOTE = (
    "<turn_interrupted>Your previous turn was cut off before it finished (stopped, "
    "or Duct restarted). A tool you called then may have run, part-run or not run. "
    "Before repeating anything that writes (a report, a memory, a change), check "
    "whether it is already done. Do not apologise for it; answer the message below."
    "</turn_interrupted>\n\n"
)


def take_turn_cut(session: Any) -> str:
    """``TURN_CUT_NOTE`` once after a cut turn, else ""."""
    if not getattr(session, "turn_cut", False):
        return ""
    session.turn_cut = False
    return TURN_CUT_NOTE


# Which card an answer was given to (the pause's event), stamped on by the
# route when it resumes a checkpointed pause. A paused tool re-runs from its
# start, and LangGraph hands each resume to the pause at the same position in
# the re-run: a path that changed under it gave the connection card's "I
# signed in" to the account picker, read as "nothing chosen" (2026-12-14).
# ``interrupt_pause`` checks the stamp and asks again when it is another
# card's. Codex keys every server request by id for the same reason.
ANSWERED_CARD = "answered_card"


def addressed(answer: dict, pause: dict | None) -> dict:
    """``answer`` stamped with the card it was given to, when that is known."""
    event = (pause or {}).get("event")
    return {**answer, ANSWERED_CARD: str(event)} if event else dict(answer)


class PauseFn(Protocol):
    """Park the run until a human responds; return what they sent.

    ``event`` is the ``AgentEvent`` the UI renders a card for and ``payload`` is
    what that card needs. ``timeout`` is a hint the in-process implementation
    honours and the checkpointed one ignores. An empty dict means "no answer" —
    every caller treats that as "carry on without it", never as an error.
    """

    async def __call__(
        self, event: str, payload: dict, *, timeout: float | None = None
    ) -> dict: ...


@dataclass
class Asked:
    """The message a turn is answering, kept until the next one arrives."""

    words: str = ""
    has_file: bool = False
    # The connectors whose card was held back for this message, each once.
    held: set[str] = field(default_factory=set)
    # The connectors whose card was then shown for it (a second call).
    shown: set[str] = field(default_factory=set)
    # The connectors offered in words for an earlier message and never shown:
    # the person has heard the offer, so a few words from them may be its yes.
    offered: frozenset[str] = frozenset()
    # A run whose deliverable is the answer (an audit's report): a connection
    # is offered in a sentence, and the card waits for a yes.
    offer_in_words: bool = False

    def after(self, words: str = "", *, has_file: bool = False) -> Asked:
        """The next message, remembering what this one was offered."""
        return Asked(words=words, has_file=has_file, offered=(self.offered | frozenset(self.held)) - self.shown)


@dataclass(kw_only=True)
class BaseAgentSession:
    """Fields every streaming-agent session needs. Subclass to add agent extras.

    ``kw_only`` so subclasses can declare required fields after these defaulted
    ones without dataclass ordering errors.
    """

    session_id: str
    agent_type: str = ""
    event_queue: Any                  # asyncio.Queue — agent → SSE consumer
    chat_queue: Any                   # asyncio.Queue — user messages → agent
    answer_future: Any | None = None  # asyncio.Future | None — AskUserQuestion bridge
    created_at: float = 0.0           # time.monotonic() at registration
    last_activity: float = 0.0        # time.monotonic() of last consumer/user activity — drives stale pruning
    pipeline_task: Any | None = None  # asyncio.Task — cancelled on close
    grace_task: Any | None = None     # asyncio.Task — closes the session if no consumer reconnects in time
    # Checkpointed pauses the run is parked on, keyed by interrupt id — the
    # LangGraph half of the pause port. Empty for a run on the Future bridge,
    # which parks on ``answer_future`` instead. The messages route reads this
    # to decide which of the two an answer resolves.
    pending_pauses: dict[str, dict] = field(default_factory=dict)
    # What a Future-bridged run is parked on — the event as it was emitted —
    # so a client that reattaches after the frame went by can put the card
    # back. None once answered.
    parked_on: dict | None = None
    # One card at a time on the Future bridge. It has one Future, and a model
    # may call two pausing tools at once: the second card's Future would
    # replace the first's, whose answer then reaches nobody.
    pause_lock: asyncio.Lock = field(default_factory=asyncio.Lock)
    # Input that arrives while a turn is running. A harness that can inject a
    # message at its next model call (LangGraph, through SteerMiddleware in
    # agents/core/lc.py) sets this to a queue; the route steers into it. Left
    # None, the route falls back to chat_queue and the message waits for the
    # next turn. Either way the user is never told to wait.
    steer_queue: Any | None = None
    # True while the runner is inside a turn — what makes a new message a
    # steer rather than the start of the next turn.
    turn_active: bool = False
    # The follow-up turn in flight, as its own task, so a Stop can end the
    # turn and keep the chat: cancelling ``pipeline_task`` ends both, and the
    # next message then went to a session that no longer existed.
    turn_task: Any | None = None
    # True once the opening run has finished. A client that reattaches mid-turn
    # reads it to know whether the turn it joined ends with the run's finish
    # event (the opening) or only with the turn's own stop (a follow-up).
    opened: bool = False
    # Folders on the person's computer attached to this chat, by mount name
    # (agents/core/device.py), and the device calls waiting on the desktop
    # app's answer, by call id. Names and grant ids only: the cloud never
    # holds a path on the person's disk.
    folders: dict = field(default_factory=dict)
    device_calls: dict = field(default_factory=dict)
    # The folders the agent was last told about, so a turn announces a change
    # once rather than on every message.
    folders_announced: tuple = ()
    # Whether a recording's sound must stay on the person's computer: they make
    # transcripts there and have not let a key finish the job. That choice
    # lives in their app, on that computer, so the app declares it when the
    # chat opens and again with each message (routes/agents.py). False from an
    # app that does not say, which is how it was before the choice existed.
    speech_stays_here: bool = False
    # What the person last asked, which a connection card waits behind
    # (agents/core/connector_tools.py). None on a run nobody typed into.
    asked: Asked | None = None
    # A decision made on one of this chat's cards that the agent has not read,
    # and the time of the last one it has (agents/core/decisions.py).
    decision_news: str = ""
    decisions_read_at: datetime | None = None
    # The last turn on this thread was cut before it finished (a Stop, a
    # closed tab, a restart): the next message tells the model (TURN_CUT_NOTE).
    turn_cut: bool = False
    # The <board> block the canvas agent was last sent (routes/agents.py
    # ``_refresh_board``): a message whose board is unchanged sends none.
    board_stated: str = ""
    # The composer's dials (agents/core/dials.py): what this session runs on,
    # how to resolve another choice (None for a session that cannot be moved),
    # and the resolved run waiting for the next turn.
    dials: Any | None = None
    resolve_run: Callable[..., Any] | None = None
    next_run: Any | None = None


CLIENT_MESSAGE_ID = "client_message_id"


def take_client_id(item: Any) -> tuple[Any, str]:
    """Split a queued message from the id the client stamped on it.

    Queue items are the message the harness will send — the SDK runners pass
    them straight through as the user turn — so the id rides as a sibling key
    and must come off before the item is used. Items without one (answers,
    tests, older clients) pass through unchanged.
    """
    if isinstance(item, dict) and CLIENT_MESSAGE_ID in item:
        item = dict(item)
        return item, str(item.pop(CLIENT_MESSAGE_ID) or "")
    return item, ""


# Single shared registry across all agent types (UUID keys — no collisions).
_sessions: dict[str, BaseAgentSession] = {}


def get_session(session_id: str) -> BaseAgentSession | None:
    return _sessions.get(session_id)


def register_session(session: BaseAgentSession) -> BaseAgentSession:
    """Register a freshly-built session, stamping created_at if unset."""
    if not session.created_at:
        session.created_at = time.monotonic()
    if not session.last_activity:
        session.last_activity = session.created_at
    _sessions[session.session_id] = session
    return session


def latest_session_for(conversation_id: Any, user_id: Any) -> BaseAgentSession | None:
    """This person's live session on a conversation, or None.

    The most recently active one when two tabs hold the same thread: they share
    a checkpoint, so only one may be given something to say.
    """
    if conversation_id is None or user_id is None:
        return None
    found = [
        s for s in list(_sessions.values())
        if str(getattr(s, "conversation_id", None)) == str(conversation_id)
        and str(getattr(s, "user_id", None)) == str(user_id)
    ]
    return max(found, key=lambda s: s.last_activity, default=None)


def thread_held_elsewhere(session: BaseAgentSession) -> bool:
    """Whether another live session holds this session's conversation: a tab
    that came back and opened a session of its own. Closing this one then
    interrupts nothing the person sees; the thread carries on there."""
    conversation_id = getattr(session, "conversation_id", None)
    if conversation_id is None:
        return False
    return any(
        other is not session and str(getattr(other, "conversation_id", None)) == str(conversation_id)
        for other in list(_sessions.values())
    )


def detached_session_for(conversation_id: Any, *, user_id: Any, agent_type: str, screen: str = "") -> BaseAgentSession | None:
    """The live session already running this conversation's thread with nobody
    attached (its tab reloaded: the stream ended and the grace close is
    pending), or None.

    One thread, one writer. A reopen used to start a second runner on the
    same LangGraph thread whenever the tab lost its session handle; two
    runners then replayed the same card, answered it twice and filed each
    other's close as a cancel (2026-12-14). Codex refuses a second
    ``thread/resume`` the same way. A session with a consumer still attached
    (another open tab) is not handed over: its stream has one reader.
    """
    if not conversation_id:
        return None
    for session in list(_sessions.values()):
        if (
            str(getattr(session, "conversation_id", None)) == str(conversation_id)
            and getattr(session, "user_id", None) == user_id
            and getattr(session, "agent_type", "") == agent_type
            and getattr(session, "screen", "") == screen
            and getattr(session, "grace_task", None) is not None
            and not getattr(session, "grace_task").done()
        ):
            return session
    return None


def live_session_count(user_id: Any) -> int:
    """How many registered sessions belong to ``user_id``.

    Ownership is the ``user_id`` routes/agents.py stamps at creation. A session
    without one — the legacy content streams — belongs to
    nobody and is never counted, and neither is anything for a None user.
    """
    if user_id is None:
        return 0
    return sum(1 for s in list(_sessions.values()) if getattr(s, "user_id", None) == user_id)


def touch_session(session: BaseAgentSession | None) -> None:
    """Mark a session as active *now*. Called whenever a live SSE consumer reads
    a frame (data or keep-alive ping) or the user sends a message, so the stale
    pruner measures inactivity rather than total age — an actively-streaming
    session is never killed just for being long-lived. No-op on None."""
    if session is not None:
        session.last_activity = time.monotonic()


def close_session(session_id: str) -> None:
    """Pop a session, cancel its background pipeline task, and signal its chat
    generator to stop. Safe to call multiple times / on unknown ids."""
    session = _sessions.pop(session_id, None)
    if session is None:
        return
    task = session.pipeline_task
    if task is not None and not task.done():
        task.cancel()
    grace = session.grace_task
    if grace is not None and not grace.done():
        grace.cancel()
    # Helpers started in the background are tasks of their own, so cancelling
    # the turn does not reach them (agents/insights/spawn.Roster).
    helpers = getattr(session, "helpers", None)
    if helpers is not None:
        try:
            helpers.stop_all("the chat was closed")
        except Exception:  # noqa: BLE001 — closing never fails on a helper
            pass
    try:
        session.chat_queue.put_nowait(None)  # sentinel — stops the chat-queue loop
    except Exception:
        pass
    try:
        session.event_queue.put_nowait(None)  # sentinel — ends the SSE stream (_sse_stream)
    except Exception:
        pass


def close_all_sessions() -> None:
    """Close every registered session. Called on server shutdown so long-lived
    SSE streams drain immediately — otherwise uvicorn's graceful shutdown blocks
    waiting for them (a --reload or a deploy hangs until the chat idle-timeout).
    Iterates a snapshot since close_session mutates the registry."""
    for session_id in list(_sessions.keys()):
        close_session(session_id)


async def bridge_user_input(
    session: BaseAgentSession,
    session_id: str,
    *,
    event: str,
    payload: dict,
    emit: EmitFn,
    timeout: float = ASK_USER_TIMEOUT,
    log_prefix: str = "agent",
) -> dict:
    """Park a run until a human responds, then resume it.

    The one suspension primitive. Emit ``event`` carrying ``payload``, await an
    ``asyncio.Future`` the messages route resolves, and return whatever the user
    sent back ({} on timeout, which every caller must treat as "carry on
    without it" rather than as an error).

    Three kinds ride this today — a clarifying question, a request to connect a
    data source, and an account choice — and they differ only in the event name
    and what the UI renders. Keeping one Future means the messages route, the
    reconnect grace and the stale pruner all stay unaware of how many kinds
    exist.

    This is the in-process implementation of ``PauseFn``. The checkpointed one
    is ``interrupt_pause`` in ``agents/core/lc.py``; the route and the frontend
    cannot tell them apart, which is the point (see ``agents/core/ports``).
    """
    async with session.pause_lock:
        fut: asyncio.Future = asyncio.get_running_loop().create_future()
        session.answer_future = fut
        session.parked_on = {"event": event, **payload}
        await emit({"event": event, "session_id": session_id, **payload})
        try:
            return await asyncio.wait_for(asyncio.shield(fut), timeout=timeout)
        except asyncio.TimeoutError:
            logger.warning("%s: %s timed out for session %s", log_prefix, event, session_id)
            return {}
        finally:
            session.answer_future = None
            session.parked_on = None


def make_future_pause(
    session: BaseAgentSession,
    session_id: str,
    emit: EmitFn,
    *,
    timeout: float = ASK_USER_TIMEOUT,
    log_prefix: str = "agent",
) -> PauseFn:
    """``bridge_user_input`` shaped as a ``PauseFn`` for the tool binders.

    A per-call ``timeout`` overrides the one bound here, so a binder can give a
    connector sign-in longer than a clarifying question.
    """

    async def pause(event: str, payload: dict, *, timeout: float | None = None) -> dict:
        return await bridge_user_input(
            session,
            session_id,
            event=event,
            payload=payload,
            emit=emit,
            timeout=timeout if timeout is not None else timeout_default,
            log_prefix=log_prefix,
        )

    timeout_default = timeout
    return pause


async def bridge_ask_user_question(
    session: BaseAgentSession,
    session_id: str,
    input_data: dict,
    emit: EmitFn,
    *,
    timeout: float = ASK_USER_TIMEOUT,
    log_prefix: str = "agent",
) -> dict:
    """AskUserQuestion over :func:`bridge_user_input`, in the SDK's tool-input
    shape: returns ``{"questions": [...], "answers": {...}}`` with empty answers
    on timeout, which is what the v3 ``can_use_tool`` hook expects back.
    """
    questions = input_data.get("questions", [])
    answers = await bridge_user_input(
        session,
        session_id,
        event=AgentEvent.QUESTIONS_REQUIRED,
        payload={"questions": questions},
        emit=emit,
        timeout=timeout,
        log_prefix=log_prefix,
    )
    return {"questions": questions, "answers": answers}


def stop_turn(session: Any) -> bool:
    """End the follow-up turn in flight and keep the chat. False when no
    turn is running (a Stop that arrives late ends nothing): the opening run
    is not a follow-up, and a Stop there still closes the session."""
    turn = getattr(session, "turn_task", None)
    if turn is None or turn.done():
        return False
    # Now, not when the turn has unwound: what was queued before the Stop is
    # back in the person's box, and a message sent after it must be the next
    # turn, not a steer into a turn that is ending.
    drop_waiting(session)
    session.turn_active = False
    turn.cancel()
    return True


def drop_waiting(session: Any) -> None:
    """Throw away messages queued behind a stopped turn. The sentinel that
    closes the chat is kept, so a close that raced the Stop still closes."""
    closing = False
    for queue in (getattr(session, "chat_queue", None), getattr(session, "steer_queue", None)):
        if queue is None:
            continue
        while True:
            try:
                item = queue.get_nowait()
            except (asyncio.QueueEmpty, AttributeError):
                break
            if item is None:
                closing = True
    if closing and getattr(session, "chat_queue", None) is not None:
        session.chat_queue.put_nowait(None)
