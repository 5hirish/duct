"""The jobs a schedule can run (service/schedules.JobKind), as the loop calls them.

They live beside the routes because a scheduled run is a session like any
other and reuses the routes' own helpers to make one: the conversation and
its recorder (``routes.agents._create_session_for``), and the model on the
owner's saved keys (``routes.content._runner_for``). A second copy of either
is the copy that eventually spends the wrong key or loses the transcript.

A scheduled run leaves a conversation behind, with its proposal held on it,
so the person reopens it later and accepts or rejects there: the same
proposal, the same buttons, nothing written until they say so.

What a scheduled run may do:

* A scheduled content run sets ``ContentSession.unattended``: no question tool,
  no approval-carded tool, and the feed turn tells the agent to pick the
  stories itself. It mounts a trusted preset's read-only MCP tools and nothing
  else. ``/content/sessions/new?conversation=<id>`` reopens its proposal with
  Accept and Reject.
* It spends its creator's saved keys, else the keys their open app lent
  (``service/lent_keys.py``); a missing key retries once before it says "Needs
  you", because a laptop's loop can wake before the app lends. A run killed
  mid-way has its conversation closed as cancelled, from the id the schedule
  noted when the run began.
* **An event cadence checks, then runs** (#563): ``on_release`` wakes hourly
  and asks a probe (``PROBES``, one GitHub request for the newest release)
  whether its event happened. A check that finds nothing writes no history row
  and spends nothing from the cap; its first check only records the tag in
  ``cursor``, so a new schedule never plans from an old release, and Run now
  sets ``forced`` to skip the check once.
* **One open proposal**: when a run proposes, the run before it, if still
  unanswered, is released with a ``superseded`` plan decision on its thread,
  and the list route's ``waiting`` says whether the newest proposal is held.
* **A report refresh only reads.** ``insights.refresh_report`` fills a report
  the agent designed (``agents/artifacts/runtime.py``) again: the same
  sections, a window as long as the last one, ending yesterday, stored as the
  report's next version. It proposes nothing and executes nothing
  (``execute=False``), so there is nothing for the person to answer, and the
  run's row opens the report, not a conversation.
"""

from __future__ import annotations

import asyncio
import logging
from uuid import uuid4

from agents.core.codex import is_plan_credential
from agents.engines import ProviderKeyRequired
from service.lent_keys import borrowed
from service.schedules import (
    ACTIVITY_CATEGORY, Claim, JobKind, JobResult, Outcome, Probe, Reason, note_conversation,
)
from utils.dates import utcnow

logger = logging.getLogger(__name__)

# The cursor of a repository with no published release yet: its first release
# is then new, where an empty cursor means "never checked" and only records.
NO_RELEASE = "-"

# A scheduled plan's chat turn has nobody to wait for: once the opening turn
# ends, the session closes.
UNATTENDED_IDLE_SECONDS = 1.0
DEFAULT_HORIZON_DAYS = 7


async def content_plan_from_work(claim: Claim) -> JobResult:
    """A plan from shipped work (#561), unattended: the read, the gate, and a
    proposal waiting on its conversation for the person to answer."""
    from agents.content.feed import FeedOptions
    from agents.content.plan_period import requested_period
    from agents.content.v1.runner import close_session
    from agents.core.events import AgentEvent
    from agents.registry import AgentType
    from routes.agents import _create_session_for
    from routes.content import _runner_for

    config = claim.config or {}
    feed = FeedOptions.model_validate(config.get("feed") or {})
    horizon = int(config.get("horizon") or DEFAULT_HORIZON_DAYS)
    session_id = f"schedule-{uuid4().hex}"
    session = _create_session_for(AgentType.TIKTOK_STUDIO, session_id, {
        "mode": "plan_month", "project_id": str(claim.project_id),
    })
    session.user_id = claim.user_id
    session.unattended = True
    events: list[dict] = []

    async def collect(body: dict) -> None:
        events.append(body)

    recorder = getattr(session, "recorder", None)
    emit = recorder.wrap_emit(collect) if recorder is not None else collect
    conversation_id = getattr(session, "conversation_id", None)
    await asyncio.to_thread(_note, claim.schedule_id, conversation_id)
    try:
        try:
            # Saved keys first; else the keys this person's open app lent.
            runner = _runner_for(session_id, borrowed(claim.user_id))
        except ProviderKeyRequired:
            return JobResult(Outcome.SKIPPED, Reason.NO_KEY, conversation_id=conversation_id, retryable=True)
        await runner.run_plan(
            session_id, claim.project_id, emit,
            period=requested_period(utcnow().date(), horizon), feed=feed,
            chat_idle_timeout=UNATTENDED_IDLE_SECONDS,
        )
    finally:
        close_session(session_id)

    cost = sum(float(e.get("cost_usd") or 0) for e in events if e.get("event") == AgentEvent.TOKEN_USAGE)
    failed = next((e for e in events if e.get("event") == AgentEvent.PIPELINE_FAILED), None)
    if failed is not None:
        return JobResult(Outcome.FAILED, str(failed.get("code") or Reason.ERROR), conversation_id=conversation_id,
                         cost_usd=cost, retryable=bool(failed.get("retryable", True)))
    if any(e.get("event") == AgentEvent.PIPELINE_FINISHED and e.get("outcome") == "nothing_new" for e in events):
        return JobResult(Outcome.NOTHING_NEW, conversation_id=conversation_id, cost_usd=cost)
    proposal = getattr(session, "proposal", None)
    if proposal is None:
        return JobResult(Outcome.NO_PROPOSAL, conversation_id=conversation_id, cost_usd=cost)
    feed_days = sum(1 for d in (proposal.days or []) if (d or {}).get("sources"))
    await asyncio.to_thread(_supersede, claim.schedule_id, conversation_id)
    return JobResult(Outcome.PROPOSED, conversation_id=conversation_id, cost_usd=cost,
                     detail={"feed_days": feed_days, "proposal_id": proposal.proposal_id})


# A refreshed report keeps the length of window the person last read, inside
# what a connector answers without paging for minutes.
MIN_WINDOW_DAYS = 1
MAX_WINDOW_DAYS = 90


async def insights_refresh_report(claim: Claim) -> JobResult:
    """A report the agent designed, filled again unattended (C, the canvas
    plan): its sections fixed, its data fetched for a fresh window, stored as
    the next version of the same report. A run that still does not fit after
    its one repair turn stores nothing, and the person keeps last week's."""
    from agents.core.context import business_context_from_project, format_business_context
    from agents.core.events import AgentEvent
    from agents.artifacts.runtime import is_app_report, is_page_report
    from agents.insights.artifact_run import parse_designed_run
    from agents.insights.prompts.autonomous import designed_plan_block
    from agents.insights.setup import InsightsSetupError, data_sources_block, memory_blocks, resolve_run
    from agents.insights.v1.runner import AutonomousInsightsRunner
    from agents.registry import AgentType
    from agents.tiers import MAX_TIER
    from routes.content_reports import _user_context
    from service.analytics import capture_event
    from service.usage import UsagePersister
    from utils.dates import last_n_days

    head = await asyncio.to_thread(_designed_head, claim.project_id, (claim.config or {}).get("report"))
    if head is None:
        return JobResult(Outcome.SKIPPED, Reason.NO_REPORT)
    keys = borrowed(claim.user_id)
    try:
        run = resolve_run(
            user_id=claim.user_id, project_id=claim.project_id, user_keys=keys,
            # Asked for on this schedule: the analysis on the vendor's top
            # model, Heavy when no key reaches one (agents/tiers.MAX_TIER).
            tier_override=MAX_TIER if (claim.config or {}).get("best_model") else "",
        )
    except (ProviderKeyRequired, InsightsSetupError):
        return JobResult(Outcome.SKIPPED, Reason.NO_KEY, retryable=True)
    if run.project_id is None:
        return JobResult(Outcome.SKIPPED, Reason.NOT_MEMBER)

    meta = head.meta or {}
    # A page report keeps its page: the refresh writes a new run to its schema.
    page = meta.get("page") if is_page_report(meta) else None
    # So does an app: the same envelope and schema, source in place of HTML.
    app = meta.get("app") if is_app_report(meta) else None
    sections, schema = meta.get("sections") or [], meta.get("schema") or {}
    previous = head.structured_json if isinstance(head.structured_json, dict) else None
    date_from, date_to = last_n_days(_window_days(meta))
    spent = {"cost": 0.0}
    stored: dict = {}

    async def collect(event: dict) -> None:
        kind = event.get("event")
        if kind == AgentEvent.TOKEN_USAGE:
            spent["cost"] += float(event.get("cost_usd") or 0)
        elif kind == AgentEvent.ARTIFACT_VERSION:
            # The runner emits only a run that already fit the sections.
            fresh = (event.get("payload") or {}).get("run")
            stored["row"] = await asyncio.to_thread(_store_refresh, claim, head.group_id, head.title, sections, fresh, page=page, schema=schema, app=app)

    usage = UsagePersister(
        user_id=claim.user_id,
        project_id=claim.project_id,
        agent_type=str(AgentType.INSIGHTS),
        provider=getattr(run.provider, "value", str(run.provider)),
        tier=str(getattr(run, "tier", "") or ""),
        on_plan=is_plan_credential(run.provider, run.api_key),
    )
    emit = usage.wrap_emit(collect)
    business = await asyncio.to_thread(_business_context, claim.project_id, business_context_from_project, format_business_context)
    memory = await memory_blocks(run, user_id=claim.user_id, query=head.title, emit=emit)
    runner = AutonomousInsightsRunner(
        api_key=run.api_key,
        provider=run.provider,
        model=run.model,
        verify_provider=run.verify_provider,
        verify_model=run.verify_model,
        verify_api_key=run.verify_api_key,
    )
    result = await runner.run_report(
        emit,
        prompt=f"Refresh the report \"{head.title}\" for {date_from} to {date_to}.",
        artifact_plan=designed_plan_block(
            title=head.title, sections=sections, schema=schema, previous=previous, date_from=date_from, date_to=date_to,
            page=page is not None or app is not None,
        ),
        artifact_id=str(meta.get("artifact_id") or ""),
        template="",
        business_context=business,
        user_context=_user_context(claim.user_id),
        memory=memory,
        data_sources=data_sources_block(run, user_id=claim.user_id),
        project_id=claim.project_id,
        user_id=claim.user_id,
        connected_tools=await asyncio.to_thread(_read_connected_tools, claim, previous),
        start_version=head.version,
        parse=lambda raw: parse_designed_run(raw, title=head.title, sections=sections, previous=previous, page=page, schema=schema, app=app),
    )
    row = stored.get("row")
    capture_event("report_refreshed", {
        "ok": row is not None,
        "repaired": result.repaired,
        "sections": len(sections),
        "kind": "app" if app is not None else "page" if page is not None else "layout",
        "adjusted": len(result.adjusted),
        "provider": getattr(run.provider, "value", str(run.provider)),
    })
    if row is None:
        logger.warning("schedules: refresh of %s did not fit — %s", head.group_id, result.problems[:3])
        return JobResult(Outcome.FAILED, Reason.REPORT_INVALID, cost_usd=spent["cost"], retryable=True)
    return JobResult(Outcome.REFRESHED, cost_usd=spent["cost"],
                     detail={"artifact_id": str(row.id), "version": row.version})


def _window_days(meta: dict) -> int:
    """The last run's window, in days, inside the bounds; a week when the
    stored dates cannot be read."""
    from datetime import date

    try:
        days = (date.fromisoformat(meta["date_to"]) - date.fromisoformat(meta["date_from"])).days + 1
    except (KeyError, TypeError, ValueError):
        return DEFAULT_HORIZON_DAYS
    return min(max(days, MIN_WINDOW_DAYS), MAX_WINDOW_DAYS)


def _designed_head(project_id, report) -> object | None:
    """The newest version of the report a refresh names, while it is still a
    designed report in this project with sections to fill or a page to redraw."""
    from agents.artifacts.runtime import RUNTIME_KIND, is_app_report, is_page_report
    from db.session import get_session as db_session
    from service.artifact_store import resolve_reference

    with next(db_session()) as db:
        head = resolve_reference(db, project_id, str(report or ""))
        if head is None or head.kind != RUNTIME_KIND or not ((head.meta or {}).get("sections") or is_page_report(head.meta) or is_app_report(head.meta)):
            return None
        db.expunge(head)
        return head


def _business_context(project_id, read, render) -> str:
    from db.session import get_session as db_session
    from models.project import Project

    with next(db_session()) as db:
        proj = db.get(Project, project_id)
        return render(read(proj)) if proj else ""


def _read_connected_tools(claim: Claim, previous: dict | None) -> bool:
    """Mount the person's trusted MCP presets only when the last run read one
    of them: an unattended run spends nobody's vendor credits by default."""
    from agents.insights.report_templates import KIND_MCP, source_states
    from db.session import get_session as db_session
    from models.project import Project

    read = {str(s.get("id")) for s in (previous or {}).get("sources") or [] if isinstance(s, dict)}
    if not read:
        return False
    with next(db_session()) as db:
        proj = db.get(Project, claim.project_id)
        if proj is None:
            return False
        states = source_states(db, user_id=claim.user_id, project=proj)
    return any(s.source.kind == KIND_MCP and s.source.id in read for s in states)


def _store_refresh(
    claim: Claim, group_id, title: str, sections: list[dict], run: dict, *, page: str | None = None, schema: dict | None = None,
    app: dict | None = None,
):
    """The refreshed run as the report's next version. Built again from the
    sections so the stored layout and schema are the ones the run fits; a
    page report or an app keeps its page or source and its schema, and only
    the run is new."""
    from agents.artifacts.runtime import build_app_report, build_page_report, build_report
    from agents.registry import AgentType
    from db.session import get_session as db_session
    from service.artifact_store import latest_of_group, store_designed_report

    if app is not None:
        built, problems = build_app_report(title, app, run, schema=schema)
    elif page is not None:
        built, problems = build_page_report(title, page, run, schema=schema)
    else:
        built, problems = build_report(title, sections, run)
    if built is None:
        raise ValueError("; ".join(problems))
    with next(db_session()) as db:
        head = latest_of_group(db, group_id)
        if (page is not None or app is not None) and head is not None and isinstance((head.meta or {}).get("manifest"), dict):
            built["manifest"] = head.meta["manifest"]
        return store_designed_report(
            db,
            project_id=claim.project_id,
            user_id=claim.user_id,
            agent_type=str(AgentType.INSIGHTS),
            title=title,
            built=built,
            head=head,
        )


async def release_landed(claim: Claim) -> Probe:
    """The on-release check (#563): one GitHub request for the newest release
    of the project's repository, compared with the tag the schedule last saw.
    The first check only records the tag, so a new schedule never plans from
    a release that shipped before it existed."""
    tag = await asyncio.to_thread(_latest_tag, claim.user_id, claim.project_id)
    if tag is None:
        return Probe(fire=False, needs_reason=Reason.NO_REPOSITORY)
    if not claim.cursor:
        return Probe(fire=False, cursor=tag)
    return Probe(fire=tag != claim.cursor and tag != NO_RELEASE, cursor=tag)


def _latest_tag(user_id, project_id) -> str | None:
    """The newest release tag, NO_RELEASE when the repository has none, or None
    when no repository is bound for this project. GitHub refusing raises, and
    the loop counts that as a quiet hour."""
    from service.github.access import bound_read_credentials
    from service.github.fetch import latest_release_tag

    creds = bound_read_credentials(user_id, project_id)
    if creds is None:
        return None
    return latest_release_tag(creds) or NO_RELEASE


def _supersede(schedule_id, conversation_id) -> None:
    """One open proposal per schedule: the run before this one, if its
    proposal is still unanswered, is released and its thread told why. Kept
    quiet on failure; a second open proposal is a nuisance, not a loss."""
    if conversation_id is None:
        return
    from sqlmodel import select

    from agents.core.persistence import append_event
    from agents.content.plan_proposal import SUPERSEDED, held_proposal, hold_proposal
    from agents.core.events import EventKind
    from db.session import get_session as db_session
    from models.activity import ActivityLog

    try:
        with next(db_session()) as db:
            rows = db.exec(
                select(ActivityLog)
                .where(ActivityLog.category == ACTIVITY_CATEGORY, ActivityLog.target_id == str(schedule_id),
                       ActivityLog.conversation_id.is_not(None))
                .order_by(ActivityLog.created_at.desc())
                .limit(20)
            ).all()
            previous = next((r for r in rows if (r.data or {}).get("outcome") == Outcome.PROPOSED
                             and r.conversation_id != conversation_id), None)
            if previous is None:
                return
            held = held_proposal(db, previous.conversation_id)
            if held is None:
                return
            hold_proposal(db, previous.conversation_id, None)
            append_event(db, previous.conversation_id, EventKind.PLAN_DECISION, {
                "decision": SUPERSEDED,
                "proposal_id": held.proposal_id,
                "plan_id": None,
                "name": held.name,
                "superseded_by": str(conversation_id),
            })
    except Exception:  # noqa: BLE001
        logger.warning("schedules: could not supersede the last proposal of %s", schedule_id, exc_info=True)


def _note(schedule_id, conversation_id) -> None:
    if conversation_id is None:
        return
    from db.session import get_session as db_session

    with next(db_session()) as db:
        note_conversation(db, schedule_id, conversation_id)


JOBS = {
    JobKind.CONTENT_PLAN_FROM_WORK: content_plan_from_work,
    JobKind.INSIGHTS_REFRESH_REPORT: insights_refresh_report,
}

# Each job's event check, for a schedule on an event cadence (on_release).
PROBES = {
    JobKind.CONTENT_PLAN_FROM_WORK: release_landed,
}
