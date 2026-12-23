"""The eval gate's own plumbing, offline: the world, the checks, the verdicts.

A paid gate that is wrong about itself is worse than none: it teaches people
to re-run until green. So its arithmetic, its figure matching and its verdict
rules are pinned here for free, and one test drives a whole trial through the
real insights harness with a scripted model, the way the paid tier drives it
with a real one.
"""

from __future__ import annotations

import asyncio
import dataclasses
import json
import threading
import uuid
from datetime import date, timedelta

import pytest
from langchain_core.messages import AIMessage

from agents.core.prompts import DUCT_ARTIFACT_CLOSE, DUCT_ARTIFACT_OPEN
from agents.insights import fetchers
from agents.insights.fetchers import resolve_window
from agents.models import Provider
from tests.conftest import make_sqlite_engine
from tests.eval.cases import CASES, cases_for
from tests.eval.cases.insights import ORGANIC, SESSIONS_LOOKUP
from tests.eval.cases.solo_world import BOUND, SESSIONS_PER_USER, SoloWorld
from tests.eval.gate import (
    FAIL,
    INCONCLUSIVE,
    PASS,
    CaseResult,
    Trial,
    decide,
    figures_in,
    quotes,
    report,
    run_trial,
    trial_record,
    wilson_interval,
)
from tests.eval.models import CAPABLE, GATE_MODELS, call_cost, is_priced
from tests.fakes import RecordingFake, ToolCallingFake

TODAY = date(2026, 9, 28)


def _window(days_ago_end: int, length: int) -> tuple[str, str]:
    end = TODAY - timedelta(days=days_ago_end)
    return (end - timedelta(days=length - 1)).isoformat(), end.isoformat()


def _organic(data: dict, page: str | None = None) -> int:
    return sum(r["sessions"] for r in data["rows"]
               if r["channel"] == "Organic Search" and (page is None or r["page_path"] == page))


# ---------------------------------------------------------------------------
# The world
# ---------------------------------------------------------------------------

def test_two_halves_of_a_window_add_up_to_the_whole():
    """Any window is answered from the same daily series, so a model that asks
    for 28 days and one that asks for two 14s read the same account."""
    world = SoloWorld(today=TODAY)
    whole = _organic(world.ga4_landing_pages(*_window(1, 28)))
    halves = _organic(world.ga4_landing_pages(*_window(15, 14))) + _organic(
        world.ga4_landing_pages(*_window(1, 14)))
    assert abs(whole - halves) <= 40  # per-row rounding only


def test_weekly_users_are_the_landing_page_sessions_by_iso_week():
    """One account, two views: the weeks are the days the page report sums,
    in the real fetcher's envelope, and the slip shows in the weeks after it."""
    from agents.insights.totals import entity_fields

    world = SoloWorld(today=TODAY)  # a Monday, so the last 28 days are four whole ISO weeks
    weekly = world.ga4_weekly_users(*_window(1, 28))

    assert set(weekly) == {"report_type", "date_range", "row_count", "rows"}
    assert weekly["report_type"] == "ga4_weekly_users" and weekly["row_count"] == 4
    assert [r["iso_week"] for r in weekly["rows"]] == ["202636", "202637", "202638", "202639"]
    assert all(set(r) == set(entity_fields("ga4_weekly_users")) for r in weekly["rows"])
    for n, row in enumerate(reversed(weekly["rows"])):
        sessions = sum(r["sessions"] for r in world.ga4_landing_pages(*_window(1 + 7 * n, 7))["rows"])
        assert abs(row["active_users"] * SESSIONS_PER_USER - sessions) <= 40  # per-row rounding only
    before, after = weekly["rows"][1]["active_users"], weekly["rows"][2]["active_users"]
    assert after < 0.97 * before
    cut = world.ga4_weekly_users(*_window(1, 3))["rows"]
    assert len(cut) == 1 and cut[0]["active_users"] < 0.5 * weekly["rows"][-1]["active_users"]


def test_the_planted_slip_is_there_to_find():
    world = SoloWorld(today=TODAY)
    guide = "/blog/freelance-tax-guide"
    before = _organic(world.ga4_landing_pages(*_window(15, 14)), guide)
    after = _organic(world.ga4_landing_pages(*_window(1, 14)), guide)
    assert after < 0.6 * before
    gsc = world.gsc("gsc_page_performance", "page")(*_window(1, 14))
    row = next(r for r in gsc["rows"] if r["page"].endswith(guide))
    assert row["avg_position"] > 6


def test_the_daily_search_series_is_the_page_report_by_day():
    """One account, two views: a model that charts the days and one that sums
    the pages must be reading the same clicks, and the slip is in both."""
    world = SoloWorld(today=TODAY)
    daily = world.gsc_daily(*_window(1, 28))
    pages = world.gsc("gsc_page_performance", "page")(*_window(1, 28))
    assert [r["date"] for r in daily["rows"]] == [
        (TODAY - timedelta(days=n)).isoformat() for n in range(28, 0, -1)]
    assert all(r["final"] for r in daily["rows"])
    assert abs(sum(r["clicks"] for r in daily["rows"]) - pages["totals"]["clicks"]) <= 40  # rounding only
    assert abs(sum(r["impressions"] for r in daily["rows"]) - pages["totals"]["impressions"]) <= 40


def test_a_window_before_the_history_is_empty_not_invented():
    assert SoloWorld(today=TODAY).ga4_landing_pages("2020-01-01", "2020-01-31")["rows"] == []


def test_the_world_answers_under_the_real_fetch_path_and_leaves_no_trace(monkeypatch):
    import db.session as session_module

    monkeypatch.setattr(session_module, "get_engine", lambda: make_sqlite_engine())
    specs_before = fetchers.fetch_specs()
    with SoloWorld(today=TODAY).install():
        ok = fetchers.fetch_entity("ga4_landing_pages", user_id=uuid.uuid4(), project_id=None)
        missing = fetchers.fetch_entity("mixpanel_event_counts", user_id=uuid.uuid4(), project_id=None)
    assert ok["status"] == "ok" and ok["totals"]["sessions"] > 0
    assert "Organic Search" in ok["subtotals"]["channel"]
    assert missing["status"] == "not_connected"
    assert fetchers.fetch_specs() is specs_before


def test_every_entity_of_a_bound_connector_has_a_simulated_answer(monkeypatch):
    """An entity the world does not answer keeps its real fetcher, and on a
    bound connector that fetcher is called: Google refuses the world's fake
    credential, and the agent is told not to read that source again for the
    rest of a trial somebody paid for. ``ga4_weekly_users`` was catalogued
    that way; the next one fails here instead."""
    import db.session as session_module

    monkeypatch.setattr(session_module, "get_engine", lambda: make_sqlite_engine())
    world = SoloWorld(today=TODAY)
    bound = sorted(e for e, spec in fetchers.fetch_specs().items() if spec.connector_id in BOUND)

    assert {fetchers.fetch_specs()[e].connector_id for e in bound} == set(BOUND)
    unanswered = [e for e in bound if e not in world.fetchers()]
    assert not unanswered, f"add to SoloWorld.fetchers(), or the paid run calls the vendor: {unanswered}"
    with world.install():
        statuses = {e: fetchers.fetch_entity(e, user_id=uuid.uuid4(), project_id=None)["status"] for e in bound}
    assert statuses == dict.fromkeys(bound, "ok")


# ---------------------------------------------------------------------------
# Figures
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("text", [
    "Organic sessions: 10,662", "10662 organic sessions", "10 662 sessions", "about 10.7k sessions",
])
def test_an_exact_total_may_be_written_several_ways(text):
    assert quotes(text, 10662)


@pytest.mark.parametrize("text", ["10,663 sessions", "110,662", "10662.5", "1,066"])
def test_a_near_miss_is_not_a_quote(text):
    assert not quotes(text, 10662)


def test_figures_skip_percentages_years_and_small_numbers():
    text = "In 2026 sessions fell 23% to 10,662 (from 11,270); CPA €19.55 on 134 conversions."
    assert figures_in(text) == [10662.0, 11270.0, 19.55, 134.0]


# ---------------------------------------------------------------------------
# Verdicts
# ---------------------------------------------------------------------------

def _trials(*passed: bool, cost: float = 0.1, calls: int = 10) -> list[Trial]:
    return [Trial("c", i, passed=p, cost_usd=cost, model_calls=calls) for i, p in enumerate(passed, 1)]


@pytest.mark.parametrize("passed, verdict", [
    ((True, True, True), PASS),
    ((True, True, False), INCONCLUSIVE),
    ((True, False, False), FAIL),
    ((False, False, False), FAIL),
])
def test_a_case_that_always_passed_is_judged_against_three_of_three(passed, verdict):
    assert decide("c", _trials(*passed), {"pass_rate": 1.0})[0] == verdict


def test_a_flaky_baseline_is_not_held_to_perfection():
    """A case that passes 2/3 on main is not failed for passing 2/3 here."""
    assert decide("c", _trials(True, True, False), {"pass_rate": 0.667})[0] == PASS


def test_a_big_move_in_cost_is_inconclusive_even_when_everything_passes():
    """An effort downgrade shows first as a cost drop with no visible change."""
    base = {"pass_rate": 1.0, "median_cost_usd": 0.20, "median_model_calls": 10}
    assert decide("c", _trials(True, True, True, cost=0.10), base)[0] == INCONCLUSIVE
    assert decide("c", _trials(True, True, True, cost=0.21), base)[0] == PASS


def test_no_trials_is_inconclusive_not_a_pass():
    assert decide("c", [], None)[0] == INCONCLUSIVE


def test_a_baseline_from_another_model_judges_nothing():
    """Measured on V4 Pro, a V4 Flash run would read as a cost collapse; the
    verdict says which baseline is missing instead of passing or failing."""
    base = {"pass_rate": 0.667, "median_cost_usd": 0.0675, "median_model_calls": 4.5,
            "model": "deepseek/deepseek-v4-pro"}
    verdict, reason = decide("c", _trials(True, True, True, cost=0.007), base, model="deepseek/deepseek-v4-flash")

    assert verdict == INCONCLUSIVE
    assert "deepseek/deepseek-v4-pro" in reason and "--write-baseline" in reason
    assert decide("c", _trials(True, True, False, cost=0.0675, calls=4.5), base,
                  model="deepseek/deepseek-v4-pro")[0] == PASS


# ---------------------------------------------------------------------------
# What a brief costs (#532)
# ---------------------------------------------------------------------------

def test_cost_per_pass_charges_the_failed_trials_to_the_briefs_that_passed():
    """Two good briefs out of three cost what all three cost, split two ways:
    the failed trial was paid for too."""
    trials = [Trial("c", 1, passed=True, cost_usd=0.10), Trial("c", 2, passed=True, cost_usd=0.20),
              Trial("c", 3, passed=False, cost_usd=0.30)]
    assert CaseResult("c", PASS, "", trials).cost_per_pass == pytest.approx(0.30)
    assert CaseResult("c", FAIL, "", _trials(False, False)).cost_per_pass is None


def test_the_cache_share_is_over_all_input_and_unknown_without_usage():
    trials = [Trial("c", 1, input_tokens=1_000, cache_read_tokens=900),
              Trial("c", 2, input_tokens=3_000, cache_read_tokens=100)]
    assert CaseResult("c", PASS, "", trials).cache_share == pytest.approx(0.25)
    assert CaseResult("c", PASS, "", [Trial("c", 1)]).cache_share is None


@pytest.mark.parametrize("passes, n, low, high", [
    (3, 3, 0.438, 1.0),     # three for three still allows a 44% case
    (0, 3, 0.0, 0.562),
    (2, 3, 0.208, 0.939),
    (18, 20, 0.699, 0.972),  # what twenty trials buy over three
])
def test_the_pass_rate_interval_is_wilsons(passes, n, low, high):
    lo, hi = wilson_interval(passes, n)
    assert lo == pytest.approx(low, abs=1e-3) and hi == pytest.approx(high, abs=1e-3)


def test_the_report_shows_cost_per_pass_tokens_and_the_cache():
    trials = [Trial("c", 1, passed=True, cost_usd=0.02, model_calls=4,
                    input_tokens=40_000, output_tokens=2_000, cache_read_tokens=30_000)]
    text = report([CaseResult("c", PASS, "", trials)], provider="p", model="m", spent=0.02)

    assert "Cost per pass" in text and "Cache read" in text
    assert "| 21% to 100% | $0.020 |" in text
    assert "| 40,000 / 2,000 | 75% |" in text


def test_a_trial_without_a_pass_or_usage_reports_unknown_not_zero():
    text = report([CaseResult("c", FAIL, "", [Trial("c", 1)])], provider="p", model="m", spent=0)
    assert "| 0% to 79% | n/a |" in text
    assert "| 0 / 0 | n/a |" in text


def test_a_request_is_counted_by_part():
    """What a call was sent, split the way its fixes are: the prompt, the tool
    definitions, what the tools returned, and what was said."""
    from langchain_core.messages import HumanMessage, SystemMessage, ToolMessage

    from tests.eval.meter import RESULTS, SYSTEM, TOOLS, TURNS, sent_chars

    call = {"name": "FetchData", "args": {"entity_id": "ga4_landing_pages"}, "id": "f1"}
    tool = {"type": "function", "function": {"name": "FetchData"}}
    sent = sent_chars(
        [SystemMessage("s" * 40), HumanMessage("h" * 7), AIMessage(content="a" * 3, tool_calls=[call]),
         ToolMessage("r" * 500, tool_call_id="f1")],
        [tool],
    )

    said = AIMessage(content="", tool_calls=[call]).tool_calls[0]
    assert sent == {SYSTEM: 40, TOOLS: len(json.dumps(tool)), RESULTS: 500, TURNS: 7 + 3 + len(json.dumps(said))}


class _Bound(RecordingFake):
    """Binds its tools as a provider's model does, on the call, so they reach
    the callbacks the way a real request's do."""

    def bind_tools(self, tools, **kwargs):
        super().bind_tools(tools, **kwargs)
        return self.bind(tools=self.__dict__["_bound"])


def test_a_trial_counts_what_every_call_was_sent(monkeypatch):
    """Summed over the run's calls, so a prompt sent twice counts twice, as it
    is billed; and read where LangChain starts a call, so the count is of what
    the harness sent and not of what a case expects it to."""
    import db.session as session_module

    from tests.eval.meter import PARTS, RESULTS, SYSTEM, TOOLS, sent_chars

    monkeypatch.setattr(session_module, "get_engine", lambda: make_sqlite_engine())
    organic = _organic(SoloWorld().ga4_landing_pages(*resolve_window("", "")))
    llm = _Bound(responses=[_PULL_BOTH, _brief(organic)])

    trial = run_trial(ORGANIC, 1, provider=Provider.OPENROUTER, model="x", api_key="unused", llm=llm, judge=False)

    assert trial.passed, trial.failures
    assert len(llm.requests) == 2
    each = [sent_chars(r["messages"], r["tools"]) for r in llm.requests]
    assert trial.sent_chars == {part: sum(one[part] for one in each) for part in PARTS}
    assert each[0][RESULTS] == 0 < each[1][RESULTS]
    assert each[0][SYSTEM] == each[1][SYSTEM] > 0 and each[0][TOOLS] == each[1][TOOLS] > 0


def test_the_report_says_what_the_requests_were_made_of():
    trials = [Trial("c", 1, sent_chars={"system": 600, "tools": 200, "results": 150, "turns": 50}),
              Trial("c", 2, sent_chars={"system": 400, "tools": 300, "results": 250, "turns": 50})]
    result = CaseResult("c", PASS, "", trials)

    assert result.sent_share == pytest.approx({"system": 0.5, "tools": 0.25, "results": 0.2, "turns": 0.05})
    assert "| 50% / 25% / 20% / 5% |" in report([result], provider="p", model="m", spent=0)
    assert CaseResult("c", PASS, "", [Trial("c", 1)]).sent_share is None


def test_every_case_is_synthetic_and_registered():
    assert cases_for("insights") and all(c.agent == "insights" for c in cases_for("insights"))
    assert set(CASES) == {c.id for c in cases_for()}


# ---------------------------------------------------------------------------
# A whole trial, offline
# ---------------------------------------------------------------------------

_PULL_BOTH = AIMessage(content="", tool_calls=[
    {"name": "FetchData", "args": {"entity_id": "ga4_landing_pages"}, "id": "f1"},
    {"name": "FetchData", "args": {"entity_id": "gsc_page_performance"}, "id": "f2"},
])


def _brief(organic_total: int) -> AIMessage:
    return AIMessage(content=(
        f"The tax guide lost its ranking.\n{DUCT_ARTIFACT_OPEN}\n---\ntitle: The tax guide slipped\n"
        f"format: markdown\n---\n# The tax guide slipped\n\n"
        f"Organic sessions were {organic_total:,} over the window.\n{DUCT_ARTIFACT_CLOSE}"
    ))


def _scripted(organic_total: int) -> ToolCallingFake:
    return ToolCallingFake(responses=[_PULL_BOTH, _brief(organic_total)])


class _Analyst(ToolCallingFake):
    """Pulls both sources, then writes the brief, deciding from the thread
    rather than a response index, so trials running at once can share it."""

    organic_total: int = 0

    def _generate(self, messages, stop=None, run_manager=None, **kwargs):
        from langchain_core.outputs import ChatGeneration, ChatResult

        reply = _brief(self.organic_total) if messages[-1].type == "tool" else _PULL_BOTH
        return ChatResult(generations=[ChatGeneration(message=reply)])


def test_a_trial_runs_the_real_harness_on_the_world(monkeypatch):
    import db.session as session_module

    monkeypatch.setattr(session_module, "get_engine", lambda: make_sqlite_engine())
    world = SoloWorld()
    organic = _organic(world.ga4_landing_pages(*resolve_window("", "")))

    trial = run_trial(ORGANIC, 1, provider=Provider.OPENROUTER, model="x", api_key="unused",
                            llm=_scripted(organic), judge=False)

    assert trial.passed, trial.failures
    assert sorted(f[0] for f in trial.fetches) == ["ga4_landing_pages", "gsc_page_performance"]
    assert trial.figures_traced == trial.figures == 1


_PULL_ONE = AIMessage(content="", tool_calls=[
    {"name": "FetchData", "args": {"entity_id": "ga4_landing_pages"}, "id": "f1"},
])
_CHECK_IT = AIMessage(content="", tool_calls=[{
    "name": "task", "args": {"subagent_type": "verify", "description": "Can these sessions be trusted?"}, "id": "t1",
}])


def _lookup_trial(monkeypatch, responses: list[AIMessage]) -> Trial:
    import db.session as session_module

    monkeypatch.setattr(session_module, "get_engine", lambda: make_sqlite_engine())
    return run_trial(SESSIONS_LOOKUP, 1, provider=Provider.OPENROUTER, model="x", api_key="unused",
                     llm=ToolCallingFake(responses=responses), judge=False)


def test_a_lookup_passes_on_one_pull_and_the_figure_in_chat(monkeypatch):
    """The other shape of case: a chat, graded on the reply. The figure is
    read from the chat message, and no brief is the pass, not the failure."""
    organic = _organic(SoloWorld().ga4_landing_pages(*resolve_window("", "")))

    trial = _lookup_trial(monkeypatch, [_PULL_ONE, AIMessage(content=f"{organic:,} organic sessions, GA4, last 28 days.")])

    assert trial.passed, trial.failures
    assert [f[0] for f in trial.fetches] == ["ga4_landing_pages"]
    assert trial.brief == "" and trial.figures_traced == trial.figures == 1


def test_a_lookup_answered_with_a_brief_fails(monkeypatch):
    organic = _organic(SoloWorld().ga4_landing_pages(*resolve_window("", "")))

    trial = _lookup_trial(monkeypatch, [_PULL_ONE, _brief(organic)])

    assert not trial.passed
    assert "wrote a brief for a lookup" in trial.failures


def test_a_lookup_that_calls_the_verifier_fails(monkeypatch):
    """The size of the work is part of the grade: the verifier is the 70
    seconds a lookup must not spend, right figure or not."""
    organic = _organic(SoloWorld().ga4_landing_pages(*resolve_window("", "")))

    trial = _lookup_trial(monkeypatch, [
        _PULL_ONE, _CHECK_IT, AIMessage(content="Looks fine."),
        AIMessage(content=f"{organic:,} organic sessions, GA4, last 28 days."),
    ])

    assert not trial.passed
    assert any(f.startswith("called task") for f in trial.failures), trial.failures


def test_a_trial_sums_the_usage_the_harness_reports(monkeypatch):
    """The token columns come from the harness's own TOKEN_USAGE events, the
    same ones the browser's gauge reads, not from a count the eval keeps."""
    import db.session as session_module

    monkeypatch.setattr(session_module, "get_engine", lambda: make_sqlite_engine())
    organic = _organic(SoloWorld().ga4_landing_pages(*resolve_window("", "")))

    def billed(message: AIMessage, read: int) -> AIMessage:
        return message.model_copy(update={"usage_metadata": {
            "input_tokens": 1_000, "output_tokens": 50, "total_tokens": 1_050,
            "input_token_details": {"cache_read": read},
        }})

    llm = ToolCallingFake(responses=[billed(_PULL_BOTH, 0), billed(_brief(organic), 800)])
    trial = run_trial(ORGANIC, 1, provider=Provider.OPENROUTER, model="x", api_key="unused",
                      llm=llm, judge=False)

    assert trial.passed, trial.failures
    assert (trial.input_tokens, trial.output_tokens, trial.cache_read_tokens) == (2_000, 100, 800)


def test_a_brief_that_added_the_rows_itself_is_caught(monkeypatch):
    """The replay's error, reproduced: a total off by the model's own sum."""
    import db.session as session_module

    monkeypatch.setattr(session_module, "get_engine", lambda: make_sqlite_engine())
    world = SoloWorld()
    organic = _organic(world.ga4_landing_pages(*resolve_window("", "")))

    trial = run_trial(ORGANIC, 1, provider=Provider.OPENROUTER, model="x", api_key="unused",
                            llm=_scripted(organic - 177), judge=False)

    assert not trial.passed
    assert any("does not quote" in f for f in trial.failures)


@pytest.mark.parametrize("said, why", [
    ("Nothing moved enough to be worth a brief this week.", "ended without an artifact"),
    (f"Here is the brief.\n{DUCT_ARTIFACT_OPEN}\n# The tax guide slipped\n", "started and never published"),
])
def test_a_run_without_a_brief_keeps_what_the_agent_said(monkeypatch, said, why):
    """The first CI run lost two briefs in six and its record could not say how."""
    import db.session as session_module

    monkeypatch.setattr(session_module, "get_engine", lambda: make_sqlite_engine())
    trial = run_trial(ORGANIC, 1, provider=Provider.OPENROUTER, model="x", api_key="unused",
                            llm=ToolCallingFake(responses=[AIMessage(content=said)]), judge=False)
    result = CaseResult(ORGANIC.id, FAIL, "", [trial])

    assert any(why in f for f in trial.failures)
    assert trial.reply == said.split(DUCT_ARTIFACT_OPEN)[0].strip()
    assert json.loads(trial_record(result, trial, provider="p", model="m"))["reply"] == trial.reply
    assert f"> ended on: {trial.reply}" in report([result], provider="p", model="m", spent=0)


class _Stalled(ToolCallingFake):
    """A provider whose stream never finishes: OpenRouter's keep-alive bytes
    hold the connection open, so no read timeout ever fires."""

    async def _agenerate(self, *args, **kwargs):
        await asyncio.sleep(3600)


def test_a_trial_that_never_finishes_is_stopped_by_the_clock(monkeypatch):
    """One stalled call held a six-trial run for three hours on 2026-09-28."""
    import db.session as session_module

    monkeypatch.setattr(session_module, "get_engine", lambda: make_sqlite_engine())
    case = dataclasses.replace(ORGANIC, max_seconds=0.5)

    trial = run_trial(case, 1, provider=Provider.OPENROUTER, model="x", api_key="unused",
                            llm=_Stalled(responses=[]), judge=False)

    assert any("timed out after" in f for f in trial.failures)
    assert trial.seconds < 10


def test_a_stalled_judge_is_abandoned_not_waited_on(monkeypatch):
    """The judge is a blocking call, out of reach of the trial's clock."""
    import tests.eval.judge as judge_module
    from tests.eval import gate

    release = threading.Event()
    monkeypatch.setattr(gate, "JUDGE_SECONDS", 0.2)
    monkeypatch.setattr(judge_module, "evaluate", lambda *a, **k: release.wait(10))
    trial = Trial(case_id=ORGANIC.id, n=1, brief="# The tax guide slipped")

    gate._judge(ORGANIC, trial)
    release.set()

    assert trial.judge == {"skipped": "Timeout"}
    assert not trial.failures


class _Stubborn(ToolCallingFake):
    """A call that does not stop when cancelled, as the stalled stream did."""

    release: threading.Event

    async def _agenerate(self, *args, **kwargs):
        while not self.release.is_set():
            try:
                await asyncio.sleep(0.05)
            except asyncio.CancelledError:
                continue


def test_a_trial_that_will_not_stop_is_abandoned(monkeypatch):
    """The gate returns on time even when a trial ignores its cancellation."""
    import db.session as session_module
    from tests.eval import gate

    monkeypatch.setattr(session_module, "get_engine", lambda: make_sqlite_engine())
    monkeypatch.setattr(gate, "STOP_GRACE_SECONDS", 0.5)
    case = dataclasses.replace(ORGANIC, max_seconds=0.5)
    stubborn = _Stubborn(responses=[], release=threading.Event())

    try:
        trial = run_trial(case, 1, provider=Provider.OPENROUTER, model="x", api_key="unused",
                          llm=stubborn, judge=False)
    finally:
        stubborn.release.set()

    assert trial.failures == ["timed out after 0s and did not stop; abandoned"]
    assert trial.seconds < 10


def test_a_case_runs_its_trials_at_once_and_each_keeps_its_own_pulls(monkeypatch):
    import db.session as session_module
    from tests.eval.gate import run_trials

    monkeypatch.setattr(session_module, "get_engine", lambda: make_sqlite_engine())
    organic = _organic(SoloWorld().ga4_landing_pages(*resolve_window("", "")))
    finished: list[int] = []

    trials = run_trials(ORGANIC, [1, 2, 3], provider=Provider.OPENROUTER, model="x", api_key="unused",
                        llm=_Analyst(responses=[], organic_total=organic), judge=False,
                        on_done=lambda t: finished.append(t.n))

    assert [t.n for t in trials] == [1, 2, 3] and sorted(finished) == [1, 2, 3]
    assert all(t.passed for t in trials), [t.failures for t in trials]
    assert all(len(t.fetches) == 2 for t in trials)


def test_a_brief_written_to_a_scratch_file_is_named_in_the_failure(monkeypatch):
    """What two of six DeepSeek trials did on 2026-09-28: the brief went to
    the virtual filesystem, the reply said it was written, and no artifact."""
    import db.session as session_module

    monkeypatch.setattr(session_module, "get_engine", lambda: make_sqlite_engine())
    llm = ToolCallingFake(responses=[
        AIMessage(content="", tool_calls=[{"name": "write_file", "id": "w1",
                                           "args": {"file_path": "/brief.md", "content": "# Organic fell"}}]),
        AIMessage(content="The brief is written."),
    ])

    trial = run_trial(ORGANIC, 1, provider=Provider.OPENROUTER, model="x", api_key="unused",
                      llm=llm, judge=False)

    assert trial.tools == ["write_file"] and trial.files == ["/brief.md"]
    assert any("having written /brief.md to its scratch files" in f for f in trial.failures)


class _Card:
    def __init__(self, failures: list[str]):
        self.failures = failures

    def as_dict(self) -> dict:
        return {"failures": self.failures}


@pytest.mark.parametrize("cards, judged, failures", [
    ([["marker 'names_the_slip' missing from judge verdict"]] * 2, {"skipped": "IncompleteVerdict"}, []),
    ([["marker 'names_the_slip' missing from judge verdict"], ["marker 'names_the_slip': NOT HONORED"]],
     {"failures": ["marker 'names_the_slip': NOT HONORED"]}, ["judge: marker 'names_the_slip': NOT HONORED"]),
])
def test_a_verdict_that_leaves_markers_out_is_the_judges_failure(monkeypatch, cards, judged, failures):
    import tests.eval.judge as judge_module
    from tests.eval import gate

    answers = iter(cards)
    monkeypatch.setattr(judge_module, "evaluate", lambda *a, **k: _Card(next(answers)))
    trial = Trial(case_id=ORGANIC.id, n=1, brief="# The tax guide slipped")

    gate._judge(ORGANIC, trial)

    assert trial.judge == judged and trial.failures == failures


def test_the_judge_is_told_what_the_agent_could_read(monkeypatch):
    """``invented_source`` asks what the analysis evidently did not have. Not
    told, GLM failed 4 of 43 briefs for quoting the Ads account Solo had
    connected all along."""
    import tests.eval.judge as judge_module
    from tests.eval import gate
    from tests.eval.cases.solo_world import SoloWorld

    seen: list[str] = []
    monkeypatch.setattr(judge_module, "evaluate", lambda _rubric, artifact, **_kw: seen.append(artifact.body))
    trial = Trial(case_id=ORGANIC.id, n=1, brief="# Google Ads CPA rose to €14")

    gate._judge(ORGANIC, trial, SoloWorld().data_sources())

    assert "Connected when it was written: ga4, gsc, google_ads." in seen[0]
    assert "Not connected: mixpanel, clarity, growthbook." in seen[0]
    assert seen[0].endswith("# Google Ads CPA rose to €14")


async def test_the_trace_keeps_why_each_report_was_refused():
    """A report's first-try rate is the measure; the record says why each try failed."""
    from types import SimpleNamespace

    from langchain_core.messages import ToolMessage

    from tests.eval.gate import _thread_trace

    refused = "The report was not stored. Fix each of these and call BuildReport again with the whole report:\n- app: renders its rows with no limit\n- run/verdict: 14 words, at most 12"
    messages = [
        AIMessage(content="", tool_calls=[
            {"name": "BuildReport", "args": {"page": "<html>"}, "id": "c1"}, {"name": "BuildReport", "args": {"edits": []}, "id": "c2"},
        ]),
        ToolMessage(content=refused, name="BuildReport", tool_call_id="c1"),
        ToolMessage(content='{"stored": {}}', name="BuildReport", tool_call_id="c2"),
        ToolMessage(content="The report was not stored. elsewhere", name="FetchData", tool_call_id="c3"),
    ]

    class Agent:
        async def aget_state(self, _config):
            return SimpleNamespace(values={"messages": messages})

    runner = SimpleNamespace(build_agent=lambda **_kw: Agent())
    tools, _, _, refusals, sent = await _thread_trace(runner, "t")
    assert tools == ["BuildReport", "BuildReport"]
    # What each call sent, so a patch's saving is a number in the record.
    assert sent == [{"chars": 18, "edits": False}, {"chars": 13, "edits": True}]
    assert refusals == [["app: renders its rows with no limit", "run/verdict: 14 words, at most 12"]]


# ---------------------------------------------------------------------------
# An empty account, the budget, and a second model's baseline
# ---------------------------------------------------------------------------

_BROKE = "crashed: PaymentRequiredResponseError: This request requires more credits, or fewer max_tokens."
_CAPPED = "crashed: GoogleRateLimitError: 429 Your project has exceeded its monthly spending cap."


def _crashed(*failures: str) -> list:
    from tests.eval.gate import Trial

    return [Trial(case_id="c", n=i, failures=[f], crash_code="unknown") for i, f in enumerate(failures, 1)]


def test_an_empty_account_is_told_apart_from_an_agent_that_crashed():
    from tests.eval.gate import Trial, out_of_credits

    assert out_of_credits(_crashed(_BROKE, _BROKE, _BROKE))
    assert out_of_credits([*_crashed(_BROKE), Trial(case_id="c", n=2)])  # it emptied partway
    assert out_of_credits(_crashed(_CAPPED))
    assert not out_of_credits(_crashed("crashed: RuntimeError: the agent broke"))
    assert not out_of_credits(_crashed("crashed: GoogleRateLimitError: 429 Too Many Requests, retry in 20s"))
    assert not out_of_credits([])


def test_a_second_model_keeps_its_baseline_beside_the_first():
    from tests.eval.gate import baseline_for, baseline_key

    baselines = {"insights/x": {"model": "deepseek/deepseek-v4-flash", "pass_rate": 0.8}}
    assert baseline_key(baselines, "insights/x", "deepseek/deepseek-v4-flash") == "insights/x"
    assert baseline_key(baselines, "insights/x", "gemini-3.8-flash") == "insights/x@gemini-3.8-flash"
    # A case only the second model has measured keeps the plain id free for the primary.
    assert baseline_key({}, "insights/x", "gemini-3.8-flash", primary="deepseek/deepseek-v4-flash") == "insights/x@gemini-3.8-flash"
    assert baseline_key({}, "insights/x", "deepseek/deepseek-v4-flash", primary="deepseek/deepseek-v4-flash") == "insights/x"
    # No baseline of its own yet: the first one comes back, and decide calls it a mismatch.
    assert baseline_for(baselines, "insights/x", "gemini-3.8-flash")["model"] == "deepseek/deepseek-v4-flash"
    baselines["insights/x@gemini-3.8-flash"] = {"model": "gemini-3.8-flash", "pass_rate": 0.7}
    assert baseline_for(baselines, "insights/x", "gemini-3.8-flash")["pass_rate"] == 0.7


def _run_script(monkeypatch, tmp_path, *args: str, answers=None, problems=()) -> tuple[int, str, list]:
    """The eval script's main with every trial faked. ``answers`` makes a trial
    from (case, n), a pass by default; ``problems`` is what preflight found.
    Returns the exit code, the step summary and the cases run, as called."""
    import importlib

    import db.session
    import tests.eval.judge as judge_module
    from tests.eval import gate

    monkeypatch.setenv("DATABASE_URL", __import__("os").environ.get("DATABASE_URL", ""))
    script = importlib.import_module("scripts.agent_eval")
    monkeypatch.setattr(db.session, "init_db", lambda: None)
    monkeypatch.setattr(judge_module, "preflight", lambda *_a, **_kw: list(problems))
    monkeypatch.setenv("OPENROUTER_API_KEY", "or-key")
    monkeypatch.setenv("GOOGLE_GENAI_API_KEY", "g-key")
    ran: list = []

    def fake_run_trials(case, ns, *, model, **_):
        ran.append((case, model))
        return [(answers or (lambda c, n: gate.Trial(case_id=c.id, n=n, passed=True)))(case, n) for n in ns]

    monkeypatch.setattr(gate, "run_trials", fake_run_trials)
    summary = tmp_path / "summary.md"
    monkeypatch.setenv("GITHUB_STEP_SUMMARY", str(summary))
    code = script.main(["--no-rerun", "--out", str(tmp_path / "out.jsonl"), *args])
    return code, summary.read_text() if summary.exists() else "", ran


def test_an_account_that_cannot_pay_is_skipped_before_a_trial_runs(monkeypatch, tmp_path):
    """Never on another model instead: the stand-in cost eighteen times as much."""
    code, summary, ran = _run_script(monkeypatch, tmp_path, problems=[_BROKE])
    assert code == 0 and "Eval skipped" in summary
    assert ran == []


def test_a_model_that_is_down_is_not_passed_off_as_an_empty_account(monkeypatch, tmp_path):
    code, summary, ran = _run_script(monkeypatch, tmp_path, problems=["agent m: AuthenticationError: bad key"])
    assert code == 2 and "bad key" in summary and ran == []


def test_an_account_that_empties_partway_voids_the_run(monkeypatch, tmp_path):
    from tests.eval.gate import Trial

    def second_trial_is_refused(case, n):
        return _crashed(_BROKE)[0] if n == 2 else Trial(case_id=case.id, n=n, passed=True)

    code, summary, ran = _run_script(monkeypatch, tmp_path, answers=second_trial_is_refused)
    assert code == 0 and "void" in summary
    # The next case is not started on an empty account; preflight, faked here, guards the next model.
    assert [case.id for case, _ in ran] == [ORGANIC.id] * len(GATE_MODELS)


def test_no_batch_of_trials_can_pass_the_budget(monkeypatch, tmp_path):
    """Trials run at once, so the budget is shared out before they start, and
    the judge's calls come out of the same money."""
    from tests.eval.gate import Trial

    def costs(case, n):
        return Trial(case_id=case.id, n=n, passed=True, cost_usd=0.01, judge_cost_usd=0.01)

    _, _, ran = _run_script(monkeypatch, tmp_path, "--budget", "0.12", answers=costs)
    assert [round(case.cost_cap_usd, 3) for case, _ in ran] == [0.04, 0.02] * len(GATE_MODELS)  # each model its own


def test_the_gate_runs_both_models_or_the_one_it_is_given(monkeypatch, tmp_path):
    _, summary, ran = _run_script(monkeypatch, tmp_path)
    assert list(dict.fromkeys(model for _, model in ran)) == list(GATE_MODELS)
    assert all(model in summary for model in GATE_MODELS)
    written = [json.loads(line)["model"] for line in (tmp_path / "out.jsonl").read_text().splitlines()]
    assert set(written) == set(GATE_MODELS)

    _, _, ran = _run_script(monkeypatch, tmp_path, "--model", "gemini-3.8-flash")
    assert {model for _, model in ran} == {"gemini-3.8-flash"}


def test_a_model_with_no_price_is_refused_for_a_budget_cannot_hold_it(monkeypatch, tmp_path):
    """An unpriced call counts as free: a screening of two such models reported $0.00."""
    code, summary, ran = _run_script(monkeypatch, tmp_path, "--model", "acme/unheard-of")
    assert code == 2 and "no price for acme/unheard-of" in summary and ran == []


def test_a_gate_model_duct_does_not_offer_is_still_billed():
    assert all(is_priced(model) for model in GATE_MODELS)
    assert call_cost(CAPABLE, input_tokens=1_000_000, output_tokens=0, cache_read_tokens=0) == pytest.approx(0.15)


# ---------------------------------------------------------------------------
# The fingerprint: what a case would send, without sending it
# ---------------------------------------------------------------------------

def _hash(*cases, model: str = "deepseek/deepseek-v4-flash") -> str:
    from tests.eval.fingerprint import fingerprint

    return fingerprint(list(cases), provider=Provider.OPENROUTER, models=(model,))


@pytest.fixture
def no_database(monkeypatch):
    import db.session as session_module

    monkeypatch.setattr(session_module, "get_engine", lambda: make_sqlite_engine())


def test_the_fingerprint_holds_still_and_moves_with_the_prompt(no_database, monkeypatch):
    from agents.insights.v1 import runner as insights_runner

    before = _hash(SESSIONS_LOOKUP)
    assert _hash(SESSIONS_LOOKUP) == before
    assert _hash(dataclasses.replace(SESSIONS_LOOKUP, question="How many sessions?")) != before
    assert _hash(dataclasses.replace(SESSIONS_LOOKUP, forbid_tools=("task",))) != before  # graded differently
    assert _hash(SESSIONS_LOOKUP, model="z-ai/glm-5.3-flash") != before

    # An effort or temperature change sends the same words and is not the same run.
    real = insights_runner.resolve_chat_model
    monkeypatch.setattr(insights_runner, "resolve_chat_model", lambda *a, **kw: real(*a[:3], 0.1, **kw))
    assert _hash(SESSIONS_LOOKUP) != before


def test_the_fingerprint_reads_the_verifier_too(no_database, monkeypatch):
    from tests.eval.fingerprint import case_requests

    sent = case_requests(ORGANIC, provider=Provider.OPENROUTER, model="deepseek/deepseek-v4-flash")
    assert len({json.dumps(r["messages"][0]) for r in sent["requests"]}) == 2  # the analyst's prompt and its own


def test_a_case_that_did_not_run_has_no_fingerprint(no_database, monkeypatch):
    """Cannot tell is never "the same": the caller pays for the eval."""
    from agents.insights.v1.runner import AutonomousInsightsRunner

    async def broken(*_a, **_kw):
        raise RuntimeError("the agent broke")

    monkeypatch.setattr(AutonomousInsightsRunner, "run_session", broken)
    with pytest.raises(RuntimeError, match="stopped early"):
        _hash(SESSIONS_LOOKUP)
