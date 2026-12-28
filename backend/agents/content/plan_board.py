"""What a stored plan means today: its rows, where each stands, what it bets on.

The plan board in Content Studio works this out in the browser
(``app/src/lib/contentSchedule.js``, ``contentStatus.js``, ``planStrategy.js``).
The Planner app cannot: its frame gets a tool's answer and no rows. So the same
rules are written here, for ``service/app_host/plans.py``.

**The two must change together.** Each function names the one it mirrors; a
rule changed on one side and not the other makes the app and the board tell a
person two things about one post. What must agree:

* a day's date is when it was published, else when it is scheduled, else its
  own slot, the plan's first day plus its place in the list
  (``effectiveSchedule``), both times read in the reader's zone;
* only a day nobody drafted is missed once it has passed (``isMissed``): a
  draft can still go out late, and a scheduled post already went somewhere;
* a plan is current from its first day to its last (``planState``), and the
  newest one covering a day is that day's plan (``planCovering``).

Three things are this module's own. The board shows a status and a "missed"
mark; here both are one ``Standing``. The board leaves "leans on" out of a
channel with one kind of post (``channelRows``); the Planner's boards name it.
And ``changed_days`` reads when a day last changed, which the board never says.

Plain data in and out: no database, no framework, and no text a model reads.
"""

from __future__ import annotations

import json
import re
from collections import Counter
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from enum import StrEnum
from typing import Any
from zoneinfo import ZoneInfo

from agents.brand.channels import Platform
from agents.content.channel_mix import HOLDS, LEADS, TRAILS, UNTESTED, GoalKind
from agents.content.plan_period import plan_end
from agents.content.plan_proposal import ACCEPTED, PROPOSED
from agents.content.schema import POST_TYPES, ContentStatus, ContentTool

# What a day with no kind is made as (``Day.post_type``'s own default).
DEFAULT_KIND = "slideshow"
_CHANNELS = frozenset(str(p) for p in Platform)
_STANDINGS = frozenset({LEADS, HOLDS, TRAILS, UNTESTED})


class PlanState(StrEnum):
    """Where a plan stands on a day (``PlanState`` in contentSchedule.js,
    whose "running" is this "current")."""

    CURRENT = "current"
    UPCOMING = "upcoming"
    ENDED = "ended"


class Standing(StrEnum):
    """Where one planned post stands. The strings cross the wire and the app
    has words for each: add one, never change one."""

    POSTED = "posted"
    # The person said yes and a scheduler holds it.
    APPROVED = "approved"
    # Written, and waiting for their yes.
    DRAFTED = "drafted"
    TO_WRITE = "to_write"
    NOT_OUT = "not_out"
    SKIPPED = "skipped"


class NotOut(StrEnum):
    """Why a post did not go out."""

    DAY_PASSED = "day_passed"
    REFUSED = "refused"


#: What is still ahead of the person, whatever its day: a draft whose day went
#: by can still go out late, as on the board.
TO_GO = frozenset({Standing.APPROVED, Standing.DRAFTED, Standing.TO_WRITE})

_BY_STATUS = {
    ContentStatus.POSTED: Standing.POSTED,
    ContentStatus.SCHEDULED: Standing.APPROVED,
    ContentStatus.DRAFT: Standing.DRAFTED,
    ContentStatus.FAILED: Standing.NOT_OUT,
    ContentStatus.DISCARDED: Standing.SKIPPED,
}


@dataclass(frozen=True)
class PlanRow:
    """One planned post, as of a day."""

    # Its place in the plan's list, which is what the plan's dates hang on: it
    # stays the row's number whatever moves around it.
    index: int
    day: dict
    # The post made for it, when the board would show one (``shown_posts``).
    post: Any
    date: date | None
    # When it went out or will, where the date came from a clock and not a slot.
    at: datetime | None
    standing: Standing
    not_out: NotOut | None
    channels: tuple[str, ...]
    kind: str


def _day_of(plan_days: Any) -> list[dict]:
    return [d if isinstance(d, dict) else {} for d in plan_days] if isinstance(plan_days, list) else []


def last_day(start: date | None, days: Any) -> date | None:
    """``planEndOf``: the last date the plan covers, one post a date."""
    return plan_end(start, len(days) if isinstance(days, list) else 0)


def plan_state(start: date | None, days: Any, today: date) -> PlanState:
    """``planState``. A plan with no dates reads as ahead, as on the board."""
    end = last_day(start, days)
    if start is None or end is None or today < start:
        return PlanState.UPCOMING
    return PlanState.ENDED if today > end else PlanState.CURRENT


def opening_plan(plans: Sequence[Any], today: date) -> Any | None:
    """The plan to open on, from ``plans`` newest first: the one covering
    today (``planCovering``), else the one that ended last, else the soonest
    ahead (one with no dates after those with), else None. Rows with
    ``start_date`` and ``days``."""
    by_state: dict[PlanState, list[Any]] = {state: [] for state in PlanState}
    for plan in plans:
        by_state[plan_state(plan.start_date, plan.days, today)].append(plan)
    if by_state[PlanState.CURRENT]:
        return by_state[PlanState.CURRENT][0]
    if by_state[PlanState.ENDED]:
        return max(by_state[PlanState.ENDED], key=lambda p: last_day(p.start_date, p.days))
    return min(by_state[PlanState.UPCOMING], key=lambda p: p.start_date or date.max, default=None)


def next_plan_start(plans: Iterable[Any], today: date) -> date:
    """``nextPlanStart``: the first day nothing is planned for, the day after
    the last plan ends, or today when no plan reaches it."""
    ends = [end for plan in plans if (end := last_day(plan.start_date, plan.days)) is not None]
    last = max(ends, default=None)
    return last + timedelta(days=1) if last is not None and last >= today else today


def plan_week(start: date | None, days: Any, today: date) -> tuple[int, int] | None:
    """Which of the plan's weeks ``today`` is in, and how many it touches.
    Weeks start on Monday (``weekStart``), so "week 2" is the group the app
    calls this week and a row of its grid. None outside the plan's dates."""
    if plan_state(start, days, today) is not PlanState.CURRENT:
        return None

    def monday(d: date) -> date:
        return d - timedelta(days=d.weekday())

    first = monday(start)
    return (monday(today) - first).days // 7 + 1, (monday(last_day(start, days)) - first).days // 7 + 1


def shown_posts(plan_id: Any, posts: Iterable[Any]) -> dict[str, Any]:
    """The posts the board joins to a plan's days: the plan's own, less the
    ones an open draft has not saved yet (``GET /content/posts``)."""
    return {str(p.id): p for p in posts if p.plan_id == plan_id and p.status != ContentStatus.PENDING}


def known_channels(listed: Any) -> tuple[str, ...]:
    """The channels of a stored list that Duct knows, each once. The app may
    type a channel's name into a request, so nothing else may look like one."""
    return tuple(dict.fromkeys(str(c) for c in listed if str(c) in _CHANNELS)) if isinstance(listed, list) else ()


def _channels(day: dict, post: Any) -> tuple[str, ...]:
    """``dayPlatforms``: the post's channels once there is one, the day's before."""
    return known_channels((post.platforms if post is not None else None) or day.get("platforms"))


def plan_rows(start: date | None, days: Any, posts: Mapping[str, Any], today: date, tz: ZoneInfo) -> list[PlanRow]:
    """``planItems``: every day with its date and where it stands, in date
    order, the plan's own order breaking ties, undated last. ``posts`` is
    ``shown_posts``; ``tz`` is the reader's, whose days these are."""
    rows = []
    for index, day in enumerate(_day_of(days)):
        post = posts.get(str(day.get("post_id") or ""))
        at = (post.posted_at or post.scheduled_at) if post is not None else None
        when = at.astimezone(tz).date() if at else start + timedelta(days=index) if start else None
        # As text: a day is a JSON object a person's client may have patched.
        status = str((post.status if post is not None else "") or day.get("status") or ContentStatus.PENDING)
        standing, why = _BY_STATUS.get(status, Standing.TO_WRITE), None
        if standing is Standing.NOT_OUT:
            why = NotOut.REFUSED
        elif standing is Standing.TO_WRITE and when is not None and when < today:
            standing, why = Standing.NOT_OUT, NotOut.DAY_PASSED
        kind = (post.post_type if post is not None else "") or day.get("post_type")
        rows.append(PlanRow(
            index=index, day=day, post=post, date=when, at=at, standing=standing, not_out=why,
            channels=_channels(day, post), kind=kind if kind in POST_TYPES else DEFAULT_KIND,
        ))
    return sorted(rows, key=lambda r: (_moment(r, tz), r.index))


def _moment(row: PlanRow, tz: ZoneInfo) -> tuple[bool, datetime]:
    """Where a row sorts: the board compares instants, and a slot is its day's
    midnight, so a slot comes before a post timed that day."""
    if row.date is None:
        return True, datetime.max
    return False, row.at.astimezone(tz).replace(tzinfo=None) if row.at else datetime(row.date.year, row.date.month, row.date.day)


def counts(rows: Iterable[PlanRow]) -> dict[str, int]:
    """How a plan is going. ``total`` leaves out what the person skipped, so
    the other three always add up to it."""
    by = Counter(row.standing for row in rows)
    posted, not_out, to_go = by[Standing.POSTED], by[Standing.NOT_OUT], sum(by[s] for s in TO_GO)
    return {"total": posted + not_out + to_go, "posted": posted, "not_out": not_out, "to_go": to_go, "skipped": by[Standing.SKIPPED]}


def channel_counts(rows: Iterable[PlanRow]) -> list[tuple[str, dict[str, int]]]:
    """``counts`` per channel, most posts first (``planChannels``). A post on
    two channels counts for both, so these can add up to more than the plan."""
    on: dict[str, list[PlanRow]] = {}
    for row in rows:
        for channel in row.channels:
            on.setdefault(channel, []).append(row)
    counted = [(channel, counts(mine)) for channel, mine in on.items()]
    return sorted(counted, key=lambda c: -c[1]["total"])


# -- what the plan bets on -----------------------------------------------------------


_DATA_NAME = re.compile(r"\b[a-z]+(?:_[a-z0-9]+)+\b")


def plain_words(text: Any) -> str:
    """``plainWords``: the agent's sentence with a data name it copied
    (``question_open_loop``) made readable."""
    return _DATA_NAME.sub(lambda m: m.group().replace("_", " "), text) if isinstance(text, str) else ""


def display_name(name: Any) -> str:
    """``planDisplayName``: a plan's name without the dates it often carries
    in brackets at its end, since the app says them itself."""
    text = name.strip() if isinstance(name, str) else ""
    # By hand, not a pattern: the name is a model's, and the app's own regex
    # backtracks over a long run of spaces.
    if text.endswith(")") and (at := text.rfind("(")) > 0:
        inside = text[at + 1: -1]
        if ")" not in inside and any(c.isdigit() for c in inside):
            return text[:at].strip() or text
    return text


def goal_of(strategy: Mapping[str, Any]) -> str:
    """``planGoal``: the number the plan is judged on, as a code, or ""."""
    mix = strategy.get("mix")
    goal = mix.get("goal") if isinstance(mix, dict) else None
    return goal if goal in {str(g) for g in GoalKind} else ""


def channel_bets(strategy: Mapping[str, Any], days: Any) -> list[dict[str, Any]]:
    """``channelRows``: per channel, how many of the plan's days are on it, of
    which kinds, what it leans on, what it tries, how the channel stands
    against the others, and how many more or fewer posts than last time.

    ``leans_on`` and ``tries`` are kinds the plan makes on that channel. Each
    carries the agent's sentence as its ``reason`` only on the busiest channel
    betting on that kind: the strategy holds one sentence for the whole plan,
    and printing it on every channel would claim it of each."""
    on: dict[str, list[dict]] = {}
    made_for: Counter[str] = Counter()
    for day in _day_of(days):
        channels = _channels(day, None)
        if channels:
            made_for[channels[0]] += 1
        for channel in channels:
            on.setdefault(channel, []).append(day)
    mix = strategy.get("mix")
    listed = mix.get("channels") if isinstance(mix, dict) else None
    facts = {str(f["channel"]): f for f in listed or [] if isinstance(f, dict) and f.get("channel")} if isinstance(listed, list) else {}
    order = {channel: at for at, channel in enumerate(facts)}
    ranked = sorted(on.items(), key=lambda c: (-len(c[1]), order.get(c[0], len(order))))
    exploit, explore = str(strategy.get("exploit") or ""), str(strategy.get("explore") or "")
    evidence = {("leans_on", exploit): strategy.get("exploit_evidence"), ("tries", explore): strategy.get("explore_evidence")}

    def bet(side: str, kind: str) -> dict[str, str]:
        return {"kind": kind, "reason": plain_words(evidence.pop((side, kind), ""))}

    bets = []
    for at, (channel, mine) in enumerate(ranked):
        kinds = Counter(k for d in mine if (k := d.get("post_type")) in POST_TYPES)
        fact = facts.get(channel)
        if fact is not None:
            leans, tried = str(fact.get("scaling") or ""), fact.get("testing")
        else:
            # A plan from before the mix was kept: the agent's one bet, on the
            # busiest channel, which is the one its prompt named.
            leans, tried = (exploit, [explore]) if not facts and at == 0 else ("", [])
        last = fact.get("last_days") if fact is not None else None
        standing = str(fact.get("standing")) if fact is not None else None
        bets.append({
            "channel": channel,
            "posts": len(mine),
            "kinds": [{"kind": kind, "posts": n} for kind, n in kinds.most_common()],
            "leans_on": bet("leans_on", leans) if leans in kinds else None,
            "tries": [bet("tries", k) for k in dict.fromkeys(str(t) for t in tried or []) if k in kinds and k != leans],
            "standing": standing if standing in _STANDINGS else None,
            "change": made_for[channel] - last if isinstance(last, int) else None,
        })
    return bets


# -- when a day last changed -----------------------------------------------------------


def _result_of(data: Mapping[str, Any]) -> dict:
    """A tool's envelope off its transcript row: stored as the JSON text the
    model was shown, or as an object."""
    result = data.get("result")
    if isinstance(result, str):
        try:
            result = json.loads(result)
        except ValueError:
            return {}
    return result if isinstance(result, dict) else {}


def changed_days(plan_id: str, events: Iterable[tuple[str, Mapping[str, Any], datetime]]) -> dict[str, datetime]:
    """``{"2027-01-12": when}``: the days of a plan a revision the person
    accepted changed, and when they accepted the last one.

    A plan keeps no history of itself, so this is read off the chats that
    changed it: ``revise_plan_days`` answers with the dates it proposes to
    change, and Accept leaves a ``plan_decision`` naming the plan. ``events``
    are ``(conversation, data, created_at)`` of those rows, oldest first
    within a conversation. A whole plan written over another clears what came
    before it: which of its days differ is not on record, so none is claimed.
    """
    waiting: dict[str, set[str]] = {}
    # A whole-plan proposal is open in this chat.
    rewritten: set[str] = set()
    accepted: list[tuple[datetime, bool, set[str]]] = []
    for conversation, data, at in events:
        if "decision" in data:
            dates = waiting.pop(conversation, set())
            whole = conversation in rewritten
            rewritten.discard(conversation)
            if data.get("decision") == ACCEPTED and data.get("plan_id") == plan_id:
                accepted.append((at, whole, dates))
            continue
        result = _result_of(data)
        if data.get("is_error") or result.get("status") != PROPOSED:
            continue
        if data.get("name") == ContentTool.SUBMIT_PLAN:
            waiting.pop(conversation, None)
            rewritten.add(conversation)
        elif isinstance(result.get("changed"), list):
            waiting.setdefault(conversation, set()).update(d for d in result["changed"] if isinstance(d, str))
    changed: dict[str, datetime] = {}
    for at, whole, dates in sorted(accepted, key=lambda a: a[0]):
        if whole:
            changed.clear()
        else:
            changed.update(dict.fromkeys(dates, at))
    return changed


__all__ = [
    "DEFAULT_KIND", "TO_GO", "NotOut", "PlanRow", "PlanState", "Standing", "changed_days", "channel_bets",
    "channel_counts", "counts", "display_name", "goal_of", "known_channels", "last_day", "next_plan_start", "opening_plan",
    "plain_words", "plan_rows", "plan_state", "plan_week", "shown_posts",
]
