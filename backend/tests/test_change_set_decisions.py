"""The agent hears what the person did on its review cards.

A proposing agent is told to wait and not poll, so a click on the card lives
only in the activity log until something reads it: the next message, the next
model call of a running turn, or a turn of its own when the chat is idle.
"""

from __future__ import annotations

import asyncio
import uuid
from datetime import timedelta
from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from langchain_core.messages import AIMessage
from sqlmodel import Session, select

from agents.content.persistence import append_event, last_user_turn_at
from agents.core import decisions
from agents.core.events import AgentEvent
from agents.core.lc import build_ask_user_tool
from agents.core.session import close_session
from agents.insights.schema import create_insights_session
from agents.insights.v1.runner import AutonomousInsightsRunner
from models.activity import ActivityLog
from models.auth import User
from models.content.conversation import AgentConversation
from models.execution import ExecutionChangeSet
from models.project import Project
from routes import execution as execution_routes
from tests.conftest import make_sqlite_engine
from tests.fakes import ToolCallingFake


@pytest.fixture
def engine(monkeypatch):
    engine = make_sqlite_engine()

    def _fake_db():
        yield Session(engine)

    monkeypatch.setattr(decisions, "db_session", _fake_db)
    return engine


@pytest.fixture
def conversation(engine):
    with Session(engine) as db:
        user = User(email="decisions@example.com")
        db.add(user)
        db.commit()
        project = Project(user_id=user.id, name="Decisions")
        db.add(project)
        db.commit()
        conv = AgentConversation(agent_type="insights", project_id=project.id)
        db.add(conv)
        db.commit()
        return SimpleNamespace(id=conv.id)


def _log(db, conversation_id, action, summary, at, source="user"):
    db.add(ActivityLog(
        category="execution", action=action, source=source, conversation_id=conversation_id,
        target_type="change_set", target_id="cs-1", summary=summary, created_at=at,
    ))
    db.commit()


def test_only_the_persons_decisions_since_their_last_message(engine, conversation):
    with Session(engine) as db:
        append_event(db, conversation.id, "user", {"content": "pause display?"})
        said_at = last_user_turn_at(db, conversation.id)
        _log(db, conversation.id, "change_set.approved", "Approved “Old set”", said_at - timedelta(minutes=5))
        _log(db, conversation.id, "change_set.rejected", "Rejected “Pause Display”", said_at + timedelta(minutes=1))
        _log(db, conversation.id, "change_set.rolled_back", "Rolled back by the agent", said_at + timedelta(minutes=2), source="agent")
        _log(db, None, "change_set.rejected", "Another thread", said_at + timedelta(minutes=3))

    block = decisions.read_decisions(SimpleNamespace(conversation_id=conversation.id))
    assert block.startswith("<change_set_decisions>")
    assert "Rejected “Pause Display”" in block
    for absent in ("Old set", "by the agent", "Another thread"):
        assert absent not in block


def test_a_thread_with_no_decisions_adds_nothing(engine, conversation):
    assert decisions.read_decisions(SimpleNamespace(conversation_id=conversation.id)) == ""
    assert decisions.read_decisions(SimpleNamespace(conversation_id=None)) == ""


def test_a_plan_accepted_on_the_pane_reaches_the_next_message(engine, conversation):
    """Accept sends no message (it used to send "Carry on", and the agent went
    on to draft posts in the plan's pane), so the next turn is told instead."""
    from models.content.conversation import AgentEvent as AgentEventRow

    with Session(engine) as db:
        append_event(db, conversation.id, "user", {"content": "make it all slideshows"})
        said_at = last_user_turn_at(db, conversation.id)
        for seq, (decision, name, at) in enumerate([
            ("rejected", "October plan", said_at - timedelta(minutes=5)),
            ("accepted", "November plan", said_at + timedelta(minutes=1)),
        ], start=10):
            db.add(AgentEventRow(conversation_id=conversation.id, seq=seq, kind="plan_decision",
                                 data={"decision": decision, "name": name}, created_at=at))
        db.commit()

    block = decisions.read_decisions(SimpleNamespace(conversation_id=conversation.id))
    assert block.startswith("<plan_decisions>")
    assert 'accepted "November plan"' in block and "October plan" not in block


# --- the live session ---------------------------------------------------------

RUNNER = AutonomousInsightsRunner(api_key="unused-no-network")
APPLIED = "Applied “Add brand negatives”"


@pytest.fixture
def live(engine, conversation):
    """An open chat on the conversation, as the session route leaves it."""
    session = create_insights_session(str(uuid.uuid4()))
    session.conversation_id = conversation.id
    session.user_id = uuid.uuid4()
    with Session(engine) as db:
        append_event(db, conversation.id, "user", {"content": "add the brand negatives"})
        said_at = last_user_turn_at(db, conversation.id)

    async def click(action, summary, *, wake, user_id=None):
        with Session(engine) as db:
            click.minute += 1
            _log(db, conversation.id, action, summary, said_at + timedelta(minutes=click.minute))
        await decisions.signal_decision(conversation.id, user_id or session.user_id, wake=wake)

    click.minute = 0
    session.click = click
    yield session
    close_session(session.session_id)


class _Hears(ToolCallingFake):
    """Records what each model call was sent."""

    def _generate(self, messages, *args, **kwargs):
        _HEARD.append([str(m.content) for m in messages if m.type == "human"])
        return super()._generate(messages, *args, **kwargs)


_HEARD: list[list[str]] = []


@pytest.fixture(autouse=True)
def heard():
    _HEARD.clear()
    return _HEARD


async def _run(session, emitted, *replies):
    llm = _Hears(responses=[AIMessage(content=r) for r in replies])
    await RUNNER.run_session(
        session.session_id, emitted, llm=llm, session=session, prompt="add the brand negatives",
        conversation_id=session.conversation_id, chat_idle_timeout=2.0,
    )


async def _until(condition):
    async with asyncio.timeout(5):
        while not condition():
            await asyncio.sleep(0.01)


async def test_applying_a_card_in_an_idle_chat_gets_a_turn(live, emitted, heard):
    """The person clicks Approve and types nothing. The agent speaks next."""
    running = asyncio.create_task(_run(live, emitted, "Proposed.", "The negatives are live."))
    await _until(lambda: any(e["event"] == AgentEvent.PIPELINE_FINISHED for e in emitted.events))
    await live.click("change_set.applied", APPLIED, wake=True)
    await _until(lambda: len(heard) == 2 and not live.turn_active)
    await live.chat_queue.put(None)
    await running

    assert APPLIED in heard[1][-1]
    assert sum(e["event"] == AgentEvent.TURN_STARTED for e in emitted.events) == 1
    # Said once: the next message does not repeat it.
    assert decisions.read_decisions(live) == ""


async def test_two_quick_clicks_are_one_turn(live, emitted, heard):
    running = asyncio.create_task(_run(live, emitted, "Proposed.", "Both are live."))
    await _until(lambda: any(e["event"] == AgentEvent.PIPELINE_FINISHED for e in emitted.events))
    await live.click("change_set.applied", APPLIED, wake=True)
    await live.click("change_set.applied", "Applied “Pause Display”", wake=True)
    await live.chat_queue.put(None)
    await running

    assert len(heard) == 2
    assert APPLIED in heard[1][-1] and "Pause Display" in heard[1][-1]


async def test_a_rejection_waits_for_the_next_message(live):
    await live.click("change_set.rejected", "Rejected “Pause Display”", wake=False)
    assert live.chat_queue.empty()
    assert "Pause Display" in decisions.read_decisions(live)


async def test_a_click_mid_turn_reaches_the_next_model_call(live, emitted, heard):
    """A rollback while the agent works must not be answered with "it is live"."""
    live.turn_active = True
    await live.click("change_set.rolled_back", "Rolled back “Add brand negatives”", wake=False)
    live.turn_active = False
    await live.chat_queue.put(None)
    await _run(live, emitted, "Rolled back, then.")
    assert len(heard) == 1
    assert "Rolled back “Add brand negatives”" in heard[0][-1]


async def test_an_apply_after_the_last_model_call_still_gets_its_turn(live, emitted, heard):
    """People click while the agent is writing the sentence under the card."""
    async def click_while_writing(event):
        await emitted(event)
        if event["event"] == AgentEvent.MESSAGE_STOP and len(heard) == 1:
            assert live.turn_active
            await live.click("change_set.applied", APPLIED, wake=True)

    await live.chat_queue.put(None)
    await _run(live, click_while_writing, "Proposed.", "It is live.")
    assert len(heard) == 2 and APPLIED in heard[1][-1]


async def test_only_the_proposers_own_chat_is_told(live):
    await live.click("change_set.applied", APPLIED, wake=True, user_id=uuid.uuid4())
    assert live.chat_queue.empty() and live.decision_news == ""


@pytest.mark.parametrize("path, status, wake", [
    ("apply", "applied", True),
    ("reject", "rejected", False),
    ("rollback", "rolled_back", False),
    ("rollback", "applied", True),
])
def test_each_button_tells_the_chat(monkeypatch, path, status, wake):
    """Apply, and a rollback that left something live, are worth a reply."""
    user = SimpleNamespace(id=uuid.uuid4())
    row = SimpleNamespace(
        id=uuid.uuid4(), user_id=user.id, conversation_id=uuid.uuid4(),
        connector_type="google_ads", account_id="1", status=status, title="Pause Display",
    )
    told = []

    async def signal(conversation_id, user_id, *, wake):
        told.append((conversation_id, user_id, wake))

    monkeypatch.setattr(execution_routes, "signal_decision", signal)
    monkeypatch.setattr(execution_routes, "_get_owned", lambda *a: row)
    for done in ("apply_core", "rollback_core"):
        monkeypatch.setattr(execution_routes, done, lambda *a, **k: row)
    for skipped in ("_project_scope", "resolve_execution_creds", "claim_transition",
                    "log_change_set_transition", "capture_event"):
        monkeypatch.setattr(execution_routes, skipped, lambda *a, **k: True)
    monkeypatch.setattr(execution_routes, "_serialize", lambda *a, **k: {})
    app = FastAPI()
    app.include_router(execution_routes.router, prefix="/execute")
    app.dependency_overrides[execution_routes.get_current_user] = lambda: user
    app.dependency_overrides[execution_routes.get_session] = lambda: SimpleNamespace(
        commit=lambda: None, refresh=lambda _row: None, add=lambda _row: None,
    )
    assert TestClient(app).post(f"/execute/{row.id}/{path}").status_code == 200
    assert told == [(row.conversation_id, user.id, wake)]


# --- still waiting ------------------------------------------------------------

@pytest.fixture
def propose(engine, conversation):
    def add(title, status="proposed", conversation_id=conversation.id):
        with Session(engine) as db:
            user = db.exec(select(User)).first()
            db.add(ExecutionChangeSet(
                user_id=user.id, conversation_id=conversation_id, connector_type="google_ads",
                title=title, status=status, tool_call_id=title,
            ))
            db.commit()
    return add


async def test_a_message_arrives_with_what_is_still_waiting(conversation, propose):
    propose("Exclude brand terms")
    propose("Lower the budget", status="applied")
    propose("Somebody else's", conversation_id=uuid.uuid4())

    said = await decisions.take_decisions(SimpleNamespace(conversation_id=conversation.id))
    assert "Exclude brand terms" in said and "Nothing in these change sets has happened" in said
    assert "Lower the budget" not in said and "Somebody else's" not in said


async def test_it_is_said_for_as_long_as_it_is_true(conversation, propose):
    propose("Exclude brand terms")
    session = SimpleNamespace(conversation_id=conversation.id)
    assert await decisions.take_decisions(session) == await decisions.take_decisions(session) != ""


async def test_a_yes_to_a_question_comes_back_beside_what_it_did_not_do(conversation, propose, emitted):
    """Asked "shall I apply it?", the person said yes, and the agent told them
    it was live. The only thing that applies a set is the button on its card."""
    async def yes(_event, _payload, *, timeout=None):
        return {"Apply the exclusions?": "Yes, apply them"}

    tool = build_ask_user_tool(SimpleNamespace(conversation_id=conversation.id), "s", emitted, pause=yes)
    ask = {"questions": [{"question": "Apply the exclusions?", "header": "Apply"}]}
    assert await tool.ainvoke(ask) == "Apply the exclusions?: Yes, apply them"  # nothing is waiting

    propose("Exclude brand terms")
    answer = await tool.ainvoke(ask)
    assert answer.startswith("Apply the exclusions?: Yes, apply them\n\n<change_sets_waiting>")
    assert "Exclude brand terms" in answer
