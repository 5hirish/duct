"""Connector access + discovery — the layer that replaces the insights wizard.

The wizard's first four steps existed because the backend could not answer
"what is this project connected to?" or ask for what was missing. These pin the
answers:

  * an inventory that reports the full registry, including what is NOT connected
    — that absence is what becomes an offer to connect;
  * credentials that resolve server-side by the SAME ladder as writes, so an
    agent with no browser (a scheduled brief, a mid-run discovery) can read;
  * a choice, once made, that persists as a project binding so no later session
    asks again.

No network: the adapters are never reached, and the one test that would need a
provider asserts the failure path instead.
"""

from __future__ import annotations

import pytest
from cryptography.fernet import Fernet
from sqlmodel import Session

import service.credentials as credentials_service
from config import Configs
from models.auth import User
from models.connector import ConnectorCredential, ProjectConnector
from models.project import Project
from service import connector_access
from service.connector_access import (
    STATUS_AVAILABLE,
    STATUS_BOUND,
    STATUS_NOT_CONNECTED,
    attach_account,
    bind_project_account,
    get_data_source,
    list_data_sources,
    resolve_read_credentials,
)
from tests.conftest import make_sqlite_engine

FERNET_KEY = Fernet.generate_key().decode()


@pytest.fixture
def db():
    engine = make_sqlite_engine(drop_partial_indexes=True)
    with Session(engine) as session:
        yield session


@pytest.fixture
def cfg(monkeypatch):
    config = Configs(
        credentials_encryption_key=FERNET_KEY,
        google_oauth_client_id="env-client-id",
        google_oauth_client_secret="env-client-secret",
    )
    monkeypatch.setattr(credentials_service, "get_configs", lambda: config)
    monkeypatch.setattr(connector_access, "get_configs", lambda: config, raising=False)
    import config as config_module

    monkeypatch.setattr(config_module, "get_configs", lambda: config)
    return config


@pytest.fixture
def user(db):
    row = User(email="access@example.com")
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


@pytest.fixture
def project(db, user):
    row = Project(name="Acme", user_id=user.id)
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


def _store(db, user, connector_type, account_id, data, account_name=""):
    row = ConnectorCredential(
        user_id=user.id,
        connector_type=connector_type,
        account_id=account_id,
        account_name=account_name,
        credentials_enc=credentials_service.encrypt_credentials(data),
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


def _source(db, user, project, connector_id):
    return get_data_source(db, connector_id, user_id=user.id, project_id=project.id)


# ---------------------------------------------------------------------------
# Inventory
# ---------------------------------------------------------------------------

def test_inventory_reports_what_is_not_connected(db, user, project, cfg):
    """"Not connected" is the most useful answer here — it is what the agent
    turns into an offer. An inventory of only what exists could not do that."""
    sources = list_data_sources(db, user_id=user.id, project_id=project.id)

    ids = {s.connector_id for s in sources}
    assert {"google_ads", "ga4", "gsc"} <= ids
    assert all(s.status == STATUS_NOT_CONNECTED for s in sources)


def test_stored_but_unbound_is_available_not_bound(db, user, project, cfg):
    """Authorized is not the same as chosen — the distinction is what tells the
    agent to call SelectAccount rather than RequestConnection."""
    _store(db, user, "google_ads", "111", {"refresh_token": "t"}, account_name="Acme Ads")

    source = _source(db, user, project, "google_ads")

    assert source.status == STATUS_AVAILABLE
    assert source.account_id == "111"


def test_binding_wins_and_reports_the_account(db, user, project, cfg):
    row = _store(db, user, "ga4", "222", {"refresh_token": "t"}, account_name="Acme GA4")
    db.add(ProjectConnector(
        project_id=project.id, connector_type="ga4", connector_credential_id=row.id,
    ))
    db.commit()

    source = _source(db, user, project, "ga4")

    assert source.status == STATUS_BOUND
    assert (source.account_id, source.account_name) == ("222", "Acme GA4")


def test_ready_sources_sort_first(db, user, project, cfg):
    """The agent reads this list top-down; what it can use now belongs at the top."""
    row = _store(db, user, "gsc", "https://acme.com", {"refresh_token": "t"})
    db.add(ProjectConnector(
        project_id=project.id, connector_type="gsc", connector_credential_id=row.id,
    ))
    _store(db, user, "stripe", "acct_1", {"api_key": "rk_x"})
    db.commit()

    statuses = [s.status for s in list_data_sources(db, user_id=user.id, project_id=project.id)]

    assert statuses[0] == STATUS_BOUND
    assert statuses[1] == STATUS_AVAILABLE


def test_inventory_flags_manual_credential_connectors(db, user, project, cfg):
    """Stripe has no OAuth scope, so there is no link to offer — the agent has
    to phrase that ask differently, so it needs to know."""
    by_id = {s.connector_id: s for s in list_data_sources(db, user_id=user.id, project_id=project.id)}

    assert by_id["stripe"].auth_kind == "manual"
    assert by_id["google_ads"].auth_kind == "oauth"


def test_inventory_reports_catalog_coverage(db, user, project, cfg):
    """Whether the entity catalog covers a connector decides what the agent can
    actually analyse with it, so it travels with the source."""
    by_id = {s.connector_id: s for s in list_data_sources(db, user_id=user.id, project_id=project.id)}

    assert by_id["google_ads"].has_catalog is True
    assert by_id["stripe"].has_catalog is False


# ---------------------------------------------------------------------------
# Credentials
# ---------------------------------------------------------------------------

def test_reads_resolve_server_side_without_a_browser(db, user, project, cfg):
    """The whole reason this exists: an agent that discovers mid-run it needs
    Search Console has no browser to fetch a token from."""
    _store(db, user, "gsc", "", {"refresh_token": "stored-token"})

    creds = resolve_read_credentials(
        db, user_id=user.id, project_id=project.id, connector_type="gsc"
    )

    assert creds["refresh_token"] == "stored-token"
    assert creds["client_id"] == "env-client-id"  # env fills the app's own half


def test_read_credentials_follow_the_project_binding(db, user, project, cfg):
    """Reads and writes must not disagree about which account they mean."""
    _store(db, user, "google_ads", "", {"refresh_token": "user-default"})
    bound = _store(db, user, "google_ads", "999", {"refresh_token": "project-token"})
    db.add(ProjectConnector(
        project_id=project.id, connector_type="google_ads", connector_credential_id=bound.id,
    ))
    db.commit()

    creds = resolve_read_credentials(
        db, user_id=user.id, project_id=project.id, connector_type="google_ads"
    )

    assert creds["refresh_token"] == "project-token"


def test_manual_connector_credentials_come_back_unshaped(db, user, project, cfg):
    """Stripe's blob is not Google-shaped; forcing it into that shape would drop
    the api_key entirely."""
    _store(db, user, "stripe", "", {"api_key": "rk_live_x"})

    creds = resolve_read_credentials(
        db, user_id=user.id, project_id=project.id, connector_type="stripe"
    )

    assert creds == {"api_key": "rk_live_x"}


def test_missing_credentials_are_empty_not_an_error(db, user, project, cfg):
    assert resolve_read_credentials(
        db, user_id=user.id, project_id=project.id, connector_type="ga4"
    ) == {}


# ---------------------------------------------------------------------------
# Choosing an account
# ---------------------------------------------------------------------------

def test_choice_persists_so_the_next_session_does_not_ask(db, user, project, cfg):
    _store(db, user, "google_ads", "111", {"refresh_token": "t"}, account_name="Acme")

    bind_project_account(
        db, project_id=project.id, user_id=user.id,
        connector_type="google_ads", account_id="111",
    )

    assert _source(db, user, project, "google_ads").status == STATUS_BOUND


def test_cannot_bind_an_account_the_caller_does_not_own(db, user, project, cfg):
    """You may offer your own account to a project, never point it at someone
    else's row — the same rule routes/project_connectors.py enforces."""
    other = User(email="someone-else@example.com")
    db.add(other)
    db.commit()
    db.refresh(other)
    _store(db, other, "google_ads", "777", {"refresh_token": "theirs"})

    result = bind_project_account(
        db, project_id=project.id, user_id=user.id,
        connector_type="google_ads", account_id="777",
    )

    assert result is None
    assert _source(db, user, project, "google_ads").status == STATUS_NOT_CONNECTED


def test_picking_an_account_after_oauth_writes_the_row_the_ui_would(db, user, project, cfg):
    """After OAuth there is one account-agnostic row. Choosing a property must
    leave exactly the state the Connections page would have written, so the two
    paths cannot drift apart."""
    _store(db, user, "ga4", "", {"refresh_token": "oauth-token"})

    attach_account(
        db, project_id=project.id, user_id=user.id,
        connector_type="ga4", account_id="333", account_name="Acme Web",
    )

    source = _source(db, user, project, "ga4")
    assert (source.status, source.account_id, source.account_name) == (
        STATUS_BOUND, "333", "Acme Web",
    )
    # The secret was copied, not re-requested — the user does not sign in twice.
    assert resolve_read_credentials(
        db, user_id=user.id, project_id=project.id, connector_type="ga4"
    )["refresh_token"] == "oauth-token"


def test_attaching_an_account_with_nothing_authorized_is_refused(db, user, project, cfg):
    assert attach_account(
        db, project_id=project.id, user_id=user.id,
        connector_type="ga4", account_id="333",
    ) is None


# ---------------------------------------------------------------------------
# The tools — pause, skip, and the questions that must never be asked
# ---------------------------------------------------------------------------

import asyncio  # noqa: E402
import uuid  # noqa: E402

from agents.core.connector_tools import _request_connection, _select_account  # noqa: E402
from agents.core.events import AgentEvent  # noqa: E402
from agents.core.session import make_future_pause  # noqa: E402
from agents.insights.schema import create_insights_session  # noqa: E402


@pytest.fixture
def bridge(db, monkeypatch):
    """A live session plus an emit that records, with the tools' DB work pointed
    at the test's in-memory database."""
    class _Ctx:
        def __init__(self):
            self.session = create_insights_session(str(uuid.uuid4()))
            self.events: list[dict] = []

        async def emit(self, event: dict) -> None:
            self.events.append(dict(event))

        async def answer(self, payload: dict, timeout: float = 2.0) -> None:
            """Resolve whatever the session is parked on, once it parks."""
            deadline = asyncio.get_event_loop().time() + timeout
            while self.session.answer_future is None:
                if asyncio.get_event_loop().time() > deadline:
                    raise AssertionError("the tool never parked on a future")
                await asyncio.sleep(0.01)
            self.session.answer_future.set_result(payload)

    class _Scoped:
        def __init__(self, s):
            self._s = s

        def __enter__(self):
            return self._s

        def __exit__(self, *a):
            return False

    def _fake_session_gen():
        yield _Scoped(db).__enter__()

    monkeypatch.setattr("db.session.get_session", lambda: _fake_session_gen())
    return _Ctx()


def _kwargs(ctx, user, project):
    """The tool bodies on the in-process pause — the binder's default, spelled
    out so the test drives the same Future the messages route resolves."""
    return dict(
        user_id=user.id, project_id=project.id,
        pause=make_future_pause(
            ctx.session, ctx.session.session_id, ctx.emit, log_prefix="test"
        ),
    )


async def test_one_candidate_is_never_a_question(db, user, project, cfg, bridge):
    """Being asked to choose from a list of one is exactly how a wizard feels.
    A single stored account binds silently."""
    _store(db, user, "google_ads", "111", {"refresh_token": "t"}, account_name="Acme")

    result = await _select_account("google_ads", "", **_kwargs(bridge, user, project))

    assert result["status"] == "selected"
    assert result["account_id"] == "111"
    assert bridge.events == []  # the user was never interrupted


async def test_several_candidates_ask_and_then_persist(db, user, project, cfg, bridge):
    _store(db, user, "google_ads", "111", {"refresh_token": "t"}, account_name="Acme")
    _store(db, user, "google_ads", "222", {"refresh_token": "t"}, account_name="Acme EU")

    task = asyncio.create_task(
        _select_account("google_ads", "", **_kwargs(bridge, user, project))
    )
    await bridge.answer({"account_id": "222", "account_name": "Acme EU"})
    result = await task

    assert bridge.events[0]["event"] == AgentEvent.ACCOUNT_SELECTION_REQUIRED
    assert {c["account_id"] for c in bridge.events[0]["candidates"]} == {"111", "222"}
    assert result["status"] == "selected"
    # Persisted, so the next session does not ask again.
    assert _source(db, user, project, "google_ads").account_id == "222"


async def test_declining_an_account_tells_the_agent_to_carry_on(db, user, project, cfg, bridge):
    """A skip is an answer, not a failure — and the model is told not to re-ask."""
    _store(db, user, "google_ads", "111", {"refresh_token": "t"})
    _store(db, user, "google_ads", "222", {"refresh_token": "t"})

    task = asyncio.create_task(
        _select_account("google_ads", "", **_kwargs(bridge, user, project))
    )
    await bridge.answer({})
    result = await task

    assert result["status"] == "skipped"
    assert "Do not ask again" in result["message"]


async def test_a_message_typed_instead_of_a_pick_leaves_the_door_open(db, user, project, cfg, bridge):
    """Typing past the pick is not "no account, never ask again": the model
    reads the message, and asks again only if the work needs the source."""
    from agents.core.session import WROTE_INSTEAD, WROTE_INSTEAD_NOTE

    _store(db, user, "google_ads", "111", {"refresh_token": "t"})
    _store(db, user, "google_ads", "222", {"refresh_token": "t"})

    task = asyncio.create_task(
        _select_account("google_ads", "", **_kwargs(bridge, user, project))
    )
    await bridge.answer(dict(WROTE_INSTEAD))
    result = await task

    assert result["status"] == "skipped"
    assert result["message"] == WROTE_INSTEAD_NOTE


async def test_already_bound_does_not_interrupt(db, user, project, cfg, bridge):
    row = _store(db, user, "ga4", "333", {"refresh_token": "t"}, account_name="Web")
    db.add(ProjectConnector(
        project_id=project.id, connector_type="ga4", connector_credential_id=row.id,
    ))
    db.commit()

    result = await _select_account("ga4", "", **_kwargs(bridge, user, project))

    assert result["status"] == "already_selected"
    assert bridge.events == []


async def test_connection_request_offers_a_link_and_a_reason(db, user, project, cfg, bridge):
    """The reason is what the user reads beside the button, so it must reach the
    event — and an OAuth connector must carry the path that starts the sign-in."""
    task = asyncio.create_task(
        _request_connection(
            "gsc", "to see which queries lost clicks", **_kwargs(bridge, user, project)
        )
    )
    await bridge.answer({"skipped": True})
    await task

    event = bridge.events[0]
    assert event["event"] == AgentEvent.CONNECTION_REQUIRED
    assert event["reason"] == "to see which queries lost clicks"
    assert event["authorize_path"] == "/auth/connectors/gsc/oauth/authorize"
    assert event["auth_kind"] == "oauth"


async def test_declining_a_connection_is_a_normal_outcome(db, user, project, cfg, bridge):
    task = asyncio.create_task(
        _request_connection("gsc", "because", **_kwargs(bridge, user, project))
    )
    await bridge.answer({"skipped": True})
    result = await task

    assert result["status"] == "skipped"
    assert "state in your output which source is missing" in result["message"]


async def test_a_claimed_connection_is_verified_not_believed(db, user, project, cfg, bridge):
    """The client reports that the OAuth tab closed; only the database knows
    whether a credential actually landed."""
    task = asyncio.create_task(
        _request_connection("gsc", "because", **_kwargs(bridge, user, project))
    )
    await bridge.answer({"connected": True})
    result = await task

    assert result["status"] == "not_connected"
    assert "may not have completed" in result["message"]


async def test_asking_to_connect_something_signed_in_chooses_what_it_reads(
    db, user, project, cfg, bridge
):
    """Signed in already: no connection card. One site is chosen without a
    question; the list of several is the next card (below)."""
    _store(db, user, "gsc", "https://acme.com", {"refresh_token": "t"})

    result = await _request_connection("gsc", "because", **_kwargs(bridge, user, project))

    assert result["status"] == "selected"
    assert result["account_id"] == "https://acme.com"
    assert bridge.events == []


async def test_asking_to_connect_something_signed_in_shows_its_list(
    db, user, project, cfg, bridge, monkeypatch
):
    _store(db, user, "ga4", "", {"refresh_token": "t"})
    _live(monkeypatch, [
        {"id": "properties/1", "name": "getduct.ai"},
        {"id": "properties/2", "name": "Lefties shop"},
    ])

    task = asyncio.create_task(
        _request_connection("ga4", "because", **_kwargs(bridge, user, project))
    )
    await bridge.answer({"account_id": "properties/1", "account_name": "getduct.ai"})
    result = await task

    assert [e["event"] for e in bridge.events] == [AgentEvent.ACCOUNT_SELECTION_REQUIRED]
    assert result["account_id"] == "properties/1"


async def test_manual_connectors_offer_no_link(db, user, project, cfg, bridge):
    """Stripe has no OAuth scope — offering a dead link would be worse than
    telling the agent to explain where to paste a key."""
    task = asyncio.create_task(
        _request_connection("stripe", "to reconcile revenue", **_kwargs(bridge, user, project))
    )
    await bridge.answer({"skipped": True})
    await task

    assert bridge.events[0]["auth_kind"] == "manual"
    assert bridge.events[0]["authorize_path"] == ""


# ---------------------------------------------------------------------------
# A named account is matched against the real list, never stored as an id
# ---------------------------------------------------------------------------

def _live(monkeypatch, accounts):
    """The provider's own listing, without the network."""
    import agents.core.connector_tools as ct

    monkeypatch.setattr(ct, "_live_accounts_sync", lambda *a, **k: accounts)


async def test_a_named_site_binds_the_property_it_names(db, user, project, cfg, bridge, monkeypatch):
    """Told "use getduct.ai", the model passed the domain as the id, and Duct
    bound an account no read could use (2026-12-08)."""
    _store(db, user, "ga4", "", {"refresh_token": "t"})
    _live(monkeypatch, [
        {"id": "properties/1", "name": "getduct.ai"},
        {"id": "properties/2", "name": "Lefties shop"},
    ])

    result = await _select_account("ga4", "getduct.ai", **_kwargs(bridge, user, project))

    assert result["status"] == "selected"
    assert result["account_id"] == "properties/1"
    assert _source(db, user, project, "ga4").account_id == "properties/1"
    assert bridge.events == []


async def test_a_domain_names_its_search_console_property(db, user, project, cfg, bridge, monkeypatch):
    _store(db, user, "gsc", "", {"refresh_token": "t"})
    _live(monkeypatch, [{"id": "sc-domain:getduct.ai", "name": "sc-domain:getduct.ai"}])

    result = await _select_account("gsc", "https://www.getduct.ai/", **_kwargs(bridge, user, project))

    assert result["account_id"] == "sc-domain:getduct.ai"


async def test_a_name_that_matches_nothing_asks_instead_of_binding(db, user, project, cfg, bridge, monkeypatch):
    _store(db, user, "ga4", "", {"refresh_token": "t"})
    _live(monkeypatch, [
        {"id": "properties/1", "name": "getduct.ai"},
        {"id": "properties/2", "name": "Lefties shop"},
    ])

    task = asyncio.create_task(
        _select_account("ga4", "example.com", **_kwargs(bridge, user, project))
    )
    await bridge.answer({"account_id": "properties/1", "account_name": "getduct.ai"})
    result = await task

    assert bridge.events[0]["event"] == AgentEvent.ACCOUNT_SELECTION_REQUIRED
    assert result["account_id"] == "properties/1"


async def test_a_name_that_cannot_be_checked_binds_nothing(db, user, project, cfg, bridge, monkeypatch):
    _store(db, user, "ga4", "", {"refresh_token": "t"})
    _live(monkeypatch, [])

    result = await _select_account("ga4", "getduct.ai", **_kwargs(bridge, user, project))

    assert result["status"] == "needs_setup"
    assert _source(db, user, project, "ga4").account_id == ""


async def test_an_ads_id_typed_with_dashes_binds_the_customer(db, user, project, cfg, bridge, monkeypatch):
    """People copy "313-502-0397" from the Ads UI; the API lists 3135020397.
    The rows are the adapter's own shape, canonical keys and all (2026-12-09)."""
    _store(db, user, "google_ads", "", {"refresh_token": "t"})
    _live(monkeypatch, [
        {"account_id": "3135020397", "account_name": "Duct", "customer_id": "3135020397"},
        {"account_id": "9723262372", "account_name": "Agency MCC", "customer_id": "9723262372"},
    ])

    result = await _select_account("google_ads", "313-502-0397", **_kwargs(bridge, user, project))

    assert result["status"] == "selected"
    assert _source(db, user, project, "google_ads").account_id == "3135020397"
    assert bridge.events == []


async def test_a_client_under_a_manager_is_bound_with_the_manager_to_sign_in_as(
    db, user, project, cfg, bridge, monkeypatch,
):
    """A read of a manager's client is refused unless it signs in as the
    manager, so the bound account's own row keeps which (2026-12-09)."""
    _store(db, user, "google_ads", "", {"refresh_token": "t"})
    _live(monkeypatch, [
        {"account_id": "6069421587", "account_name": "Own"},
        {"account_id": "3135020397", "account_name": "Duct", "login_customer_id": "3057629945"},
    ])

    result = await _select_account("google_ads", "313-502-0397", **_kwargs(bridge, user, project))

    assert result["status"] == "selected"
    creds = connector_access.resolve_read_credentials(
        db, user_id=user.id, project_id=project.id, connector_type="google_ads",
    )
    assert creds["login_customer_id"] == "3057629945"
    assert creds["refresh_token"] == "t"


async def test_an_ambiguous_name_is_not_a_match(db, user, project, cfg, bridge, monkeypatch):
    _store(db, user, "ga4", "", {"refresh_token": "t"})
    _live(monkeypatch, [
        {"id": "properties/1", "name": "getduct.ai web"},
        {"id": "properties/2", "name": "getduct.ai app"},
    ])

    result = await _select_account(
        "ga4", "getduct.ai", user_id=user.id, project_id=project.id, pause=None,
    )

    assert result["status"] == "no_match"
    assert {c["account_id"] for c in result["candidates"]} == {"properties/1", "properties/2"}


async def test_listing_sources_outside_a_project_says_so(db, user, cfg, bridge):
    """Without a project there is no SelectAccount to call; the listing says why
    rather than leaving the model to call it a fault."""
    from agents.core.connector_tools import _sources_sync

    _store(db, user, "ga4", "", {"refresh_token": "t"})

    result = _sources_sync(user_id=user.id, project_id=None)

    assert result["project"] is None
    assert "not in a project" in result["note"]


def test_a_fetch_outside_a_project_says_so(db, user, cfg, bridge):
    """It used to say "this project has not chosen an account. Call
    SelectAccount": there was no project and no such tool."""
    from agents.insights.fetchers import fetch_entity

    _store(db, user, "ga4", "", {"refresh_token": "t"})

    result = fetch_entity("ga4_landing_pages", user_id=user.id, project_id=None)

    assert result["status"] == "no_project"
    assert "not in a project" in result["message"]


# ---------------------------------------------------------------------------
# A sign-in Google refused is a reconnect, never "this account has no sites"
# ---------------------------------------------------------------------------

def _refuse_sign_in(monkeypatch, connector_id):
    """The adapter's listing meets Google's `invalid_grant` on the refresh."""
    from google.auth.exceptions import RefreshError

    from service.connectors import get_connector

    _, adapter = get_connector(connector_id)

    def refused(_auth):
        raise RefreshError("invalid_grant: Bad Request", {"error": "invalid_grant", "error_description": "Bad Request"})

    monkeypatch.setattr(adapter, "list_accounts", refused)


async def test_a_refused_sign_in_says_reconnect_not_no_accounts(db, user, project, cfg, bridge, monkeypatch):
    """Swallowed, the dead token read as an empty list, and the agent sent the
    person to look for a Search Console property (2026-12-14)."""
    _store(db, user, "gsc", "", {"refresh_token": "dead"})
    _refuse_sign_in(monkeypatch, "gsc")

    result = await _select_account("gsc", "getduct.ai", **_kwargs(bridge, user, project))

    assert result["status"] == "reauth_required"
    assert "RequestConnection" in result["message"]
    assert _source(db, user, project, "gsc").needs_reconnect is True
    assert bridge.events == []


async def test_a_refused_sign_in_gets_the_card_to_sign_in_again(db, user, project, cfg, bridge, monkeypatch):
    _store(db, user, "gsc", "", {"refresh_token": "dead"})
    _refuse_sign_in(monkeypatch, "gsc")
    await _select_account("gsc", "", **_kwargs(bridge, user, project))

    task = asyncio.create_task(
        _request_connection("gsc", "to read organic search", **_kwargs(bridge, user, project))
    )
    await bridge.answer({"connected": True})
    result = await task

    assert bridge.events[0]["event"] == AgentEvent.CONNECTION_REQUIRED
    assert bridge.events[0]["reconnect"] is True
    # Still flagged: the sign-in never landed, so it is not believed.
    assert result["status"] == "not_connected"


async def test_a_sign_in_that_landed_says_the_refusal_is_over(db, user, project, cfg, bridge):
    """A checkpointed card re-runs the tool from its start, so after "sign in
    again" the model is answered by the first branch: "already connected". That
    alone did not say the read it had been refused could now be made, and it
    went on telling the person to reconnect (2026-12-31, GA4)."""
    row = _bound(db, user, project, "ga4", "properties/1", {"refresh_token": "dead"}, account_name="getduct.ai")
    _refused(db, row)
    kwargs = _kwargs(bridge, user, project)

    task = asyncio.create_task(_request_connection("ga4", "to read weekly users", **kwargs))
    # The person signs in while the card waits, as they do in the app.
    while bridge.session.answer_future is None:
        await asyncio.sleep(0.01)
    from service.connector_store import store_oauth_grant

    store_oauth_grant(db, user_id=user.id, connector_type="ga4", refresh_token="new", granted_scopes="")
    db.commit()
    await bridge.answer({"connected": True})
    landed = await task
    asked_again = await _request_connection("ga4", "to read weekly users", **kwargs)

    assert (landed["status"], asked_again["status"]) == ("connected", "already_connected")
    assert landed["sign_in"] == asked_again["sign_in"] == "accepted"


async def test_a_resumed_connection_card_then_asks_for_the_list(db, user, project, cfg, bridge, monkeypatch):
    """A checkpointed pause re-runs the tool from its start once the card is
    answered, and hands "I signed in" to the first pause it reaches: after a
    sign-in that is the account list. Read as a pick, it said nothing was
    chosen and the agent gave up on the source (2026-12-14)."""
    _store(db, user, "ga4", "", {"refresh_token": "t"})
    _live(monkeypatch, [
        {"id": "properties/1", "name": "getduct.ai"},
        {"id": "properties/2", "name": "Lefties shop"},
    ])
    # LangGraph hands the re-run's interrupts their resumes by position: the
    # first is the card's answer, stamped with the card it was given to.
    import agents.core.lc as lc
    from agents.core.session import addressed

    resumes = iter([
        addressed({"connected": True}, {"event": AgentEvent.CONNECTION_REQUIRED}),
        addressed({"account_id": "properties/1", "account_name": "getduct.ai"}, {"event": AgentEvent.ACCOUNT_SELECTION_REQUIRED}),
    ])
    shown: list[str] = []

    def interrupt(card):
        shown.append(card["event"])
        return next(resumes)

    monkeypatch.setattr(lc, "interrupt", interrupt)
    result = await _request_connection("ga4", "because", user_id=user.id, project_id=project.id, pause=lc.interrupt_pause)

    assert shown == [AgentEvent.ACCOUNT_SELECTION_REQUIRED, AgentEvent.ACCOUNT_SELECTION_REQUIRED]
    assert result["status"] == "selected" and result["account_id"] == "properties/1"


# ---------------------------------------------------------------------------
# Signing in again, and switching what a project reads (2026-12-14)
# ---------------------------------------------------------------------------


def _bound(db, user, project, connector_type, account_id, data, account_name=""):
    row = _store(db, user, connector_type, account_id, data, account_name=account_name)
    db.add(ProjectConnector(project_id=project.id, connector_type=connector_type, connector_credential_id=row.id))
    db.commit()
    return row


def _refused(db, row):
    from datetime import datetime, timezone

    row.needs_reconnect_at = datetime.now(timezone.utc)
    db.add(row)
    db.commit()


def test_signing_in_again_renews_the_account_the_project_reads(db, user, project, cfg):
    """The new sign-in landed on the account-agnostic row alone, and the project
    kept reading its chosen account's refused token: "sign in again", done,
    refused again, on every reload."""
    from service.connector_store import store_oauth_grant

    _store(db, user, "ga4", "", {"refresh_token": "old"})
    chosen = _bound(db, user, project, "ga4", "360006549", {"refresh_token": "old"}, account_name="DesignSense AI")
    _refused(db, chosen)
    other_login = _store(db, user, "ga4", "999", {"refresh_token": "someone-else"})

    store_oauth_grant(db, user_id=user.id, connector_type="ga4", refresh_token="new")
    db.commit()

    source = _source(db, user, project, "ga4")
    assert source.needs_reconnect is False
    assert connector_access.decrypt_row(db.get(ConnectorCredential, chosen.id))["refresh_token"] == "new"
    # A row signed in on another Google login keeps its own.
    assert connector_access.decrypt_row(db.get(ConnectorCredential, other_login.id))["refresh_token"] == "someone-else"


def test_choosing_a_refused_account_again_takes_the_new_sign_in(db, user, project, cfg):
    _store(db, user, "ga4", "", {"refresh_token": "new"})
    chosen = _store(db, user, "ga4", "360006549", {"refresh_token": "old"})
    _refused(db, chosen)

    attach_account(db, project_id=project.id, user_id=user.id, connector_type="ga4", account_id="360006549")

    row = db.get(ConnectorCredential, chosen.id)
    assert row.needs_reconnect_at is None
    assert connector_access.decrypt_row(row)["refresh_token"] == "new"


async def test_a_chosen_account_can_be_switched_in_a_chat(db, user, project, cfg, bridge, monkeypatch):
    """"We can switch it here" met "already selected", and the agent had no way
    to show the person the list."""
    _store(db, user, "ga4", "", {"refresh_token": "t"})
    _bound(db, user, project, "ga4", "properties/2", {"refresh_token": "t"}, account_name="DesignSense AI")
    _live(monkeypatch, [
        {"id": "properties/1", "name": "getduct.ai"},
        {"id": "properties/2", "name": "DesignSense AI"},
    ])

    task = asyncio.create_task(_select_account("ga4", "", **_kwargs(bridge, user, project)))
    await bridge.answer({"account_id": "properties/1", "account_name": "getduct.ai"})
    result = await task

    assert bridge.events[0]["event"] == AgentEvent.ACCOUNT_SELECTION_REQUIRED
    # The one it reads now comes first, so the card opens on it.
    assert bridge.events[0]["candidates"][0]["account_id"] == "properties/2"
    assert bridge.events[0]["current"] == "properties/2"
    assert result["status"] == "selected"
    assert _source(db, user, project, "ga4").account_id == "properties/1"


async def test_an_unattended_run_keeps_the_chosen_account(db, user, project, cfg, monkeypatch):
    _store(db, user, "ga4", "", {"refresh_token": "t"})
    _bound(db, user, project, "ga4", "properties/2", {"refresh_token": "t"})
    _live(monkeypatch, [{"id": "properties/1", "name": "a"}, {"id": "properties/2", "name": "b"}])
    monkeypatch.setattr("db.session.get_session", lambda: iter([db]))

    result = await _select_account("ga4", "", user_id=user.id, project_id=project.id, pause=None)

    assert result["status"] == "already_selected"


async def test_a_saved_account_is_not_put_back_to_someone_who_did_not_ask(db, user, project, cfg, bridge, monkeypatch):
    """A choice is saved so nobody is asked again: an agent checking what a
    source reads gets the answer, and the person sees no card."""
    from agents.core.connector_tools import _asks_to_switch
    from agents.core.session import Asked

    _store(db, user, "ga4", "", {"refresh_token": "t"})
    _bound(db, user, project, "ga4", "properties/2", {"refresh_token": "t"})
    _live(monkeypatch, [{"id": "properties/1", "name": "a"}, {"id": "properties/2", "name": "b"}])

    bridge.session.asked = Asked(words="Why did GA4 fail?")
    assert not _asks_to_switch(bridge.session)
    result = await _select_account("ga4", "", **_kwargs(bridge, user, project), may_switch=False)
    assert result["status"] == "already_selected" and bridge.events == []

    bridge.session.asked = Asked(words="Why did GA4 fail? We can switch it here")
    assert _asks_to_switch(bridge.session)
