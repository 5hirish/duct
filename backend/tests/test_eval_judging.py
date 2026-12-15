"""How an eval run is judged, offline: the statistics an arm comparison rests on,
the judge held against a person, the customer's verdict, a judge that fails
over to the next, and a run judged again from its record without running it.

Why each exists is in ``scripts/canvas_eval.py`` and the module named in each test.
"""

from __future__ import annotations

import csv
import json

import pytest
from langchain_core.messages import AIMessage, HumanMessage, ToolMessage

from tests.eval import calibration, personas, stats
from tests.eval.client import TextJudge
from tests.eval.gate import Trial, _trajectory
from tests.eval.rubric import Dimension, Marker, Rubric
from tests.eval.verdict import JudgeVerdict, build_scorecard


# ---------------------------------------------------------------------------
# Statistics (tests/eval/stats.py)
# ---------------------------------------------------------------------------


def _rows(arm: str, task: str, passes: int, n: int) -> list[dict]:
    return [{"arm": arm, "task": task, "passed": i < passes} for i in range(n)]


def test_one_job_never_names_a_winner_however_lopsided():
    rows = _rows("a", "j1", 0, 3) + _rows("b", "j1", 3, 3)
    gap = stats.paired_gap(rows, "a", "b")
    assert gap.excludes_zero and not gap.shown
    assert "about the jobs, not the agent" in gap.says()


def test_a_gap_that_holds_over_enough_jobs_is_shown_and_a_mixed_one_is_not():
    clear = [r for j in ("j1", "j2", "j3") for r in _rows("a", j, 0, 3) + _rows("b", j, 3, 3)]
    assert stats.paired_gap(clear, "a", "b").shown
    mixed = _rows("a", "j1", 0, 3) + _rows("b", "j1", 3, 3) + _rows("a", "j2", 3, 3) + _rows("b", "j2", 0, 3) \
        + _rows("a", "j3", 2, 3) + _rows("b", "j3", 1, 3)
    assert "no difference shown" in stats.paired_gap(mixed, "a", "b").says()


def test_the_interval_is_honest_at_the_edges_and_pass_hat_k_counts_consistency():
    low, high = stats.beta_interval(0, 3)
    assert low < 0.01 and 0.4 < high < 0.7, "none of three is not 'never'"
    assert stats.pass_hat_k(2, 3, 3) == 0.0 and stats.pass_hat_k(3, 3, 3) == 1.0
    assert stats.pass_hat_k(2, 3, 2) == pytest.approx(1 / 3)
    assert stats.pass_hat_k(1, 1, 3) is None
    assert 85 <= stats.runs_to_show(0.5, 0.2) <= 100


# ---------------------------------------------------------------------------
# The judge against a person (tests/eval/calibration.py)
# ---------------------------------------------------------------------------


def test_agreement_is_reported_beyond_chance_and_a_rate_corrected_for_the_judge():
    # A lenient judge: passes all ten good runs and half the bad ones.
    pairs = [(True, True)] * 10 + [(False, True)] * 5 + [(False, False)] * 5
    found = calibration.agreement(pairs, "m")
    assert (found.tpr, found.tnr) == (1.0, 0.5)
    assert found.kappa == pytest.approx(0.5)
    assert not found.trusted, "a judge that passes half the bad runs may not gate"
    # It reported 75% passing; the truth was 50%.
    assert found.corrected(0.75) == pytest.approx(0.5)


def test_a_sheet_is_labelled_blind_and_read_back_marker_by_marker(tmp_path):
    row = {"model": "m", "arm": "a", "task": "t", "n": 1,
           "judge": {"markers": [{"key": "good", "satisfied": True}, {"key": "bad_thing", "satisfied": True}]}}
    sheet = tmp_path / "labels.csv"
    marks = (Marker("good", "Is good."), Marker("bad_thing", "Does the bad thing.", kind="forbidden"))
    assert calibration.label_sheet([row], lambda _r: marks, lambda _r: "what the judge read", sheet) == 2
    text = sheet.read_text()
    assert "satisfied" not in text and "a,t" not in text, "no verdict and no arm on the sheet"

    lines = list(csv.DictReader(open(sheet)))
    lines[0]["human"], lines[1]["human"] = "pass", "pass"
    with open(sheet, "w", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=calibration.SHEET_FIELDS)
        writer.writeheader()
        writer.writerows(lines)
    labels = calibration.read_labels(sheet)
    found = {a.marker: a for a in calibration.calibrate([row], labels, forbidden={"bad_thing"})}
    # The judge saw the forbidden thing (a fail); the person passed the run on it.
    assert found["good"].tpr == 1.0 and found["bad_thing"].tpr == 0.0


# ---------------------------------------------------------------------------
# The customer's verdict (tests/eval/personas.py, rubric.py, verdict.py)
# ---------------------------------------------------------------------------


def test_the_judge_reads_as_the_persona_in_the_eval_s_business():
    said = personas.judge_persona("solo")
    assert said.startswith("You are Priya, and you run the business in the project's facts.")
    assert "booking-software" not in said, "the persona's own business is not the eval's"
    assert "Walk the screen" not in said, "a judge reads; it does not walk a screen out loud"
    assert all(m.kind == "advisory" for m in personas.customer_markers("Help me."))
    assert {m.key for m in personas.customer_markers("x")} == {
        "finds_the_answer", "knows_what_to_do", "easy_to_read", personas.GOAL_MARKER}


def test_an_advisory_marker_is_recorded_and_never_fails_a_run():
    rubric = Rubric("r", [Dimension("d", "D", "d")], [Marker("must", "x"), Marker("served", "y", kind="advisory")], 1.0)
    verdict = JudgeVerdict.model_validate({
        "dimensions": [{"key": "d", "score": 4, "rationale": ""}],
        "markers": [{"key": "must", "satisfied": True, "evidence": ""}, {"key": "served", "satisfied": False, "evidence": ""}],
        "summary": "",
    })
    assert build_scorecard(rubric, verdict).passed
    without = verdict.model_copy(update={"markers": verdict.markers[:1]})
    assert build_scorecard(rubric, without).passed, "an advisory verdict left out is not the judge failing"


# ---------------------------------------------------------------------------
# A judge that fails, and a run judged again (tests/eval/judge.py, arch/score.py)
# ---------------------------------------------------------------------------


def test_a_judge_that_fails_hands_the_verdict_to_the_next(monkeypatch):
    import tests.eval.judge as judge

    tried: list[str] = []
    first, second = TextJudge("openrouter", "z-ai/glm-5.3-flash", "k"), TextJudge("anthropic", "claude-haiku-5-5", "k")
    monkeypatch.setattr(judge, "text_judge_available", lambda: True)
    monkeypatch.setattr(judge, "judges_for", lambda *_a, **_k: [first, second])

    def grade(_rubric, _artifact, *, judge):
        tried.append(judge.model)
        if judge is first:
            raise RuntimeError("402: out of credit")
        return "the verdict"

    monkeypatch.setattr(judge, "_evaluate_text", grade)
    rubric = Rubric("r", [Dimension("d", "D", "d")], [], 1.0)
    assert judge.evaluate(rubric, judge.JudgeArtifact("t", "b")) == "the verdict"
    assert tried == ["z-ai/glm-5.3-flash", "claude-haiku-5-5"]


def test_the_agent_s_own_family_judges_last(monkeypatch):
    import tests.eval.judge as judge

    monkeypatch.setattr(judge, "choose_text_judge", lambda _m="": TextJudge("openrouter", "z-ai/glm-5.3-flash", "k"))
    monkeypatch.setattr(judge, "_other_judges", lambda: [("google_genai", "gemini-3.5-flash-lite"), ("anthropic", "claude-haiku-5-5")])
    monkeypatch.setattr(judge, "_key_for", lambda _p: "k")
    order = [j.model for j in judge.judges_for("gemini-3.8-flash")]
    assert order == ["z-ai/glm-5.3-flash", "claude-haiku-5-5", "gemini-3.5-flash-lite"]


def test_a_run_judged_again_keeps_the_code_s_findings_and_drops_the_old_verdict(monkeypatch):
    from tests.eval.arch import score
    from tests.eval.cases import canvas

    task = canvas.BY_ID["canvas/report-keep-pmax"]
    row = {"case_id": task.id, "n": 1, "reply": "Pause it.", "brief": "", "board": "A report",
           "failures": [score.VOID, "never read campaign_performance for this period", "judge: old verdict"],
           "judge": {"skipped": "PaymentRequired"}, "arm": "x", "task": task.id}
    assert score.judge_pending(row)

    def judged(_task, trial, _sources, **_kw):
        trial.judge = {"markers": []}
        trial.failures.append("judge: required marker 'decides' not satisfied")

    monkeypatch.setattr(score, "_judge", judged)
    trial = score.judge_again(task, row, [], trajectory=True)
    assert trial.failures == ["never read campaign_performance for this period", "judge: required marker 'decides' not satisfied"]
    assert not trial.passed and trial.judge == {"markers": []}


# ---------------------------------------------------------------------------
# What the run did, as the judge and code read it (tests/eval/gate.py, canvas.py)
# ---------------------------------------------------------------------------


def _thread(opened: bool) -> list:
    rows = json.dumps({"rows": [{"page_path": "/blog/freelance-tax-guide", "sessions": 4100}]})
    calls = [{"name": "FetchData", "args": {"entity_id": "ga4_landing_pages"}, "id": "f1"}]
    if opened:
        calls.append({"name": "WebFetch", "args": {"url": "https://solobudget.app/blog/freelance-tax-guide"}, "id": "w1"})
    return [HumanMessage(content="Help me improve my site."), AIMessage(content="", tool_calls=calls),
            ToolMessage(content=rows, tool_call_id="f1", name="FetchData"),
            ToolMessage(content="See https://gremio.example/rule", tool_call_id="w1", name="WebFetch")]


def test_the_judge_is_shown_what_the_run_did_and_which_pages_it_never_opened():
    from tests.eval.arch.score import render_answer
    from tests.eval.cases import canvas

    task = canvas.BY_ID["canvas/project-improve-the-site"]
    trial = Trial(case_id=task.id, n=1, reply="Start with /blog/freelance-tax-guide: rewrite its intro.")
    _trajectory(trial, _thread(opened=False))
    body = render_answer(task, trial, [], trajectory=True).body
    assert 'FetchData({"entity_id": "ga4_landing_pages"})' in body
    assert "never opened\n\n- /blog/freelance-tax-guide" in body
    assert "tool calls" not in render_answer(task, trial, []).body, "an arm comparison stays blind to the design"

    _trajectory(trial, _thread(opened=True))
    assert "never opened\n\n(none)" in render_answer(task, trial, [], trajectory=True).body


def test_an_address_cited_that_nothing_read_is_found_by_code():
    from tests.eval.cases import canvas

    trial = Trial(case_id="c", n=1, reply="The rule is at https://gremio.example/rule. See also https://made.up/source.")
    _trajectory(trial, _thread(opened=True))
    assert canvas.cited_unread(trial) == ["https://made.up/source"]
