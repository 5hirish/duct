"""Unified agent session API.

All agent types share the same session lifecycle:

  POST   /api/agents/{type}/sessions            → create session + start pipeline
  GET    /api/agents/{type}/sessions/{id}/stream → SSE (full session lifetime)
  POST   /api/agents/{type}/sessions/{id}/messages → unified chat & answer endpoint
  GET    /api/agents/{type}/sessions/{id}        → session state
  DELETE /api/agents/{type}/sessions/{id}        → close session

Persisted conversations (chat history / resume):
  GET    /api/agents/{type}/conversations/{id}       → transcript for rehydration
  GET    /api/agents/{type}/conversations/{id}/state → what its thread is doing:
                                                        paused (and on what), unfinished, idle

Discovery:
  GET    /api/agents             → list all agent specs
  GET    /api/agents/{type}      → single agent spec

Adding a new agent type:
  1. Register it in agents/registry.py
  2. Implement a _start_{type}_session(session_id, body_dict, emit_fn) async function here
  3. Wire it into _dispatch_start() below
"""

from __future__ import annotations

import asyncio
import json
import logging
import time
import uuid
from collections.abc import AsyncGenerator, Iterator
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, ValidationError
from sqlmodel import Session
from starlette.status import HTTP_429_TOO_MANY_REQUESTS

from uuid import UUID

from agents.artifacts.look import LOOK_MAX_PICTURES, MAX_LOOK_BYTES
from agents.audit.events import AuditEvent
from agents.audit.schema import AuditRequest
from agents.audit.crawl import create_audit_session
from agents.audit.v1.runner import LangChainAuditRunner
from agents.core.pins import CommentPin, pin_context, stored_pin
from agents.core.session import WROTE_INSTEAD, Asked, close_session, get_session, live_session_count, stop_turn
from agents.brand.channels import lengths, primary_channel
from agents.core.persistence import (
    SEGMENT_FIELD,
    ConversationRecorder,
    archive_conversation,
    build_reprime_context,
    get_conversation,
    list_conversations,
    load_events,
    resolve_or_create_conversation,
)
from agents.content.schema import DraftPostRequest, PlanRequest
from agents.content.v1.runner import create_draft_session, create_plan_session
from agents.insights.schema import SCREEN_CANVAS, InsightsRequest, create_insights_session
from agents.insights.setup import (
    InsightsSetupError,
    data_sources_block as insights_data_sources,
    memory_blocks as insights_memory_blocks,
    resolve_run as resolve_insights_run,
)
from agents.core import device
from agents.core import session as _core_session
from agents.core.context import BusinessContext, format_business_context
from agents.core.codex import is_plan_credential, renew_subscription_credential
from agents.core.attachments import attached_files, with_totals
from agents.core.decisions import take_decisions
from agents.core.dials import arm, redial
from agents.models import Provider, run_model_fields
from agents.core.events import AgentEvent, RunStatus, StepStatus
from agents.core.errors import error_payload
from agents.core.session import CLIENT_MESSAGE_ID
from db.session import get_session as db_session
from agents.preferences import UserPreferences
from agents.registry import AgentCapability, AgentType, get_spec, list_specs
from agents.core.prompts import xml_block
from models.auth import User
from models.project import Project
from service.artifact_store import (
    FILE_ATTACHED,
    ArtifactPersister,
    artifacts_for_conversation,
    store_file,
    stored_report_versions,
)
from service.auth import get_current_user, get_current_user_optional, get_user_provider_keys
from service.crawl.fetcher import SSRFError, validate_public_url
from service.membership import accessible_projects, get_project_for_user, member_role
from service.memory import build_memory_context, seed_user_preferences
from service.memory_consolidation import LentKeys, record_remember_choice, schedule_consolidation
from agents.engines import resolve_job_run, web_search_key
from agents.tiers import Job, tier_fields
from service.model_settings import get_model_settings
from service.profile import resolve as resolve_profile
from agents.core.voice import user_context_block
from service.provider_keys import stored_keys_for
from service.ratelimit import RateLimit, client_address
from utils.dates import now_iso, utcnow

logger = logging.getLogger(__name__)

# Appended to the first audit's user prompt when onboarding drafted the project
# (``draft_project``). The system prompt holds the rule; this is the trigger.
_ONBOARDING_SOURCES_NOTE = (
    "<onboarding>\nThis is the user's first audit and the project was just drafted "
    "from the crawl. After FinalizeAuditReport, call ListDataSources; if Search Console "
    "(`gsc`) is not connected, offer it in one sentence of your closing words, tied to one "
    "finding in this report that click and impression data would confirm, and say they can "
    "answer yes. Call RequestConnection only when they do.\n</onboarding>"
)

router = APIRouter(tags=["agents"])

# Sessions older than this with no active SSE consumer are pruned.
_SESSION_TTL = 1800  # 30 minutes

# When a stream disconnects we DON'T kill the session immediately — the run keeps
# going and events buffer in its queue, giving the client this long to reconnect
# and re-attach to the SAME live session (transient network blips, tab refresh).
# The inactivity pruner (_SESSION_TTL) is the longer backstop.
_RECONNECT_GRACE = 60  # seconds

# Starting a run can crawl a site and holds the run in this process's memory,
# on a container with a gigabyte of it. Opening conversations and reloading
# stays far below these; a loop does not.
_SESSION_STARTS_PER_USER = RateLimit(limit=30, window_seconds=600.0)
# The same per address, looser for a shared office line, because a guest is a
# user anyone can mint and a per-user limit alone multiplies by the guests.
_SESSION_STARTS_PER_ADDRESS = RateLimit(limit=60, window_seconds=600.0)
# Runs one user may hold open at once. A few tabs, plus a reload's session
# still inside its reconnect grace, fit under it.
_MAX_LIVE_SESSIONS_PER_USER = 5


def _close_and_consolidate(session_id: str) -> None:
    """Close a session and fold what it established into project memory.

    The consolidation pass is where a session's durable conclusions get written
    down — the ones the agent never paused to record with RememberFact. Reading
    the conversation id *before* closing matters: close_session drops the
    session from the registry. Fire-and-forget, and a no-op without a
    conversation to read.
    """
    session = get_session(session_id)
    conversation_id = getattr(session, "conversation_id", None) if session else None
    # A session the user asked not to be remembered is not consolidated either —
    # otherwise the "don't remember this" promise would be broken at close time,
    # which is exactly when it matters.
    if session is not None and getattr(session, "memory_off", False):
        conversation_id = None
    # Before the run is cancelled: a turn still in flight is recorded as
    # cancelled, so the list says "Stopped" and the transcript ends with why.
    recorder = getattr(session, "recorder", None) if session else None
    # Not when another session holds the thread (a tab that came back): the
    # run carries on there, and a "Stopped here" row under it was false.
    if recorder is not None and session is not None and _core_session.thread_held_elsewhere(session):
        recorder = None
    if recorder is not None:
        try:
            recorder.close()
        except Exception:  # noqa: BLE001 - never let bookkeeping block a close
            logger.debug("agents: recorder close failed for %s", session_id, exc_info=True)
    lent = LentKeys(
        user_id=getattr(session, "user_id", None),
        keys=getattr(session, "lent_keys", None) or {},
    ) if session is not None else None
    close_session(session_id)
    schedule_consolidation(conversation_id, lent=lent)


def _cancel_grace(session) -> None:
    """A consumer (re)connected — cancel any pending grace-close timer."""
    grace = getattr(session, "grace_task", None)
    if grace is not None and not grace.done():
        grace.cancel()
    if session is not None:
        session.grace_task = None


def _schedule_grace_close(session_id: str) -> None:
    """A consumer disconnected — close the session only if nobody reconnects
    within _RECONNECT_GRACE. A reconnect cancels this via _cancel_grace."""
    session = get_session(session_id)
    if session is None:
        return
    _cancel_grace(session)

    async def _close_after_grace() -> None:
        await asyncio.sleep(_RECONNECT_GRACE)  # cancelled if a consumer reconnects
        # A turn still running when the grace elapses is a run the person
        # left on purpose: the page closed the stream and kept its handle, so
        # the run finishes, the recorder writes it down, and the grace starts
        # over once the turn ends. Only an explicit Stop cancels a run.
        while (s := get_session(session_id)) is not None and getattr(s, "turn_active", False):
            await asyncio.sleep(_RECONNECT_GRACE)
        s = get_session(session_id)
        if s is not None:
            s.grace_task = None  # past the wait — don't let close_session re-cancel us
            logger.info("agents: reconnect grace elapsed; closing session %s", session_id)
            _close_and_consolidate(session_id)

    session.grace_task = asyncio.create_task(_close_after_grace())


# Started from the app lifespan in server.py (FastAPI's lifespan disables
# router-level on_event hooks, so all startup tasks are launched centrally).
def _stale_session_ids(now: float) -> list[str]:
    """Sessions idle past _SESSION_TTL. One shared registry across all agent
    types (agents/core/session.py). Idle means no consumer activity AND no
    turn in flight: a run whose tab left keeps nothing refreshed, and pruning
    it would be the cancel that only an explicit Stop may do."""
    return [
        sid for sid, session in list(_core_session._sessions.items())
        if now - session.last_activity > _SESSION_TTL and not getattr(session, "turn_active", False)
    ]


async def _prune_stale_sessions() -> None:
    while True:
        await asyncio.sleep(300)
        # Prune on INACTIVITY (last_activity), not total age: a session with a
        # live SSE consumer keeps refreshing last_activity via the keep-alive
        # ping, so a long-but-active run (e.g. a 30-min planning conversation
        # waiting on the user) is never hard-killed mid-stream.
        stale = _stale_session_ids(time.monotonic())
        for sid in stale:
            logger.info("agents: pruning stale session %s", sid)
            _close_and_consolidate(sid)


# ---------------------------------------------------------------------------
# Shared SSE helpers
# ---------------------------------------------------------------------------

async def _emit_to_queue(queue: asyncio.Queue, body: dict[str, Any]) -> None:
    body.setdefault("ts", now_iso())
    await queue.put(body)


# How long a live stream may say nothing before a ping proves it is still there.
_PING_SECONDS = 15.0
# And the pings that follow its last event, by the seconds before each. WebKit
# (the desktop app, Safari) holds a small last piece of a response until more
# bytes arrive, so without these the end of an answer, sometimes all of it, sat
# unseen until the next ping: up to 15 s in the desktop window on 2026-12-10.
# Three, because the first can arrive with the event and be held along with it:
# with one alone, about one answer in twenty still waited the full 15 s.
_FLUSH_SECONDS = (0.1, 0.4, 1.5)


async def _sse_stream(event_queue: asyncio.Queue, *, skip_through: int = 0) -> AsyncGenerator[str, None]:
    """Read from event_queue and yield SSE frames. Runs until sentinel None received.

    ``skip_through`` drops the backlog a returning tab already has: every
    recorded event carries the segment it belongs to, the tab hydrated the
    rows those segments left, and drawing them again from the queue would
    show each finished reply twice. An event with no segment (emitted
    outside the recorder) is never skipped.
    """
    flushes: Iterator[float] = iter(())
    while True:
        try:
            payload = await asyncio.wait_for(event_queue.get(), timeout=next(flushes, _PING_SECONDS))
        except asyncio.TimeoutError:
            yield ": ping\n\n"
            continue
        flushes = iter(_FLUSH_SECONDS)
        if payload is None:  # sentinel — session closed
            break
        segment = payload.get(SEGMENT_FIELD) if skip_through else None
        if isinstance(segment, int) and segment <= skip_through:
            continue
        # default=str so payloads carrying UUIDs / datetimes / enums (content
        # events do) serialize instead of crashing the stream mid-flight.
        yield f"data: {json.dumps(payload, default=str)}\n\n"


# ---------------------------------------------------------------------------
# Discovery
# ---------------------------------------------------------------------------

@router.get("")
async def list_agents() -> list[dict]:
    """List all registered agent types."""
    return [s.model_dump() for s in list_specs()]


@router.get("/{agent_type}")
async def get_agent(agent_type: str) -> dict:
    """Get the spec for one agent type."""
    spec = get_spec(agent_type)
    if not spec:
        raise HTTPException(404, f"Unknown agent type: {agent_type!r}")
    return spec.model_dump()


# ---------------------------------------------------------------------------
# Session lifecycle
# ---------------------------------------------------------------------------

def _owned_session(session_id: str, agent_type: str, user: User | None):
    """The session, if this caller may drive it. 404 otherwise.

    A session is in-memory and not always project-scoped, so this is an
    ownership check rather than the membership check a conversation gets, and
    it reads whichever handle the creator left:

    - ``user_id`` — set by ``create_session`` from the Bearer token. Must match.
    - ``project_id`` — the legacy ``/api/content/*/stream`` entry points create
      sessions directly and never set ``user_id``, so fall back to membership.
    - neither — refused, like any other session that is not the caller's.
      The anonymous teaser audit was the one route that made such a session,
      and it is gone (#123): every route that creates one now stamps a user or
      a project. A session with no handle is one a new route forgot to stamp,
      and nobody can be shown to own it, so nobody drives it.

    Session ids are unguessable, but unguessable is not a permission: an id
    reaches a log, a shared URL, an error report. It should not also be
    the only thing standing between a stranger and someone else's live agent.
    """
    session = get_session(session_id)
    if not session:
        raise HTTPException(404, f"Session {session_id!r} not found.")
    if session.agent_type != agent_type:
        raise HTTPException(404, f"Session {session_id!r} is not a {agent_type!r} session.")

    owner_id = getattr(session, "user_id", None)
    if owner_id is not None:
        if user is None or user.id != owner_id:
            raise HTTPException(404, f"Session {session_id!r} not found.")
        return session

    project_id = getattr(session, "project_id", None)
    if project_id is None or user is None:
        raise HTTPException(404, f"Session {session_id!r} not found.")
    with next(db_session()) as db:
        if member_role(project_id, user.id, db) is None:
            raise HTTPException(404, f"Session {session_id!r} not found.")
    return session


def _require_caller(user: User | None) -> User:
    """Every agent run needs someone it can be charged to.

    Starting a session spends model tokens — a full crawl, enrichment and
    synthesis for an audit; a plan or a draft for content. The route used to
    take an optional user, so the only thing between the open internet and an
    unbounded provider bill was ``X-API-Key``, which ships in the browser
    bundle. A key everyone has is not a payer.

    There is no anonymous run. The one that existed, the marketing site's
    email-gated teaser audit on Duct's key, was retired in #123: the site's
    SEO check hands off to ``/start``, which mints a guest, and a guest is a
    user like any other here.
    """
    if user is None:
        raise HTTPException(401, "Sign in to run an agent.")
    return user


def _enforce_start_limits(request: Request, user: User) -> None:
    """The rate and concurrency limits on starting a run. Raises 429.

    Called once the caller is known and before anything is built, so a refused
    start costs a counter and nothing more.
    """
    address = client_address(request)
    live = live_session_count(user.id)
    if live >= _MAX_LIVE_SESSIONS_PER_USER:
        # Not a window, so no window's retry time: the likely cause is a closed
        # tab whose run is still inside its reconnect grace.
        raise HTTPException(
            status_code=HTTP_429_TOO_MANY_REQUESTS,
            detail=f"You have {live} agents running already. Close one, or try again in a minute.",
            headers={"Retry-After": str(_RECONNECT_GRACE + 1)},
        )
    _SESSION_STARTS_PER_ADDRESS.enforce(address, "Too many runs started from this address. Try again in a few minutes.")
    _SESSION_STARTS_PER_USER.enforce(str(user.id), "That is a lot of runs in a row. Try again in a few minutes.")


def _scope_body_to_authorized_project(agent_type: str, body: dict, user: User | None) -> None:
    """Strip project scope the caller has not proven they may use. Mutates ``body``.

    ``project_id`` arrives in the request body, and the body is not evidence.
    Every project-scoped capability an agent gets — the content MCP server's
    brand context, plans, posts, assets and PublishPost; the audit and insights
    artifact stores; project memory — is keyed off it, so an unchecked id is a
    cross-tenant read *and* write. Project ids are UUID4 and not enumerable, but
    they are not secrets either: they sit in app URLs and in the hands of every
    current and former collaborator.

    The two agents that were already careful check membership downstream
    (``_start_seo_audit`` via ``member_role``, ``_start_insights`` via
    ``resolve_insights_run``). The content agent had no such check, and neither
    did conversation resolution. Doing it here means a fourth agent inherits the
    gate instead of having to remember it.

    Unauthorized scope is handled two ways, deliberately:

    * **tiktok_studio** — 404. Project scope is mandatory there (the session is
      built from it), so there is no degraded mode to fall back to. 404 rather
      than 403 matches ``get_project_for_user``: a stranger must not learn that
      a project id is real.
    * **everything else** — drop the scope and carry on unpersisted, which is
      exactly what an audit or brief already does for a local-only project id.
      Rejecting instead would break a signed-in user whose freshly created local
      project has not finished syncing to the backend yet.

    A missing or non-UUID ``project_id`` is left alone: downstream already reads
    that as "run unscoped", and tiktok_studio still answers 422 for it.
    """
    raw = body.get("project_id")
    if raw in (None, ""):
        return
    try:
        project_id = UUID(str(raw))
    except (ValueError, AttributeError, TypeError):
        return  # local-only project ids aren't UUIDs — already treated as unscoped

    if user is not None:
        with next(db_session()) as db:
            if member_role(project_id, user.id, db) is not None:
                return

    if agent_type == AgentType.TIKTOK_STUDIO:
        raise HTTPException(404, "Project not found")

    logger.warning(
        "agents: caller %s may not use project %s — %s runs unscoped",
        user.id if user else "anonymous", project_id, agent_type,
    )
    # The conversation controls only mean anything alongside a project: the
    # resolver answers inside the project it is given, and an unscoped run has
    # none to give it — so they go with the project rather than being left to
    # name a conversation the run could not legitimately continue.
    for key in ("project_id", "conversation_id", "resume", "start_fresh",
                "artifact_type", "artifact_id"):
        body.pop(key, None)


# The create body's name for ``speech_stays_here`` (agents/core/session.py);
# ``AgentMessage`` carries the same name.
_SPEECH_STAYS_HERE_FIELD = "speech_stays_here"


def _declared_speech_stays_here(body: dict) -> bool:
    """Take the app's word on whether a recording's sound stays on its
    computer out of a create body. Mutates ``body``.

    Only a JSON ``true`` counts. Absent is an app from before the choice
    existed, or someone who transcribes online: both run as they always did.
    The caller is deciding about their own recordings on their own computer,
    so there is nothing here for the server to check.
    """
    return body.pop(_SPEECH_STAYS_HERE_FIELD, None) is True


@router.post("/{agent_type}/sessions")
async def create_session(
    agent_type: str,
    request: Request,
    user: User | None = Depends(get_current_user_optional),
    user_keys: dict = Depends(get_user_provider_keys),
) -> dict:
    """Create a session and start the agent pipeline.

    Body is agent-specific — validated against each agent's config schema.
    Returns {session_id, stream_url} immediately; pipeline runs in the background.
    Connect to stream_url to receive SSE events.
    """
    spec = get_spec(agent_type)
    if not spec:
        raise HTTPException(404, f"Unknown agent type: {agent_type!r}")
    if not spec.active:
        raise HTTPException(422, f"Agent {agent_type!r} is not yet available.")

    body = await request.json()
    # Off the body before an agent's own schema reads it: a fact about the
    # computer the app runs on, the same for every agent type.
    speech_stays_here = _declared_speech_stays_here(body)
    # Three gates, in this order. First: is there anyone to charge this run to?
    # Then: may they use the project scope they asked for? Then: are they
    # within their limits? All run before anything reads the body — the
    # session builder, the conversation resolver and every tool downstream all
    # trust it.
    user = _require_caller(user)
    _scope_body_to_authorized_project(agent_type, body, user)
    _enforce_start_limits(request, user)
    # A reopen of a thread whose session is still alive here (the tab reloaded
    # inside the grace window) attaches to it rather than starting a second
    # runner on the same thread. Only a bare reopen: a prompt is a new turn.
    if body.get("resume") and not str(body.get("prompt") or "").strip():
        held = _core_session.detached_session_for(
            body.get("conversation_id"), user_id=user.id, agent_type=agent_type, screen=str(body.get("screen") or ""),
        )
        if held is not None:
            _cancel_grace(held)
            held.speech_stays_here = speech_stays_here
            # The same thread, now open beside an app (or beside another one).
            await asyncio.to_thread(_sit_beside_app, held, body.get("app_id"))
            return {
                "session_id": held.session_id,
                "stream_url": f"/api/agents/{agent_type}/sessions/{held.session_id}/stream",
                "agent_type": agent_type,
                "conversation_id": str(held.conversation_id),
                "attached": True,
            }
    session_id = str(uuid.uuid4())
    session = _create_session_for(agent_type, session_id, body)
    # Which screen it was opened for (the canvas runs other instructions), so a
    # reopen attaches only to a session built for the same one.
    session.screen = str(body.get("screen") or "")
    # Before the start below, whose opening turn may already ask for a
    # recording's words.
    session.speech_stays_here = speech_stays_here
    # The creator. Downstream features (artifact persistence, execution
    # proposals) key off this, and so does the live-session cap.
    session.user_id = user.id
    # The caller's header keys, in memory for the session's life and never
    # stored — the runner holds them anyway. Closing the session lends them to
    # the consolidation pass, which otherwise sees only saved keys: a desktop
    # install keeps its keys in the keychain and would never be consolidated.
    session.lent_keys = dict(user_keys or {})
    # Whose bill this run's model calls land on. Set here rather than at each
    # agent's start, because this is the one function that builds a session for
    # every agent type — so a fourth agent is covered without remembering to add
    # a line, which is the only way "usage across the whole product" survives.
    _recorder = getattr(session, "recorder", None)
    if _recorder is not None:
        _recorder.set_usage_context(
            user_id=session.user_id,
            project_id=getattr(session, "artifact_project_id", None) or getattr(session, "project_id", None),
            agent_type=agent_type,
            # A header credential wins over a saved key for its provider
            # (providers.status ranks them the same way), so a plan sent here
            # is what this run's calls to that provider are served on.
            plan_providers=frozenset(
                getattr(p, "value", str(p)) for p, key in (user_keys or {}).items()
                if is_plan_credential(p, key or "")
            ),
        )

    async def emit_fn(event_body: dict[str, Any]) -> None:
        event_body["agent_type"] = agent_type
        event_body["session_id"] = session_id
        await _emit_to_queue(session.event_queue, event_body)  # type: ignore[arg-type]

    try:
        await _dispatch_start(agent_type, session_id, body, emit_fn, user_keys=user_keys)
    except BaseException:
        # A start that failed (a 402 for a missing key, a 422 for a bad body)
        # has nothing running. Left registered it would hold memory and count
        # against the caller's live-session cap until the stale pruner's TTL.
        close_session(session_id)
        raise

    stream_url = f"/api/agents/{agent_type}/sessions/{session_id}/stream"
    conversation_id = getattr(session, "conversation_id", None)
    return {
        "session_id": session_id,
        "stream_url": stream_url,
        "agent_type": agent_type,
        "conversation_id": str(conversation_id) if conversation_id else None,
    }


@router.get("/{agent_type}/sessions/{session_id}/stream")
async def stream_session(
    agent_type: str,
    session_id: str,
    after_segment: int = 0,
    user: User | None = Depends(get_current_user_optional),
) -> StreamingResponse:
    """SSE stream for an active session. Stays open for the session lifetime.

    ``after_segment`` is what a tab that hydrated the transcript first sends:
    the last segment its rows cover, so the queue's backlog starts after it.
    """
    session = _owned_session(session_id, agent_type, user)

    event_queue: asyncio.Queue = session.event_queue  # type: ignore[assignment]

    # A (re)connection arrived in time — cancel any pending grace-close so a
    # reconnect re-attaches to the SAME live run (events buffered in the queue
    # while disconnected are delivered now).
    _cancel_grace(session)

    async def stream() -> AsyncGenerator[str, None]:
        try:
            async for chunk in _sse_stream(event_queue, skip_through=max(0, int(after_segment or 0))):
                # Each frame (data or keep-alive ping) proves the consumer is
                # still attached — refresh last_activity so the pruner measures
                # idle time, not total session age.
                _core_session.touch_session(session)
                yield chunk
        except asyncio.CancelledError:
            pass
        finally:
            # Don't tear down on a transient disconnect — keep the run alive for
            # a grace window so the client can reconnect. The pipeline keeps
            # streaming into the queue; if nobody returns, _close_after_grace
            # frees everything. A terminal event (sentinel None) ends the
            # _sse_stream loop normally; schedule grace either way.
            _schedule_grace_close(session_id)

    return StreamingResponse(
        stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
            "X-Agent-Session-Id": session_id,
        },
    )


# ---------------------------------------------------------------------------
# Unified message endpoint (chat + AskUserQuestion answers)
# ---------------------------------------------------------------------------

class AgentMessage(BaseModel):
    """Unified message sent by the user into an active session."""
    type: Literal["chat", "answer", "resolve"]

    # For type="chat"
    content: str | list | None = None
    context_version_id: int | None = None   # which report version to use as context

    # For type="answer" — the reply to whatever the session is parked on.
    # One channel for every pause kind (AskUserQuestion, connection required,
    # account selection, an MCP tool waiting for approval); the event told the
    # client which card to render, and the shape of the answer follows from that:
    #   questions_required          -> {"<question>": "<answer>", ...}
    #   connection_required         -> {"connected": true} | {"skipped": true}
    #   account_selection_required  -> {"account_id": "...", "account_name": "..."}
    #   tool_approval_required      -> {"approved": true} | {"approved": false},
    #                                  plus the card's "fingerprint" when it had one
    #                                  (a publish: agents/content/publishing.publish_card)
    # Values are Any rather than str because three of those carry booleans.
    answers: dict[str, Any] | None = None
    # Which pause this answers, when the run is parked on a checkpointed
    # interrupt (the event carried it). Two tools can pause in the same turn —
    # an account for GA4 and one for GSC — and each is resumed by its own id.
    # Omitted, the only pending pause is assumed; a Future-bridged session has
    # no ids at all.
    interrupt_id: str | None = None
    # Stamped by the client on a chat message so the USER_INPUT_CONSUMED event
    # can name the row it releases. Optional: older clients send none.
    client_message_id: str | None = None
    # The brief format the composer shows at send time, so a dial change
    # mid-conversation reaches the agent at this message rather than the next
    # session. Optional: the session's own preference stands when absent.
    artifact_format: str | None = None
    # The composer's dials at send time: the message is answered on this tier
    # and at this effort, whatever the session opened with
    # (agents/core/dials.py). Absent from an older client, which keeps what the
    # session has; an unknown word is ignored, as it is at the start.
    tier: str | None = Field(default=None, max_length=32)
    thinking: str | None = Field(default=None, max_length=32)
    # Whether a recording's sound must stay on the person's computer, as their
    # app has it at send time (``speech_stays_here`` on the session): the
    # choice can change in Settings while a chat is open, and the answer to
    # this message has to keep the promise made on that screen now. Absent
    # from an older app, which keeps what the session has.
    speech_stays_here: bool | None = None
    # A comment dropped on one part of an artifact (agents/core/pins.py). On a
    # chat it addresses the comment; on type="resolve" it names the thread
    # being marked done, and nothing reaches the model.
    pin: CommentPin | None = None


def _renew_plan_credential(session: Any, user_keys: dict) -> None:
    """Hand a running session the fresh ChatGPT token this message carried.

    A plan token is good for an hour and a session is not: a question card
    answered later, or a follow-up after a break, would otherwise run on the
    token the session started with and fail as ``subscription_revoked``. Only
    the session's owner reaches here (``_owned_session``), and the swap holds
    the run to the ChatGPT account it started on.
    """
    lent = getattr(session, "lent_keys", None)
    held = (lent or {}).get(Provider.OPENAI)
    fresh = (user_keys or {}).get(Provider.OPENAI)
    if not held or not fresh or fresh == held:
        return
    if renew_subscription_credential(held, fresh):
        lent[Provider.OPENAI] = fresh


@router.post("/{agent_type}/sessions/{session_id}/messages")
async def send_message(
    agent_type: str,
    session_id: str,
    msg: AgentMessage,
    user: User | None = Depends(get_current_user_optional),
    user_keys: dict = Depends(get_user_provider_keys),
) -> dict:
    """Send a message into an active session.

    type="chat"   — follow-up question or image; queued to the agent's chat_queue.
    type="answer" — the reply to whatever the session is parked on. Two ways a
                    run parks (agents/core/session.py): a checkpointed pause is
                    resumed by queueing a ``{"resume": {id: answers}}`` the
                    runner turns into a LangGraph Command; a Future-bridged one
                    is resolved in place. The client cannot tell which.
    """
    session = _owned_session(session_id, agent_type, user)

    # A user message (chat or answer) is unambiguous activity — keep the session
    # off the stale list while a human is interacting with it.
    _core_session.touch_session(session)
    _renew_plan_credential(session, user_keys)
    # On every kind of message, an answer included: an answered card resumes a
    # turn whose next tool call may be the one that reads a recording.
    if msg.speech_stays_here is not None:
        session.speech_stays_here = msg.speech_stays_here

    recorder = getattr(session, "recorder", None)
    pending = getattr(session, "pending_pauses", None) or {}

    if msg.type == "answer":
        if msg.answers is None:
            raise HTTPException(422, "answers field required for type='answer'")
        if pending:
            interrupt_id = msg.interrupt_id or next(iter(pending))
            if interrupt_id not in pending:
                raise HTTPException(409, "That question has already been answered")
            # Popped here, not when the turn ends: a second POST for the same
            # id in the gap would otherwise queue a resume for nothing.
            pause = pending.pop(interrupt_id, None)
            # Stamped with its card, so a re-run that reaches another pause
            # first cannot take it as that one's (agents/core/session.py).
            await session.chat_queue.put({"resume": {interrupt_id: _core_session.addressed(msg.answers, pause)}})  # type: ignore[attr-defined]
            if recorder is not None:
                await recorder.record_answer(msg.answers, pause=pause)
            return {"status": "queued", "type": "answer"}
        fut = session.answer_future
        if not fut or getattr(fut, "done", lambda: True)():
            raise HTTPException(400, "No pending question for this session")
        try:
            fut.set_result(msg.answers)  # type: ignore[union-attr]
        except asyncio.InvalidStateError:
            raise HTTPException(409, "Question already answered")
        if recorder is not None:
            await recorder.record_answer(msg.answers, pause=getattr(session, "parked_on", None))
        return {"status": "ok", "type": "answer"}

    if msg.type == "resolve":
        if msg.pin is None:
            raise HTTPException(422, "pin field required for type='resolve'")
        if recorder is not None:
            await recorder.record_pin_resolved(msg.pin.thread_id)
        return {"status": "ok", "type": "resolve"}

    # type == "chat"
    if msg.content is None:
        raise HTTPException(422, "content field required for type='chat'")

    # Read before this message is recorded: "since the last thing they said".
    # Off the event loop: this runs on every message of every agent, and two
    # synchronous queries here stall every other open stream while they run.
    decisions = await take_decisions(session)

    if (looks := getattr(session, "looks", None)) is not None:
        looks.person_wrote()

    # Before the posture below, which follows from the model.
    await redial(
        session, tier=msg.tier, thinking=msg.thinking,
        keys={**(getattr(session, "lent_keys", None) or {}), **(user_keys or {})},
    )

    # Persist the raw user text (before the XML working-context wrapper) so chat
    # history rehydrates as the user actually typed it.
    if recorder is not None:
        if msg.pin is not None:
            await recorder.record_user(msg.content, pin=stored_pin(msg.pin))
        else:
            await recorder.record_user(msg.content)

    # On the canvas a file they attach is a frame on the board, as itself.
    # Stored before this returns, so the app's next list of the board has it.
    await _files_to_board(session, msg.content, getattr(user, "id", None))

    # After the user's row, so a refresh's "Recalled" chips land under the
    # message they were read for, not above it.
    memory = await _refresh_memory(
        session, getattr(user, "id", None), _message_text(msg.content),
        emit=_session_emit(session, recorder),
    )

    # What Duct counts in a file they attached, for the model and not the
    # transcript. Off the event loop: a large table is a second of work.
    content = await asyncio.to_thread(with_totals, msg.content)
    session.asked = (session.asked or Asked()).after(_message_text(msg.content), has_file=content is not msg.content)
    _count_beside_app(session)

    # Ground each follow-up in the session's current artifact so edits act on the
    # persisted state, not just the SDK process's (prunable) memory.
    content = _inject_working_context(session, content, msg.context_version_id)

    # First message after a resume: prepend the restored conversation context
    # (summary + recent turns) so the agent answers WITH history — there was no
    # greeting turn to carry it. One-time; cleared after injecting.
    if getattr(session, "needs_reprime", False):
        primer = getattr(session, "resume_primer", "") or ""
        if primer:
            content = _prepend_context(content, primer)
        session.needs_reprime = False

    # The posture is in the opening turn, not the system prompt, so a change
    # made from the composer would otherwise wait for the next session. The
    # brief format lives in the same place and gets the same treatment.
    content = _refresh_autonomy(session, content)
    content = _refresh_format(session, content, msg.artifact_format)
    content = _refresh_folders(session, content)
    content = await asyncio.to_thread(_refresh_edits, session, content)
    content = await asyncio.to_thread(_refresh_board, session, content)
    content = _refresh_app(session, content)
    if memory:
        content = _prepend_context(content, memory)
    if decisions:
        content = _prepend_context(content, decisions)
    if cut := _core_session.take_turn_cut(session):
        content = _prepend_context(content, cut)
    # Last, so the address sits right against the comment it belongs to.
    if msg.pin is not None:
        content = _prepend_context(content, pin_context(msg.pin))

    item: dict = {"role": "user", "content": content}
    if msg.client_message_id:
        item[CLIENT_MESSAGE_ID] = msg.client_message_id

    # A message while the agent is busy — mid-turn, or parked on a card — is
    # never refused. A harness that can steer takes it at its next model call
    # (after the tool result a parked thread is waiting on); the others hold it
    # for the next turn. The client marks the row "queued" until the
    # USER_INPUT_CONSUMED event clears it.
    busy = bool(pending) or getattr(session, "turn_active", False)
    steer_queue = getattr(session, "steer_queue", None)
    if busy and steer_queue is not None:
        # The message first: the skip below resumes the run, and its next
        # model call then reads the tool's "skipped" with this beside it.
        await steer_queue.put(item)
        skipped = await _pass_on_pauses(session, pending, recorder)
        return {"status": "queued", "type": "chat", "delivery": "steer", **skipped}
    # No steering: the parked turn ends on the skip, and this starts the next.
    skipped = await _pass_on_pauses(session, pending, recorder)
    await session.chat_queue.put(item)  # type: ignore[attr-defined]
    return {"status": "queued", "type": "chat", "delivery": "queue" if busy else "turn", **skipped}


async def _files_to_board(session: Any, content: Any, user_id: UUID | None) -> None:
    """Keep each file a canvas message carries as a frame of its board
    (``store_file``, kind ``file``). Only the canvas has a board, and only a
    chat with a project and a stored conversation has a place to keep one.
    Best-effort: the message is delivered whether or not a file is kept."""
    project_id = getattr(session, "artifact_project_id", None)
    conversation_id = getattr(session, "conversation_id", None)
    if not getattr(session, "reports_first", False) or project_id is None or conversation_id is None:
        return
    files = attached_files(content)
    for file in files:
        try:
            await asyncio.to_thread(
                store_file,
                project_id=project_id, user_id=user_id, conversation_id=conversation_id,
                agent_type=str(AgentType.INSIGHTS), name=file.name, content_type=file.media_type,
                data=file.data, source=FILE_ATTACHED,
            )
        except Exception:  # noqa: BLE001 — the file still reached the agent in the message
            logger.warning("agents: could not keep an attached file for the board", exc_info=True)


async def _pass_on_pauses(session: Any, pending: dict, recorder: Any) -> dict:
    """Pass on every card a session is parked on, for a person who typed
    instead of answering. ``{"skipped": [...]}`` when any was, else ``{}``.

    A message always wins, as in every chat agent people know: typing is an
    answer to whatever was asked. A card waits ten minutes or more for its
    click, and a message typed meanwhile used to wait with it: a founder's
    question sat behind an offer to connect Search Console (2026-12-10), and
    a comment on a report sat "queued" behind a question card, with no next
    step coming until someone clicked an option (2026-12-14). Each pause
    reads ``WROTE_INSTEAD`` as "not this, read their message" (an approval as
    a no), and the agent asks again only if the work cannot go on without it.
    """
    cards: list[str] = []
    passed: list[dict] = []
    for interrupt_id, pause in list(pending.items()):
        pending.pop(interrupt_id, None)
        await session.chat_queue.put({"resume": {interrupt_id: dict(WROTE_INSTEAD)}})
        cards.append(interrupt_id)
        passed.append(pause if isinstance(pause, dict) else {})
    # The in-process bridge (the audit): one card at a time, resolved in place.
    parked = getattr(session, "parked_on", None) or {}
    waiting = getattr(session, "answer_future", None)
    if parked and waiting is not None and not waiting.done():
        waiting.set_result(dict(WROTE_INSTEAD))
        cards.append(str(parked.get("interrupt_id") or parked.get("connector_id") or parked.get("event") or ""))
        passed.append(parked)
    if recorder is not None:
        for pause in passed:
            await recorder.record_answer(dict(WROTE_INSTEAD), pause=pause)
    return {"skipped": cards} if cards else {}


def _refresh_board(session: Any, content: str | list) -> str | list:
    """Tell the canvas agent what is on its board when that changed since it
    was last told (``artifact_store.board_block``): after a reopen, after a
    frame was added, revised or removed. A turn whose board is as the agent
    last read it carries nothing, so the cached thread is not re-sent."""
    if getattr(session, "screen", "") != SCREEN_CANVAS or getattr(session, "conversation_id", None) is None:
        return content
    from service.artifact_store import board_block

    try:
        with next(db_session()) as db:
            block = board_block(db, session.conversation_id)
    except Exception:  # noqa: BLE001 — a missed board is a weaker turn, never a failed one
        logger.warning("agents: board unread for session %s", getattr(session, "session_id", ""), exc_info=True)
        return content
    if not block or block == getattr(session, "board_stated", ""):
        return content
    session.board_stated = block
    return _prepend_context(content, block)


def _sit_beside_app(session: Any, app_id: Any, *, user_id: UUID | None = None, new: bool = False) -> str:
    """The chat is open beside an app on its own page (#981,
    ``service/app_chat``): remember which on the session, and answer what a new
    chat's opening turn is told about it.

    Only for the canvas agent in a project the caller was proven to belong to,
    and only for an app that project lists: anything else leaves an ordinary
    chat. ``new`` is a conversation that starts here, which is marked as this
    member's chat beside that app and reads the block in its opening turn. A
    reopened one answers "": ``_refresh_app`` says it at the first message,
    as the board is said."""
    project_id = getattr(session, "artifact_project_id", None)
    if session is None or project_id is None or not app_id or getattr(session, "screen", "") != SCREEN_CANVAS:
        return ""
    from service.app_chat import app_beside, beside_block, mark_beside

    try:
        with next(db_session()) as db:
            app = app_beside(db, project_id, _as_uuid(app_id), user_id or getattr(session, "user_id", None))
            if app is None:
                return ""
            if new and getattr(session, "conversation_id", None) is not None:
                mark_beside(db, session.conversation_id, app, user_id)
    except Exception:  # noqa: BLE001 — the person's question still runs, in an ordinary chat
        logger.warning("agents: chat not opened beside app %s", app_id, exc_info=True)
        return ""
    session.beside_app = app
    if not new:
        return ""
    session.beside_app_stated = beside_block(app)
    return session.beside_app_stated


def _count_beside_app(session: Any) -> None:
    """A message was sent in a chat that is open beside an app: count it, and
    start it from no yes. A yes to changing the app was for the message it was
    given in, never for one sent later (``AppChanges``)."""
    if (changes := getattr(session, "app_changes", None)) is not None:
        changes.clear()
    if (app := getattr(session, "beside_app", None)) is not None:
        from service.app_chat import count_message

        count_message(app)


def _refresh_app(session: Any, content: str | list) -> str | list:
    """Tell the agent which app this chat is beside when it has not heard it
    this session, or the app has a newer version since (``_sit_beside_app``)."""
    app = getattr(session, "beside_app", None)
    if app is None:
        return content
    from service.app_chat import beside_block

    block = beside_block(app)
    if block == getattr(session, "beside_app_stated", ""):
        return content
    session.beside_app_stated = block
    return _prepend_context(content, block)


def _refresh_edits(session: Any, content: str | list) -> str | list:
    """Tell the agent what the person changed in its documents, once per
    version (``artifact_store.person_edits``), in every chat that has any."""
    from service.artifact_store import person_edits, person_edits_block

    told = getattr(session, "edits_told", None) or set()
    try:
        with next(db_session()) as db:
            edits = person_edits(db, getattr(session, "conversation_id", None), told)
            block = person_edits_block(edits)
            session.edits_told = told | {row.id for row, _ in edits}
    except Exception:  # noqa: BLE001 — as a missed board
        logger.warning("agents: edits unread for session %s", getattr(session, "session_id", ""), exc_info=True)
        return content
    return _prepend_context(content, block) if block else content


def _refresh_folders(session: Any, content: str | list) -> str | list:
    """Tell the agent when this chat's attached folders changed (issue #603).

    Folders are attached from the composer while a chat is open, so the turn
    after a change carries the list; the turns after that do not repeat it.
    Names only, never a path on the person's disk.
    """
    note = device.folders_change_note(session)
    return _prepend_context(content, note) if note else content


def _save_folders(conversation_id: Any, mounts: dict) -> bool:
    """Keep a chat's folders on its conversation, so reopening it (here or in
    a browser) brings them back. Best effort: a chat whose folders could not be
    saved still works in them now, and False tells the composer to say that a
    reopened chat will not have them. A chat with no conversation (unscoped)
    has nothing to keep them on, which is not a failure."""
    if conversation_id is None:
        return True
    try:
        with next(db_session()) as db:
            conv = get_conversation(db, conversation_id)
            if conv is None:
                return False
            meta = {k: v for k, v in (conv.meta or {}).items() if k != device.META_KEY}
            if mounts:
                meta[device.META_KEY] = device.folders_to_meta(mounts)
            conv.meta = meta
            db.add(conv)
            db.commit()
        return True
    except Exception:
        logger.warning("agents: folders not saved on %s", conversation_id, exc_info=True)
        return False


class AttachedFolderIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # The id the desktop shell issued for its grant on this folder, opaque
    # here; the shell alone knows which directory it names.
    grant_id: str = Field(min_length=1, max_length=128)
    name: str = Field(default="", max_length=255)


class SessionFolders(BaseModel):
    model_config = ConfigDict(extra="forbid")

    folders: list[AttachedFolderIn] = Field(default_factory=list, max_length=device.MAX_FOLDERS)


@router.put("/{agent_type}/sessions/{session_id}/folders")
async def set_session_folders(
    agent_type: str,
    session_id: str,
    body: SessionFolders,
    user: User | None = Depends(get_current_user_optional),
) -> dict:
    """The folders on the person's computer this chat may work in.

    Replaces the list: attaching and removing are both a PUT of what the
    composer now shows. Takes effect on the agent's next file call; the agent
    is told on the next message (``_refresh_folders``).
    """
    session = _owned_session(session_id, agent_type, user)
    spec = get_spec(agent_type)
    if spec is None or AgentCapability.ATTACHED_FOLDERS not in spec.capabilities:
        # Told about folders its file tools cannot reach, an agent would try
        # them and report a missing desktop app that is not missing.
        raise HTTPException(422, f"Agent {agent_type!r} does not work in attached folders.")
    _core_session.touch_session(session)
    session.folders = device.mount_folders([f.model_dump() for f in body.folders])
    saved = _save_folders(getattr(session, "conversation_id", None), session.folders)
    return {
        "folders": [{"mount": name, "grant_id": f.grant_id, "name": f.name} for name, f in session.folders.items()],
        "saved": saved,
    }


# A device call's answer is a page of a file or a list of matches. Past this
# the shell cut it short already; a body this large is not an answer.
MAX_DEVICE_RESULT_BYTES = 1_000_000


class DeviceCallResult(BaseModel):
    """What the desktop page posts back for one ``device_call``. ``ok`` and, on
    failure, a ``code``; the rest is the operation's own fields
    (``agents/core/device.py`` holds them to shape)."""

    model_config = ConfigDict(extra="allow")

    ok: bool
    code: str | None = Field(default=None, max_length=64)


@router.post("/{agent_type}/sessions/{session_id}/device-calls/{call_id}")
async def answer_device_call(
    agent_type: str,
    session_id: str,
    call_id: str,
    request: Request,
    user: User | None = Depends(get_current_user_optional),
) -> dict:
    """Hand the desktop app's result to the tool waiting on it.

    404 for a session this caller does not own, the same as every session
    route; 409 when nothing waits on that id any more (it timed out, or it was
    answered already), so a late answer is visible rather than silently lost.
    """
    session = _owned_session(session_id, agent_type, user)
    raw = await request.body()
    if len(raw) > MAX_DEVICE_RESULT_BYTES:
        result: dict = {"ok": False, "code": device.DeviceCode.TOO_LARGE.value}
    else:
        try:
            result = DeviceCallResult.model_validate_json(raw).model_dump()
        except ValidationError as exc:
            raise HTTPException(422, "Not a device call result.") from exc
    _core_session.touch_session(session)
    if not device.resolve_device_call(session, call_id, result):
        raise HTTPException(409, "Nothing is waiting for that call.")
    return {"status": "ok"}


class LookAnswer(BaseModel):
    """A designed piece as the app drew it (app/src/lib/pieceCamera.js).
    ``Looks`` checks each picture before a model is handed it."""

    model_config = ConfigDict(extra="forbid")

    pictures: list[str] = Field(default_factory=list, max_length=LOOK_MAX_PICTURES)
    drawn: int | None = None
    whole: int | None = None
    problem: str = ""


@router.post("/{agent_type}/sessions/{session_id}/looks/{look_id}")
async def answer_look(
    agent_type: str,
    session_id: str,
    look_id: str,
    request: Request,
    user: User | None = Depends(get_current_user_optional),
) -> dict:
    """Hand the app's pictures of a piece to the agent waiting to see it
    (``agents/artifacts/look.py``). 404 and 409 as for a device call; one too
    large is answered as unseen, so the agent does not wait out the clock."""
    session = _owned_session(session_id, agent_type, user)
    raw = await request.body()
    if len(raw) > MAX_LOOK_BYTES:
        answer: dict = {}
    else:
        try:
            answer = LookAnswer.model_validate_json(raw).model_dump()
        except ValidationError as exc:
            raise HTTPException(422, "Not a picture of a piece.") from exc
    _core_session.touch_session(session)
    looks = getattr(session, "looks", None)
    if looks is None or not looks.answer(look_id, answer):
        raise HTTPException(409, "Nothing is waiting for that picture.")
    return {"status": "ok"}


def _configured_autonomy(project_id: UUID) -> str:
    """The project's stored level, normalised. Read fresh on every message —
    the composer writes it through ``PATCH /projects`` and nothing tells the
    session."""
    from models.execution import normalize_autonomy

    with next(db_session()) as db:
        row = db.get(Project, project_id)
    return normalize_autonomy(getattr(row, "autonomy_level", ""))


def _refresh_autonomy(session: Any, content: str | list) -> str | list:
    """Carry an autonomy change into the next turn.

    The level a run operates at rides in its opening user turn (see
    ``build_insights_user_prompt``), so a session picked up the project's
    posture once and never again — the composer chip wrote the project row
    and the agent it was talking to did not notice until the next session.
    Compares the project's current level, stepped down for the model the way
    the run start did, with what the session is running at; on a change it
    re-states the posture ahead of the message and records the new level.
    Any failure leaves the message untouched: a posture is context, and a
    turn must not fail for want of it.
    """
    project_id = getattr(session, "artifact_project_id", None)
    current = getattr(session, "autonomy", "")
    if project_id is None or not current:
        return content
    try:
        from agents.insights.prompts.autonomous import autonomy_posture
        from service.execution.policy import effective_autonomy

        level = effective_autonomy(
            _configured_autonomy(project_id), getattr(session, "autonomy_model", "")
        )
    except Exception:
        logger.debug("agents: autonomy refresh skipped", exc_info=True)
        return content
    if level == current:
        return content
    session.autonomy = level
    logger.info("agents: session %s autonomy %s → %s", session.session_id, current, level)
    posture = autonomy_posture(level, chat=True)
    return _prepend_context(content, xml_block("autonomy", posture)) if posture else content


def _refresh_format(session: Any, content: str | list, requested: str | None) -> str | list:
    """Carry the brief format preference into the next turn when the thread
    has not been told it.

    ``artifact_format_stated`` is what this session's thread has read; it is
    "" on a thread resumed without a prompt, whose history carries whatever
    preference it opened with, days ago. One opened under markdown told its
    owner twice that it "had to stick to plain markdown" after the default
    had moved to HTML. Restated once per change, like the posture above.
    """
    if not hasattr(session, "artifact_format_stated"):
        return content
    wanted = (requested or getattr(session, "artifact_format", "") or "").strip().lower()
    if not wanted or wanted == session.artifact_format_stated:
        return content
    from agents.insights.prompts.autonomous import deliverable_format_block

    block = deliverable_format_block(wanted, reports=getattr(session, "reports_first", False))
    if not block:
        return content
    session.artifact_format = wanted
    session.artifact_format_stated = wanted
    logger.info("agents: session %s brief format → %s", session.session_id, wanted)
    return _prepend_context(content, block)


def _message_text(content: str | list | None) -> str:
    """The words of a message, for searching memory with."""
    if isinstance(content, str):
        return content
    return " ".join(
        b.get("text", "") for b in (content or []) if isinstance(b, dict) and b.get("type") == "text"
    )


def _session_emit(session: Any, recorder: Any):
    """Emit onto a live session's stream from outside its runner, recorded like
    the runner's own events so it survives a reload."""
    queue = getattr(session, "event_queue", None)
    if queue is None:
        return None

    async def _emit(body: dict) -> None:
        await _emit_to_queue(queue, body)

    return recorder.wrap_emit(_emit) if recorder is not None else _emit


async def _refresh_memory(session: Any, user_id: UUID | None, text: str, *, emit=None) -> str:
    """Current memory for a thread that has gone stale, or "" (the usual case).

    A thread reads memory in its opening turn and may be resumed days later;
    ``service.memory.memory_refresh`` holds the rule (at most hourly, and only
    when something was written since). The session remembers when to look
    again, so every message inside that window costs nothing. The same path
    serves every agent, which is why it lives here and not in a runner.
    """
    conversation_id = getattr(session, "conversation_id", None)
    project_id = getattr(session, "artifact_project_id", None) or getattr(session, "project_id", None)
    if conversation_id is None or project_id is None or getattr(session, "memory_off", False):
        return ""
    check_at = getattr(session, "memory_check_at", None)
    if check_at is not None and utcnow() < check_at:
        return ""

    from service.memory import memory_refresh

    def _load():
        with next(db_session()) as db:
            return memory_refresh(
                db,
                conversation_id=conversation_id,
                project_id=project_id,
                user_id=user_id,
                agent_type=str(getattr(session, "agent_type", "") or ""),
                query=text,
            )

    try:
        context, session.memory_check_at = await asyncio.to_thread(_load)
    except Exception:  # noqa: BLE001 — stale memory is a weaker turn, never a failed one
        logger.warning("agents: memory refresh failed for %s", conversation_id, exc_info=True)
        return ""
    if context is None:
        return ""
    logger.info("agents: memory refreshed for conversation %s", conversation_id)
    if context.recalled and emit is not None:
        try:
            await emit({
                "event": AgentEvent.MEMORY_RECALLED,
                "memories": [{k: v for k, v in e.items() if k != "uuid"} for e in context.recalled],
            })
        except Exception:  # noqa: BLE001
            logger.debug("agents: MEMORY_RECALLED emit failed", exc_info=True)
    return (
        "Project memory has changed since this conversation last read it. "
        "This is the current version; where it disagrees with an earlier one, it wins.\n"
        f"{context.text}\n\n"
    )


def _inject_working_context(session: Any, content: str | list, version_id: int | None) -> str | list:
    """Prepend the session's current artifact as XML context for the chat agent.

    Audit/insights inject the selected (versioned) report; tiktok_studio injects
    the current plan/post straight from the DB. Grounding the model in the
    persisted artifact on every turn means a follow-up edit survives a session
    prune + reconnect (the SDK subprocess memory does not) and acts on the exact
    saved state, which tool calls (edit_slide / generate_image) may have changed.
    """
    if getattr(session, "report_versions", None):
        return _inject_report_context(session, content, version_id)
    if session.agent_type == AgentType.TIKTOK_STUDIO:
        ctx = _content_context_xml(session)
        if ctx:
            return _prepend_context(content, ctx)
    return content


def _prepend_context(content: str | list, ctx: str) -> str | list:
    """Prepend an XML context block to a chat message (str or content-block list)."""
    if isinstance(content, str):
        return ctx + content
    # List of content blocks — merge context into the text block(s), keep the rest.
    text_blocks = [b for b in content if isinstance(b, dict) and b.get("type") == "text"]
    other_blocks = [b for b in content if not (isinstance(b, dict) and b.get("type") == "text")]
    combined_text = ctx + " ".join(b.get("text", "") for b in text_blocks)
    return [{"type": "text", "text": combined_text}] + other_blocks


def _inject_report_context(session: Any, content: str | list, version_id: int | None) -> str | list:
    """Prepend the selected report version as XML context for the chat agent."""
    versions = getattr(session, "report_versions", [])
    if not versions:
        return content
    # version_id is 1-based; find by matching field, not list index
    if version_id is not None:
        v = next((x for x in versions if x.version_id == version_id), versions[-1])
    else:
        v = versions[-1]

    report = getattr(v, "report", None)
    if not report:
        return content

    ctx = (
        f"<working_report version='{v.version_id}' label='{v.label}'>\n"
        f"{report.model_dump_json(exclude={'html_report'})}\n"
        "</working_report>\n\n"
    )
    return _prepend_context(content, ctx)


def _content_context_xml(session: Any) -> str:
    """Serialize the tiktok_studio session's current persisted plan or post as an
    XML context block. Returns '' when nothing is persisted yet (the first
    message before generation completes) so we never inject an empty wrapper.

    slides_html is excluded from posts: it is large and DERIVED from `slides`
    (the source of truth), the same reason audit excludes html_report.
    """
    from db.session import get_session as db_session
    from models.content import ContentPlan, ContentPost

    mode = getattr(session, "mode", "")
    plan_id = getattr(session, "plan_id", None)
    post_id = getattr(session, "post_id", None)
    # The working artifact is derived from the conversation, which the resolver
    # keeps inside the project; this is the same check at the point of use, so
    # a row that reaches the model is never one the session's project does not
    # own, whatever path set the id.
    project_id = getattr(session, "project_id", None)
    try:
        with next(db_session()) as db:
            if mode == "plan_month" and plan_id is not None:
                plan = db.get(ContentPlan, plan_id)
                if plan is None or plan.project_id != project_id:
                    return ""
                payload = {
                    "id": str(plan.id),
                    "name": plan.name,
                    "start_date": plan.start_date,
                    "character": plan.character,
                    "days": plan.days,
                }
                return (
                    f"<working_plan id='{plan.id}'>\n"
                    f"{json.dumps(payload, default=str)}\n"
                    "</working_plan>\n\n"
                )
            if mode == "draft_post" and post_id is not None:
                post = db.get(ContentPost, post_id)
                if post is None or post.project_id != project_id:
                    return ""
                payload = post.model_dump(exclude={"slides_html"}) | {
                    "characters": lengths(primary_channel(post.platforms), post.caption, post.replies),
                }
                return (
                    f"<working_post id='{post.id}'>\n"
                    f"{json.dumps(payload, default=str)}\n"
                    "</working_post>\n\n"
                )
    except Exception:
        logger.warning("agents: content context injection failed for session %s", session.session_id, exc_info=True)
    return ""


# ---------------------------------------------------------------------------
# Session state + close
# ---------------------------------------------------------------------------

@router.get("/{agent_type}/sessions/{session_id}")
async def get_session_state(
    agent_type: str,
    session_id: str,
    user: User | None = Depends(get_current_user_optional),
) -> dict:
    """Return session metadata and available report versions."""
    session = _owned_session(session_id, agent_type, user)

    versions = [
        {
            "version_id": v.version_id,
            "label": v.label,
            "created_at": v.created_at,
        }
        for v in getattr(session, "report_versions", [])
    ]
    pending = list((getattr(session, "pending_pauses", None) or {}).values())
    parked_on = getattr(session, "parked_on", None)
    if not pending and parked_on and session.answer_future is not None:
        pending = [parked_on]
    return {
        "session_id": session_id,
        "agent_type": agent_type,
        "report_versions": versions,
        "has_pending_question": bool(pending) or session.answer_future is not None,
        # A turn in flight. A tab that left a run behind polls this to keep
        # its sidebar badge honest without reopening the stream.
        "running": bool(getattr(session, "turn_active", False)),
        # Whether that turn is the opening run or a follow-up: the client
        # waits for a different end event for each.
        "opened": bool(getattr(session, "opened", False)),
        # The pauses the run is parked on, whichever way it parked — what a
        # client that reattaches needs in order to put the card back on screen.
        "pending": pending,
    }


@router.post("/{agent_type}/sessions/{session_id}/stop")
async def stop_turn_route(
    agent_type: str,
    session_id: str,
    user: User | None = Depends(get_current_user_optional),
) -> dict:
    """End the follow-up turn in flight and keep the chat open.

    Stop used to close the whole session, and the next message then went to
    an id that no longer existed: "That turn failed" until a reload. A Stop
    that arrives after the turn ended ends nothing (``idle``); the opening run
    is not a follow-up turn, and the app still closes the session for it.
    """
    session = _owned_session(session_id, agent_type, user)
    _core_session.touch_session(session)
    return {"status": "stopped" if stop_turn(session) else "idle"}


@router.delete("/{agent_type}/sessions/{session_id}")
async def delete_session(
    agent_type: str,
    session_id: str,
    user: User | None = Depends(get_current_user_optional),
) -> dict:
    """Close a session, free its resources, and consolidate what it established.

    Idempotent and uniform, like the content route: closing an id that has
    already gone is not an error, and a session the caller does not own is
    quietly left alone rather than 404'd — a teardown call should not double as
    a way to find out whose sessions are live.
    """
    try:
        _owned_session(session_id, agent_type, user)
    except HTTPException:
        return {"status": "ok"}
    _close_and_consolidate(session_id)
    return {"status": "ok"}


# ---------------------------------------------------------------------------
# Persisted conversations (chat history / resume)
# ---------------------------------------------------------------------------

def _conversation_summary(conv) -> dict:
    return {
        "id": str(conv.id),
        "agent_type": conv.agent_type,
        "project_id": str(conv.project_id),
        "mode": conv.mode,
        "artifact_type": conv.artifact_type,
        "artifact_id": str(conv.artifact_id) if conv.artifact_id else None,
        "title": conv.title,
        "status": conv.status,
        # What the run is doing (RunStatus) and, when it stopped on a failure,
        # the same {code, retryable, error} the live client was shown.
        "run_status": conv.run_status,
        "run_error": conv.run_error,
        "pinned": conv.pinned,
        "last_seq": conv.last_seq,
        # The canvas arrangement has its own endpoint and stays out of every list.
        "meta": {k: v for k, v in (conv.meta or {}).items() if k != DESK_META_KEY},
        "created_at": conv.created_at.isoformat() if conv.created_at else None,
        "last_active_at": conv.last_active_at.isoformat() if conv.last_active_at else None,
    }


# The router is mounted behind `validate_api_key` alone, and that key ships to
# the browser as NEXT_PUBLIC_DUCT_API_KEY. It proves "this is the Duct app",
# never "this is that conversation's owner" — so it is not a boundary between
# tenants and cannot be used as one. Every conversation carries a non-null
# project_id, and project access is membership, so that is what the endpoints
# below check. This is the same gate artifacts.py applies to the documents a
# conversation produces; the transcripts had simply never been given one.


def _conversation_for_user(db: Session, user: User, agent_type: str, conversation_id: str):
    """Load a conversation the caller belongs to, or 404.

    404 rather than 403 for a non-member, matching `get_project_for_user`: a
    stranger must not be able to tell a real conversation id from a made-up
    one. A malformed id is the same answer for the same reason.
    """
    try:
        conv_uuid = UUID(conversation_id)
    except (ValueError, AttributeError, TypeError):
        raise HTTPException(404, f"Conversation {conversation_id!r} not found.") from None
    conv = get_conversation(db, conv_uuid)
    if not conv or conv.agent_type != agent_type:
        raise HTTPException(404, f"Conversation {conversation_id!r} not found.")
    get_project_for_user(conv.project_id, user, db)
    return conv


@router.get("/{agent_type}/conversations")
async def list_agent_conversations(
    agent_type: str,
    project_id: str | None = None,
    artifact_type: str | None = None,
    artifact_id: str | None = None,
    include_archived: bool = False,
    user: User = Depends(get_current_user),
) -> list[dict]:
    """List conversations for an agent — used for resume lookup and history.

    Scoped to the caller either way: a named project has to be one they belong
    to, and an unfiltered call spans their own projects instead of every
    tenant's. The unfiltered shape is what made this the widest hole of the
    four — it enumerated ids that `GET .../{id}` would then read out in full.
    """
    with next(db_session()) as db:
        if project_id:
            try:
                scope = [UUID(project_id)]
            except (ValueError, AttributeError, TypeError):
                raise HTTPException(422, f"Invalid project_id {project_id!r}.") from None
            get_project_for_user(scope[0], user, db)  # 404 when not a member
        else:
            scope = [p.id for p in accessible_projects(user, db)]
        convs = list_conversations(
            db,
            agent_type=agent_type,
            project_ids=scope,
            artifact_type=artifact_type,
            artifact_id=UUID(artifact_id) if artifact_id else None,
            include_archived=include_archived,
        )
        return [_conversation_summary(c) for c in convs]


@router.get("/{agent_type}/conversations/{conversation_id}")
async def get_agent_conversation(
    agent_type: str,
    conversation_id: str,
    user: User = Depends(get_current_user),
) -> dict:
    """Conversation + its event log (ordered by seq) for UI rehydration.

    The event log is the whole transcript — every prompt, answer and tool
    result — which makes this the most sensitive of the four.
    """
    with next(db_session()) as db:
        conv = _conversation_for_user(db, user, agent_type, conversation_id)
        events = load_events(db, conv.id)
        return {
            "conversation": _conversation_summary(conv),
            "events": [
                {"seq": e.seq, "kind": e.kind, "data": e.data,
                 "created_at": e.created_at.isoformat() if e.created_at else None}
                for e in events
            ],
        }


@router.get("/{agent_type}/conversations/{conversation_id}/state")
async def get_agent_conversation_state(
    agent_type: str,
    conversation_id: str,
    user: User = Depends(get_current_user),
) -> dict:
    """What the conversation's durable thread is doing right now.

    ``paused`` (with the pauses, so the card can be rendered before any session
    exists), ``unfinished`` (a run was cut mid-turn and will continue on
    resume), ``idle``, or ``unsupported`` for an agent whose state lives only in
    a process — the Claude Agent SDK audit runner keeps no thread to inspect.
    """
    with next(db_session()) as db:
        conv = _conversation_for_user(db, user, agent_type, conversation_id)
        conv_id = conv.id
        run = {"run_status": conv.run_status, "run_error": conv.run_error}
    # The key is never used: inspection builds the graph on a placeholder model.
    if agent_type == AgentType.INSIGHTS:
        from agents.insights.v1.runner import AutonomousInsightsRunner

        state = await AutonomousInsightsRunner(api_key="").thread_state(conv_id)
        return {**(await _with_whole_bill(state, conv_id)), **run}
    if agent_type == AgentType.TIKTOK_STUDIO:
        from agents.content.v1.runner import ContentRunner

        state = await ContentRunner(api_key="").thread_state(conv_id)
        return {**(await _with_whole_bill(state, conv_id)), **run}
    return {"status": "unsupported", "pauses": [], "todos": [], **run}


async def _with_whole_bill(state: dict, conversation_id: UUID) -> dict:
    """The thread's state with what the chat really cost. A reopened chat used
    to total the messages its thread still holds, so the figure fell on reload.
    A chat from before usage was stored has fewer rows than messages, and keeps
    the thread's count."""
    from service.usage import conversation_total

    usage = state.get("usage") or {}
    try:
        stored = await asyncio.to_thread(conversation_total, conversation_id)
    except Exception:  # noqa: BLE001 — a figure, never the reopened chat
        logger.warning("agents: could not total usage for conversation %s", conversation_id, exc_info=True)
        return state
    if stored["calls"] < int((usage.get("total") or {}).get("calls") or 0):
        return state
    return {**state, "usage": {**usage, "total": stored}}


class ConversationPatch(BaseModel):
    """What a user may change about a conversation from a list view.

    Deliberately not the transcript: events are append-only, and a title is a
    label rather than a rewrite of what happened.
    """

    pinned: bool | None = None
    title: str | None = None


@router.patch("/{agent_type}/conversations/{conversation_id}")
async def patch_agent_conversation(
    agent_type: str,
    conversation_id: str,
    body: ConversationPatch,
    user: User = Depends(get_current_user),
) -> dict:
    """Pin or rename a conversation. Pinning floats it to the top of its list
    and does nothing else — see models/artifact.py for the same flag on the
    documents a conversation produces.
    """
    with next(db_session()) as db:
        conv = _conversation_for_user(db, user, agent_type, conversation_id)
        if body.pinned is not None:
            conv.pinned = bool(body.pinned)
        if body.title is not None:
            conv.title = body.title.strip()[:200]
        db.add(conv)
        db.commit()
        db.refresh(conv)
        return _conversation_summary(conv)


# Where the frames sit on a canvas, kept on the conversation so a second
# device opens the same arrangement (#812). Positions only: the pan and zoom
# belong to the screen they were set on and stay in that browser.
DESK_META_KEY = "desk"
DESK_FAR = 1_000_000
DESK_MAX_FRAMES = 500

FrameKey = Annotated[str, StringConstraints(min_length=1, max_length=200)]


class DeskSpot(BaseModel):
    x: float = Field(ge=-DESK_FAR, le=DESK_FAR)
    y: float = Field(ge=-DESK_FAR, le=DESK_FAR)


class DeskLayout(BaseModel):
    frames: dict[FrameKey, DeskSpot] = Field(default_factory=dict, max_length=DESK_MAX_FRAMES)
    # When it was arranged (ms since the epoch), so a browser can tell whose is newer.
    at: int = Field(default=0, ge=0)


def _desk_of(conv) -> dict | None:
    raw = (conv.meta or {}).get(DESK_META_KEY)
    if not raw:
        return None
    try:
        return DeskLayout.model_validate(raw).model_dump()
    except ValidationError:
        return None


@router.get("/{agent_type}/conversations/{conversation_id}/layout")
async def get_conversation_layout(
    agent_type: str,
    conversation_id: str,
    user: User = Depends(get_current_user),
) -> dict:
    """Where this conversation's frames sit on the canvas, or null."""
    with next(db_session()) as db:
        conv = _conversation_for_user(db, user, agent_type, conversation_id)
        return {"layout": _desk_of(conv)}


@router.put("/{agent_type}/conversations/{conversation_id}/layout")
async def put_conversation_layout(
    agent_type: str,
    conversation_id: str,
    body: DeskLayout,
    user: User = Depends(get_current_user),
) -> dict:
    """Keep the canvas arrangement. The latest write wins."""
    with next(db_session()) as db:
        conv = _conversation_for_user(db, user, agent_type, conversation_id)
        desk = {
            "frames": {k: {"x": round(v.x), "y": round(v.y)} for k, v in body.frames.items()},
            "at": body.at,
        }
        # A new dict, so the JSON column sees the change.
        conv.meta = {**(conv.meta or {}), DESK_META_KEY: desk}
        db.add(conv)
        db.commit()
        return {"layout": desk}


@router.post("/{agent_type}/conversations/{conversation_id}/archive")
async def archive_agent_conversation(
    agent_type: str,
    conversation_id: str,
    user: User = Depends(get_current_user),
) -> dict:
    """Archive a conversation (start-fresh support) — frees the per-artifact
    active-conversation slot so a new one can be created."""
    with next(db_session()) as db:
        conv = _conversation_for_user(db, user, agent_type, conversation_id)
        archive_conversation(db, conv.id)
    return {"status": "ok"}


# ---------------------------------------------------------------------------
# Agent-specific pipeline dispatchers
# ---------------------------------------------------------------------------

def _as_uuid(v):
    return UUID(str(v)) if v else None


def _create_session_for(agent_type: str, session_id: str, body: dict):
    """Create + register the right session type for the agent (one shared
    registry; see agents/core/session.py).

    For tiktok_studio and audit_seo this also resolves-or-creates the persisted
    conversation (chat history / resume) and stamps it onto the session so the
    runner can re-prime from the DB and the recorder can persist each turn."""
    if agent_type == AgentType.SEO_AUDIT:
        return _create_audit_session_with_conversation(agent_type, session_id, body)
    if agent_type == AgentType.INSIGHTS:
        return _create_insights_session_with_conversation(agent_type, session_id, body)
    if agent_type == AgentType.TIKTOK_STUDIO:
        try:
            project_id = UUID(str(body["project_id"]))
        except Exception as exc:
            raise HTTPException(422, "tiktok_studio requires a valid project_id") from exc

        mode = body.get("mode", "plan_month")
        if mode not in ("plan_month", "draft_post"):
            raise HTTPException(422, f"invalid mode {mode!r}")
        try:
            dials = UserPreferences.model_validate(body.get("user_preferences") or {})
        except ValidationError as exc:
            raise HTTPException(422, f"Invalid user_preferences: {exc}") from exc

        # Resolve the conversation inside an open session and read every field we
        # need before the session closes (commit expires the ORM instance).
        # Persistence is best-effort: if the DB is unavailable the agent still
        # runs, just without chat history / resume (conv_* stay None).
        conv_id = conv_mode = conv_artifact_type = conv_artifact_id = None
        conv_meta: dict = {}
        is_resume = False
        try:
            with next(db_session()) as db:
                conv, is_resume = resolve_or_create_conversation(
                    db,
                    agent_type=agent_type,
                    project_id=project_id,
                    mode=mode,
                    artifact_type=body.get("artifact_type"),
                    artifact_id=_as_uuid(body.get("artifact_id")),
                    conversation_id=_as_uuid(body.get("conversation_id")),
                    resume=bool(body.get("resume")),
                    start_fresh=bool(body.get("start_fresh")),
                )
                conv_id = conv.id
                conv_mode = conv.mode
                conv_artifact_type = conv.artifact_type
                conv_artifact_id = conv.artifact_id
                conv_meta = dict(conv.meta or {})
        except Exception:
            logger.warning("agents: conversation persistence unavailable for %s — "
                           "running without history", session_id, exc_info=True)

        # The conversation's own mode wins on resume (the body's may be stale).
        if (conv_mode or mode) == "draft_post":
            session = create_draft_session(session_id, project_id, plan_id=_as_uuid(body.get("plan_id")))
        else:
            session = create_plan_session(session_id, project_id)
        # The composer's dials (agents/preferences.py), as insights and the
        # audit take them. On the session, because the worker that resolves
        # the model has only its id; a scheduled run never sets them and stays
        # on the provider's own default.
        session.preferences = dials

        if conv_id is not None:
            session.conversation_id = conv_id
            session.recorder = ConversationRecorder(conv_id, session_id=session_id)
            session.resume = is_resume
            # A reopened chat works in the folders it was given (#603).
            session.folders = device.folders_from_meta(conv_meta)
            # Derive the working artifact from the conversation so the runner's
            # _content_context_xml + PIPELINE_FINISHED see the right id on resume.
            if conv_artifact_type == "post" and conv_artifact_id:
                session.post_id = conv_artifact_id
            elif conv_artifact_type == "plan" and conv_artifact_id:
                session.plan_id = conv_artifact_id
        return session
    return create_audit_session(session_id, agent_type)


def _create_audit_session_with_conversation(agent_type: str, session_id: str, body: dict):
    """Audit session with persisted-conversation plumbing.

    Conversation persistence only engages for project-scoped audits; one with
    no project stays fully ephemeral. Unlike tiktok, no
    workspace artifact binding is set: an audit conversation can produce many
    artifacts, and the linkage lives on artifacts.conversation_id instead.
    Best-effort throughout: a DB failure means the audit runs without history."""
    session = create_audit_session(session_id, agent_type)
    # The report is what an audit is asked for, so a connection is offered in
    # a sentence under it and the card waits for a yes
    # (agents/core/connector_tools.py).
    session.asked = Asked(offer_in_words=True)
    try:
        project_id = _as_uuid(body.get("project_id"))
    except Exception:
        project_id = None  # local-only project ids aren't UUIDs — run unpersisted
    if project_id is None:
        return session

    try:
        with next(db_session()) as db:
            conv, is_resume = resolve_or_create_conversation(
                db,
                agent_type=agent_type,
                project_id=project_id,
                mode=str(body.get("report_mode", "freehand")),
                conversation_id=_as_uuid(body.get("conversation_id")),
                resume=bool(body.get("resume")),
                start_fresh=bool(body.get("start_fresh")),
            )
            # Title + audited URL power the "Previous audits" list and give a
            # resume enough to rebuild the session without its artifact.
            url = str(body.get("url") or "").strip()
            if url and not conv.title:
                conv.title = f"SEO audit — {url}"
                conv.meta = {**(conv.meta or {}), "url": url}
                db.add(conv)
                db.commit()
            session.conversation_id = conv.id
            session.recorder = ConversationRecorder(conv.id, session_id=session_id)
            session.resume = is_resume
    except Exception:
        logger.warning(
            "agents: conversation persistence unavailable for audit %s — "
            "running without history", session_id, exc_info=True,
        )
    return session


def _create_insights_session_with_conversation(agent_type: str, session_id: str, body: dict):
    """Insights session with persisted-conversation plumbing.

    Same contract as the audit variant: conversation persistence engages only
    for project-scoped sessions, a non-UUID (local-only) project id runs
    unpersisted, and every failure degrades to "runs without history" rather
    than failing the session. Insights conversations bind no workspace artifact
    — one conversation can produce several briefs, and the link lives on
    ``artifacts.conversation_id``.
    """
    session = create_insights_session(session_id, agent_type)
    # An opening prompt is a question like any message, so a connection card
    # waits behind its answer too (agents/core/connector_tools.py).
    if prompt := str(body.get("prompt") or "").strip():
        session.asked = Asked(words=prompt)
    try:
        project_id = _as_uuid(body.get("project_id"))
    except Exception:
        project_id = None  # local-only project ids aren't UUIDs — run unpersisted
    if project_id is None:
        return session

    try:
        with next(db_session()) as db:
            conv, is_resume = resolve_or_create_conversation(
                db,
                agent_type=agent_type,
                project_id=project_id,
                mode=str(body.get("focus") or "insights"),
                conversation_id=_as_uuid(body.get("conversation_id")),
                resume=bool(body.get("resume")),
                start_fresh=bool(body.get("start_fresh")),
            )
            prompt = str(body.get("prompt") or "").strip()
            if prompt and not conv.title:
                # First line of what was asked, so the sessions list is readable
                # without opening each one.
                conv.title = prompt[:120]
                db.add(conv)
                db.commit()
            session.conversation_id = conv.id
            session.recorder = ConversationRecorder(conv.id, session_id=session_id)
            session.resume = is_resume
            # Its last turn was cut (a Stop, a closed tab, a restart): the
            # model hears it with the next message, never from the transcript.
            session.turn_cut = is_resume and conv.run_status == str(RunStatus.CANCELLED)
            # A reopened chat works in the folders it was given (#603); the
            # agent is told in its opening turn, or at the first message. A
            # new conversation has none to give.
            session.folders = device.folders_from_meta(conv.meta)
    except Exception:
        logger.warning(
            "agents: conversation persistence unavailable for insights %s — "
            "running without history", session_id, exc_info=True,
        )
    return session


async def _dispatch_start(
    agent_type: str,
    session_id: str,
    body: dict,
    emit_fn: Any,
    user_keys: dict | None = None,
) -> None:
    """Route session creation to the correct agent pipeline.

    ``user_keys`` are the caller's bring-your-own provider keys from the
    ``X-Provider-*`` headers. They are secrets: passed down, never logged, never
    persisted. Every pipeline takes them — a pipeline that quietly skipped them
    was a pipeline running on Duct's own key.
    """
    if agent_type == AgentType.SEO_AUDIT:
        await _start_seo_audit(session_id, body, emit_fn, user_keys=user_keys)
    elif agent_type == AgentType.TIKTOK_STUDIO:
        await _start_tiktok_studio(session_id, body, emit_fn, user_keys=user_keys)
    elif agent_type == AgentType.INSIGHTS:
        await _start_insights(session_id, body, emit_fn, user_keys=user_keys)
    else:
        raise HTTPException(501, f"Agent type {agent_type!r} is not yet implemented.")


async def _start_tiktok_studio(
    session_id: str, body: dict, emit_fn: Any, *, user_keys: dict | None = None
) -> None:
    """Start the Content Studio pipeline (plan_month or draft_post) as a
    background task, streaming to the shared session.event_queue. Reuses the
    plan/draft workers so the DB logic (Day resolution, post_id linkback) stays
    in one place."""
    # Imported lazily to avoid a route-module import cycle.
    from routes.content import _requested_period, _run_draft_worker, _run_plan_worker

    mode = body.get("mode", "plan_month")
    # `mode` is a dispatch discriminator, and the conversation/resume fields and
    # the composer's dials are consumed by _create_session_for. Strip them all
    # before validating against the extra="forbid" request models, which would
    # otherwise reject the body.
    _control_fields = {
        "mode", "conversation_id", "resume", "start_fresh", "artifact_type", "artifact_id", "user_preferences",
    }
    config = {k: v for k, v in body.items() if k not in _control_fields}

    # Persist the conversation by wrapping the emit callback (the runner already
    # emits every event — see agents/core/persistence.ConversationRecorder).
    session = get_session(session_id)
    recorder = getattr(session, "recorder", None) if session else None
    if recorder is not None:
        emit_fn = recorder.wrap_emit(emit_fn)
    if mode == "draft_post":
        try:
            req = DraftPostRequest.model_validate(config)
        except Exception as exc:
            raise HTTPException(422, f"Invalid draft_post config: {exc}") from exc
        coro = _run_draft_worker(session_id, req, emit_fn, user_keys)
    elif mode == "plan_month":
        try:
            req = PlanRequest.model_validate(config)
        except Exception as exc:
            raise HTTPException(422, f"Invalid plan_month config: {exc}") from exc
        coro = _run_plan_worker(
            session_id, req.project_id, emit_fn, user_keys, period=_requested_period(req), feed=req.feed,
        )
    else:
        raise HTTPException(422, f"mode must be 'plan_month' or 'draft_post', got {mode!r}")

    task = asyncio.create_task(coro)
    session = get_session(session_id)
    if session:
        session.pipeline_task = task


async def _start_seo_audit(
    session_id: str, body: dict, emit_fn: Any, *, user_keys: dict | None = None
) -> None:
    """Validate config and start the SEO audit pipeline as a background task.

    Two shapes: a fresh audit (crawl → synthesis → chat) or a resume
    (req.resume + a persisted conversation) which rehydrates the stored report
    from the artifact store and goes straight to chat — no re-crawl."""
    try:
        req = AuditRequest.model_validate(body)
    except Exception as exc:
        raise HTTPException(422, f"Invalid seo-audit config: {exc}") from exc

    session = get_session(session_id)
    owner_id = getattr(session, "user_id", None) if session else None
    # The tier map decides the provider, over the keys this caller can spend
    # (agents/engines.resolve_job_run) — so a user holding only an OpenAI key
    # runs on OpenAI instead of being asked for the instance default's key.
    # No run here is on Duct's key: on the hosted deployment an audit fails
    # closed without a key of the caller's own.
    settings = get_model_settings(owner_id)
    run = resolve_job_run(
        Job.AUDIT,
        engine_override=req.engine or settings.engine,
        user_keys=user_keys,
        stored_keys=stored_keys_for(owner_id),
        # The request field wins where it is set, because the guest door has
        # no signed-in user to have saved anything. For
        # everyone else the saved map is the answer, and it is the same one the
        # scheduled brief reads.
        tier_map=req.tiers or settings.tiers,
        auto_fallback=settings.auto_fallback,
        log_prefix="audit",
        # The composer's lift.
        tier_override=req.user_preferences.tier,
    )
    provider, model, api_key = run.provider, run.model, run.api_key

    # The same resolution again, for a dial moved while the chat is open.
    def _audit_on(tier: str, keys: dict) -> Any:
        saved = get_model_settings(owner_id)
        return resolve_job_run(
            Job.AUDIT,
            engine_override=req.engine or saved.engine,
            user_keys=keys,
            stored_keys=stored_keys_for(owner_id),
            tier_map=req.tiers or saved.tiers,
            auto_fallback=saved.auto_fallback,
            log_prefix="audit",
            tier_override=tier,
        )

    arm(session, tier=req.user_preferences.tier, thinking=req.user_preferences.thinking, resolve_run=_audit_on)
    if run.source in ("cloud", "subscription"):
        logger.info("audit: run billed to Duct (%s/%s)", provider.value, run.source)

    runner = LangChainAuditRunner(
        api_key=api_key,
        provider=provider,
        model=model,
        # Search on the caller's own Gemini key; Duct's only when Duct is
        # already paying for this run (agents/engines.web_search_key).
        gemini_api_key=web_search_key(
            user_keys, stored_keys_for(owner_id),
            billed_to_duct=run.source in ("cloud", "subscription"),
        ),
        # The saved dial, else the form's effort; nothing when neither was set.
        thinking=req.thinking_level(),
    )
    # The artifact digest runs on the caller's own provider now, so the key no
    # longer has to be zeroed for anyone. It used to be Anthropic-only (the
    # summariser was pinned to the Agent SDK), which meant a Gemini or OpenAI
    # customer's artifacts carried no summary and the next session started
    # blind to them.
    summary_key = api_key

    conv_id = getattr(session, "conversation_id", None) if session else None
    recorder = getattr(session, "recorder", None) if session else None

    def _attach_persister(emit, *, group_id=None):
        """Membership-checked, best-effort artifact persistence wrapper."""
        if not (req.project_id and owner_id):
            return emit
        try:
            project_uuid = UUID(str(req.project_id))
            with next(db_session()) as db:
                role = member_role(project_uuid, owner_id, db)
            if role is None:
                logger.warning(
                    "agents: user %s is not a member of project %s — audit runs unpersisted",
                    owner_id, req.project_id,
                )
                return emit
            persister = ArtifactPersister(
                project_id=project_uuid,
                user_id=owner_id,
                agent_type=str(AgentType.SEO_AUDIT),
                kind="report",
                conversation_id=conv_id,
                api_key=summary_key,
                provider=provider,
                model=model,
                group_id=group_id,
                lent_keys=user_keys,
            )
            session.artifact_persister = persister
            # Membership just verified — this also unlocks the project-scoped
            # prior-artifact tools and memory blocks below.
            session.artifact_project_id = project_uuid
            # "Don't remember this session": the report still persists, but the
            # runners mount no memory tools, no digest is injected, and no
            # consolidation pass reads it — on close, or later from the sweep,
            # which is why the choice is stored on the conversation too.
            session.memory_off = not req.remember
            record_remember_choice(conv_id, req.remember)
            return persister.wrap_emit(emit)
        except Exception:
            logger.warning(
                "agents: artifact persistence unavailable — audit runs unpersisted",
                exc_info=True,
            )
            return emit

    async def _project_memory_blocks(query: str = "") -> str:
        """<project_memory> + <user_memory> + <prior_reports> + <agent_context>.

        Per-project data — injected into the USER message (fresh runs) or the
        resume primer, never the system prompt, so the cached system prefix stays
        byte-identical across customers. Best-effort: returns "".

        Emits MEMORY_RECALLED with the entries the turn was primed with, which
        the UI renders as chips linking back to each memory's source.
        """
        project_uuid = getattr(session, "artifact_project_id", None)
        if project_uuid is None or getattr(session, "memory_off", False):
            return ""
        def _build():
            with next(db_session()) as db:
                # Declared preferences become user-scope memory first, so the
                # digest below carries them and the agent reads them from one
                # place instead of a per-request field.
                seed_user_preferences(db, owner_id, req.user_preferences)
                return build_memory_context(
                    db,
                    project_id=project_uuid,
                    user_id=owner_id,
                    agent_type=str(AgentType.SEO_AUDIT),
                    query=query,
                    # The site under audit: open watches and incidents on it are
                    # raised in the opening summary instead of waiting to be asked.
                    subject=query,
                    conversation_id=getattr(session, "conversation_id", None),
                )

        try:
            # A worker thread, as insights does: this is a dozen-plus queries,
            # and on the event loop every other session's stream stalls for
            # the whole of them.
            context = await asyncio.to_thread(_build)
        except Exception:
            logger.warning("agents: project memory blocks unavailable", exc_info=True)
            return ""

        if context.recalled:
            try:
                await emit_fn({
                    "event": AuditEvent.MEMORY_RECALLED,
                    # Each entry carries its title and row id, so the chip can
                    # say what was recalled and open it — attribution is the
                    # point here, not a count.
                    "memories": [
                        {k: v for k, v in entry.items() if k != "uuid"}
                        for entry in context.recalled
                    ],
                })
            except Exception:
                logger.debug("agents: MEMORY_RECALLED emit failed", exc_info=True)
        return context.text

    # ------------------------------------------------------------------
    # Resume: rehydrate the stored report, skip crawl + synthesis
    # ------------------------------------------------------------------
    if req.resume and conv_id is not None:
        rehydrated = []
        group_id = None
        try:
            with next(db_session()) as db:
                group_id, rehydrated = stored_report_versions(db, conv_id)
        except Exception:
            logger.warning("agents: report rehydration failed for %s", conv_id, exc_info=True)
        if not rehydrated:
            raise HTTPException(
                404, "No stored report found for this conversation — start a new audit instead."
            )

        session.report_versions = rehydrated
        latest = rehydrated[-1].report
        url = latest.url or req.url.strip()
        report_mode = str(latest.report_mode) or str(req.report_mode)
        template_id = latest.template_id or req.template_id

        emit_fn = _attach_persister(emit_fn, group_id=group_id)
        if recorder is not None:
            emit_fn = recorder.wrap_emit(emit_fn)

        session.needs_reprime = True
        primer = await build_reprime_context(
            session, api_key, provider=provider, model=model,
            subject="the current audit report (shown in the working_report block)",
        )
        # Memory is not re-read here unconditionally any more: the thread read
        # it when it opened, and ``_refresh_memory`` re-reads it at the first
        # message only when it has gone stale — the rule every agent follows.
        session.resume_primer = primer

        async def resume_pipeline() -> None:
            try:
                await emit_fn({
                    "event": AuditEvent.PIPELINE_STARTED,
                    "status": "running",
                    "url": url,
                    **run_model_fields(provider, model),
                })
                await runner.run_resume(
                    session_id=session_id,
                    url=url,
                    emit=emit_fn,
                    user_preferences=req.user_preferences,
                    report_mode=report_mode,
                    template_id=template_id,
                )
            except Exception as exc:
                logger.exception("seo-audit resume error for session %s", session_id)
                await emit_fn({"event": AuditEvent.PIPELINE_FAILED, "status": "error", **error_payload(exc)})

        task = asyncio.create_task(resume_pipeline())
        if session:
            session.pipeline_task = task
        return

    # ------------------------------------------------------------------
    # Fresh audit
    # ------------------------------------------------------------------
    url = req.url.strip()
    if not url.startswith("http"):
        url = f"https://{url}"

    try:
        validate_public_url(url)
    except SSRFError as exc:
        raise HTTPException(422, f"Invalid URL: {exc}") from exc

    emit_fn = _attach_persister(emit_fn)
    if recorder is not None:
        emit_fn = recorder.wrap_emit(emit_fn)
        # Head event: a brand-new conversation opens with what was asked for,
        # so history rehydrates with a sensible first turn.
        if not getattr(session, "resume", False):
            try:
                await recorder.record_user(f"Run an SEO audit of {url}")
            except Exception:
                logger.debug("agents: audit head event failed", exc_info=True)

    # Project memory (digest + prior report summaries + stored agent context)
    # rides in the initial user prompt — the agent starts knowing what past
    # audits found, what is currently broken, and what the targets are.
    async def _extra_context() -> str:
        blocks = await _project_memory_blocks(query=url)
        if req.draft_project:
            # The onboarding audit is the one run where asking for Search Console
            # has a reason the user can see: the report they just read. Said in
            # the user turn, not the system prompt, so the cached prefix stays
            # identical across every other audit.
            blocks = f"{blocks}\n{_ONBOARDING_SOURCES_NOTE}".strip()
        return blocks

    # Read while the site is crawled, not before it: the crawl does not need it.
    extra_context = asyncio.create_task(_extra_context())

    async def pipeline() -> None:
        try:
            await emit_fn({
                "event": AuditEvent.PIPELINE_STARTED,
                "status": "running",
                "url": url,
                **run_model_fields(provider, model),
            })
            await runner.run_pipeline(
                session_id=session_id,
                url=url,
                business_context=req.business_context,
                emit=emit_fn,
                max_blog_posts=req.max_blog_posts,
                user_preferences=req.user_preferences,
                crawl_depth=req.crawl_depth,
                report_mode=req.report_mode,
                template_id=req.template_id,
                extra_context=extra_context,
                crawl_id=req.crawl_id,
                draft_project=req.draft_project,
                document_ids=req.document_ids,
            )
            await emit_fn({"event": AuditEvent.PIPELINE_FINISHED, "status": "success"})
        except Exception as exc:
            logger.exception("seo-audit pipeline error for session %s", session_id)
            await emit_fn({"event": AuditEvent.PIPELINE_FAILED, "status": "error", **error_payload(exc)})

    task = asyncio.create_task(pipeline())
    session = get_session(session_id)
    if session:
        session.pipeline_task = task


async def _start_insights(
    session_id: str, body: dict, emit_fn: Any, *, user_keys: dict | None = None
) -> None:
    """Start an autonomous insights session as a background task.

    The counterpart of ``POST /api/insights/generate``, which stays as the
    non-interactive brief path. The difference is the whole point: that route
    takes a fully-specified request (connectors, accounts, goal, date range)
    decided by a wizard; this one takes a project and a sentence, and the agent
    works out the rest. See
    ``docs/engineering/2026-08-31-autonomous-insights-agent-plan.md``.
    """
    from agents.insights.brief import (
        ARTIFACT_KIND as INSIGHTS_ARTIFACT_KIND,
        DEFAULT_FORMAT,
        brief_artifact_version,
    )
    from agents.insights.v1.runner import AutonomousInsightsRunner

    try:
        req = InsightsRequest.model_validate(body)
    except Exception as exc:
        raise HTTPException(422, f"Invalid insights config: {exc}") from exc

    session = get_session(session_id)
    owner_id = getattr(session, "user_id", None) if session else None
    conv_id = getattr(session, "conversation_id", None) if session else None
    recorder = getattr(session, "recorder", None) if session else None

    # Model, membership gate and autonomy — shared with the unattended entry
    # point (see agents/insights/setup.py). `run.project_id` is None unless the
    # caller was proven to belong to the project, and everything project-scoped
    # downstream reads it rather than the request.
    try:
        run = resolve_insights_run(
            engine_override=req.engine,
            user_id=owner_id,
            project_id=req.project_id,
            user_keys=user_keys,
            tier_override=req.user_preferences.tier,
        )
    except InsightsSetupError as exc:
        raise HTTPException(500, str(exc)) from exc

    provider, model = run.provider, run.model
    project_uuid = run.project_id
    summary_key = run.summary_key

    if session is not None:
        session.artifact_project_id = project_uuid
        session.memory_off = not req.remember
        await asyncio.to_thread(
            record_remember_choice, getattr(session, "conversation_id", None), req.remember
        )
        # What this run operates at, so a change made from the composer
        # mid-conversation can be noticed and applied at the next turn.
        session.autonomy = run.autonomy
        session.autonomy_model = getattr(model, "value", str(model))

        # The same resolution again, for a dial moved while the chat is open.
        # The posture is stepped down for the model, so it follows.
        def _insights_on(tier: str, keys: dict) -> Any:
            moved = resolve_insights_run(
                engine_override=req.engine,
                user_id=owner_id,
                project_id=req.project_id,
                user_keys=keys,
                tier_override=tier,
            )
            session.autonomy_model = getattr(moved.model, "value", str(moved.model))
            return moved

        arm(session, tier=req.user_preferences.tier, thinking=req.user_preferences.thinking, resolve_run=_insights_on)
        # The brief format, likewise. A fresh thread and a resume with a
        # follow-up read it in their opening turn; a resume without one has
        # been told nothing yet, and `_refresh_format` says it at the first
        # message.
        session.artifact_format = (
            req.user_preferences.preferred_artifact_format or DEFAULT_FORMAT
        )
        session.artifact_format_stated = (
            session.artifact_format if (req.prompt or not req.resume) else ""
        )

    # ------------------------------------------------------------------
    # Artifact persistence. Every brief the agent writes becomes a version of
    # one artifact group, which is what buys the artifacts page, version
    # history, the AI summary digest and artifact-scoped memory — none of which
    # the old localStorage brief had. Membership is already proven above:
    # project_uuid is None unless it was.
    # ------------------------------------------------------------------
    start_version = 0
    group_id = None
    about_document = ""
    if project_uuid is not None:
        if req.document_id is not None and not req.resume:
            from service.artifact_store import start_on_document

            try:
                if found := await asyncio.to_thread(start_on_document, project_uuid, req.document_id):
                    about_document, group_id, start_version = found
            except Exception:  # noqa: BLE001 — the person's question still runs without it
                logger.warning("agents: chat not started on document %s", req.document_id, exc_info=True)
        if req.resume and conv_id is not None:
            # Resume extends the conversation's existing brief rather than
            # starting a second one. (group_id, version) is unique, so the
            # counter has to continue from the stored head or the write drops.
            try:
                with next(db_session()) as db:
                    rows = [
                        a for a in artifacts_for_conversation(db, conv_id)
                        if a.kind == INSIGHTS_ARTIFACT_KIND
                    ]
                if rows:
                    group_id = rows[-1].group_id
                    start_version = max(a.version for a in rows if a.group_id == group_id)
            except Exception:
                logger.warning("agents: insights brief rehydration failed", exc_info=True)
        try:
            persister = ArtifactPersister(
                project_id=project_uuid,
                user_id=owner_id,
                agent_type=str(AgentType.INSIGHTS),
                kind=INSIGHTS_ARTIFACT_KIND,
                conversation_id=conv_id,
                api_key=summary_key,
                provider=provider,
                model=model,
                group_id=group_id,
                adapt=brief_artifact_version,
                lent_keys=user_keys,
            )
            if session is not None:
                session.artifact_persister = persister
            emit_fn = persister.wrap_emit(emit_fn)
        except Exception:
            logger.warning(
                "agents: artifact persistence unavailable — insights runs unpersisted",
                exc_info=True,
            )

    is_resume = bool(req.resume and conv_id is not None)
    about_app = await asyncio.to_thread(_sit_beside_app, session, req.app_id, user_id=owner_id, new=not is_resume)
    if req.prompt:
        _count_beside_app(session)
    # Read before the prompt is recorded, as send_message does: a chat reopened
    # with a question is that question's "next message", and once its row is
    # written the cursor has moved past every click made while it was closed.
    decisions = await take_decisions(session) if is_resume and req.prompt else ""
    if recorder is not None:
        emit_fn = recorder.wrap_emit(emit_fn)
        # The opening prompt is the first user turn; on a resume it is a
        # follow-up typed into a thread the user is looking at. Either way it
        # is a line of the transcript and has to be there when it rehydrates.
        if req.prompt:
            try:
                await recorder.record_user(req.prompt)
            except Exception:
                logger.debug("agents: insights head event failed", exc_info=True)

    # The canvas agent opens pages, so it is told which site is theirs. The
    # address comes from the project, never from the request.
    canvas = req.screen == SCREEN_CANVAS
    # The app sends none of it for a chat, so the project's own answers. Until
    # 2026-12-17 a chat was told only the address, and a landing page it drew
    # priced a €7.99 product at €9.
    context = BusinessContext.coerce(req.business_context)
    if context == BusinessContext():
        context = run.business.model_copy()
    context.website = run.website if canvas else ""
    business_context = format_business_context(context)

    runner = AutonomousInsightsRunner(
        api_key=run.api_key,
        provider=provider,
        model=model,
        temperature=1.0,
        thinking=req.user_preferences.thinking,
        verify_provider=run.verify_provider,
        verify_model=run.verify_model,
        verify_api_key=run.verify_api_key,
        canvas=canvas,
        website=run.website if canvas else "",
        # Search on the caller's own Gemini key, as the audit and Content do.
        gemini_api_key=web_search_key(
            user_keys, stored_keys_for(owner_id), billed_to_duct=run.billed_to_duct,
        ) if canvas else "",
    )
    started_on = None
    if canvas and project_uuid is not None and session is not None:
        session.reports_first = True
        # Pictures and clips are a provider of their own, on the caller's keys,
        # so the post writer is told here what it may spend (routes/content.py).
        from agents.content.v1.video import video_desk
        from agents.content.v1.writer import start_on_post, writer_session
        from routes.content import attach_image_run, attach_video_run
        from service import speech

        writer = writer_session(session, project_uuid)
        attach_image_run(writer, user_keys, owner_id)
        attach_video_run(writer, user_keys, owner_id)
        started_on = req.post_id if not is_resume else None
        # And a recording's words, on their own speech model: the owner's
        # saved pick where a key of theirs can run it.
        video_desk(session).speaker = speech.choose(
            user_keys or {}, stored_keys_for(owner_id),
            preferred=get_model_settings(owner_id).speech_model,
        )

    async def pipeline() -> None:
        try:
            # The autonomy fields ride on PIPELINE_STARTED rather than a new
            # event: the UI has to say which mode a run is in before the first
            # token, and `configured` vs `autonomy` is what makes a step-down
            # visible instead of mysterious.
            await emit_fn({
                "event": AgentEvent.PIPELINE_STARTED,
                "status": StepStatus.RUNNING,
                "autonomy": run.autonomy,
                "autonomy_configured": run.configured_autonomy,
                "resume": is_resume,
                **run_model_fields(provider, model, run.api_key),
                # A tier step-down is the same shape of fact and gets the same
                # treatment. It is true for the whole run and for the artifact
                # the run produced, so it cannot be a transient toast — and the
                # scheduled brief has no browser at all, so it has to be in the
                # transcript to be readable tomorrow.
                **tier_fields(run),
            })
            # Priming — the memory digest and the connector list — runs here,
            # after the session id has gone back to the browser, and off the
            # event loop. It used to run before the response: twenty-odd
            # queries, which against a remote database is ten seconds of
            # "Connecting…" with no stream to attach to. Both are best-effort
            # and never raise (see agents/insights/setup.py).
            #
            # Neither primes a resumed thread. Its opening turn is the raw
            # follow-up (or nothing, from the desk), so the digest went unread
            # — while its MEMORY_RECALLED row landed in the transcript between
            # the restored history and the next message, attached to no turn.
            async def recall() -> str:
                if not is_resume:
                    return await insights_memory_blocks(
                        run,
                        user_id=owner_id,
                        user_preferences=req.user_preferences,
                        query=req.prompt,
                        remember=req.remember,
                        emit=emit_fn,
                        conversation_id=conv_id,
                    )
                if req.prompt:
                    # A resume that carries a question runs it as the opening
                    # turn, so the staleness check send_message makes happens here.
                    # The decisions ride with it, at the head of that turn.
                    return decisions + await _refresh_memory(session, owner_id, req.prompt, emit=emit_fn)
                # No question yet: the first message makes the check.
                return ""

            async def nothing() -> str:
                return ""

            # The memory digest, the connector list and the profile do not
            # depend on each other, so they are read at once: one after
            # another, each a round trip to a remote database, they were the
            # wait before the first model call. The profile read was also on
            # the event loop, stalling every other stream while it ran.
            #
            # The connector list is answered before the first model call, so
            # the agent's opening action is a fetch rather than a lookup of
            # what it could fetch. The chat's block: it carries the catalog of
            # what this project can reach, which a chat's system prompt no
            # longer does.
            memory, data_sources, profile, about_post = await asyncio.gather(
                recall(),
                nothing() if is_resume else asyncio.to_thread(
                    insights_data_sources, run, user_id=owner_id, chat=True
                ),
                asyncio.to_thread(resolve_profile, owner_id, req.user_preferences),
                start_on_post(writer, started_on) if started_on is not None else nothing(),
            )
            # run_session emits PIPELINE_FINISHED itself once the opening turn
            # lands, then stays open for follow-ups — so the route must not
            # emit it again on return (that would be the chat loop ending).
            await runner.run_session(
                session_id,
                emit_fn,
                session=session,
                prompt=req.prompt,
                about_post="\n\n".join(part for part in (about_post or about_document, about_app) if part),
                business_context=business_context,
                # Who is being answered, and how they want it written. Resolved
                # from the saved profile, which is why it is read here rather
                # than taken from the request: the browser's copy is a cache,
                # and a scheduled run has no browser to send one.
                user_context=user_context_block(profile),
                memory=memory,
                data_sources=data_sources,
                project_id=project_uuid,
                user_id=owner_id,
                conversation_id=conv_id,
                remember=req.remember,
                artifact_format=(
                    req.user_preferences.preferred_artifact_format or DEFAULT_FORMAT
                ),
                autonomy=run.autonomy,
                compress=req.user_preferences.context_compression,
                start_version=start_version,
                resume=is_resume,
            )
        except Exception as exc:
            logger.exception("insights pipeline error for session %s", session_id)
            await emit_fn({
                "event": AgentEvent.PIPELINE_FAILED,
                "status": StepStatus.ERROR,
                **error_payload(exc),
            })
        finally:
            # run_session returns when the chat loop has ended — idle timeout
            # or the close sentinel — and nothing reads chat_queue after that.
            # Left registered, the session was a trap: a message posted 31
            # minutes after a resume was recorded into the transcript, queued
            # to nobody and never answered. Closing ends the stream, and the
            # client resumes the conversation on its next connection. The
            # task is this coroutine; unhooked first so close does not cancel
            # the frame it is running in.
            if session is not None:
                session.pipeline_task = None
            _close_and_consolidate(session_id)

    task = asyncio.create_task(pipeline())
    if session:
        session.pipeline_task = task
