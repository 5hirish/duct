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
    for job in (*canvas.CALLS, *canvas.FOLLOW_UPS):
        assert job in canvas.BY_ID, job
    assert all(canvas.BY_ID[job].kind in (canvas.REVISION, canvas.CHANGE) for job in canvas.FOLLOW_UPS), \
        "a second message needs the arm that queues it"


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
    assert len(kept) == 1, "the file they attached, and nothing in a bucket"
    said = solo_board.for_the_judge(world.SoloWorld(today=TODAY))
    assert "It rests on: Should we keep paying for Performance Max?." in said
