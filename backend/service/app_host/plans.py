"""``read_plans``: the project's content plans, and one of them as of today (#962).

The Planner app opens on this week's posts and the next one to write. One call
answers everything it draws: the project's plans for its menu, and one plan
with its posts as rows, the counts of its lead card and why it is made the way
it is. It reads the project's rows and nothing else: no model, no request to
anyone (a scheduled post whose time has passed is told as ``awaiting_result``
and not asked about: Content Studio's own listing settles it), no write.

What a day means today, and where its post stands, are the plan board's rules,
held in ``agents/content/plan_board.py``. This module reads the rows, cuts
every string to size and answers.

* **Which plan.** ``plan`` is an id from the list. Without one: the plan
  covering today, else the one that ended last, else the soonest ahead. With
  no plan at all the status is ``no_plan``, with what Duct plans from and which
  of it is ready, as the Plan tab's first screen works them out
  (``PlanDayOne.jsx``, ``Sources``).
* **Whose day.** ``today`` is the reader's own date (``tools.local_day``) and
  ``tz`` their zone, because a post due at 23:30 is on that day for them and on
  the next in UTC. A zone nobody knows is UTC.
* **What the words are.** A topic, a source's title and the plan's reasons were
  written by a model or by a stranger. The app shows them and never puts them
  in a request to Duct. What it may name a post by is a date, a channel code
  from Duct's own list and a number.
* **A post's reference** (``post``) is for ``open_duct`` alone, and is there
  only while the post is, so the button never opens an empty page.

An answer is a product event (``app_plan_shown``) with counts and no word of a
plan, and never an ``activity_logs`` row: reading changes nothing. Refusals are
``bad_arguments``, ``not_found`` (no such plan in this project, whoever else
has one) and ``rate_limited``; the limit is in ``tools.py``'s table.
"""

from __future__ import annotations

from collections.abc import Iterable
from datetime import date, datetime
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo

from sqlalchemy import func, or_, select
from sqlmodel import Session

from agents.content import plan_board as board
from agents.content.best_time import zone
from agents.content.feed import clip
from agents.content.publishing import linked_accounts
from agents.content.schema import ContentTool
from agents.core.events import EventKind
from models.content import AgentConversation, AgentEvent, ContentPlan, ContentPost
from models.project import Project
from service.analytics import capture_event
from service.app_host.tools import EVENT_PLAN_SHOWN, AppCall, _limited, app_name, local_day, ok, refused
from service.ratelimit import RateLimit
from utils.dates import utcnow

# What the answer's ``status`` says. On the wire: add one, never change one.
STATUS_PLAN = "plan"
STATUS_NO_PLAN = "no_plan"

# Per member (``tools.py``'s table): an open is one call, a plan picked from
# the menu another, and a press of "Try again" a third.
_READS = RateLimit(limit=30, window_seconds=600.0)

# How long each string may be. A row says one topic in at most three lines; a
# reason is a sentence or two; the rest are labels.
NAME_MAX_CHARS = 120
TOPIC_MAX_CHARS = 300
SOURCE_MAX_CHARS = 160
REASON_MAX_CHARS = 300
VOICE_MAX_CHARS = 200
LABEL_MAX_CHARS = 60

# How many plans the menu lists, and how many are read to choose the one to
# open on: two years of a plan a week, so an old plan covering today is found.
PLANS_LISTED = 24
_PLANS_READ = 104
# A plan made now has at most ``MAX_PLAN_DAYS`` days. An older one can hold
# more, and past two of those the app is not drawing a plan anybody reads:
# the rows stop, and the counts are still of every day.
ROWS_MAX = 60
# How many topics of the brand's are named before the count says the rest.
TOPICS_NAMED = 5
_ZONE_MAX_CHARS = 64

# A post's rows, without its slides, its page and its history: a plan's worth
# of those is megabytes, and nothing here reads them.
_POST_COLUMNS = (
    ContentPost.id, ContentPost.plan_id, ContentPost.status, ContentPost.posted_at, ContentPost.scheduled_at,
    ContentPost.platforms, ContentPost.post_type, ContentPost.topic,
)


def _uuid(value: Any) -> UUID | None:
    try:
        return UUID(str(value))
    except ValueError:
        return None


def _day(value: date | None) -> str | None:
    return value.isoformat() if value else None


def _plans(session: Session, project_id: UUID, *, only: UUID | None = None) -> list[Any]:
    """The project's plans, newest first as the board lists them, or just one."""
    query = select(ContentPlan.id, ContentPlan.name, ContentPlan.start_date, ContentPlan.days, ContentPlan.created_at).where(
        ContentPlan.project_id == project_id
    )
    if only is not None:
        query = query.where(ContentPlan.id == only)
    return list(session.execute(query.order_by(ContentPlan.created_at.desc(), ContentPlan.id).limit(_PLANS_READ)).all())


def _posts(session: Session, project_id: UUID, plans: Iterable[Any]) -> list[Any]:
    """Every post of these plans, and every one their days name: of this
    project, whatever a day's ``post_id`` says."""
    plans = list(plans)
    named = {i for p in plans for d in p.days or [] if isinstance(d, dict) and (i := _uuid(d.get("post_id")))}
    return list(session.execute(
        select(*_POST_COLUMNS).where(
            ContentPost.project_id == project_id,
            or_(ContentPost.plan_id.in_([p.id for p in plans]), ContentPost.id.in_(named)),
        )
    ).all())


def _changed(session: Session, project_id: UUID, plan: Any) -> dict[str, datetime]:
    """When each of the plan's days last changed (``plan_board.changed_days``),
    from the chats of this project that hold a decision about this plan."""
    decided = session.execute(
        select(AgentEvent.conversation_id, AgentEvent.data)
        .join(AgentConversation, AgentConversation.id == AgentEvent.conversation_id)
        .where(
            AgentConversation.project_id == project_id,
            # No chat last used before the plan was made can hold a word of it.
            AgentConversation.last_active_at >= plan.created_at,
            AgentEvent.kind == EventKind.PLAN_DECISION,
        )
    ).all()
    chats = {conversation for conversation, data in decided if (data or {}).get("plan_id") == str(plan.id)}
    if not chats:
        return {}
    events = session.execute(
        select(AgentEvent.conversation_id, AgentEvent.data, AgentEvent.created_at)
        .where(
            AgentEvent.conversation_id.in_(chats),
            or_(
                AgentEvent.kind == EventKind.PLAN_DECISION,
                # By name in the query: a chat's other tool results can be 256 KB each.
                (AgentEvent.kind == EventKind.TOOL_RESULT)
                & AgentEvent.data["name"].as_string().in_([ContentTool.REVISE_PLAN_DAYS, ContentTool.SUBMIT_PLAN]),
            ),
        )
        .order_by(AgentEvent.conversation_id, AgentEvent.seq)
    ).all()
    return board.changed_days(str(plan.id), [(str(c), data or {}, at) for c, data, at in events])


def _source(day: dict) -> dict[str, Any] | None:
    """What shipped work a day was planned from: the first thing it cites, and
    how many more. Its title only: a link out is not the app's to follow."""
    sources = [s for s in day.get("sources") or [] if isinstance(s, dict)] if isinstance(day.get("sources"), list) else []
    if not sources:
        return None
    return {
        "kind": clip(sources[0].get("kind"), LABEL_MAX_CHARS),
        "title": clip(sources[0].get("title"), SOURCE_MAX_CHARS),
        "more": len(sources) - 1,
    }


def _row(row: board.PlanRow, *, there: set[str], changed: dict[str, datetime], start: date | None, tz: ZoneInfo, now: datetime) -> dict[str, Any]:
    slot = board.last_day(start, [None] * (row.index + 1))
    moved = changed.get(slot.isoformat()) if slot else None
    ref = str(row.day.get("post_id") or "")
    return {
        "number": row.index + 1,
        "day": _day(row.date),
        "channels": list(row.channels),
        "kind": row.kind,
        "topic": clip(row.day.get("topic") or (row.post.topic if row.post is not None else ""), TOPIC_MAX_CHARS),
        "state": row.standing,
        "not_out_because": row.not_out,
        "at": row.at.isoformat() if row.at else None,
        "time": f"{row.at.astimezone(tz):%H:%M}" if row.at else None,
        "awaiting_result": row.standing is board.Standing.APPROVED and row.at is not None and row.at < now,
        "source": _source(row.day),
        "changed": _day(moved.astimezone(tz).date()) if moved else None,
        "post": ref if ref in there else None,
    }


def _why(strategy: Any, days: Any) -> dict[str, Any]:
    """Why the plan is made the way it is: the agent's sentences, cut, beside
    the facts Duct kept with them (``plan_board.channel_bets``)."""
    strategy = strategy if isinstance(strategy, dict) else {}

    def said(field: str) -> str:
        return clip(board.plain_words(strategy.get(field)), REASON_MAX_CHARS)

    bets = board.channel_bets(strategy, days)
    for bet in bets:
        for one in [bet["leans_on"], *bet["tries"]]:
            if one is not None:
                one["reason"] = clip(one["reason"], REASON_MAX_CHARS)
    return {
        # What past posts taught, else what the last period's review changed.
        "built_on": said("lesson") or said("review_notes"),
        "best_times": said("best_times"),
        "judged_on": board.goal_of(strategy),
        "tries_out": said("experiment"),
        "channels": bets,
    }


def _plans_from(session: Session, project: Project) -> dict[str, Any]:
    """What Duct plans from, and which of it is ready: ``Sources`` in
    ``PlanDayOne.jsx``, less its TikTok research, which needs a key and not a
    plan. An account is told by its channel, never by its name."""
    brand = project.content_brand if isinstance(project.content_brand, dict) else {}
    said = [brand.get("tone"), brand.get("value_prop"), project.description]
    voice = next((v for v in said if isinstance(v, str) and v.strip()), "")
    pillars = project.content_pillars if isinstance(project.content_pillars, dict) else {}
    items = pillars.get("items") if isinstance(pillars.get("items"), list) else []
    topics = [name for item in items if isinstance(item, dict) and (name := clip(item.get("name"), LABEL_MAX_CHARS))]
    accounts = linked_accounts(session, project.id)
    ready = [bool(voice), bool(topics), bool(accounts)]
    return {
        "ready": sum(ready),
        "total": len(ready),
        "voice": {"ready": bool(voice), "text": clip(voice, VOICE_MAX_CHARS)},
        "topics": {"ready": bool(topics), "count": len(topics), "names": topics[:TOPICS_NAMED]},
        "accounts": {
            "ready": bool(accounts), "count": len(accounts),
            "channels": list(board.known_channels([a.platform for a in accounts])),
        },
    }


def read_plans(ctx: AppCall, arguments: dict) -> dict:
    """One ``read_plans`` call, answered as a ``CallToolResult``."""
    today = local_day(arguments.get("today"))
    asked = arguments.get("plan")
    if asked is not None and not isinstance(asked, str) or asked and _uuid(asked) is None:
        return refused("bad_arguments", "read_plans takes plan as an id from its own list, or none for the plan to open on.")
    named = arguments.get("tz")
    tz = zone(named[:_ZONE_MAX_CHARS] if isinstance(named, str) else None)
    if (limit := _limited(_READS, str(ctx.user.id))) is not None:
        return limit
    session, project_id = ctx.session, ctx.project.id
    plans = _plans(session, project_id)
    if asked:
        plan = next((p for p in plans if p.id == _uuid(asked)), None) or next(iter(_plans(session, project_id, only=_uuid(asked))), None)
        if plan is None:
            return refused("not_found", "That plan is not in this project any more.")
    else:
        plan = board.opening_plan(plans, today)
    if plan is None:
        return _answered(ctx, {"status": STATUS_NO_PLAN, "day": today.isoformat(), "plans_from": _plans_from(session, ctx.project)})

    listed = plans[:PLANS_LISTED]
    posts = _posts(session, project_id, {p.id: p for p in [*listed, plan]}.values())

    def rows_of(p: Any) -> list[board.PlanRow]:
        return board.plan_rows(p.start_date, p.days, board.shown_posts(p.id, posts), today, tz)

    def brief(p: Any, rows: list[board.PlanRow]) -> dict[str, Any]:
        return {
            "id": str(p.id),
            "name": clip(board.display_name(p.name), NAME_MAX_CHARS),
            "first_day": _day(p.start_date),
            "last_day": _day(board.last_day(p.start_date, p.days)),
            "state": board.plan_state(p.start_date, p.days, today),
            "counts": board.counts(rows),
        }

    rows = rows_of(plan)
    week = board.plan_week(plan.start_date, plan.days, today)
    # To write from today on: one whose day has gone is ``not_out``.
    next_up = next((r for r in rows if r.standing is board.Standing.TO_WRITE and r.date is not None), None)
    strategy = session.execute(select(ContentPlan.strategy).where(ContentPlan.id == plan.id)).scalar_one()
    changed, now, there = _changed(session, project_id, plan), utcnow(), {str(p.id) for p in posts}
    total = session.execute(select(func.count()).select_from(ContentPlan).where(ContentPlan.project_id == project_id)).scalar_one()
    return _answered(ctx, {
        "status": STATUS_PLAN,
        "day": today.isoformat(),
        "plans": [brief(p, rows if p.id == plan.id else rows_of(p)) for p in listed],
        "plans_total": total,
        "new_plan_from": board.next_plan_start(plans, today).isoformat(),
        "plan": {
            **brief(plan, rows),
            "week": {"number": week[0], "of": week[1]} if week else None,
            "channels": [{"channel": channel, **counted} for channel, counted in board.channel_counts(rows)],
            "next_to_write": next_up.index + 1 if next_up else None,
            "rows": [_row(r, there=there, changed=changed, start=plan.start_date, tz=tz, now=now) for r in rows[:ROWS_MAX]],
            "why": _why(strategy, plan.days),
        },
    })


def _answered(ctx: AppCall, answer: dict) -> dict:
    """Answer, and say so as a product event: which app, how many plans, and
    how the one shown is going. No word of a plan, no date and no channel."""
    counted = (answer.get("plan") or {}).get("counts") or {}
    capture_event(EVENT_PLAN_SHOWN, {
        "app": app_name(ctx), "status": answer["status"], "plans": answer.get("plans_total", 0),
        "posts": counted.get("total", 0), "posted": counted.get("posted", 0),
        "not_out": counted.get("not_out", 0), "to_go": counted.get("to_go", 0),
    })
    return ok(answer)


__all__ = [
    "LABEL_MAX_CHARS", "NAME_MAX_CHARS", "PLANS_LISTED", "REASON_MAX_CHARS", "ROWS_MAX", "SOURCE_MAX_CHARS",
    "STATUS_NO_PLAN", "STATUS_PLAN", "TOPICS_NAMED", "TOPIC_MAX_CHARS", "VOICE_MAX_CHARS", "read_plans",
]
