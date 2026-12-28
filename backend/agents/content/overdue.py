"""What became of the scheduled posts whose time has passed (#311).

A scheduler publishes a post on its own and tells nobody, so Duct asks. Two
reads do, before they list a project's posts: Content Studio's board
(``routes/content.py``) and the Post studio app's ``read_posts``
(``service/app_host/posts.py``, #963). Both call ``settle_overdue``, so a post
reads posted, refused with the scheduler's reason, or still waiting, whichever
screen was opened first.

It asks on the key of the project's owner, who pays and whose queue it is, and
never on the member's who opened the screen. All it sends is a read of a post
already booked there.

It is best effort in every direction: a listing goes ahead whatever comes of
it, and a post nothing was learned about keeps its status. Why nothing was
learned is a code (``Unsettled``), for a caller that can say so.
"""

from __future__ import annotations

import asyncio
import logging
import time
from dataclasses import dataclass, fields
from datetime import datetime
from enum import StrEnum
from uuid import UUID

from sqlalchemy import or_, select
from sqlmodel import Session

from agents.content.drafts import POST_FAILED, POST_TARGET
from agents.content.publishing import is_queued_at_publisher, settle
from agents.content.schema import ContentStatus
from models.content import ContentPost
from service.activity import log_activity
from service.publishers import PublisherError
from service.publishers.registry import connected_specs, publisher_for, spec_for

logger = logging.getLogger(__name__)

# How often one project's lists may ask its schedulers, how many posts one of
# them asks about, and how long it waits for all of them together. A list is
# read on every visit and after every save; without the window each would be a
# round of scheduler calls, without the cap a backlog of a hundred overdue
# posts would hold one listing for two hundred, and without the deadline a slow
# scheduler would be a slow screen.
SETTLE_EVERY = 60.0      # seconds
SETTLE_BATCH = 10
SETTLE_DEADLINE = 8.0    # seconds
_settled_at: dict[UUID, float] = {}


class Unsettled(StrEnum):
    """Why a post past its time is still listed as scheduled. Crosses the wire
    (``read_posts``' ``awaiting_why``): add one, never change one."""

    STILL_QUEUED  = "still_queued"    # the scheduler answered: it has not sent it yet
    JUST_ASKED    = "just_asked"      # asked within the last minute, so not again yet
    IN_LINE       = "in_line"         # more were overdue than one listing asks about
    NOT_BOOKED    = "not_booked"      # marked scheduled by hand: no scheduler holds it
    NOT_CONNECTED = "not_connected"   # the owner's key for the scheduler holding it is gone
    KEY           = "key"             # that key was refused
    BUSY          = "busy"            # too many requests there
    TIMEOUT       = "timeout"         # no answer inside the deadline
    UNREACHABLE   = "unreachable"     # it is down, or could not be reached
    REFUSED       = "refused"         # it would not say


def why_failed(exc: PublisherError) -> Unsettled:
    """A scheduler's failure as what a person can do about it: paste a new
    key, or try again."""
    if exc.key_rejected:
        return Unsettled.KEY
    if exc.status_code == 429:
        return Unsettled.BUSY
    return Unsettled.UNREACHABLE if not exc.status_code or exc.status_code >= 500 else Unsettled.REFUSED


@dataclass
class _Booking:
    """What ``publishing.settle`` reads and writes of a post, off its row: the
    database connection is given back while the scheduler is asked, and a row
    read after that would take it again."""

    status: str
    publisher: str
    publisher_post_id: str
    publisher_metrics_id: str
    published_via: str
    published_url: str
    scheduled_at: datetime | None
    posted_at: datetime | None

    @classmethod
    def of(cls, post: ContentPost) -> _Booking:
        return cls(**{f.name: getattr(post, f.name) for f in fields(cls)})

    def write_to(self, post: ContentPost) -> None:
        for f in fields(self):
            setattr(post, f.name, getattr(self, f.name))


@dataclass
class _Asked:
    post_id: UUID
    ref: str                                  # the scheduler's id for it, when we asked
    booking: _Booking
    trouble: Unsettled | None = Unsettled.TIMEOUT   # until it answers
    failed: str | None = None                 # the scheduler's reason, "" when it gave none


def settle_overdue(db: Session, project_id: UUID, owner_id: UUID, *, now: datetime, untimed: bool = False) -> dict[UUID, Unsettled]:
    """Settle the project's scheduled posts whose time has passed against the
    scheduler holding each: posted, failed with the scheduler's reason, or a
    draft again when it no longer holds one (``publishing.settle``). Returns why
    for each one looked at that is still scheduled. Commits, so the caller's rows
    are read again after it; the connection is not held while it waits.

    ``untimed`` asks as well about posts with no stored time (scheduled by the
    agent before #272). The first answer gives such a post one, so it is asked
    about once; but it may not be due, so a caller that promises to ask only
    about posts past their time leaves it off."""
    due = ContentPost.scheduled_at <= now
    overdue = db.execute(
        select(ContentPost)
        .where(
            ContentPost.project_id == project_id,
            ContentPost.status == ContentStatus.SCHEDULED,
            ContentPost.publisher_post_id != "",
            or_(ContentPost.scheduled_at.is_(None), due) if untimed else due,
        )
        .order_by(ContentPost.scheduled_at)
        .limit(SETTLE_BATCH)
    ).scalars().all()
    if not overdue:
        return {}
    connected = {spec.id for spec in connected_specs(owner_id, db)}
    unsettled = {p.id: Unsettled.NOT_CONNECTED for p in overdue if p.publisher not in connected}
    by_publisher: dict[str, list[_Asked]] = {}
    for post in overdue:
        if post.id not in unsettled:
            by_publisher.setdefault(post.publisher, []).append(_Asked(post.id, post.publisher_post_id, _Booking.of(post)))
    if not by_publisher:
        return unsettled
    started, last = time.monotonic(), _settled_at.get(project_id)
    if last is not None and started - last < SETTLE_EVERY:
        return unsettled | {a.post_id: Unsettled.JUST_ASKED for asked in by_publisher.values() for a in asked}
    _settled_at[project_id] = started
    rounds = [(publisher_for(owner_id, publisher_id, db), asked) for publisher_id, asked in by_publisher.items()]
    db.commit()   # gives the connection back
    asyncio.run(_ask_all(rounds))
    for _, asked in rounds:
        for one in asked:
            if (why := _keep(db, project_id, one)) is not None:
                unsettled[one.post_id] = why
    return unsettled


async def _ask_all(rounds: list[tuple]) -> None:
    """Ask about every post at once, inside one deadline for all of them. What
    was answered by then counts, and the rest are left as they were."""
    async def one(pub, asked: _Asked) -> None:
        try:
            asked.failed = await settle(pub, asked.booking)
            asked.trouble = None
        except PublisherError as exc:
            asked.trouble = why_failed(exc)
            logger.warning("content: couldn't settle post %s: %s", asked.post_id, exc)
        except Exception:  # noqa: BLE001 — a scheduler's odd answer must not take the list down with it
            asked.trouble = Unsettled.UNREACHABLE
            logger.warning("content: couldn't settle post %s", asked.post_id, exc_info=True)

    async def at(pub, posts: list[_Asked]) -> None:
        try:
            async with pub:
                await asyncio.gather(*(one(pub, asked) for asked in posts))
        except Exception:  # noqa: BLE001 — opening or closing one scheduler must not lose the others' answers
            logger.warning("content: a scheduler's connection failed while settling posts", exc_info=True)

    try:
        await asyncio.wait_for(asyncio.gather(*(at(pub, posts) for pub, posts in rounds)), timeout=SETTLE_DEADLINE)
    except TimeoutError:
        logger.warning("content: a scheduler took over %ss to say what became of overdue posts", SETTLE_DEADLINE)


def _keep(db: Session, project_id: UUID, asked: _Asked) -> Unsettled | None:
    """Write what the scheduler answered onto the row, and why it stays
    scheduled if it does. The row is read again, and locked: somebody may have
    taken the post back, or another listing settled it, while we waited, and
    the answer was about the booking we asked for."""
    if asked.trouble is not None:
        return asked.trouble
    post = db.get(ContentPost, asked.post_id, populate_existing=True, with_for_update=True)
    if post is None or not is_queued_at_publisher(post) or post.publisher_post_id != asked.ref:
        db.commit()
        return None
    publisher_id = post.publisher
    asked.booking.write_to(post)
    db.add(post)
    db.commit()
    if asked.failed is not None:
        spec = spec_for(publisher_id)
        log_activity(
            db, category="content", action=POST_FAILED, source="auto",
            project_id=project_id, target_type=POST_TARGET, target_id=str(post.id),
            summary=f"{spec.label if spec else 'The scheduler'} didn't publish “{post.topic or post.post_dir_slug}” at its scheduled time.",
            data={"reason": asked.failed, "publisher": publisher_id, "publisher_post_id": asked.ref},
        )
    return Unsettled.STILL_QUEUED if post.status == ContentStatus.SCHEDULED else None


__all__ = ["SETTLE_BATCH", "SETTLE_DEADLINE", "SETTLE_EVERY", "Unsettled", "settle_overdue", "why_failed"]
