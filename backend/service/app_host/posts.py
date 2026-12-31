"""``read_posts``, ``skip_draft``, ``take_back`` and ``restore_words``: the
project's posts as answers a person gives (#963, #981).

The Post studio app opens on the draft that has waited longest for a yes. One
``read_posts`` answers everything it draws: the drafts with their words and
every slide, what is approved and going out, what the scheduler refused, and
what went out with its numbers. It calls no model. It reads the project's
posts, and asks the project's own scheduler what became of ones past their
time: the same step Content Studio's list runs (``agents/content/overdue.py``),
on the project owner's key, for at most ``SETTLE_BATCH`` posts, once a minute a
project, inside ``SETTLE_DEADLINE`` seconds, with the database connection given
back meanwhile. What the scheduler answers is written on the post, so it moves
to the list it belongs on. One it did not answer for stays in ``going_out`` with
``awaiting_result`` and why (``awaiting_why``, an ``Unsettled`` code). Nothing an
app sends reaches the scheduler, and a post not yet due is never asked about.

The two writes are the two answers that end in no post going out. Each runs the
code Content Studio's own screens run (``agents/content/drafts.py``):

* ``skip_draft`` discards one waiting draft and teaches project memory why.
* ``take_back`` cancels one scheduled post's booking and makes it a draft
  again. Nothing is deleted. All it can ask of a scheduler is to cancel.

A third write puts something back. A waiting draft whose words Duct changed
from a chat says so (``changed`` on the draft: who, when, and the reference
``restore_words`` takes), for as long as nobody has edited the words since
(``service/post_words.py``):

* ``restore_words`` puts back the title, words, hashtags and replies the draft
  had before that change. Only a waiting draft's: a scheduled post's words are
  also the scheduler's, and changing those is the post's own screen's job.

None of the three runs until the member has said yes to that one for this app
(``catalogue.ACTS``, held in ``tools.run_call``).

**Nothing here publishes.** Saying yes is ``publish_post``, which the page
runs: it opens Duct's own dialog and the server never sees it (``tools._told``).
This module imports nothing that can send a post, and a test holds it to that.

What the words are. A title, a caption and a slide were written by a model or a
person, and a refusal's sentence by the scheduler. The app shows them and never
puts them in a request to Duct. What it may name a post by is its channel's
code, from Duct's own list, and a date.

A post's reference (``post``) is good for ``open_duct``, ``publish_post`` and the
two writes here, and only for a post of the app's own project: anything else is
``not_found``, whoever has one. So is a draft an open chat has not saved
yet, which no list shows.

An answer is a product event with counts and no word of a post. Neither write
leaves an ``activity_logs`` row, because neither does on Content Studio's
screens: a skip is kept as the memory it wrote. The refusals are codes, listed
beside each function; the limits are in ``tools.py``'s table.
"""

from __future__ import annotations

import asyncio
import json
from collections.abc import Iterable
from datetime import date, datetime
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlmodel import Session

from agents.brand.channels import Platform, resolve
from agents.content.best_time import BestSlot, zone
from agents.content.drafts import NotWaiting, SkipReason, failure_reasons, keep_queue_in_step, next_slots, skip
from agents.content.feed import clip
from agents.content.overdue import Unsettled, settle_overdue, why_failed
from agents.content.plan_board import DEFAULT_KIND, known_channels
from agents.content.post_pictures import PostPictures, pictures_of
from agents.content.publishing import (
    PostAlreadyOut, ProjectPublishing, forget_schedule, is_queued_at_publisher, linked_accounts, project_publishing,
)
from agents.content.schema import POST_TYPES, ContentStatus
from models.content import ContentPlan, ContentPost, ContentSocialLink
from service.analytics import capture_event
from service.app_host.tools import (
    EVENT_DRAFT_SKIPPED, EVENT_POST_TAKEN_BACK, EVENT_POSTS_SHOWN, EVENT_WORDS_RESTORED, AppCall, _limited, _Refused,
    app_name, local_day, ok, refused,
)
from service.content_metrics import metric_value
from service.post_words import ChangedSince, last_changes, restore as restore_post_words
from service.publishers import PublisherError
from service.publishers.registry import spec_for
from service.ratelimit import RateLimit
from service.vendor_keys import VendorNotConnected
from utils.dates import utcnow

# What the answer's ``status`` says. On the wire: add one, never change one.
STATUS_POSTS = "posts"
STATUS_NO_POSTS = "no_posts"
# The ``went_out`` argument: the last few, or as many as one answer holds.
WENT_OUT_LATEST = "latest"
WENT_OUT_ALL = "all"

# Per member (``tools.py``'s table). An open is one read, and so is a channel's
# chip once a list is longer than an answer. A skip is a press of theirs on a
# draft they looked at; a take-back is a request to their scheduler.
_READS = RateLimit(limit=30, window_seconds=600.0)
_SKIPS = RateLimit(limit=30, window_seconds=600.0)
_TAKE_BACKS = RateLimit(limit=10, window_seconds=600.0)
_RESTORES = RateLimit(limit=30, window_seconds=600.0)
# Who changed a draft's words. One value today; a code, so a second is not a change to this one's meaning.
CHANGED_BY_DUCT = "duct"

# How long each string may be. The words are what the person says yes to, so
# they are whole for every channel Duct writes for but a blog and Facebook,
# and an answer says when they are not (``words_cut``).
WORDS_MAX_CHARS = 5000
TITLE_MAX_CHARS = 200
SLIDE_MAX_CHARS = 300
HASHTAG_MAX_CHARS = 60
HANDLE_MAX_CHARS = 60
REASON_MAX_CHARS = 300
_ZONE_MAX_CHARS = 64

# How many of each one answer lists. The counts are of every post there is, so
# a list shorter than its count says so by itself.
WAITING_LISTED = 20
NOT_OUT_LISTED = 5
GOING_OUT_LISTED = 20
WENT_OUT_LISTED = {WENT_OUT_LATEST: 3, WENT_OUT_ALL: 50}
# TikTok's own ceiling for one carousel.
SLIDES_LISTED = 35
# A collage has four cells.
PICTURES_LISTED = 4
HASHTAGS_LISTED = 30
ACCOUNTS_LISTED = 10
# Where ``accounts`` comes from, told on every post going out. Only this one
# exists: publishing hands the scheduler the ticked accounts and keeps none of
# them, so what a post was booked for cannot be told. If a post ever stores
# them, that is a second code here and not a change to this one's meaning.
ACCOUNTS_LINKED = "linked"
# What the posts told in full may take of ``tools.MAX_RESULT_BYTES`` between
# them: past it the next one is left for the next answer, which comes once
# these are answered. The rows beside them need about 60 KB at their longest.
_FULL_MAX_CHARS = 150_000

_NUMBERS = ("views", "likes", "comments", "shares")

# Where a post stands on this screen, by its stored status. One the person
# skipped, and one a chat has not saved, are on none of its lists.
_LISTS = {
    ContentStatus.DRAFT: "waiting",
    ContentStatus.SCHEDULED: "going_out",
    ContentStatus.FAILED: "not_out",
    ContentStatus.POSTED: "posted",
}

# Without the page, the history and the review: a project's worth of those is
# megabytes, and nothing here reads them.
_POST_COLUMNS = (
    ContentPost.id, ContentPost.plan_id, ContentPost.status, ContentPost.platforms, ContentPost.post_type,
    ContentPost.topic, ContentPost.title, ContentPost.hook_text, ContentPost.caption, ContentPost.hashtags,
    ContentPost.replies, ContentPost.slides, ContentPost.video, ContentPost.created_at, ContentPost.scheduled_at,
    ContentPost.posted_at, ContentPost.publisher, ContentPost.publisher_post_id, ContentPost.perf,
)


# -- reading ---------------------------------------------------------------------------


def _uuid(value: Any) -> UUID | None:
    try:
        return UUID(value) if isinstance(value, str) else None
    except ValueError:
        return None


def _when(at: datetime | None, tz: ZoneInfo) -> dict[str, str | None]:
    """An instant, and the reader's own day and clock for it."""
    local = at.astimezone(tz) if at else None
    return {"at": at.isoformat() if at else None, "day": local.date().isoformat() if local else None, "time": f"{local:%H:%M}" if local else None}


def _asset(asset_id: UUID | None) -> str | None:
    """How a frame asks its host for a file (``useAsset`` in the frame kit)."""
    return f"duct://assets/{asset_id}" if asset_id else None


def _plan_days(session: Session, project_id: UUID, posts: Iterable[Any]) -> dict[UUID, date]:
    """The day of its plan each post was written for: the one that names it."""
    posts = {str(p.id): p for p in posts if p.plan_id}
    if not posts:
        return {}
    plans = session.execute(
        select(ContentPlan.start_date, ContentPlan.days).where(
            ContentPlan.project_id == project_id, ContentPlan.id.in_({p.plan_id for p in posts.values()}), ContentPlan.start_date.is_not(None),
        )
    ).all()
    return {
        posts[ref].id: date.fromordinal(start.toordinal() + index)
        for start, days in plans if isinstance(days, list)
        for index, day in enumerate(days)
        if isinstance(day, dict) and (ref := str(day.get("post_id") or "")) in posts
    }


def _words(caption: str | None) -> dict[str, Any]:
    """The post's words with their line breaks: ``feed.clip`` would put a
    LinkedIn post on one line."""
    text = (caption or "").strip()
    cut = len(text) > WORDS_MAX_CHARS
    return {"words": text[: WORDS_MAX_CHARS - 1].rstrip() + "…" if cut else text, "words_cut": cut}


def _title(post: Any) -> str:
    first_line = next((line for line in (post.caption or "").splitlines() if line.strip()), "")
    return clip(post.topic or post.title or post.hook_text or first_line, TITLE_MAX_CHARS)


def _hashtags(tags: Any) -> list[str]:
    said = [tag for t in tags if isinstance(t, str) and (tag := t.strip().lstrip("#"))] if isinstance(tags, list) else []
    return [clip(f"#{tag}", HASHTAG_MAX_CHARS) for tag in said[:HASHTAGS_LISTED]]


class _Accounts:
    """Which of the project's linked accounts a post goes to, and through whom.

    Worked out, not read: the scheduler was told the accounts the person ticked
    and a post keeps none of them. So this is every linked account on the
    post's channels at the scheduler that holds it, or would."""

    def __init__(self, links: list[ContentSocialLink], publishing: ProjectPublishing) -> None:
        self._links = links
        self._publishing = publishing

    def of(self, post: Any) -> dict[str, Any]:
        spec = self._publishing.for_post(post)
        channels = {resolve(c).id for c in known_channels(post.platforms)}
        mine = [a for a in self._links if spec is not None and a.publisher == spec.id and resolve(a.platform).id in channels]
        return {
            "accounts": [
                {"channel": resolve(a.platform).id, "handle": clip(f"@{a.username.lstrip('@')}", HANDLE_MAX_CHARS) if a.username else ""}
                for a in mine[:ACCOUNTS_LISTED]
            ],
            "accounts_total": len(mine),
            "scheduler": spec.label if spec is not None else None,
        }


def _row(post: Any, shown: PostPictures) -> dict[str, Any]:
    """What every list says of a post."""
    return {
        "post": str(post.id),
        "channels": list(known_channels(post.platforms)),
        "kind": post.post_type if post.post_type in POST_TYPES else DEFAULT_KIND,
        "title": _title(post),
        "picture": _asset(shown.cover),
    }


def _full(
    post: Any, shown: PostPictures, *, accounts: dict, plan_day: date | None, slot: BestSlot | None, tz: ZoneInfo,
    change: Any = None,
) -> dict[str, Any]:
    """A post the person answers: everything they need to see before a yes.
    ``change`` is the activity row of an agent's change to its words that can
    still be undone, told as who, when and the reference for ``restore_words``."""
    video = post.video if shown.video and isinstance(post.video, dict) else None
    seconds = video.get("duration_seconds") if video else None
    return {
        **_row(post, shown),
        **_words(post.caption),
        "hashtags": _hashtags(post.hashtags),
        "replies": len([r for r in post.replies or [] if isinstance(r, str) and r.strip()]),
        "slides": [
            {
                "pictures": [_asset(p) for p in s.pictures[:PICTURES_LISTED]],
                "composed": s.composed,
                "headline": clip(s.headline, SLIDE_MAX_CHARS),
                "line": clip(s.line, SLIDE_MAX_CHARS),
            }
            for s in shown.slides[:SLIDES_LISTED]
        ],
        "slides_total": len(shown.slides),
        "video": {
            "file": _asset(shown.video),
            "still": _asset(shown.still),
            "seconds": round(seconds) if isinstance(seconds, (int, float)) else None,
            "shape": clip(video.get("aspect_ratio"), 10) or None,
        } if video else None,
        "written": _when(post.created_at, tz)["day"],
        "plan_day": plan_day.isoformat() if plan_day else None,
        "suggested": {**_when(slot.at, tz), "reason": slot.reason, "posts": slot.posts} if slot else None,
        "changed": {"by": CHANGED_BY_DUCT, "edit": str(change.id), **_when(change.created_at, tz)} if change is not None else None,
        **accounts,
    }


def _awaiting(post: Any, unsettled: dict[UUID, Unsettled], now: datetime) -> dict[str, Any]:
    """Whether a scheduled post's time has passed with no word of it, and why
    there is none."""
    if post.scheduled_at is None or post.scheduled_at > now:
        return {"awaiting_result": False, "awaiting_why": None}
    # Not looked at: there is nobody to ask, or older ones went first.
    why = unsettled.get(post.id) or (Unsettled.IN_LINE if post.publisher_post_id else Unsettled.NOT_BOOKED)
    return {"awaiting_result": True, "awaiting_why": str(why)}


def _numbers(perf: dict | None) -> dict[str, int | None] | None:
    """The four numbers, each null where the platform gave none; null for a
    post with none of them yet, which is not the same as four zeros."""
    read = {name: metric_value(perf, name) for name in _NUMBERS}
    if all(v is None for v in read.values()):
        return None
    return {name: None if v is None else round(v) for name, v in read.items()}


def _that_fit(rows: Iterable[dict], room: int) -> tuple[list[dict], int]:
    """The rows that fit in ``room`` characters, in order, and what is left."""
    kept = []
    for row in rows:
        room -= len(json.dumps(row, ensure_ascii=False))
        if room < 0:
            return kept, 0
        kept.append(row)
    return kept, room


def _counts(posts: Iterable[Any]) -> dict[str, int]:
    out = dict.fromkeys(_LISTS.values(), 0)
    for post in posts:
        out[_LISTS[post.status]] += 1
    return out


def _latest_first(post: Any) -> tuple[datetime, str]:
    # A post marked posted by hand on an old backend has no time of its own.
    return post.posted_at or post.created_at, str(post.id)


def read_posts(ctx: AppCall, arguments: dict) -> dict:
    """One ``read_posts`` call. Refused: ``bad_arguments``, ``rate_limited``."""
    today = local_day(arguments.get("today"))
    channel, reach = arguments.get("channel") or None, arguments.get("went_out") or WENT_OUT_LATEST
    if channel is not None and (not isinstance(channel, str) or channel not in {str(p) for p in Platform}):
        return refused("bad_arguments", "read_posts takes channel as a code from its own list of channels, or none for all of them.")
    if not isinstance(reach, str) or reach not in WENT_OUT_LISTED:
        return refused("bad_arguments", f'read_posts takes went_out as "{WENT_OUT_LATEST}" or "{WENT_OUT_ALL}".')
    named = arguments.get("tz")
    tz = zone(named[:_ZONE_MAX_CHARS] if isinstance(named, str) else None)
    if (limit := _limited(_READS, str(ctx.user.id))) is not None:
        return limit
    session, project_id, now = ctx.session, ctx.project.id, utcnow()
    # First, so that a post the scheduler refused is told as refused. The owner's
    # key and not the caller's: it is the owner's queue.
    unsettled = settle_overdue(session, project_id, ctx.project.user_id, now=now)

    # Every post, by what counting and ordering need; then the few shown, whole.
    every = session.execute(
        select(ContentPost.id, ContentPost.status, ContentPost.platforms, ContentPost.created_at, ContentPost.scheduled_at, ContentPost.posted_at)
        .where(ContentPost.project_id == project_id, ContentPost.status.in_(list(_LISTS)))
        .order_by(ContentPost.created_at, ContentPost.id)
    ).all()
    on: dict[str, list[Any]] = {}
    for post in every:
        for c in known_channels(post.platforms):
            on.setdefault(c, []).append(post)
    mine = every if channel is None else on.get(channel, [])

    def in_state(status: ContentStatus) -> list[Any]:
        return [p for p in mine if p.status == status]

    waiting = in_state(ContentStatus.DRAFT)[:WAITING_LISTED]   # the one that has waited longest first
    # No stored time: scheduled before #272. It has no place in the order, so last.
    going = sorted(in_state(ContentStatus.SCHEDULED), key=lambda p: (p.scheduled_at is None, p.scheduled_at or now))[:GOING_OUT_LISTED]
    refused_ones = sorted(in_state(ContentStatus.FAILED), key=lambda p: p.scheduled_at or p.created_at, reverse=True)[:NOT_OUT_LISTED]
    went = sorted(in_state(ContentStatus.POSTED), key=_latest_first, reverse=True)[:WENT_OUT_LISTED[reach]]

    wanted = [p.id for p in (*waiting, *going, *refused_ones, *went)]
    posts = {
        p.id: p for p in session.execute(
            select(*_POST_COLUMNS).where(ContentPost.project_id == project_id, ContentPost.id.in_(wanted))
        ).all()
    }
    shown = pictures_of(session, project_id, posts.values())
    to_answer = [posts[p.id] for p in (*refused_ones, *waiting)]
    plan_days = _plan_days(session, project_id, to_answer)
    slots = next_slots(session, project_id, {c[0] for p in to_answer if (c := known_channels(p.platforms))}, now=now, tz_name=tz.key)
    accounts = _Accounts(linked_accounts(session, project_id), project_publishing(session, project_id, ctx.project.user_id))
    reasons = failure_reasons(session, project_id, to_answer)
    # Only a waiting draft's words can be put back here (``restore_words``),
    # and only by the member whose chat changed them.
    changes = last_changes(session, project_id, [posts[p.id] for p in waiting], ctx.user.id)

    def full(p: Any) -> dict[str, Any]:
        post = posts[p.id]
        slot = slots.get(next(iter(known_channels(post.platforms)), ""))
        return _full(
            post, shown[post.id], accounts=accounts.of(post), plan_day=plan_days.get(post.id), slot=slot, tz=tz,
            change=changes.get(post.id),
        )

    not_out, room = _that_fit(
        ({**full(p), **_when(p.scheduled_at, tz), "scheduler_said": clip(reasons.get(p.id), REASON_MAX_CHARS)} for p in refused_ones), _FULL_MAX_CHARS,
    )
    drafts, _ = _that_fit((full(p) for p in waiting), room)
    by_channel = sorted(on.items(), key=lambda c: (-len(c[1]), c[0]))
    answer = {
        "status": STATUS_POSTS if every else STATUS_NO_POSTS,
        "today": today.isoformat(),
        "channel": channel,
        "counts": _counts(mine),
        "channels": [{"channel": c, "posts": len(theirs), **_counts(theirs)} for c, theirs in by_channel],
        "waiting": drafts,
        "not_out": not_out,
        "going_out": [
            {
                **_row(posts[p.id], shown[p.id]), **_when(p.scheduled_at, tz), **accounts.of(posts[p.id]),
                "accounts_are": ACCOUNTS_LINKED, **_awaiting(posts[p.id], unsettled, now),
            }
            for p in going
        ],
        "went_out": [{**_row(posts[p.id], shown[p.id]), **_when(p.posted_at, tz), "numbers": _numbers(posts[p.id].perf)} for p in went],
    }
    # Which app, how much is on each list and whether it was narrowed. No word
    # of a post, no channel and no date.
    capture_event(EVENT_POSTS_SHOWN, {"app": app_name(ctx), "status": answer["status"], "narrowed": channel is not None, **answer["counts"]})
    return ok(answer)


# -- the two answers that publish nothing --------------------------------------------------


def _post_of(ctx: AppCall, tool: str, ref: Any) -> ContentPost:
    """The post a reference names, if it is one of this project's that a list
    shows. The same refusal for one of another project's and one that never
    was, so a reference tells an app nothing about anybody else's."""
    post_id = _uuid(ref)
    if post_id is None:
        raise _Refused(refused("bad_arguments", f"{tool} takes post as a reference read_posts gave."))
    post = ctx.session.get(ContentPost, post_id)
    if post is None or post.project_id != ctx.project.id or post.status == ContentStatus.PENDING:
        raise _Refused(refused("not_found", "That post is not in this project any more."))
    return post


def _answered(ctx: AppCall, post: ContentPost, state: str, **more: Any) -> dict:
    """What a write did, told so that the app can say it without a word of the
    post: its channels, its plan's day, and the list it is on now."""
    plan_day = _plan_days(ctx.session, ctx.project.id, [post]).get(post.id)
    return ok({
        "post": str(post.id), "state": state, "channels": list(known_channels(post.platforms)),
        "plan_day": plan_day.isoformat() if plan_day else None, **more,
    })


def skip_draft(ctx: AppCall, arguments: dict) -> dict:
    """One ``skip_draft`` call: no to a waiting draft, with one of the queue's
    five reasons (``drafts.skip``). Refused: ``bad_arguments``, ``not_found``,
    ``not_waiting`` (it was answered already, here or elsewhere),
    ``rate_limited``."""
    try:
        reason = SkipReason(arguments.get("reason"))
    except ValueError:
        return refused("bad_arguments", f"skip_draft takes reason as one of: {', '.join(SkipReason)}.")
    try:
        post = _post_of(ctx, "skip_draft", arguments.get("post"))
    except _Refused as no:
        return no.result
    if (limit := _limited(_SKIPS, str(ctx.user.id))) is not None:
        return limit
    try:
        learned = skip(ctx.session, post, reason, user_id=ctx.user.id)
    except NotWaiting:
        return refused("not_waiting", "That draft was already answered.")
    capture_event(EVENT_DRAFT_SKIPPED, {"app": app_name(ctx), "reason": str(reason), "learned": learned})
    return _answered(ctx, post, "skipped", reason=str(reason), learned=learned)


def take_back(ctx: AppCall, arguments: dict) -> dict:
    """One ``take_back`` call: a scheduled post becomes a draft again, by the
    path a post's own screen takes when its status leaves Scheduled
    (``drafts.keep_queue_in_step``): the booking is cancelled first, and the
    row changes only once it is. Refused: ``bad_arguments``, ``not_found``,
    ``not_scheduled``, ``already_out`` (the post is marked posted by then),
    ``not_connected``, ``scheduler_failed`` with ``why``, ``rate_limited``."""
    try:
        post = _post_of(ctx, "take_back", arguments.get("post"))
    except _Refused as no:
        return no.result
    if post.status == ContentStatus.POSTED:
        return refused("already_out", "That post already went out.")
    if post.status != ContentStatus.SCHEDULED:
        return refused("not_scheduled", "That post is not scheduled.")
    if (limit := _limited(_TAKE_BACKS, str(ctx.user.id))) is not None:
        return limit
    session, booked, spec = ctx.session, is_queued_at_publisher(post), spec_for(post.publisher)
    label = spec.label if spec else "The scheduler"
    if booked:
        before_caption, before_replies = post.caption, list(post.replies or [])
        post.status = ContentStatus.DRAFT.value
        try:
            asyncio.run(keep_queue_in_step(session, ctx.project.user_id, post, before_caption, before_replies))
        except PostAlreadyOut:
            return refused("already_out", "That post already went out. It is marked posted now.")
        except VendorNotConnected:
            session.rollback()
            return refused("not_connected", f"{label} is not connected any more, so the booking could not be cancelled. The post is still scheduled.")
        except PublisherError as exc:
            # Its own sentence is a stranger's and may name an address; the
            # app words these by ``why``.
            return refused("scheduler_failed", f"{label} did not cancel the booking. The post is still scheduled.", why=str(why_failed(exc)))
    else:
        # Marked scheduled by hand: no scheduler holds it, so there is nobody to ask.
        forget_schedule(post)
    post.updated_at = utcnow()
    session.add(post)
    session.commit()
    capture_event(EVENT_POST_TAKEN_BACK, {"app": app_name(ctx), "booked": booked})
    return _answered(ctx, post, "waiting", cancelled=booked)


def restore_words(ctx: AppCall, arguments: dict) -> dict:
    """One ``restore_words`` call: a waiting draft gets back the words it had
    before Duct changed them from a chat, by the reference ``read_posts`` gave
    as ``changed.edit``. Refused: ``bad_arguments``, ``not_found``,
    ``not_waiting`` (it is no longer a waiting draft), ``changed_since`` (the
    words were edited again, or already put back), ``rate_limited``."""
    edit = _uuid(arguments.get("edit"))
    if edit is None:
        return refused("bad_arguments", "restore_words takes edit as the reference read_posts gave in changed.")
    try:
        post = _post_of(ctx, "restore_words", arguments.get("post"))
    except _Refused as no:
        return no.result
    if post.status != ContentStatus.DRAFT:
        return refused("not_waiting", "That post is not a waiting draft any more.")
    if (limit := _limited(_RESTORES, str(ctx.user.id))) is not None:
        return limit
    try:
        restore_post_words(ctx.session, post, edit, user_id=ctx.user.id)
    except ChangedSince:
        return refused("changed_since", "Those words were changed again since, so they stay as they are.")
    capture_event(EVENT_WORDS_RESTORED, {"app": app_name(ctx)})
    return _answered(ctx, post, "waiting", restored=True)


__all__ = [
    "ACCOUNTS_LINKED", "ACCOUNTS_LISTED", "GOING_OUT_LISTED", "HANDLE_MAX_CHARS", "HASHTAGS_LISTED", "HASHTAG_MAX_CHARS", "NOT_OUT_LISTED", "REASON_MAX_CHARS",
    "SLIDES_LISTED", "SLIDE_MAX_CHARS", "STATUS_NO_POSTS", "STATUS_POSTS", "TITLE_MAX_CHARS", "WAITING_LISTED", "WENT_OUT_ALL", "WENT_OUT_LATEST",
    "WENT_OUT_LISTED", "WORDS_MAX_CHARS", "read_posts", "restore_words", "skip_draft", "take_back",
]
