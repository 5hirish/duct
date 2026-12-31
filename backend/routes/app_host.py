"""The host's half of an app's bridge: ``POST /api/user/apps/{artifact_id}/call``.

An app the agent built runs in a frame with no network. When it calls a tool
(MCP Apps ``tools/call`` over postMessage), the app's page forwards the call
here (``app/src/lib/appHost.js``), and this runs it for the signed-in member on
the project the app belongs to (``service/app_host/tools.py``).

* **Membership, read off the row**: the artifact's own project, never one the
  request names; a stranger, a made-up id and something that is not an app
  all get the same 404 (``service.membership``).
* **What the app declared** at build is read from the version being drawn
  (``meta.manifest.capabilities``), so an older version keeps what it was
  allowed and a newer one asks again.
* **Limits**: every call counts against one window per member and one per
  address (a guest is a user anyone can mint); each tool has its own beside
  them (``tools.py``), and a body past ``MAX_BODY_BYTES`` is refused unread.

Answers ``CallToolResult``: a refused or failed call is a 200 with
``isError``, as an MCP tool's failure is, so the frame can show it. HTTP
errors are for the host: 404, 413, 429.

``/grants`` is the member's own yes or no to each thing an app uses: a tool
on one of their MCP servers, which waits for the yes, and Duct's reads, which
they can turn off. Given from the prompt or the list the host draws beside
the frame, never by the app, which has no way to this route. Each change is
an ``activity_logs`` row (``app.access_allowed``, ``app.access_refused``).
"""

from __future__ import annotations

import json
import logging
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlmodel import Session
from starlette.status import HTTP_404_NOT_FOUND, HTTP_413_CONTENT_TOO_LARGE, HTTP_422_UNPROCESSABLE_CONTENT

from db.session import get_session
from models.artifact import Artifact
from models.auth import User
from service.app_host.store import StorageRefused
from service.app_host.tools import AppCall, access_of, answer_permission, declared, refused, run_call
from service.app_versions import owner_of
from service.auth import get_current_user, get_user_provider_keys
from service.membership import get_project_for_user
from service.ratelimit import RateLimit, client_address

logger = logging.getLogger(__name__)

router = APIRouter(tags=["apps"])

#: A storage value is at most 256 KB; a call's whole body a little more.
MAX_BODY_BYTES = 300_000
# An open app may call often (a slider, a search box); a loop calls far more.
_CALLS_BY_USER = RateLimit(limit=120, window_seconds=60.0)
_CALLS_BY_ADDRESS = RateLimit(limit=240, window_seconds=60.0)

NOT_FOUND = "App not found"


class CallBody(BaseModel):
    name: str = Field(max_length=140)
    arguments: dict[str, Any] = Field(default_factory=dict)


def _app_for_member(session: Session, user: User, artifact_id: UUID) -> tuple[Artifact, Any]:
    """The app and its project, or the one 404 for every reason it is not
    the caller's to call."""
    row = session.get(Artifact, artifact_id)
    if row is None:
        raise HTTPException(status_code=HTTP_404_NOT_FOUND, detail=NOT_FOUND)
    project = get_project_for_user(row.project_id, user, session)
    meta = row.meta or {}
    manifest = meta.get("manifest")
    if not (isinstance(meta.get("app"), dict) and isinstance(manifest, dict) and (manifest.get("app") or {}).get("kind") == "react"):
        raise HTTPException(status_code=HTTP_404_NOT_FOUND, detail=NOT_FOUND)
    # One member's own version of an app (#982) runs under the answers that
    # member gave the app, so it is theirs alone to call.
    if owner_of(row) not in (None, user.id):
        raise HTTPException(status_code=HTTP_404_NOT_FOUND, detail=NOT_FOUND)
    return row, project


@router.post("/{artifact_id}/call")
def call_app_tool(
    artifact_id: UUID,
    body: CallBody,
    request: Request,
    user: User = Depends(get_current_user),
    user_keys: dict = Depends(get_user_provider_keys),
    session: Session = Depends(get_session),
) -> dict:
    """Run one tool the app declared, as this member, on the app's project.
    ``user_keys`` are the caller's own AI keys from the request, which the one
    tool that calls a model spends (``post_ideas``)."""
    _CALLS_BY_USER.enforce(str(user.id), "Too many calls from your apps; wait a moment.")
    _CALLS_BY_ADDRESS.enforce(client_address(request), "Too many calls from this address; wait a moment.")
    if len(json.dumps(body.arguments, default=str)) > MAX_BODY_BYTES:
        raise HTTPException(status_code=HTTP_413_CONTENT_TOO_LARGE, detail="A call is at most 300 KB.")
    ctx = _ctx(session, user, artifact_id, provider_keys=user_keys)
    try:
        return run_call(ctx, body.name, body.arguments)
    except HTTPException:
        raise
    except Exception:  # noqa: BLE001 — an app sees a failed call, never a stack
        logger.exception("app call %s failed", body.name)
        session.rollback()
        return refused("internal", "That call failed on Duct's side.")


class GrantBody(BaseModel):
    #: One of ``catalogue.permission_of``'s answers for a tool the app declared.
    permission: str = Field(max_length=120)
    allowed: bool


def _ctx(session: Session, user: User, artifact_id: UUID, *, provider_keys: dict | None = None) -> AppCall:
    row, project = _app_for_member(session, user, artifact_id)
    tools, entities = declared(row.meta.get("manifest"))
    return AppCall(
        session=session, user=user, project=project, app=row, tools=tools, entities=entities,
        provider_keys=provider_keys or {},
    )


@router.get("/{artifact_id}/grants")
def list_grants(artifact_id: UUID, user: User = Depends(get_current_user), session: Session = Depends(get_session)) -> dict:
    """What you allowed this app and turned off, and your servers it uses."""
    return access_of(_ctx(session, user, artifact_id))


@router.put("/{artifact_id}/grants")
def set_grant(body: GrantBody, artifact_id: UUID, user: User = Depends(get_current_user), session: Session = Depends(get_session)) -> dict:
    """Your yes or no to one thing this app uses: only what it declared."""
    ctx = _ctx(session, user, artifact_id)
    try:
        answer_permission(ctx, body.permission, body.allowed)
    except StorageRefused as exc:
        raise HTTPException(status_code=HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc))
    return access_of(ctx)
