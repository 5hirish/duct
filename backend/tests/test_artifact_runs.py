"""A run of an artifact: the shelf, the contract, the run, storage, the route (#645).

What these pin, in the order a run comes to exist:

  * **The backend's copy is the folders.** ``agents/artifacts/_bundle.py`` is
    generated from ``app/src/artifacts/``; it carries each manifest, schema,
    sample and skill exactly as the folder has them.
  * **Two validators, one verdict.** The app checks a run with its own small
    validator and the backend with ``jsonschema``. Each folder's
    ``tests/checks.json`` says which fixture runs are valid, and the backend
    reaches the same answer for every one.
  * **What cannot be drawn is taken out on the record; what is wrong goes
    back once.** An unknown field and a list past its limit are removed with
    a note. A missing or mistyped field is a problem for one repair turn, and
    a run that still fails is not stored.
  * **The layout is not the model's.** The system prompt for a run carries no
    schema and no artifact; both ride in the user turn.
  * **Old reports still open.** A run is stored in the template's own group,
    and the row says which shape it is.

Fake chat model throughout: no API key, no network.
"""

from __future__ import annotations

import asyncio
import copy
import hashlib
import json
import pathlib
import uuid

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlmodel import select

import routes.content_reports as reports_routes
import service.auth as auth_service
import service.artifact_store as store
from agents.artifacts import ARTIFACTS, SKILLS, artifact, check_run, fit_run, skill, skill_for, skill_index_block
from agents.core.events import AgentEvent
from agents.insights.artifact_run import ARTIFACT_KIND, parse_run, run_artifact_version, run_source_text
from agents.insights.data_tools import build_skill_tools_lc
from agents.insights.prompts.autonomous import (
    DELIVERABLE_BRIEF,
    DELIVERABLE_RUN,
    artifact_plan_block,
    build_insights_system_prompt,
    build_insights_user_prompt,
)
from agents.insights.report_templates import SOURCES, STATUS_READY, TEMPLATES, SourceState, template
from agents.insights.v1.runner import RUN_REPAIR_TURNS, AutonomousInsightsRunner
from agents.registry import AgentType
from db.session import get_session as get_session_dep
from models.artifact import Artifact
from tests.fakes import fake_llm as _fake
from tests.test_artifact_store import (  # noqa: F401
    db,
    engine,
    local_storage,
    owner,
    project,
    store_db,
)
from utils.dates import utcnow

FOLDERS = pathlib.Path(__file__).resolve().parents[2] / "app" / "src" / "artifacts"
SEARCH = "duct/artifacts/search-growth"
SAMPLE = ARTIFACTS[SEARCH]["sample"]
SCHEMA = ARTIFACTS[SEARCH]["schema"]
RUNNER = AutonomousInsightsRunner(api_key="unused-no-network")
PLAN = "<artifact_plan>x</artifact_plan>"


def _folders() -> list[pathlib.Path]:
    return sorted(p.parent for p in FOLDERS.glob("*/artifact.json"))


def _run(payload: dict, *, title: str = "") -> str:
    front = f"---\ntitle: {title}\nformat: run\n---\n" if title else ""
    return f"<duct_artifact>\n{front}{json.dumps(payload)}\n</duct_artifact>"


def _changed(**fields) -> dict:
    return {**copy.deepcopy(SAMPLE), **fields}


# ---------------------------------------------------------------------------
# The shelf
# ---------------------------------------------------------------------------

def test_the_backends_copy_is_every_folder_as_it_is_on_disk():
    folders = _folders()
    assert folders, "app/src/artifacts has no artifact"
    for folder in folders:
        manifest = json.loads((folder / "artifact.json").read_text())
        built = ARTIFACTS[manifest["id"]]
        assert built["manifest"] == manifest
        assert built["schema"] == json.loads((folder / manifest["app"]["data"]).read_text())
        assert built["sample"] == json.loads((folder / manifest["sample"]).read_text())
        # The same hashes the folder's lock holds: every file, not the three above.
        on_disk = {
            str(p.relative_to(folder)).replace("\\", "/"): hashlib.sha256(p.read_bytes()).hexdigest()
            for p in sorted(folder.rglob("*")) if p.is_file() and p.name != "artifact.lock.json"
        }
        assert built["files"] == on_disk, f"{folder.name}: run `npm --prefix app run artifacts:build`"
    assert len(ARTIFACTS) == len(folders)


def test_both_validators_reach_the_same_verdict_on_every_fixture_run():
    for folder in _folders():
        manifest = json.loads((folder / "artifact.json").read_text())
        schema = ARTIFACTS[manifest["id"]]["schema"]
        checks = json.loads((folder / "tests" / "checks.json").read_text())
        assert checks
        for check in checks:
            run = json.loads((folder / check["run"]).read_text())
            valid = check_run(schema, run) == []
            assert valid is check.get("valid", True), f"{folder.name}/{check['run']}"


def test_a_skill_travels_with_its_artifact_word_for_word():
    name = skill_for(SEARCH)
    assert name == "fill-search-growth"
    found = skill(name)
    on_disk = (FOLDERS / "search-growth" / "skills" / name / "SKILL.md").read_text()
    assert found["files"]["SKILL.md"] == on_disk
    assert found["artifact"] == SEARCH
    # The index is one line a skill: the name and what it is for, no body.
    assert skill_index_block().count("\n") == len(SKILLS) - 1
    assert "# Filling" not in skill_index_block()
    assert skill("no-such-skill") is None


def test_the_fill_skill_names_only_fields_the_schema_has():
    """The skill is written against this schema. A field it tells the model
    to write that the schema does not name would be taken out of every run."""
    body = skill("fill-search-growth")["files"]["SKILL.md"]
    for field in ("window", "connected", "verdict", "headline", "queries", "pages", "clicks", "rankings",
                  "signals", "actions", "sources", "could_not_check", "method_note"):
        assert f"`{field}" in body, field
        assert field in SCHEMA["properties"], field
    assert "previous" in SCHEMA["$defs"]["moved_queries"]["properties"]["rows"]["items"]["properties"]
    assert "`previous`" in body


# ---------------------------------------------------------------------------
# The contract
# ---------------------------------------------------------------------------

def test_the_sample_run_fits_its_own_schema():
    assert check_run(SCHEMA, SAMPLE) == []
    parsed = parse_run(_run(SAMPLE), SEARCH)
    assert parsed.ok and parsed.adjusted == []
    assert parsed.title == SAMPLE["title"]


def test_what_the_layout_cannot_draw_is_taken_out_and_noted_not_sent_back():
    run = _changed(chart_type="bar", signals=SAMPLE["signals"] * 4)
    run["queries"]["rows"][0]["trend"] = "up"
    before = copy.deepcopy(run)

    fitted, notes = fit_run(SCHEMA, run)

    assert run == before, "the caller's run is not changed in place"
    assert "chart_type" not in fitted and "trend" not in fitted["queries"]["rows"][0]
    assert len(fitted["signals"]) == SCHEMA["properties"]["signals"]["maxItems"]
    assert notes == [
        "/chart_type: not a field of this report, left out",
        "/queries/rows/0/trend: not a field of this report, left out",
        f"/signals: {len(run['signals'])} items, the first {len(fitted['signals'])} kept",
    ]
    assert check_run(SCHEMA, fitted) == []
    parsed = parse_run(_run(run), SEARCH)
    assert parsed.ok and parsed.adjusted == notes


def test_what_is_wrong_comes_back_as_where_and_what():
    run = _changed()
    del run["verdict"]
    run["queries"]["rows"][0]["ctr"] = 4.2            # a percentage where a fraction goes
    run["queries"]["rows"][1]["clicks"] = "268"       # text where a number goes
    run["headline"] = []

    parsed = parse_run(_run(run), SEARCH)

    assert not parsed.ok and parsed.run is None
    joined = "\n".join(parsed.problems)
    assert "/: 'verdict' is a required property" in joined
    assert "/queries/rows/0/ctr: 4.2 is greater than the maximum of 1" in joined
    assert "/queries/rows/1/clicks: '268' is not of type 'number'" in joined
    assert "/headline:" in joined


@pytest.mark.parametrize("raw, problem", [
    ("", "the payload is empty"),
    ("<duct_artifact>\nnot json\n</duct_artifact>", "not valid JSON"),
    ("<duct_artifact>\n[1, 2]\n</duct_artifact>", "the payload must be a JSON object"),
])
def test_a_payload_that_is_not_a_run_is_a_problem_never_a_crash(raw, problem):
    parsed = parse_run(raw, SEARCH)
    assert not parsed.ok
    assert problem in parsed.problems[0]


def test_a_run_of_an_artifact_duct_does_not_ship_is_refused():
    assert artifact("duct/artifacts/not-yet") is None
    assert parse_run(_run(SAMPLE), "duct/artifacts/not-yet").problems == ["no artifact named 'duct/artifacts/not-yet'"]


def test_a_part_no_source_could_fill_is_null_and_still_a_valid_run():
    run = _changed(clicks=None, queries=None, pages=None, rankings=None, signals=[], actions=[])
    assert check_run(SCHEMA, run) == []


# ---------------------------------------------------------------------------
# The prompt
# ---------------------------------------------------------------------------

def test_a_run_is_a_second_fixed_prefix_with_no_artifact_in_it():
    run = build_insights_system_prompt(deliverable=DELIVERABLE_RUN)
    brief = build_insights_system_prompt(deliverable=DELIVERABLE_BRIEF)

    assert "Filling an artifact" in run and "Writing the brief" not in run
    assert "Filling an artifact" not in brief and "ReadSkill" not in brief
    assert run == build_insights_system_prompt(deliverable=DELIVERABLE_RUN)
    # The block contract is gone (#646): no report is written as blocks.
    assert "kpi_strip" not in run and "block_type" not in run
    # The skill index is the same for every customer and names every growth
    # report's skill; the schema and the artifact's name are per run and stay out.
    for name in ("fill-search-growth", "fill-growth-overview", "fill-social-posts", "fill-product-growth"):
        assert f"`{name}`" in run
    assert "moved_queries" not in run and SEARCH + ", version" not in run


def test_the_artifact_plan_carries_the_schema_the_skill_and_the_sources():
    tmpl = template("seo")
    chosen = [SourceState(SOURCES["gsc"], STATUS_READY, "example.com"), SourceState(SOURCES["openseo"], STATUS_READY, "OpenSEO")]
    block = artifact_plan_block(tmpl, chosen, date_from="2026-10-01", date_to="2026-10-30")

    assert block.startswith("<artifact_plan>")
    assert f"({SEARCH}, version {ARTIFACTS[SEARCH]['manifest']['version']})" in block
    assert 'read "fill-search-growth" with ReadSkill' in block
    assert "- gsc: Search Console (example.com)" in block
    assert 'CallConnectedTool on the "openseo" server' in block
    schema = json.loads(block.split("The run must fit it:\n")[1].split("\n</artifact_plan>")[0])
    assert schema == SCHEMA

    turn = build_insights_user_prompt(prompt="write it", artifact_plan=block)
    assert "<artifact_plan>" in turn and "<report_plan>" not in turn


def test_every_template_is_an_artifact_with_a_skill_to_fill_it():
    assert {t.id: t.artifact_id for t in TEMPLATES.values()} == {
        "growth_overview": "duct/artifacts/growth-overview",
        "seo": SEARCH,
        "social": "duct/artifacts/social-posts",
        "product": "duct/artifacts/product-growth",
    }
    for tmpl in TEMPLATES.values():
        assert artifact(tmpl.artifact_id) is not None, tmpl.id
        assert skill_for(tmpl.artifact_id), tmpl.id
        assert tmpl.as_dict()["artifact"] == tmpl.artifact_id
        assert not hasattr(tmpl, "blocks")


@pytest.mark.parametrize("template_id", sorted(TEMPLATES))
def test_each_templates_plan_carries_its_own_artifacts_schema(template_id):
    tmpl = template(template_id)
    chosen = [SourceState(SOURCES[s], STATUS_READY, "") for s in tmpl.sources[:2]]
    block = artifact_plan_block(tmpl, chosen, date_from="2026-10-01", date_to="2026-10-30")
    schema = json.loads(block.split("The run must fit it:\n")[1].split("\n</artifact_plan>")[0])
    assert schema == ARTIFACTS[tmpl.artifact_id]["schema"]
    assert f'read "{skill_for(tmpl.artifact_id)}" with ReadSkill' in block


def test_every_growth_report_shares_the_parts_home_and_a_refresh_read():
    """Home's tile reads `headline` from any of them, and a refresh compares
    two runs field for field: the shared parts are the same shape in all four."""
    ids = [t.artifact_id for t in TEMPLATES.values()]
    for part in ("headline", "signals", "actions", "sources", "could_not_check", "window", "verdict"):
        shapes = {json.dumps(ARTIFACTS[i]["schema"]["properties"][part], sort_keys=True) for i in ids}
        assert len(shapes) == 1, part
    for name in ("kpi", "signal", "action", "source"):
        assert len({json.dumps(ARTIFACTS[i]["schema"]["$defs"][name], sort_keys=True) for i in ids}) == 1, name


# ---------------------------------------------------------------------------
# The skill tool
# ---------------------------------------------------------------------------

async def test_read_skill_returns_the_body_and_says_what_exists_when_asked_for_something_else():
    (tool,) = build_skill_tools_lc()
    assert tool.name == "ReadSkill"

    body = await tool.ainvoke({"name": "fill-search-growth"})
    assert body.startswith("---\nname: fill-search-growth")

    missing = json.loads(await tool.ainvoke({"name": "fill-weather"}))
    assert missing == {"status": "no_skill", "name": "fill-weather", "available": sorted(SKILLS)}
    assert len(SKILLS) == 4
    no_file = json.loads(await tool.ainvoke({"name": "fill-search-growth", "file": "../../config.py"}))
    assert no_file["status"] == "no_file" and no_file["available"] == ["SKILL.md"]


def test_the_skill_tool_is_mounted_for_a_run_and_for_nothing_else():
    def names(deliverable):
        agent = RUNNER.build_agent(llm=_fake("ok"), interactive=False, execute=False, deliverable=deliverable)
        return {t.name for t in agent.nodes["tools"].bound.tools_by_name.values()}

    assert "ReadSkill" in names(DELIVERABLE_RUN)
    assert "ReadSkill" not in names(DELIVERABLE_BRIEF)


# ---------------------------------------------------------------------------
# The run
# ---------------------------------------------------------------------------

async def test_the_run_is_emitted_with_the_artifact_it_fills(emitted):
    result = await RUNNER.run_report(
        emitted, llm=_fake(f"Clicks up a third.\n{_run(SAMPLE)}"),
        prompt="write it", artifact_plan=PLAN, template="seo", artifact_id=SEARCH,
    )

    versions = [e for e in emitted.events if e["event"] == AgentEvent.ARTIFACT_VERSION]
    assert len(versions) == 1
    payload = versions[0]["payload"]
    assert payload["format"] == "run" and payload["artifact_id"] == SEARCH and payload["template"] == "seo"
    assert payload["run"] == SAMPLE and "report" not in payload
    assert result.report == SAMPLE and not result.repaired and result.adjusted == []


async def test_a_run_that_breaks_its_schema_gets_one_repair_turn_with_the_exact_errors(emitted, monkeypatch):
    import agents.insights.v1.runner as runner_module

    said: list[str] = []
    real = runner_module._repair_prompt
    monkeypatch.setattr(runner_module, "_repair_prompt", lambda problems, **k: said.append(real(problems, **k)) or said[-1])
    wrong = _changed()
    wrong["queries"]["rows"][0]["ctr"] = 4.2

    result = await RUNNER.run_report(
        emitted, llm=_fake(_run(wrong), _run(SAMPLE)),
        prompt="write it", artifact_plan=PLAN, template="seo", artifact_id=SEARCH,
    )

    assert result.report == SAMPLE and result.repaired
    assert len(said) == 1
    assert "/queries/rows/0/ctr: 4.2 is greater than the maximum of 1" in said[0]
    assert "`format: run`" in said[0]
    assert len([e for e in emitted.events if e["event"] == AgentEvent.ARTIFACT_VERSION]) == 1


async def test_a_run_that_fails_twice_is_not_stored(emitted):
    wrong = _changed()
    del wrong["could_not_check"]

    result = await RUNNER.run_report(
        emitted, llm=_fake(_run(wrong), _run(wrong), _run(SAMPLE)),
        prompt="write it", artifact_plan=PLAN, template="seo", artifact_id=SEARCH,
    )

    assert RUN_REPAIR_TURNS == 1
    assert result.report is None
    assert result.problems == ["/: 'could_not_check' is a required property"]
    assert not [e for e in emitted.events if e["event"] == AgentEvent.ARTIFACT_VERSION]
    assert emitted.events[-1]["event"] == AgentEvent.PIPELINE_FINISHED


async def test_what_was_taken_out_rides_with_the_run(emitted):
    result = await RUNNER.run_report(
        emitted, llm=_fake(_run(_changed(chart_type="bar"))),
        prompt="write it", artifact_plan=PLAN, template="seo", artifact_id=SEARCH,
    )

    (version,) = [e for e in emitted.events if e["event"] == AgentEvent.ARTIFACT_VERSION]
    assert version["payload"]["adjusted"] == ["/chart_type: not a field of this report, left out"]
    assert result.adjusted == version["payload"]["adjusted"] and not result.repaired


# ---------------------------------------------------------------------------
# Storage
# ---------------------------------------------------------------------------

async def test_a_run_persists_with_its_artifacts_id_and_version(local_storage, store_db, project, owner, db):  # noqa: F811
    persister = store.ArtifactPersister(
        project_id=project.id, user_id=owner.id, agent_type=str(AgentType.INSIGHTS),
        kind=ARTIFACT_KIND, adapt=run_artifact_version,
    )
    wrapped = persister.wrap_emit(lambda body: asyncio.sleep(0))
    await wrapped({
        "event": AgentEvent.ARTIFACT_VERSION, "version_id": 1, "label": "Report",
        "payload": {"title": SAMPLE["title"], "format": "run", "template": "seo", "artifact_id": SEARCH,
                    "run": SAMPLE, "adjusted": ["/chart_type: not a field of this report, left out"]},
    })
    await asyncio.sleep(0)

    row = db.exec(select(Artifact)).one()
    assert row.kind == ARTIFACT_KIND
    assert row.content_type == store.ARTIFACT_RUN_JSON
    # The slug a growth report of this template already had: a refresh after
    # the change is the next version of the same thing.
    assert row.slug == "growth-report-seo"
    assert row.structured_json == SAMPLE
    assert row.meta["artifact_id"] == SEARCH
    assert row.meta["artifact_version"] == ARTIFACTS[SEARCH]["manifest"]["version"]
    assert row.meta["template"] == "seo"
    assert (row.meta["date_from"], row.meta["date_to"]) == (SAMPLE["window"]["from"], SAMPLE["window"]["to"])
    assert row.meta["adjusted"] == ["/chart_type: not a field of this report, left out"]
    assert check_run(ARTIFACTS[row.meta["artifact_id"]]["schema"], row.structured_json) == []


def test_the_store_refuses_a_run_that_does_not_fit_what_it_claims_to_fill():
    wrong = _changed()
    del wrong["verdict"]
    with pytest.raises(ValueError, match="does not fit"):
        run_artifact_version({"payload": {"artifact_id": SEARCH, "run": wrong}})
    with pytest.raises(ValueError, match="not a run of an artifact"):
        run_artifact_version({"payload": {"artifact_id": "duct/artifacts/not-yet", "run": SAMPLE}})


def test_the_summariser_reads_the_words_and_the_numbers_beside_them_never_the_rows():
    text = run_source_text(SAMPLE)
    assert SAMPLE["verdict"] in text
    assert f"- {SAMPLE['headline'][0]['label']}: {SAMPLE['headline'][0]['value']}" in text
    assert "## What could not be checked" in text
    assert SAMPLE["queries"]["rows"][0]["query"] not in text
    assert run_source_text({}).startswith("\nWINDOW:")


# ---------------------------------------------------------------------------
# The route
# ---------------------------------------------------------------------------

def _client(session, user):
    app = FastAPI()
    app.include_router(reports_routes.router, prefix="/api")
    app.dependency_overrides[get_session_dep] = lambda: session
    app.dependency_overrides[auth_service.get_user_provider_keys] = lambda: {}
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


def _stored_run(session, proj, user):
    version = run_artifact_version({"version_id": 1, "payload": {"artifact_id": SEARCH, "template": "seo", "run": SAMPLE}})
    row = Artifact(
        group_id=uuid.uuid4(), version=1, project_id=proj.id, user_id=user.id,
        agent_type=str(AgentType.INSIGHTS), kind=ARTIFACT_KIND, content_type=version.content_type,
        title=version.title, structured_json=version.structured_json, meta=version.meta, created_at=utcnow(),
    )
    session.add(row)
    session.commit()
    return row


def test_get_says_which_artifact_a_report_is_a_run_of(db, project, owner, no_sources):  # noqa: F811
    _stored_run(db, project, owner)
    body = _client(db, owner).get(f"/api/content/analytics/report?project_id={project.id}&template=seo").json()

    assert body["template"]["artifact"] == SEARCH
    assert body["report"]["artifact"] == SEARCH
    assert body["report"]["artifact_version"] == ARTIFACTS[SEARCH]["manifest"]["version"]
    assert body["report"]["content_type"] == store.ARTIFACT_RUN_JSON
    assert body["report"]["report"]["headline"][0]["label"] == SAMPLE["headline"][0]["label"]


def test_a_report_written_before_the_change_still_answers_as_the_old_shape(db, project, owner, no_sources):  # noqa: F811
    old = {"title": "Search in October", "verdict": "Clicks rose.", "blocks": []}
    db.add(Artifact(
        group_id=uuid.uuid4(), version=1, project_id=project.id, user_id=owner.id,
        agent_type=str(AgentType.INSIGHTS), kind=ARTIFACT_KIND, content_type=store.GROWTH_REPORT_JSON,
        title=old["title"], structured_json=old, meta={"template": "seo"}, created_at=utcnow(),
    ))
    db.commit()

    body = _client(db, owner).get(f"/api/content/analytics/report?project_id={project.id}&template=seo").json()

    assert body["report"]["artifact"] == ""
    assert body["report"]["content_type"] == store.GROWTH_REPORT_JSON
    assert body["report"]["report"]["blocks"] == []


def test_a_run_that_failed_leaves_the_last_good_report_and_says_why(db, project, owner, no_sources):  # noqa: F811
    good = _stored_run(db, project, owner)
    failed = reports_routes._Run(started_at="2026-12-01T09:00:00+00:00", sources=["gsc"], task=object(), finished=True)
    failed.error = {
        "code": reports_routes.REPORT_INVALID, "retryable": True,
        "error": "The agent could not write a report the tab can draw. Try again.",
        "problems": ["/: 'could_not_check' is a required property"],
    }
    reports_routes._runs[(project.id, "seo")] = failed

    body = _client(db, owner).get(f"/api/content/analytics/report?project_id={project.id}&template=seo").json()

    assert body["report"]["artifact_id"] == str(good.id)
    assert body["error"]["code"] == "report_invalid"
    assert body["error"]["problems"] == ["/: 'could_not_check' is a required property"]


async def test_a_report_run_records_what_it_spent_and_reports_it(monkeypatch, db, project, owner, no_sources):  # noqa: F811
    """A report run was the one model run that recorded nothing. It now goes
    through the same usage seam as a chat, and its tokens go out with the
    event that says how the run ended, so one template can be compared with
    another and a template with itself after a change."""
    import agents.insights.setup as setup
    import agents.insights.v1.runner as runner_module
    import service.usage as usage
    from agents.insights.v1.runner import ReportResult

    asked: dict = {}
    recorded: list[dict] = []
    captured: list[tuple[str, dict]] = []

    class _Runner:
        def __init__(self, **_k):
            pass

        async def run_report(self, emit, **kwargs):
            asked.update(kwargs)
            for tokens in ({"input_tokens": 9000, "output_tokens": 400}, {"input_tokens": 12000, "output_tokens": 2600}):
                await emit({"event": AgentEvent.TOKEN_USAGE, "model": "fake", **tokens})
            return ReportResult(report=SAMPLE, versions=1, adjusted=["/x: not a field of this report, left out"])

    class _Run:
        project_id = project.id
        provider = model = api_key = summary_key = verify_provider = verify_model = verify_api_key = None

    async def _no_memory(*_a, **_k):
        return ""

    monkeypatch.setattr(runner_module, "AutonomousInsightsRunner", _Runner)
    monkeypatch.setattr(setup, "memory_blocks", _no_memory)
    monkeypatch.setattr(setup, "data_sources_block", lambda *a, **k: "")
    monkeypatch.setattr(reports_routes, "_user_context", lambda _user_id: "")
    monkeypatch.setattr(reports_routes, "db_session", lambda: iter([db]))
    monkeypatch.setattr(usage, "record_usage_event", lambda body, **k: recorded.append({**body, **k}))
    monkeypatch.setattr(reports_routes, "capture_event", lambda name, props: captured.append((name, props)))

    entry = reports_routes._Run(started_at="2026-12-01T09:00:00+00:00", sources=["gsc"])
    await reports_routes._generate(
        entry, run=_Run(), user_id=owner.id, user_keys={}, proj_id=project.id, tmpl=template("seo"),
        chosen=[SourceState(SOURCES["gsc"], STATUS_READY, "example.com")], group_id=None, start_version=0,
    )

    assert entry.error is None
    # The run was asked to fill the artifact, with its plan and not a block plan.
    assert asked["artifact_id"] == SEARCH and asked["template"] == "seo"
    assert asked["artifact_plan"].startswith("<artifact_plan>")
    assert [r["output_tokens"] for r in recorded] == [400, 2600]
    assert {r["agent_type"] for r in recorded} == {str(AgentType.INSIGHTS)} and recorded[0]["project_id"] == project.id
    (name, props), = captured
    assert name == "analytics_report_generated"
    assert props["artifact"] == SEARCH and props["ok"] is True and props["adjusted"] == 1
    assert (props["input_tokens"], props["output_tokens"], props["calls"]) == (21000, 3000, 2)
