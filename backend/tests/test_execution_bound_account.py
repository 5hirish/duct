"""A proposal that names no account means the one the project chose.

The person picks a project's account once (SelectAccount). A proposal that
leaves the account out reached them as "Preview failed: change.target.
property_id is required", beside an Approve button that could apply nothing.
"""

from __future__ import annotations

import pytest
from sqlmodel import Session

from models.auth import User
from models.connector import ConnectorCredential, ProjectConnector
from models.execution import AUTONOMY_MANUAL
from models.membership import ProjectMember
from models.project import Project
from service.execution.registry import EXECUTOR_REGISTRY, ExecutorSpec, register_executor
from service.execution.service import NothingApprovable, propose_change_set
from service.membership import ROLE_OWNER
from tests.conftest import make_sqlite_engine

OP = "ga4.test_key_event"


@pytest.fixture
def db():
    with Session(make_sqlite_engine()) as session:
        yield session


@pytest.fixture
def project(db):
    user = User(email="bound-account@example.com")
    db.add(user)
    db.commit()
    db.refresh(user)
    row = Project(user_id=user.id, name="Bound account", autonomy_level=AUTONOMY_MANUAL)
    db.add(row)
    db.commit()
    db.refresh(row)
    db.add(ProjectMember(project_id=row.id, user_id=user.id, role=ROLE_OWNER))
    db.commit()
    return row


@pytest.fixture
def previews():
    seen: list[dict] = []

    def _preview(change, creds):
        seen.append(dict(change["target"]))
        if not change["target"].get("property_id"):
            raise ValueError(f"change.target.property_id is required for {OP}")
        return {"current": {}, "diff": "d"}

    register_executor(ExecutorSpec(
        op_type=OP, connector_type="ga4", label=OP,
        preview=_preview, apply=lambda c, k: {}, rollback=lambda c, k: {},
    ))
    yield seen
    EXECUTOR_REGISTRY.pop(OP, None)


def _bind(db, project, account_id="528408137", name="getduct.ai"):
    row = ConnectorCredential(
        user_id=project.user_id, connector_type="ga4", account_id=account_id, account_name=name,
        # Opaque on purpose: a proposal reads which account the project chose,
        # never the token. Encrypting here needed CREDENTIALS_ENCRYPTION_KEY,
        # which a developer's .env.local has and CI does not.
        credentials_enc="not-read-by-a-proposal",
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    db.add(ProjectConnector(project_id=project.id, connector_type="ga4", connector_credential_id=row.id))
    db.commit()


def _propose(db, project, *, account_id="", target=None):
    return propose_change_set(
        db, user_id=project.user_id, connector_type="ga4", account_id=account_id,
        account_name="", title="t", context="",
        changes=[{"op_type": OP, "summary": "mark", "target": target or {"event_name": "signup"}}],
        creds={}, project_id=project.id, source="agent",
    )


def test_a_proposal_without_an_account_uses_the_projects(db, project, previews):
    _bind(db, project)

    row = _propose(db, project)

    assert (row.account_id, row.account_name) == ("528408137", "getduct.ai")
    assert previews == [{"event_name": "signup", "property_id": "528408137"}]
    assert "error" not in row.changes[0]["preview"]


def test_a_change_that_names_its_property_keeps_it(db, project, previews):
    _bind(db, project)

    _propose(db, project, target={"event_name": "signup", "property_id": "999"})

    assert previews[0]["property_id"] == "999"


def test_the_set_account_fills_a_target_that_leaves_it_out(db, project, previews):
    _propose(db, project, account_id="properties/777")

    assert previews[0]["property_id"] == "777"


def test_with_nothing_chosen_the_proposer_is_told_what_is_missing(db, project, previews):
    # Nothing to fill it from and nothing a person could approve, so the set
    # goes back to whoever proposed it (tests/test_execution_nothing_approvable.py).
    with pytest.raises(NothingApprovable) as raised:
        _propose(db, project)

    problem = raised.value.problems[0]
    assert "property_id is required" in problem["problem"]
    assert "account_id" in problem["fix"]
