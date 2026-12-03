"""The Analytics tab's report: one agent run, stored for a day, refreshed on ask.

``GET /content/analytics/report`` answers three questions at once — which
templates exist, which of this project's sources can feed the chosen one,
and what the latest report says (with whether it is stale, or being written
right now). ``POST`` starts a run on the sources the person ticked. Nothing
regenerates on its own: a report is a model run on the person's own key, so
the day-old copy is served with ``stale: true`` and the Refresh button is
the only thing that spends again.

The run is the insights agent (``AutonomousInsightsRunner.run_report``),
unattended, writing the ``GrowthReport`` the app draws
(``agents/insights/report.py``). It stores through ``ArtifactPersister`` as
one artifact group per project and template, so a refresh is the next
version and the library keeps the history.

In process, one API worker: a live run is a task in ``_runs``; a second
request for the same project and template while it runs joins it rather
than starting another. A failure stays on the entry until the next start,
so the tab can say what went wrong after the page it happened on is gone.

Three things worth knowing before changing it:

* **The templates are data** (``agents/insights/report_templates.py``): a
  question, the sources that can answer it, and the blocks to fill, each naming
  the sources that can fill it. A block none of the chosen sources can fill is
  left out of the plan the model gets (``report_plan_block``), never left for a
  guess. A source is a connector with an insights catalog, the project's
  schedulers (one source), or an MCP preset whose read-only tools Duct trusts
  (OpenSEO, PostHog). A report run mounts the MCP tools with no pause, so
  anything that would ask first answers ``needs_approval`` instead.
* **The schedulers are a FetchData entity** (``social_post_metrics``,
  ``agents/insights/catalog/publishers.py``), read through
  ``service/publishers/metrics.collect_reported_posts``, the same fan-out the
  per-post table uses, so the agent and the table cannot disagree about a
  post's numbers. They are a vendor key on the owner, not a connector on the
  user, so ``fetchers.fetch_entity`` branches to ``fetch_publishers`` before
  resolving connector credentials, and ``setup.data_sources_block`` adds their
  line by hand.
* **A refused payload gets a repair turn, never a silent loss.** ``run_report``
  parses the closing tag against ``GrowthReport``; counts over the limits are
  clamped, anything else goes back to the model as problems, up to
  ``REPORT_REPAIR_TURNS``.
* **A template can be an artifact** (``ReportTemplate.artifact_id``; Search is
  the first, #645). The agent then returns a run of that artifact's data
  schema and the app draws the artifact's own layout
  (``agents/insights/artifact_run.py``). It is stored in the same group as the
  template's older reports, so a refresh is still the next version and every
  earlier one still opens; the row's content type and ``meta.artifact_id`` say
  which shape it is. A run that fails its schema after its one repair turn is
  not stored, so the latest report stays the last good one, with the reason on
  the run entry.
* **A report run is paid for like any other**, and recorded like one:
  ``UsagePersister`` wraps the run's ``emit``, and the tokens it spent go out
  on ``analytics_report_generated``.
"""

from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass
from datetime import timedelta
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlmodel import Session

from agents.core.errors import error_payload
from agents.core.events import AgentEvent
from agents.insights.artifact_run import run_artifact_version
from agents.insights.report import ARTIFACT_KIND, report_artifact_version
from agents.insights.report_templates import (
    DEFAULT_TEMPLATE,
    KIND_MCP,
    ReportTemplate,
    SourceState,
    choose_sources,
    source_states,
    template as template_for,
    templates_as_dicts,
)
from agents.registry import AgentType
from db.session import get_session as db_session
from models.artifact import Artifact
from models.auth import User
from models.project import Project
from service.analytics import capture_event
from service.auth import get_current_user, get_user_provider_keys
from service.membership import get_project_for_user
from utils.dates import last_n_days, now_iso, utcnow

logger = logging.getLogger(__name__)

router = APIRouter(tags=["content"], dependencies=[Depends(get_current_user)])

# A report older than this is served, flagged stale; the tab offers Refresh
# and never regenerates by itself.
REPORT_TTL = timedelta(hours=24)
# The window a report covers, ending yesterday like every insights pull.
REPORT_WINDOW_DAYS = 30
# How many stored reports to look through for the template's latest. One
# project writes a handful of templates; the JSON column is not indexed by
# template, so this is a bounded scan rather than a filter.
_RECENT_REPORTS = 60

REPORT_INVALID = "report_invalid"
NO_SOURCES = (
    "Nothing to read from yet. Connect Search Console, Google Analytics, a scheduler or an "
    "analytics MCP server, then pick the sources to include."
)


@dataclass
class _Run:
    started_at: str
    sources: list[str]
    task: asyncio.Task | None = None
    error: dict | None = None
    artifact_id: str = ""
    # Set by the task itself as it ends, success or failure. Not derived from
    # the task object: a process that loses its loop (a test client, a
    # shutdown) leaves a task "done" without having finished anything.
    finished: bool = False

    @property
    def live(self) -> bool:
        return self.task is not None and not self.finished


_runs: dict[tuple[UUID, str], _Run] = {}


class ReportRequest(BaseModel):
    project_id: UUID
    template: str = DEFAULT_TEMPLATE
    #: Source ids to include; empty means every ready source the template takes.
    sources: list[str] = Field(default_factory=list)


def _template_or_422(template_id: str) -> ReportTemplate:
    tmpl = template_for(template_id)
    if tmpl is None:
        known = ", ".join(t["id"] for t in templates_as_dicts())
        raise HTTPException(422, f"Unknown report template {template_id!r}. One of: {known}.")
    return tmpl


def _latest_report(db: Session, project_id: UUID, template_id: str) -> Artifact | None:
    rows = db.execute(
        select(Artifact)
        .where(Artifact.project_id == project_id, Artifact.kind == ARTIFACT_KIND)
        .order_by(Artifact.created_at.desc())
        .limit(_RECENT_REPORTS)
    ).scalars().all()
    return next((r for r in rows if (r.meta or {}).get("template") == template_id), None)


def _is_stale(row: Artifact) -> bool:
    return utcnow() - row.created_at > REPORT_TTL


def _report_out(row: Artifact | None) -> dict | None:
    if row is None:
        return None
    return {
        "artifact_id": str(row.id),
        "group_id": str(row.group_id),
        "version": row.version,
        "title": row.title,
        "generated_at": row.created_at.isoformat(),
        "stale": _is_stale(row),
        "stale_after": (row.created_at + REPORT_TTL).isoformat(),
        "template": (row.meta or {}).get("template", ""),
        # The artifact this report is a run of, or "" for the older shape
        # (blocks and rows together). The app draws by this, never by guessing
        # from the data.
        "artifact": (row.meta or {}).get("artifact_id", ""),
        "artifact_version": (row.meta or {}).get("artifact_version", ""),
        "content_type": row.content_type,
        "report": row.structured_json or {},
    }


def _state(db: Session, *, user_id: UUID, proj: Project, tmpl: ReportTemplate) -> dict[str, Any]:
    states = source_states(db, user_id=user_id, project=proj)
    run = _runs.get((proj.id, tmpl.id))
    return {
        "template": tmpl.as_dict(),
        "templates": templates_as_dicts(),
        "sources": [s.as_dict() for s in states if s.source.id in tmpl.sources],
        "report": _report_out(_latest_report(db, proj.id, tmpl.id)),
        "generating": bool(run and run.live),
        "started_at": run.started_at if run and run.live else None,
        "run_sources": run.sources if run else [],
        "error": None if run is None or run.live else run.error,
        "ttl_hours": int(REPORT_TTL.total_seconds() // 3600),
    }


@router.get("/content/analytics/report")
def get_analytics_report(
    project_id: UUID,
    template: str = DEFAULT_TEMPLATE,
    user: User = Depends(get_current_user),
    db: Session = Depends(db_session),
) -> dict:
    """The latest report for the template, the sources that can feed it, and
    whether a run is under way. Never starts one: that is the POST, and the
    difference is who pays for a model run and when."""
    proj = get_project_for_user(project_id, user, db)
    tmpl = _template_or_422(template)
    return _state(db, user_id=user.id, proj=proj, tmpl=tmpl)


@router.post("/content/analytics/report", status_code=202)
async def generate_analytics_report(
    body: ReportRequest,
    user: User = Depends(get_current_user),
    user_keys: dict = Depends(get_user_provider_keys),
    db: Session = Depends(db_session),
) -> dict:
    """Start writing the report on the sources chosen, or join the run that
    is already writing it. The model and key resolve here, in the request,
    so a missing provider key is the 402 the browser knows how to act on
    rather than a failure the tab learns about later."""
    from agents.insights.setup import InsightsSetupError, resolve_run

    proj = get_project_for_user(body.project_id, user, db)
    tmpl = _template_or_422(body.template)
    key = (proj.id, tmpl.id)
    existing = _runs.get(key)
    if existing is not None and existing.live:
        return _state(db, user_id=user.id, proj=proj, tmpl=tmpl)

    states = source_states(db, user_id=user.id, project=proj)
    chosen = choose_sources(tmpl, states, body.sources)
    if not chosen:
        raise HTTPException(400, NO_SOURCES)

    try:
        run = resolve_run(user_id=user.id, project_id=proj.id, user_keys=user_keys)
    except InsightsSetupError as exc:
        raise HTTPException(500, str(exc)) from exc
    if run.project_id is None:
        raise HTTPException(404, "Project not found")

    latest = _latest_report(db, proj.id, tmpl.id)
    entry = _Run(started_at=now_iso(), sources=[s.source.id for s in chosen])
    entry.task = asyncio.create_task(
        _finishing(
            entry,
            run=run,
            user_id=user.id,
            user_keys=user_keys,
            proj_id=proj.id,
            tmpl=tmpl,
            chosen=chosen,
            group_id=latest.group_id if latest is not None else None,
            start_version=latest.version if latest is not None else 0,
        )
    )
    _runs[key] = entry
    capture_event("analytics_report_requested", {
        "template": tmpl.id, "sources": entry.sources, "refresh": latest is not None,
    })
    return _state(db, user_id=user.id, proj=proj, tmpl=tmpl)


async def _finishing(entry: _Run, **kwargs: Any) -> None:
    """Run the report and mark the entry finished however it ends."""
    try:
        await _generate(entry, **kwargs)
    finally:
        entry.finished = True


async def _generate(
    entry: _Run,
    *,
    run: Any,
    user_id: UUID,
    user_keys: dict,
    proj_id: UUID,
    tmpl: ReportTemplate,
    chosen: list[SourceState],
    group_id: UUID | None,
    start_version: int,
) -> None:
    """The run itself, off the request. Everything per-project is assembled
    here and rides in the user turn, the same blocks the chat session gets."""
    from agents.core.context import business_context_from_project, format_business_context
    from agents.insights.prompts.autonomous import artifact_plan_block, report_plan_block
    from agents.insights.setup import data_sources_block, memory_blocks
    from agents.insights.v1.runner import AutonomousInsightsRunner
    from service.artifact_store import ArtifactPersister
    from service.usage import UsagePersister

    date_from, date_to = last_n_days(REPORT_WINDOW_DAYS)
    try:
        with next(db_session()) as db:
            proj = db.get(Project, proj_id)
            business = format_business_context(business_context_from_project(proj)) if proj else ""
        persister = ArtifactPersister(
            project_id=proj_id,
            user_id=user_id,
            agent_type=str(AgentType.INSIGHTS),
            kind=ARTIFACT_KIND,
            api_key=run.summary_key,
            provider=run.provider,
            model=run.model,
            group_id=group_id,
            adapt=run_artifact_version if tmpl.artifact_id else report_artifact_version,
            lent_keys=user_keys,
        )
        spent = {"input_tokens": 0, "output_tokens": 0, "calls": 0}

        async def _count(event: dict) -> None:
            # Nobody is watching this run, so nothing is streamed. What it
            # spent is added up here for the one event that reports it.
            if event.get("event") == AgentEvent.TOKEN_USAGE:
                spent["input_tokens"] += int(event.get("input_tokens") or 0)
                spent["output_tokens"] += int(event.get("output_tokens") or 0)
                spent["calls"] += 1

        usage = UsagePersister(
            user_id=user_id,
            project_id=proj_id,
            agent_type=str(AgentType.INSIGHTS),
            provider=getattr(run.provider, "value", str(run.provider)),
            tier=str(getattr(run, "tier", "") or ""),
        )
        emit = persister.wrap_emit(usage.wrap_emit(_count))
        memory = await memory_blocks(run, user_id=user_id, query=tmpl.question, emit=emit)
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
            prompt=(
                f"Write the {tmpl.label} report for {date_from} to {date_to}: {tmpl.question}"
            ),
            report_plan=(artifact_plan_block if tmpl.artifact_id else report_plan_block)(
                tmpl, chosen, date_from=date_from, date_to=date_to
            ),
            template=tmpl.id,
            artifact_id=tmpl.artifact_id,
            business_context=business,
            user_context=_user_context(user_id),
            memory=memory,
            data_sources=data_sources_block(run, user_id=user_id),
            project_id=proj_id,
            user_id=user_id,
            connected_tools=any(s.source.kind == KIND_MCP for s in chosen),
            start_version=start_version,
        )
        if result.report is None:
            entry.error = {
                "code": REPORT_INVALID,
                "retryable": True,
                "error": "The agent could not write a report the tab can draw. Try again.",
                "problems": result.problems[:6],
            }
            logger.warning("analytics report: no valid report for %s/%s — %s", proj_id, tmpl.id, result.problems[:3])
        else:
            entry.artifact_id = str(persister.last_artifact_id or "")
        capture_event("analytics_report_generated", {
            "template": tmpl.id,
            "ok": result.report is not None,
            "repaired": result.repaired,
            "blocks": len((result.report or {}).get("blocks", [])),
            "artifact": tmpl.artifact_id,
            "adjusted": len(result.adjusted),
            "provider": getattr(run.provider, "value", str(run.provider)),
            **spent,
        })
    except Exception as exc:  # noqa: BLE001 — the task's failure is the tab's error, never a crash
        logger.exception("analytics report: run failed for %s/%s", proj_id, tmpl.id)
        entry.error = error_payload(exc)


def _user_context(user_id: UUID) -> str:
    """The person's ``<user_context>`` block. Its own function so a test of
    the run can stand in for the profile read."""
    from agents.core.voice import user_context_block
    from service.profile import get_profile

    return user_context_block(get_profile(user_id))


def _reset_runs_for_tests() -> None:
    _runs.clear()


__all__ = ["REPORT_TTL", "REPORT_WINDOW_DAYS", "ReportRequest", "router"]

