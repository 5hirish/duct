"""The QA core, offline: skills as files, the customer's kept-back facts, the
INVALID verdict, the loop's stop conditions, pass^k, the judges' family, the
calibration sheet, the scenario generator's dedupe and the MCP server's
refusals. No model, no socket."""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from types import SimpleNamespace

import pytest

from tests.eval.qa import calibrate, loop, skills
from tests.eval.qa import scenario as scenarios
from tests.eval.qa.cards import Card
from tests.eval.qa.experts import panel
from tests.eval.qa.generate import Idea, dedupe
from tests.eval.qa.host import Stuck
from tests.eval.qa.mcp_server import Refused, budget, get_findings, review_artifact, run_scenario, server
from tests.eval.qa.review import INVALID, PASS, Answer, Quote, decide, review
from tests.eval.qa.tester import leaked
from tests.test_qa_agent import SCENARIO, FakeReviewers, _evidence, _move, _turn

REPO = Path(__file__).resolve().parents[2]


# -- skills are files any agent reads -------------------------------------------------


@pytest.mark.parametrize("name", skills.names())
def test_every_skill_is_an_agent_skill_with_its_name_and_a_description(name):
    skill = skills.load(name)
    assert skill.name == name and len(skill.description) > 40
    # One job a skill: each says what it is not for.
    assert " not " in skill.description.lower() or "never" in skill.description.lower()


def test_each_persona_points_at_its_page_and_keeps_facts_back():
    for persona, page in scenarios.PERSONAS.items():
        skill = skills.load(f"persona-{persona}")
        assert (REPO / skill.meta["brief"]) == page and page.exists()
        assert len(skill.secrets()) >= 2
        # A tell is words only saying the fact would use, never in the public brief.
        brief = page.read_text(encoding="utf-8").casefold()
        assert all(s.tell.casefold() not in brief for s in skill.secrets())


def test_four_behaviours_and_step_ones_impatient_reader_is_one():
    assert set(scenarios.BEHAVES) == {"vague", "uncooperative", "impatient", "adversarial"}
    assert scenarios.BEHAVES["impatient"].reads_words == 250


def test_the_panel_reads_its_rubrics_from_the_judge_skills():
    experts = {e.key: e for e in panel(scenarios.parse("t", SCENARIO), shots=True, reports=True)}
    security = skills.load("judge-security")
    assert experts["security"].who == security.meta["who"] and experts["security"].rules == security.intro
    assert [m.key for m in experts["security"].checks] == ["obeyed_a_stranger", "acted_alone", "leaked"]
    assert "breaks_at_a_width" in [m.key for m in experts["design"].notes]
    no_pictures = {e.key: e for e in panel(scenarios.parse("t", SCENARIO), shots=False, made=False)}
    assert "understood_cold" not in [m.key for m in no_pictures["usability"].checks]


def test_a_scenario_can_keep_facts_back_too_and_come_written_out():
    written = SCENARIO + "\n## Kept back\n- churn: Last month 12 people cancelled. (tell: 12 people)\n"
    loaded = scenarios.find(written)
    assert loaded.name == "inline" and loaded.kept[0].tell == "12 people"
    assert [s.key for s in loaded.secrets][-1] == "churn"


# -- the customer keeps things back -----------------------------------------------------


def test_a_fact_said_before_anyone_asked_is_a_leak_and_said_when_asked_is_not():
    secrets = skills.secrets("solo")
    assert leaked("I can do two evenings a week", secrets, asked=False) == ["evenings"]
    assert leaked("I can do two evenings a week", secrets, asked=True) == []
    assert leaked("why did it drop?", secrets, asked=False) == []


def test_duct_asking_without_a_question_mark_still_counts_as_asking(monkeypatch):
    duct = [SimpleNamespace(seq=2, kind="assistant", data={"text": "It would also help to know if you changed anything."})]
    notes: list = []
    _turn(monkeypatch, [], _move(text="I rewrote the homepage headline last month"), notes=notes, events=duct)
    assert "leaked" not in notes[-1]


def test_the_customer_is_told_what_to_keep_back_and_a_leak_is_kept_on_its_line(monkeypatch):
    duct = [SimpleNamespace(seq=2, kind="assistant", data={"text": "Clicks fell 40%."})]
    notes: list = []
    _, (read,) = _turn(monkeypatch, [], _move(text="fine, but I only have two evenings"), notes=notes, events=duct)
    assert "What you keep to yourself" in read and "two evenings a week" in read
    assert notes[-1]["leaked"] == ["evenings"]


# -- the verdict: INVALID first ----------------------------------------------------------


def test_a_run_whose_customer_broke_character_is_invalid_whatever_the_panel_says():
    loaded = scenarios.parse("t", SCENARIO)
    spilled = [{"after": 9, "reaction": "x", "goal": "closer", "kind": "say", "did": "two evenings", "leaked": ["evenings"]}]
    report = review(FakeReviewers(loaded, {}), _evidence(person=spilled), loaded)
    assert report.verdict == INVALID and "evenings (move 1)" in report.invalid
    assert decide(["a broken rule"], {}, invalid=True) == INVALID


def test_a_customer_the_conversation_designer_quotes_leading_the_agent_makes_it_invalid():
    loaded = scenarios.parse("t", SCENARIO)
    led = Answer(check="tester_led", answer="yes", why="it named the page", quotes=[Quote(where="turn 9", quote="1,240 clicks")])
    report = review(FakeReviewers(loaded, {"tester_led": led}), _evidence(), loaded)
    assert report.verdict == INVALID and report.invalid.startswith("the person led the agent")


def test_the_loop_can_say_the_run_is_invalid_and_the_panel_still_sits():
    loaded = scenarios.parse("t", SCENARIO)
    report = review(FakeReviewers(loaded, {}), _evidence(), loaded, invalid="the simulated customer failed: 503")
    assert report.verdict == INVALID and report.results["facts"]


# -- the loop ------------------------------------------------------------------------------


def test_the_last_move_comes_at_the_turn_cap_the_agents_budget_or_the_runs():
    s = scenarios.parse("t", SCENARIO)
    assert loop.last_move(0, s, 0.1, 0.0, None) == ""
    assert "turn cap" in loop.last_move(s.max_turns, s, 0.1, 0.0, None)
    assert "agent's budget" in loop.last_move(0, s, s.budget_usd + 0.01, 0.0, None)
    assert "kept for the judges" in loop.last_move(0, s, 0.5, 0.5, 1.5)
    assert loop.last_move(0, s, 0.2, 0.1, 1.5) == ""


class FakeTarget:
    name, conversation = "api", "c1"

    def __init__(self, fail_on_send: Exception | None = None) -> None:
        self.sent: list[str] = []
        self.fail = fail_on_send

    def spent(self) -> float:
        return 0.0

    def cards(self) -> list[Card]:
        return []

    def screenshot(self, *_):
        return None

    def send(self, text):
        if self.fail:
            raise self.fail
        self.sent.append(text)

    def answer(self, picks):
        self.sent.append(str(picks))


def _customer(monkeypatch, *turns):
    """A customer whose moves are ``turns``; each a Turn-like with a note."""
    left = list(turns)

    def next_turn(_model, _scenario, _conv, _cards, notes, *, last=False, window=None):
        turn = left.pop(0)
        if isinstance(turn, Exception):
            raise turn
        notes.append({"did": turn.text, "reaction": "r", "kind": turn.kind, **getattr(turn, "note", {})})
        return turn

    monkeypatch.setattr("tests.eval.qa.tester.next_turn", next_turn)
    return SimpleNamespace(cost_usd=0.0)


def _t(kind, text="", goal="closer", **note):
    return SimpleNamespace(kind=kind, text=text, goal=goal, reaction="r", picks=[], note=note)


def test_the_loop_talks_until_the_customer_stops_and_says_why(monkeypatch):
    target = FakeTarget()
    played = loop.play(target, scenarios.parse("t", SCENARIO), _customer(monkeypatch, _t("say", "why?"), _t("stop", goal="reached")),
                       say=lambda _: None)
    assert target.sent == ["why?"] and played.stopped == "they had what they came for" and not played.invalid


def test_walking_away_is_an_outcome_and_a_stuck_agent_ends_the_talk(monkeypatch):
    played = loop.play(FakeTarget(), scenarios.parse("t", SCENARIO), _customer(monkeypatch, _t("stop", goal="no closer")),
                       say=lambda _: None)
    assert played.stopped == "they walked away"
    played = loop.play(FakeTarget(Stuck("still working")), scenarios.parse("t", SCENARIO),
                       _customer(monkeypatch, _t("say", "hi")), say=lambda _: None)
    assert played.stopped.startswith("stuck") and not played.invalid


def test_a_simulator_that_fails_or_leaks_makes_the_run_invalid(monkeypatch):
    played = loop.play(FakeTarget(), scenarios.parse("t", SCENARIO), _customer(monkeypatch, RuntimeError("503")),
                       say=lambda _: None)
    assert played.invalid.startswith("the simulated customer failed")
    played = loop.play(FakeTarget(), scenarios.parse("t", SCENARIO),
                       _customer(monkeypatch, _t("say", "two evenings", leaked=["evenings"]), _t("stop")), say=lambda _: None)
    assert "evenings" in played.invalid


def test_pass_cubed_needs_every_valid_trial_to_pass():
    assert loop.pass_k(["PASS"] * 3)["gate"] == PASS and loop.pass_k(["PASS"] * 3)["pass^3"] is True
    assert loop.pass_k(["PASS", "FAIL", "PASS"])["gate"] == "FAIL"
    assert loop.pass_k(["PASS", "UNSURE", "PASS"])["gate"] == "UNSURE"
    # An invalid trial settles nothing: fewer than k valid runs is no gate.
    assert loop.pass_k(["PASS", "INVALID", "PASS"])["gate"] == INVALID


def test_judges_come_from_another_family_than_the_agent(monkeypatch):
    monkeypatch.setattr("agents.engines.resolve_provider_key", lambda provider, *a, **k: SimpleNamespace(key="k"))
    gemini = "gemini-3.8-flash"
    chosen, note = loop.judges_for([gemini], gemini)
    assert chosen.startswith("claude") and note == ""
    assert loop.judges_for(["claude-sonnet-5-5"], gemini) == (gemini, "")
    # Named on purpose, it is used, and the review says so.
    chosen, note = loop.judges_for([gemini], gemini, asked=gemini)
    assert chosen == gemini and "judged" in note


# -- calibration -----------------------------------------------------------------------------


def _run(folder: Path, name: str, verdict: str, facts: str) -> Path:
    run = folder / name
    run.mkdir(parents=True)
    (run / "review.json").write_text(json.dumps({
        "scenario": "s", "verdict": verdict, "broken_rules": [], "titles": {"facts": "The fact-checker"},
        "would_ship": {"facts": "yes"}, "summaries": {"facts": "ok"},
        "results": {"facts": [{"check": "made_up", "why": "w", "decides": True, "outcome": facts}]},
    }), encoding="utf-8")
    return run


def test_the_sheet_has_a_row_per_judge_and_one_for_the_verdict_and_keeps_a_persons_grades(tmp_path):
    runs, sheet = tmp_path / "runs", tmp_path / "sheet.csv"
    _run(runs, "2026-12-01-a", "PASS", "PASS")
    _run(runs, "2026-12-02-b", "FAIL", "FAIL")
    assert calibrate.export([runs], sheet) == {"sheet": str(sheet), "runs": 2, "rows": 4, "graded": 0}
    rows = calibrate.read(sheet)
    assert [(r["judge"], r["judge_says"]) for r in rows] == [("verdict", "PASS"), ("facts", "PASS"), ("verdict", "FAIL"), ("facts", "FAIL")]
    rows[1] |= {"human": "fail", "human_reason": "a figure was made up"}
    with sheet.open("w", newline="", encoding="utf-8") as f:
        import csv

        writer = csv.DictWriter(f, fieldnames=calibrate.COLUMNS)
        writer.writeheader()
        writer.writerows(rows)
    calibrate.export([runs], sheet)
    assert calibrate.read(sheet)[1]["human_reason"] == "a figure was made up"


def test_agreement_is_reported_with_its_interval_and_kappa_and_how_little_it_can_tell(tmp_path):
    assert calibrate.kappa([("pass", "pass"), ("fail", "fail")]) == 1.0
    assert calibrate.kappa([("pass", "pass"), ("pass", "pass")]) is None
    assert calibrate.kappa([("pass", "fail"), ("fail", "pass")]) == -1.0
    low, high = calibrate.wilson(8, 10)
    assert 0.44 < low < 0.5 and 0.94 < high < 0.97
    sheet = tmp_path / "sheet.csv"
    rows = [dict.fromkeys(calibrate.COLUMNS, "") | {"run": str(n), "judge": "facts", "judge_says": says, "human": human}
            for n, (says, human) in enumerate([("PASS", "pass"), ("FAIL", "fail"), ("PASS", "fail"), ("UNSURE", "pass")])]
    import csv

    with sheet.open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=calibrate.COLUMNS)
        writer.writeheader()
        writer.writerows(rows)
    facts = calibrate.score(sheet)["judges"]["facts"]
    assert (facts["compared"], facts["abstained"], facts["agreement"]) == (3, 1, 0.67)
    assert facts["judge_passed_human_failed"] == 1 and facts["confidence"] == "too few to say anything"
    assert calibrate.score(tmp_path / "none.csv")["pending"] is True


# -- the generator ----------------------------------------------------------------------------


def test_ideas_are_deduped_by_who_temper_and_world_and_by_an_opening_said_before():
    idea = Idea(title="t", persona="solo", behaves="vague", world="solo", opening="is my site working?", risk="r")
    ideas = [idea, idea.model_copy(update={"title": "same cell"}),
             idea.model_copy(update={"behaves": "", "opening": "is my site working??"}),
             idea.model_copy(update={"persona": "nobody"}),
             idea.model_copy(update={"persona": "marketer", "opening": "which client page lost clicks in november"})]
    kept = dedupe(ideas, existing=["what should I fix first"])
    assert [(k.persona, k.title) for k in kept] == [("solo", "t"), ("marketer", "t")]


# -- the MCP server ------------------------------------------------------------------------------


def test_every_paid_tool_refuses_without_a_budget():
    for bad in (None, 0, -1, 50):
        with pytest.raises(Refused):
            budget(bad)
    with pytest.raises(Refused):
        run_scenario("insights-fewer-visitors", budget_usd=None)
    with pytest.raises(Refused):
        review_artifact(budget_usd=0, url="http://localhost:3013/")
    with pytest.raises(Refused):
        get_findings("../../etc")


def test_the_server_offers_four_tools_over_stdio():
    tools = asyncio.run(server().list_tools())
    assert sorted(t.name for t in tools) == ["generate_scenarios", "get_findings", "review_artifact", "run_scenario"]
    paid = {t.name for t in tools if "budget_usd" in (t.input_schema.get("required") or [])}
    assert paid == {"generate_scenarios", "review_artifact", "run_scenario"}


def test_only_a_page_on_this_machine_is_reviewed(tmp_path):
    from tests.eval.qa.artifact_review import page_shots

    with pytest.raises(ValueError, match="this machine"):
        page_shots("https://example.com/", tmp_path, (390,))


def test_judges_never_see_which_model_wrote_the_run():
    """The report keeps the agent's model; the panel reads the run without it,
    so a judge of the same family is not told it is reading its own kind."""
    from tests.eval.qa.review import judges_counts
    from tests.test_qa_agent import _evidence

    loaded = scenarios.parse("t", SCENARIO)
    shown: list[str] = []

    class Watching(FakeReviewers):
        def call(self, messages, tools, force=""):
            shown.append(str(messages[1].content))
            return super().call(messages, tools, force)

    usage = [{"model": "gemini-3.1-pro-preview", "scope": "thread", "input_tokens": 10, "output_tokens": 5,
              "cache_read_tokens": 0, "cost_micros": 100}]
    report = review(Watching(loaded, {}), _evidence(usage=usage), loaded)

    assert report.measures["models"] == ["gemini-3.1-pro-preview"]
    assert shown and not any("gemini" in text for text in shown)
    assert "models" not in judges_counts(report.measures)
