"""``post_ideas``: what is worth posting today, answered once a day (#910).

The Daily brief is an app whose source never changes; each day's ideas are
what this tool answers, never a new version of the app. One call does, in
order, only as much as the day needs:

1. **A day already answered is read back.** The answer is kept in the app's
   store under the day (``store.ideas_*``), for every member of the project,
   so opening the app again costs no read and no model call.
2. **The week is read** by the same reader a plan from shipped work uses
   (``agents/content/work.read_work``): GitHub, Duct's own record, the blog
   feed and milestones, the last ``WINDOW_DAYS`` days. Linear and Notion are
   left out on purpose: they are one member's own connections, and the
   answer is kept for the whole project.
3. **Code decides whether the week is worth a call** (``FeedDigest
   .worth_a_plan``, the gate a plan uses). A project with nothing to read
   answers ``empty``, a week with nothing new answers ``quiet``, and neither
   reaches a model or is kept: the next open works it out again.
4. **One structured call** on the Light tier (``Job.IDEAS``), on the calling
   member's own key, billed to them (``recorded``), held to the digest in code
   (``agents/content/post_ideas.py``). Only an answer with ideas is kept.
   When the model finds nothing worth a post, what it was shown is kept
   instead (``store.ideas_pass``): the next open that day answers ``quiet``
   from code unless something new has been read, so nobody pays twice to hear
   the same "nothing today".

Refs an idea of the last ``IDEAS_KEPT_DAYS`` days stood on are passed to the
reader as already told, so yesterday's story is not offered again today.

What is recorded, for #910's question of whether a brief leads to a draft:
every answer is a product event (``app_ideas_shown``, with its status and
whether it was read back), and a day's ideas being written is one
``activity_logs`` row (``app.ideas_written``), written once the ideas are
kept. A model call on a member's key is something Duct did to their project,
and the activity feed is where that is said.

Refusals are codes the app shows a line for: ``no_key`` (the member has no AI
key), ``rate_limited``, ``timeout`` and ``failed`` (the model did not answer).
The limits are in ``tools.py``'s table.

The database connection is given back before the first read and taken again
only to keep the answer (``tools._release``): everything the work needs is
read off the rows first, into ``_Ask``.
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Mapping
from dataclasses import dataclass, field
from datetime import date, timedelta
from typing import Any
from uuid import UUID

from sqlalchemy.exc import IntegrityError

from agents.content.feed import FeedDigest, FeedOptions, FeedSource
from agents.content.post_ideas import connected, pick_ideas, source_lines
from agents.content.work import read_work
from agents.core.codex import is_plan_credential
from agents.core.context import audience_line, business_context_from_project, format_business_context
from agents.engines import JobRun, ProviderKeyRequired, resolve_job_run
from agents.models import Provider
from agents.thinking import ThinkingLevel
from agents.tiers import Job
from service.app_host.store import IDEAS_KEPT_DAYS, store_for
from service.activity import log_activity
from service.analytics import capture_event
from service.app_host.tools import (
    ACTION_IDEAS_WRITTEN, APP_AGENT_TYPE, APP_SOURCE, EVENT_IDEAS_SHOWN, AppCall, _limited, _release, app_name, ok,
    refused,
)
from service.model_settings import get_model_settings
from service.project_config import offered_content_language
from service.provider_keys import stored_keys_for
from service.ratelimit import RateLimit
from service.usage import recorded
from utils.dates import utcnow

logger = logging.getLogger(__name__)

# How the usage page names this call (AGENT_LABELS in app/src/lib/usageApi.js).
USAGE_AGENT = "post_ideas"

# What the answer's ``status`` says. The strings cross the wire and the app
# chooses its screen by them: add one, never change one.
STATUS_IDEAS = "ideas"
STATUS_QUIET = "quiet"
STATUS_EMPTY = "empty"

# How far back a brief looks, today included. A week is what "lately" means to
# someone posting a few times a week; the reader's own default is a fortnight,
# sized for a plan.
WINDOW_DAYS = 7
# How far the app's "today" may sit from the server's. The reader's local date
# is a day ahead or behind UTC for half the world; anything further is a wrong
# clock or a made-up day, and would mint a brief (and a model call) per date.
TODAY_SLACK_DAYS = 1
# How long the one model call may take. A Light model answers this in a few
# seconds; past a minute the person has left the page.
IDEAS_TIMEOUT_SECONDS = 60.0
# How hard the model thinks: the lowest rung. The job is choosing among listed
# items and wording three lines, and on the first real run (2026-12-24) a
# Light model left to its default spent about 20 seconds and most of its
# output tokens reasoning, with the person watching "Reading the week".
IDEAS_THINKING = ThinkingLevel.QUICK
# A little above 0: the ideas come from listed facts, and the line to post
# reads better with some room in the wording. Dropped for a model that takes
# none (``resolve_chat_model``).
IDEAS_TEMPERATURE = 0.3

# Two limits, per member (``tools.py``'s table). A read asks GitHub, the feed
# and GA4, and happens on every open of a day with nothing kept, so it allows
# a person coming back to the app; a model call is on their bill.
_READS = RateLimit(limit=12, window_seconds=600.0)
_CALLS = RateLimit(limit=6, window_seconds=3600.0)

# What a brief reads. Linear and Notion are a member's own (module docstring).
BRIEF_SOURCES = (FeedSource.GITHUB, FeedSource.DUCT, FeedSource.RSS, FeedSource.MILESTONES)

# The two parts of a kept day: the answer as the app got it, and the refs its
# ideas stood on, which the answer itself does not carry.
_KEPT_BRIEF = "brief"
_KEPT_REFS = "refs"


@dataclass(frozen=True)
class _Ask:
    """One member asking for one day, as plain values: nothing here touches
    the request's database session once the connection is given back."""

    project_id: UUID
    user_id: UUID
    day: date
    already: frozenset[str]
    # What a model was shown earlier today and found nothing to post in.
    passed: frozenset[str]
    business: str
    audience: str
    language: str
    provider_keys: Mapping[Any, str] = field(default_factory=dict, repr=False)


class _Refused(Exception):
    """The work stopped for a reason the app is told as a code."""

    def __init__(self, result: dict) -> None:
        super().__init__(result["structuredContent"]["code"])
        self.result = result


def brief_day(today: Any, *, server_today: date | None = None) -> date:
    """The day a brief is for: the reader's own ``today`` when it is a date
    within ``TODAY_SLACK_DAYS`` of the server's, else the server's."""
    ours = server_today or utcnow().date()
    try:
        theirs = date.fromisoformat(today) if isinstance(today, str) else None
    except ValueError:
        theirs = None
    if theirs is None or abs((theirs - ours).days) > TODAY_SLACK_DAYS:
        return ours
    return theirs


def _model_run(ask: _Ask) -> JobRun:
    """The model and key the one call runs on: the calling member's own, by
    the same resolution as every other run. ``no_key`` when there is none."""
    no_key = refused("no_key", "Today's ideas need an AI key. Add yours in Settings, Providers.")
    settings = get_model_settings(ask.user_id)
    try:
        run = resolve_job_run(
            Job.IDEAS,
            engine_override=settings.engine,
            user_keys=ask.provider_keys,
            stored_keys=stored_keys_for(ask.user_id),
            tier_map=settings.tiers,
            auto_fallback=settings.auto_fallback,
            log_prefix="post ideas",
        )
    except ProviderKeyRequired:
        raise _Refused(no_key) from None
    # An empty key is no credential, except on this instance's own Ollama,
    # which takes none and bills nobody (``resolve_provider_key``).
    if not run.api_key and run.provider is not Provider.OLLAMA:
        raise _Refused(no_key)
    return run


def _chat_model(run: JobRun) -> Any:
    """The model for ``run``. A function of its own so a test puts a fake
    model here, at the seam every one-shot call shares."""
    from agents.core.lc import resolve_chat_model

    return resolve_chat_model(run.provider, run.model, run.api_key, temperature=IDEAS_TEMPERATURE, thinking=IDEAS_THINKING)


def _settled(digest: FeedDigest, ask: _Ask) -> str | None:
    """``empty`` or ``quiet`` when code can already say so, else None.
    Nothing to read at all is ``empty``: no source connected, nothing in
    Duct's record, and no brief of the last fortnight either (a record whose
    every item was told already is quiet, not empty)."""
    if digest.worth_a_plan:
        return None
    if digest.all_items or connected(digest) or ask.already:
        return STATUS_QUIET
    return STATUS_EMPTY


def _answer(status: str, ask: _Ask, digest: FeedDigest, ideas: list[dict]) -> dict:
    """The answer in the shape the app reads. A fact's ``ref`` is the
    server's, kept beside the answer and never in it, so it is taken off here."""
    return {
        "status": status,
        "day": ask.day.isoformat(),
        "window": {"from": digest.window_from.isoformat(), "to": digest.window_to.isoformat()},
        "ideas": [
            {**idea, "facts": [{k: v for k, v in fact.items() if k != "ref"} for fact in idea["facts"]]}
            for idea in ideas
        ],
        "sources": source_lines(digest),
    }


async def _brief(ask: _Ask) -> tuple[dict, list[str], list[str]]:
    """The day's answer, the refs its ideas stand on, and what a model passed
    on (the week's refs, when it was asked and found nothing). Raises ``_Refused``."""
    window = (ask.day - timedelta(days=WINDOW_DAYS - 1), ask.day)
    digest = await read_work(
        ask.project_id, ask.user_id, FeedOptions(sources=list(BRIEF_SOURCES)), window,
        already=set(ask.already), today=ask.day,
    )
    if (status := _settled(digest, ask)) is not None:
        return _answer(status, ask, digest, []), [], []
    shown = sorted(digest.refs())
    if ask.passed and ask.passed.issuperset(shown):
        # A model read exactly this earlier today and passed: same answer, no call.
        return _answer(STATUS_QUIET, ask, digest, []), [], []
    run = _model_run(ask)
    if (limit := _limited(_CALLS, str(ask.user_id))) is not None:
        raise _Refused(limit)
    bill = recorded(
        user_id=ask.user_id, project_id=ask.project_id, agent_type=USAGE_AGENT,
        provider=run.provider.value, tier=run.tier, on_plan=is_plan_credential(run.provider, run.api_key),
    )
    try:
        with bill:
            ideas = await asyncio.wait_for(
                pick_ideas(
                    _chat_model(run), digest, business=ask.business, audience=ask.audience,
                    language=ask.language, today=ask.day,
                ),
                IDEAS_TIMEOUT_SECONDS,
            )
    except TimeoutError:
        raise _Refused(refused("timeout", "Today's ideas took too long. Try again in a moment.")) from None
    except Exception:  # noqa: BLE001 - a provider's failure is a code for the app, never its text
        logger.warning("post ideas: the model call failed", exc_info=True)
        raise _Refused(refused("failed", "Today's ideas could not be written. Try again in a moment.")) from None
    if not ideas:
        # The model found nothing worth a post, or nothing it said held.
        return _answer(STATUS_QUIET, ask, digest, []), [], shown
    refs = sorted({fact["ref"] for idea in ideas for fact in idea["facts"]})
    return _answer(STATUS_IDEAS, ask, digest, ideas), refs, []


def post_ideas(ctx: AppCall, arguments: dict) -> dict:
    """One ``post_ideas`` call, answered as a ``CallToolResult``."""
    day = brief_day(arguments.get("today"))
    project, project_id, user_id, app_id = ctx.project, ctx.project.id, ctx.user.id, ctx.app_id
    # The project's store, never one member's: the answer is everyone's.
    store = store_for(ctx.session, project_id, app_id)
    if (kept := store.ideas_get(day.isoformat())) is not None:
        return _shown(ctx, kept[_KEPT_BRIEF], read_back=True)
    if (limit := _limited(_READS, str(user_id))) is not None:
        return limit
    since = (day - timedelta(days=IDEAS_KEPT_DAYS)).isoformat()
    ask = _Ask(
        project_id=project_id, user_id=user_id, day=day,
        already=frozenset(ref for entry in store.ideas_since(since) for ref in entry.get(_KEPT_REFS) or []),
        passed=frozenset(store.ideas_passed(day.isoformat())),
        business=format_business_context(business_context_from_project(project), include_paid=False),
        audience=audience_line(project.audience),
        language=offered_content_language((project.content_brand or {}).get("content_language")),
        provider_keys=ctx.provider_keys,
    )
    _release(ctx)
    try:
        brief, refs, passed = asyncio.run(_brief(ask))
    except _Refused as stopped:
        return stopped.result
    store = store_for(ctx.session, project_id, app_id)
    if brief["status"] != STATUS_IDEAS:
        if passed:
            try:
                store.ideas_pass(day.isoformat(), passed)
                ctx.session.commit()
            except IntegrityError:
                # Another member's call kept it in the same moment: theirs will do.
                ctx.session.rollback()
        return _shown(ctx, brief)
    try:
        store.ideas_set(day.isoformat(), {_KEPT_BRIEF: brief, _KEPT_REFS: refs})
        ctx.session.commit()
    except IntegrityError:
        # Another member's call kept the day first: theirs is the day's answer
        # for everyone, this one included, so nobody reads two briefs.
        ctx.session.rollback()
        if (kept := store.ideas_get(day.isoformat())) is not None:
            return _shown(ctx, kept[_KEPT_BRIEF], read_back=True)
        return _shown(ctx, brief)
    count = len(brief["ideas"])
    # After the ideas are kept, never before: the call that lost the race
    # above has left by now, so each written day has exactly one row. The row
    # commits by itself and cannot undo the ideas if it fails.
    log_activity(
        ctx.session, category="project", action=ACTION_IDEAS_WRITTEN, source=APP_SOURCE,
        project_id=project_id, user_id=user_id, agent_type=APP_AGENT_TYPE,
        target_type="artifact", target_id=str(ctx.app.id),
        summary=f"“{ctx.app.title}” wrote {count} post idea{'' if count == 1 else 's'} for today",
        data={"day": day.isoformat(), "ideas": count, "app_id": str(app_id)},
    )
    return _shown(ctx, brief)


def _shown(ctx: AppCall, brief: dict, *, read_back: bool = False) -> dict:
    """Answer with ``brief``, and say so as a product event: which app, how
    the day came out, and whether it was read back or worked out now. No
    words of the brief and no project in it."""
    capture_event(EVENT_IDEAS_SHOWN, {
        "app": app_name(ctx), "status": brief["status"], "ideas": len(brief["ideas"]), "read_back": read_back,
    })
    return ok(brief)


__all__ = [
    "BRIEF_SOURCES", "IDEAS_TIMEOUT_SECONDS", "STATUS_EMPTY", "STATUS_IDEAS", "STATUS_QUIET", "USAGE_AGENT",
    "WINDOW_DAYS", "brief_day", "post_ideas",
]
