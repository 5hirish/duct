"""The account-history signals a content plan is written from (#224).

What earns a place here is the arithmetic a wrong answer would hide in: which
type is crowned, which is left to test, what an unrecorded metric counts as,
and whether a bet is graded against the post it produced. The prompt prose is
not asserted beyond what the model must be told (unknown is not zero).
"""

from __future__ import annotations

import asyncio
import json
from datetime import datetime, timezone
from uuid import uuid4

import pytest

from agents.content.performance import (
    FLAT,
    PROVEN,
    UNPROVEN,
    UNTESTED,
    PostSample,
    best_posting_times,
    openings,
    planned_bets,
    recuts,
    read_metric,
    summarise,
)


def _post(post_type: str, *, at: datetime | None = None, hook: str = "", bet: dict | None = None, **perf) -> PostSample:
    return PostSample(post_type=post_type, perf=perf, posted_at=at, hook_type=hook, bet=bet or {})


def _at(day: int, hour: int) -> datetime:
    # 2026-09-07 is a Monday, so day 0 is Mon, 1 is Tue, ...
    return datetime(2026, 9, 7 + day, hour, tzinfo=timezone.utc)


# ---------------------------------------------------------------------------
# Reading a metric
# ---------------------------------------------------------------------------


def test_each_key_convention_reads_the_same_metric():
    assert read_metric({"view_count": 900}, "views") == 900
    assert read_metric({"views": 900}, "views") == 900
    assert read_metric({"save_count": 12}, "saves") == 12
    assert read_metric({"saves": 12}, "saves") == 12
    # Every writer stores completion as a percent, under either name, and the
    # signals compare it as a fraction. A small one is usual on TikTok: 0.85%
    # is not 85%.
    assert read_metric({"completion_rate": 0.85}, "completion_rate") == pytest.approx(0.0085)
    assert read_metric({"completionRate": 42}, "completion_rate") == pytest.approx(0.42)


def test_an_unrecorded_metric_is_unknown_not_zero():
    assert read_metric({}, "saves") is None
    assert read_metric({"saves": None}, "saves") is None
    assert read_metric({"saves": "12"}, "saves") is None
    assert read_metric({"saves": True}, "saves") is None
    assert read_metric(None, "saves") is None
    # A recorded zero is a real zero.
    assert read_metric({"saves": 0}, "saves") == 0


# ---------------------------------------------------------------------------
# Explore / exploit
# ---------------------------------------------------------------------------


def test_the_proven_leader_is_exploited_and_the_untested_type_is_explored():
    samples = (
        [_post("video", completion_rate=c, like_count=10) for c in (50, 40, 45)]
        # Slideshow has the likes; likes are not a signal.
        + [_post("slideshow", completion_rate=c, like_count=5000) for c in (20, 10, 15, 30)]
    )
    perf = summarise(samples)

    assert perf.ranked_by == "completion_rate"
    assert perf.exploit == "video"
    assert perf.explore == ["image"]
    assert [(g.key, g.verdict) for g in perf.types] == [
        ("video", PROVEN), ("slideshow", PROVEN), ("image", UNTESTED),
    ]


def test_a_type_nobody_measured_is_left_to_test_not_ranked_as_zero():
    """Video has three hand-logged completion rates; slideshow has more posts
    and none. Read as 0%, slideshow would look like a proven failure."""
    samples = [_post("video", completion_rate=30) for _ in range(3)] + [
        _post("slideshow", view_count=5000) for _ in range(6)
    ]
    perf = summarise(samples)

    slideshow = next(g for g in perf.types if g.key == "slideshow")
    assert slideshow.verdict == UNPROVEN
    assert slideshow.measures["completion_rate"].median is None
    assert slideshow.measures["completion_rate"].measured == 0
    assert perf.exploit == "video"
    # Untested before thin: no data at all is the bigger blind spot.
    assert perf.explore == ["image", "slideshow"]


def test_shares_rank_an_account_that_never_logs_metrics_by_hand():
    """PostBridge syncs views, likes, comments and shares — nothing else."""
    samples = [_post("slideshow", share_count=s, view_count=1000) for s in (40, 50, 60)] + [
        _post("video", share_count=s, view_count=1000) for s in (5, 6, 7)
    ]
    perf = summarise(samples)
    assert perf.ranked_by == "shares"
    assert perf.exploit == "slideshow"


def test_history_with_no_ranking_signal_crowns_nothing():
    samples = [_post("slideshow", like_count=100, view_count=1000) for _ in range(5)]
    perf = summarise(samples)
    assert perf.ranked_by is None
    assert perf.exploit is None
    assert perf.explore == ["video", "image", "slideshow"]


def test_no_history_explores_every_type():
    perf = summarise([])
    assert not perf.has_history
    assert perf.exploit is None
    assert perf.explore == ["slideshow", "video", "image"]


# ---------------------------------------------------------------------------
# Graded bets
# ---------------------------------------------------------------------------


def test_past_bets_are_graded_on_what_the_posts_earned():
    question = {"hook_type": "question", "funnel_stage": "Awareness", "objective": "saves"}
    curiosity = {"hook_type": "curiosity_gap", "funnel_stage": "conversion", "objective": "clicks"}
    samples = (
        [_post("video", bet=question, completion_rate=c) for c in (50, 55, 60)]
        + [_post("video", bet=curiosity, completion_rate=c) for c in (10, 20)]
        # Drafted outside any plan: its own hook still counts.
        + [_post("video", hook="authority_claim", completion_rate=30)]
    )
    perf = summarise(samples)

    hooks = perf.bets["hook_type"]
    assert [g.key for g in hooks] == ["question", "authority_claim", "curiosity_gap"]
    assert hooks[0].posts == 3
    assert hooks[0].measures["completion_rate"].median == pytest.approx(0.55)
    # Funnel stage and objective exist only on the plan; values normalise.
    assert [g.key for g in perf.bets["funnel_stage"]] == ["awareness", "conversion"]
    assert [g.key for g in perf.bets["objective"]] == ["saves", "clicks"]


def test_the_published_hook_wins_over_the_planned_one():
    samples = [_post("video", hook="pattern_interrupt", bet={"hook_type": "question"}, completion_rate=40)] * 3
    assert [g.key for g in summarise(samples).bets["hook_type"]] == ["pattern_interrupt"]


def test_planned_bets_follow_the_post_id_and_the_latest_plan_wins():
    post = str(uuid4())
    older = [{"topic": "t", "post_id": post, "hook_type": "question", "funnel_stage": "awareness"}]
    newer = [
        {"topic": "t", "post_id": post, "hook_type": "curiosity_gap", "objective": "saves"},
        {"topic": "unlinked", "hook_type": "question"},
        "not a day",
    ]
    assert planned_bets([older, newer]) == {
        post: {"hook_type": "curiosity_gap", "funnel_stage": "", "objective": "saves"},
    }


# ---------------------------------------------------------------------------
# Best posting times
# ---------------------------------------------------------------------------


def test_best_times_rank_hours_and_weekdays_by_median_views():
    samples = [
        _post("video", at=_at(1, 18), view_count=9000),
        _post("video", at=_at(3, 18), view_count=11000),
        _post("video", at=_at(1, 9), view_count=1000),
        _post("video", at=_at(4, 9), view_count=1500),
        # One viral post alone does not name the best hour.
        _post("video", at=_at(5, 3), view_count=900000),
        # No views recorded: not evidence about timing.
        _post("video", at=_at(1, 18)),
    ]
    hours, weekdays, timed = best_posting_times(samples)

    assert timed == 5
    assert [(w.label, w.posts, w.median_views) for w in hours] == [("18:00", 2, 10000), ("09:00", 2, 1250)]
    # Tuesday is the only weekday with two posts that recorded views.
    assert [(w.label, w.posts, w.median_views) for w in weekdays] == [("Tue", 2, 5000)]


def test_best_times_wait_for_enough_posts():
    samples = [_post("video", at=_at(1, 18), view_count=100) for _ in range(4)]
    assert best_posting_times(samples) == ([], [], 4)


# ---------------------------------------------------------------------------
# The prompt block
# ---------------------------------------------------------------------------


def _block_for(samples: list[PostSample]) -> str:
    """The plan's block for one TikTok channel holding ``samples``."""
    from agents.content.channel_mix import Goal, GoalKind, build_mix
    from agents.content.prompts import _channel_mix_stanza

    tiktok = [PostSample(**{**s.__dict__, "channel": "tiktok"}) for s in samples]
    return _channel_mix_stanza(build_mix(tiktok, ["tiktok"], Goal(GoalKind.INTENT), 30, None))


def test_the_block_says_unknown_in_words_and_names_both_choices():
    samples = [_post("video", completion_rate=30, view_count=1000) for _ in range(3)] + [
        _post("slideshow", view_count=5000) for _ in range(2)
    ]
    block = _block_for(samples)

    assert block.startswith("<account_performance>") and block.endswith("</account_performance>")
    assert "completion 30.0% (3)" in block
    assert "completion not recorded" in block
    assert "saves + shares not recorded" in block  # the goal's own measure, unknown here
    assert "exploit: video" in block
    assert "explore: image, slideshow" in block


def test_openings_are_judged_on_the_hold_apart_from_the_type_ranking():
    """The hold is a video's own ruler: a hook is graded on whether people
    stayed, and a slideshow with no hold never counts as a failed opening."""
    samples = (
        [_post("video", hook="their_question", hold_3s=h, saves=0) for h in (78, 80, 76)]
        + [_post("video", hook="story_moment", hold_3s=h, saves=9) for h in (40, 52)]
        + [_post("slideshow", saves=30) for _ in range(3)]
    )

    result = openings(samples)

    assert (result.videos, result.under_recut) == (5, 2)
    assert result.median == pytest.approx(0.76)
    assert [g.key for g in result.hooks] == ["their_question", "story_moment"]
    assert [g.verdict for g in result.hooks] == [PROVEN, UNPROVEN]
    assert summarise(samples).openings == result


def test_no_hold_recorded_means_no_openings_line_rather_than_a_zero():
    samples = [_post("video", completion_rate=30, view_count=1000) for _ in range(3)]

    assert openings(samples) is None
    assert "still watching at 3 s" not in _block_for(samples)


def test_the_block_names_the_hold_and_the_lines_to_judge_it_by():
    block = _block_for([_post("video", hook="mistake", hold_3s=h, view_count=220) for h in (40, 30)])

    assert "75.0% or more: an opening to repeat" in block
    assert "under 60.0%: re-cut the first 3 seconds" in block
    assert "median 35.0% over 2 videos, 2 under 60.0%" in block
    assert "mistake still watching at 3 s 35.0% (2) (a hint)" in block


def test_the_block_for_no_history_and_for_an_unreadable_one():
    from agents.content.prompts import _channel_mix_stanza

    assert "No published posts yet" in _block_for([])
    assert "could not be read" in _channel_mix_stanza(None)


def test_the_block_rides_in_the_plan_turn_not_the_system_prompt():
    from agents.content.channel_mix import Goal, GoalKind, build_mix
    from agents.content.prompts import build_orchestrator_system_prompt, build_plan_user_prompt
    from agents.content.schema import ContentBrandContext

    brand = ContentBrandContext(project_id=uuid4(), project_name="Solo")
    mix = build_mix([], ["tiktok"], Goal(GoalKind.INTENT), 30, None)
    turn = build_plan_user_prompt(brand, history=[], formats=[], avatars=[], performance=mix)
    assert "<account_performance>" in turn
    assert "<account_performance>\n" not in build_orchestrator_system_prompt(brand, "plan_month")


# ---------------------------------------------------------------------------
# The stored side: loading history, recording the strategy
# ---------------------------------------------------------------------------


@pytest.fixture
def engine(monkeypatch):
    from tests.conftest import make_sqlite_engine

    import agents.content.tools as content_tools
    import db.session as db_session

    eng = make_sqlite_engine()
    monkeypatch.setattr(db_session, "get_engine", lambda: eng)
    monkeypatch.setattr(content_tools, "get_engine", lambda: eng)
    return eng


def test_submit_plan_records_the_strategy_it_chose(engine):
    from sqlmodel import Session

    from agents.content.schema import make_session
    from agents.content.tools import build_content_tools_lc
    from models.content import ContentPlan

    events: list[dict] = []

    async def emit(body: dict) -> None:
        events.append(body)

    session = make_session("s", uuid4(), "plan_month")
    tool = {t.name: t for t in build_content_tools_lc(session.project_id, emit, session)}["submit_plan"]
    strategy = {
        "exploit": "Video",
        "exploit_evidence": "median completion 50% over 3 posts",
        "explore": "image",
        "explore_evidence": "no image posts yet",
    }
    plan = {
        "type": "plan",
        "project_id": str(session.project_id),
        "strategy": strategy,
        "days": [{"topic": "t", "pillar": "p", "post_type": "image", "hook_type": "question",
                  "funnel_stage": "awareness", "objective": "saves"}],
    }
    result = json.loads(asyncio.run(tool.ainvoke({"plan": plan})))
    assert result.get("status") == "proposed", result

    from agents.content.plan_proposal import apply_proposal
    from utils.dates import utcnow

    with Session(engine) as db:
        row = apply_proposal(db, session.proposal, now=utcnow())
        row = db.get(ContentPlan, row.id)
    assert row.strategy["exploit"] == "video"  # normalised
    assert row.strategy["explore"] == "image"
    assert row.days[0]["hook_type"] == "question" and row.days[0]["objective"] == "saves"
    generated = next(e for e in events if e.get("payload", {}).get("status") == "proposed")
    assert generated["payload"]["strategy"]["explore_evidence"] == "no image posts yet"
    assert generated["payload"]["id"] is None


def test_a_strategy_naming_an_unknown_type_is_refused():
    from pydantic import ValidationError

    from agents.content.schema import PlanDraft

    base = {"type": "plan", "project_id": str(uuid4()), "days": [{"topic": "t", "pillar": "p"}]}
    PlanDraft.model_validate({**base, "strategy": {"exploit": "", "explore": ""}})
    with pytest.raises(ValidationError):
        PlanDraft.model_validate({**base, "strategy": {"exploit": "reels"}})


def test_a_type_that_earned_nothing_is_measured_not_proven():
    """MaxAura, 2026-11-08: three videos with 0 saves and shares between them
    were the "proven" type to scale, over slideshows with four times the views."""
    perf = summarise(
        [*[_post("video", saves=0, shares=0, views=261) for _ in range(3)],
         *[_post("slideshow", saves=1, shares=0, views=1062) for _ in range(2)]],
        ladder=("intent", "completion_rate"),
    )
    verdicts = {t.key: t.verdict for t in perf.types}
    assert (verdicts["video"], verdicts["slideshow"]) == (FLAT, UNPROVEN)
    assert perf.exploit is None
    assert perf.explore == ["image", "slideshow", "video"], "untested, then unproven, then flat"


def test_a_hook_one_post_tried_is_graded_a_hint():
    perf = summarise(
        [_post("video", hook="transformation_reveal", saves=4),
         *[_post("slideshow", hook="myth_bust", saves=3) for _ in range(3)]],
        ladder=("saves",),
    )
    graded = {g.key: g.verdict for g in perf.bets["hook_type"]}
    assert graded == {"transformation_reveal": UNPROVEN, "myth_bust": PROVEN}


def test_a_posted_day_in_the_plan_review_reads_its_hold_first_and_a_small_completion_as_a_percent():
    from datetime import date
    from types import SimpleNamespace

    from agents.content.plan_review import _day_state

    post = SimpleNamespace(
        id=uuid4(), status="posted", posted_at=datetime(2026, 12, 1, tzinfo=timezone.utc), scheduled_at=None,
        hook_type="", perf={"view_count": 223, "completion_rate": 1.72, "hold_3s": 40.0},
    )
    day = _day_state(0, {"post_id": str(post.id), "topic": "1 or 1B"}, date(2026, 12, 1), date(2026, 12, 2), {str(post.id): post})

    assert day.signal == "40% still watching at 3 s · completion 1.7%"



def _video(post_id: str, hold: float, *openings: str, topic: str = "1 or 1B?") -> PostSample:
    return PostSample(post_type="video", perf={"hold_3s": hold}, post_id=post_id, topic=topic, openings=openings)


def test_a_video_under_the_recut_line_is_listed_with_the_openings_it_never_used():
    samples = [
        _video("a", 40, "1B isn't jet black", "Most black hair is 1B, not 1.", "1 and 1B look the same indoors."),
        _video("b", 78, "Held well", "Another"),                      # over the line: nothing to re-cut
        _video("c", 30),                                              # no review, so no opening on record
        _video("d", 52, "Same opening", " same   OPENING "),           # its only spare is its own opening
    ]

    (only,) = recuts(samples)

    assert (only.post_id, only.hold) == ("a", pytest.approx(0.40))
    assert only.unused == ("Most black hair is 1B, not 1.", "1 and 1B look the same indoors.")
    assert summarise(samples).recuts == [only]


def test_the_block_names_each_recut_with_its_id_and_unused_openings():
    block = _block_for([_video("p-1", 40, "Own", "Spare one", "Spare two")])

    assert "re-cut first (under 60.0% still watching at 3 s" in block
    assert '- p-1 "1 or 1B?" 40.0% · unused openings: "Spare one" | "Spare two"' in block


def test_a_recut_day_tells_the_writer_what_to_keep_and_the_opening_to_use():
    from agents.content.prompts import build_post_user_prompt
    from agents.content.schema import ContentBrandContext, Day

    post = uuid4()
    day = Day(topic="Re-cut: 1 or 1B?", pillar="hair", post_type="video", recut_of=post, opening="Most black hair is 1B.")
    turn = build_post_user_prompt(ContentBrandContext(project_id=uuid4(), project_name="Kestrel"), day)

    assert f"RE-CUT of post {post}" in turn and '"Most black hair is 1B."' in turn


def test_a_recut_never_offers_the_opening_the_video_went_out_with():
    from agents.content.performance import unused_openings

    aired_winner = PostSample(post_type="video", perf={"hold_3s": 30}, post_id="a",
                              openings=("Own", "Winner", "Third"), aired=("winner",))
    unknown = PostSample(post_type="video", perf={"hold_3s": 30}, post_id="b", openings=("Own", "Winner", "winner "))

    assert unused_openings(aired_winner) == ("Own", "Third")
    assert unused_openings(unknown) == ("Winner",)  # what aired is unknown: the draft's own did


def test_a_video_already_recut_is_not_listed_again():
    from agents.content.performance import spent_recuts

    spent = spent_recuts([[
        {"recut_of": "a", "post_id": "a2"},   # drafted: a is spent, and so is its re-cut a2
        {"recut_of": "b"},                    # planned, not drafted: b can still be listed
    ]])
    samples = [
        PostSample(post_type="video", perf={"hold_3s": 30}, post_id=i, openings=("Own", "Spare"), recut_spent=i in spent)
        for i in ("a", "a2", "b")
    ]

    assert spent == {"a", "a2"}
    assert [r.post_id for r in recuts(samples)] == ["b"]
