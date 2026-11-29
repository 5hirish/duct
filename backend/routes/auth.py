"""OAuth entrypoints keyed by connector_id (browser flow; no API key on these routes).

Every connect starts with a ``?link=`` naming the signed-in user and ends with
that user's page claiming the grant; both clients come home on
``/connections?connector=&auth_code=`` (the desktop one through
``/desktop-auth`` and the shell's deep link).
"""

from __future__ import annotations

import logging
import secrets
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import RedirectResponse
from starlette.status import HTTP_404_NOT_FOUND, HTTP_501_NOT_IMPLEMENTED

from config import get_configs
from service.auth_exchange import (
    consume_connect_link_code,
    store_connector_grant,
    store_github_grant,
)
from service.connector_scopes import join_scopes, parse_scopes
from service.connectors import get_connector, normalize_connector_id
from service.github import GITHUB_CONNECTOR_ID
from service.github import app as gh_app
from service.github import client as gh
from service.google.constants import (
    GA4_CONNECTOR_ID,
    GOOGLE_ADS_CONNECTOR_ID,
    GSC_CONNECTOR_ID,
    GTM_CONNECTOR_ID,
)
from service.google.oauth import create_google_oauth_flow
from service.oauthstate import (
    cleanup_expired_states,
    consume_state_full,
    save_state,
)
from service.ratelimit import RateLimit, client_address

logger = logging.getLogger(__name__)

router = APIRouter(tags=["auth"])

OAUTH_STATE_TTL_SECONDS = 300

# Flow names stored alongside the OAuth state. Each has a `_desktop` twin
# marking a connect started from the desktop shell's *system browser* — the same
# OAuth dance, but a different way home (see `_connector_success`). Riding in
# the existing `flow` column means no schema change, the same trick
# `signin.py` plays with SIGNIN_DESKTOP_FLOW.
DESKTOP_FLOW_SUFFIX = "_desktop"
CONNECTOR_FLOW_GOOGLE_ADS = "connector_google_ads"
CONNECTOR_FLOW_GA4 = "connector_ga4"
CONNECTOR_FLOW_GSC = "connector_gsc"
CONNECTOR_FLOW_GTM = "connector_gtm"

# base flow -> the connector it connects
FLOW_TO_CONNECTOR = {
    CONNECTOR_FLOW_GOOGLE_ADS: GOOGLE_ADS_CONNECTOR_ID,
    CONNECTOR_FLOW_GA4: GA4_CONNECTOR_ID,
    CONNECTOR_FLOW_GSC: GSC_CONNECTOR_ID,
    CONNECTOR_FLOW_GTM: GTM_CONNECTOR_ID,
}
CONNECTOR_TO_FLOW = {connector_id: flow for flow, connector_id in FLOW_TO_CONNECTOR.items()}
# Every flow the shared /auth/google/callback accepts, desktop twins included.
GOOGLE_CONNECTOR_FLOWS = tuple(
    flow for base in FLOW_TO_CONNECTOR for flow in (base, base + DESKTOP_FLOW_SUFFIX)
)
# Said by every connect that arrives without a live link or state: the link
# lasts five minutes and the state is spent once, so starting over is the fix.
CONNECT_EXPIRED_DETAIL = (
    "The connect link is missing or expired. Start again from the Toolbox."
)

# GitHub App (service/github/app.py has the whole flow). Three legs, each with
# a `_desktop` twin, and the user who started the connect riding in the
# state's `link_user_id`:
#   CONNECT - GitHub's OAuth screen. Its callback claims the grant, or goes on
#             to the install screen when the App is installed nowhere yet.
#   INSTALL - GitHub's install screen, which returns through the setup URL.
#   RETURN  - the OAuth screen again after an install. It never goes back to
#             the install screen, so an install granting nothing this user
#             can read ends the connect instead of looping.
CONNECTOR_FLOW_GITHUB = "connector_github"
CONNECTOR_FLOW_GITHUB_INSTALL = "connector_github_install"
CONNECTOR_FLOW_GITHUB_RETURN = "connector_github_return"
# Choosing repositories on GitHub's page takes longer than approving a screen.
GITHUB_INSTALL_STATE_TTL_SECONDS = 900

# Reason codes the /desktop-auth relay page knows how to explain. Deliberately
# coarse and non-identifying: they end up in a URL the user can see and paste.
CONNECT_ERROR_EXPIRED = "expired"
CONNECT_ERROR_EXCHANGE = "exchange"
CONNECT_ERROR_CONSENT = "consent"
CONNECT_ERROR_CONFIG = "config"
CONNECT_ERROR_UNKNOWN = "unknown"
CONNECT_ERROR_SERVER = "server"


def _no_store_redirect(url: str, status_code: int = 307) -> RedirectResponse:
    """Build a redirect response that disables client/proxy caching."""
    response = RedirectResponse(url=url, status_code=status_code)
    response.headers["Cache-Control"] = "no-store, max-age=0"
    response.headers["Pragma"] = "no-cache"
    response.headers["Expires"] = "0"
    return response


def _split_flow(flow: str) -> tuple[str, bool]:
    """Split a stored flow name into its base name and "was this the desktop shell?"."""
    if flow.endswith(DESKTOP_FLOW_SUFFIX):
        return flow[: -len(DESKTOP_FLOW_SUFFIX)], True
    return flow, False


def _connector_failure(
    reason: str,
    status_code: int,
    detail: str,
    *,
    desktop: bool,
    connector_id: str = "",
) -> RedirectResponse:
    """Fail a connect the way the caller's client can actually render.

    In a browser the web app owns the whole flow and an `HTTPException` is fine
    — it never leaves the app's own tab. The desktop shell is the case this
    exists for: the OAuth dance runs in the *system browser*, which renders
    whatever the loopback sidecar returns, so a raised exception is a bare
    `{"detail": ...}` on a white page — and an unhandled one a bare "Internal
    Server Error" — stranding the user in a browser tab with no way back, after
    they have already approved at Google. Hand off to the relay page with a
    reason it can explain instead. Same problem, same answer, and the same page
    as `_signin_failure` in `routes/signin.py`.
    """
    if not desktop:
        raise HTTPException(status_code=status_code, detail=detail)
    cfg = get_configs()
    query = f"connector={quote(connector_id, safe='')}&error={quote(reason, safe='')}"
    return _no_store_redirect(f"{cfg.frontend_origin}/desktop-auth?{query}", 307)


def _connector_success(
    *,
    connector_id: str,
    user_id: str,
    refresh_token: str,
    granted_scopes: str,
    desktop: bool,
) -> RedirectResponse:
    """Park what Google granted for the user who started the connect, and send
    their client home to claim it.

    The refresh token stays here. It used to ride back to the browser in a URL
    fragment and live in that tab's session storage, synced to the account only
    if a best-effort post succeeded — so a connection could exist in one tab and
    nowhere else. Now the signed-in page claims the grant
    (``POST /api/user/connectors/claim``) and the token goes straight from this
    process to the database.

    Claimed, not stored here, for the reason the GitHub App flow gives
    (`service/github/app.py`): the connect link is a URL, and someone could send
    a victim one minted for their own account. Stored on the callback, the
    victim's consent would land on the sender's account. The claim honours the
    grant only for the session whose user started the connect, and the code
    only ever reaches the browser that consented.
    """
    code = store_connector_grant(
        user_id=user_id,
        connector_type=connector_id,
        refresh_token=refresh_token,
        granted_scopes=granted_scopes,
    )
    return _grant_redirect(connector_id, code, desktop=desktop)


def _grant_redirect(connector_id: str, code: str, *, desktop: bool) -> RedirectResponse:
    """Both clients end on /connections?connector=…&auth_code=…: the browser
    directly, the desktop shell by the relay page and its deep link. The shell's
    deep link requires exactly those two values (desktop 0.7.2 and later), so
    this shape is a contract with released binaries."""
    cfg = get_configs()
    query = f"connector={quote(connector_id, safe='')}&auth_code={quote(code, safe='')}"
    page = "desktop-auth" if desktop else "connections"
    return _no_store_redirect(f"{cfg.frontend_origin}/{page}?{query}")


def _with_desktop(flow: str, desktop: bool) -> str:
    return flow + DESKTOP_FLOW_SUFFIX if desktop else flow


def _both(flow: str) -> tuple[str, str]:
    return flow, flow + DESKTOP_FLOW_SUFFIX


def _github_authorize(*, link: str, desktop: bool) -> RedirectResponse:
    fail = _github_failure_for(desktop)
    if not gh_app.is_configured():
        return fail(
            CONNECT_ERROR_CONFIG,
            HTTP_501_NOT_IMPLEMENTED,
            "The GitHub App is not configured on this server. Connect with a token instead.",
        )
    user_id = consume_connect_link_code(link) if link else None
    if not user_id:
        return fail(CONNECT_ERROR_EXPIRED, 400, CONNECT_EXPIRED_DETAIL)
    return _github_to_oauth(user_id, flow=CONNECTOR_FLOW_GITHUB, desktop=desktop)


def _github_to_oauth(user_id: str, *, flow: str, desktop: bool) -> RedirectResponse:
    verifier, challenge = gh_app.pkce_pair()
    state = secrets.token_urlsafe(32)
    cleanup_expired_states()
    save_state(
        state, verifier, _with_desktop(flow, desktop), OAUTH_STATE_TTL_SECONDS, link_user_id=user_id
    )
    return _no_store_redirect(gh_app.authorize_url(state=state, code_challenge=challenge))


def _github_failure_for(desktop: bool):
    def fail(reason: str, status_code: int, detail: str) -> RedirectResponse:
        return _connector_failure(
            reason, status_code, detail, desktop=desktop, connector_id=GITHUB_CONNECTOR_ID
        )

    return fail


def _github_callback(*, code: str, state: str) -> RedirectResponse:
    """Trade the code for what GitHub grants this user, and park it for their claim."""
    early = _github_failure_for(get_configs().duct_local)
    if not code or not state:
        return early(CONNECT_ERROR_EXPIRED, 400, "Missing OAuth code or state.")
    consumed = consume_state_full(
        state,
        _both(CONNECTOR_FLOW_GITHUB) + _both(CONNECTOR_FLOW_GITHUB_RETURN),
        OAUTH_STATE_TTL_SECONDS,
    )
    if consumed.flow is None or not consumed.link_user_id:
        return early(CONNECT_ERROR_EXPIRED, 400, "Invalid or expired OAuth state.")
    base_flow, desktop = _split_flow(consumed.flow)
    fail = _github_failure_for(desktop)

    try:
        user_token = gh_app.exchange_code(code, consumed.code_verifier or "")
        repos, omitted = gh_app.granted_repositories(user_token)
    except (gh.ApiError, ValueError) as exc:
        logger.warning("GitHub App connect failed: %s", exc)
        return fail(CONNECT_ERROR_EXCHANGE, 502, f"GitHub did not complete the connection: {exc}")

    if not repos and base_flow == CONNECTOR_FLOW_GITHUB:
        # Signed in, but the App is installed nowhere this user can read:
        # on to GitHub's install screen, which returns through the setup route.
        install_state = secrets.token_urlsafe(32)
        save_state(
            install_state,
            None,
            _with_desktop(CONNECTOR_FLOW_GITHUB_INSTALL, desktop),
            GITHUB_INSTALL_STATE_TTL_SECONDS,
            link_user_id=consumed.link_user_id,
        )
        return _no_store_redirect(gh_app.install_url(install_state))

    grant_code = store_github_grant(
        user_id=consumed.link_user_id,
        grant={"repos": [r.as_dict() for r in repos], "omitted": omitted},
    )
    # The signed-in page claims it, exactly as it claims a Google grant.
    return _grant_redirect(GITHUB_CONNECTOR_ID, grant_code, desktop=desktop)


def _google_connector_authorize(connector_id: str, *, link: str, desktop: bool) -> RedirectResponse:
    flow_key = CONNECTOR_TO_FLOW[connector_id]
    if desktop:
        flow_key += DESKTOP_FLOW_SUFFIX
    state = secrets.token_urlsafe(32)
    try:
        meta, _ = get_connector(connector_id)
        scope = meta.oauth_scope
        if not scope:
            raise ValueError(f"Connector {connector_id!r} is missing oauth scope.")
        # oauth_scope may hold several space-separated scopes (e.g. GTM).
        flow = create_google_oauth_flow(state=state, scopes=scope.split())
    except KeyError:
        return _connector_failure(
            CONNECT_ERROR_UNKNOWN,
            HTTP_404_NOT_FOUND,
            "Unknown connector",
            desktop=desktop,
            connector_id=connector_id,
        )
    except ValueError as exc:
        logger.error("Connector OAuth is not configured: %s", exc)
        return _connector_failure(
            CONNECT_ERROR_CONFIG, 500, str(exc), desktop=desktop, connector_id=connector_id
        )

    # Whose connect this is. The navigation carries no bearer token, so the
    # signed-in app minted a single-use link naming its user first; without
    # one there is nobody to hand the grant to, and going on to Google would
    # only end in a consent nobody can claim.
    user_id = consume_connect_link_code(link) if link else None
    if not user_id:
        return _connector_failure(
            CONNECT_ERROR_EXPIRED,
            400,
            CONNECT_EXPIRED_DETAIL,
            desktop=desktop,
            connector_id=connector_id,
        )

    auth_url, _ = flow.authorization_url(
        access_type="offline",
        include_granted_scopes="false",
        prompt="consent",
    )
    cleanup_expired_states()
    save_state(
        state, flow.code_verifier, flow_key, OAUTH_STATE_TTL_SECONDS, link_user_id=user_id
    )
    return _no_store_redirect(auth_url, status_code=307)


def _google_connector_callback_with_state(
    *,
    connector_id: str,
    code: str,
    state: str,
    user_id: str,
    code_verifier: str | None,
    desktop: bool,
) -> RedirectResponse:
    try:
        meta, _ = get_connector(connector_id)
        scope = meta.oauth_scope
        if not scope:
            raise ValueError(f"Connector {connector_id!r} is missing oauth scope.")
        flow = create_google_oauth_flow(state=state, scopes=scope.split())
        if code_verifier is not None:
            flow.code_verifier = code_verifier
    except KeyError:
        return _connector_failure(
            CONNECT_ERROR_UNKNOWN,
            HTTP_404_NOT_FOUND,
            "Unknown connector",
            desktop=desktop,
            connector_id=connector_id,
        )
    except ValueError as exc:
        logger.error("Connector OAuth is not configured: %s", exc)
        return _connector_failure(
            CONNECT_ERROR_CONFIG, 500, str(exc), desktop=desktop, connector_id=connector_id
        )

    try:
        flow.fetch_token(code=code)
    except Exception as exc:  # pragma: no cover - upstream oauth errors vary
        logger.exception("OAuth token exchange failed for connector %r", connector_id)
        return _connector_failure(
            CONNECT_ERROR_EXCHANGE,
            502,
            f"OAuth token exchange failed: {exc}",
            desktop=desktop,
            connector_id=connector_id,
        )

    # What Google actually consented to, which is not necessarily what we asked
    # for. `flow.credentials.granted_scopes` is always None here — the installed
    # google-auth-oauthlib does not pass it through — so read the token response,
    # which is where oauthlib puts the authoritative list.
    try:
        granted_scopes = join_scopes(
            parse_scopes(flow.oauth2session.token.get("scope"))
        )
    except Exception:  # noqa: BLE001 — a missing scope must never fail a connect
        logger.warning("Could not read granted scopes for %r", connector_id, exc_info=True)
        granted_scopes = ""

    refresh_token = (flow.credentials.refresh_token or "").strip()
    if not refresh_token:
        return _connector_failure(
            CONNECT_ERROR_CONSENT,
            502,
            "No refresh token returned by Google. Re-consent is required.",
            desktop=desktop,
            connector_id=connector_id,
        )

    return _connector_success(
        connector_id=connector_id,
        user_id=user_id,
        refresh_token=refresh_token,
        granted_scopes=granted_scopes,
        desktop=desktop,
    )


def _google_connector_callback(*, connector_id: str, code: str, state: str) -> RedirectResponse:
    """Per-connector callback: accepts this connector's browser or desktop flow."""
    base_flow = CONNECTOR_TO_FLOW[connector_id]
    # Before the state is consumed there is nothing to say which client started
    # the flow, so fall back on where this process runs: only the desktop
    # sidecar runs local. Same test, same reason, as `_signin_failure`.
    assumed_desktop = get_configs().duct_local

    if not code:
        return _connector_failure(
            CONNECT_ERROR_EXPIRED,
            400,
            "Missing OAuth code.",
            desktop=assumed_desktop,
            connector_id=connector_id,
        )
    if not state:
        return _connector_failure(
            CONNECT_ERROR_EXPIRED,
            400,
            "Invalid or expired OAuth state.",
            desktop=assumed_desktop,
            connector_id=connector_id,
        )
    consumed = consume_state_full(
        state, (base_flow, base_flow + DESKTOP_FLOW_SUFFIX), OAUTH_STATE_TTL_SECONDS
    )
    # No user on a live state is a connect started before connect links
    # existed: there is nobody to hand it to, so it expires like any other.
    if consumed.flow is None or not consumed.link_user_id:
        return _connector_failure(
            CONNECT_ERROR_EXPIRED,
            400,
            "Invalid or expired OAuth state.",
            desktop=assumed_desktop,
            connector_id=connector_id,
        )
    _, desktop = _split_flow(consumed.flow)
    return _google_connector_callback_with_state(
        connector_id=connector_id,
        code=code,
        state=state,
        user_id=consumed.link_user_id,
        code_verifier=consumed.code_verifier,
        desktop=desktop,
    )


@router.get(gh_app.SETUP_PATH)
def github_app_setup(state: str = Query(default="")) -> RedirectResponse:
    """Where GitHub sends the browser after its install or configure screen.

    The ``installation_id`` GitHub appends is ignored on purpose: its docs
    warn it can be spoofed. With our state, the connect resumes at GitHub's
    OAuth screen (which answers at once for a user who has approved it) and
    the callback learns what was installed from GitHub itself.

    Without one — GitHub dropped it, or this is "Redirect on update" after
    the user changed repositories on GitHub directly — nothing here says
    whose install it was. The Connections page, which does know, restarts
    the connect on seeing ``installed=1``.
    """
    try:
        consumed = (
            consume_state_full(
                state, _both(CONNECTOR_FLOW_GITHUB_INSTALL), GITHUB_INSTALL_STATE_TTL_SECONDS
            )
            if state
            else None
        )
        if consumed is not None and consumed.flow and consumed.link_user_id:
            _, desktop = _split_flow(consumed.flow)
            return _github_to_oauth(
                consumed.link_user_id, flow=CONNECTOR_FLOW_GITHUB_RETURN, desktop=desktop
            )
        cfg = get_configs()
        return _no_store_redirect(
            f"{cfg.frontend_origin}/connections?connector={GITHUB_CONNECTOR_ID}&installed=1"
        )
    except Exception:
        logger.exception("Unhandled error in the GitHub App setup redirect")
        return _connector_failure(
            CONNECT_ERROR_SERVER,
            500,
            "Connecting failed.",
            desktop=get_configs().duct_local,
            connector_id=GITHUB_CONNECTOR_ID,
        )


# Per source address. A start is a bare navigation that writes an OAuth state
# row, and the link is only checked after the limit; connecting every Google
# source, with a retry or two, is well under this.
_CONNECT_START_LIMIT = RateLimit(limit=20, window_seconds=600.0)


def _limit_connect_starts(request: Request) -> None:
    _CONNECT_START_LIMIT.enforce(
        client_address(request), "Too many connection attempts from this address. Try again in a few minutes."
    )


@router.get("/auth/connectors/{connector_id}/oauth/authorize", dependencies=[Depends(_limit_connect_starts)])
def connector_oauth_authorize(
    connector_id: str,
    client: str = Query(default=""),
    link: str = Query(default=""),
) -> RedirectResponse:
    """Start OAuth for a connector that supports it (e.g. ``google_ads``).

    ``client=desktop`` marks a connect started from the desktop shell, which
    runs the dance in the system browser because Google refuses OAuth inside an
    embedded webview. The callback then returns the credentials through the
    shell's deep link instead of redirecting a browser tab that is not the app.

    Unlike `signin.py`'s Turnstile gate, keying on this caller-supplied value is
    safe: it decides only where a user's *own* freshly granted token is handed
    back to, never what is granted or who is trusted.

    ``link`` is the single-use code naming the signed-in user the connect
    belongs to, minted by ``POST /api/user/connectors/connect-link``. Every
    OAuth connector requires one: what the provider grants is parked for that
    user alone to claim (`_connector_success`, service/github/app.py step 4).
    """
    cid = normalize_connector_id(connector_id)
    try:
        meta, _ = get_connector(cid)
    except KeyError as exc:
        raise HTTPException(
            status_code=HTTP_404_NOT_FOUND,
            detail="Unknown connector",
        ) from exc

    if cid == GITHUB_CONNECTOR_ID:
        return _github_authorize(link=link, desktop=client == "desktop")

    if cid in CONNECTOR_TO_FLOW:
        return _google_connector_authorize(cid, link=link, desktop=client == "desktop")

    if meta.oauth_scope:
        raise HTTPException(
            status_code=HTTP_501_NOT_IMPLEMENTED,
            detail=f"OAuth for connector {cid!r} is not implemented yet.",
        )
    raise HTTPException(
        status_code=HTTP_501_NOT_IMPLEMENTED,
        detail=f"Connector {cid!r} does not support OAuth.",
    )


@router.get("/auth/connectors/{connector_id}/oauth/callback")
def connector_oauth_callback(
    connector_id: str,
    code: str = Query(default=""),
    state: str = Query(default=""),
) -> RedirectResponse:
    """OAuth redirect target registered in the Google Cloud console, and on the GitHub App."""
    cid = normalize_connector_id(connector_id)
    try:
        get_connector(cid)
    except KeyError as exc:
        raise HTTPException(
            status_code=HTTP_404_NOT_FOUND,
            detail="Unknown connector",
        ) from exc

    if cid != GITHUB_CONNECTOR_ID and cid not in CONNECTOR_TO_FLOW:
        raise HTTPException(
            status_code=HTTP_501_NOT_IMPLEMENTED,
            detail=f"Connector {cid!r} does not support OAuth yet.",
        )
    try:
        if cid == GITHUB_CONNECTOR_ID:
            return _github_callback(code=code, state=state)
        return _google_connector_callback(connector_id=cid, code=code, state=state)
    except HTTPException:
        raise
    except Exception:
        logger.exception("Unhandled error in the %s OAuth callback", cid)
        return _connector_failure(
            CONNECT_ERROR_SERVER,
            500,
            "Connecting failed.",
            desktop=get_configs().duct_local,
            connector_id=cid,
        )


@router.get("/auth/google/callback")
def google_oauth_callback_short_path(
    code: str = Query(default=""),
    state: str = Query(default=""),
) -> RedirectResponse:
    """Shared callback that routes GA4/GSC/GTM/Google Ads by stored OAuth flow state.

    Nothing here is allowed to escape as an unhandled exception. By the time the
    browser arrives the user has already approved at Google, so a stack trace
    rendered as "Internal Server Error" strands them on a dead page with no way
    back and nothing to report — and on the desktop that page is a browser tab
    outside the app entirely.
    """
    try:
        return _google_oauth_callback_short_path(code=code, state=state)
    except HTTPException:
        raise
    except Exception:
        logger.exception("Unhandled error in the connector OAuth callback")
        return _connector_failure(
            CONNECT_ERROR_SERVER, 500, "Connecting failed.", desktop=get_configs().duct_local
        )


def _google_oauth_callback_short_path(*, code: str, state: str) -> RedirectResponse:
    assumed_desktop = get_configs().duct_local
    if not code:
        return _connector_failure(
            CONNECT_ERROR_EXPIRED, 400, "Missing OAuth code.", desktop=assumed_desktop
        )
    if not state:
        return _connector_failure(
            CONNECT_ERROR_EXPIRED, 400, "Invalid or expired OAuth state.", desktop=assumed_desktop
        )
    consumed = consume_state_full(state, GOOGLE_CONNECTOR_FLOWS, OAUTH_STATE_TTL_SECONDS)
    if consumed.flow is None or not consumed.link_user_id:
        return _connector_failure(
            CONNECT_ERROR_EXPIRED, 400, "Invalid or expired OAuth state.", desktop=assumed_desktop
        )
    base_flow, desktop = _split_flow(consumed.flow)
    return _google_connector_callback_with_state(
        connector_id=FLOW_TO_CONNECTOR[base_flow],
        code=code,
        state=state,
        user_id=consumed.link_user_id,
        code_verifier=consumed.code_verifier,
        desktop=desktop,
    )
