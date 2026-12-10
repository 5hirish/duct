"""A proposal with nothing a person could approve goes back to the agent.

The insights agent once proposed a GA4 key event without its property. Every
preview failed, and Duct still stored the set and drew a card that said
"Waiting for you" beside an Approve button that could apply nothing. The agent
then proposed again, correctly, so one request left two cards in the chat.

A set like that is the agent's mistake to fix, not the person's decision to
make: nothing is stored, no card is drawn, and the tool result names each
change, what stopped it and what to do about it. One approvable change is
enough for the set to reach the person as before.
"""

from __future__ import annotations

import uuid

import pytest
from fastapi import HTTPException
from sqlmodel import Session, select

import routes.execution as execution_routes
from agents.tools import execution_tools
from models.activity import ActivityLog
from models.auth import User
from models.execution import AUTONOMY_MANUAL, ExecutionChangeSet, ExecutionGuardrail
from models.membership import ProjectMember
from models.project import Project
from service.execution.registry import EXECUTOR_REGISTRY, ExecutorSpec, register_executor
from service.execution.service import NothingApprovable, is_approvable, propose_change_set
from service.membership import ROLE_OWNER
from tests.conftest import make_sqlite_engine

CONNECTOR = "ga4"
OP = "ga4.test_mark_key_event"


@pytest.fixture
def engine():
    return make_sqlite_engine()


@pytest.fixture
def db(engine):
    with Session(engine) as session:
        yield session


@pytest.fixture
def project(db):
    user = User(email="nothing-approvable@example.com")
    db.add(user)
    db.commit()
    db.refresh(user)
    row = Project(user_id=user.id, name="Nothing approvable", autonomy_level=AUTONOMY_MANUAL)
    db.add(row)
    db.commit()
    db.refresh(row)
    db.add(ProjectMember(project_id=row.id, user_id=user.id, role=ROLE_OWNER))
    db.commit()
    return row


@pytest.fixture(autouse=True)
def executor():
    """Previews a change only when it names its property, as GA4's do."""

    def _preview(change, creds):
        if not change["target"].get("property_id"):
            raise ValueError(f"change.target.property_id is required for {OP}")
        return {"current": {}, "diff": f"Mark {change['target']['event_name']} as a key event"}

    register_executor(ExecutorSpec(
        op_type=OP, connector_type=CONNECTOR, label=OP,
        preview=_preview, apply=lambda c, k: {}, rollback=lambda c, k: {},
    ))
    yield
    EXECUTOR_REGISTRY.pop(OP, None)


def _change(event: str, *, property_id: str = "") -> dict:
    target = {"event_name": event, **({"property_id": property_id} if property_id else {})}
    return {"op_type": OP, "summary": f"Mark {event} as a key event", "target": target}


def _propose(db, project, changes):
    return propose_change_set(
        db, user_id=project.user_id, connector_type=CONNECTOR, account_id="", account_name="",
        title="Mark key events", context="", changes=changes, creds={},
        project_id=project.id, source="agent",
    )


def _stored(db) -> list[ExecutionChangeSet]:
    return list(db.exec(select(ExecutionChangeSet)))


# --- the service -------------------------------------------------------------

def test_a_set_whose_every_preview_fails_is_not_stored(db, project):
    with pytest.raises(NothingApprovable) as raised:
        _propose(db, project, [_change("signup"), _change("purchase")])

    assert _stored(db) == []
    assert list(db.exec(select(ActivityLog))) == [], "nothing was proposed, so nothing is logged as proposed"
    problems = raised.value.problems
    assert [p["summary"] for p in problems] == ["Mark signup as a key event", "Mark purchase as a key event"]
    for problem in problems:
        assert problem["op_type"] == OP
        assert "property_id is required" in problem["problem"]
        assert problem["fix"]
    # The sentence a route or an outside agent gets names every change too.
    assert "Mark signup as a key event" in str(raised.value)
    assert "property_id is required" in str(raised.value)


def test_a_set_wholly_blocked_by_a_rule_is_not_stored_either(db, project):
    db.add(ExecutionGuardrail(
        user_id=project.user_id, connector_type=CONNECTOR, rule="Never touch key events", match={"op_types": [OP]},
    ))
    db.commit()

    with pytest.raises(NothingApprovable) as raised:
        _propose(db, project, [_change("signup", property_id="1")])

    assert _stored(db) == []
    assert "Never touch key events" in raised.value.problems[0]["problem"]


def test_one_approvable_change_is_enough_to_reach_the_person(db, project):
    row = _propose(db, project, [_change("signup", property_id="1"), _change("purchase")])

    assert row.status == "proposed"
    assert [is_approvable(c) for c in row.changes] == [True, False]
    assert "property_id is required" in row.changes[1]["preview"]["error"]
    assert [r.id for r in _stored(db)] == [row.id]


# --- the route ---------------------------------------------------------------

def test_the_route_refuses_it_with_the_reasons_and_stores_nothing(db, project, monkeypatch):
    monkeypatch.setattr(execution_routes, "resolve_execution_creds", lambda *a, **k: {})
    body = execution_routes.ChangeSetIn(
        connector_type=CONNECTOR, title="Mark key events", project_id=project.id,
        changes=[execution_routes.ChangeIn(**_change("signup"))],
    )

    with pytest.raises(HTTPException) as raised:
        execution_routes.propose_change_set(body, user=db.get(User, project.user_id), session=db)

    assert raised.value.status_code == 422
    assert "property_id is required" in raised.value.detail
    assert _stored(db) == []


# --- the agent's tool --------------------------------------------------------

@pytest.fixture
def tool(engine, project, monkeypatch):
    """ProposeChanges over the test database, with the cards it drew."""
    import db.session as db_session_module
    import service.execution.creds as creds_module

    def _sessions():
        yield Session(engine)

    monkeypatch.setattr(db_session_module, "get_session", _sessions)
    monkeypatch.setattr(creds_module, "resolve_execution_creds", lambda *a, **k: {"refresh_token": "t"})
    cards: list[dict] = []

    async def on_change_set(card: dict) -> None:
        cards.append(card)

    async def propose(changes: list[dict]) -> dict:
        return await execution_tools._propose(
            {"connector_type": CONNECTOR, "title": "Mark key events", "changes": changes},
            user_id=project.user_id, project_id=project.id, conversation_id=uuid.uuid4(),
            agent_type="insights", connector_types=(CONNECTOR,), on_change_set=on_change_set,
        )

    propose.cards = cards  # type: ignore[attr-defined]
    return propose


async def test_the_agent_gets_the_errors_back_and_no_card_is_drawn(tool, db):
    result = await tool([_change("signup"), _change("purchase")])

    assert tool.cards == [], "no review card for a set nobody could approve"
    assert _stored(db) == []
    assert (result["status"], result["code"]) == ("error", "nothing_approvable")
    assert "change_set_id" not in result, "a reopened thread must not rebuild a card from this result"
    assert [c["summary"] for c in result["changes"]] == ["Mark signup as a key event", "Mark purchase as a key event"]
    assert all("property_id is required" in c["problem"] and c["fix"] for c in result["changes"])
    assert "next_step" in result


async def test_a_mixed_set_still_draws_its_card_and_waits(tool, db):
    result = await tool([_change("signup", property_id="1"), _change("purchase")])

    assert result["status"] == "proposed"
    assert [card["change_set_id"] for card in tool.cards] == [result["change_set_id"]]
    assert len(_stored(db)) == 1
    assert result["changes"][1]["preview_error"]
