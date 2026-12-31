"""One classifier for what went wrong, used in three places.

A failure reaches the user through a chain — provider SDK, LangChain's
``ModelError`` wrappers, our tools, the runner, the route — and each link used
to describe it in its own words. The frontend then pattern-matched the prose
("rate limit", "429", "timed out") to pick copy, which rots with every new
phrasing, and the runner retried nothing because it could not tell a rate
limit from a bad API key.

So the failure is classified once, into an ``ErrorCode`` that is a wire
contract with the frontend (app/src/lib/agentEvents.js), and that code is what
decides a retry (``is_retryable``), what rides on the failure event
(``error_payload``), and what copy and action the client offers. The raw
message never reaches the user; it goes to the log.

Framework-free on purpose: this file is imported by domain code, so it must
not import LangChain or a provider SDK (tests/test_harness_boundaries.py).
Exceptions are recognised by the class names in their MRO and the attributes
provider SDKs agree on (``status_code``), which also means a provider we have
not met yet degrades to a sensible code instead of an import error.

Never emit ``str(exc)`` to a client, and never add a regex on message text in
the frontend: add a code, or a class name to the classifier's table.
``retry_after_seconds(exc)`` reads the provider's ``Retry-After``, which wins
over the jittered schedule (``agents/core/lc.retry_delay``).
"""

from __future__ import annotations

import asyncio
import re
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from typing import Any
from enum import StrEnum


class ErrorCode(StrEnum):
    """Why a turn or a run failed. Wire contract — add members, never rename."""

    # Transient at the model provider — worth retrying with backoff.
    RATE_LIMITED = "rate_limited"
    OVERLOADED = "overloaded"
    UPSTREAM_ERROR = "upstream_error"
    TIMEOUT = "timeout"
    NETWORK = "network"
    # Permanent for this request — retrying the same call cannot help.
    AUTH = "auth"
    PERMISSION = "permission"
    CONTEXT_WINDOW = "context_window"
    BAD_REQUEST = "bad_request"
    MODEL_NOT_FOUND = "model_not_found"
    # The model answered that it will not (agents/core/refusal.py). The same
    # request gets the same answer, from this model and usually its cheaper
    # sibling, so it is neither retried nor sent down the fallback chain.
    REFUSED = "refused"
    # A connector the agent reads through, not the model.
    CONNECTOR_EXPIRED = "connector_expired"
    CONNECTOR_FORBIDDEN = "connector_forbidden"
    # A TikTok post a clone was asked to model could not be read: private,
    # deleted, or the scrape failed. Not the model's fault and not transient
    # in any way a retry of the same link reliably fixes.
    REFERENCE_UNAVAILABLE = "reference_unavailable"
    CANCELLED = "cancelled"
    UNKNOWN = "unknown"


RETRYABLE: frozenset[ErrorCode] = frozenset({
    ErrorCode.RATE_LIMITED,
    ErrorCode.OVERLOADED,
    ErrorCode.UPSTREAM_ERROR,
    ErrorCode.TIMEOUT,
    ErrorCode.NETWORK,
})

# Short, user-facing, and code-specific; the frontend has its own copy per
# code and may say more. What matters here is that no raw exception text is
# ever the message.
DESCRIPTIONS: dict[ErrorCode, str] = {
    ErrorCode.RATE_LIMITED: "The model provider is rate limiting us.",
    ErrorCode.OVERLOADED: "The model provider is overloaded right now.",
    ErrorCode.UPSTREAM_ERROR: "The model provider returned an error.",
    ErrorCode.TIMEOUT: "The model took too long to answer.",
    ErrorCode.NETWORK: "Could not reach the model provider.",
    ErrorCode.AUTH: "The model provider rejected the API key.",
    ErrorCode.PERMISSION: "The API key is not allowed to use this model.",
    ErrorCode.CONTEXT_WINDOW: "The conversation no longer fits the model's context.",
    ErrorCode.BAD_REQUEST: "The model provider rejected the request.",
    ErrorCode.MODEL_NOT_FOUND: "That model is not available on this provider.",
    ErrorCode.REFUSED: "The model declined this request.",
    ErrorCode.CONNECTOR_EXPIRED: "A connected account needs to be reconnected.",
    ErrorCode.CONNECTOR_FORBIDDEN: "A connected account does not have access to that data.",
    ErrorCode.REFERENCE_UNAVAILABLE: "Duct could not read that TikTok post.",
    ErrorCode.CANCELLED: "The run was stopped.",
    ErrorCode.UNKNOWN: "Something went wrong.",
}

# LangChain normalises provider errors into these (langchain_core.exceptions);
# each also inherits the provider SDK's own class, so both tables apply.
_BY_CLASS_NAME: dict[str, ErrorCode] = {
    "ModelRateLimitError": ErrorCode.RATE_LIMITED,
    "ModelAuthenticationError": ErrorCode.AUTH,
    "ModelPermissionDeniedError": ErrorCode.PERMISSION,
    "ModelInvalidRequestError": ErrorCode.BAD_REQUEST,
    "ModelNotFoundError": ErrorCode.MODEL_NOT_FOUND,
    "ContextOverflowError": ErrorCode.CONTEXT_WINDOW,
    "ModelConnectionError": ErrorCode.NETWORK,
    "ModelTimeoutError": ErrorCode.TIMEOUT,
    "ModelAPIError": ErrorCode.UPSTREAM_ERROR,
    # Provider SDKs (anthropic, openai share these names).
    "RateLimitError": ErrorCode.RATE_LIMITED,
    "AuthenticationError": ErrorCode.AUTH,
    # Duct's own: no key this run may spend (agents/engines.py). Raised inside
    # a background worker, where the 402 handler cannot see it, so it reaches
    # the browser as a failure event — and "the key" is the thing to fix.
    "ProviderKeyRequired": ErrorCode.AUTH,
    # Duct's own, below: a reply whose stop reason says the model declined.
    "ModelRefused": ErrorCode.REFUSED,
    "PermissionDeniedError": ErrorCode.PERMISSION,
    "NotFoundError": ErrorCode.MODEL_NOT_FOUND,
    "APITimeoutError": ErrorCode.TIMEOUT,
    "APIConnectionError": ErrorCode.NETWORK,
    "InternalServerError": ErrorCode.UPSTREAM_ERROR,
    # httpx / stdlib.
    "TimeoutException": ErrorCode.TIMEOUT,
    "ConnectError": ErrorCode.NETWORK,
    "ConnectionError": ErrorCode.NETWORK,
    # A stream the provider dropped part way ("peer closed connection without
    # sending complete message body"): sent again, it usually goes through.
    "RemoteProtocolError": ErrorCode.NETWORK,
    "ReadError": ErrorCode.NETWORK,
    # Google auth: the refresh token behind a connector is gone.
    "RefreshError": ErrorCode.CONNECTOR_EXPIRED,
    # service/clone_reference.py: the post a clone was built on is unreadable.
    "ReferenceUnavailable": ErrorCode.REFERENCE_UNAVAILABLE,
}


# The two refusals only a new sign-in fixes (service/connector_health.py says
# why these and no others).
REFUSED_GRANT_CODES = frozenset({"invalid_grant", "unauthorized_client"})

# How long a refused sign-in stops the model reading that source: this turn,
# so it does not try the next report on the same dead token, and no longer.
# The refusal is about the token stored at that moment, and the person can
# replace it mid-chat (the reconnect card) or between messages (the Toolbox).
# Only a read shows which, so a later turn makes one before saying it cannot.
# The same fact as a field: `"read_again": AFTER_SIGN_IN` on the refusal.
AFTER_SIGN_IN = "after_sign_in"
READ_AGAIN_AFTER_SIGN_IN = (
    "Do not try other reads from this source in this turn. The refusal lasts only "
    "until the person signs in again: once RequestConnection reports it connected, "
    "or in a later turn, make the read again before saying it cannot be read."
)

# A gRPC client (the Analytics Data API, Google Ads) refreshes its token inside
# the channel's auth plugin, on another thread, so google-auth's RefreshError
# never reaches the caller. What does is a 503 with the refusal as text:
#   503 Getting metadata from plugin failed with error: ('invalid_grant: Bad
#   Request', {'error': 'invalid_grant', ...})
# Read by class name alone, a revoked Analytics sign-in was "an API error":
# the chat showed that sentence raw, offered no reconnect, and the Toolbox
# card stayed green (2026-12-22). The REST clients raise RefreshError itself.
_GRPC_AUTH_FAILURE_RE = re.compile(r"Getting metadata from plugin failed with error: \(?['\"](?P<code>[a-z_]+)\b")


def grpc_auth_refusal(exc: BaseException) -> str:
    """The OAuth error code a gRPC channel's token refresh was refused with, or ""."""
    match = _GRPC_AUTH_FAILURE_RE.search(str(exc))
    return match["code"] if match else ""


class ModelRefused(Exception):
    """The model declined to answer: a 200 with a refusal for a stop reason.

    Raised by the loop (``agents/core/lc.RefusalMiddleware``) so the turn fails
    with ``ErrorCode.REFUSED`` instead of ending on an empty bubble. ``reason``
    is the provider's own word for it and goes to the log, never the person.
    """

    def __init__(self, reason: str = "") -> None:
        self.reason = reason or "refusal"
        super().__init__(f"the model declined to answer ({self.reason})")


_CONTEXT_WINDOW_RE = re.compile(
    r"prompt is too long|context.?(window|length)|maximum.*tokens|token limit|too many tokens",
    re.IGNORECASE,
)
# A 400 that names the model as the problem. The Codex backend answers a
# ChatGPT plan this way for a model outside that account's catalogue ("The
# 'gpt-6.1-sol' model is not supported when using Codex with a ChatGPT
# account", code model_not_found): the request was fine, the model is not.
_MODEL_NOT_FOUND_RE = re.compile(
    r"model_not_found|model_not_in_accessible_catalog|model is not supported when using Codex",
    re.IGNORECASE,
)
_RATE_LIMIT_RE = re.compile(r"rate.?limit|too many requests", re.IGNORECASE)
_OVERLOADED_RE = re.compile(r"overloaded", re.IGNORECASE)
_TIMEOUT_RE = re.compile(r"timed?.?out", re.IGNORECASE)
_NETWORK_RE = re.compile(
    r"connection (refused|reset|error)|network|ECONNREFUSED|unreachable|peer closed connection|incomplete chunked read",
    re.IGNORECASE,
)
# An error event inside a stream that began as a 200: Anthropic sends
# `{"type": "error", "error": {"type": "api_error", "message": "Internal
# server error"}}` and the SDK raises it with the stream's 200, which no status
# rule reads. Overloaded is caught by its own word below.
_UPSTREAM_RE = re.compile(r"\bapi_error\b|internal server error", re.IGNORECASE)

# langchain-openai (1.6.6, langchain-ai/langchain#40791) raises a bare
# ValueError when a Responses stream reports a failure mid-stream — the path
# every ChatGPT-plan run takes, since the Codex backend only streams. No class
# and no status survive, only the payload's code inside the text:
# ``ResponseError(code='…', message='…')`` from a `response.failed` event,
# ``<code>: <message>`` from an `error` event, and ``Response <id> failed.``
# when the backend gave no reason. The codes and what they mean are the ones
# the Codex CLI branches on (codex-rs/codex-api/src/sse/responses_error.rs).
# Before this table a plan's server error or spent quota was UNKNOWN: never
# retried, and the generic copy instead of the plan's own.
_RESPONSES_STREAM_CODES: dict[str, ErrorCode] = {
    "rate_limit_exceeded": ErrorCode.RATE_LIMITED,
    "slow_down": ErrorCode.RATE_LIMITED,
    # The same exhaustion as an HTTP 429 `insufficient_quota`, and classified
    # the same, so the verify step still names a plan's spent window.
    "insufficient_quota": ErrorCode.RATE_LIMITED,
    "server_is_overloaded": ErrorCode.OVERLOADED,
    "server_error": ErrorCode.UPSTREAM_ERROR,
    "context_length_exceeded": ErrorCode.CONTEXT_WINDOW,
    # The plan does not cover this use; only an API key does.
    "usage_not_included": ErrorCode.PERMISSION,
    "invalid_prompt": ErrorCode.BAD_REQUEST,
}
_RESPONSES_STREAM_CODE_RE = re.compile(r"^(?:ResponseError\(code='(?P<failed>\w+)'|(?P<event>\w+): )")
_RESPONSES_FAILED_WITHOUT_REASON_RE = re.compile(r"^Response \S+ failed\.$")


def _responses_stream_code(message: str) -> ErrorCode | None:
    """The code for a failure langchain-openai read off a Responses stream,
    or None when the message is not one of its shapes or names a code this
    table does not know (the generic rules below still get a look at it)."""
    match = _RESPONSES_STREAM_CODE_RE.match(message)
    if match:
        return _RESPONSES_STREAM_CODES.get(match.group("failed") or match.group("event"))
    if _RESPONSES_FAILED_WITHOUT_REASON_RE.match(message):
        return ErrorCode.UPSTREAM_ERROR
    return None


def _from_status(status: int, message: str, *, connector: bool = False) -> ErrorCode | None:
    if status == 429:
        return ErrorCode.RATE_LIMITED
    if status == 401:
        return ErrorCode.CONNECTOR_EXPIRED if connector else ErrorCode.AUTH
    if status == 403:
        return ErrorCode.CONNECTOR_FORBIDDEN if connector else ErrorCode.PERMISSION
    if status == 404:
        return ErrorCode.MODEL_NOT_FOUND
    if status in (408, 504):
        return ErrorCode.TIMEOUT
    if status in (502, 503, 529):
        return ErrorCode.OVERLOADED
    if status >= 500:
        return ErrorCode.UPSTREAM_ERROR
    if status == 400:
        if _CONTEXT_WINDOW_RE.search(message):
            return ErrorCode.CONTEXT_WINDOW
        return ErrorCode.MODEL_NOT_FOUND if _MODEL_NOT_FOUND_RE.search(message) else ErrorCode.BAD_REQUEST
    return None


def _classify_one(exc: BaseException) -> ErrorCode | None:
    if isinstance(exc, asyncio.CancelledError):
        return ErrorCode.CANCELLED
    if isinstance(exc, (asyncio.TimeoutError, TimeoutError)):
        return ErrorCode.TIMEOUT
    names = [cls.__name__ for cls in type(exc).__mro__]
    message = str(exc)
    # Before the class and status rules: it arrives as a 503, which would read
    # as the provider being down and worth sending again.
    if grpc_auth_refusal(exc) in REFUSED_GRANT_CODES:
        return ErrorCode.CONNECTOR_EXPIRED
    # Google API client errors (connectors) carry the status on ``resp``.
    if "HttpError" in names:
        status = getattr(getattr(exc, "resp", None), "status", None)
        if isinstance(status, int):
            return _from_status(status, message, connector=True)
    for name in names:
        code = _BY_CLASS_NAME.get(name)
        if code is None:
            continue
        # A 400 from the SDK is the one class that hides three meanings.
        if name == "ModelInvalidRequestError" and _CONTEXT_WINDOW_RE.search(message):
            return ErrorCode.CONTEXT_WINDOW
        if name == "ModelInvalidRequestError" and _MODEL_NOT_FOUND_RE.search(message):
            return ErrorCode.MODEL_NOT_FOUND
        return code
    status = getattr(exc, "status_code", None)
    if isinstance(status, int):
        code = _from_status(status, message)
        if code is not None:
            return code
    if "ValueError" in names:
        code = _responses_stream_code(message)
        if code is not None:
            return code
    if _CONTEXT_WINDOW_RE.search(message):
        return ErrorCode.CONTEXT_WINDOW
    if _RATE_LIMIT_RE.search(message):
        return ErrorCode.RATE_LIMITED
    if _OVERLOADED_RE.search(message):
        return ErrorCode.OVERLOADED
    if _TIMEOUT_RE.search(message):
        return ErrorCode.TIMEOUT
    if _NETWORK_RE.search(message):
        return ErrorCode.NETWORK
    if _UPSTREAM_RE.search(message):
        return ErrorCode.UPSTREAM_ERROR
    return None


def _chain(exc: BaseException):
    """The exception and everything it wraps, nearest first."""
    seen: set[int] = set()
    stack: list[BaseException] = [exc]
    while stack:
        current = stack.pop(0)
        if id(current) in seen:
            continue
        seen.add(id(current))
        yield current
        for inner in getattr(current, "exceptions", None) or ():  # ExceptionGroup
            if isinstance(inner, BaseException):
                stack.append(inner)
        for attr in ("__cause__", "__context__"):
            inner = getattr(current, attr, None)
            if isinstance(inner, BaseException):
                stack.append(inner)


_RETRY_AFTER_HEADERS = (("retry-after-ms", 1000.0), ("retry-after", 1.0))


def _header(headers: Any, name: str) -> Any:
    """A header by case-insensitive name from whatever the SDK exposes —
    ``httpx.Headers``, a dict, ``requests``' structure — without importing any
    of them."""
    if headers is None:
        return None
    try:
        value = headers.get(name)
        if value is None and hasattr(headers, "items"):
            wanted = name.lower()
            for key, candidate in headers.items():
                if str(key).lower() == wanted:
                    value = candidate
                    break
    except Exception:  # noqa: BLE001 - not a mapping after all
        return None
    return value


def _parse_retry_after(value: Any, divisor: float) -> float | None:
    """Seconds from a Retry-After value: a number, or an HTTP date."""
    if value is None:
        return None
    text = str(value).strip()
    if not text:
        return None
    try:
        seconds = float(text) / divisor
    except ValueError:
        try:
            when = parsedate_to_datetime(text)
        except (TypeError, ValueError):
            return None
        if when.tzinfo is None:
            when = when.replace(tzinfo=timezone.utc)
        seconds = (when - datetime.now(timezone.utc)).total_seconds()
    return max(0.0, seconds)


def retry_after_seconds(exc: BaseException) -> float | None:
    """How long the provider asked us to wait before retrying, if it said.

    Anthropic and OpenAI put it on the response (``retry-after-ms`` first,
    then ``retry-after`` as seconds or an HTTP date); some SDKs surface it as a
    ``retry_after`` attribute. Backing off on our own schedule when the
    provider has told us the real one only makes the retry fail again.
    """
    for current in _chain(exc):
        for holder in (current, getattr(current, "response", None)):
            if holder is None:
                continue
            direct = getattr(holder, "retry_after", None)
            if isinstance(direct, (int, float)) and not isinstance(direct, bool):
                return max(0.0, float(direct))
            headers = getattr(holder, "headers", None)
            for name, divisor in _RETRY_AFTER_HEADERS:
                parsed = _parse_retry_after(_header(headers, name), divisor)
                if parsed is not None:
                    return parsed
    return None


def classify_error(exc: BaseException) -> ErrorCode:
    """The ``ErrorCode`` for an exception, looking through what it wraps.

    A tool that catches a provider error and re-raises it as its own type
    still classifies by the cause — the user cares that the key was rejected,
    not which layer noticed.
    """
    for current in _chain(exc):
        code = _classify_one(current)
        if code is not None:
            return code
    return ErrorCode.UNKNOWN


def is_retryable(exc: BaseException) -> bool:
    """Whether the same request may succeed if sent again shortly."""
    return classify_error(exc) in RETRYABLE


def error_payload(exc: BaseException) -> dict:
    """The failure fields for a STEP_FAILED / PIPELINE_FAILED event.

    ``error`` is a short sentence, never ``str(exc)`` — that carried tracebacks,
    request ids and once a URL with a key in it to the browser.
    """
    code = classify_error(exc)
    return {"code": code, "retryable": code in RETRYABLE, "error": DESCRIPTIONS[code]}


_URL = re.compile(r"https?://\S+")
_KEY_SHAPED = re.compile(r"[A-Za-z0-9_\-]{24,}")


def safe_excerpt(exc: BaseException, limit: int = 200) -> str:
    """What a tool result may quote of an exception.

    The vendor's own sentence, with URLs and key-shaped tokens removed and
    cut short. Enough to debug a wrong import or a refused field — the GA4
    ``StringFilter`` bug was found from exactly this sentence on the Data
    pane — and nothing that names a host, a request or a credential, which
    ``str(exc)`` whole has carried before. The raw text stays in the log.
    """
    text = " ".join(str(exc).split())
    text = _URL.sub("<url>", text)
    text = _KEY_SHAPED.sub("…", text)
    return text[:limit] or type(exc).__name__
