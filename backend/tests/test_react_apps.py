"""An app the agent builds (agents/artifacts/app.py, BuildReport's ``app``).

What must hold: an app is source and a run, stored as a ``react`` artifact
with a schema read off the run; one that loads anything, imports more than
React and its own files, reaches for storage or copies the run's figures is
refused with lines the model can act on, and nothing is stored; a refresh
keeps the source and writes only a new run; and the app's preview fixture is
what Duct builds.
"""

from __future__ import annotations

import json
import uuid
from pathlib import Path

import pytest
from sqlmodel import Session, select

import service.artifact_store as store
from agents.artifacts.runtime import RUNTIME_ARTIFACT_ID, build_app_report, is_app_report, is_page_report
from agents.insights.report_tools import build_report_tools_lc
from models.artifact import Artifact
from models.auth import User
from models.membership import ProjectMember
from models.project import Project
from service.membership import ROLE_OWNER
from tests.conftest import make_sqlite_engine

APP_SRC = Path(__file__).resolve().parents[2] / "app" / "src"

SOURCE = """import { useState } from "react";
import Bars from "./Bars";

export default function App({ data, host }) {
  const [band, setBand] = useState("all");
  const [all, setAll] = useState(false);
  const rows = data.queries.filter((q) => band === "all" || q.position > 10);
  const shown = rows.slice(0, all ? rows.length : 10);
  return (
    <main>
      <h1 data-role="verdict">{data.verdict}</h1>
      <button type="button" onClick={() => setBand(band === "all" ? "page2" : "all")}>Page 2 and on</button>
      <Bars rows={shown} locale={host.locale} />
      <button type="button" onClick={() => setAll(!all)}>Show all {rows.length}</button>
    </main>
  );
}
"""
BARS = "export default function Bars({ rows }) { return <ul>{rows.map((r) => <li key={r.query}>{r.query}</li>)}</ul>; }\n"
APP = {"entry": "App.jsx", "files": {"App.jsx": SOURCE, "Bars.jsx": BARS}}

RUN = {
    "title": "Search terms worth a post",
    "window": {"from": "2026-11-14", "to": "2026-12-11"},
    "verdict": "Eighteen search terms sit on page two: one post each",
    "queries": [
        {"query": "invoice checklist", "clicks": 128, "impressions": 8121, "position": 21.0},
        {"query": "solo budget app", "clicks": 967, "impressions": 15126, "position": 1.4},
    ],
    "sources": [{"id": "gsc", "status": "read"}],
}
MANIFEST = {"description": "Explore search terms by where they rank", "display": ["page"]}


def test_an_app_is_a_react_artifact_with_its_source_and_a_schema_read_off_its_run():
    built, problems = build_app_report("t", APP, RUN, manifest=MANIFEST, story=True)
    assert problems == []
    assert built["app"] == APP and built["layout"] is None and "page" not in built
    assert built["manifest"]["app"] == {
        "kind": "react", "source": "src/App.jsx", "runtime": "react@18", "entry": "index.html", "data": "data.schema.json",
    }
    assert built["manifest"]["id"] == RUNTIME_ARTIFACT_ID
    assert built["schema"]["properties"]["queries"]["items"]["required"] == ["query", "clicks", "impressions", "position"]
    assert is_app_report({"app": APP}) and not is_page_report({"app": APP}) and not is_app_report({"page": "<html>"})


@pytest.mark.parametrize(
    ("change", "needle"),
    [
        ({"App.jsx": SOURCE.replace("<main>", '<main><img src="https://example.com/x.png" />')}, "loads or calls something outside"),
        ({"App.jsx": SOURCE.replace("useState(\"all\")", "useState(() => fetch(\"/x\"))")}, "loads or calls something outside"),
        ({"App.jsx": 'import _ from "lodash";\n' + SOURCE}, "imports 'lodash'"),
        ({"App.jsx": SOURCE.replace('"./Bars"', '"./Chart"')}, "imports './Chart'"),
        ({"App.jsx": SOURCE.replace("useState(\"all\")", "useState(localStorage.band)")}, "localStorage is not there"),
        ({"App.jsx": SOURCE.replace("{data.verdict}", "15,126 impressions")}, "holds the run's figures (15,126)"),
        ({"App.jsx": SOURCE.replace("export default function App", "export function App")}, "export the app by default"),
        ({"../App.jsx": SOURCE}, "names like App.jsx"),
        ({"App.jsx": SOURCE.replace("rows.slice(0, all ? rows.length : 10)", "[...rows].slice()")}, "renders its rows with no limit"),
        ({"App.jsx": SOURCE.replace("rows.slice(0, all ? rows.length : 10)", "rows.slice(0, 30)")}, "opens on 30 rows; at most 10"),
        ({"App.jsx": SOURCE.replace("Show all {rows.length}</button>", 'Show all {rows.length}</button><button type="button" onClick={() => setAll(true)}>{all ? "✓" : "+"}</button>')}, "a button reads only"),
    ],
)
def test_an_app_that_breaks_the_sandbox_or_the_contract_is_refused(change, needle):
    files = {"Bars.jsx": BARS, **change}
    app = {"entry": "App.jsx" if "App.jsx" in files else "../App.jsx", "files": files}
    built, problems = build_app_report("t", app, RUN, manifest=MANIFEST, story=True)
    assert built is None
    assert any(needle in p for p in problems), problems


def test_only_an_import_statement_is_read_as_an_import():
    """A string that ends in "from " before a ternary's ' : ' was refused as an
    import of ' : ' in a paid run (2026-12-12)."""
    tricky = SOURCE.replace("{data.verdict}", '{band === "all" ? "Clicks from " : "Shown"}{data.verdict}')
    multi = 'import {\n  useState,\n} from "react";\nimport "./Bars";\n' + tricky.split("\n", 1)[1]
    for source in (tricky, multi):
        assert build_app_report("t", {**APP, "files": {**APP["files"], "App.jsx": source}}, RUN, story=True)[1] == []
    lazy = SOURCE.replace("useState(\"all\")", 'useState(() => import("chart.js"))')
    assert any("imports 'chart.js'" in p for p in build_app_report("t", {**APP, "files": {**APP["files"], "App.jsx": lazy}}, RUN)[1])


def test_a_button_named_by_a_value_or_a_label_is_not_a_symbol_button():
    from agents.artifacts.app import check_opening

    named = {"A.jsx": '<button aria-label={"Pick " + r.query} onClick={() => f(r)}>+</button>'
             '<button onClick={() => g()}>{b.label} ({counts[b.id]})</button><button>{c.label}{on ? " ↓" : ""}</button>'
             '<button onClick={() => setAll(true)}>Show all {n}</button>'}
    assert check_opening(named) == []


def test_an_app_reads_layout_constants_freely_but_not_the_runs_figures():
    """A threshold the person picks (position 10, 5,000 shown) is UI, not data."""
    tuned = SOURCE.replace("q.position > 10", "q.position > 10 && q.impressions >= 5000")
    assert build_app_report("t", {**APP, "files": {**APP["files"], "App.jsx": tuned}}, RUN, story=True)[1] == []


def test_an_apps_manifest_is_the_agents_words_and_duct_the_rest():
    _, problems = build_app_report("t", APP, RUN, manifest={"display": ["window"], "app": {"kind": "static"}})
    assert any("manifest: only description, display and capabilities" in p for p in problems)
    assert any("manifest/display" in p for p in problems)
    assert build_app_report("t", APP, RUN, manifest={"display": ["page", "tile"]})[1] == []


def test_a_refresh_keeps_the_app_and_holds_only_the_run_to_its_schema():
    from agents.insights.artifact_run import parse_designed_run

    built, _ = build_app_report("t", APP, RUN, manifest=MANIFEST)
    week = {**RUN, "verdict": "Twenty terms on page two now", "queries": [{"query": "tax tips", "clicks": 1, "impressions": 2, "position": None}]}
    again, problems = build_app_report("t", APP, week, schema=built["schema"])
    assert problems == [] and again["app"] == APP and again["run"]["queries"][0]["query"] == "tax tips"
    # A new key is a shape the stored app was never written for: left out, on the record.
    extra, _ = build_app_report("t", APP, {**week, "pages": []}, schema=built["schema"])
    assert "pages" not in extra["run"] and extra["adjusted"] == ["/pages: not a field of this report, left out"]
    raw = "<duct_artifact>\n" + json.dumps(week) + "\n</duct_artifact>"
    parsed = parse_designed_run(raw, title="t", sections=[], app=APP, schema=built["schema"])
    assert parsed.problems == [] and parsed.run["verdict"] == "Twenty terms on page two now"


def test_the_apps_preview_fixture_is_what_duct_builds_and_stores():
    """``app/src/app/preview/scenes.jsx`` draws it, and the app's vitest builds it."""
    row = json.loads((APP_SRC / "lib/__fixtures__/react-app.json").read_text())["row"]
    meta = row["meta"]
    built, problems = build_app_report(
        row["title"], meta["app"], row["structured_json"], manifest={"description": meta["manifest"]["description"], "display": ["page"]}, story=True,
    )
    assert problems == []
    assert built["schema"] == meta["schema"] and built["run"] == row["structured_json"]
    assert built["manifest"] == meta["manifest"] and built["app"] == meta["app"]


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
        user = User(email="apps@example.com")
        db.add(user)
        db.commit()
        db.refresh(user)
        row = Project(user_id=user.id, name="Apps")
        db.add(row)
        db.commit()
        db.refresh(row)
        db.add(ProjectMember(project_id=row.id, user_id=user.id, role=ROLE_OWNER))
        db.commit()
        db.refresh(row)
        return row


async def test_buildreport_stores_an_app_and_refuses_one_sent_with_a_page(engine, project):
    cards: list = []
    built: list = []

    async def on_artifact(card):
        cards.append(card)

    [tool] = build_report_tools_lc(project.id, user_id=project.user_id, conversation_id=uuid.uuid4(), on_artifact=on_artifact, on_built=built.append)

    both = await tool.ainvoke({"title": "t", "run": RUN, "app": APP, "page": "<!doctype html><html></html>"})
    assert "not stored" in both and "one of page, app or sections" in both
    bad = await tool.ainvoke({"title": "t", "run": RUN, "app": {**APP, "files": {"App.jsx": 'import x from "d3";\n' + SOURCE}}})
    assert "not stored" in bad and "imports 'd3'" in bad
    with Session(engine) as db:
        assert db.exec(select(Artifact)).all() == []

    stored = json.loads(await tool.ainvoke({"title": "t", "run": RUN, "app": APP, "manifest": MANIFEST}))
    assert stored["stored"]["version"] == 1 and cards
    with Session(engine) as db:
        [row] = db.exec(select(Artifact)).all()
    assert row.meta["app"] == APP and row.meta["manifest"]["app"]["kind"] == "react" and row.meta["layout"] is None
    assert "page" not in row.meta and row.structured_json["verdict"] == RUN["verdict"]
    assert built[-1]["kind"] == "app" and built[-1]["attempts"] == 3


async def test_a_refused_app_sent_with_odd_file_names_is_patched_by_the_names_it_was_refused_under(engine, project):
    """Gemini sent "App_jsx"; the check read it as App.jsx and refused it, and
    its edits to App.jsx found no such file (canvas eval, 2026-12-12)."""
    [tool] = build_report_tools_lc(project.id, user_id=project.user_id, conversation_id=uuid.uuid4())
    odd = {"entry": "App_jsx", "files": {"App_jsx": 'import x from "d3";\n' + SOURCE, "Bars_jsx": BARS}}
    refused = await tool.ainvoke({"title": "t", "run": RUN, "app": odd, "manifest": MANIFEST})
    assert "not stored" in refused and "imports 'd3'" in refused
    fixed = await tool.ainvoke({"title": "t", "run": RUN, "edits": [{"file": "App.jsx", "find": 'import x from "d3";\n', "replace": ""}]})
    assert json.loads(fixed)["stored"]["version"] == 1


async def test_an_app_under_apps_is_not_rewritten_from_a_chat(engine, project):
    """A listed app is the project's, and one Duct ships is every member's. A
    chat that names it (the chat beside an app is told its id) stores no next
    version, whole or as edits: that would replace it for everyone and, as
    edits, drop what it may call (#981; #982 gives the asker their own)."""
    from models.apps import SOURCE_DUCT
    from service.apps import list_app

    [tool] = build_report_tools_lc(project.id, user_id=project.user_id, conversation_id=uuid.uuid4())
    stored = json.loads(await tool.ainvoke({"title": "t", "run": RUN, "app": APP, "manifest": MANIFEST}))["stored"]
    with Session(engine) as db:
        group = db.exec(select(Artifact)).one().group_id
        list_app(db, project.id, group, source=SOURCE_DUCT)

    for ask in (
        {"report": stored["artifact_id"], "edits": [{"file": "App.jsx", "find": "Reading", "replace": "Views"}]},
        {"report": str(group), "title": "t", "run": RUN, "app": APP, "manifest": MANIFEST},
    ):
        refused = await tool.ainvoke(ask)
        assert "not stored" in refused and "under Apps" in refused
    with Session(engine) as db:
        assert [r.version for r in db.exec(select(Artifact)).all()] == [1]


def test_an_app_may_import_the_frame_kit_and_the_app_agrees_on_what_it_is():
    from agents.artifacts.app import _PROVIDED

    kit = 'import { DataTable } from "duct/blocks";\nimport { Button } from "duct/ui";\nimport { BarChart } from "duct/charts";\nimport { Search } from "lucide-react";\n'
    _row, problems = build_app_report("t", {**APP, "files": {**APP["files"], "App.jsx": kit + APP["files"]["App.jsx"]}}, RUN)
    assert not [p for p in problems if "imports" in p]
    # app/scripts/build-frame-kit.mjs writes the list the app's build allows.
    gen = (Path(__file__).resolve().parents[2] / "app" / "src" / "lib" / "frameKit.gen.js").read_text(encoding="utf-8")
    listed = json.loads(gen.split("export const KIT_MODULES = ", 1)[1].split(";", 1)[0])
    assert set(listed) == set(_PROVIDED)


def test_the_app_skill_reads_the_kit_reference_with_its_steps():
    from agents.skills import APP as APP_SKILL, builtin_skills, skill_guidance, skill_reference

    reference = skill_reference(APP_SKILL, "kit.md")
    assert "<DataTable>" in reference and "duct/charts" in reference and "Generated by" not in reference
    assert reference in skill_guidance(builtin_skills()[APP_SKILL], reference)


def test_an_app_that_reads_a_field_its_run_lacks_is_refused():
    """Sonnet cut fields from its run to pass the reading budget and kept
    reading them; the app crashed on the board (2026-12-12)."""
    from agents.artifacts.app import check_fields

    reads = (
        'const { rules, queries } = data;\n'
        'const t = data.rules?.topics ?? [];\n'
        'const n = data.queries.length + data.verdict.length;\n'
        '<DataTable rows="formats" />\n'
    )
    run = {**RUN, "rules": {"note": "x"}}
    problems = check_fields({"App.jsx": reads}, run)
    assert problems and "formats, rules.topics" in problems[0], problems
    # A list or a string ends the walk: .length is not a field.
    assert check_fields({"App.jsx": reads}, {**run, "rules": {"topics": []}, "formats": []}) == []
    assert check_fields(APP["files"], RUN) == []
    # Keys destructured from a nested object sit under it, not at the top
    # (`all`, `far`, `near` were flagged as missing run fields, 2026-12-12).
    nested = "const { all, far, near = 0 } = data.bands;\nconst { b0, t1 } = data.bands?.edges;\nconst { x } = data.queries[0];\n"
    run = {**RUN, "bands": {"all": 1, "far": 2, "edges": {"b0": 0, "t1": 1}}}
    assert check_fields({"App.jsx": nested}, run) == []
    assert check_fields({"App.jsx": "const { lost } = data.bands;"}, run)[0].startswith("app: reads bands.lost")


def test_a_file_name_only_one_reading_fits_is_taken_as_meant():
    """Gemini named files "App_jsx" or "App" and put "entry" among the files in
    two of three runs (2026-12-12); each lost a whole try to it."""
    from agents.artifacts.app import normalize_app

    sent = {"files": {"App_jsx": SOURCE, "Bars": BARS, "entry": "App_jsx"}}
    fixed = normalize_app(sent)
    assert fixed["entry"] == "App.jsx" and set(fixed["files"]) == {"App.jsx", "Bars.jsx"}
    assert normalize_app({"entry": "App", "files": {"App": SOURCE}})["entry"] == "App.jsx"
    # A shape no reading fixes is still refused, by name.
    from agents.artifacts.app import check_app
    assert any("names like App.jsx" in p for p in check_app(normalize_app({"entry": "a", "files": {"src/App.jsx": SOURCE}}), RUN))
    # Stored under the names it was meant to have.
    from agents.artifacts.runtime import build_app_report
    built, problems = build_app_report("t", {"files": {"App_jsx": SOURCE, "Bars_jsx": BARS}, "entry": "App_jsx"}, RUN, manifest=MANIFEST)
    assert problems == [] and built["app"]["entry"] == "App.jsx", problems


def test_sucrase_in_quickjs_catches_jsx_and_tsx_syntax_errors_before_storage():
    from agents.artifacts._sucrase import SUCRASE_VERSION
    from agents.artifacts.app import compile_app_files

    pkg = json.loads((APP_SRC.parent / "package.json").read_text(encoding="utf-8"))
    assert SUCRASE_VERSION == pkg["dependencies"]["sucrase"]

    broken = {"entry": "App.jsx", "files": {"App.jsx": "export default function App() { return <div>; }"}}
    built, problems = build_app_report("t", broken, RUN, manifest=MANIFEST)
    assert built is None
    assert any("app/files/App.jsx:" in p and "Unterminated JSX" in p for p in problems), problems

    tsx = (
        'import { useState } from "react";\n'
        'export default function App({ data }: { data: { verdict: string } }) {\n'
        '  const [n, setN] = useState<number>(0);\n'
        '  return <main onClick={() => setN(n + 1)}>{data.verdict}</main>;\n'
        '}\n'
    )
    compiled, tsx_problems = compile_app_files({"App.tsx": tsx})
    assert tsx_problems == [] and "React.createElement" in compiled["App.tsx"]


def test_a_compiler_that_gives_up_never_costs_the_person_their_app(monkeypatch):
    """QuickJS raises past its time limit, which no ``try`` inside it catches.
    The browser compiles the app again when it draws it, so a check that could
    not run is skipped, never a crashed BuildReport."""
    import agents.artifacts.app as app_module

    def gives_up(*_args):
        raise RuntimeError("InternalError: interrupted")

    monkeypatch.setattr(app_module, "_sucrase_compiler", lambda: gives_up)
    assert app_module.compile_app_files({"App.jsx": "export default () => null"}) == ({}, [])
