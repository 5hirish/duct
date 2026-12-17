"""A report that tells no story fails the QA agent's run, and one that does
passes: the story rules (``tests/eval/qa/story.py``), the storyteller's seat,
the first-screen reader and the impatient customer, offline."""

from __future__ import annotations

import json
import re
from pathlib import Path

import pytest

from tests.eval.qa import scenario as scenarios
from tests.eval.qa import story
from tests.eval.qa.experts import STORYTELLER, FirstScreen, first_screen, panel
from tests.eval.qa.pictures import caption, folds
from tests.eval.qa.reading import RUN_TYPE
from tests.eval.qa.report import markdown
from tests.eval.qa.review import FAIL, PASS, UNSURE, Answer, Quote, decide, review, walked_away
from tests.eval.qa.tester import first_screen as reads
from tests.test_qa_agent import SCENARIO, FakeReviewers, _evidence

#: The report the panel passed on 2026-12-12, as it was stored, cut to its shape.
VERDICT_46 = (
    "Start by putting a path to pricing and sign-up on your blog posts and by sending paid homepage visitors to "
    "pricing. But no site fix gets you to 900 a week: you are at about 105 conversions a week, so first check what "
    "that 900 counts."
)
BLAND = {
    "sections": [
        {"id": "kpis", "block": "KpiStrip", "title": "Where you stand against 900 sign-ups a week"},
        {"id": "pages", "block": "Table", "title": "Blog pages get over half your visits and almost no sign-ups"},
        {"id": "organic", "block": "Chart", "title": "Google clicks stepped down about 9% from 28 November"},
        {"id": "findings", "block": "SignalList", "title": "What I found, by sign-ups at stake"},
        {"id": "actions", "block": "ActionList", "title": "What to do, in order"},
    ],
    "run": {
        "title": "Where to start improving solobudget.app", "verdict": VERDICT_46,
        "kpis": {"items": [{"label": f"k{n}", "value": str(n)} for n in range(6)]},
        "pages": {"rows": [{"page": "Blog", "sessions": 8849}]},
        "organic": {"unit": "clicks", "points": [{"date": "2026-11-23", "value": 2588}, {"date": "2026-11-30", "value": 2404}]},
        "findings": {"items": [{"kind": "risk", "title": f"Finding {n} costs 1 in {n + 2} sign-ups"} for n in range(7)]},
        "actions": {"items": [{"title": f"Action {n}"} for n in range(7)]},
    },
}
#: The story shape: a short verdict, a picture that proves it, three findings
#: each with a picture, three actions, the rest folded.
STORY = {
    "sections": [
        {"id": "hero", "block": "HeroStat", "title": "Sign-ups are a ninth of the target"},
        {"id": "clicks", "block": "Chart", "title": "Tax guide clicks fell from 28 November"},
        {"id": "pages", "block": "BarList", "title": "The blog takes most visits but few sign-ups"},
        {"id": "split", "block": "Compare", "title": "Paid visitors convert 4 times better on pricing"},
        {"id": "findings", "block": "SignalList", "title": "What I found"},
        {"id": "actions", "block": "ActionList", "title": "What to do first"},
    ],
    "fold": {"findings": 3, "actions": 3},
    "run": {
        "title": "Path to 900", "verdict": "Your tax guide lost half its Google clicks; fix it first.",
        "hero": {"value": "105", "label": "sign-ups a week", "compare": "vs 900 target"},
        "clicks": {"unit": "clicks", "highlight": "2026-11-28",
                   "points": [{"date": "2026-11-21", "value": 1218}, {"date": "2026-11-28", "value": 681}]},
        "pages": {"items": [{"label": "Blog", "value": 8849}, {"label": "Pricing", "value": 1911}], "highlight": "Blog"},
        "split": {"left": "homepage", "right": "pricing", "rows": [{"label": "Paid", "left": 0.015, "right": 0.06}],
                  "highlight": "Paid"},
        "findings": {"items": [{"kind": "risk", "title": f"Finding {n} is 1 in {n + 2} visits"} for n in range(5)]},
        "actions": {"items": [{"title": f"Action {n}"} for n in range(5)]},
    },
}
#: What the camera reads off a page that tells a story (``story`` in board.mjs).
PAGE_STORY = {
    "headline_text": "Your tax guide lost half its Google clicks; fix it first.", "visual_on_first_screen": True,
    "visuals": 3, "charts": [{"title": "Tax guide clicks fell from 28 November", "highlight": "2026-11-28", "kind": "svg"}],
    "findings": {"shown": 3, "titles": ["The guide fell from 1,218 to 681 clicks"], "how": "marked"},
    "actions": {"shown": 2, "titles": [], "how": "marked"},
}
#: What the camera measures of any page: nothing cut, two screens, three charts, no figure said thrice.
READABLE = {"clipped": [], "page_height": 1800, "chart_forms": ["line", "horizontal bars", "vertical bars"],
            "repeated_figures": []}
#: The Sonnet PMax page of 2026-12-12: passed every story rule, and nobody could read it.
UNREADABLE = {"clipped": ["the chart label “€19.5” runs 12px outside its chart", "“Performa” needs 96px and has 70px"],
              "page_height": 2300, "chart_forms": ["horizontal bars"] * 6, "repeated_figures": [{"figure": "€19.5", "times": 5}]}
GOOD_PAGE = {"390": {"headline_lines": 2, "words_above_fold": 90, "clipped": []},
             "1440": {"headline_lines": 1, "words_above_fold": 140, **READABLE}}
BAD_PAGE = {"390": {"headline_lines": 7, "words_above_fold": 153, "clipped": []},
            "1440": {"headline_lines": 3, "words_above_fold": 238, **UNREADABLE}}


def _artifact(shape: dict, slug: str = "path") -> dict:
    folded = shape.get("fold") or {}
    components = [{"id": "root", "component": "Column", "children": ["summary", *(s["id"] for s in shape["sections"]), "sources"]},
                  {"id": "summary", "component": "Summary"}, {"id": "sources", "component": "Sources"}]
    components += [{"id": s["id"], "component": s["block"], "title": s["title"],
                    **({"fold": folded[s["id"]]} if s["id"] in folded else {})} for s in shape["sections"]]
    return {
        "id": slug, "slug": slug, "version": 1, "title": shape["run"]["title"], "content_type": RUN_TYPE,
        "content": json.dumps(shape["run"]),
        "meta": {"layout": {"components": components}, "sections": shape["sections"]},
    }


@pytest.fixture(autouse=True)
def _charts_can_highlight(monkeypatch):
    """The catalogue is being redesigned beside this; the rule is held to a fixed one."""
    monkeypatch.setattr(story, "can_highlight", lambda block: block in {"Chart", "BarList", "Compare"})


def _measures(shape: dict, page: dict | None = None) -> dict[str, story.Measure]:
    artifact = _artifact(shape)
    run = json.loads(artifact["content"])
    return {m.rule + (f" {re.search(r'at (\d+)', m.why)[1]}" if m.rule == "words_above_fold" else ""): m
            for m in story.measure_report(artifact["title"], run, story.sections(artifact, run), page)}


# -- the rules ---------------------------------------------------------------------


def test_the_report_the_panel_passed_now_fails_for_the_reasons_a_reader_would_give():
    found = _measures(BLAND, BAD_PAGE)
    assert {k for k, m in found.items() if m.ok is False and m.decides} == {
        "headline_words", "headline_lines", "first_visual", "findings_shown", "actions_shown",
        "visual_per_finding", "chart_claims", "words_above_fold 1440",
        "nothing_clipped", "page_length", "chart_count", "figures_repeated",
    }
    assert found["headline_words"].why == "the verdict is 46 words; 12 at most"
    assert found["headline_lines"].why == "the verdict runs 7 lines at 390 and 3 lines at 1440; 2 at most"
    assert "KpiStrip" in found["first_visual"].why and "not a picture" in found["first_visual"].why
    assert found["findings_shown"].why == "7 findings on show; 3 at most"
    assert found["visual_per_finding"].why == "1 picture (Chart) for 3 findings on show; one each"
    assert "marks no point" in found["chart_claims"].why
    # The phone's first screen and the comparisons flag, and decide nothing alone.
    assert (found["words_above_fold 390"].ok, found["words_above_fold 390"].decides) == (False, False)
    assert found["words_above_fold 1440"].why == "238 words on the first screen at 1440; 150 at most"
    assert found["numbers_compared"].ok is False and "105, 900" in found["numbers_compared"].why


def test_a_report_that_tells_a_story_passes_every_rule():
    found = _measures(STORY, GOOD_PAGE)
    assert {k: m.why for k, m in found.items() if m.ok is not True} == {}
    assert found["findings_shown"].why == "3 findings on show (2 more folded); 3 at most"


def test_without_the_page_its_rules_are_not_measured_and_fail_nothing():
    found = _measures(STORY)
    assert found["headline_lines"].ok is None
    assert found["words_above_fold 390"].ok is None
    assert story.broken(list(found.values())) == []


def test_a_block_nobody_has_heard_of_leaves_its_rules_to_the_page_and_crashes_none():
    shape = {**STORY, "sections": [{"id": "x", "block": "Sankey", "title": "Where visits go"}, *STORY["sections"]],
             "run": {**STORY["run"], "x": {"flows": [1, 2]}}}
    found = _measures(shape)
    assert found["first_visual"].ok is None and "Sankey" in found["first_visual"].why
    assert found["visual_per_finding"].ok is None and story.broken(list(found.values())) == []
    drawn = _measures(shape, {w: {**GOOD_PAGE[w], **PAGE_STORY} for w in GOOD_PAGE})
    assert drawn["first_visual"].ok is True and drawn["visual_per_finding"].ok is True


def test_a_picture_that_is_a_finding_counts_as_both():
    shape = {"sections": [{"id": "c", "block": "Chart", "title": "Clicks fell on 28 November"},
                          {"id": "t", "block": "Table", "title": "Pages"}],
             "run": {"title": "T", "verdict": "Clicks fell.", "t": {"rows": [{"a": 1}]},
                     "c": {"kind": "risk", "highlight": "2026-11-28",
                           "points": [{"date": "2026-11-21", "value": 2}, {"date": "2026-11-28", "value": 1}]}}}
    found = _measures(shape, GOOD_PAGE)
    assert found["findings_shown"].why == "1 findings on show; 3 at most"
    assert found["visual_per_finding"].ok is True


def test_with_no_findings_a_picture_is_owed_per_two_text_sections():
    shape = {"sections": [{"id": "t", "block": "Table", "title": "A"}, {"id": "a", "block": "ActionList", "title": "B"},
                          {"id": "u", "block": "Table", "title": "C"}],
             "run": {"title": "T", "verdict": "v", "t": {"rows": [1]}, "a": {"items": [{"title": "x"}]}, "u": {"rows": [1]}}}
    assert _measures(shape)["visual_per_finding"].why == "no findings, so a picture per two text sections: 0 (none) for 3"


@pytest.mark.parametrize(("title", "claim"), [
    ("Organic clicks", False), ("Clicks by week, 2026", False), ("Sessions per landing page type", False),
    ("Google clicks stepped down about 9% from 28 November", True), ("Blog pages get half your visits", True),
    ("Paid converts 4 times better on pricing", True), ("The tax guide is losing rank", True),
    ("Google Ads counts 2.3x the conversions that GA4 sees", True),
    ("Organic clicks by landing page", False), ("Blog visits drop after week two", True),
])
def test_a_chart_title_states_a_claim_when_it_has_a_verb(title, claim):
    assert story.states_a_claim(title) is claim


@pytest.mark.parametrize(("title", "mark", "named"), [
    ("Clicks fell from 28 November", "2026-11-28", True), ("Clicks fell after Nov 28", "2026-11-28", True),
    ("Clicks fell in November", "2026-11-28", False), ("The blog takes most visits", "Blog", True),
    ("The blog takes most visits", "Pricing", False), ("Paid search costs the most", "Paid search", True),
])
def test_the_title_names_the_point_the_chart_marks(title, mark, named):
    assert story.names(title, mark) is named


def test_a_chart_that_marks_its_newest_point_says_so_in_its_title():
    shape = {"sections": [{"id": "c", "block": "Chart", "title": "Clicks are lowest this week"}],
             "run": {"title": "T", "verdict": "v", "c": {"highlight": "last", "points": [{"date": "2026-11-28", "value": 1}]}}}
    assert _measures(shape)["chart_claims"].ok is True
    shape["sections"][0]["title"] = "Clicks fell"
    assert "which its title does not name" in _measures(shape)["chart_claims"].why


@pytest.mark.parametrize(("line", "bare"), [
    ("Sign-ups are 105 a week against a 900 target", []), ("Blog pages take 55% of visits", []),
    ("you are at about 105 conversions a week", ["105"]), ("The guide fell from 1,218 to 681 clicks", []),
    ("Clicks fell on 28 November 2026", []), ("1 in 9 visits converts", []),
])
def test_a_number_without_a_comparison_beside_it_is_flagged(line, bare):
    assert story.bare_numbers(line) == bare


# -- the verdict ----------------------------------------------------------------------


def test_the_storyteller_fails_a_run_only_when_the_measures_agree():
    ships = {"story": "no"}
    assert decide([], {}, ships, story_off=True) == FAIL
    assert decide([], {}, ships, story_off=False) == UNSURE
    assert decide([], {}, {"story": "with changes"}, story_off=True) == PASS


def test_a_person_who_walked_away_is_an_outcome_and_never_a_pass():
    left = [{"after": 3, "reaction": "A wall of text.", "goal": "no closer", "kind": "stop",
             "did": "Too long, I'm out.", "left": True}]
    assert walked_away(left) == "Too long, I'm out. (they thought: A wall of text.)"
    assert walked_away([{**left[0], "left": False}]) == ""
    assert decide([], {}, {}, walked_away=True) == UNSURE


def test_a_bland_report_fails_the_review_and_the_page_says_why(tmp_path):
    loaded = scenarios.parse("t", SCENARIO)
    bland = _evidence(artifacts=[_artifact(BLAND)], person=[
        {"after": 9, "reaction": "Too long.", "goal": "no closer", "kind": "stop", "did": "I'm out.", "left": True}])
    report = review(FakeReviewers(loaded, {}), bland, loaded)
    assert report.verdict == FAIL
    assert "the report “Where to start improving solobudget.app”: the verdict is 46 words; 12 at most" in report.broken_rules
    assert report.walked_away.startswith("I'm out.")
    page = markdown(report)
    assert "## The story, measured" in page and "- **The person walked away:** I'm out." in page
    assert report.would_ship["story"] == "yes" and report.titles["story"] == "The data storyteller"
    # The first screen was read, and the storyteller can cite it and the measures.
    assert bland.pieces["first screen"].startswith("The report “Where to start improving solobudget.app”, seen as its first words")
    assert "headline_words (BROKEN)" in bland.pieces["story"] and VERDICT_46 in bland.pieces["story"]


def test_a_report_that_tells_a_story_passes_the_review():
    loaded = scenarios.parse("t", SCENARIO)
    good = _evidence(artifacts=[_artifact(STORY)], screen={"story": {"path-v1": GOOD_PAGE}})
    report = review(FakeReviewers(loaded, {}), good, loaded)
    assert (report.verdict, report.broken_rules) == (PASS, [])
    assert all(m["ok"] for m in report.story)


def test_the_storyteller_cannot_say_yes_to_a_fault_without_citing_it():
    loaded = scenarios.parse("t", SCENARIO)
    unsupported = Answer(check="wall_of_text", answer="yes", why="looks long", quotes=[Quote(where="story", quote="nowhere")])
    report = review(FakeReviewers(loaded, {"wall_of_text": unsupported}), _evidence(artifacts=[_artifact(STORY)]), loaded)
    [row] = [r for r in report.results["story"] if r.check == "wall_of_text"]
    assert row.answer == "cannot_tell"


# -- what the storyteller and the reader are shown ------------------------------------


def test_the_storyteller_sits_apart_and_only_when_there_is_a_document():
    assert "story" not in {e.key for e in panel(None, shots=True)}
    seats = {e.key: e for e in panel(None, shots=True, documents=True)}
    assert seats["story"].rules == STORYTELLER.rules and seats["story"].sees == "work"
    assert {"story", "first screen"} <= set(STORYTELLER.reads) and "story" not in seats["design"].reads
    # A brief alone has no verdict for the first-screen reader to be graded against.
    assert seats["story"].checks == ()
    assert [m.key for m in next(e for e in panel(None, shots=True, reports=True) if e.key == "story").checks] == [
        "recalls_the_verdict"]


def test_a_brief_alone_is_read_by_the_storyteller_and_still_passes():
    loaded = scenarios.parse("t", SCENARIO)
    brief = {"slug": "brief", "id": "1", "version": 1, "content": "# Clicks fell by half"}
    report = review(FakeReviewers(loaded, {}), _evidence(artifacts=[brief]), loaded)
    assert report.verdict == PASS and "story" in report.would_ship and report.story == []


def test_the_first_screen_is_a_picture_when_the_camera_kept_one(tmp_path):
    fold = tmp_path / "fold-path-v1-1440-light.png"
    fold.write_bytes(b"png")
    (tmp_path / "work-0-path-v1-1440-light.png").write_bytes(b"png")
    assert folds([tmp_path / "work-0-path-v1-1440-light.png"]) == [fold]
    assert caption(fold, {"path-v1": "Path to 900"}).startswith("the first screen of the document “Path to 900”")

    class Reader:
        seen: list = []

        def ask(self, shape, messages):
            self.seen.append(messages[1].content)
            assert "you have not scrolled" in messages[0].content
            return FirstScreen(wrong="w", first="f", why="y", scroll_on=False)

    evidence = _evidence(artifacts=[_artifact(STORY)])
    first_screen(Reader(), evidence, scenarios.parse("t", SCENARIO), [fold])
    assert Reader.seen[0][0]["type"] == "image_url"
    assert "seen as a picture" in evidence.pieces["first screen"] and "Would scroll on: no" in evidence.pieces["first screen"]


# -- the impatient customer -------------------------------------------------------------


def test_an_impatient_customer_reads_a_first_screen_and_can_leave():
    hurried = scenarios.load("insights-improve-my-site-in-a-hurry")
    assert hurried.behaves == "impatient" and hurried.reads_words == 250
    assert "close it and leave" in hurried.who
    page = " ".join(f"w{n}" for n in range(400))
    assert reads(page, 250).endswith("w249\n(…and 150 more words below. You have not scrolled.)")
    assert reads(page) == page


def test_a_behaviour_must_be_one_there_is():
    with pytest.raises(ValueError, match="behaves must be one of"):
        scenarios.parse("t", SCENARIO.replace("opening: hi", "opening: hi\nbehaves: rude"))
    both = scenarios.parse("t", SCENARIO.replace("opening: hi", "opening: hi\nuses: dyslexic\nbehaves: impatient"))
    assert scenarios.USES["dyslexic"].strip() in both.who and scenarios.BEHAVES["impatient"].text in both.who


def test_leaving_is_kept_on_the_person_s_last_line_and_being_told_to_go_is_not(monkeypatch):
    from tests.test_qa_agent import _move, _turn

    _, _ = _turn(monkeypatch, [], _move("stop", "this is a wall of text, bye"), notes=(notes := []))
    assert notes[-1]["left"] is True
    _, _ = _turn(monkeypatch, [], _move("stop", "out of time"), notes=(told := []), last=True)
    assert told[-1]["left"] is False


# -- a report that is its own page, in a frame ----------------------------------------


def _own_page(run: dict) -> dict:
    """A report whose one section is the page it brought (``src``), drawn in a frame."""
    artifact = _artifact({"sections": [{"id": "page", "block": "Page", "title": "The report"}], "run": run})
    for part in artifact["meta"]["layout"]["components"]:
        if part["id"] == "page":
            part["src"] = "pages/report.html"
    return artifact


def _page_measures(artifact: dict, page: dict) -> dict[str, story.Measure]:
    run = json.loads(artifact["content"])
    return {m.rule: m for m in story.measure_report(artifact["title"], run, story.sections(artifact, run), page)
            if m.rule != "words_above_fold"}


def test_a_report_that_is_its_own_page_is_held_to_what_the_page_shows():
    own = _own_page({"title": "T", "page": {"rows": [1]}})
    wall = {"headline_text": VERDICT_46, "headline_lines": 3, "words_above_fold": 300, "visual_on_first_screen": False,
            "visuals": 1, "charts": [{"title": "Organic clicks", "highlight": "", "kind": "svg"}],
            "findings": {"shown": 7, "titles": ["you are at about 105 a week"], "how": "heading"},
            "actions": {"shown": 7, "titles": [], "how": "heading"}}
    found = _page_measures(own, {"390": {**wall, "headline_lines": 7}, "1440": wall})
    assert {k for k, m in found.items() if m.ok is False and m.decides} == {
        "headline_words", "headline_lines", "first_visual", "findings_shown", "actions_shown",
        "visual_per_finding", "chart_claims",
    }
    assert "nothing on the first screen at 1440 is a picture" in found["first_visual"].why
    assert "“Organic clicks” (on the page) names a topic" in found["chart_claims"].why

    good = {**PAGE_STORY, "headline_lines": 1, "words_above_fold": 150, **READABLE}
    assert {k: m.why for k, m in _page_measures(own, {"390": good, "1440": good}).items() if m.ok is not True} == {}


def test_a_page_whose_findings_cannot_be_found_is_not_measured_rather_than_passed():
    found = _page_measures(_own_page({"title": "T", "page": {"rows": [1]}}),
                           {"1440": {"visual_on_first_screen": True, "visuals": 2}})
    assert found["findings_shown"].ok is None and found["visual_per_finding"].ok is None


def test_the_camera_is_handed_a_folder_it_can_find_from_the_repository_root(tmp_path, monkeypatch):
    """It runs from the root: a folder given relative to backend/ was written somewhere else (2026-12-12)."""
    from tests.eval.qa import pictures

    handed = []
    monkeypatch.setattr(pictures, "_photograph", lambda wanted, folder: handed.append(folder) or {"shots": [], "skipped": []})
    monkeypatch.chdir(tmp_path)
    pictures.board({"artifacts": [_artifact(STORY)]}, Path("run/shots"))
    assert handed == [tmp_path.resolve() / "run" / "shots"]


# -- readability, on any page -------------------------------------------------------------


def test_an_unreadable_page_fails_on_what_the_camera_measured_each_with_its_measurement():
    found = {m.rule: m for m in story.readability("PMax", {"390": {"clipped": []}, "1440": UNREADABLE})}
    assert {k for k, m in found.items() if m.ok is False and m.decides} == {
        "nothing_clipped", "page_length", "chart_count", "figures_repeated"}
    assert "“€19.5” runs 12px outside its chart (at 1440)" in found["nothing_clipped"].why
    assert found["page_length"].why == "the page is 2,300 px tall at 1440, 2.6 screens of 900; 2.5 at most"
    assert found["chart_count"].why == "6 charts; 3 at most; horizontal bars drawn 6 times"
    assert found["figures_repeated"].why == "€19.5 written 5 times"


def test_three_charts_of_one_form_is_one_chart_said_three_times():
    found = {m.rule: m for m in story.readability("P", {"1440": {**READABLE, "chart_forms": ["line"] * 3}})}
    assert (found["chart_count"].ok, found["chart_count"].why) == (False, "line drawn 3 times")


def test_a_brief_is_held_to_readability_too():
    """Not only a report the agent designed: any page the camera drew."""
    brief = {"id": "b", "slug": "brief", "version": 1, "title": "The brief", "content_type": "text/html", "content": "<p>x</p>"}
    measured = story.measure({"artifacts": [brief], "screen": {"story": {"brief-v1": {"1440": UNREADABLE}}}})
    assert {m.rule for m in measured if m.ok is False and m.decides} == {
        "nothing_clipped", "page_length", "chart_count", "figures_repeated"}
    assert story.reports({"artifacts": [brief]}) == []


def test_a_designed_piece_is_held_to_no_report_rule_but_text_cut_off():
    """A landing page failed a run for its length and its missing chart."""
    piece = _own_page({"title": "Landing"})
    piece["meta"] |= {"artboard": "desktop"}
    name = f"{piece['slug']}-v{piece['version']}"
    measured = story.measure({"artifacts": [piece], "screen": {"story": {name: {"1440": UNREADABLE}}}})
    assert {m.rule for m in measured} <= {"nothing_clipped"}


def test_a_picture_is_sent_in_the_shape_every_vendor_reads(tmp_path):
    """Claude's client indexes ``image_url["url"]``; a bare string lost every picture of a run."""
    from langchain_anthropic.chat_models import _format_messages
    from langchain_core.messages import HumanMessage

    from tests.eval.qa.experts import picture

    (shot := tmp_path / "a.png").write_bytes(b"png")
    _, sent = _format_messages([HumanMessage(content=[picture(shot)])], model="claude-sonnet-5-5")
    assert sent[0]["content"][0]["type"] == "image"
