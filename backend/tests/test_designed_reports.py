"""A report the agent designs (agents/artifacts/runtime.py, BuildReport).

What must hold: the agent writes sections and data, never a layout or a
schema; what Duct builds names only blocks the app draws and keywords the
app's validator enforces; bad data is refused with paths the model can act
on and nothing is stored; a good report is a run row the app can draw, and a
revision is the next version of the same report.
"""

from __future__ import annotations

import json
import re
import uuid
from pathlib import Path

import pytest
from sqlmodel import Session, select

import service.artifact_store as store
from agents.artifacts.runtime import (
    CATALOGUE,
    RUNTIME_ARTIFACT_ID,
    RUNTIME_KIND,
    build_report,
    check_sections,
)
from agents.insights.report_tools import BUILD_REPORT_TOOL, build_report_tools_lc
from models.artifact import Artifact
from models.auth import User
from models.membership import ProjectMember
from models.project import Project
from service.membership import ROLE_OWNER
from tests.conftest import make_sqlite_engine

APP = Path(__file__).resolve().parents[2] / "app" / "src"

SECTIONS = [
    {"id": "spend", "block": "KpiStrip", "title": "Google Ads, November"},
    {"id": "cost_per_trial", "block": "Chart", "title": "Cost per trial, by week"},
    {
        "id": "campaigns",
        "block": "Table",
        "title": "Campaigns",
        "columns": [
            {"field": "name", "title": "Campaign"},
            {"field": "cost", "title": "Cost", "format": "number"},
            {"field": "cost", "against": "previous", "title": "Change", "format": "change"},
        ],
    },
    {"id": "next", "block": "ActionList", "title": "What to do"},
]

RUN = {
    "title": "When to stop Google Ads",
    "window": {"from": "2026-11-01", "to": "2026-11-30"},
    "verdict": "Pause the brand campaign: it buys trials you already get from search.",
    "spend": {"items": [{"label": "Spend", "value": "$1,512"}, {"label": "Trials", "value": "14", "delta": "-3"}]},
    "cost_per_trial": {"unit": "$", "points": [{"date": "2026-11-03", "value": 92}, {"date": "2026-11-10", "value": 131}]},
    "campaigns": {"rows": [{"name": "Brand", "cost": 902, "previous": 640}, {"name": "Generic", "cost": 610, "previous": None}]},
    "next": {"items": [{"title": "Pause Brand for two weeks", "check": "Organic trials hold at 10 a week"}]},
    "sources": [{"id": "google_ads", "status": "read", "window": "Nov 1 to Nov 30"}],
}


# ---------------------------------------------------------------------------
# What Duct builds from the sections
# ---------------------------------------------------------------------------

def _app_blocks() -> set[str]:
    source = (APP / "components/artifacts/host/ArtifactView.jsx").read_text()
    body = re.search(r"const BLOCKS = \{([^}]*)\}", source).group(1)
    return {part.split(":")[0].strip() for part in body.split(",") if part.strip()}


def _app_schema_keywords() -> set[str]:
    source = (APP / "lib/artifactFormat.js").read_text()
    body = re.search(r"export const SCHEMA_KEYWORDS = \[(.*?)\];", source, re.DOTALL).group(1)
    return set(re.findall(r'"([^"]+)"', body))


def _keys(node, out: set[str]) -> set[str]:
    if isinstance(node, dict):
        for key, value in node.items():
            out.add(key)
            # Under `properties` and `$defs` the keys are names, not keywords.
            if key in ("properties", "$defs") and isinstance(value, dict):
                for sub in value.values():
                    _keys(sub, out)
            else:
                _keys(value, out)
    elif isinstance(node, list):
        for item in node:
            _keys(item, out)
    return out


def test_a_good_report_builds_a_layout_of_blocks_the_app_draws():
    built, problems = build_report("When to stop Google Ads", SECTIONS, RUN)
    assert problems == []
    drawn = _app_blocks() | {"Column"}
    assert {c["component"] for c in built["layout"]["components"]} <= drawn
    root = built["layout"]["components"][0]
    assert root["children"] == ["summary", "spend", "cost_per_trial", "campaigns", "next", "sources"]


def test_every_catalogue_block_is_one_the_app_draws():
    assert set(CATALOGUE) <= _app_blocks()


def test_the_derived_schema_uses_only_keywords_both_validators_enforce():
    built, _ = build_report("t", SECTIONS, RUN)
    assert _keys(built["schema"], set()) - _app_schema_keywords() == set()


def test_a_table_row_takes_the_fields_its_columns_name_and_nothing_else():
    built, _ = build_report("t", SECTIONS, {**RUN, "campaigns": {"rows": [{"name": "Brand", "cost": 1, "clicks": 9}]}})
    assert built["run"]["campaigns"]["rows"] == [{"name": "Brand", "cost": 1}]
    assert any("clicks" in note for note in built["adjusted"])


def test_bad_data_comes_back_as_paths_the_model_can_fix():
    bad = {**RUN, "spend": {"items": [{"label": "Spend", "value": 1512}]}}
    del bad["verdict"]
    built, problems = build_report("t", SECTIONS, bad)
    assert built is None
    assert any(p.startswith("run:") and "verdict" in p for p in problems)
    assert any(p.startswith("run/spend/items/0/value") for p in problems)


@pytest.mark.parametrize(
    ("section", "needle"),
    [
        ({"id": "verdict", "block": "KpiStrip", "title": "x"}, "every report has"),
        ({"id": "x", "block": "PieChart", "title": "x"}, "/block"),
        ({"id": "x", "block": "Overview", "title": "x"}, "/block"),  # the audit's, not offered
        ({"id": "Bad Id", "block": "KpiStrip", "title": "x"}, "/id"),
        ({"id": "x", "block": "Table", "title": "x"}, "columns"),
    ],
)
def test_a_section_duct_cannot_build_is_named(section, needle):
    assert any(needle in p for p in check_sections([section]))


def test_a_section_id_is_used_once():
    assert any("twice" in p for p in check_sections([SECTIONS[0], SECTIONS[0]]))


# ---------------------------------------------------------------------------
# BuildReport, against a real store
# ---------------------------------------------------------------------------

@pytest.fixture
def engine(monkeypatch):
    engine = make_sqlite_engine()

    def _fake_db():
        yield Session(engine)

    monkeypatch.setattr(store, "db_session", _fake_db)
    monkeypatch.setattr("db.session.get_session", _fake_db)
    return engine


@pytest.fixture
def project(engine):
    with Session(engine) as db:
        user = User(email="designed@example.com")
        db.add(user)
        db.commit()
        db.refresh(user)
        row = Project(user_id=user.id, name="Designed")
        db.add(row)
        db.commit()
        db.refresh(row)
        db.add(ProjectMember(project_id=row.id, user_id=user.id, role=ROLE_OWNER))
        db.commit()
        db.refresh(row)
        return row


def _tool(project, cards: list, built: list):
    async def on_artifact(card):
        cards.append(card)

    [tool] = build_report_tools_lc(
        project.id, user_id=project.user_id, conversation_id=uuid.uuid4(),
        on_artifact=on_artifact, on_built=built.append,
    )
    assert tool.name == BUILD_REPORT_TOOL
    return tool


def _rows(engine) -> list[Artifact]:
    with Session(engine) as db:
        return list(db.exec(select(Artifact).order_by(Artifact.version)))


async def test_a_refused_report_stores_nothing_and_a_fixed_one_is_a_run_the_app_draws(engine, project):
    cards: list = []
    built: list = []
    tool = _tool(project, cards, built)

    refused = await tool.ainvoke({"title": "t", "sections": SECTIONS, "run": {**RUN, "verdict": ""}})
    assert "not stored" in refused and "run/verdict" in refused
    assert _rows(engine) == [] and cards == []

    stored = json.loads(await tool.ainvoke({"title": "When to stop Google Ads", "sections": SECTIONS, "run": RUN}))
    [row] = _rows(engine)
    assert row.kind == RUNTIME_KIND
    assert row.content_type == store.ARTIFACT_RUN_JSON
    assert row.meta["artifact_id"] == RUNTIME_ARTIFACT_ID
    assert row.meta["layout"]["components"][0]["id"] == "root" and row.meta["schema"]["type"] == "object"
    assert row.structured_json["verdict"] == RUN["verdict"]
    assert stored["stored"]["artifact_id"] == str(row.id) and cards == [stored["stored"]]
    # The second call was the one that stored: the first-try rate counts it.
    assert built == [{"attempts": 2, "sections": 4, "blocks": ["ActionList", "Chart", "KpiStrip", "Table"], "version": 1}]


async def test_a_revision_is_the_next_version_of_the_same_report(engine, project):
    tool = _tool(project, [], [])
    first = json.loads(await tool.ainvoke({"title": "t", "sections": SECTIONS, "run": RUN}))["stored"]
    second = json.loads(await tool.ainvoke({
        "title": "t", "sections": SECTIONS[:2], "run": {**RUN, "verdict": "Pause it now."}, "report": first["artifact_id"],
    }))["stored"]
    assert second["group_id"] == first["group_id"] and second["version"] == 2
    latest = _rows(engine)[-1]
    assert [c["id"] for c in latest.meta["layout"]["components"]] == ["root", "summary", "spend", "cost_per_trial", "sources"]


async def test_only_a_designed_report_can_be_revised_this_way(engine, project):
    with Session(engine) as db:
        memo = store.create_artifact_group(
            db, project_id=project.id, user_id=project.user_id, agent_type="insights",
            kind="memo", content_type="text/markdown", title="A memo", content="# hi",
        )
    tool = _tool(project, [], [])
    out = await tool.ainvoke({"title": "t", "sections": SECTIONS, "run": RUN, "report": str(memo.id)})
    assert "not stored" in out and len(_rows(engine)) == 1


def test_no_project_means_no_tool():
    assert build_report_tools_lc(None) == []


# ---------------------------------------------------------------------------
# One report, two validators
# ---------------------------------------------------------------------------

FIXTURE = APP / "lib" / "__fixtures__" / "designed-report.json"


def test_the_app_fixture_is_what_duct_builds():
    """``app/src/lib/__tests__/designedReport.test.js`` runs the app's own
    validator over this file; it is only proof of agreement while it is what
    the builder writes today. Regenerate it from ``SECTIONS`` and ``RUN``."""
    stored = json.loads(FIXTURE.read_text())
    built, problems = build_report("When to stop Google Ads", stored["sections"], RUN)
    assert problems == [] and stored["sections"] == SECTIONS
    assert stored["meta"]["layout"] == built["layout"]
    assert stored["meta"]["schema"] == built["schema"]
    assert stored["run"] == built["run"]
