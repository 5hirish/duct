"""The words a saved post had before an agent changed them, and putting them
back (#981).

A person asks Duct, in the chat beside an app, to make a draft shorter. The
post writer saves the new words over the old ones, which is right: the draft
she approves is the one on the row. But the old ones were hers to keep, and
until now only slides had a history (``agents/content/slide_versions.py``).

**Where they are kept.** In ``activity_logs``, which already answers "who did
what to a project, when" (``backend/AGENTS.md``, "Before adding a table"): one
row for each time an agent changed a saved post's words, holding the words
before and after. No new table and no new column. The row is also what the
Activity page shows.

**What counts as the words.** ``FIELDS``: the title, the caption, the hashtags
and the replies. Slides keep their own history and are not touched here.

**One request, one change.** A writer saves more than once while it answers
one message (a draft, then the same draft tightened), and what she would get
back is the words from before she asked. So a change made before the person
has said anything more in that conversation is folded into the one before it:
the row keeps its first ``before`` and takes the newest ``after``.

**When a change can be undone, and by whom.** By the member whose chat made
it, while the post's words are still exactly what that change left
(``last_changes``). Words edited again since, by anyone, are the newer truth:
an undo must never wipe out a later change, so the mark is gone and the
restore is refused (``ChangedSince``). Undone once, a change cannot be undone
again.

An unsaved draft (``pending``) is the agent's own work in progress, rewritten
many times a turn: it has no earlier words of a person's, and nothing is
recorded for it.
"""

from __future__ import annotations

from typing import Any
from uuid import UUID

from sqlalchemy import func, select
from sqlmodel import Session

from agents.content.schema import ContentStatus
from agents.core.events import EventKind
from models.activity import ActivityLog
from models.content import AgentEvent, ContentPost
from service.activity import log_activity
from utils.dates import utcnow

#: The activity rows this module writes and reads.
CATEGORY = "content"
ACTION_CHANGED = "post.words_changed"
ACTION_RESTORED = "post.words_restored"
TARGET = "post"
#: The fields that are a post's words.
FIELDS = ("title", "caption", "hashtags", "replies")
#: How many change rows one read looks through for a list of posts.
_LOOKED_THROUGH = 200


class ChangedSince(Exception):
    """The words are no longer what the change left: they were edited again,
    or the change was already undone."""


def words_of(post: Any) -> dict[str, Any]:
    """A post's words, in the shape they are kept and compared in."""
    return {
        "title": post.title or "",
        "caption": post.caption or "",
        "hashtags": [tag for tag in (post.hashtags or []) if isinstance(tag, str)],
        "replies": [reply for reply in (post.replies or []) if isinstance(reply, str)],
    }


def record_change(
    db: Session, post: ContentPost, before: dict[str, Any], *,
    user_id: UUID | None, conversation_id: UUID | None, agent_type: str,
) -> bool:
    """Keep the words a saved post had before an agent's write, if the write
    changed any. Called after the write is committed; says whether a row was
    written."""
    if post.status == ContentStatus.PENDING:
        return False
    after = words_of(post)
    if after == before:
        return False
    earlier = _newest(db, post)
    if earlier is not None and _stood_on(earlier, before) and _same_request(db, earlier, conversation_id):
        data = {**earlier.data, "after": after}
        if after == data.get("before"):
            # Changed and changed back: there is nothing left to undo.
            data["undone_at"] = utcnow().isoformat()
        earlier.data = data
        db.add(earlier)
        db.commit()
        return True
    log_activity(
        db,
        category=CATEGORY,
        action=ACTION_CHANGED,
        source="agent",
        project_id=post.project_id,
        user_id=user_id,
        conversation_id=conversation_id,
        agent_type=agent_type,
        target_type=TARGET,
        target_id=str(post.id),
        summary="Duct changed the words of a post",
        data={"before": before, "after": after},
    )
    return True


def _stood_on(row: ActivityLog, words: dict[str, Any]) -> bool:
    """Whether ``words`` are what this change left, and it was not undone."""
    data = row.data or {}
    return not data.get("undone_at") and data.get("after") == words


def _still_stands(row: ActivityLog, post: Any) -> bool:
    return _stood_on(row, words_of(post))


def _newest(db: Session, post: ContentPost) -> ActivityLog | None:
    """The last change an agent made to this post's words."""
    return db.execute(
        select(ActivityLog)
        .where(
            ActivityLog.project_id == post.project_id,
            ActivityLog.action == ACTION_CHANGED,
            ActivityLog.target_type == TARGET,
            ActivityLog.target_id == str(post.id),
        )
        .order_by(ActivityLog.created_at.desc())
        .limit(1)
    ).scalars().first()


def _same_request(db: Session, row: ActivityLog, conversation_id: UUID | None) -> bool:
    """Whether ``row`` was written while answering the message the conversation
    is still on: the person has said nothing there since."""
    if conversation_id is None or row.conversation_id != conversation_id:
        return False
    said = db.execute(
        select(func.max(AgentEvent.created_at)).where(
            AgentEvent.conversation_id == conversation_id, AgentEvent.kind == EventKind.USER,
        )
    ).scalar()
    # Compared as the database returned both: SQLite keeps neither one's zone.
    return said is None or said.replace(tzinfo=None) <= row.created_at.replace(tzinfo=None)


def last_changes(db: Session, project_id: UUID, posts: list[Any], user_id: UUID | None) -> dict[UUID, ActivityLog]:
    """For each post an agent changed from this member's chat and nobody has
    edited since: the change they can still undo. One read for a whole list."""
    by_id = {str(post.id): post for post in posts}
    if not by_id:
        return {}
    rows = db.execute(
        select(ActivityLog)
        .where(
            ActivityLog.project_id == project_id,
            ActivityLog.action == ACTION_CHANGED,
            ActivityLog.target_type == TARGET,
            ActivityLog.target_id.in_(list(by_id)),
        )
        .order_by(ActivityLog.created_at.desc())
        .limit(_LOOKED_THROUGH)
    ).scalars()
    newest: dict[str, ActivityLog] = {}
    for row in rows:
        newest.setdefault(row.target_id, row)
    return {
        by_id[key].id: row for key, row in newest.items()
        if user_id is not None and row.user_id == user_id and _still_stands(row, by_id[key])
    }


def restore(db: Session, post: ContentPost, change_id: UUID, *, user_id: UUID | None) -> None:
    """Put back the words ``post`` had before one agent change, and mark the
    change undone. Raises ``ChangedSince`` when that change is not the one the
    words still stand on, or was made from another member's chat. Commits."""
    row = db.get(ActivityLog, change_id)
    if (
        row is None or row.project_id != post.project_id or row.action != ACTION_CHANGED
        or row.target_id != str(post.id) or user_id is None or row.user_id != user_id
        or not _still_stands(row, post)
    ):
        raise ChangedSince
    before = (row.data or {}).get("before") or {}
    for field in FIELDS:
        if field in before:
            setattr(post, field, before[field])
    post.updated_at = utcnow()
    row.data = {**(row.data or {}), "undone_at": utcnow().isoformat(), "undone_by": str(user_id) if user_id else ""}
    db.add(post)
    db.add(row)
    db.commit()
    log_activity(
        db,
        category=CATEGORY,
        action=ACTION_RESTORED,
        source="user",
        project_id=post.project_id,
        user_id=user_id,
        target_type=TARGET,
        target_id=str(post.id),
        summary="Put back a post's words from before Duct changed them",
        data={"change_id": str(change_id)},
    )


__all__ = [
    "ACTION_CHANGED", "ACTION_RESTORED", "CATEGORY", "FIELDS", "TARGET", "ChangedSince",
    "last_changes", "record_change", "restore", "words_of",
]
