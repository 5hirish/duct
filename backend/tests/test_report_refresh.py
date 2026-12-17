"""A designed report, refreshed on a schedule (routes/schedule_jobs.insights_refresh_report).

What must hold: a refresh schedule can only name a report the agent designed
in the same project; a refresh keeps the report's sections and stores the
fresh run as the next version of the same report; a run that does not fit
stores nothing and says so; and the agent is told the sections, the window
and last week's verdict, never a skill that does not exist.
"""

from __future__ import annotations

import asyncio
import dataclasses
import json
import re
import uuid
from datetime import timedelta
from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlmodel import Session, select

import routes.schedule_jobs as jobs
import routes.schedules as schedule_routes  # bound before any test patches get_session
import service.artifact_store as store
from db.session import get_session as get_session_dep
from agents.artifacts.runtime import RUNTIME_KIND, ONE_OFF_SOURCES, build_report
from agents.insights.artifact_run import parse_designed_run
from agents.insights.prompts.autonomous import designed_plan_block
from models.artifact import Artifact
from models.auth import User
from models.membership import ProjectMember
from models.project import Project
from service import schedules as sched
from service.membership import ROLE_OWNER
from tests.conftest import make_sqlite_engine
from tests.test_designed_reports import APP, RUN, SECTIONS
from utils.dates import utcnow

TITLE = "When to stop Google Ads"


@pytest.fixture
def engine(monkeypatch):
    engine = make_sqlite_engine(drop_partial_indexes=True)

    def _fake_db():
        yield Session(engine)

    monkeypatch.setattr(store, "db_session", _fake_db)
    monkeypatch.setattr("db.session.get_session", _fake_db)
    return engine


@pytest.fixture
def project(engine):
    with Session(engine) as db:
        user = User(email="refresh@example.com")
        db.add(user)
        db.commit()
        db.refresh(user)
        row = Project(user_id=user.id, name="Refresh", slug="refresh")
        db.add(row)
        db.commit()
        db.refresh(row)
        db.add(ProjectMember(project_id=row.id, user_id=user.id, role=ROLE_OWNER))
        db.commit()
        db.refresh(row)
        return row


@pytest.fixture
def report(engine, project) -> Artifact:
    built, problems = build_report(TITLE, SECTIONS, RUN)
    assert problems == []
    with Session(engine) as db:
        return store.store_designed_report(
            db, project_id=project.id, user_id=project.user_id, agent_type="insights", title=TITLE, built=built,
        )


def _rows(engine) -> list[Artifact]:
    with Session(engine) as db:
        return list(db.exec(select(Artifact).order_by(Artifact.version)))


def _payload(run: dict) -> str:
    return f"<duct_artifact>\n---\ntitle: {run.get('title', '')}\nformat: run\n---\n{json.dumps(run)}\n</duct_artifact>"


# ---------------------------------------------------------------------------
# What the agent is held to, and told
# ---------------------------------------------------------------------------

def test_a_designed_report_keeps_its_sections_for_the_next_refresh(report):
    assert report.meta["sections"] == SECTIONS


def test_a_fresh_run_is_held_to_the_reports_own_sections():
    fresh = {**RUN, "window": {"from": "2026-11-24", "to": "2026-11-30"}, "verdict": "Brand still buys trials you get anyway."}
    parsed = parse_designed_run(_payload(fresh), title=TITLE, sections=SECTIONS)
    assert parsed.ok and parsed.run["verdict"] == fresh["verdict"]

    bad = {**fresh, "spend": {"items": [{"label": "Spend", "value": 1512}]}}
    del bad["verdict"]
    refused = parse_designed_run(_payload(bad), title=TITLE, sections=SECTIONS)
    assert not refused.ok
    assert any(p.startswith("run:") and "verdict" in p for p in refused.problems)
    assert any(p.startswith("run/spend/items/0/value") for p in refused.problems)
    assert parse_designed_run("<duct_artifact>not json</duct_artifact>", title=TITLE, sections=SECTIONS).problems[0].startswith("not valid JSON")


def test_the_plan_names_the_sections_the_window_and_last_weeks_verdict():
    built, _ = build_report(TITLE, SECTIONS, RUN)
    block = designed_plan_block(
        title=TITLE, sections=SECTIONS, schema=built["schema"], previous=built["run"],
        date_from="2026-11-24", date_to="2026-11-30",
    )
    assert block.startswith("<artifact_plan>")
    assert "Window: 2026-11-24 to 2026-11-30" in block
    assert "- campaigns (Table): Campaigns. Columns: name, cost, cost against previous" in block
    assert RUN["verdict"] in block and "It read: google_ads" in block
    assert "Do not call ReadSkill" in block
    assert json.dumps(built["schema"], separators=(",", ":"), ensure_ascii=False) in block


@pytest.mark.parametrize(
    ("meta", "days"),
    [
        ({"date_from": "2026-11-01", "date_to": "2026-11-30"}, 30),
        ({"date_from": "2026-01-01", "date_to": "2026-12-31"}, 90),
        ({"date_from": "2026-11-30", "date_to": "2026-11-01"}, 1),
        ({}, 7),
    ],
)
def test_a_refresh_reads_a_window_as_long_as_the_last_one(meta, days):
    assert jobs._window_days(meta) == days


# ---------------------------------------------------------------------------
# The job
# ---------------------------------------------------------------------------

def _claim(project, report_ref) -> sched.Claim:
    return sched.Claim(
        schedule_id=uuid.uuid4(), project_id=project.id, user_id=project.user_id,
        job=sched.JobKind.INSIGHTS_REFRESH_REPORT, config={"report": report_ref},
        occurrence=utcnow(), attempt=1, late=timedelta(0),
    )


@pytest.fixture
def unattended(monkeypatch):
    """Everything around the model, stood in for: the key, the memory, the
    source list, the profile. The runner is the test's own, below."""
    import agents.insights.setup as setup
    import routes.content_reports as content_reports

    run = SimpleNamespace(
        project_id=uuid.uuid4(), provider="anthropic", model="m", api_key="k", tier="",
        verify_provider=None, verify_model=None, verify_api_key="",
    )
    monkeypatch.setattr(setup, "resolve_run", lambda **kw: run)

    async def no_memory(*a, **kw):
        return ""

    monkeypatch.setattr(setup, "memory_blocks", no_memory)
    monkeypatch.setattr(setup, "data_sources_block", lambda *a, **kw: "")
    monkeypatch.setattr(content_reports, "_user_context", lambda user_id: "")
    return run


def _runner(monkeypatch, writes: list[dict], seen: dict):
    """A runner that writes each run in turn through the job's own parse, as
    the real one does, and emits only the one that fits."""
    import agents.insights.v1.runner as runner_mod

    class Runner:
        def __init__(self, **kw):
            pass

        async def run_report(self, emit, **kw):
            seen.update(kw)
            result = SimpleNamespace(report=None, problems=[], repaired=False, adjusted=[])
            for n, run in enumerate(writes):
                parsed = kw["parse"](_payload(run))
                result.repaired = n > 0
                if parsed.ok:
                    result.report = parsed.run
                    await emit({"event": "token_usage", "cost_usd": 0.02})
                    await emit({"event": "artifact_version", "payload": {"run": parsed.run}})
                    break
                result.problems = parsed.problems
            return result

    monkeypatch.setattr(runner_mod, "AutonomousInsightsRunner", Runner)


def test_a_refresh_stores_the_next_version_of_the_same_report(engine, project, report, unattended, monkeypatch):
    fresh = {**RUN, "window": {"from": "2026-11-01", "to": "2026-11-30"}, "verdict": "Pause Brand: still no lift."}
    seen: dict = {}
    _runner(monkeypatch, [{**fresh, "verdict": ""}, fresh], seen)
    result = asyncio.run(jobs.insights_refresh_report(_claim(project, str(report.group_id))))

    assert result.outcome == sched.Outcome.REFRESHED and result.cost_usd == pytest.approx(0.02)
    first, second = _rows(engine)
    assert second.group_id == first.group_id and second.version == 2
    assert second.structured_json["verdict"] == fresh["verdict"]
    assert second.meta["sections"] == SECTIONS and second.meta["layout"] == first.meta["layout"]
    assert result.detail == {"artifact_id": str(second.id), "version": 2}
    # The refresh starts where the report is, and is told what it holds.
    assert seen["start_version"] == 1 and "Do not call ReadSkill" in seen["artifact_plan"]
    assert seen["artifact_id"] == report.meta["artifact_id"]


def test_a_refresh_that_never_fits_stores_nothing(engine, project, report, unattended, monkeypatch):
    _runner(monkeypatch, [{**RUN, "verdict": ""}, {**RUN, "verdict": ""}], {})
    result = asyncio.run(jobs.insights_refresh_report(_claim(project, str(report.group_id))))
    assert (result.outcome, result.reason, result.retryable) == (sched.Outcome.FAILED, sched.Reason.REPORT_INVALID, True)
    assert len(_rows(engine)) == 1


def test_a_refresh_asked_to_use_the_best_model_runs_the_analysis_at_max(engine, project, report, unattended, monkeypatch):
    import agents.insights.setup as setup
    from agents.tiers import MAX_TIER

    asked: list[str] = []
    monkeypatch.setattr(setup, "resolve_run", lambda **kw: asked.append(kw.get("tier_override", "")) or unattended)
    _runner(monkeypatch, [RUN], {})
    for config in ({"report": str(report.group_id)}, {"report": str(report.group_id), "best_model": True}):
        claim = dataclasses.replace(_claim(project, ""), config=config)
        asyncio.run(jobs.insights_refresh_report(claim))
    assert asked == ["", MAX_TIER]


def test_a_deleted_report_needs_the_person(engine, project, unattended):
    result = asyncio.run(jobs.insights_refresh_report(_claim(project, str(uuid.uuid4()))))
    assert (result.outcome, result.reason) == (sched.Outcome.SKIPPED, sched.Reason.NO_REPORT)
    assert sched.Reason.NO_REPORT in sched.NEEDS_YOU
    assert sched.Outcome.REFRESHED in sched.SPENT


def test_the_refresh_is_a_job_the_loop_runs():
    assert jobs.JOBS[sched.JobKind.INSIGHTS_REFRESH_REPORT] is jobs.insights_refresh_report


# ---------------------------------------------------------------------------
# The route
# ---------------------------------------------------------------------------

def _client(engine, user_id):
    import service.auth as auth_service

    app = FastAPI()
    app.include_router(schedule_routes.router, prefix="/api/user/schedules")
    db = Session(engine)
    user = db.get(User, user_id)
    app.dependency_overrides[get_session_dep] = lambda: db
    app.dependency_overrides[auth_service.get_current_user] = lambda: user
    return TestClient(app, raise_server_exceptions=False)


def test_a_refresh_schedule_names_a_designed_report_in_this_project(engine, project, report):
    with Session(engine) as db:
        owner = db.get(User, project.user_id)
        memo = store.create_artifact_group(
            db, project_id=project.id, user_id=project.user_id, agent_type="insights",
            kind="memo", content_type="text/markdown", title="A memo", content="# hi",
        )
        other = Project(user_id=owner.id, name="Other", slug="other")
        db.add(other)
        db.commit()
        db.refresh(other)
        db.add(ProjectMember(project_id=other.id, user_id=owner.id, role=ROLE_OWNER))
        db.commit()
        other_id, memo_id = other.id, memo.id
    api = _client(engine, project.user_id)
    base = {"job": sched.JobKind.INSIGHTS_REFRESH_REPORT, "cadence": "weekly", "weekday": 0}

    # Any reference to the report is stored as its group, so a new version
    # never orphans the schedule.
    made = api.post("/api/user/schedules", json={**base, "project_id": str(project.id), "config": {"report": str(report.id)}})
    assert made.status_code == 201, made.text
    assert made.json()["config"] == {"report": str(report.group_id)}
    # The best model is asked for by name, and nothing else rides along.
    best = api.post("/api/user/schedules", json={**base, "project_id": str(project.id), "config": {"report": str(report.id), "best_model": True, "tier": "max"}})
    assert best.json()["config"] == {"report": str(report.group_id), "best_model": True}

    for ref, project_id in ((str(memo_id), project.id), (str(uuid.uuid4()), project.id), (str(report.id), other_id)):
        res = api.post("/api/user/schedules", json={**base, "project_id": str(project_id), "config": {"report": ref}})
        assert res.status_code == 422, (ref, res.text)


@pytest.mark.parametrize("meta, status", [
    ({"page": "<html>"}, 201), ({"app": {"entry": "App.jsx", "files": {"App.jsx": "x"}}}, 201),
    ({"page": "<html>", "artboard": "desktop"}, 422), ({}, 422),
])
def test_a_page_or_an_app_refreshes_weekly_and_a_designed_piece_does_not(engine, project, meta, status):
    with Session(engine) as db:
        row = Artifact(project_id=project.id, agent_type="insights", kind=RUNTIME_KIND, title=TITLE, group_id=uuid.uuid4(),
                       structured_json={"verdict": "v"}, meta=meta)
        db.add(row)
        db.commit()
        ref = str(row.id)
    res = _client(engine, project.user_id).post("/api/user/schedules", json={
        "job": sched.JobKind.INSIGHTS_REFRESH_REPORT, "cadence": "weekly", "weekday": 0,
        "project_id": str(project.id), "config": {"report": ref},
    })
    assert res.status_code == status, res.text


@pytest.mark.parametrize("read, refreshable", [
    (["file"], False), (["file", "web"], False), (["file", "ga4"], True), ([], True),
])
def test_a_report_with_nothing_to_read_again_cannot_be_scheduled(engine, project, read, refreshable):
    """Built from a file somebody attached once, it would fail every Monday."""
    run = {**RUN, "sources": [{"id": i, "status": "read"} for i in read] + [{"id": "stripe", "status": "failed"}]}
    built, problems = build_report(TITLE, SECTIONS, run)
    assert problems == []
    with Session(engine) as db:
        row = store.store_designed_report(
            db, project_id=project.id, user_id=project.user_id, agent_type="insights", title=TITLE, built=built,
        )
    res = _client(engine, project.user_id).post("/api/user/schedules", json={
        "job": sched.JobKind.INSIGHTS_REFRESH_REPORT, "cadence": "weekly", "weekday": 0,
        "project_id": str(project.id), "config": {"report": str(row.id)},
    })
    assert (res.status_code == 201) is refreshable, res.text

    plan = designed_plan_block(
        title=TITLE, sections=SECTIONS, schema=built["schema"], previous=built["run"],
        date_from="2026-11-24", date_to="2026-11-30",
    )
    assert ("cannot be read again" in plan) is ("file" in read)


def test_the_app_and_the_api_agree_on_what_cannot_be_read_again():
    source = (APP / "lib/designedReport.js").read_text()
    names = re.search(r"export const ONE_OFF_SOURCES = \[(.*?)\];", source).group(1)
    assert set(re.findall(r'"([^"]+)"', names)) == set(ONE_OFF_SOURCES)
