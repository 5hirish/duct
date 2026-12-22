"""FastAPI server: Google Ads insight generation for the Next.js app."""

from __future__ import annotations

import asyncio
import contextvars
import logging
import secrets
import sys
import time
from contextlib import AsyncExitStack, asynccontextmanager
from logging.handlers import RotatingFileHandler
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from uvicorn.logging import DefaultFormatter

import service.apple.ads.fetch  # noqa: F401 — registers connectors before routes import
import service.google.ads  # noqa: F401 — registers connectors before routes import
import service.google.ga4  # noqa: F401 — registers connectors before routes import
import service.google.gsc  # noqa: F401 — registers connectors before routes import
import service.google.gtm  # noqa: F401 — registers connectors before routes import
import service.meta.ads.fetch  # noqa: F401 — registers connectors before routes import
import service.openai.ads.fetch  # noqa: F401 — registers connectors before routes import
import service.revenuecat.fetch  # noqa: F401 — registers connectors before routes import
import service.stripe.fetch  # noqa: F401 — registers connectors before routes import
import service.mixpanel.fetch  # noqa: F401 — registers connectors before routes import
import service.clarity.fetch  # noqa: F401 — registers connectors before routes import
import service.growthbook.fetch  # noqa: F401 — registers connectors before routes import

from agents.core.errors import classify_error
from agents.core.telemetry import configure_tracing
from agents.engines import ProviderKeyRequired
from config import cors_kwargs, get_configs
from db.migrate import ensure_schema
from db.session import init_db
import models  # noqa: F401 - registers SQLModel metadata
from routes.namespace import router as api_router
from service import analytics
from utils.openapi_docs_auth import OpenapiDocsBasicAuthMiddleware
from utils.posthog_logs import configure_posthog_logs, posthog_log_logger
from utils.railway_logs import RailwayFormatter, on_railway
from utils.security_headers import SecurityHeadersMiddleware

_cfg = get_configs()

# Logging: timestamp every line + per-request HTTP timing, keeping colour.
# Uvicorn's dictConfig leaves the root logger handlerless (app messages would be
# dropped) and its access lines carry neither a timestamp nor a duration. So we
# (1) attach a timestamped handler to the app namespaces, (2) timestamp uvicorn's
# own startup/error lines, and (3) silence uvicorn's access log in favour of
# AccessLogMiddleware below, which records wall-clock duration per request.
# We use uvicorn's DefaultFormatter (not a plain logging.Formatter) so the level
# stays colourised in a TTY (%(levelprefix)s) — what terminal level-highlighting
# keys on — while degrading to plain text when piped (prod / log files).
# The `,%(msecs)` in the default asctime gives millisecond precision for free.
# `%(request_id)s` is the correlation id — see RequestIdFilter.
_LOG_FORMAT = "%(asctime)s %(levelprefix)s %(logname)s [%(request_id)s]: %(message)s"

# One rotation is enough to survive a restart mid-investigation without the
# file becoming something anyone has to manage.
_LOG_FILE_MAX_BYTES = 8 * 1024 * 1024
_LOG_FILE_BACKUPS = 1

# The correlation id of the request a log line belongs to. A contextvar, so it
# follows the request through `asyncio.to_thread` and into any task the
# handler spawns: an agent session's whole run logs under the id of the POST
# that created it, which is the transaction a person actually wants to follow
# ("everything that happened because I pressed Send"). Echoed back as
# `X-Request-Id`, and honoured when the caller sends one, so the app can
# quote the id from a failed response and every line for it is one grep.
REQUEST_ID_HEADER = "x-request-id"
_REQUEST_ID_BYTES = 4  # 8 hex chars: unique enough per process, short enough to read
_request_id: contextvars.ContextVar[str] = contextvars.ContextVar("request_id", default="-")


class RequestIdFilter(logging.Filter):
    """Stamps every record with the current request id (or "-" outside one)."""

    def filter(self, record: logging.LogRecord) -> bool:
        record.request_id = _request_id.get()
        return True

# Uvicorn logs *every* server lifecycle line — startup, shutdown, reload — on a
# logger literally named `uvicorn.error`, so a healthy boot reads like a stack of
# failures. Display those under `uvicorn`; the level field already says whether a
# line is an error. `%(logname)s` above (not `%(name)s`) is what gets rewritten,
# so the record's real logger name stays intact for anything else reading it.
_LOGGER_DISPLAY_NAMES = {"uvicorn.error": "uvicorn"}


class DisplayNameFormatter(DefaultFormatter):
    """DefaultFormatter that renders `_LOGGER_DISPLAY_NAMES` aliases as `logname`."""

    def formatMessage(self, record: logging.LogRecord) -> str:
        record.logname = _LOGGER_DISPLAY_NAMES.get(record.name, record.name)
        return super().formatMessage(record)


# Railway wants the level inside the line; a terminal wants to be read.
_log_formatter = (
    RailwayFormatter() if on_railway() else DisplayNameFormatter(fmt=_LOG_FORMAT, use_colors=sys.stderr.isatty())
)

_app_handler = logging.StreamHandler()
_app_handler.setFormatter(_log_formatter)
_app_handler.addFilter(RequestIdFilter())


def _build_file_handler(path: str):
    """The optional second sink (`DUCT_LOG_FILE`), or None.

    Never fatal: a server that will not boot because its *log* file is
    unwritable is a worse failure than the one it was meant to help diagnose.
    Rotates rather than growing without bound, and formats without colour —
    the escape codes a TTY wants are noise in a file and break a grep.
    """
    try:
        target = Path(path).expanduser()
        target.parent.mkdir(parents=True, exist_ok=True)
        handler = RotatingFileHandler(
            target, maxBytes=_LOG_FILE_MAX_BYTES, backupCount=_LOG_FILE_BACKUPS, encoding="utf-8"
        )
    except OSError as exc:
        print(f"log file {path!r} unusable, logging to stderr only: {exc}", file=sys.stderr)
        return None
    handler.setFormatter(DisplayNameFormatter(fmt=_LOG_FORMAT, use_colors=False))
    handler.addFilter(RequestIdFilter())
    return handler


_file_handler = _build_file_handler(_cfg.duct_log_file) if _cfg.duct_log_file.strip() else None

# The app's own namespaces. They do not propagate, so whatever listens to every
# failure (analytics.install below) has to be given them by name.
_APP_LOGGERS = ("agents", "routes", "service", "duct.access")

for _ns in _APP_LOGGERS:
    _log = logging.getLogger(_ns)
    _log.setLevel(logging.INFO)
    if not _log.handlers:
        _log.addHandler(_app_handler)
    if _file_handler:
        _log.addHandler(_file_handler)
    _log.propagate = False

if on_railway():
    # Everyone else's: a vendor SDK's warning reaches stderr bare otherwise, and
    # Railway files it as an error.
    logging.captureWarnings(True)
    logging.getLogger().addHandler(_app_handler)

# Timestamp uvicorn's own startup/error lines; drop its access log (superseded).
for _uv in ("uvicorn", "uvicorn.error"):
    for _h in logging.getLogger(_uv).handlers:
        _h.setFormatter(_log_formatter)
        _h.addFilter(RequestIdFilter())
# `uvicorn.error` is where an unhandled ASGI exception's traceback lands, so a
# file sink that skipped uvicorn would capture every line except the one worth
# reading. Attached to the parent only: uvicorn leaves `uvicorn.error`
# handlerless and propagating, so adding it to both writes every traceback
# twice — which the first version of this did.
if _file_handler:
    logging.getLogger("uvicorn").addHandler(_file_handler)
_uv_access = logging.getLogger("uvicorn.access")
_uv_access.handlers = []
_uv_access.propagate = False

_access_logger = logging.getLogger("duct.access")


class AccessLogMiddleware:
    """Pure-ASGI access log with per-request wall-clock duration.

    Replaces uvicorn's access log. Implemented at the ASGI layer (not
    BaseHTTPMiddleware) so it never buffers the response body — safe for the SSE
    streaming endpoints, where the line is emitted when the stream closes and the
    duration then reflects the full session lifetime.
    """

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        start = time.perf_counter()
        status = {"code": 0}
        request_id = _incoming_request_id(scope) or secrets.token_hex(_REQUEST_ID_BYTES)
        token = _request_id.set(request_id)

        async def _send(message):
            if message["type"] == "http.response.start":
                status["code"] = message["status"]
                message["headers"] = [
                    *message.get("headers", []),
                    (REQUEST_ID_HEADER.encode("latin-1"), request_id.encode("latin-1")),
                ]
            await send(message)

        try:
            await self.app(scope, receive, _send)
        finally:
            elapsed_ms = (time.perf_counter() - start) * 1000
            client = scope.get("client")
            client_str = f"{client[0]}:{client[1]}" if client else "-"
            path = scope.get("path", "-")
            qs = scope.get("query_string", b"")
            if qs:
                path = f"{path}?{qs.decode('latin-1')}"
            _access_logger.info(
                "%s %s %s -> %d (%.1fms)",
                client_str,
                scope.get("method", "-"),
                path,
                status["code"],
                elapsed_ms,
            )
            _request_id.reset(token)


def _incoming_request_id(scope) -> str:
    """The caller's ``X-Request-Id``, if it sent a sane one. Bounded and
    printable-ASCII only: it goes straight into log lines and a response
    header, and a header is attacker-controlled input."""
    for name, value in scope.get("headers", ()):
        if name == REQUEST_ID_HEADER.encode("latin-1"):
            candidate = value.decode("latin-1", "replace").strip()
            if 0 < len(candidate) <= 64 and candidate.isascii() and candidate.isprintable():
                return candidate
    return ""


# Agent traces. Off unless OTEL_EXPORTER_OTLP_ENDPOINT is set; a no-op costs
# nothing and the spans were being opened either way.
configure_tracing(_cfg.otel_exporter_otlp_endpoint, environment=_cfg.app_env)


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Single startup/shutdown owner for the app.

    Replaces the deprecated `@app.on_event("startup")` and the per-router
    `@router.on_event("startup")` pruner hooks. Per the FastAPI docs, providing
    a `lifespan` disables ALL `on_event` handlers — including the ones merged in
    from included routers — so every startup action must live here.
    """
    # Desktop/local mode runs the same Alembic migrations as the deployment,
    # so an upgraded install picks up new columns instead of silently missing
    # them (db/migrate.py explains the three cases). `init_db_on_startup` stays
    # what it always was: the dev bootstrap escape hatch for everywhere else.
    if _cfg.duct_local:
        ensure_schema()
    elif _cfg.init_db_on_startup:
        init_db()

    # Durable conversation state, opened once for the process. Deliberately
    # after the schema work above: LangGraph's `setup()` creates its own tables
    # in this same database, and `db/migrate.py` classifies a fresh install by
    # looking for `users` rather than "any table at all" so the two cannot be
    # confused. The saver holds a connection pool, which is why it is owned by
    # the lifespan and not built per session — see agents/core/checkpoint.py.
    from agents.core.checkpoint import open_checkpointer, set_checkpointer

    checkpoints = AsyncExitStack()
    set_checkpointer(
        await checkpoints.enter_async_context(open_checkpointer(_cfg.database_url))
    )

    # Once per server start, not once per import — see the docstring.
    from service.pipeline import log_stale_catalog_warnings

    log_stale_catalog_warnings()

    # Turns the previous process was running when it stopped are over; say so
    # before anything lists them as "Working…" — see cancel_orphaned_runs.
    from agents.core.persistence import cancel_orphaned_runs_at_startup

    cancel_orphaned_runs_at_startup()

    # Background session-pruner loops: the shared agent registry plus the two
    # legacy per-route session maps. Each runs forever; cancel on shutdown.
    # Imported here (not at module top) to keep startup wiring beside the tasks.
    from routes.agents import _prune_stale_sessions as _prune_agent_sessions
    from routes.audit import _prune_stale_sessions as _prune_audit_sessions
    from routes.content import _prune_stale_sessions as _prune_content_sessions
    from service.memory_consolidation import sweep_idle_conversations

    pruners = [
        asyncio.create_task(_prune_agent_sessions(), name="prune-agent-sessions"),
        asyncio.create_task(_prune_audit_sessions(), name="prune-audit-sessions"),
        asyncio.create_task(_prune_content_sessions(), name="prune-content-sessions"),
        # Memory consolidation for conversations whose session never closed
        # cleanly — a deploy, a crash, a quit desktop app. Close only flushes early.
        asyncio.create_task(sweep_idle_conversations(), name="memory-sweep"),
    ]
    # Scheduled runs (service/schedules.py): the same loop in the cloud and in
    # the desktop sidecar, claiming only this host's schedules. The jobs are
    # handed in so the loop imports no route.
    if _cfg.scheduler_enabled:
        from routes.schedule_jobs import JOBS, PROBES
        from service.schedules import host_for, run_scheduler

        pruners.append(asyncio.create_task(
            run_scheduler(JOBS, host=host_for(_cfg.duct_local), probes=PROBES), name="schedules",
        ))
    posthog_log_logger.info(
        "backend_started",
        extra={"event": "backend_started", "environment": _cfg.app_env},
    )
    from service.storage import EPHEMERAL_STORAGE_MESSAGE, storage_problem
    from service.storage import logger as storage_logger

    if storage_problem():
        # A warning nobody reads is how this went unseen for months: say what
        # is lost and how to fix it, on every boot, until it is fixed. On the
        # storage module's logger because only the namespaces wired above
        # (agents, routes, service, duct.access) reach the deploy log: the
        # first version used this module's own logger and printed nothing.
        # PostHog's logger does not propagate, so it gets the line separately.
        storage_logger.error(EPHEMERAL_STORAGE_MESSAGE)
        posthog_log_logger.error(
            EPHEMERAL_STORAGE_MESSAGE,
            extra={"event": "storage_ephemeral", "environment": _cfg.app_env},
        )
    try:
        yield
    finally:
        # Close active agent sessions FIRST: this sentinels each session's SSE
        # event queue so the long-lived stream generators exit, letting uvicorn's
        # graceful shutdown drain connections instead of blocking on them (a
        # --reload or a deploy would otherwise hang until the chat idle-timeout).
        from agents.core.session import close_all_sessions

        close_all_sessions()
        for task in pruners:
            task.cancel()
        await asyncio.gather(*pruners, return_exceptions=True)
        posthog_log_logger.info(
            "backend_stopping",
            extra={"event": "backend_stopping", "environment": _cfg.app_env},
        )
        analytics.shutdown()
        if _posthog_log_provider:
            _posthog_log_provider.force_flush()
            _posthog_log_provider.shutdown()
        # Last: a still-draining session may write a final checkpoint, so the
        # pool outlives everything that could use it.
        set_checkpointer(None)
        await checkpoints.aclose()


# Lifecycle lines only, to PostHog Logs; the app's own loggers stay local.
_posthog_log_provider = (
    configure_posthog_logs(
        host=_cfg.posthog_host,
        project_token=_cfg.posthog_api_key,
        environment=_cfg.app_env,
    )
    if analytics.client() is not None
    else None
)

_openapi = "/openapi.json" if _cfg.expose_openapi_docs else None
app = FastAPI(
    title="Duct API",
    openapi_url=_openapi,
    docs_url="/docs" if _cfg.expose_openapi_docs else None,
    redoc_url="/redoc" if _cfg.expose_openapi_docs else None,
    lifespan=lifespan,
)

app.add_middleware(CORSMiddleware, **cors_kwargs(get_configs()))
# Request context for every event, and capture of any exception that escapes a
# route. A no-op unless POSTHOG_API_KEY is set (service/analytics.py).
analytics.install(app, loggers=_APP_LOGGERS)
app.add_middleware(OpenapiDocsBasicAuthMiddleware)
# Outside CORS and the docs gate, so a preflight answer and a docs 401 carry
# the headers too; inside the access log, which stays outermost for timing.
app.add_middleware(SecurityHeadersMiddleware)
# Added last → outermost, so the timing spans CORS + auth + handler.
app.add_middleware(AccessLogMiddleware)


@app.exception_handler(ProviderKeyRequired)
async def _provider_key_required(request, exc: ProviderKeyRequired):
    """402, not 500 — the caller can fix this by connecting a key.

    Raised wherever a run would otherwise have been billed to Duct's own
    provider account (agents/engines.resolve_provider_key). The provider is in
    the body so the browser can open the right tile in Settings → Providers
    rather than making the user find it. ``code`` is the same ``ErrorCode`` a
    pipeline failure carries (agents/core/errors.py — this exception classifies
    to AUTH there too), so the browser routes this through the one error→copy
    table instead of showing the raw body.
    """
    return JSONResponse(
        status_code=402,
        content={
            "detail": str(exc),
            "provider": exc.provider,
            "error": "provider_key_required",
            "code": classify_error(exc),
        },
    )


# Serve /uploads only for the local storage backend (dev). In prod the 'r2'
# backend serves images straight from R2's CDN, so this mount is skipped.
from service import storage as _storage  # noqa: E402

if _storage.storage_backend() == "local":
    import os

    from fastapi.staticfiles import StaticFiles

    os.makedirs(_cfg.uploads_dir, exist_ok=True)
    app.mount("/uploads", StaticFiles(directory=_cfg.uploads_dir), name="uploads")


# Mount the global content reference library if it exists. These are
# repo-bundled curated images (`backend/data/content/references/`) the
# Gemini agent picks from when generating slides — see
# `service/content_references.py` and the README at the disk root.
# Always-on when the directory exists: no config gate (cheap, read-only).
try:
    from fastapi.staticfiles import StaticFiles
    from service.content_references import (
        PUBLIC_URL_PREFIX as _REFS_URL_PREFIX,
        global_references_dir as _refs_dir,
    )

    _refs_path = _refs_dir()
    if _refs_path.is_dir():
        app.mount(
            _REFS_URL_PREFIX,
            StaticFiles(directory=str(_refs_path)),
            name="content-references",
        )
except Exception as exc:  # noqa: BLE001 — never let static-mount fail boot
    logging.getLogger(__name__).warning(
        "content references not mounted: %s", exc,
    )


app.include_router(api_router)
