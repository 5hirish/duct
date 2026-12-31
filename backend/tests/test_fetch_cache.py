"""The session-scoped FetchData cache and the dead-token status.

The verifier runs in its own context and cannot see what the analyst just
fetched, so it fetched it again — a 45-second GA4 report, twice, in the run
this was measured on. Same tool objects, one cache.
"""

from __future__ import annotations

from dataclasses import replace
from uuid import uuid4

import pytest

from agents.insights import data_tools


def _fetch_tool(monkeypatch, calls: list, result: dict):
    monkeypatch.setattr(data_tools, "fetch_entity", lambda entity_id, **kw: calls.append(entity_id) or dict(result))
    tools = data_tools.build_data_tools_lc(uuid4(), user_id=uuid4(), compress=False)
    return next(t for t in tools if t.name == "FetchData")


@pytest.mark.asyncio
async def test_a_repeated_pull_is_served_from_the_session_cache(monkeypatch):
    calls: list[str] = []
    fetch = _fetch_tool(monkeypatch, calls, {"status": "ok", "data": {"rows": [1]}})
    first = await fetch.ainvoke({"entity_id": "ga4_landing_pages", "date_from": "", "date_to": ""})
    second = await fetch.ainvoke({"entity_id": "ga4_landing_pages"})
    assert first == second
    assert calls == ["ga4_landing_pages"]
    # A different window is a different question.
    await fetch.ainvoke({"entity_id": "ga4_landing_pages", "date_from": "2026-09-01", "date_to": "2026-09-07"})
    assert len(calls) == 2


@pytest.mark.asyncio
async def test_failures_are_not_cached(monkeypatch):
    calls: list[str] = []
    fetch = _fetch_tool(monkeypatch, calls, {"status": "fetch_failed", "message": "nope"})
    await fetch.ainvoke({"entity_id": "ga4_landing_pages"})
    await fetch.ainvoke({"entity_id": "ga4_landing_pages"})
    assert len(calls) == 2


def _refused_over_rest():
    from google.auth.exceptions import RefreshError

    return RefreshError("invalid_grant: Token has been expired or revoked.")


def _refused_over_grpc():
    """As the Analytics Data API raised it in production on 2026-12-22: the
    chat showed this sentence raw and offered no reconnect."""
    from google.api_core.exceptions import ServiceUnavailable

    return ServiceUnavailable(
        "Getting metadata from plugin failed with error: "
        "('invalid_grant: Bad Request', {'error': 'invalid_grant', 'error_description': 'Bad Request'})"
    )


@pytest.mark.parametrize("refusal", [_refused_over_rest, _refused_over_grpc])
def test_an_expired_grant_is_a_reauth_status_not_a_fetch_failure(monkeypatch, refusal):
    from agents.insights import fetchers

    spec = next(iter(fetchers.fetch_specs().values()))

    def boom(*_a, **_k):
        raise refusal()

    monkeypatch.setattr(fetchers, "fetch_specs", lambda: {spec.entity_id: replace(spec, call=boom)})

    class _Source:
        status = "bound"
        account_id = "123"

    monkeypatch.setattr("service.connector_access.get_data_source", lambda *a, **k: _Source())
    monkeypatch.setattr("service.connector_access.resolve_read_credentials", lambda *a, **k: {"refresh_token": "r", "blob": 1})
    monkeypatch.setattr("service.connector_access._GOOGLE_SHAPED", set())
    result = fetchers.fetch_entity(spec.entity_id, user_id=uuid4(), project_id=None)
    assert result["status"] == "reauth_required"
    assert "reconnect" in result["message"]
    # Refused until a new sign-in, not for the life of the chat: told "do not
    # fetch from it again this session", the model refused seven questions
    # after the person had signed in again (2026-12-31).
    assert result["read_again"] == "after_sign_in"
    assert "this session" not in result["message"]
    assert "invalid_grant" not in result["message"] and "plugin" not in result["message"]
    # What the row shows the person carries no instruction to the model.
    assert "RequestConnection" not in result["provider_said"]


@pytest.mark.asyncio
async def test_the_default_window_and_its_dates_written_out_are_one_pull(monkeypatch):
    """The cache used to key on what the model typed, so "" and the same 30
    days spelled out were two fetches of one report."""
    from agents.insights.fetchers import resolve_window

    calls: list[str] = []
    fetch = _fetch_tool(monkeypatch, calls, {"status": "ok", "data": {"rows": [1]}})
    date_from, date_to = resolve_window("", "")
    await fetch.ainvoke({"entity_id": "ga4_landing_pages"})
    await fetch.ainvoke({"entity_id": "ga4_landing_pages", "date_from": date_from, "date_to": date_to})
    assert calls == ["ga4_landing_pages"]


@pytest.mark.asyncio
async def test_a_pull_takes_one_cache_slot_not_two(monkeypatch):
    """The cache stored each pull under its typed key and its resolved key,
    so FETCH_CACHE_MAX admitted half the pulls it named; past that the
    verifier re-fetched the 45 s report the cache exists to avoid."""
    monkeypatch.setattr(data_tools, "FETCH_CACHE_MAX", 2)
    calls: list[str] = []
    fetch = _fetch_tool(monkeypatch, calls, {"status": "ok", "data": {"rows": [1]}})
    await fetch.ainvoke({"entity_id": "ga4_landing_pages"})
    await fetch.ainvoke({"entity_id": "search_terms"})
    await fetch.ainvoke({"entity_id": "search_terms"})
    assert calls == ["ga4_landing_pages", "search_terms"]
