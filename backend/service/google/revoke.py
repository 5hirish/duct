"""Hand a Google grant back when Duct stops using it.

Disconnect used to delete only Duct's copy of the refresh token. Google kept
the grant, so the person's Google Account still listed Duct with every
permission, and a reconnect skipped the consent screen ("Duct already has some
access") instead of asking again.

Google cannot take back part of a grant. Revoking any token removes every
scope the person granted the Cloud project, for every client in it (web and
desktop), and with it every other Google connector's token. So the caller
revokes only when the row it deleted held the person's last Google token
(``routes/user_connectors.delete_connector``).

Best effort: Duct has already forgotten the token, so a failure here is
logged, never raised. The person can still remove Duct at
myaccount.google.com/connections.
"""

from __future__ import annotations

import logging

import httpx

logger = logging.getLogger(__name__)

REVOKE_URL = "https://oauth2.googleapis.com/revoke"
_TIMEOUT_SECONDS = 5.0


def revoke_grant(token: str) -> bool:
    """Ask Google to revoke ``token`` and the grant behind it.

    True when the grant is gone, including a token Google no longer knows
    (``invalid_token``: revoked already, by the person or an earlier call).
    """
    if not token:
        return False
    try:
        resp = httpx.post(REVOKE_URL, data={"token": token}, timeout=_TIMEOUT_SECONDS)
    except httpx.HTTPError as exc:
        logger.warning("Google revoke did not complete: %s", type(exc).__name__)
        return False
    if resp.status_code == 200:
        return True
    if resp.status_code == 400 and "invalid_token" in resp.text:
        return True
    logger.warning("Google revoke refused: HTTP %s", resp.status_code)
    return False
