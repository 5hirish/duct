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
    {"id": "cost_per_trial", "block": "Chart", "title": "Cost per trial rose 42% in November"},
    {"id": "spend", "block": "KpiStrip", "title": "Google Ads, November"},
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
    "cost_per_trial": {
        "unit": "$", "points": [{"date": "2026-11-03", "value": 92}, {"date": "2026-11-10", "value": 131}], "highlight": "last",
    },
    "campaigns": {"rows": [{"name": "Brand", "cost": 902, "previous": 640}, {"name": "Generic", "cost": 610, "previous": None}]},
    "next": {"items": [{"title": "Pause Brand for two weeks", "check": "Organic trials hold at 10 a week"}]},
    "sources": [{"id": "google_ads", "status": "read", "window": "Nov 1 to Nov 30"}],
}


def test_the_canvas_eval_reads_a_report_off_its_stored_row(monkeypatch):
    """The event is a card, so a judge given only that reads an empty board."""
    from agents.core.artifact_tools import artifact_card
    from agents.core.events import AgentEvent
    from tests.eval.cases import canvas

    engine = make_sqlite_engine(drop_partial_indexes=True)
    built, _ = build_report(RUN["title"], SECTIONS, RUN)
    row = Artifact(project_id=uuid.uuid4(), group_id=uuid.uuid4(), kind=RUNTIME_KIND, title=RUN["title"], structured_json=built["run"])
    with Session(engine, expire_on_commit=False) as db:
        db.add(row)
        db.commit()
    monkeypatch.setattr("db.session.get_engine", lambda: engine)

    card = {"event": AgentEvent.ARTIFACT_UPDATED, "artifact": artifact_card(row)}
    assert RUN["verdict"] in canvas.reports_on_board([card])
    memo = {**card, "artifact": {**card["artifact"], "kind": "memo"}}
    assert canvas.reports_on_board([memo]) == ""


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
    assert root["children"] == ["summary", "cost_per_trial", "spend", "campaigns", "next", "sources"]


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
# The story shape (issue #791): answer first, one picture, three of each
# ---------------------------------------------------------------------------

STORY_SECTIONS = [
    {"id": "clicks", "block": "Chart", "title": "Google clicks fell 9% after one page lost its rank"},
    {"id": "pages", "block": "BarList", "title": "The blog gets 55% of visits"},
    {"id": "kpis", "block": "KpiStrip", "title": "Ads spend held steady"},
    {"id": "watch", "block": "SignalList", "title": "Also worth knowing"},
    {"id": "next", "block": "ActionList", "title": "Do these three first"},
]
STORY_RUN = {
    "title": "Where to start improving the site",
    "window": {"from": "2026-11-14", "to": "2026-12-11"},
    "verdict": "Half your visitors read the blog, and almost none sign up.",
    "clicks": {
        "unit": "clicks a week", "highlight": "last", "marks": [{"date": "2026-11-23", "label": "Tax guide drops, 28 Nov"}],
        "points": [{"date": "2026-11-16", "value": 2644}, {"date": "2026-11-23", "value": 2588}, {"date": "2026-11-30", "value": 2404}],
    },
    "pages": {"items": [{"label": "Blog", "value": 8849}, {"label": "Homepage", "value": 3759}], "highlight": "Blog"},
    "kpis": {"items": [{"label": "Spend", "value": "EUR 3,635", "source": "Google Ads"}]},
    "watch": {"items": [{"kind": "watch", "title": "Performance Max takes 71% of ad spend", "action": "Compare it with brand search"}]},
    "next": {"items": [{"title": "Check what the 900 counts"}, {"title": "Add a sign-up box to your two biggest posts"}]},
}


def test_a_report_in_the_story_shape_builds_with_highlights_marks_and_folds():
    built, problems = build_report("t", STORY_SECTIONS, STORY_RUN, story=True)
    assert problems == []
    blocks = {c["id"]: c for c in built["layout"]["components"]}
    assert blocks["clicks"]["marks"] == {"@path": "/clicks/marks"} and blocks["pages"]["highlight"] == {"@path": "/pages/highlight"}
    # Findings and actions show three and fold the rest; so do the gaps.
    assert blocks["watch"]["fold"] == blocks["next"]["fold"] == 3 and blocks["sources"]["fold"] is True


@pytest.mark.parametrize(
    ("change", "needle"),
    [
        ({"verdict": "Start by putting a path to pricing and sign-up on your blog posts and by sending paid visitors on"}, "run/verdict: 19 words, at most 12"),
        ({"watch": {"items": [{"kind": "risk", "title": "Paid visitors landing on the homepage convert at a quarter of the rate of pricing"}]}}, "run/watch/items/0/title: 15 words"),
        ({"watch": {"items": [{"kind": "risk", "title": "Ads", "action": "The ads should go to pricing"}]}}, "run/watch/items/0/action: start with what to do"),
        ({"next": {"items": [{"title": "Your blog needs a sign-up box"}]}}, "run/next/items/0/title: start with what to do"),
    ],
)
def test_a_report_that_buries_its_answer_comes_back_to_be_fixed(change, needle):
    built, problems = build_report("t", STORY_SECTIONS, {**STORY_RUN, **change}, story=True)
    assert built is None and any(needle in p for p in problems), problems


def test_a_story_keeps_to_six_sections():
    seven = [*STORY_SECTIONS, *({"id": f"extra{i}", "block": "BarList", "title": "x"} for i in range(2))]
    _, problems = build_report("t", seven, {**STORY_RUN, "extra0": {"items": []}, "extra1": {"items": []}}, story=True)
    assert any("7 given, at most 6" in p for p in problems)


def test_a_verb_heuristic_that_refuses_little():
    from agents.artifacts.runtime import _starts_with_verb

    for line in ("Point the ads at pricing", "Check what the 900 counts", "Pause Brand for two weeks", "Re-check consent"):
        assert _starts_with_verb(line)
    for line in ("The blog needs a box", "Your ads", "3 posts to fix", "Maybe pause it"):
        assert not _starts_with_verb(line)


def test_a_highlight_names_only_what_the_data_can_hold():
    bad = {**STORY_RUN, "clicks": {**STORY_RUN["clicks"], "highlight": "yesterday"}}
    _, problems = build_report("t", STORY_SECTIONS, bad, story=True)
    assert any(p.startswith("run/clicks/highlight") for p in problems)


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
    assert built == [{"attempts": 2, "sections": 4, "blocks": ["ActionList", "Chart", "KpiStrip", "Table"], "version": 1, "kind": "layout"}]


async def test_buildreport_holds_a_new_report_to_the_story_shape(engine, project):
    """The tool refuses what a refresh would let through: a design is new only once."""
    tool = _tool(project, [], [])
    buried = {**RUN, "verdict": " ".join(["word"] * 20)}
    refused = await tool.ainvoke({"title": "t", "sections": SECTIONS, "run": buried})
    assert "not stored" in refused and "run/verdict: 20 words" in refused
    assert _rows(engine) == []
    built, problems = build_report("t", SECTIONS, buried)
    assert problems == [] and built is not None


async def test_a_revision_is_the_next_version_of_the_same_report(engine, project):
    tool = _tool(project, [], [])
    first = json.loads(await tool.ainvoke({"title": "t", "sections": SECTIONS, "run": RUN}))["stored"]
    second = json.loads(await tool.ainvoke({
        "title": "t", "sections": SECTIONS[:2], "run": {**RUN, "verdict": "Pause it now."}, "report": first["artifact_id"],
    }))["stored"]
    assert second["group_id"] == first["group_id"] and second["version"] == 2
    latest = _rows(engine)[-1]
    assert [c["id"] for c in latest.meta["layout"]["components"]] == ["root", "summary", "cost_per_trial", "spend", "sources"]


async def test_a_report_on_a_board_keeps_what_it_builds_on(engine, project):
    """#812, and only where there is a board: what the agent names, the frames it opened
    first when it names nothing, and never itself or an id Duct does not know."""
    plain = _tool(project, [], [])
    assert "builds_on" not in plain.args and "builds_on" not in plain.description
    read: list[str] = []
    [tool] = build_report_tools_lc(
        project.id, user_id=project.user_id, conversation_id=uuid.uuid4(), on_a_board=True, frames_read=read,
    )
    assert "builds_on" in tool.args and tool.description.index("builds_on") < tool.description.index("- edits: to revise")

    sent = {"title": "t", "sections": SECTIONS, "run": RUN}
    first = json.loads(await tool.ainvoke(sent))["stored"]
    read.append(first["artifact_id"])
    second = json.loads(await tool.ainvoke(sent))["stored"]
    assert read == [], "what was read belongs to the report it was read for"
    third = json.loads(await tool.ainvoke({**sent, "builds_on": [second["artifact_id"], "no-such-frame"]}))["stored"]
    await tool.ainvoke({**sent, "report": third["artifact_id"], "builds_on": [third["artifact_id"]]})

    with Session(engine) as db:
        meta = {(str(r.group_id), r.version): r.meta for r in db.exec(select(Artifact))}
    assert not {"builds_on", "opened_first"} & set(meta[first["group_id"], 1])
    assert meta[second["group_id"], 1]["opened_first"] == [first["group_id"]]
    assert "builds_on" not in meta[second["group_id"], 1]
    assert meta[third["group_id"], 1]["builds_on"] == [second["group_id"]]
    assert meta[third["group_id"], 2]["builds_on"] == []


async def test_a_frame_is_read_for_what_it_says_and_its_source_only_when_asked(engine, project):
    """A page is mostly source and drawing, and an agent answering from a
    frame needs neither; one revising it with edits needs the source."""
    from agents.core.artifact_tools import GET_ARTIFACT_TOOL, build_artifact_tools_lc

    with Session(engine) as db:
        row = Artifact(project_id=project.id, agent_type="insights", kind=RUNTIME_KIND, title="p", group_id=uuid.uuid4(),
                       structured_json={"verdict": "v"}, meta={"page": "<html>", "layout": {}, "schema": {}, "manifest": {}})
        db.add(row)
        db.commit()
        page = str(row.id)
    read: list[str] = []
    get = next(t for t in build_artifact_tools_lc(project.id, on_read=read.append) if t.name == GET_ARTIFACT_TOOL)
    said = json.loads(await get.ainvoke({"artifact_id": page}))
    assert said["structured_json"] == {"verdict": "v"} and set(said["meta"]) == {"manifest"} and "source=true" in said["source"]
    whole = json.loads(await get.ainvoke({"artifact_id": page, "source": True}))
    assert whole["meta"]["page"] == "<html>" and "source" not in whole
    assert "No artifact" in await get.ainvoke({"artifact_id": str(uuid.uuid4())}) and read == [page, page]


async def test_a_files_rows_are_read_and_a_long_one_says_it_was_cut(engine, project, monkeypatch):
    from types import SimpleNamespace

    from agents.core import artifact_tools

    monkeypatch.setattr(store, "artifact_text_content", lambda _row: "a,b\n" * 10_000)
    row = SimpleNamespace(id=1, title="q.csv", kind="file", version=1, created_at=None, summary="", meta={"name": "q.csv"},
                          structured_json={}, content_type="text/csv")
    said = artifact_tools.readable_artifact(row)
    assert len(said["content"]) == artifact_tools.CONTENT_MAX_CHARS and "40,000" in said["content_cut"]
    row.content_type = "image/png"
    assert "content" not in artifact_tools.readable_artifact(row), "a picture is not text"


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


def test_a_report_names_each_tool_as_a_person_knows_it():
    """An id under a chart is ours: the person reads "Google Search Console"."""
    from agents.artifacts.runtime import named_sources

    names = {"gsc": "Google Search Console", "ga4": "Google Analytics 4"}
    run = {
        "clicks": {"points": [], "source": "gsc"},
        "kpis": {"items": [{"label": "Visits", "value": "16,183", "source": "GA4"}]},
        "notes": {"source": "the agency's file"},
        "sources": [{"id": "gsc", "status": "read"}, {"id": "ga4", "label": "GA4 Solo", "status": "read"}],
    }
    named = named_sources(run, names)
    assert named["clicks"]["source"] == "Google Search Console"
    assert named["kpis"]["items"][0]["source"] == "Google Analytics 4"
    assert named["notes"]["source"] == "the agency's file"
    assert named["sources"][0]["label"] == "Google Search Console"
    assert named["sources"][1]["label"] == "GA4 Solo"
    assert run["clicks"]["source"] == "gsc"


# ---------------------------------------------------------------------------
# A report written as a page (agents/artifacts/page.py)
# ---------------------------------------------------------------------------

PAGE = """<!doctype html><html><head><style>body{margin:0}</style></head><body><main id="app" data-role="verdict"><h2>Do these first</h2></main>
<script>
const send = (m) => parent.postMessage(Object.assign({ jsonrpc: "2.0" }, m), "*");
addEventListener("message", (e) => {
  const m = e.data || {};
  if (m.method === "ui/notifications/tool-result") document.getElementById("app").textContent = m.params.structuredContent.verdict;
});
send({ id: 1, method: "ui/initialize", params: {} });
</script></body></html>"""
PAGE_RUN = {
    "title": "Where to start improving the site",
    "window": {"from": "2026-11-14", "to": "2026-12-11"},
    "verdict": "Half your visitors read the blog, and almost none sign up.",
    "goal": {"value": 105, "target": 900, "label": "conversions a week"},
    "pages": [{"label": "Blog", "visits": 0.55, "conversions": 0.06}, {"label": "Pricing", "visits": 0.12, "conversions": 0.27}],
    "sources": [{"id": "ga4", "status": "read"}],
}


def test_a_page_report_is_a_static_artifact_with_a_schema_read_off_its_run():
    from agents.artifacts.runtime import build_page_report

    built, problems = build_page_report("t", PAGE, PAGE_RUN, manifest={"description": "Where Priya should start", "display": ["page"]}, story=True)
    assert problems == []
    assert built["layout"] is None and built["page"] == PAGE
    assert built["manifest"]["app"] == {"kind": "static", "entry": "page.html", "data": "data.schema.json"}
    assert built["manifest"]["display"] == ["page"] and built["manifest"]["id"] == RUNTIME_ARTIFACT_ID
    pages = built["schema"]["properties"]["pages"]
    assert pages["items"]["required"] == ["label", "visits", "conversions"]
    # Only keywords the app's validator enforces, as for a report of sections.
    assert _keys(built["schema"], set()) - _app_schema_keywords() == set()


def test_a_refresh_of_the_same_shape_fits_and_a_new_key_does_not():
    from agents.artifacts.runtime import build_page_report

    built, _ = build_page_report("t", PAGE, PAGE_RUN)
    week = {**PAGE_RUN, "goal": {"value": 131, "target": 900, "label": "conversions a week"}, "pages": [{"label": "Blog", "visits": None, "conversions": 0.08}]}
    again, problems = build_page_report("t", PAGE, week, schema=built["schema"])
    assert problems == [] and again["page"] == PAGE and again["run"]["goal"]["value"] == 131
    # A refresh holds to the schema: what it cannot draw is taken out and noted.
    renamed, _ = build_page_report("t", PAGE, {**week, "goals": 1}, schema=built["schema"])
    assert "goals" not in renamed["run"] and renamed["adjusted"]


@pytest.mark.parametrize(
    ("page", "needle"),
    [
        (PAGE.replace("<h2>", '<img src="https://example.com/a.png"><h2>'), "loads or calls something outside"),
        (PAGE.replace("fetch", "").replace("<script>", "<script>fetch('/x');"), "loads or calls something outside"),
        (PAGE.replace("Do these first", "Do these 4 first: 950 sign-ups"), "the run does not hold: 950"),
        (PAGE.replace("const send", "const visits = [105, 0.55, 8849.25];\nconst send"), "the script holds the run's figures"),
        (PAGE.replace("ui/notifications/tool-result", "nothing"), "never listens for its data"),
        (PAGE.replace(' data-role="verdict"', ""), 'data-role="verdict"'),
        ("<p>no document</p>", "a whole document"),
    ],
)
def test_a_page_that_loads_or_types_its_own_figures_is_refused(page, needle):
    from agents.artifacts.runtime import build_page_report

    run = {**PAGE_RUN, "goal": {**PAGE_RUN["goal"], "precise": 8849.25}}
    built, problems = build_page_report("t", page, run)
    assert built is None and any(needle in p for p in problems), problems


def test_a_figure_from_the_run_may_be_written_on_the_page_and_a_share_as_a_percentage():
    from agents.artifacts.runtime import build_page_report

    page = PAGE.replace("Do these first", "105 of 900, 55% of visits")
    assert build_page_report("t", page, PAGE_RUN)[1] == []


def test_a_new_page_that_says_too_much_comes_back_and_a_refresh_does_not():
    """The Performance Max page of 2026-12-12: right, and thrown away on sight."""
    from agents.artifacts.runtime import build_page_report

    point = "Performance Max spent €2,596.15 for 132.8 conversions, so each costs €19.55 against your €12 target this month."
    long = {**PAGE_RUN, "findings": [{"say": point}] * 3, "why": " ".join(["word"] * 240)}
    built, problems = build_page_report("t", PAGE, long, story=True)
    assert built is None
    assert any("words of prose, at most 250: cut at least" in p and "run/why (240)" in p for p in problems), problems
    # It names one whole line that is enough to drop, the shortest that is.
    assert any("Dropping run/why (240 words) alone brings it to 68" in p for p in problems), problems
    assert any(p.startswith("run/why: 240 words") for p in problems), problems
    assert any("written 3 times or more" in p and "19.55" in p for p in problems), problems
    # Labels and sources are not prose; a refresh fills a page already approved.
    labels = {**PAGE_RUN, "terms": [{"label": "solo budget app"}] * 90, "sources": [{"id": "ga4", "status": "read", "note": " ".join(["x"] * 30)}]}
    assert build_page_report("t", PAGE, labels, story=True)[1] == []
    first, _ = build_page_report("t", PAGE, PAGE_RUN)
    assert build_page_report("t", PAGE, {**PAGE_RUN, "verdict": point}, schema=first["schema"], story=False)[1] == []


def test_a_page_reports_manifest_is_the_agents_words_and_duct_the_rest():
    from agents.artifacts.runtime import build_page_report

    _, problems = build_page_report("t", PAGE, PAGE_RUN, manifest={"display": ["tile"], "id": "mine"})
    assert any("manifest: only description and display" in p for p in problems)
    assert any("manifest/display" in p for p in problems)


async def test_buildreport_stores_a_page_and_refuses_a_page_with_sections(engine, project):
    cards: list = []
    built: list = []
    tool = _tool(project, cards, built)
    both = await tool.ainvoke({"title": "t", "sections": SECTIONS, "run": PAGE_RUN, "page": PAGE})
    assert "not stored" in both and "one of page, app or sections" in both
    long = await tool.ainvoke({"title": "t", "run": {**PAGE_RUN, "verdict": " ".join(["word"] * 18)}, "page": PAGE})
    assert "run/verdict: 18 words" in long
    stored = json.loads(await tool.ainvoke({"title": "t", "run": PAGE_RUN, "page": PAGE, "manifest": {"description": "d"}}))
    [row] = _rows(engine)
    assert row.meta["page"] == PAGE and row.meta["manifest"]["app"]["kind"] == "static" and row.meta["layout"] is None
    assert row.structured_json["verdict"] == PAGE_RUN["verdict"] and stored["stored"]["artifact_id"] == str(row.id)
    assert built[-1]["kind"] == "page" and built[-1]["sections"] == 0


def test_a_page_reports_refresh_keeps_its_page_and_asks_only_for_data():
    from agents.artifacts.runtime import build_page_report, is_page_report
    from agents.insights.artifact_run import parse_designed_run
    from agents.insights.prompts.autonomous import designed_plan_block

    built, _ = build_page_report("t", PAGE, PAGE_RUN)
    meta = {"page": PAGE, "schema": built["schema"], "sections": []}
    assert is_page_report(meta) and not is_page_report({"sections": SECTIONS})
    plan = designed_plan_block(title="t", sections=[], schema=built["schema"], previous=PAGE_RUN, date_from="2026-12-12", date_to="2027-01-08", page=True)
    assert "keep every key of the last run" in plan and "Sections, in order" not in plan
    raw = "<duct_artifact>\n" + json.dumps({**PAGE_RUN, "verdict": "Blog sign-ups doubled this week."}) + "\n</duct_artifact>"
    parsed = parse_designed_run(raw, title="t", sections=[], page=PAGE, schema=built["schema"])
    assert parsed.problems == [] and parsed.run["verdict"] == "Blog sign-ups doubled this week."


def test_the_apps_preview_fixtures_are_what_duct_builds_and_stores():
    """``app/src/app/preview/scenes.jsx`` draws both: a report of sections in
    the story shape, and the "improve my site" report written as a page."""
    from agents.artifacts.runtime import build_page_report

    story = json.loads((APP / "lib/__fixtures__/designed-story.json").read_text())
    built, problems = build_report(story["run"]["title"], story["sections"], story["run"], story=True)
    assert problems == [] and built["layout"] == story["meta"]["layout"] and built["run"] == story["run"]

    row = json.loads((APP / "lib/__fixtures__/page-report.json").read_text())["row"]
    built, problems = build_page_report(row["title"], row["meta"]["page"], row["structured_json"], story=True)
    assert problems == [] and built["schema"] == row["meta"]["schema"] and built["run"] == row["structured_json"]


# ---------------------------------------------------------------------------
# Edits: a revision or a repair sends what changes (agents/artifacts/patch.py)
# ---------------------------------------------------------------------------

def _page_tool(project):
    """BuildReport in a conversation, so replays are keyed as in a chat."""
    [tool] = build_report_tools_lc(project.id, user_id=project.user_id, conversation_id=uuid.uuid4())
    return tool


async def _call(tool, args: dict, call_id: str) -> str:
    from agents.core.tool_calls import executing_tool_call

    with executing_tool_call(call_id):
        return await tool.ainvoke(args)


async def test_an_edit_to_a_stored_page_is_its_next_version(engine, project):
    tool = _page_tool(project)
    first = json.loads(await _call(tool, {"title": "t", "run": PAGE_RUN, "page": PAGE, "manifest": {"description": "d"}}, "c1"))["stored"]
    second = json.loads(await _call(tool, {
        "report": first["artifact_id"], "edits": [{"file": "page.html", "find": "Do these first", "replace": "Start here"}],
        "run": {"pages": PAGE_RUN["pages"][:1]},
    }, "c2"))["stored"]
    assert second["group_id"] == first["group_id"] and second["version"] == 2
    latest = _rows(engine)[-1]
    assert "Start here" in latest.meta["page"] and "Do these first" not in latest.meta["page"]
    assert latest.structured_json["pages"] == PAGE_RUN["pages"][:1] and latest.structured_json["goal"] == PAGE_RUN["goal"]
    assert latest.meta["manifest"]["description"] == "d"


@pytest.mark.parametrize(("find", "needle"), [("Nowhere on the page", "not in page.html"), ("send", "in page.html 2 times")])
async def test_an_edit_that_matches_nothing_or_twice_stores_nothing(engine, project, find, needle):
    tool = _page_tool(project)
    first = json.loads(await _call(tool, {"title": "t", "run": PAGE_RUN, "page": PAGE}, "c1"))["stored"]
    out = await _call(tool, {
        "report": first["artifact_id"],
        "edits": [{"file": "page.html", "find": "Do these first", "replace": "Start"}, {"file": "page.html", "find": find, "replace": "x"}],
    }, "c2")
    assert out.startswith("The report was not stored") and "no edit was applied" in out and f"edits/1/find: {needle}" in out
    assert len(_rows(engine)) == 1


async def test_an_edit_that_breaks_a_check_is_refused_with_that_checks_line(engine, project):
    tool = _page_tool(project)
    first = json.loads(await _call(tool, {"title": "t", "run": PAGE_RUN, "page": PAGE}, "c1"))["stored"]
    typed = await _call(tool, {
        "report": first["artifact_id"], "edits": [{"find": "Do these first", "replace": "Do these 950 first"}],
    }, "c2")
    assert "the run does not hold: 950" in typed and "edits to this attempt" in typed
    long = await _call(tool, {"report": first["artifact_id"], "edits": [], "run": {"why": " ".join(["word"] * 260)}}, "c3")
    assert "words of prose, at most 250" in long
    assert len(_rows(engine)) == 1


async def test_a_repair_patches_the_last_refused_attempt(engine, project):
    tool = _page_tool(project)
    refused = await _call(tool, {"title": "t", "run": {**PAGE_RUN, "verdict": " ".join(["word"] * 18)}, "page": PAGE.replace("Do these first", "Begin")}, "c1")
    assert "run/verdict: 18 words" in refused and _rows(engine) == []
    stored = json.loads(await _call(tool, {"edits": [], "run": {"verdict": "Fix the blog's sign-up box first."}}, "c2"))["stored"]
    [row] = _rows(engine)
    assert stored["version"] == 1 and "Begin" in row.meta["page"] and row.structured_json["verdict"] == "Fix the blog's sign-up box first."
    # Nothing refused is left over: the next edits name a report or are refused.
    out = await _call(tool, {"edits": [{"find": "Begin", "replace": "Go"}]}, "c3")
    assert out.startswith("The report was not stored") and "there is neither" in out


async def test_a_replayed_edit_stores_one_version(engine, project):
    tool = _page_tool(project)
    first = json.loads(await _call(tool, {"title": "t", "run": PAGE_RUN, "page": PAGE}, "c1"))["stored"]
    args = {"report": first["artifact_id"], "edits": [{"find": "Do these first", "replace": "Start here"}]}
    once = json.loads(await _call(tool, args, "c2"))["stored"]
    again = json.loads(await _call(tool, args, "c2"))["stored"]
    assert once == again and [r.version for r in _rows(engine)] == [1, 2]


async def test_a_replayed_refused_edit_patches_what_it_patched_the_first_time(engine, project):
    tool = _page_tool(project)
    first = json.loads(await _call(tool, {"title": "t", "run": PAGE_RUN, "page": PAGE}, "c1"))["stored"]
    args = {"report": first["artifact_id"], "edits": [{"find": "Do these first", "replace": "Do these 950 first"}]}
    assert "the run does not hold: 950" in await _call(tool, args, "c2")
    # Run again from the checkpoint: the same refusal, not "find not in page.html".
    assert "the run does not hold: 950" in await _call(tool, args, "c2")


def test_edits_to_an_app_name_its_files_and_a_null_drops_a_run_key():
    from agents.artifacts.patch import apply_edits, merge_run

    base = {"app": {"entry": "App.jsx", "files": {"App.jsx": "export default () => 1;", "Bars.jsx": "a a"}}}
    changed, problems = apply_edits(base, [{"file": "Bars.jsx", "find": "a a", "replace": "b"}, {"find": "1;", "replace": "2;"}])
    assert problems == [] and changed["app"]["files"] == {"App.jsx": "export default () => 2;", "Bars.jsx": "b"}
    assert base["app"]["files"]["Bars.jsx"] == "a a"
    _, problems = apply_edits(base, [{"file": "Chart.jsx", "find": "x", "replace": "y"}])
    assert problems == ["edits/0/file: no file 'Chart.jsx'; the app's files are App.jsx, Bars.jsx"]
    assert merge_run({"verdict": "v", "caveats": ["c"]}, {"caveats": None, "rows": [1]}) == ({"verdict": "v", "rows": [1]}, [])


# ---------------------------------------------------------------------------
# Declarative interactivity (Tabs, Table column filters) & schema hardening
# ---------------------------------------------------------------------------

def test_tabs_and_table_filters_compile_to_valid_layout_and_schema():
    from agents.artifacts.runtime import keep_media

    sections = [
        {
            "id": "breakdowns",
            "block": "Tabs",
            "title": "Where traffic moved",
            "tabs": [
                {"id": "by_channel", "label": "By channel", "block": "BarList", "title": "Organic leads visits"},
                {
                    "id": "by_page",
                    "label": "By page",
                    "block": "Table",
                    "title": "Landing pages",
                    "searchable": True,
                    "columns": [
                        {"field": "page", "title": "Page"},
                        {"field": "channel", "title": "Channel", "filter": True},
                        {"field": "visits", "title": "Visits", "format": "number"},
                    ],
                },
                {"id": "actions", "label": "Next steps", "block": "ActionList", "title": "What to do"},
            ],
        },
    ]
    run = {
        "title": "Traffic breakdown",
        "window": {"from": "2026-11-01", "to": "2026-11-30"},
        "verdict": "Organic blog pages bring 68% of visits.",
        "breakdowns": {
            "by_channel": {"items": [{"label": "Organic", "value": 680}, {"label": "Paid", "value": 320}]},
            "by_page": {"rows": [{"page": "/blog", "channel": "Organic", "visits": 500}]},
            "actions": {"items": [{"title": "Add sign-up CTA on top blog posts"}]},
        },
    }
    built, problems = build_report("Traffic breakdown", sections, run, story=True)
    assert problems == [], problems
    assert _keys(built["schema"], set()) - _app_schema_keywords() == set()
    by_id = {c["id"]: c for c in built["layout"]["components"]}
    assert by_id["breakdowns"]["component"] == "Tabs"
    assert by_id["breakdowns"]["children"] == ["breakdowns__by_channel", "breakdowns__by_page", "breakdowns__actions"]
    assert by_id["breakdowns__by_page"]["rows"] == {"@path": "/breakdowns/by_page/rows"}
    assert by_id["breakdowns__by_page"]["searchable"] is True
    assert by_id["breakdowns__by_page"]["columns"][1]["filter"] is True

    # Story checks run inside Tabs too.
    bad_action = {**run, "breakdowns": {**run["breakdowns"], "actions": {"items": [{"title": "The blog needs a form"}]}}}
    _, story_problems = build_report("Traffic breakdown", sections, bad_action, story=True)
    assert any("run/breakdowns/actions/items/0/title: start with what to do" in p for p in story_problems), story_problems

    # keep_media preserves Media tabs inside Tabs.
    media_sections = [
        {
            "id": "views",
            "block": "Tabs",
            "title": "Creative",
            "tabs": [
                {"id": "stats", "label": "Stats", "block": "BarList", "title": "Top posts"},
                {"id": "stills", "label": "Stills", "block": "Media", "title": "Creatives"},
            ],
        }
    ]
    asset_id = "11111111-1111-1111-1111-111111111111"
    kept = keep_media(
        media_sections,
        {"views": {"stills": {"items": [{"asset": asset_id}]}}},
        {"views": {"stats": {"items": []}, "stills": {"items": []}}},
    )
    assert kept["views"]["stills"] == {"items": [{"asset": asset_id}]}


def test_tabs_validation_rejects_invalid_definitions():
    assert any("2 to 4 tabs" in p for p in check_sections([
        {"id": "t", "block": "Tabs", "title": "One", "tabs": [{"id": "a", "label": "A", "block": "BarList", "title": "T"}]},
    ]))
    assert any("one of " in p for p in check_sections([
        {
            "id": "t", "block": "Tabs", "title": "Nested",
            "tabs": [
                {"id": "a", "label": "A", "block": "Tabs", "title": "T"},
                {"id": "b", "label": "B", "block": "BarList", "title": "T2"},
            ],
        }
    ]))


def test_derive_schema_handles_null_objects_and_week_two_population():
    from agents.artifacts.runtime import build_page_report

    run = {
        **PAGE_RUN,
        "caveat": None,
        "segments": [
            {"name": "Blog", "meta": {"owner": "Priya"}},
            {"name": "Pricing", "meta": None},
        ],
        "mixed": ["note", {"count": 2}],
    }
    built, problems = build_page_report("t", PAGE, run)
    assert problems == [], problems
    # Week-2 refresh can populate a field that started null on day 1.
    week2 = {**run, "caveat": "Tracking fixed on 12 Dec", "segments": [{"name": "Blog", "meta": None}]}
    refreshed, refresh_problems = build_page_report("t", PAGE, week2, schema=built["schema"])
    assert refresh_problems == [], refresh_problems
    assert refreshed["run"]["caveat"] == "Tracking fixed on 12 Dec"


def test_multi_series_chart_funnel_comparison_category_bar_and_tracker_build_and_read():
    from tests.eval.qa.reading import read_report

    sections = [
        {"id": "trend", "block": "Chart", "title": "Paid vs Organic sign-ups rose"},
        {"id": "funnel", "block": "Funnel", "title": "Sign-up drop-off is at activation"},
        {"id": "ab", "block": "Comparison", "title": "Pricing headline B lifted sign-ups"},
        {"id": "mix", "block": "CategoryBar", "title": "Search takes 62% of spend"},
        {"id": "health", "block": "Tracker", "title": "Daily target pacing stayed green"},
    ]
    run = {
        "title": "Acquisition breakdown",
        "window": {"from": "2026-11-01", "to": "2026-11-30"},
        "verdict": "Headline B wins; fix onboarding step 3.",
        "trend": {
            "unit": "sign-ups",
            "series": [
                {"label": "Organic", "points": [{"date": "2026-11-01", "value": 40}, {"date": "2026-11-15", "value": 58}]},
                {"label": "Paid", "points": [{"date": "2026-11-01", "value": 25}, {"date": "2026-11-15", "value": 31}]},
            ],
        },
        "funnel": {
            "unit": "users",
            "items": [{"label": "Visited", "value": 1000}, {"label": "Signed up", "value": 180}, {"label": "Activated", "value": 45}],
            "highlight": "Activated",
        },
        "ab": {
            "left": {"label": "Headline A", "badge": "Control"},
            "right": {"label": "Headline B", "badge": "Winner"},
            "winner": "right",
            "rows": [{"label": "Conversion", "left": "2.1%", "right": "3.4%", "delta": "+62%", "tone": "good"}],
        },
        "mix": {"unit": "$", "items": [{"label": "Search", "value": 620}, {"label": "Social", "value": 380}]},
        "health": {
            "summary": "2 ok, 1 watch",
            "items": [
                {"label": "Nov 1", "status": "ok"},
                {"label": "Nov 2", "status": "ok"},
                {"label": "Nov 3", "status": "warn", "detail": "CPC spike"},
            ],
        },
    }
    built, problems = build_report(run["title"], sections, run, story=True)
    assert problems == [], problems
    assert _keys(built["schema"], set()) - _app_schema_keywords() == set()
    drawn = _app_blocks() | {"Column"}
    assert {c["component"] for c in built["layout"]["components"]} <= drawn

    text = read_report(built["layout"], built["run"])
    assert "Organic: 40 sign-ups on Nov 1 to 58 on Nov 15" in text
    assert "1. Visited: 1,000 users" in text and "25% from prev" in text
    assert "Headline A vs Headline B (Ahead: Headline B)" in text
    assert "Search: 620 $ 62%" in text
    assert "3 slots (2 ok, 1 warn)" in text


def test_chart_requires_points_or_series():
    sections = [{"id": "trend", "block": "Chart", "title": "Traffic trend held"}]
    bad_run = {"title": "t", "window": {"from": "2026-11-01", "to": "2026-11-30"}, "verdict": "Traffic held steady.", "trend": {"unit": "visits"}}
    built, problems = build_report("t", sections, bad_run)
    assert built is None and any("give points (single line) or series" in p for p in problems)


# -- a piece somebody designed, not an analysis (agents/artifacts/artboard.py) --

LANDING = (
    "<!doctype html><html><head><style>body{margin:0}</style></head><body>"
    "<h1>Invoices that chase themselves, so you can get back to the work you are paid for</h1>"
    "<p>From €29 a month, with 14 days free.</p></body></html>"
)
DECK = "<!doctype html><html><body>" + "<section data-slide><h1>One point</h1></section>" * 3 + "</body></html>"


def test_a_designed_piece_needs_no_verdict_window_or_run():
    from agents.artifacts.runtime import build_page_report

    built, problems = build_page_report("Kestrel landing page", LANDING, None, story=True, artboard="desktop")
    assert problems == [] and built["artboard"] == "desktop"
    assert built["run"] == {"title": "Kestrel landing page"} and built["schema"]["required"] == ["title"]
    # The same page as a report is held to everything a report is.
    assert build_page_report("Kestrel landing page", LANDING, {}, story=True)[0] is None


def test_a_figure_no_source_gave_is_named_and_one_the_run_holds_is_not():
    from agents.artifacts.runtime import build_page_report

    built, _ = build_page_report("Landing", LANDING, {"price": 29}, artboard="desktop")
    assert built["unsourced"] == ["14"]


@pytest.mark.parametrize(("page", "artboard", "said"), [
    (LANDING.replace("margin:0", "min-height:100vh"), "desktop", "viewport"),
    (LANDING.replace("<p>", '<img src="https://example.com/a.png"><p>'), "desktop", "outside"),
    (LANDING, "slides", "0 slides"),
    (DECK.replace("</body>", "<section data-slide></section>" * 18 + "</body>"), "slides", "21 slides"),
    (LANDING, "billboard", "phone, desktop, slides"),
])
def test_what_a_piece_is_still_refused_for(page, artboard, said):
    from agents.artifacts.runtime import build_page_report

    built, problems = build_page_report("Piece", page, {}, artboard=artboard)
    assert built is None and any(said in p for p in problems), problems


def test_a_prototype_is_an_app_held_to_its_source_and_not_to_a_verdict():
    from agents.artifacts.runtime import build_app_report

    def app(source):
        return {"entry": "App.jsx", "files": {"App.jsx": source}}

    good = 'export default function App() { return <main className="min-h-[844px]">Hello</main>; }'
    built, problems = build_app_report("Screens", app(good), None, story=True, artboard="phone")
    assert problems == [] and built["artboard"] == "phone"
    tall = app(good.replace("min-h-[844px]", "min-h-screen"))
    assert "viewport" in build_app_report("Screens", tall, None, artboard="phone")[1][0]
    assert build_app_report("Screens", app(good), None, artboard="slides")[0] is None


def test_the_artboards_are_the_ones_the_app_draws():
    from agents.artifacts.artboard import ARTBOARDS

    source = (APP / "lib" / "artboards.js").read_text(encoding="utf-8")
    assert re.findall(r"^  (\w+): Object\.freeze\(", source, re.M) == list(ARTBOARDS)


async def test_a_piece_is_stored_with_its_artboard_and_keeps_it_through_an_edit(engine, project):
    built: list = []
    tool = _tool(project, [], built)
    first = json.loads(await tool.ainvoke({"title": "Kestrel landing page", "artboard": "desktop", "page": LANDING}))
    assert first["figures_with_no_source"] == ["14", "29"] and built[-1]["artboard"] == "desktop"

    second = json.loads(await tool.ainvoke({
        "report": first["stored"]["artifact_id"],
        "edits": [{"file": "page.html", "find": "chase themselves", "replace": "send themselves"}],
    }))["stored"]
    assert second["version"] == 2
    with Session(engine) as db:
        row = db.get(Artifact, uuid.UUID(second["artifact_id"]))
        assert row.meta["artboard"] == "desktop" and "send themselves" in row.meta["page"]
        assert store.artifact_type(row) == "document"


async def test_a_refused_piece_is_fixed_with_edits_and_is_still_a_piece(project):
    tool = _tool(project, [], [])
    page = LANDING.replace("margin:0", "min-height:100vh")
    assert "viewport" in await tool.ainvoke({"title": "Landing", "artboard": "phone", "page": page})
    fixed = json.loads(await tool.ainvoke({"edits": [{"file": "page.html", "find": "min-height:100vh", "replace": "min-height:800px"}]}))
    assert fixed["stored"]["version"] == 1
