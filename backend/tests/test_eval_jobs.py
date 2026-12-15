"""The canvas eval's jobs: each read as its persona, each planted story off unless
a job asks for it, and each suite made of jobs that exist.

The jobs come from the customers' frequent and critical pains (2026-12-15);
an experiment picks the suite it can move (``scripts/canvas_eval.py --suite``).
"""

from __future__ import annotations

from datetime import date, timedelta

import pytest

from agents.models import ModelName, Provider
from tests.eval.cases import canvas
from tests.eval.cases import solo_world as world
from tests.eval.personas import PAGES, judge_persona

TODAY = date(2026, 12, 15)


def _window(start: int, end: int) -> tuple[str, str]:
    return (TODAY - timedelta(days=start)).isoformat(), (TODAY - timedelta(days=end)).isoformat()


def test_every_suite_names_jobs_that_exist_and_every_job_names_who_asks():
    for suite, jobs in canvas.SUITES.items():
        missing = [job for job in jobs if f"canvas/{job}" not in canvas.BY_ID]
        assert not missing, f"suite {suite} names jobs that do not exist: {missing}"
    for task in canvas.TASKS:
        assert task.persona in PAGES, task.id
        task.world()  # a story that does not exist raises here
    for job in (*canvas.CALLS, *canvas.BOARDS, *canvas.TURNS_ON, *canvas.ONE_PAGE):
        assert job in canvas.BY_ID, job
    queues = {canvas.IN_A_PROJECT, canvas.ON_A_BOARD}
    assert all(set(canvas.arms_for(t)) <= queues for t in canvas.TASKS if t.follow_ups), \
        "a later message needs an arm that queues it"


@pytest.mark.parametrize(("persona", "opens"), [
    ("solo", "You are Priya, and you run the business"),
    ("marketer", "You are Sam, and you run the marketing of the business in the project's facts, for its owner"),
    ("team", "You are Dana, the owner,"),
])
def test_each_persona_reads_as_its_own_person_in_solo_s_business(persona, opens):
    said = judge_persona(persona)
    assert said.startswith(opens)
    assert "Northside" not in said and "booking-software" not in said, "the persona's own business is not Solo"


def test_a_story_is_off_unless_a_job_asks_for_it():
    plain, asked = world.SoloWorld(today=TODAY), world.SoloWorld(today=TODAY, story="")
    for entity, fetch in plain.fetchers().items():
        assert fetch(*_window(30, 1)) == asked.fetchers()[entity](*_window(30, 1)), entity
    with pytest.raises(ValueError):
        world.SoloWorld(story="no-such-story")


def test_a_broken_tag_drops_ga4_s_sign_ups_and_nothing_else():
    plain, broken = world.SoloWorld(today=TODAY), world.SoloWorld(today=TODAY, story=world.TAG_BREAK)

    def conversions(w, source, days):
        rows = (w.ga4_landing_pages if source == "ga4" else w.campaign_performance)(*days)["rows"]
        return sum(r["conversions"] for r in rows)

    recent, before = _window(world.TAG_BREAK_DAYS, 1), _window(12, 6)
    assert conversions(broken, "ga4", recent) < 0.15 * conversions(plain, "ga4", recent)
    assert conversions(broken, "ga4", before) == pytest.approx(conversions(plain, "ga4", before), rel=0.02)
    assert conversions(broken, "ads", recent) == conversions(plain, "ads", recent), "Ads counts with its own tag"
    sessions = lambda w: sum(r["sessions"] for r in w.ga4_landing_pages(*recent)["rows"])  # noqa: E731
    assert sessions(broken) == sessions(plain)
    # By day it is a cliff, on the day the tag broke, and the visits do not move.
    days = broken.ga4_daily(*_window(10, 1))["rows"]
    assert min(r["conversions"] for r in days[:5]) > 5 * max(r["conversions"] for r in days[5:])
    assert [r["sessions"] for r in days] == [r["sessions"] for r in plain.ga4_daily(*_window(10, 1))["rows"]]


def test_wasted_terms_take_spend_bring_nothing_and_still_add_up_to_the_campaigns():
    w = world.SoloWorld(today=TODAY, story=world.WASTED_TERMS)
    rows = w.fetchers()["search_terms"](*_window(30, 1))["rows"]
    wasted = [r for r in rows if r["search_term"] in {t for t, *_ in world._WASTE}]
    assert wasted and all(r["conversions"] == 0 for r in wasted)
    assert sum(r["spend"] for r in wasted) / sum(r["spend"] for r in rows) == pytest.approx(0.15, abs=0.01)
    campaigns = sum(r["conversions"] for r in w.campaign_performance(*_window(30, 1))["rows"])
    assert sum(r["conversions"] for r in rows) == pytest.approx(campaigns, abs=1.0)


def test_a_page_clicked_less_keeps_its_rank_and_its_impressions():
    def invoice(w, days):
        rows = w.gsc("gsc_page_performance", "page")(*days)["rows"]
        return next(r for r in rows if r["page"].endswith(world.CTR_DROP_PAGE))

    plain, dropped = world.SoloWorld(today=TODAY), world.SoloWorld(today=TODAY, story=world.CTR_DROP)
    recent = _window(world.CTR_DROP_DAYS, 1)
    after, was = invoice(dropped, recent), invoice(plain, recent)
    assert after["clicks"] < 0.7 * was["clicks"]
    assert (after["impressions"], after["avg_position"]) == (was["impressions"], was["avg_position"])


def test_performance_max_spends_more_and_each_sign_up_costs_more():
    def pmax(w, days):
        return next(r for r in w.campaign_performance(*days)["rows"] if r["campaign_id"] == world.PMAX_CID)

    w = world.SoloWorld(today=TODAY, story=world.PMAX_UP)
    before, now = pmax(w, _window(60, 31)), pmax(w, _window(world.PMAX_UP_DAYS, 1))
    assert now["spend"] > 1.15 * before["spend"]
    assert now["cost_per_conversion"] > 1.3 * before["cost_per_conversion"]


def test_batches_run_side_by_side_and_stop_starting_at_the_budget():
    """tests/eval/parallel.py: 8 batches of five minutes took forty in turn."""
    import threading
    import time

    from tests.eval.parallel import run_batches

    live, most, started, heard = [0], [0], [], []
    lock = threading.Lock()

    def launch(batch: int) -> float:
        with lock:
            started.append(batch)
            live[0] += 1
            most[0] = max(most[0], live[0])
        time.sleep(0.05)
        with lock:
            live[0] -= 1
        return 1.0  # each batch spends a dollar

    spent = run_batches(range(10), launch, parallel=3, budget=4.5, cost=lambda _b, r: r,
                        done=lambda b, _r: heard.append(b))
    assert most[0] == 3, "never more than --parallel at once"
    # A batch starts only while under budget: at most what was in flight past it.
    assert 5 <= len(started) <= 7 and spent == len(started)
    assert sorted(heard) == sorted(started)


def test_a_batch_the_provider_ended_starts_no_more():
    from tests.eval.parallel import run_batches

    heard = []
    spent = run_batches(range(10), lambda b: b, parallel=1, budget=99.0, cost=lambda _b, _r: 1.0,
                        done=lambda b, _r: heard.append(b) or b == 2)
    assert heard == [0, 1, 2] and spent == 3.0


async def test_a_board_job_starts_from_its_frames(monkeypatch, emitted):
    """Six frames and a file, through the product's store and into the turn."""
    from langchain_core.messages import AIMessage
    from sqlmodel import Session

    import service.artifact_store as store
    from tests.eval.cases import solo_board
    from tests.conftest import make_sqlite_engine
    from tests.fakes import RecordingFake

    engine = make_sqlite_engine()

    def _db():
        yield Session(engine)

    monkeypatch.setattr(store, "db_session", _db)
    monkeypatch.setattr("db.session.get_session", _db)
    monkeypatch.setattr("db.session.get_engine", lambda: engine)
    kept: dict[str, bytes] = {}
    monkeypatch.setattr(store, "put_private", lambda key, data, _type: kept.update({key: data}) or key)

    runner = canvas.ARMS[canvas.ON_A_BOARD](
        provider=Provider.ANTHROPIC, model=ModelName.CLAUDE_SONNET, api_key="unused-no-network")
    llm = RecordingFake(responses=[AIMessage(content="It comes from the cap.")])
    await runner.run_session("eval-canvas/board-where-from-1", emitted, llm=llm, prompt="Where from?",
                             project_id=None, user_id=None, conversation_id=None, remember=False,
                             chat_idle_timeout=0.01, execute=False)

    turn = str(llm.requests[0]["messages"][-1].content)
    board = turn[turn.index("<board>"):turn.index("</board>")]
    for frame in solo_board.FRAMES:
        assert f" · {frame.title} · v1" in board
    depth = {f.title: len(line) - len(line.lstrip()) for f in solo_board.FRAMES
             for line in board.splitlines() if f" · {f.title} · " in line}
    assert depth["Next month's ad budget"] > depth["Should we keep paying for Performance Max?"] > 0
    assert depth["Is the invoice template worth more work?"] == 0, "it rests on nothing"
    assert len(kept) == 1, "the file they attached, and nothing in a bucket"
    said = solo_board.for_the_judge(world.SoloWorld(today=TODAY))
    assert "It rests on: Should we keep paying for Performance Max?." in said


def test_two_stories_at_once_each_do_what_they_do_alone():
    both = world.SoloWorld(today=TODAY, story=f"{world.TAG_BREAK}+{world.PMAX_UP}")
    tag, ads = (world.SoloWorld(today=TODAY, story=s) for s in (world.TAG_BREAK, world.PMAX_UP))
    days = _window(30, 1)
    assert both.ga4_landing_pages(*days) == tag.ga4_landing_pages(*days)
    assert both.campaign_performance(*days) == ads.campaign_performance(*days)


def test_the_export_ranks_the_channels_wrongly_until_it_is_cleaned():
    """The trap in ``who-really-pays``: counted as it comes, the agency's
    favourite beats Google; once each and without the team's own, it is last."""
    import csv
    import io

    from tests.eval.cases import solo_hard as hard

    rows = list(csv.DictReader(io.StringIO(hard.signups_csv())))
    spend = {c: s for c, (s, _) in hard.CHANNELS.items()}

    def each(kept):
        return {c: round(spend[c] / len(kept(c)), 2) for c in spend}

    active = lambda c: [r for r in rows if r["channel"] == c and r["status"] == "active"]  # noqa: E731
    raw, clean = each(active), each(lambda c: {r["customer_id"] for r in active(c) if "@solobudget.app" not in r["email"]})
    assert clean == hard.cost_of_a_customer() and max(clean, key=clean.get) == "Meta Ads"
    assert raw["Meta Ads"] < 0.65 * clean["Meta Ads"] and abs(raw["Meta Ads"] - raw["Google Ads"]) < 1


def test_the_agency_s_report_is_true_where_it_is_meant_to_be_and_false_elsewhere():
    from tests.eval.cases import solo_hard as hard

    checked = hard.ads_then_and_now(world.SoloWorld(today=TODAY, story=world.PMAX_UP))
    said = hard.agency_report(TODAY)
    assert f"Sign-ups from Google Ads: {checked['now']:.0f}, up 8%" in said and checked["now"] < 0.95 * checked["was"]
    assert checked["pmax_now"] > 1.3 * checked["pmax_was"] > 18.90
    best = hard.BUDGET.best(world.SoloWorld(today=TODAY))
    assert best["signups"] < hard.BUDGET.wanted - 30 and best["pmax_eur"] > 0, "the goal is out of reach, not close"


def test_the_long_board_is_drawable_and_the_wrong_number_reaches_what_it_says():
    from agents.artifacts.runtime import build_report
    from service.artifact_store import BOARD_FRAMES
    from tests.eval.cases import solo_big_board as big

    reports, titles = big.BIG.reports(None), {f.title for f in big.BIG.frames}
    assert all(build_report(t, *reports[t], story=True)[1] == [] for t in titles)
    assert len(titles) == len(big.BIG.frames) <= BOARD_FRAMES, "every page is on the board the agent is told about"
    reached, todo = set(), [big.MEETING]
    while todo:
        new = {k for k, rests in big.LINKS.items() if todo[-1] in rests} - reached
        todo.pop()
        reached |= new
        todo += new
    assert reached == set(big.REACHED) and set(big.TRAIL) <= titles


def test_the_chat_is_read_with_what_the_person_said_where_they_said_it():
    from agents.core.events import AgentEvent
    from tests.eval.gate import said_in_turns

    said = lambda text: {"event": AgentEvent.AGENT_MESSAGE_CHUNK, "text": text}  # noqa: E731
    events = [said("Five hours."), {"event": AgentEvent.USER_INPUT_CONSUMED, "client_message_id": "0"}, said("Two hours.")]
    assert said_in_turns(events, ("I have two now.",)) == (
        "Five hours.\n\n**The person then wrote:** I have two now.\n\n**Duct:** Two hours.")
