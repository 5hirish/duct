"""scripts/derived_figures.py — the instrument behind #543's measurement gate.

What it must get right is the split a person relies on: a figure the script
calls ``quoted`` or ``derived-ok`` is never shown to the grader, so a chance
match there hides an error; and a figure it cannot settle must reach the
sheet. The account below is synthetic: two weeks of GA4 traffic, a landing
page report and an Ads campaign report, with each figure the brief prints
worked out by hand beside it.
"""

from __future__ import annotations

import csv
import importlib.util
import json
import random
import sys
from pathlib import Path

import pytest

from tests.eval.gate import figures_in as gate_figures_in

SCRIPT = Path(__file__).resolve().parent.parent / "scripts" / "derived_figures.py"
spec = importlib.util.spec_from_file_location("derived_figures", SCRIPT)
derived_figures = importlib.util.module_from_spec(spec)
sys.modules["derived_figures"] = derived_figures
spec.loader.exec_module(derived_figures)

QUOTED = derived_figures.QUOTED
DERIVED_OK = derived_figures.DERIVED_OK
DERIVED_OFF = derived_figures.DERIVED_OFF
UNEXPLAINED = derived_figures.UNEXPLAINED

THIS_WEEK = {
    "status": "ok", "entity_id": "ga4_traffic", "date_from": "2026-11-01", "date_to": "2026-11-07",
    "totals": {"sessions": 2681, "conversions": 41},
    "rates": {"bounce_rate": {"value": 0.4231, "weighted_by": "sessions"}},
    "subtotals": {"channel": {
        "Organic Search": {"sessions": 1200}, "Paid Search": {"sessions": 800}, "Direct": {"sessions": 681},
    }},
    "totals_cover": "the 3 rows returned",
    # Folded the way agents/core/compaction.py writes it.
    "data": {"row_count": 3, "rows": (
        "[3]{channel:string,conversions:int,sessions:int}\n"
        "Organic Search,25,1200\n\"Paid Search\",12,800\nDirect,4,681\n"
    )},
}
LAST_WEEK = {
    "status": "ok", "entity_id": "ga4_traffic", "date_from": "2026-10-25", "date_to": "2026-10-31",
    "totals": {"sessions": 2180, "conversions": 37},
    "data": {"row_count": 1, "rows": [{"channel": "Organic Search", "sessions": 2180, "conversions": 37}]},
}
PAGES = {
    "status": "ok", "entity_id": "ga4_landing_pages", "date_from": "2026-11-01", "date_to": "2026-11-07",
    "totals": {"sessions": 2000, "rows_available": 4321},
    "data": {"rows": [
        {"page": "/pricing", "sessions": 900}, {"page": "/blog/launch", "sessions": 500},
        {"page": "/blog/guide", "sessions": 300}, {"page": "/docs", "sessions": 200},
        {"page": "/about", "sessions": 100},
    ]},
}
CAMPAIGNS = {
    "status": "ok", "entity_id": "google_ads_campaigns", "date_from": "2026-11-01", "date_to": "2026-11-07",
    "totals": {"cost": 1400.0, "conversions": 30, "impressions": 1240000},
    "data": {"rows": [
        {"campaign": "Brand", "cost": 400.0, "conversions": 20, "impressions": 240000},
        {"campaign": "Generic", "cost": 1000.0, "conversions": 10, "impressions": 1000000},
    ]},
}
REFUSED = {"status": "needs_account", "entity_id": "search_terms", "message": "pick an account: 999,999"}

# Each line: the sentence, and what every figure in it should come out as.
BRIEF = [
    ("Sessions reached 2,681 this week.", [QUOTED]),
    ("Sessions rose 23% week over week.", [DERIVED_OK]),                 # (2681 - 2180) / 2180
    ("Organic Search drove 45% of sessions.", [DERIVED_OK]),             # 1200 / 2681
    ("Paid Search drove 32% of sessions.", [DERIVED_OFF]),               # 800 / 2681 is 29.8%
    ("The median landing page had 300 sessions.", [DERIVED_OK]),         # median of five pages
    ("The top 3 landing pages took 85% of landing page sessions.", [DERIVED_OK]),  # 1700 / 2000
    ("Generic's CPA was €100, against €20 for Brand.", [DERIVED_OK, DERIVED_OK]),  # 1000/10, 400/20
    ("Bounce rate was 42.3%.", [QUOTED]),                                # 0.4231 as a percentage
    ("About 2.7k sessions in all, from 1.2M ad impressions.", [QUOTED, QUOTED]),
    ("We expect 12,345 signups next quarter.", [UNEXPLAINED]),
    ("The report listed 4,321 entries.", [QUOTED]),                      # weak: no metric named
    ("From Nov 1 to 2026-11-07, 3 campaigns ran over the last 7 days on /blog/2026-guide.", []),
]


def _bundle(*bodies: dict, artifacts: list[dict] | None = None) -> dict:
    events: list[dict] = [
        {"seq": 1, "kind": "context", "data": {"blocks": {
            "business_context": "Acme sells analytics.", "memory": "- Q1 plan: 12,345 signups",
        }}},
        {"seq": 2, "kind": "user", "data": {"content": "How did this week go?"}},
    ]
    for i, body in enumerate(bodies):
        events.append({"seq": 10 + 2 * i, "kind": "tool_use", "data": {
            "name": "FetchData", "tool_use_id": f"t{i}", "input": {"entity_id": body["entity_id"]},
        }})
        events.append({"seq": 11 + 2 * i, "kind": "tool_result", "data": {
            "name": "FetchData", "tool_use_id": f"t{i}", "is_error": False, "result": json.dumps(body),
        }})
    return {
        "conversation": {"id": "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0"},
        "events": events,
        "artifacts": artifacts if artifacts is not None else [
            {"id": "a1", "group_id": "g1", "version": 1, "content": "# Old\nSessions were 1,111."},
            {"id": "a2", "group_id": "g1", "version": 2, "content": _brief_md()},
        ],
    }


def _brief_md() -> str:
    return "# This week\n\n" + "\n\n".join(sentence for sentence, _ in BRIEF) + "\n"


def _run(brief: str | None = None) -> object:
    bundle = _bundle(THIS_WEEK, LAST_WEEK, PAGES, CAMPAIGNS, REFUSED)
    return derived_figures.Run(
        "run", brief if brief is not None else _brief_md(),
        derived_figures.pulls_from_events(bundle["events"]), derived_figures._context(bundle),
    )


def _classes(run: object) -> list[tuple[str, str]]:
    return [(g.figure.text, g.cls) for g in derived_figures.grade(run)]


# ---------------------------------------------------------------------------
# Pulls
# ---------------------------------------------------------------------------


def test_a_folded_table_reads_back_as_rows():
    rows = derived_figures.unfold(THIS_WEEK["data"]["rows"])
    assert rows == [
        {"channel": "Organic Search", "conversions": 25, "sessions": 1200},
        {"channel": "Paid Search", "conversions": 12, "sessions": 800},
        {"channel": "Direct", "conversions": 4, "sessions": 681},
    ]
    assert derived_figures.unfold("plain text") is None


def test_only_ok_pulls_count_and_each_window_once():
    bundle = _bundle(THIS_WEEK, THIS_WEEK, LAST_WEEK, REFUSED)
    pulls = derived_figures.pulls_from_events(bundle["events"])
    assert [p.id for p in pulls] == ["ga4_traffic:2026-11-01:2026-11-07", "ga4_traffic:2026-10-25:2026-10-31"]
    # A refusal's numbers are not data: 999,999 is nowhere in the pulls.
    assert 999999.0 not in derived_figures.Run("r", "", pulls, {}).known


def test_scalars_know_their_metric_and_slice():
    pull = derived_figures.read_pull(json.dumps(THIS_WEEK))
    found = {(v.metric, v.key, v.value) for v in pull.scalars}
    assert ("sessions", "", 2681.0) in found
    assert ("bounce_rate", "", 0.4231) in found
    assert ("sessions", "Organic Search", 1200.0) in found


# ---------------------------------------------------------------------------
# Figures
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("text, value, tolerance, kind", [
    ("23%", 23.0, 0.5, "percent"),
    ("44.8%", 44.8, 0.05, "percent"),
    ("10.7k", 10700.0, 50.0, "plain"),
    ("1.2M", 1_200_000.0, 50_000.0, "plain"),
    ("€19.55", 19.55, 0.005, "money"),
    ("3.2x", 3.2, 0.05, "multiple"),
    ("2,681", 2681.0, 0.5, "plain"),
    ("2,700", 2700.0, 50.0, "plain"),          # trailing zeros are a rounding
    ("about 2,681", 2681.0, 134.05, "plain"),  # a hedge widens it
    ("−4.1 pp", 4.1, 0.05, "points"),
    ("12,5%", 12.5, 0.05, "percent"),          # a decimal comma
])
def test_a_figure_carries_the_precision_it_was_printed_at(text, value, tolerance, kind):
    [figure] = derived_figures.brief_figures(text)
    assert figure.value == pytest.approx(value)
    assert figure.tolerance == pytest.approx(tolerance)
    assert figure.kind == kind


def test_dates_years_windows_paths_and_small_counts_are_not_figures():
    text = BRIEF[-1][0] + " In 2026, step 2 of 5 (Q3, GA4) took 10:30. 1st place, top 10."
    assert derived_figures.brief_figures(text) == []


def test_every_figure_the_gate_traces_is_read_here_too():
    """The gate's figures are a subset: three or more significant digits, no
    percentages or abbreviations. This instrument must not lose any of them."""
    text = "In 2026 sessions fell 23% to 10,662 (from 11,270); CPA €19.55 on 134 conversions."
    mine = [f.value for f in derived_figures.brief_figures(text)]
    assert set(gate_figures_in(text)) <= set(mine)
    assert 23.0 in mine


def test_a_table_cell_reads_its_column_header():
    brief = "| Channel | Sessions | Share |\n|---|---|---|\n| Organic Search | 1,200 | 45% |\n"
    assert _classes(_run(brief)) == [("1,200", QUOTED), ("45%", DERIVED_OK)]


def test_an_html_brief_reads_like_markdown():
    brief = "<h2>Traffic</h2><p>Sessions rose <strong>23%</strong> to 2,681.</p><table><tr><th>Channel</th>" \
            "<th>Sessions</th></tr><tr><td>Organic Search</td><td>1,200</td></tr></table>"
    assert _classes(_run(brief)) == [("23%", DERIVED_OK), ("2,681", QUOTED), ("1,200", QUOTED)]


# ---------------------------------------------------------------------------
# Classes
# ---------------------------------------------------------------------------


def test_each_figure_of_the_brief_lands_in_its_class():
    graded = derived_figures.grade(_run())
    want = [cls for _, classes in BRIEF for cls in classes]
    assert [(g.figure.text, g.cls) for g in graded] == list(zip([g.figure.text for g in graded], want))


def test_a_derivation_found_is_named():
    graded = {g.figure.text: g for g in derived_figures.grade(_run())}
    assert "previous" not in graded["23%"].nearest
    assert graded["23%"].nearest.startswith("(ga4_traffic:2026-11-01:2026-11-07 totals.sessions - ")
    assert "median(sessions)" in graded["300"].nearest
    assert graded["€100"].nearest == (
        "google_ads_campaigns:2026-11-01:2026-11-07 row 'Generic' cost / "
        "google_ads_campaigns:2026-11-01:2026-11-07 row 'Generic' conversions"
    )


def test_a_near_miss_records_the_nearest_derivation_and_the_gap():
    graded = {g.figure.text: g for g in derived_figures.grade(_run())}
    off = graded["32%"]
    assert off.cls == DERIVED_OFF
    assert "Paid Search" in off.nearest and "totals.sessions" in off.nearest
    assert off.computed == pytest.approx(800 / 2681 * 100, abs=1e-3)
    assert off.gap == pytest.approx((32 - 800 / 2681 * 100) / (800 / 2681 * 100), abs=1e-4)


@pytest.mark.parametrize("printed, cls", [
    ("44.8%", DERIVED_OK),    # 44.76 rounds to 44.8
    ("44.76%", DERIVED_OK),
    ("44.6%", DERIVED_OFF),   # outside its rounding, inside the near-miss band
    ("about 46%", DERIVED_OK),
    ("70%", UNEXPLAINED),     # nothing Organic Search's share or change could be
])
def test_rounding_decides_between_ok_and_off(printed, cls):
    [(_, got)] = _classes(_run(f"Organic Search drove {printed} of sessions."))
    assert got == cls


def test_an_unnamed_row_is_not_a_source_for_a_share():
    """Five pages' shares of 2,000 are 45%, 25%, 15%, 10% and 5%: a 15% that
    names no page must not be explained by /blog/guide by chance."""
    [(_, cls)] = _classes(_run("One page took 15% of landing page sessions."))
    assert cls == UNEXPLAINED


def test_an_unexplained_figure_says_where_else_it_appears():
    graded = {g.figure.text: g for g in derived_figures.grade(_run())}
    assert graded["12,345"].cls == UNEXPLAINED
    assert graded["12,345"].hint == "also in: memory"


def test_a_join_across_two_connectors_is_a_derivation():
    """GA4 counts 41 conversions, Ads 30: the gap, and Ads spend per GA4
    conversion, are figures no single pull holds."""
    brief = "GA4 recorded 41 conversions against 30 in Ads, a gap of 11. Spend per GA4 conversion was €34.15."
    graded = derived_figures.grade(_run(brief))
    assert [(g.figure.text, g.cls) for g in graded] == [
        ("41", QUOTED), ("30", QUOTED), ("11", DERIVED_OK), ("€34.15", DERIVED_OK),
    ]
    assert graded[3].nearest == (
        "google_ads_campaigns:2026-11-01:2026-11-07 totals.cost / ga4_traffic:2026-11-01:2026-11-07 totals.conversions"
    )


@pytest.mark.parametrize("sentence, cls", [
    ("Sessions rose 23% week over week.", DERIVED_OK),
    ("Sessions fell 23% week over week.", UNEXPLAINED),  # they rose
])
def test_a_change_goes_the_way_the_sentence_says(sentence, cls):
    [(_, got)] = _classes(_run(sentence))
    assert got == cls


def test_a_change_is_not_explained_by_a_share():
    """681 / 2,681 is 25.4%: Direct's share, not a rise of 25%."""
    assert _classes(_run("Sessions rose 25% to 2,681.")) == [("25%", DERIVED_OFF), ("2,681", QUOTED)]  # 23.0%


def test_a_row_is_named_by_whole_words_and_a_shared_value_names_a_slice():
    run = _run("")
    _, keys = run.about("Directly from search, another page and /pricing grew")
    assert keys == {"/pricing"}
    # "Organic Search" is in one row of the folded channel table: it names that row.
    assert "Organic Search" in run.about("Organic Search")[1]
    shared = derived_figures.Table(["page", "channel"], [{"page": f"/p{i}", "channel": "Email"} for i in range(3)])
    assert "Email" not in shared.identifying and "/p1" in shared.identifying


def test_on_an_account_shaped_like_a_brief_true_figures_pass_and_random_ones_do_not():
    """The instrument's two error rates on a seeded synthetic account: three
    reports, this week and last, five channels, 250 pages. Every true share,
    change and concentration must be found; a random figure in the same
    sentence must almost never be, because a chance match hides an error."""
    rng = random.Random(7)
    channels = ["Organic Search", "Paid Search", "Direct", "Email", "Referral"]
    bodies, weeks = [], {}
    for e in range(3):
        for w, (start, end) in enumerate([("2026-11-01", "2026-11-07"), ("2026-10-25", "2026-10-31")]):
            rows = [{"page": f"/p{e}-{j}", "channel": rng.choice(channels), "sessions": rng.randint(5, 3000)}
                    for j in range(250)]
            sub = {c: {"sessions": sum(r["sessions"] for r in rows if r["channel"] == c)} for c in channels}
            total = sum(r["sessions"] for r in rows)
            bodies.append({"status": "ok", "entity_id": f"report{e}", "connector_id": "ga4",
                           "date_from": start, "date_to": end,
                           "totals": {"sessions": total}, "subtotals": {"channel": sub}, "data": {"rows": rows}})
            weeks[(e, w)] = (total, sub, sorted((r["sessions"] for r in rows), reverse=True))
    true, chance = [], []
    for e in range(3):
        (total, sub, top), (_, before, _) = weeks[(e, 0)], weeks[(e, 1)]
        for c in channels:
            change = (sub[c]["sessions"] - before[c]["sessions"]) / before[c]["sessions"] * 100
            way = "rose" if change > 0 else "fell"
            true += [f"{c} drove {sub[c]['sessions'] / total * 100:.0f}% of sessions.",
                     f"{c} sessions {way} {abs(change):.1f}% week over week."]
            chance += [f"{c} drove {rng.randint(1, 60)}% of sessions.",
                       f"{c} sessions {rng.choice(['rose', 'fell'])} {rng.uniform(1, 40):.1f}% week over week."]
        true.append(f"The top 3 pages took {sum(top[:3]) / total * 100:.1f}% of sessions.")
        chance.append(f"The top 3 pages took {rng.uniform(1, 30):.1f}% of sessions.")
    pulls = derived_figures.pulls_from_events(_bundle(*bodies)["events"])

    found = derived_figures.counts(derived_figures.grade(derived_figures.Run("t", "\n\n".join(true), pulls, {})))
    hidden = derived_figures.counts(derived_figures.grade(derived_figures.Run("c", "\n\n".join(chance), pulls, {})))
    assert found[DERIVED_OK] == len(true)
    # Two of 33 today, both a real figure of another week or report that
    # the random draw landed on: a sentence that names neither cannot tell.
    assert hidden[QUOTED] + hidden[DERIVED_OK] <= 2, hidden


# ---------------------------------------------------------------------------
# Directories, the sheet and the score
# ---------------------------------------------------------------------------


def _write_bundle(root: Path) -> Path:
    bundle_dir = root / "bundles" / "0f1e2d3c"
    bundle_dir.mkdir(parents=True)
    (bundle_dir / "bundle.json").write_text(json.dumps(_bundle(THIS_WEEK, LAST_WEEK, PAGES, CAMPAIGNS)))
    replay = bundle_dir / "replays" / "20261201-101500-some-model"
    replay.mkdir(parents=True)
    (replay / "replay.json").write_text(json.dumps({"prompt": "How did this week go?"}))
    (replay / "events.json").write_text(json.dumps([
        {"event": "artifact_version", "payload": {"content": "Sessions rose 25% to 2,681."}},  # 23.0%
    ]))
    return bundle_dir


def test_a_bundle_grades_its_latest_brief_and_a_replay_its_own(tmp_path):
    bundle_dir = _write_bundle(tmp_path)
    [original] = derived_figures.load_runs(bundle_dir)
    assert original.id == "0f1e2d3c/v2-g1"
    assert "1,111" not in original.brief
    [replay] = derived_figures.load_runs(bundle_dir / "replays" / "20261201-101500-some-model")
    assert replay.id == "0f1e2d3c/replay/20261201-101500-some-model"
    assert _classes(replay) == [("25%", DERIVED_OFF), ("2,681", QUOTED)]


def test_the_sheet_refuses_a_path_in_the_repository(tmp_path):
    with pytest.raises(SystemExit, match="inside the repository"):
        derived_figures.write_sheet(SCRIPT.parent / "sheet.csv", [])


def test_the_sheet_holds_what_a_person_grades_and_the_score_decides(tmp_path, capsys):
    bundle_dir = _write_bundle(tmp_path)
    sheet = tmp_path / "543.csv"
    assert derived_figures.main([str(bundle_dir), "--csv", str(sheet), "--audit-ok", "2"]) == 0
    out = capsys.readouterr().out
    assert "total" in out and "Organic" not in out  # counts, never sentences

    rows = list(csv.DictReader(sheet.open()))
    assert list(rows[0]) == list(derived_figures.CSV_FIELDS)
    by_class = {r["class"] for r in rows}
    assert {DERIVED_OFF, UNEXPLAINED, DERIVED_OK} <= by_class
    assert all(r["verdict"] == "" for r in rows)

    for r in rows:
        r["verdict"] = "error" if r["class"] == DERIVED_OFF else "ok" if r["class"] == DERIVED_OK else "not-derived"
    with sheet.open("w", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=derived_figures.CSV_FIELDS)
        writer.writeheader()
        writer.writerows(rows)

    assert derived_figures.main([str(bundle_dir), "--score", str(sheet)]) == 0
    out = capsys.readouterr().out
    assert "confirmed errors 1" in out
    assert "decision: not near zero" in out  # one brief of one carries an error


def test_a_sheet_with_a_missing_verdict_is_not_scored(tmp_path, capsys):
    bundle_dir = _write_bundle(tmp_path)
    sheet = tmp_path / "543.csv"
    derived_figures.main([str(bundle_dir), "--csv", str(sheet)])
    assert derived_figures.main([str(bundle_dir), "--score", str(sheet)]) == 1
    assert "is not one of" in capsys.readouterr().out
