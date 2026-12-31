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
from starlette.status import HTTP_409_CONFLICT, HTTP_422_UNPROCESSABLE_CONTENT

from db.session import get_session
from models.auth import User
from service.app_chat import chat_beside
from service.app_host.shipped import ensure_shipped_apps
from service.app_versions import answer_access, did_not_work, keep_mine, own_of, undo
from service.apps import (
    MAX_PINNED_APPS, TOO_MANY_PINS, PinsRefused, app_card, is_listed, listed_app, listed_apps, pinned_apps,
    set_pinned_apps,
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
        "apps": listed_apps(session, project.id, user.id),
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


#: What a person may do to their own version of an app, from the app's page.
#: Bringing an undone change back is asked of Duct in the chat (ChangeApp),
#: where they said what they wanted in the first place.
VERSION_ACTIONS = ("undo", "allow", "refuse", "keep", "broken")
#: The answers that are about one version, and so name the one the page held.
_NAMES_A_VERSION = ("allow", "broken")


class VersionBody(BaseModel):
    action: str = Field(max_length=16)
    #: The version the page showed when they answered. Required for "allow"
    #: and "broken": an answer is to what they were shown, never to one
    #: written since.
    artifact_id: UUID | None = None
    #: With "broken": what the version reported as it failed.
    detail: str = Field("", max_length=300)


@router.put("/{app_id}/version")
def answer_for_own_version(
    app_id: UUID,
    project_id: UUID,
    body: VersionBody,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> dict:
    """The caller's answer about their own version of this app (#982,
    ``service/app_versions.py``): ``undo`` it, ``allow`` or ``refuse`` what a
    waiting one uses on top of the app, ``keep`` theirs once told the app
    has a newer version, or say it is ``broken``: their page drew it, it
    failed, and the app as made drew in its place. Theirs alone: nothing here
    touches the app as others see it, or anything it reads. Answers the app
    as they are served it now.
    """
    project = get_project_for_user(project_id, user, session)
    found = listed_app(session, project.id, app_id)
    if found is None:
        raise HTTPException(status_code=404, detail="App not found")
    if body.action not in VERSION_ACTIONS:
        raise HTTPException(status_code=HTTP_422_UNPROCESSABLE_CONTENT, detail=f"action is one of: {', '.join(VERSION_ACTIONS)}")
    if body.action == "undo":
        undo(session, project.id, app_id, user.id)
    elif body.action == "keep":
        keep_mine(session, project.id, app_id, user.id, found[1].version)
    else:
        own = own_of(session, project.id, app_id, user.id)
        if body.action in _NAMES_A_VERSION and (own is None or body.artifact_id is None or str(body.artifact_id) != own.artifact_id):
            raise HTTPException(status_code=HTTP_409_CONFLICT, detail="That version changed since you were asked. Look again.")
        if body.action == "broken":
            did_not_work(session, project.id, app_id, user.id, why=body.detail)
        else:
            answer_access(session, project.id, app_id, user.id, allowed=body.action == "allow")
    return {"app": app_card(session, project.id, app_id, user.id)}
