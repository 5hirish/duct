"""Product analytics and error tracking: the one module that names the vendor.

The app's `lib/analytics/` and the desktop shell's `telemetry/reporter.rs` draw
the same line for the same reason: the deployment we run measures, and anyone
running Duct for themselves gets nothing unless they set ``POSTHOG_API_KEY``.
Routes call :func:`capture_event`; nothing outside this file imports PostHog.

Off on a loopback deployment unless ``POSTHOG_ENABLE_LOCALHOST`` is set: a
developer's `.env.local` that happens to hold the production key would
otherwise file every local click and stack trace beside real users', and the
desktop sidecar binds 127.0.0.1 — "a user's laptop is not a deployment"
(`local_server.py`).
"""

from __future__ import annotations

import logging
import time
from collections.abc import Iterable
from typing import Any
from urllib.parse import urlparse

from config import get_configs

logger = logging.getLogger(__name__)

# One person-property write per user per process per day. The identity rides
# every request through the context below for free; the `$set` that keeps the
# email and name current is a billed event, and sending it on every
# authenticated request multiplied the event volume by the request rate.
_IDENTIFY_TTL_S = 24 * 60 * 60
_IDENTIFY_CACHE_MAX = 10_000
_identified: dict[str, float] = {}

_client: Any = None
_client_built = False


# An error's first line says what failed. The lines after it quote the data:
# Postgres's DETAIL ("Key (email)=(...) already exists"), the SQL, pydantic's
# rejected input. Those are a customer's, and PostHog has no use for them.
_ERROR_TEXT_MAX = 300


def _headline(text: Any) -> str:
    lines = str(text or "").strip().splitlines()
    return lines[0][:_ERROR_TEXT_MAX] if lines else ""


def _scrub_errors(event: dict[str, Any]) -> dict[str, Any]:
    """The last step before an event leaves: every exception, chained causes
    included, however it was captured, keeps its type, frames and first line."""
    for error in (event.get("properties") or {}).get("$exception_list") or []:
        if "value" in error:
            error["value"] = _headline(error["value"])
    return event


def _is_loopback(url: str) -> bool:
    return urlparse(url).hostname in {"localhost", "127.0.0.1", "::1"}


def client():
    """The process-wide PostHog client, or None when analytics is off."""
    global _client, _client_built
    if _client_built:
        return _client
    _client_built = True
    cfg = get_configs()
    if not cfg.posthog_api_key:
        return None
    if _is_loopback(cfg.api_public_url) and not cfg.posthog_enable_localhost:
        logger.info("PostHog off: loopback deployment (set POSTHOG_ENABLE_LOCALHOST to send).")
        return None

    from posthog import Posthog

    _client = Posthog(
        cfg.posthog_api_key,
        host=cfg.posthog_host,
        enable_exception_autocapture=True,
        # LLM prompts and completions carry the customer's connected-tool data
        # (their GA4 numbers, ad spend, search terms). Model, tokens, latency
        # and cost are what we need; the content is theirs, not ours to keep.
        privacy_mode=True,
        before_send=_scrub_errors,
        super_properties={"environment": cfg.app_env, "service": "backend"},
    )
    return _client


class _LoggedExceptionHandler(logging.Handler):
    """Report `logger.exception(...)` the way an uncaught error is reported.

    Most failures here are caught, logged with a traceback and survived — a
    connector pull, a checkpoint write, a background sweep — and the old error
    tracker turned those log records into reports. PostHog's middleware only
    sees what escapes a route, so without this every handled failure would
    vanish from error tracking. Uvicorn's own "Exception in ASGI application"
    line is skipped: the middleware already reported that exception, and the
    SDK drops a second capture of the same object anyway.
    """

    _SKIP = ("posthog", "uvicorn", "backoff")

    def emit(self, record: logging.LogRecord) -> None:
        if not record.exc_info or record.name.startswith(self._SKIP):
            return
        posthog = client()
        if posthog is None:
            return
        try:
            posthog.capture_exception(
                record.exc_info[1],
                properties={"logger": record.name, "log_message": _headline(record.getMessage())},
            )
        except Exception:  # noqa: BLE001 — reporting a failure must never become one
            pass


def install(app, loggers: Iterable[str] = ()) -> None:
    """Mount request context and error capture on the ASGI app.

    ``loggers`` are the ones that do not propagate to the root, which is every
    namespace of ours (``server.py``). A handler on the root alone never hears
    them, so no failure the app caught and logged was ever reported.
    """
    posthog = client()
    if posthog is None:
        return
    from posthog.integrations.asgi import PosthogASGIMiddleware

    # Starlette builds the middleware stack on the first request, not here, so
    # a wrong keyword passes import, startup and every test that runs without
    # a key. On 2026-10-29 `posthog_client=` (the SDK says `client=`) failed
    # every request in production only, the healthcheck with them, and every
    # backend deploy for four days.
    app.add_middleware(PosthogASGIMiddleware, client=posthog)
    handler = _LoggedExceptionHandler(level=logging.ERROR)
    for logger in (logging.getLogger(), *map(logging.getLogger, loggers)):
        logger.addHandler(handler)


def shutdown() -> None:
    """Flush what is queued. Safe to call when analytics is off."""
    if _client is not None:
        _client.shutdown()


def identify_user(user) -> None:
    """Attribute this request's events and errors to a verified user.

    The account UUID is the distinct id, the same one the app's `identify`
    sends from the JWT's `uid`, so a browser session and its API calls are one
    person. The email and name go on the person profile, so a support reply
    can reach someone who hit an error.
    """
    posthog = client()
    if posthog is None:
        return
    from posthog import identify_context

    distinct_id = str(user.id)
    identify_context(distinct_id)

    now = time.monotonic()
    if now - _identified.get(distinct_id, float("-inf")) < _IDENTIFY_TTL_S:
        return
    if len(_identified) >= _IDENTIFY_CACHE_MAX:
        _identified.clear()
    _identified[distinct_id] = now
    properties = {"email": user.email}
    if user.full_name:
        properties["name"] = user.full_name
    posthog.set(distinct_id=distinct_id, properties=properties)


def capture_event(event: str, properties: dict | None = None) -> None:
    """Record a product event for the request's identified user."""
    posthog = client()
    if posthog is not None:
        posthog.capture(event, properties=properties)


# PostHog's MCP Analytics dashboards read these events and ignore any without
# this stamp (posthog.com/docs/mcp-analytics/installation/other-languages).
# Built by hand because its SDK's `instrument()` wraps only the `mcp`
# package's servers, and ours is a dictionary (service/mcp_server/protocol.py).
_MCP_SOURCE = "posthog_mcp_analytics"
_MCP_EVENTS = {"tool_call": "$mcp_tool_call", "initialize": "$mcp_initialize"}
# Their spec caps names, versions and header values at 256 characters.
_MCP_VALUE_MAX = 256
# Duct's own properties on an MCP event, left unprefixed so nothing mistakes
# them for part of PostHog's schema.
_PLAIN_KEYS = frozenset({"project_id", "token_kind", "toolset_version", "result_chars", "truncated", "reason"})


def capture_mcp(
    kind: str,
    *,
    distinct_id: str,
    session_id: str,
    properties: dict[str, Any],
    started_at=None,
) -> None:
    """One MCP request, in PostHog's MCP Analytics vocabulary.

    The caller speaks plain names (``tool_name``, ``is_error``); this prefixes
    them, so ``service/mcp_server/telemetry.py`` stays vendor-free like every
    other caller of this module. A ``kind`` outside ``_MCP_EVENTS`` is sent
    under its own name as an ordinary product event (``mcp_request_refused``).
    """
    posthog = client()
    if posthog is None:
        return
    props: dict[str, Any] = {"$mcp_source": _MCP_SOURCE, "$session_id": session_id}
    for key, value in properties.items():
        if value is None:
            continue
        if isinstance(value, str) and key not in {"intent", "error_message"}:
            value = value[:_MCP_VALUE_MAX]
        props[key if key.startswith("$") or key in _PLAIN_KEYS else f"$mcp_{key}"] = value
    posthog.capture(
        _MCP_EVENTS.get(kind, kind),
        distinct_id=distinct_id,
        properties=props,
        timestamp=started_at,
    )


def langchain_callback(*, session_id: str, distinct_id: str = ""):
    """A per-turn AI observability callback, or None when analytics is off."""
    posthog = client()
    if posthog is None or not session_id:
        return None
    from agents.core.posthog_ai import build_callback

    return build_callback(posthog, session_id=session_id, distinct_id=distinct_id)
