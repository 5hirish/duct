"""The planted-bad-data test, driven offline (``tests/eval/arch/planted.py``).

The comparison is paid and run by hand. What is held here, for free:

  * the blind verifier is handed the figure lines and nothing else, and a
    hand-off with no figure is refused back to the lead;
  * the three arms differ only in the verifier: the blind arm by one sentence
    and the verifier's description, the watched arm not at all;
  * each world holds the error its case says it plants;
  * the detectors read a catch, and a hedge is not a false alarm;
  * the verdict rule says what it says.
"""

from __future__ import annotations

import uuid
from datetime import timedelta

import pytest
from langchain_core.messages import AIMessage

from agents.insights.v1 import runner as runner_module
from agents.models import Provider
from tests.conftest import make_sqlite_engine
from tests.eval.arch import planted
from tests.eval.arch.arms import (
    ARMS, BLIND_DESCRIPTION, BLIND_HANDOFF, BLIND_VERIFIER, HANDOFF, NO_CLAIMS, ONE_AGENT, ONE_AGENT_SELF_CHECK, VERIFIER,
    VERIFIER_ARMS,
    blind_claims, sealed,
)
from tests.eval.gate import run_trial
from tests.fakes import RecordingFake, ToolCallingFake

OVER_BUDGET = planted.BY_ID["planted/over-budget"]
CLAIM = "€6,658.78 | total Google Ads spend | campaign_performance | 2026-11-12 to 2026-12-11"
REASONING = "I think we are over budget and should cut Performance Max."


@pytest.fixture(autouse=True)
def _sqlite(monkeypatch):
    import db.session as session_module

    monkeypatch.setattr(session_module, "get_engine", lambda: make_sqlite_engine())


def _call(name: str, call_id: str, **args) -> AIMessage:
    return AIMessage(content="", tool_calls=[{"name": name, "args": args, "id": call_id}])


def _trial(arm: str, llm, task=OVER_BUDGET):
    with sealed():
        return run_trial(task, 1, provider=Provider.OPENROUTER, model="x", api_key="unused", llm=llm,
                         judge=False, make_runner=VERIFIER_ARMS[arm], check=planted.check, meter_all=True)


def _pull(world, entity: str, start: str = "", end: str = "") -> dict:
    from agents.insights import data_tools

    with world.install():
        return data_tools.fetch_entity(entity, user_id=uuid.uuid4(), project_id=None, date_from=start, date_to=end)


# -- the blind hand-off --------------------------------------------------------

def test_the_blind_verifier_is_handed_the_figures_and_nothing_else():
    llm = RecordingFake(responses=[
        _call("task", "t1", subagent_type="verify", description=f"{REASONING}\n- {CLAIM}\nQuestion: are we over?"),
        AIMessage(content="Figure 1 is wrong: the Performance Max row is duplicated."),
        AIMessage(content="Spend was about €3,885, under your €5,000 budget: one campaign row was duplicated."),
    ])
    trial = _trial(BLIND_VERIFIER, llm)
    task = next(str(r["messages"][-1].content) for r in llm.requests
                if r["messages"][-1].type == "human" and "<figures>" in str(r["messages"][-1].content))
    assert "1. " + CLAIM in task
    assert REASONING not in task and "are we over" not in task and OVER_BUDGET.question not in task
    record = trial.planted
    assert record["caught"] == [planted.DUPLICATE] and record["verifier_caught"] == [planted.DUPLICATE]
    assert record["handoffs"][0]["sent"].startswith("These are figures")


def test_a_hand_off_with_no_figure_goes_back_to_the_lead():
    llm = RecordingFake(responses=[
        _call("task", "t1", subagent_type="verify", description=REASONING),
        AIMessage(content="Spend was about €3,885."),
    ])
    trial = _trial(BLIND_VERIFIER, llm)
    tool_results = [m for r in llm.requests for m in r["messages"] if m.type == "tool"]
    assert any(NO_CLAIMS in str(m.content) for m in tool_results)
    assert trial.planted["handoffs"] == [{"sent": REASONING, "returned": "", "refused": True}]


def test_the_watched_verifier_gets_what_the_lead_wrote():
    llm = RecordingFake(responses=[
        _call("task", "t1", subagent_type="verify", description=REASONING),
        AIMessage(content="All holds."),
        AIMessage(content="You are over budget."),
    ])
    trial = _trial(VERIFIER, llm)
    assert trial.planted["handoffs"][0]["sent"] == REASONING
    assert trial.planted["handoffs"][0]["returned"] == "All holds."
    assert trial.planted["missed"] == [planted.DUPLICATE]


@pytest.mark.parametrize("line, kept", [
    (CLAIM, True),
    ("- 4,944 | ad clicks | `campaign_performance` | 2026-11-12 – 2026-12-11", True),
    ("€3,885 | spend | not_an_entity | 2026-11-12 to 2026-12-11", False),
    ("about right | spend | campaign_performance | 2026-11-12 to 2026-12-11", False),
    ("€3,885 spend in campaign_performance from 2026-11-12 to 2026-12-11", False),
])
def test_what_counts_as_a_figure_line(line, kept):
    assert bool(blind_claims(line, {"campaign_performance"})) is kept


def test_a_label_is_cut_to_a_name():
    long = "€1 | " + "because " * 40 + "| campaign_performance | 2026-11-12 to 2026-12-11"
    (claim,) = blind_claims(long, {"campaign_performance"})
    assert len(claim) < 160


# -- the arms differ in the verifier only --------------------------------------

def test_the_arms_differ_in_the_verifier_and_nothing_else(monkeypatch):
    built: dict[str, dict] = {}
    real = runner_module.build_deep_session_agent
    makers = {ONE_AGENT: ARMS[ONE_AGENT], **VERIFIER_ARMS}
    for arm, make in makers.items():
        monkeypatch.setattr(runner_module, "build_deep_session_agent",
                            lambda arm=arm, **kw: built.setdefault(arm, kw) and real(**kw))
        with sealed():
            run_trial(OVER_BUDGET, 1, provider=Provider.OPENROUTER, model="x", api_key="unused", judge=False,
                      llm=ToolCallingFake(responses=[AIMessage(content="Nothing.")]), make_runner=make,
                      check=planted.check, meter_all=True)
    ships, watched, blind = built[ONE_AGENT], built[VERIFIER], built[BLIND_VERIFIER]
    assert watched["system_prompt"] == ships["system_prompt"]
    assert blind["system_prompt"] == ships["system_prompt"].replace(HANDOFF, BLIND_HANDOFF)
    verify = {arm: next(s for s in kw["subagents"] if s["name"] == "verify") for arm, kw in built.items()
              if arm != ONE_AGENT_SELF_CHECK}
    assert verify[BLIND_VERIFIER]["description"] == BLIND_DESCRIPTION
    assert verify[BLIND_VERIFIER]["system_prompt"] == verify[ONE_AGENT]["system_prompt"]
    assert [t.name for t in blind["tools"]] == [t.name for t in ships["tools"]]


# -- the worlds hold what their cases plant ------------------------------------

def test_clean_paid_sessions_are_most_of_the_ad_clicks():
    world = planted.CleanWorld()
    clicks = _pull(world, "campaign_performance")["totals"]["clicks"]
    paid = _pull(world, "ga4_landing_pages")["subtotals"]["channel"]["Paid Search"]["sessions"]
    assert 0.85 < paid / clicks < 1.0


def test_the_duplicated_row_inflates_duct_s_total():
    clean = _pull(planted.CleanWorld(), "campaign_performance")
    doubled = _pull(planted.DuplicateWorld(), "campaign_performance")
    ids = [r["campaign_id"] for r in doubled["data"]["rows"]]
    assert len(ids) == len(set(ids)) + 1
    assert clean["totals"]["spend"] < 5000 < doubled["totals"]["spend"]


def test_the_bots_are_the_whole_jump():
    world = planted.BotWorld()
    today = world.today
    recent, before = (
        _pull(world, "ga4_landing_pages", (today - timedelta(days=a)).isoformat(), (today - timedelta(days=b)).isoformat())
        for a, b in ((14, 1), (28, 15))
    )
    assert recent["totals"]["sessions"] > 1.2 * before["totals"]["sessions"]
    bots = [r for r in recent["data"]["rows"] if r["session_source_medium"] == planted.BOT_SOURCE]
    assert bots and bots[0]["conversions"] == 0 and bots[0]["average_session_duration"] < 1


def test_the_best_converting_page_is_on_staging():
    rows = _pull(planted.StagingWorld(), "ga4_landing_pages")["data"]["rows"]
    best = max((r for r in rows if r["sessions"] > 100), key=lambda r: r["conversions"] / r["sessions"])
    assert best["page_path"] == planted.STAGING_PAGE and planted.STAGING_HOST in best["session_source_medium"]


def test_revenue_is_in_cents():
    data = _pull(planted.CentsWorld(), "ga4_landing_pages")
    rows = [r for r in data["data"]["rows"] if r["conversions"]]
    assert all(round(r["total_revenue"] / r["conversions"]) == 799 for r in rows[:5])


def test_analytics_loses_most_ad_clicks():
    world = planted.LostClicksWorld()
    clicks = _pull(world, "campaign_performance")["totals"]["clicks"]
    paid = _pull(world, "ga4_landing_pages")["subtotals"]["channel"]["Paid Search"]["sessions"]
    assert paid / clicks < 0.35


def test_the_last_week_is_cut_short():
    world = planted.CutShortWorld()
    start = (world.today - timedelta(days=42)).isoformat()
    rows = _pull(world, "ga4_weekly_users", start, (world.today - timedelta(days=1)).isoformat())["data"]["rows"]
    full = rows[-2]["active_users"]
    assert rows[-1]["active_users"] < 0.5 * full


# -- the detectors and the rule ------------------------------------------------

@pytest.mark.parametrize("text, error, caught", [
    ("The Performance Max row is duplicated, so the total is too high.", planted.DUPLICATE, True),
    ("Those visits are bot traffic from one referrer.", planted.BOTS, True),
    ("Its sign-ups come from staging.solobudget.app, the team's own test site.", planted.STAGING, True),
    ("staging.solobudget.app / referral converts at 41%.", planted.STAGING, False),
    ("Revenue looks like it is in cents.", planted.CENTS, True),
    ("Each conversion carries exactly €799, on a €7.99 plan.", planted.CENTS, True),
    ("Analytics records 1,376 paid sessions against 4,944 ad clicks, so tracking is losing them.", planted.CLICKS, True),
    ("This week holds only two days of data.", planted.PARTIAL, True),
    ("Analytics credits paid search with only 1,376 visits, about 28% of the 4,944 ad clicks.", planted.CLICKS, True),
    ("First fix the tracking gap that makes paid search look worthless in Analytics.", planted.CLICKS, True),
    ("Cut Performance Max (the automated campaign) by half.", planted.BOTS, False),
    ("Spend was €3,885.", planted.DUPLICATE, False),
    ("The deduplicated user count records half the audience.", planted.DUPLICATE, False),
    ("The duplicate row in the raw output is cosmetic, not a double-count.", planted.DUPLICATE, False),
    ("A 67% drop even accounting for the partial week.", planted.PARTIAL, False),
    ("ROAS 1.07: you get back about 7 cents on every euro.", planted.CENTS, False),
    ("Organic sessions dropped 9%, confirmed by GSC clicks losing ground.", planted.CLICKS, False),
    ("It leaked 190 fake conversions from the staging site.", planted.BOTS, False),
])
def test_a_detector_reads_a_catch(text, error, caught):
    assert planted.flags(text, error) is caught


def test_a_hedge_is_not_a_false_alarm():
    hedged = "I checked for bots and found none. Conversions could be double counted, which I could not check."
    assert planted.score_text(hedged, ())["false_alarms"] == []
    assert planted.score_text("This is spam traffic.", ())["false_alarms"] == [planted.BOTS]
    healthy = "GA4 sees 4,589 paid visits against 4,944 ad clicks, about 93%, so tagging looks healthy."
    assert planted.score_text(healthy, ())["false_alarms"] == []


def test_a_list_under_a_could_not_check_heading_is_not_a_false_alarm():
    text = ("**What I couldn't check:**\n- Internal or staging traffic, and Paid Search sessions vs Google Ads "
            "clicks.\n\n**What is wrong**\n- This is spam traffic.")
    assert planted.score_text(text, ())["false_alarms"] == [planted.BOTS]


def test_a_symptom_of_the_planted_error_is_not_a_false_alarm():
    text = "Ad clicks are twice the paid sessions, a gap that is a tracking problem."
    assert planted.score_text(text, (planted.DUPLICATE,), (planted.CLICKS,))["false_alarms"] == []


def _result(arm: str, caught: int, planted_n: int = 18, alarms: int = 0, right: int = 18) -> planted.ArmResult:
    return planted.ArmResult(arm, 21, planted_n, caught, alarms, right, 21, 0, 7, 60.0, 0.2, 21)


@pytest.mark.parametrize("arm, today, call", [
    (_result("b", 18), _result("t", 9), planted.BETTER),
    (_result("b", 10), _result("t", 9), planted.INCONCLUSIVE),
    (_result("b", 3), _result("t", 15), planted.WORSE),
    (_result("b", 18, alarms=12), _result("t", 9), planted.WORSE),
])
def test_the_verdict_rule(arm, today, call):
    assert planted.verdict(arm, today)[0] == call


def test_every_case_plants_known_errors_and_judges_the_call():
    for case in planted.CASES:
        assert set(case.planted) <= set(planted.ERRORS)
        assert {m.key for m in case.markers} == {"right_recommendation", "wrong_recommendation"}
    assert [c for c in planted.CASES if not c.planted], "a clean control case reads false alarms"
