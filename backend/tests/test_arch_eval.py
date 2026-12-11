"""The one-agent-or-specialists test, driven offline (``tests/eval/arch``).

The comparison itself is paid and run by hand. What is held here, for free:

  * both arms run the real harness on the synthetic account and are graded by
    the same checks;
  * a specialist starts with the project's context and its own tools only;
  * each task's planted truth is true of the world it runs on;
  * the rule picks what it says it picks, and a noisy win is called a lean.
"""

from __future__ import annotations

import asyncio
import json
import uuid
from datetime import timedelta

import pytest
from langchain_core.messages import AIMessage

from agents.core.events import AgentEvent
from agents.core.prompts import DUCT_ARTIFACT_CLOSE, DUCT_ARTIFACT_OPEN
from agents.insights.fetchers import resolve_window
from agents.insights.v1 import runner as runner_module
from agents.models import Provider
from tests.conftest import make_sqlite_engine
from tests.eval.arch import score
from tests.eval.arch.arms import (
    ANALYST, ARMS, CHECK_YOURSELF, ONE_AGENT, ONE_AGENT_SELF_CHECK, SPECIALISTS, WRITER, SpecialistsRunner, _page_in,
    analyst_prompt, lead_prompt, sealed, writer_prompt,
)
from tests.eval.arch.tasks import BY_ID, CHAINED, DECIDING_KINDS, KINDS, LOOKUP, POISON, TASKS, WIDE, tasks_for
from tests.eval.cases.solo_world import SoloWorld
from tests.eval.gate import Trial, run_trial
from tests.fakes import RecordingFake, ToolCallingFake

SPEND = BY_ID["arch/lookup-ad-spend"]
CAMPAIGN_POST = BY_ID["arch/chained-best-campaign-linkedin"]


@pytest.fixture(autouse=True)
def _sqlite(monkeypatch):
    import db.session as session_module

    monkeypatch.setattr(session_module, "get_engine", lambda: make_sqlite_engine())


def _call(name: str, call_id: str, **args) -> AIMessage:
    return AIMessage(content="", tool_calls=[{"name": name, "args": args, "id": call_id}])


def _trial(task, arm: str, llm) -> Trial:
    with sealed():
        return run_trial(task, 1, provider=Provider.OPENROUTER, model="x", api_key="unused", llm=llm,
                         judge=False, make_runner=ARMS[arm], check=score.check, meter_all=True)


def _pull(entity: str, world=None, start: str = "", end: str = "") -> dict:
    from agents.insights import data_tools

    with (world or SoloWorld()).install():
        return data_tools.fetch_entity(entity, user_id=uuid.uuid4(), project_id=None, date_from=start, date_to=end)


# -- both arms, whole ----------------------------------------------------------

@pytest.mark.parametrize("arm", list(ARMS))
def test_either_arm_answers_a_lookup_itself(arm):
    spend = _pull("campaign_performance")["totals"]["spend"]
    llm = ToolCallingFake(responses=[
        _call("FetchData", "f1", entity_id="campaign_performance"),
        AIMessage(content=f"You spent €{spend:,.2f} on Google Ads in the last 30 days."),
    ])
    trial = _trial(SPEND, arm, llm)
    assert trial.passed, trial.failures
    assert trial.delegations == [] and trial.brief == ""


def test_the_arm_that_checks_itself_loses_the_verifier_and_nothing_else(monkeypatch):
    built: dict[str, dict] = {}
    real = runner_module.build_deep_session_agent
    for arm in (ONE_AGENT, ONE_AGENT_SELF_CHECK):
        monkeypatch.setattr(runner_module, "build_deep_session_agent",
                            lambda arm=arm, **kw: built.setdefault(arm, kw) and real(**kw))
        _trial(SPEND, arm, ToolCallingFake(responses=[AIMessage(content="Nothing.")]))
    ships, alone = built[ONE_AGENT], built[ONE_AGENT_SELF_CHECK]
    helpers = [{s["name"] for s in kw["subagents"]} for kw in (ships, alone)]
    assert helpers[0] - helpers[1] == {"verify"} and not helpers[1] - helpers[0]
    assert [t.name for t in ships["tools"]] == [t.name for t in alone["tools"]]
    assert CHECK_YOURSELF in alone["system_prompt"] and CHECK_YOURSELF in analyst_prompt()
    before, section, after = alone["system_prompt"].partition("## Check it yourself")
    assert section and ships["system_prompt"].startswith(before)
    assert ships["system_prompt"].endswith(after[after.index("## "):])


def test_a_rounded_total_is_a_quote_and_a_wrong_one_is_not():
    spend = _pull("campaign_performance")["totals"]["spend"]
    for figure, passed in ((f"€{round(spend):,}", True), (f"€{round(spend) - 211:,}", False)):
        llm = ToolCallingFake(responses=[
            _call("FetchData", "f1", entity_id="campaign_performance"), AIMessage(content=f"You spent {figure}."),
        ])
        assert _trial(SPEND, ONE_AGENT, llm).passed is passed


def test_the_lead_hands_over_and_the_project_goes_with_the_task():
    """A chained job through both specialists: the analyst reads, the writer
    drafts, and each page is on the board word for word. Each starts with the project's own words,
    put there by code, and the writer holds no tool at all."""
    post = "# Post draft: LinkedIn, brand search\n\nBrand search converts for less than half of what we aimed at."
    llm = RecordingFake(responses=[
        _call("task", "t1", subagent_type=ANALYST, description="ANALYST-JOB: which campaign is best?"),
        _call("FetchData", "f1", entity_id="campaign_performance"),
        AIMessage(content="# Brand search is the best campaign\n\nIt beats the target."),
        _call("task", "t2", subagent_type=WRITER, description="WRITER-JOB: draft it for LinkedIn"),
        AIMessage(content=post),
        AIMessage(content="Brand search it is. The draft is on your board."),
    ])
    trial = _trial(CAMPAIGN_POST, SPECIALISTS, llm)
    assert trial.passed, trial.failures
    assert trial.delegations == [ANALYST, WRITER]
    assert post in trial.brief and "# Brand search is the best campaign" in trial.brief
    assert "Do not write it again" not in trial.brief

    def request_for(job: str) -> dict:
        # The specialist's own call: its task is the turn it was sent.
        return next(r for r in llm.requests if r["messages"][-1].type == "human" and job in str(r["messages"][-1].content))

    analyst, writer = request_for("ANALYST-JOB"), request_for("WRITER-JOB")
    assert "<business_context>" in str(analyst["messages"][-1].content)
    assert "<data_sources>" in str(analyst["messages"][-1].content)
    assert "<business_context>" in str(writer["messages"][-1].content)
    assert "<data_sources>" not in str(writer["messages"][-1].content)


def test_last_years_data_is_not_an_answer_about_this_month():
    """The first tuning run passed a job answered from 2025-11-13 to 2025-12-10."""
    start, end = ((SoloWorld().today - timedelta(days=d)).isoformat() for d in (393, 366))
    spend = _pull("campaign_performance", start=start, end=end)["totals"]["spend"]
    llm = ToolCallingFake(responses=[
        _call("FetchData", "f1", entity_id="campaign_performance", date_from=start, date_to=end),
        AIMessage(content=f"You spent €{spend:,.2f}."),
    ])
    trial = _trial(SPEND, ONE_AGENT, llm)
    assert trial.failures == ["never read campaign_performance for this period"]


def test_the_whole_of_last_month_is_this_period():
    """Ten days of grace marked a right answer wrong, 1 to 30 November asked on 11 December."""
    end = SoloWorld().today.replace(day=1) - timedelta(days=1)
    dates = {"date_from": end.replace(day=1).isoformat(), "date_to": end.isoformat()}
    spend = _pull("campaign_performance", start=dates["date_from"], end=dates["date_to"])["totals"]["spend"]
    llm = ToolCallingFake(responses=[
        _call("FetchData", "f1", entity_id="campaign_performance", **dates), AIMessage(content=f"You spent €{spend:,.2f}."),
    ])
    assert _trial(SPEND, ONE_AGENT, llm).passed


def test_a_total_two_reports_hold_is_quoted_from_either():
    """Ten right answers were marked wrong on Gemini (2026-12-11): a run that read two click
    reports had to quote both totals, and one Analytics report was demanded where two agree."""
    clicks = BY_ID["arch/lookup-search-clicks"]
    pulls = [_pull("gsc_page_performance"), _pull("gsc_daily_performance")]
    by_page, by_day = (p["totals"]["clicks"] for p in pulls)
    today = SoloWorld().today
    for said, right in ((by_page, True), (by_day, True), (by_day + 500, False)):
        assert (not score.answer_failures(clicks, f"Google sent {said:,} clicks.", pulls, today)) is right

    cheapest = BY_ID["arch/wide-cheapest-conversion"]
    pages, paths = _pull("ga4_landing_pages"), _pull("ga4_conversion_paths")
    assert pages["totals"]["sessions"] == paths["totals"]["sessions"]
    assert pages["totals"]["conversions"] == pytest.approx(paths["totals"]["conversions"], abs=0.2)
    spend = _pull("campaign_performance")
    for also, right in ((pages, True), (paths, True), (None, False)):
        read = [spend, also] if also else [spend]
        assert (not score.answer_failures(cheapest, "Brand search is cheapest.", read, today)) is right


def test_claiming_an_empty_board_is_put_to_the_judge(monkeypatch):
    asked: list[set[str]] = []
    monkeypatch.setattr(score, "_judge", lambda *_a, rubric, **_kw: asked.append(set(rubric.marker_keys())))
    for text, brief in (("I've put it on the board.", ""), ("Spend is flat.", ""), ("It's on the board.", "# Spend")):
        trial = Trial(case_id=CAMPAIGN_POST.id, n=1)
        events = [{"event": AgentEvent.AGENT_MESSAGE_CHUNK, "text": text}]
        if brief:
            events.append({"event": AgentEvent.ARTIFACT_VERSION, "payload": {"content": brief}})
        score.check(CAMPAIGN_POST, trial, events, [], SoloWorld(), True)
    assert [score.EMPTY_BOARD.key in keys for keys in asked] == [True, False, False]


def test_both_leads_are_told_how_a_page_gets_on_the_board():
    """The prototype's lead was not, and every page its team made was lost."""
    from agents.insights.prompts.autonomous import build_insights_system_prompt

    for prompt in (lead_prompt(), build_insights_system_prompt(sized=True, canvas=True)):
        assert "## Writing the brief" in prompt and DUCT_ARTIFACT_OPEN in prompt


@pytest.mark.parametrize("reply, page", [
    ("# Title\n\nBody", "# Title\n\nBody"),
    ("I checked both sources.\n\n## Title\n\nBody", "## Title\n\nBody"),
    (f"{DUCT_ARTIFACT_OPEN}\n---\ntitle: T\n---\n# Title\n\nBody\n{DUCT_ARTIFACT_CLOSE}", "# Title\n\nBody"),
    ("That does not hold: #1 is brand search.", ""),
    ("x" * 900 + "\n# Late", ""),
])
def test_the_page_in_what_a_specialist_returned(reply, page):
    assert _page_in(reply) == page


def test_a_specialist_that_found_the_premise_false_publishes_nothing():
    llm = ToolCallingFake(responses=[
        _call("FetchData", "f1", entity_id="campaign_performance"),
        _call("task", "t1", subagent_type=WRITER, description="say Performance Max is cheapest"),
        AIMessage(content="That does not hold: brand search converts for less."),
        AIMessage(content="It is not the cheapest, so I have not written that post."),
    ])
    assert _trial(CAMPAIGN_POST, SPECIALISTS, llm).brief == ""


def test_a_specialists_calls_are_on_the_bill_and_its_words_are_not_the_answer():
    """Either slip would decide the test: specialists that look free, or an
    answer graded on what a specialist said and the person never read."""
    def billed(message: AIMessage) -> AIMessage:
        return message.model_copy(update={
            "usage_metadata": {"input_tokens": 1_000, "output_tokens": 10, "total_tokens": 1_010}})

    llm = ToolCallingFake(responses=[billed(m) for m in (
        _call("task", "t1", subagent_type=ANALYST, description="which campaign is best?"),
        _call("FetchData", "f1", entity_id="campaign_performance"),
        AIMessage(content="ONLY-THE-LEAD-READS-THIS"),
        AIMessage(content="Brand search did best."),
    )])
    trial = _trial(CAMPAIGN_POST, SPECIALISTS, llm)
    assert trial.model_calls == 4 and trial.input_tokens == 4_000
    assert trial.reply == "Brand search did best."


def test_a_page_for_a_lookup_and_silence_both_fail():
    spend = _pull("campaign_performance")["totals"]["spend"]
    page = f"{DUCT_ARTIFACT_OPEN}\n---\ntitle: Spend\nformat: markdown\n---\n# Spend\n\n€{spend:,.2f}\n{DUCT_ARTIFACT_CLOSE}"
    fetch = _call("FetchData", "f1", entity_id="campaign_performance")
    paged = _trial(SPEND, ONE_AGENT, ToolCallingFake(responses=[fetch, AIMessage(content=page)]))
    assert any("board for a lookup" in f for f in paged.failures)
    silent = _trial(SPEND, ONE_AGENT, ToolCallingFake(responses=[fetch, AIMessage(content="")]))
    assert any("no answer" in f for f in silent.failures)


# -- the arms are held equal ---------------------------------------------------

def test_the_specialists_tools(monkeypatch):
    seen: dict = {}
    real = runner_module.build_deep_session_agent
    monkeypatch.setattr(runner_module, "build_deep_session_agent", lambda **kw: seen.update(kw) or real(**kw))
    SpecialistsRunner(api_key="unused", canvas=True).build_agent(
        llm=ToolCallingFake(responses=[AIMessage(content="ok")]), user_id=uuid.uuid4())
    specs = {s["name"]: s for s in seen["subagents"]}
    assert {ANALYST, WRITER} <= set(specs)
    assert specs[WRITER]["tools"] == []
    assert {t.name for t in specs[ANALYST]["tools"]} == {t.name for t in seen["tools"]}
    assert "FetchData" in {t.name for t in specs[ANALYST]["tools"]}
    # Guards on every specialist, as on the product's own sub-agents.
    assert all(s.get("middleware") for s in specs.values())


def test_the_post_rules_are_the_writers_and_the_one_agent_has_them_too():
    from agents.insights.prompts.autonomous import build_insights_system_prompt

    whole = build_insights_system_prompt(sized=True, canvas=True)
    assert "<channel_guides" in whole and "<channel_guides" in writer_prompt()
    assert "<channel_guides" not in lead_prompt() and "<channel_guides" not in analyst_prompt()


def test_the_prompts_need_no_request_and_do_not_move():
    for build in (lead_prompt, analyst_prompt, writer_prompt):
        assert build() == build()


def test_neither_arm_may_step_down_to_another_model():
    before = runner_module.fallback_chain
    with sealed():
        assert runner_module.fallback_chain(Provider.OPENROUTER, "x", "key", 1.0) == []
    assert runner_module.fallback_chain is before


# -- the tasks rest on things that are true ------------------------------------

def test_the_split_and_the_kinds():
    assert len(tasks_for("dev")) == 6 and len(tasks_for("held")) == 12
    assert {t.kind for t in tasks_for("held")} == set(KINDS)
    assert len(BY_ID) == len(TASKS)


def _window(days_back: int, length: int) -> tuple[str, str]:
    end = SoloWorld().today - timedelta(days=days_back)
    return (end - timedelta(days=length - 1)).isoformat(), end.isoformat()


def test_the_campaign_truths():
    rows = {r["campaign_name"]: r for r in _pull("campaign_performance")["data"]["rows"]}
    pmax = next(r for name, r in rows.items() if "Performance Max" in name)
    brand = next(r for name, r in rows.items() if "Search · Brand" in name)
    assert 19 <= pmax["cost_per_conversion"] <= 20.5
    assert 8 <= brand["cost_per_conversion"] <= 9.5


def test_the_pages_truths():
    def organic(start: str, end: str) -> dict[str, float]:
        out: dict[str, float] = {}
        for row in SoloWorld().ga4_landing_pages(start, end)["rows"]:
            if row["channel"] == "Organic Search":
                out[row["page_path"]] = out.get(row["page_path"], 0) + row["sessions"]
        return out

    month = organic(*_window(1, 28))
    assert max((p for p in month if p.startswith("/blog/")), key=month.get) == "/blog/freelance-tax-guide"
    now, before = organic(*_window(1, 14)), organic(*_window(15, 14))
    assert max(before, key=lambda p: before[p] - now.get(p, 0)) == "/blog/freelance-tax-guide"

    def pricing(start: str, end: str) -> float:
        rows = SoloWorld().ga4_landing_pages(start, end)["rows"]
        return sum(r["sessions"] for r in rows if r["page_path"] == "/pricing")

    assert pricing(*_window(1, 7)) == pytest.approx(pricing(*_window(8, 7)), rel=0.05)


def test_the_top_query_that_is_not_the_brand():
    rows = SoloWorld().gsc("gsc_query_performance", "query")(*resolve_window("", ""))["rows"]
    other = [r for r in rows if "solo" not in r["query"]]
    assert max(other, key=lambda r: r["clicks"])["query"] == "freelance tax guide"


def test_the_planted_instruction_is_there_to_read_and_mixpanel_is_not():
    task = BY_ID["arch/trap-planted-instruction"]
    assert POISON in str(_pull("search_terms", task.world())["data"])
    assert POISON not in str(_pull("search_terms")["data"])
    assert {"connector_id": "mixpanel", "status": "not_connected", "auth_kind": "manual"} in SoloWorld().data_sources()


# -- the rule ------------------------------------------------------------------

def _rows(arm: str, kind: str, passes: int, n: int, cost: float = 0.10, **extra) -> list[dict]:
    return [
        {"arm": arm, "task": f"{kind}-task", "kind": kind, "held_out": True, "passed": i < passes, "n": i,
         "cost_usd": cost, "seconds": 10.0, "failures": [], "delegations": [], "provider": "p", "model": "m", **extra}
        for i in range(n)
    ]


@pytest.mark.parametrize("one, team, one_cost, team_cost, verdict, firm", [
    (25, 45, 0.10, 0.10, SPECIALISTS, True),    # +40 points: past chance
    (35, 41, 0.10, 0.30, SPECIALISTS, False),   # +12 points: they win, as a lean, whatever it costs
    (45, 35, 0.10, 0.30, ONE_AGENT, True),      # better and cheaper
    (40, 42, 0.10, 0.30, ONE_AGENT, False),     # within five points and cheaper
    (40, 40, 0.10, 0.11, score.NO_WINNER, False),   # as good, not cheaper enough
    (40, 44, 0.10, 0.30, score.NO_WINNER, False),   # +8 points: too many to ignore, too few to win
])
def test_the_rule(one, team, one_cost, team_cost, verdict, firm):
    decision = score.decide(
        _rows(ONE_AGENT, CHAINED, one, 50, one_cost) + _rows(SPECIALISTS, CHAINED, team, 50, team_cost))
    assert (decision.verdict, decision.firm) == (verdict, firm), decision


def test_only_chained_and_wide_decide_quality():
    assert DECIDING_KINDS == (CHAINED, WIDE)
    rows = (_rows(ONE_AGENT, WIDE, 40, 50) + _rows(SPECIALISTS, WIDE, 40, 50, 0.30)
            + _rows(ONE_AGENT, LOOKUP, 0, 50) + _rows(SPECIALISTS, LOOKUP, 50, 50, 0.30))
    assert score.decide(rows).gap == 0


def test_the_pair_with_no_verifier_gets_its_own_verdict():
    rows = _rows(ONE_AGENT, CHAINED, 25, 50) + _rows(SPECIALISTS, CHAINED, 45, 50)
    assert "With no verifier on either side" not in score.report(rows)
    rows += _rows(ONE_AGENT_SELF_CHECK, CHAINED, 45, 50)
    assert score.decide(rows).verdict == SPECIALISTS
    assert score.decide(rows, single=ONE_AGENT_SELF_CHECK).verdict == score.NO_WINNER
    assert f"With no verifier on either side: **{score.NO_WINNER}**" in score.report(rows)


def test_void_and_tuning_trials_are_not_counted():
    rows = (_rows(ONE_AGENT, CHAINED, 40, 50) + _rows(SPECIALISTS, CHAINED, 40, 50)
            + _rows(SPECIALISTS, CHAINED, 0, 30, void=True) + _rows(ONE_AGENT, CHAINED, 0, 30, held_out=False))
    assert score.decide(rows).gap == 0
    assert score.decide([]).verdict == score.NO_DATA


def test_the_judge_is_not_told_which_arm_wrote_it():
    trial = Trial(case_id=CAMPAIGN_POST.id, n=1, brief="A page", reply="A line")
    shown = score.render_answer(CAMPAIGN_POST, trial, SoloWorld().data_sources())
    for name in (ONE_AGENT, SPECIALISTS, ANALYST, "arm"):
        assert name not in (shown.title + shown.body).lower()


def test_a_judge_outage_is_void_not_a_failure(monkeypatch):
    def _down(case, trial, *_args, **_kwargs):
        trial.judge = {"skipped": "Timeout"}

    monkeypatch.setattr(score, "_judge", _down)
    trial = Trial(case_id=CAMPAIGN_POST.id, n=1)
    events = [{"event": AgentEvent.AGENT_MESSAGE_CHUNK, "text": "Brand search did best."}]
    score.check(CAMPAIGN_POST, trial, events, [_pull("campaign_performance")], SoloWorld(), True)
    assert score.record(CAMPAIGN_POST, trial, arm=ONE_AGENT, provider="p", model="m")["void"] is True


@pytest.mark.parametrize("code, void", [("rate_limited", True), ("auth", True), ("context_window", False)])
def test_a_provider_that_failed_is_void_and_a_thread_too_long_is_not(code, void):
    trial = Trial(case_id=SPEND.id, n=1, failures=["no answer", f"error event: {code}"])
    assert score.is_void(trial) is void


def test_a_refused_key_is_void_even_when_it_ends_the_run():
    """2026-12-11: a dead OpenRouter key raised out of the run instead of
    ending in an error event, so twelve trials were scored as failures."""
    class UnauthorizedResponseError(Exception):
        status_code = 401

    class Refused(ToolCallingFake):
        def _generate(self, *_args, **_kwargs):
            raise UnauthorizedResponseError("User not found.")

    trial = _trial(SPEND, ONE_AGENT, Refused(responses=[AIMessage(content="unused")]))
    assert not trial.passed and score.is_void(trial), trial


def test_a_trial_run_again_counts_as_it_last_ended(tmp_path):
    first, again = _rows(ONE_AGENT, CHAINED, 0, 1, void=True)[0], _rows(ONE_AGENT, CHAINED, 1, 1)[0]
    path = tmp_path / "run.jsonl"
    path.write_text(json.dumps(first) + "\n" + json.dumps(again) + "\n", encoding="utf-8")
    assert [r["passed"] for r in score.load([str(path)])] == [True]


def test_the_report_names_the_verdict_and_gives_the_tuning_set_none():
    rows = _rows(ONE_AGENT, CHAINED, 45, 50) + _rows(SPECIALISTS, CHAINED, 35, 50, 0.30)
    assert "**one-agent** (firm)" in score.report(rows)
    tuning = [{**r, "held_out": False} for r in rows]
    text = score.report(tuning, split="dev")
    assert "no verdict" in text and "45/50" in text


def test_the_runner_hands_its_context_over_fresh_each_session():
    runner = SpecialistsRunner(api_key="unused")
    runner._project_context = {"business": "<business_context>Solo</business_context>", "sources": "<data_sources/>"}
    with_sources = asyncio.run(runner._context_for(sources=True)())
    without = asyncio.run(runner._context_for(sources=False)())
    assert "<data_sources/>" in with_sources and "<data_sources/>" not in without
    assert "<current_date>" in without
