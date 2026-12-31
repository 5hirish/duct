"""The Apps section: ``GET /api/user/apps`` and ``PUT /api/user/apps/pins`` (#915),
and ``GET /api/user/apps/{app_id}/chat`` (#981).

What a project has under Apps and what the caller pinned there
(``service/apps.py``), and which conversation the caller carries on beside one
app (``service/app_chat.py``). Every route names its project in the query and
is membership-checked through ``get_project_for_user``, so a non-member and a
made-up project id read alike (404).

Mounted at the same prefix as the app host (``routes/app_host.py``), ahead of
it and in a module of its own: that one is an app's bridge to its host, with
its limits; this is a page listing apps. The paths cannot meet today (the
host's all sit under ``/{artifact_id}/…``), and being first keeps ``/pins``
this module's if the host ever answers ``/{artifact_id}`` itself.

A refused pin list is a 422 whose ``detail.reason`` is a code the app reads
(``too_many_pins``, ``unknown_app``); the message beside it is for a person.

Listing is also where a project catches up with the apps Duct ships
(``service/app_host/shipped.py``, #910): a new one is added and a changed one
gets its next version before the list is read. Nothing is written when
nothing changed, and a failure there never fails the list.
"""

from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlmodel import Session
from starlette.status import HTTP_422_UNPROCESSABLE_CONTENT

from db.session import get_session
from models.auth import User
from service.app_chat import chat_beside
from service.app_host.shipped import ensure_shipped_apps
from service.apps import (
    MAX_PINNED_APPS, TOO_MANY_PINS, PinsRefused, is_listed, listed_apps, pinned_apps, set_pinned_apps,
)
from service.auth import get_current_user
from service.membership import get_project_for_user, member_count

router = APIRouter(tags=["apps"])

#: A bound on the body, far past the cap on pins: a list a little too long is
#: refused with its reason by ``set_pinned_apps``; one this long is no app's.
PINS_BODY_MAX_IDS = 100


class PinsBody(BaseModel):
    #: The caller's whole list, in the order the sidebar shows it.
    app_ids: list[UUID] = Field(max_length=PINS_BODY_MAX_IDS)


def _ids(app_ids: list[UUID]) -> list[str]:
    return [str(app_id) for app_id in app_ids]


@router.get("")
def list_apps(
    project_id: UUID,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> dict:
    """The project's listed apps, the caller's pins, and the two numbers the
    page words itself with: how many may be pinned, how many people can open
    an app."""
    project = get_project_for_user(project_id, user, session)
    ensure_shipped_apps(session, project)
    return {
        "apps": listed_apps(session, project.id),
        "pins": _ids(pinned_apps(session, project.id, user.id)),
        "max_pins": MAX_PINNED_APPS,
        "members": member_count(project.id, session),
    }


@router.put("/pins")
def set_pins(
    project_id: UUID,
    body: PinsBody,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> dict:
    """Replace the caller's pins on this project with the list sent."""
    project = get_project_for_user(project_id, user, session)
    try:
        pins = set_pinned_apps(session, project.id, user.id, body.app_ids)
    except PinsRefused as exc:
        detail: dict[str, str | int] = {"reason": exc.reason, "message": str(exc)}
        if exc.reason == TOO_MANY_PINS:
            detail["max_pins"] = MAX_PINNED_APPS
        raise HTTPException(status_code=HTTP_422_UNPROCESSABLE_CONTENT, detail=detail)
    return {"pins": _ids(pins)}


@router.get("/{app_id}/chat")
def chat_beside_app(
    app_id: UUID,
    project_id: UUID,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> dict:
    """The conversation the caller carries on beside this app, or none yet.

    Theirs alone: another member who opens the same app is answered with their
    own, or with none. An app the project does not list is a 404, as its page
    is. Reading this starts nothing and costs nothing."""
    project = get_project_for_user(project_id, user, session)
    if not is_listed(session, project.id, app_id):
        raise HTTPException(status_code=404, detail="App not found")
    found = chat_beside(session, project.id, app_id, user.id)
    return {"conversation_id": str(found) if found else None}
