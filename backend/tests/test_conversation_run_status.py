"""Run status is derived from the event stream, once, in the recorder.

A failure used to exist only as an SSE frame: reload the tab and the transcript
ended on the user's message with no reply and no reason, while the desk called
the thread "Open". These pin what the recorder writes for each turn of the
lifecycle, and that a session closed mid-turn is recorded as cancelled.
"""

from __future__ import annotations

import uuid

import pytest
from sqlmodel import Session, select

import agents.core.persistence as persistence
from agents.core.persistence import ConversationRecorder
from agents.core.events import AgentEvent, EventKind, RunStatus
from models.content import AgentConversation, AgentEvent as AgentEventRow
from tests.conftest import make_sqlite_engine


@pytest.fixture
def engine(monkeypatch):
    engine = make_sqlite_engine()

    def _fake_db():
        yield Session(engine)

    monkeypatch.setattr(persistence, "db_session", _fake_db)
    return engine


@pytest.fixture
def conversation(engine):
    from models.auth import User
    from models.project import Project

    with Session(engine) as db:
        user = User(id=uuid.uuid4(), email="o@example.com")
        project = Project(id=uuid.uuid4(), name="P", user_id=user.id)
        db.add(user)
        db.add(project)
        db.commit()
        conv = AgentConversation(agent_type="insights", project_id=project.id)
        db.add(conv)
        db.commit()
        return conv.id


def _row(engine, conversation_id) -> AgentConversation:
    with Session(engine) as db:
        return db.get(AgentConversation, conversation_id)


def _kinds(engine, conversation_id) -> list[str]:
    with Session(engine) as db:
        rows = db.exec(select(AgentEventRow).where(AgentEventRow.conversation_id == conversation_id).order_by(AgentEventRow.seq))
        return [r.kind for r in rows]


async def _drive(recorder: ConversationRecorder, *events: dict) -> None:
    async def emit(_body):  # the SSE side; not under test
        return None

    wrapped = recorder.wrap_emit(emit)
    for event in events:
        await wrapped(event)


async def test_a_run_is_running_then_idle(engine, conversation):
    recorder = ConversationRecorder(conversation)
    await _drive(recorder, {"event": AgentEvent.PIPELINE_STARTED})
    assert _row(engine, conversation).run_status == RunStatus.RUNNING
    await _drive(recorder, {"event": AgentEvent.MESSAGE_STOP}, {"event": AgentEvent.PIPELINE_FINISHED})
    assert _row(engine, conversation).run_status == RunStatus.IDLE


async def test_a_card_parks_the_run_and_the_stop_marker_after_it_does_not_unpark(engine, conversation):
    recorder = ConversationRecorder(conversation)
    await _drive(
        recorder,
        {"event": AgentEvent.PIPELINE_STARTED},
        {"event": AgentEvent.QUESTIONS_REQUIRED, "questions": [{"question": "Which market?"}]},
        {"event": AgentEvent.MESSAGE_STOP},
    )
    assert _row(engine, conversation).run_status == RunStatus.PAUSED
    # The answer arrives through the route, which records it: running again.
    await recorder.record_answer({"q": "Spain"})
    assert _row(engine, conversation).run_status == RunStatus.RUNNING


async def test_a_failed_turn_is_recorded_where_it_failed_with_its_code(engine, conversation):
    recorder = ConversationRecorder(conversation)
    await recorder.record_user("again")
    await _drive(
        recorder,
        {"event": AgentEvent.STEP_FAILED, "status": "error", "code": "auth", "retryable": False, "error": "The model provider rejected the API key."},
    )
    row = _row(engine, conversation)
    assert row.run_status == RunStatus.FAILED
    assert row.run_error == {"code": "auth", "retryable": False, "error": "The model provider rejected the API key."}
    assert _kinds(engine, conversation) == [EventKind.USER, EventKind.FAILURE]


async def test_a_step_that_fails_inside_a_running_pipeline_is_not_the_run_failing(engine, conversation):
    recorder = ConversationRecorder(conversation)
    await _drive(
        recorder,
        {"event": AgentEvent.PIPELINE_STARTED},
        {"event": AgentEvent.STEP_FAILED, "step_id": "crawl", "status": "error", "code": "network"},
    )
    assert _row(engine, conversation).run_status == RunStatus.RUNNING
    assert EventKind.FAILURE not in _kinds(engine, conversation)


async def test_a_run_failure_clears_on_the_next_successful_turn(engine, conversation):
    recorder = ConversationRecorder(conversation)
    await _drive(recorder, {"event": AgentEvent.PIPELINE_FAILED, "status": "error", "code": "rate_limited", "retryable": True, "error": "x"})
    assert _row(engine, conversation).run_error["code"] == "rate_limited"
    await recorder.record_user("try again")
    await _drive(recorder, {"event": AgentEvent.AGENT_MESSAGE_CHUNK, "text": "Sure"}, {"event": AgentEvent.MESSAGE_STOP})
    row = _row(engine, conversation)
    assert row.run_status == RunStatus.IDLE
    assert row.run_error is None


async def test_closing_mid_turn_is_a_cancellation_and_closing_idle_is_nothing(engine, conversation):
    recorder = ConversationRecorder(conversation)
    await _drive(recorder, {"event": AgentEvent.PIPELINE_STARTED})
    recorder.close()
    row = _row(engine, conversation)
    assert row.run_status == RunStatus.CANCELLED
    assert row.run_error["code"] == "cancelled"
    assert _kinds(engine, conversation) == [EventKind.FAILURE]

    idle = ConversationRecorder(conversation)
    await _drive(idle, {"event": AgentEvent.PIPELINE_STARTED}, {"event": AgentEvent.PIPELINE_FINISHED})
    idle.close()
    assert _row(engine, conversation).run_status == RunStatus.IDLE
    assert _kinds(engine, conversation) == [EventKind.FAILURE]  # no second one


async def test_a_run_the_last_process_left_running_is_cancelled_at_startup(engine, conversation):
    """A deploy closes sessions without their recorders, and a killed process
    closes nothing, so a turn in flight stayed "Working…" forever. Startup is
    the one moment every `running` row is known to be dead."""
    recorder = ConversationRecorder(conversation)
    await _drive(recorder, {"event": AgentEvent.PIPELINE_STARTED})  # ...and the process dies
    with Session(engine) as db:
        parked = AgentConversation(agent_type="insights", project_id=_row(engine, conversation).project_id)
        db.add(parked)
        db.commit()
        persistence.set_run_status(db, parked.id, RunStatus.PAUSED)
        parked_id = parked.id
    active_before = _row(engine, conversation).last_active_at

    with Session(engine) as db:
        assert persistence.cancel_orphaned_runs(db) == 1

    row = _row(engine, conversation)
    assert row.run_status == RunStatus.CANCELLED
    assert row.run_error["code"] == "cancelled"
    assert _kinds(engine, conversation) == [EventKind.FAILURE]  # the transcript ends where it stopped
    assert row.last_active_at == active_before  # not bumped to the top of every list
    # A pause is checkpointed and survives a restart; it is not an orphan.
    assert _row(engine, parked_id).run_status == RunStatus.PAUSED
    with Session(engine) as db:
        assert persistence.cancel_orphaned_runs(db) == 0  # idempotent


async def test_a_replayed_pause_writes_no_row_but_leaves_the_thread_waiting(engine, conversation):
    """A resumed session re-emits the card it is parked on: the same question,
    so no second row. But a resume writes its context row first, which says
    running, and a thread that read running under a card was not in Home's
    "Needs you", and a restart then filed it as cancelled (2026-12-14)."""
    recorder = ConversationRecorder(conversation)
    await recorder.record_context({"model": "m"})
    await _drive(recorder, {"event": AgentEvent.CONNECTION_REQUIRED, "connector_id": "ga4", "replay": True})
    assert _row(engine, conversation).run_status == RunStatus.PAUSED
    assert _kinds(engine, conversation) == [EventKind.CONTEXT]


async def test_reopening_a_parked_thread_is_not_a_run_a_closed_tab_can_cancel(engine, conversation):
    """A reopen wrote its context row and said running until the replayed card
    landed; a tab closed in that window filed the waiting thread as cancelled,
    and the next open drew "Stopped here" over the same card (2026-12-14)."""
    recorder = ConversationRecorder(conversation)
    await _drive(recorder, {"event": AgentEvent.CONNECTION_REQUIRED, "connector_id": "ga4"})
    reopened = ConversationRecorder(conversation)
    await reopened.record_context({"model": "m", "resume": True})
    reopened.close()
    assert _row(engine, conversation).run_status == RunStatus.PAUSED
    assert EventKind.FAILURE not in _kinds(engine, conversation)


async def test_a_restart_while_an_idle_thread_is_opening_interrupts_nothing(engine, conversation):
    """The session's own start event was the second way a reopen said running:
    a dev server restarted seconds after the page loaded, and a finished
    answer read "Interrupted before it finished" (2026-12-15)."""
    recorder = ConversationRecorder(conversation)
    await _drive(recorder, {"event": AgentEvent.PIPELINE_STARTED}, {"event": AgentEvent.MESSAGE_STOP})
    reopened = ConversationRecorder(conversation)
    await _drive(reopened, {"event": AgentEvent.PIPELINE_STARTED, "resume": True})
    with Session(engine) as db:
        assert persistence.cancel_orphaned_runs(db) == 0
    reopened.close()
    assert _row(engine, conversation).run_status == RunStatus.IDLE
    assert EventKind.FAILURE not in _kinds(engine, conversation)


async def test_a_resumed_run_that_works_is_running_again(engine, conversation):
    recorder = ConversationRecorder(conversation)
    await recorder.record_context({"model": "m", "resume": True})
    await _drive(recorder, {"event": AgentEvent.TOOL_ACTIVITY, "id": "x"})
    assert _row(engine, conversation).run_status == RunStatus.RUNNING


def test_the_list_summary_carries_the_run_fields():
    from types import SimpleNamespace

    from routes.agents import _conversation_summary

    conv = SimpleNamespace(
        id=uuid.uuid4(), agent_type="insights", project_id=uuid.uuid4(), mode="insights",
        artifact_type=None, artifact_id=None, title="t", status="active",
        run_status="failed", run_error={"code": "auth", "retryable": False, "error": "x"},
        pinned=False, last_seq=3, meta={}, created_at=None, last_active_at=None,
    )
    summary = _conversation_summary(conv)
    assert summary["run_status"] == "failed"
    assert summary["run_error"]["code"] == "auth"


async def test_what_memory_gave_and_got_is_stored_where_it_happened(engine, conversation):
    """The "Recalled" and "Remembered" rows used to exist only while the
    stream was open; a reload lost them for every agent."""
    recorder = ConversationRecorder(conversation)
    await _drive(
        recorder,
        {"event": AgentEvent.MEMORY_RECALLED, "memories": [{"id": "m1", "title": "Pricing changed"}]},
        {"event": AgentEvent.MEMORY_WRITTEN, "memory": {"id": "m2", "title": "Mobile is the channel"}},
        # An empty recall is not a row: nothing was recalled.
        {"event": AgentEvent.MEMORY_RECALLED, "memories": []},
    )
    assert _kinds(engine, conversation) == [EventKind.MEMORY_RECALLED, EventKind.MEMORY_WRITTEN]


async def test_an_answer_keeps_what_only_its_card_knew(engine, conversation):
    """The stored call says which connector; only the card knew it asked to
    sign in again. Kept beside the answer, so a reopened thread draws that
    card and not "Connect Search Console?" (2026-12-14)."""
    recorder = ConversationRecorder(conversation)
    card = {"event": "connection_required", "connector_id": "gsc", "label": "Search Console", "reconnect": True}
    await recorder.record_answer({"connected": True}, pause=card)
    await recorder.record_answer({"connected": True}, pause={"event": "connection_required", "connector_id": "gsc"})

    with Session(engine) as db:
        rows = db.exec(
            select(AgentEventRow).where(AgentEventRow.conversation_id == conversation, AgentEventRow.kind == EventKind.ANSWER)
            .order_by(AgentEventRow.seq)
        ).all()
    assert [r.data for r in rows] == [
        {"answers": {"connected": True}, "card": {"reconnect": True}},
        {"answers": {"connected": True}},
    ]


def test_closing_a_session_whose_thread_lives_on_elsewhere_records_no_stop(monkeypatch):
    """A reload that opened a second session on the thread let the first one's
    grace run out and write "the turn was interrupted" under a run that went
    on in the new one (2026-12-14). Only the last holder may say it stopped."""
    import asyncio as _asyncio

    from agents.core import session as core
    from routes import agents as routes

    monkeypatch.setattr(routes, "schedule_consolidation", lambda *a, **k: None)
    thread = uuid.uuid4()
    closed: list[str] = []

    class Recorder:
        def __init__(self, name):
            self.name = name

        def close(self):
            closed.append(self.name)

    def session(name):
        s = core.BaseAgentSession(
            session_id=f"{name}-{uuid.uuid4()}", event_queue=_asyncio.Queue(), chat_queue=_asyncio.Queue(),
        )
        s.conversation_id = thread
        s.recorder = Recorder(name)
        return core.register_session(s)

    old, new = session("old"), session("new")
    assert core.thread_held_elsewhere(old)
    routes._close_and_consolidate(old.session_id)
    assert closed == []
    routes._close_and_consolidate(new.session_id)
    assert closed == ["new"]


async def test_a_reopen_inside_the_grace_joins_the_session_already_on_the_thread():
    """One thread, one runner: a reload that lost its session handle used to
    start a second runner on the same thread; now it is handed the one whose
    tab just left. A session with a reader still attached is not handed over,
    nor one built for another screen or person (2026-12-14)."""
    import asyncio as _asyncio

    from agents.core import session as core

    thread, owner = uuid.uuid4(), uuid.uuid4()
    s = core.BaseAgentSession(session_id=f"held-{uuid.uuid4()}", event_queue=_asyncio.Queue(), chat_queue=_asyncio.Queue())
    s.conversation_id, s.user_id, s.agent_type, s.screen = thread, owner, "insights", "canvas"
    core.register_session(s)
    try:
        find = lambda **k: core.detached_session_for(thread, **{"user_id": owner, "agent_type": "insights", "screen": "canvas", **k})  # noqa: E731
        assert find() is None  # its tab is still reading it
        s.grace_task = _asyncio.create_task(_asyncio.sleep(60))
        assert find() is s
        assert find(screen="") is None
        assert find(user_id=uuid.uuid4()) is None
    finally:
        if s.grace_task:
            s.grace_task.cancel()
        core.close_session(s.session_id)
