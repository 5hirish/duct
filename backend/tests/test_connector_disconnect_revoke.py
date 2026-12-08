"""Disconnecting the last Google connector hands the grant back to Google.

Disconnect used to delete Duct's copy of the token and nothing else, so the
person's Google Account still listed Duct with every permission. Google
revokes a grant whole, across all four connectors, so Duct revokes only when
no other Google connector still holds a token.
"""

from __future__ import annotations

import httpx
import pytest
from cryptography.fernet import Fernet
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlmodel import Session

import routes.user_connectors as uc_routes
import service.auth as auth_service
import service.credentials as credentials_service
import service.google.revoke as revoke_service
from db.session import get_session as get_session_dep
from models.auth import User
from models.connector import ConnectorCredential
from service.credentials import encrypt_credentials
from tests.conftest import make_sqlite_engine

_KEY = Fernet.generate_key().decode()


class _Cfg:
    credentials_encryption_key = _KEY


@pytest.fixture
def db(monkeypatch):
    monkeypatch.setattr(credentials_service, "get_configs", lambda: _Cfg())
    with Session(make_sqlite_engine(drop_partial_indexes=True)) as session:
        yield session


@pytest.fixture
def alice(db):
    user = User(email="alice@example.com")
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


@pytest.fixture
def revoked(monkeypatch):
    calls: list[str] = []
    monkeypatch.setattr(uc_routes, "revoke_grant", lambda token: calls.append(token) or True)
    return calls


@pytest.fixture
def http(db, alice):
    app = FastAPI()
    app.include_router(uc_routes.router, prefix="/api/user/connectors")
    app.dependency_overrides[get_session_dep] = lambda: db
    app.dependency_overrides[auth_service.get_current_user] = lambda: alice
    return TestClient(app)


def _row(db, user, connector_type, blob, account_id=""):
    row = ConnectorCredential(
        user_id=user.id, connector_type=connector_type, account_id=account_id,
        account_name="", credentials_enc=encrypt_credentials(blob),
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


def _disconnect(http, row):
    assert http.delete(f"/api/user/connectors/{row.id}").status_code == 204


def test_last_google_connector_revokes_its_token(http, db, alice, revoked):
    gsc = _row(db, alice, "gsc", {"refresh_token": "gsc-token"})
    _disconnect(http, gsc)
    assert revoked == ["gsc-token"]


def test_another_google_connector_keeps_the_grant(http, db, alice, revoked):
    gsc = _row(db, alice, "gsc", {"refresh_token": "gsc-token"})
    _row(db, alice, "ga4", {"refresh_token": "ga4-token"})
    _disconnect(http, gsc)
    assert revoked == []


def test_the_same_connectors_other_rows_do_not_keep_the_grant(http, db, alice, revoked):
    # A picked property's row carries a copy of the token, and the Toolbox
    # deletes every row of a connector at once: each delete revokes.
    _row(db, alice, "ga4", {"refresh_token": "ga4-token"}, account_id="properties/1")
    base = _row(db, alice, "ga4", {"refresh_token": "ga4-token"})
    _disconnect(http, base)
    assert revoked == ["ga4-token"]


def test_another_users_google_row_does_not_count(http, db, alice, revoked):
    bob = User(email="bob@example.com")
    db.add(bob)
    db.commit()
    db.refresh(bob)
    _row(db, bob, "ga4", {"refresh_token": "bob-token"})
    gsc = _row(db, alice, "gsc", {"refresh_token": "gsc-token"})
    _disconnect(http, gsc)
    assert revoked == ["gsc-token"]


def test_a_non_google_connector_never_revokes(http, db, alice, revoked):
    stripe = _row(db, alice, "stripe", {"refresh_token": "not-google", "api_key": "rk_test"})
    _disconnect(http, stripe)
    assert revoked == []


def _google_answers(monkeypatch, response=None, error=None):
    sent: dict = {}

    def post(url, data=None, timeout=None):
        sent.update(url=url, data=data)
        if error:
            raise error
        return response

    monkeypatch.setattr(revoke_service.httpx, "post", post)
    return sent


def test_revoke_posts_the_token_to_google(monkeypatch):
    sent = _google_answers(monkeypatch, httpx.Response(200))
    assert revoke_service.revoke_grant("tok") is True
    assert sent == {"url": revoke_service.REVOKE_URL, "data": {"token": "tok"}}


def test_a_token_google_already_dropped_counts_as_revoked(monkeypatch):
    _google_answers(monkeypatch, httpx.Response(400, text='{"error": "invalid_token"}'))
    assert revoke_service.revoke_grant("tok") is True


def test_a_failed_revoke_never_raises(monkeypatch):
    _google_answers(monkeypatch, error=httpx.ConnectTimeout("slow"))
    assert revoke_service.revoke_grant("tok") is False
    _google_answers(monkeypatch, httpx.Response(503))
    assert revoke_service.revoke_grant("tok") is False
