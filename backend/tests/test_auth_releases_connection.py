"""A signed-in request holds one database connection at a time.

On 2026-12-08 the hosted API froze for 30 seconds at a time and the app said
"Can't reach Duct". The sign-in check read the user on a session of its own
and kept that connection until the response was sent, so every route needed a
second one. Home fires about seventeen requests at once against a pool of
fifteen: each took its first connection, all of them waited for a second, and
nothing moved until the pool's checkout timeout.

The pool here holds exactly one connection, so a request that needs two can
never finish. That is the whole rule, in a form that fails within a second.
"""

from __future__ import annotations

import jwt
import pytest
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.pool import QueuePool
from sqlmodel import Session, SQLModel, create_engine

import db.session as db_session
import models  # noqa: F401  (registers every table on the metadata)
from config import Configs, get_configs
from db.session import get_session
from models.auth import User
from service.auth import get_current_user, get_current_user_optional

SECRET = "a-signing-key-long-enough-for-hs256-in-tests"
EMAIL = "priya@example.com"

# How long a checkout waits before giving up. Only a broken build waits at all.
_GIVE_UP_SECONDS = 1


@pytest.fixture
def one_connection(tmp_path, monkeypatch):
    """An engine whose pool has one connection, and the app's dependencies on it."""
    engine = create_engine(
        f"sqlite:///{tmp_path / 'duct.db'}",
        connect_args={"check_same_thread": False},
        poolclass=QueuePool,
        pool_size=1,
        max_overflow=0,
        pool_timeout=_GIVE_UP_SECONDS,
    )
    SQLModel.metadata.create_all(engine)
    with Session(engine) as session:
        session.add(User(email=EMAIL))
        session.commit()
    monkeypatch.setattr(db_session, "get_engine", lambda: engine)
    yield engine
    engine.dispose()


def _client(engine) -> TestClient:
    app = FastAPI()
    app.dependency_overrides[get_configs] = lambda: Configs(jwt_secret=SECRET)

    @app.get("/reads")
    def reads(
        user: User = Depends(get_current_user),
        session: Session = Depends(get_session),
    ) -> dict:
        found = session.execute(select(User).where(User.id == user.id)).scalars().one()
        return {"email": found.email}

    @app.post("/saves")
    def saves(
        user: User = Depends(get_current_user),
        session: Session = Depends(get_session),
    ) -> dict:
        user.memory_paused = True
        session.add(user)
        session.commit()
        return {"memory_paused": user.memory_paused}

    @app.get("/held")
    def held(user: User = Depends(get_current_user)) -> dict:
        return {"email": user.email, "held": engine.pool.checkedout()}

    @app.get("/held-optional")
    def held_optional(user: User | None = Depends(get_current_user_optional)) -> dict:
        return {"email": user.email if user else "", "held": engine.pool.checkedout()}

    client = TestClient(app)
    token = jwt.encode({"sub": EMAIL}, SECRET, algorithm="HS256")
    client.headers["Authorization"] = f"Bearer {token}"
    return client


def test_a_route_reads_on_the_only_connection(one_connection):
    response = _client(one_connection).get("/reads")

    assert response.status_code == 200
    assert response.json() == {"email": EMAIL}


@pytest.mark.parametrize("path", ["/held", "/held-optional"])
def test_the_sign_in_check_keeps_no_connection(one_connection, path):
    """A chat's event stream stays open for minutes on this check alone."""
    response = _client(one_connection).get(path)

    assert response.json() == {"email": EMAIL, "held": 0}


def test_a_route_can_save_the_signed_in_user(one_connection):
    """The user row belongs to no session, so the route's own may take it."""
    response = _client(one_connection).post("/saves")

    assert response.status_code == 200
    assert response.json() == {"memory_paused": True}
    with Session(one_connection) as session:
        assert session.execute(select(User.memory_paused)).scalar_one() is True
