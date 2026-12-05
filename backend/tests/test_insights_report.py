"""The Analytics tab's report: templates, sources and the route.

What these pin, in the order a report comes to exist:

  * **The sources are what the project can read.** A template takes a set of
    sources; a run reads the ready ones the person ticked.
  * **The route serves the stored copy, flags it stale after a day, and
    starts nothing by itself.** A stranger sees 404; a project with no
    source to read gets told what to connect.

The report itself (the run contract, the repair turn, storage, every
template being an artifact) is tests/test_artifact_runs.py.
"""

from __future__ import annotations

import uuid
from datetime import timedelta

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlmodel import select

import routes.content_reports as reports_routes
import service.auth as auth_service
import service.artifact_store as store
from agents.artifacts import ARTIFACTS
from agents.insights.artifact_run import ARTIFACT_KIND
from agents.insights.report_templates import (
    SOURCES,
    STATUS_NEEDS_ACCOUNT,
    STATUS_NOT_CONNECTED,
    STATUS_READY,
    SourceState,
    choose_sources,
    source_states,
    template,
)
from agents.registry import AgentType
from db.session import get_session as get_session_dep
from models.artifact import Artifact
from models.auth import User
from tests.test_artifact_store import (  # noqa: F401
    db,
    engine,
    local_storage,
    owner,
    project,
    store_db,
)
from utils.dates import utcnow

REPORT_JSON = ARTIFACTS["duct/artifacts/growth-overview"]["sample"]


# ---------------------------------------------------------------------------
# Templates and sources
# ---------------------------------------------------------------------------

def test_choose_sources_takes_ready_compatible_sources_only():
    tmpl = template("seo")
    states = [
        SourceState(SOURCES["gsc"], STATUS_READY),
        SourceState(SOURCES["ga4"], STATUS_NEEDS_ACCOUNT),
        SourceState(SOURCES["publishers"], STATUS_READY),  # not a search source
        SourceState(SOURCES["openseo"], STATUS_NOT_CONNECTED),
    ]
    assert [s.source.id for s in choose_sources(tmpl, states, None)] == ["gsc"]
    assert [s.source.id for s in choose_sources(tmpl, states, ["gsc", "ga4", "publishers"])] == ["gsc"]


def test_source_states_read_connectors_schedulers_and_servers(monkeypatch, db, project, owner):  # noqa: F811
    import service.connector_access as access
    import service.mcp.store as mcp_store
    import service.publishers.registry as registry

    class _Src:
        def __init__(self, cid, status, name=""):
            self.connector_id, self.status, self.account_id, self.account_name = cid, status, name, name

    monkeypatch.setattr(access, "list_data_sources", lambda *a, **k: [_Src("gsc", "bound", "example.com"), _Src("ga4", "available")])
    monkeypatch.setattr(mcp_store, "list_servers", lambda *a, **k: [
        {"preset": "posthog", "name": "PostHog", "problem": ""},
        {"preset": "openseo", "name": "OpenSEO", "problem": "signed_out"},
    ])

    class _Spec:
        id, label = "zernio", "Zernio"

    monkeypatch.setattr(registry, "connected_specs", lambda *a, **k: [_Spec()])

    by_id = {s.source.id: s for s in source_states(db, user_id=owner.id, project=project)}

    assert by_id["gsc"].status == STATUS_READY and by_id["gsc"].detail == "example.com"
    assert by_id["ga4"].status == STATUS_NEEDS_ACCOUNT
    assert by_id["publishers"].status == STATUS_READY and by_id["publishers"].detail == "Zernio"
    assert by_id["posthog"].status == STATUS_READY
    assert by_id["openseo"].status == "needs_attention"
    assert by_id["mixpanel"].status == STATUS_NOT_CONNECTED


# ---------------------------------------------------------------------------
# The route
# ---------------------------------------------------------------------------

def _client(session, user=None):
    app = FastAPI()
    app.include_router(reports_routes.router, prefix="/api")
    app.dependency_overrides[get_session_dep] = lambda: session
    app.dependency_overrides[auth_service.get_user_provider_keys] = lambda: {}
    if user is not None:
        app.dependency_overrides[auth_service.get_current_user] = lambda: user
    return TestClient(app, raise_server_exceptions=False)


@pytest.fixture
def no_sources(monkeypatch):
    import service.connector_access as access
    import service.mcp.store as mcp_store
    import service.publishers.registry as registry

    monkeypatch.setattr(access, "list_data_sources", lambda *a, **k: [])
    monkeypatch.setattr(mcp_store, "list_servers", lambda *a, **k: [])
    monkeypatch.setattr(registry, "connected_specs", lambda *a, **k: [])
    reports_routes._reset_runs_for_tests()


def _stored_report(session, proj, user, *, age_hours=0):
    row = Artifact(
        group_id=uuid.uuid4(), version=1, project_id=proj.id, user_id=user.id,
        agent_type=str(AgentType.INSIGHTS), kind=ARTIFACT_KIND, content_type=store.ARTIFACT_RUN_JSON,
        title=REPORT_JSON["title"], structured_json=REPORT_JSON,
        meta={"template": "growth_overview", "artifact_id": "duct/artifacts/growth-overview"},
        created_at=utcnow() - timedelta(hours=age_hours),
    )
    session.add(row)
    session.commit()
    return row


def test_get_lists_templates_and_sources_with_no_report_yet(db, project, owner, no_sources):  # noqa: F811
    body = _client(db, owner).get(f"/api/content/analytics/report?project_id={project.id}").json()

    assert body["template"]["id"] == "growth_overview"
    assert {t["id"] for t in body["templates"]} >= {"growth_overview", "seo", "social", "product"}
    assert body["report"] is None and body["generating"] is False
    assert all(s["status"] == STATUS_NOT_CONNECTED for s in body["sources"])
    assert body["ttl_hours"] == 24


def test_get_serves_the_stored_report_and_flags_a_day_old_one_stale(db, project, owner, no_sources):  # noqa: F811
    _stored_report(db, project, owner, age_hours=30)
    body = _client(db, owner).get(f"/api/content/analytics/report?project_id={project.id}").json()

    assert body["report"]["stale"] is True
    assert body["report"]["report"]["verdict"] == REPORT_JSON["verdict"]
    assert body["report"]["artifact"] == "duct/artifacts/growth-overview"

    db.exec(select(Artifact)).one()
    fresh = _stored_report(db, project, owner, age_hours=1)
    body = _client(db, owner).get(f"/api/content/analytics/report?project_id={project.id}").json()
    assert body["report"]["stale"] is False
    assert body["report"]["artifact_id"] == str(fresh.id)


def test_an_unknown_template_is_a_422(db, project, owner, no_sources):  # noqa: F811
    res = _client(db, owner).get(f"/api/content/analytics/report?project_id={project.id}&template=weather")
    assert res.status_code == 422


def test_a_stranger_is_told_the_project_does_not_exist(db, project, no_sources):  # noqa: F811
    stranger = User(email="stranger@example.com")
    db.add(stranger)
    db.commit()
    db.refresh(stranger)

    res = _client(db, stranger).get(f"/api/content/analytics/report?project_id={project.id}")
    assert res.status_code == 404
    res = _client(db, stranger).post("/api/content/analytics/report", json={"project_id": str(project.id)})
    assert res.status_code == 404


def test_post_with_nothing_to_read_says_what_to_connect(db, project, owner, no_sources):  # noqa: F811
    res = _client(db, owner).post("/api/content/analytics/report", json={"project_id": str(project.id)})

    assert res.status_code == 400
    assert "Connect" in res.json()["detail"]


def test_post_starts_a_run_on_the_chosen_sources(monkeypatch, db, project, owner, no_sources):  # noqa: F811
    import service.publishers.registry as registry

    class _Spec:
        id, label = "zernio", "Zernio"

    monkeypatch.setattr(registry, "connected_specs", lambda *a, **k: [_Spec()])

    class _Run:
        project_id = project.id
        provider = model = api_key = summary_key = verify_provider = verify_model = verify_api_key = None

    import agents.insights.setup as setup

    monkeypatch.setattr(setup, "resolve_run", lambda **k: _Run())
    started: list[dict] = []

    async def _fake_generate(entry, **kwargs):
        started.append(kwargs)

    monkeypatch.setattr(reports_routes, "_generate", _fake_generate)

    res = _client(db, owner).post(
        "/api/content/analytics/report",
        json={"project_id": str(project.id), "template": "social", "sources": ["publishers", "ga4"]},
    )

    assert res.status_code == 202 and res.json()["generating"] is True
    assert res.json()["run_sources"] == ["publishers"]
    assert len(started) == 1
    assert [s.source.id for s in started[0]["chosen"]] == ["publishers"]
    assert started[0]["tmpl"].id == "social"


def test_post_joins_a_run_already_writing_the_same_report(monkeypatch, db, project, owner, no_sources):  # noqa: F811
    """One API worker, one run per project and template: a second click
    while the first is writing spends nothing more."""
    live = reports_routes._Run(started_at="2026-11-09T09:00:00+00:00", sources=["gsc"], task=object())
    reports_routes._runs[(project.id, "growth_overview")] = live
    called: list[dict] = []
    monkeypatch.setattr(reports_routes, "_generate", lambda *a, **k: called.append(k))

    body = _client(db, owner).post("/api/content/analytics/report", json={"project_id": str(project.id)}).json()

    assert body["generating"] is True
    assert body["started_at"] == live.started_at
    assert body["run_sources"] == ["gsc"]
    assert not called


def test_a_finished_run_reports_its_error_until_the_next_start(db, project, owner, no_sources):  # noqa: F811
    done = reports_routes._Run(started_at="2026-11-09T09:00:00+00:00", sources=["gsc"], task=object(), finished=True)
    done.error = {"code": "report_invalid", "error": "The agent could not write a report the tab can draw."}
    reports_routes._runs[(project.id, "growth_overview")] = done

    body = _client(db, owner).get(f"/api/content/analytics/report?project_id={project.id}").json()

    assert body["generating"] is False
    assert body["error"]["code"] == "report_invalid"


# ---------------------------------------------------------------------------
# The schedulers as a FetchData entity
# ---------------------------------------------------------------------------

def test_social_post_metrics_keeps_the_window_and_sums_by_platform(monkeypatch):
    from dataclasses import dataclass

    import agents.insights.fetchers as fetchers
    import service.publishers.metrics as metrics
    from agents.insights.fetchers import fetch_entity
    from service.publishers.base import ReportedPost

    @dataclass(frozen=True)
    class _Spec:
        id: str = "zernio"
        label: str = "Zernio"

    posts = [
        ReportedPost(ref="a", platform="linkedin", title="A", views=900, likes=40, comments=5, shares=5, posted_at="2026-10-05T10:00:00"),
        ReportedPost(ref="b", platform="linkedin", title="B", views=100, likes=10, posted_at="2026-10-20T10:00:00"),
        ReportedPost(ref="c", platform="x", title="C", views=300, likes=3, posted_at="2026-10-21T10:00:00"),
        ReportedPost(ref="old", platform="x", title="Old", views=5000, posted_at="2026-06-01T10:00:00"),
        ReportedPost(ref="undated", platform="x", title="Undated", views=50),
    ]

    async def _collect(session, proj, *, refresh=False):
        return metrics.ReportedPosts(rows=[(_Spec(), p) for p in posts], asked=[_Spec()])

    class _Proj:
        user_id = uuid.uuid4()

    class _Db:
        def get(self, *_a):
            return _Proj()

        def __enter__(self):
            return self

        def __exit__(self, *_a):
            return False

    monkeypatch.setattr(metrics, "collect_reported_posts", _collect)
    monkeypatch.setattr(metrics, "owner_has_scheduler", lambda *a, **k: True)
    monkeypatch.setattr("db.session.get_session", lambda: iter([_Db()]))

    result = fetch_entity(
        "social_post_metrics", user_id=uuid.uuid4(), project_id=uuid.uuid4(),
        date_from="2026-10-01", date_to="2026-10-30",
    )

    assert result["status"] == "ok"
    assert [r["title"] for r in result["data"]["rows"]] == ["A", "C", "B"]  # in the window, by views
    assert result["data"]["undated_rows"] == 1
    assert result["totals"]["views"] == 1300
    assert result["totals"]["engagement"] == 63
    assert result["rates"]["engagement_rate"]["ratio"] == "engagement / views"
    assert result["subtotals"]["platform"]["linkedin"]["views"] == 1000
    assert fetchers.PUBLISHERS_SOURCE == result["connector_id"]


def test_social_post_metrics_without_a_scheduler_says_where_to_connect_one(monkeypatch):
    import service.publishers.metrics as metrics
    from agents.insights.fetchers import fetch_entity

    class _Proj:
        user_id = uuid.uuid4()

    class _Db:
        def get(self, *_a):
            return _Proj()

        def __enter__(self):
            return self

        def __exit__(self, *_a):
            return False

    monkeypatch.setattr(metrics, "owner_has_scheduler", lambda *a, **k: False)
    monkeypatch.setattr("db.session.get_session", lambda: iter([_Db()]))

    result = fetch_entity("social_post_metrics", user_id=uuid.uuid4(), project_id=uuid.uuid4())

    assert result["status"] == "not_connected"
    assert "Toolbox → Publishing" in result["message"]


def test_the_data_sources_block_names_the_schedulers():
    from agents.insights.setup import render_data_sources

    block = render_data_sources([
        {"connector_id": "gsc", "status": "bound", "account_id": "sc-domain:example.com"},
        {"connector_id": "publishers", "status": "not_connected", "hint": "no scheduler connected — the owner connects one in Content → Accounts"},
    ])

    assert "- publishers: not_connected (no scheduler connected" in block
    assert "RequestConnection" not in block.split("publishers")[1]


async def test_the_shared_fan_out_keeps_only_the_platforms_the_project_linked(monkeypatch):
    """One scheduler key can hold several brands' accounts; the project's links
    say which posts are its own. The tab applied that scope and the agent's
    entity did not, so the scope lives in the one fan-out both read."""
    from dataclasses import dataclass

    import service.publishers.metrics as metrics
    from service.publishers.base import ReportedPost

    @dataclass(frozen=True)
    class _Spec:
        id: str = "zernio"
        label: str = "Zernio"

    class _Pub:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *_a):
            return False

        async def reported_posts(self, *, refresh=False):
            return [
                ReportedPost(ref="a", platform="linkedin", title="Ours"),
                ReportedPost(ref="b", platform="tiktok", title="Another brand on the same key"),
            ]

    class _Proj:
        id = uuid.uuid4()
        user_id = uuid.uuid4()

    monkeypatch.setattr(metrics, "connected_specs", lambda *a, **k: [_Spec()])
    monkeypatch.setattr(metrics, "publisher_for", lambda *a, **k: _Pub())
    monkeypatch.setattr(metrics, "_linked_platforms", lambda *a, **k: {"linkedin"})

    scoped = await metrics.collect_reported_posts(None, _Proj())
    assert [r.title for _, r in scoped.rows] == ["Ours"]

    monkeypatch.setattr(metrics, "_linked_platforms", lambda *a, **k: set())
    unscoped = await metrics.collect_reported_posts(None, _Proj())
    assert len(unscoped.rows) == 2  # nothing linked: show all, as the tab does


async def test_the_fan_out_asks_only_the_schedulers_it_is_handed(monkeypatch):
    """The Analytics tab narrows the read to the schedulers the project uses:
    a stale key at one the project never posts through must not be asked."""
    from dataclasses import dataclass

    import service.publishers.metrics as metrics

    @dataclass(frozen=True)
    class _Spec:
        id: str
        label: str = ""

    asked: list[str] = []

    class _Pub:
        def __init__(self, sid):
            self.sid = sid

        async def __aenter__(self):
            asked.append(self.sid)
            return self

        async def __aexit__(self, *_a):
            return False

        async def reported_posts(self, *, refresh=False):
            return []

    class _Proj:
        id = uuid.uuid4()
        user_id = uuid.uuid4()

    monkeypatch.setattr(metrics, "connected_specs", lambda *a, **k: [_Spec("zernio"), _Spec("post_bridge")])
    monkeypatch.setattr(metrics, "publisher_for", lambda _uid, sid, _db: _Pub(sid))
    monkeypatch.setattr(metrics, "_linked_platforms", lambda *a, **k: set())

    result = await metrics.collect_reported_posts(None, _Proj(), specs=[_Spec("zernio")])
    assert asked == ["zernio"] and not result.failures
    asked.clear()
    await metrics.collect_reported_posts(None, _Proj())
    assert asked == ["zernio", "post_bridge"]   # unnarrowed: every connected one
