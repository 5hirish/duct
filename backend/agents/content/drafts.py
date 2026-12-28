"""A person's answer to a post, and what their answer rests on.

Two screens ask the same questions of a project's posts: Content Studio's
drafts queue (``routes/content.py``) and the Post studio app
(``service/app_host/posts.py``, #963). When would this draft go out, what does
a no teach the next one, how does a scheduled post come back, why did one not
go out. The answers are here once, so a skip in either place writes the same
memory and a post taken back in either place leaves the scheduler's queue the
same way.

Nothing here speaks HTTP. What cannot be done is an exception (``NotWaiting``,
or ``PostAlreadyOut``, ``PublisherError`` and ``VendorNotConnected`` from below)
and each caller words it: a route as a status, an app's tool as a code.
"""

from __future__ import annotations

from collections.abc import Iterable
from datetime import datetime, timezone
from enum import StrEnum
from uuid import UUID

from sqlalchemy import select
from sqlmodel import Session

from agents.brand.channels import primary_channel, resolve
from agents.content.best_time import BestSlot, next_slot
from agents.content.publishing import PostAlreadyOut, cancel, push_edit, went_out, words_changed
from agents.content.schema import ContentStatus
from agents.registry import AgentType
from models.activity import ActivityLog
from models.content import ContentPost
from models.memory import SOURCE_USER
from service.memory import remember
from service.publishers import PublisherError
from service.publishers.registry import publisher_for
from utils.dates import utcnow

# -- a no, and what it teaches -------------------------------------------------------

# A draft nobody has published, scheduled or turned down yet. Pending is the
# agent's unsaved draft, still open in its workspace; draft is a kept one.
SKIPPABLE = (ContentStatus.PENDING, ContentStatus.DRAFT)


class SkipReason(StrEnum):
    """Why a draft got a no. Crosses the wire (the queue card's five chips,
    app/src/lib/contentEnums.js); each says something different about what
    the next draft should do, so there are few and they do not overlap."""

    NOT_TRUE        = "not_true"
    TOO_REVEALING   = "too_revealing"
    NOT_INTERESTING = "not_interesting"
    ALREADY_SAID    = "already_said"
    WRONG_VOICE     = "wrong_voice"


# How each reason reads in the memory the agent's next draft sees. The digest
# renders a memory's title and nothing else, so the lesson is in the title.
_SKIP_WORDS = {
    SkipReason.NOT_TRUE:        "it was not true",
    SkipReason.TOO_REVEALING:   "it gave too much away",
    SkipReason.NOT_INTERESTING: "it was not interesting enough to post",
    SkipReason.ALREADY_SAID:    "it had already been said",
    SkipReason.WRONG_VOICE:     "it did not sound like them",
}
# A topic long enough to name the draft, short enough that the title keeps
# its reason inside the memory's 200-character title.
_SKIP_TOPIC_CHARS = 90
_SKIP_CAPTION_CHARS = 400


class NotWaiting(Exception):
    """The post is not a draft any more, so there is nothing to say no to."""


def _skip_title(post: ContentPost, reason: SkipReason) -> str:
    channel = resolve(primary_channel(post.platforms)).label
    topic = (post.topic or "").strip()
    if len(topic) > _SKIP_TOPIC_CHARS:
        topic = topic[: _SKIP_TOPIC_CHARS - 1].rstrip() + "…"
    about = f' on "{topic}"' if topic else ""
    return f"Skipped a {channel} draft{about}: {_SKIP_WORDS[reason]}"


def skip(db: Session, post: ContentPost, reason: SkipReason, *, user_id: UUID) -> bool:
    """No to a draft, with the one reason that decides what the next one
    looks like. The draft is discarded, and the reason becomes a feedback
    memory the next draft reads, so the same miss is not proposed twice.
    Feedback, not decision: the digest pins the five newest goals and
    decisions, and a week of skips would have pushed the project's real ones
    out of it. Feedback ranks high among recent entries instead.

    Returns whether the reason was kept: memory is a side effect that may
    fail, and the draft is skipped either way. Commits."""
    if post.status not in SKIPPABLE:
        raise NotWaiting
    post.status = ContentStatus.DISCARDED.value
    post.updated_at = utcnow()
    db.add(post)
    db.commit()
    db.refresh(post)
    kept = remember(
        db,
        kind="feedback",
        title=_skip_title(post, reason),
        body=f"The draft read: {(post.caption or '')[:_SKIP_CAPTION_CHARS]}",
        project_id=post.project_id,
        user_id=user_id,
        source_type=SOURCE_USER,
        confidence="high",
        agent_type=str(AgentType.TIKTOK_STUDIO),
        meta={"skip_reason": str(reason), "post_id": str(post.id)},
    )
    return kept is not None


# -- when a draft would go out ---------------------------------------------------------


def next_slots(db: Session, project_id: UUID, channels: Iterable[str], *, now: datetime, tz_name: str | None) -> dict[str, BestSlot]:
    """The next good time for a post on each of ``channels``, in the reader's
    zone: the account's own best hour once enough posts there have numbers,
    else the channel's default; never on top of a post already scheduled
    there (``best_time.next_slot``). One slot a channel: two drafts for the
    same one are offered the same time until one of them takes it."""
    wanted = set(channels)
    if not wanted:
        return {}
    # Not whole rows: a post's slides are most of its weight and say nothing here.
    rows = db.execute(
        select(ContentPost.status, ContentPost.platforms, ContentPost.posted_at, ContentPost.scheduled_at, ContentPost.perf).where(
            ContentPost.project_id == project_id,
            ContentPost.status.in_([ContentStatus.POSTED, ContentStatus.SCHEDULED]),
        )
    ).all()
    slots = {}
    for channel in wanted:
        here = [p for p in rows if primary_channel(p.platforms) == channel]
        taken = [
            (p.scheduled_at if p.scheduled_at.tzinfo else p.scheduled_at.replace(tzinfo=timezone.utc))
            for p in here if p.status == ContentStatus.SCHEDULED and p.scheduled_at
        ]
        posted = [p for p in here if p.status == ContentStatus.POSTED]
        slots[channel] = next_slot(channel, posts=posted, taken=taken, now=now, tz_name=tz_name)
    return slots


# -- a post a scheduler is holding -------------------------------------------------------


async def keep_queue_in_step(db: Session, owner_id: UUID, post: ContentPost, before_caption: str, before_replies: list) -> None:
    """An edit to a post a scheduler is holding reaches the scheduler before
    it is saved here, or it is not saved at all; otherwise the queue publishes
    words the person already changed. Moving the post out of Scheduled takes
    it off the queue. Marking it posted by hand touches nothing there.

    ``post`` carries the change and is not committed; the caller commits once
    this returns. ``owner_id`` is the project's owner, whose key is spent
    (``VendorNotConnected`` without one). A post that already went out is
    marked posted, committed, and raised as ``PostAlreadyOut``; a scheduler
    that fails leaves the row as it was and raises ``PublisherError``."""
    if post.status == ContentStatus.POSTED:
        return
    unscheduled = post.status != ContentStatus.SCHEDULED
    if not unscheduled and not words_changed(post, before_caption, before_replies):
        return
    pub = publisher_for(owner_id, post.publisher, db)
    try:
        async with pub:
            if unscheduled:
                asked_for = post.status
                await cancel(pub, post)
                post.status = asked_for
            else:
                await push_edit(pub, post)
    except PostAlreadyOut:
        db.rollback()
        db.refresh(post)
        went_out(post)
        db.add(post)
        db.commit()
        raise
    except PublisherError:
        db.rollback()
        raise


# -- a post that did not go out ------------------------------------------------------------

# The activity row a failed post's reason lives on. The post row has no column
# for it, and a migration for one sentence that matters only until the post is
# published again bought nothing activity_logs does not already record: what
# happened to a post, when, and that nobody here did it.
POST_FAILED = "content_post.failed"
POST_TARGET = "content_post"


def failure_reasons(db: Session, project_id: UUID, posts: Iterable) -> dict[UUID, str]:
    """The scheduler's reason for each failed post among ``posts``, from the
    newest activity row that marked it failed."""
    failed_ids = [str(p.id) for p in posts if p.status == ContentStatus.FAILED]
    if not failed_ids:
        return {}
    rows = db.execute(
        select(ActivityLog.target_id, ActivityLog.data)
        .where(
            ActivityLog.project_id == project_id,
            ActivityLog.target_type == POST_TARGET,
            ActivityLog.action == POST_FAILED,
            ActivityLog.target_id.in_(failed_ids),
        )
        .order_by(ActivityLog.created_at.desc())
    ).all()
    reasons: dict[UUID, str] = {}
    for target_id, data in rows:
        reasons.setdefault(UUID(target_id), str((data or {}).get("reason") or ""))
    return reasons


__all__ = [
    "NotWaiting", "POST_FAILED", "POST_TARGET", "SKIPPABLE", "SkipReason", "failure_reasons", "keep_queue_in_step", "next_slots", "skip",
]
