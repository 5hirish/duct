"""Apps that ship with Duct: in every project, and updated with Duct (#910).

The registry (``_shipped.SHIPPED``) is generated from ``app/src/shipped-apps/``
by ``app/scripts/build-shipped-apps.mjs``; never edit it. ``ensure_shipped_apps``
makes a project hold what the registry holds, each time the project's apps are
listed (``GET /api/user/apps``):

* **Not there yet**: the app is built by the same checks an agent's app passes
  (``build_app_report``), stored as version 1 of a group whose id is worked
  out from the project and the app's key (``shipped_app_id``), listed as
  Duct's (``SOURCE_DUCT``), and pinned for every member with room.
* **There, and the shipped source or what it may call has changed**: the next
  version is written. The listing, the pins and everything the app kept stay,
  because all three are keyed by the group.
* **There and current**: two reads and nothing else.
* **There, and its newest version is not Duct's**: a member had the agent
  change it, so it is theirs now. It keeps its place and is left alone, here
  and on every later release.

The id is a fact of the project, not a row to look up, so two requests that
both find the app missing write the same version of the same group, and the
table's ``UNIQUE(group_id, version)`` lets one through. The other is caught
here and carries on.

Nothing here may fail the page that lists apps: every error is logged and
the list is served as it was. A shipped app that does not pass the build
checks is a bug in Duct, caught by ``tests/test_shipped_apps.py`` before it
ships, and logged here if it ever is not.

Whose it is: nobody's. The artifact has no author and its ``agent_type`` is
``SHIPPED_AGENT_TYPE``; the activity row says Duct added it on its own; project
memory is not told, and the week's work leaves it out
(``agents/content/feed.duct_items``), because an app every project has is
nothing this project did.
"""

from __future__ import annotations

import logging
from collections.abc import Mapping
from typing import Any
from uuid import UUID, uuid5

from sqlalchemy.exc import IntegrityError
from sqlmodel import Session

from models.apps import SOURCE_DUCT
from models.artifact import Artifact
from models.project import Project
from service.app_host._shipped import SHIPPED
from utils.dates import utcnow

logger = logging.getLogger(__name__)

# The namespace every shipped app's id is derived in. Fixed for good: change
# it and every project gets a second copy of every app, with none of what the
# first one kept.
SHIPPED_NAMESPACE = UUID("34bdcefd-bd0e-5f94-903f-7e947f760500")
# What an artifact's ``agent_type`` says when no agent wrote it and Duct did.
SHIPPED_AGENT_TYPE = "duct"
# What of a stored manifest must equal the shipped one for a version to be
# current. Not the whole manifest: its ``version`` is the runtime's, and a
# runtime bump alone is no reason to write every project a new version.
_COMPARED = ("title", "description", "display", "capabilities")


def shipped_app_id(project_id: UUID, key: str) -> UUID:
    """The id (an artifact group) of the shipped app ``key`` in a project."""
    return uuid5(SHIPPED_NAMESPACE, f"{project_id}:{key}")


def shipped_key_of(project_id: UUID, app_id: UUID) -> str:
    """The key of the shipped app that ``app_id`` is in this project, or ""
    for an app somebody made. An id is worked out, never stored, so this is
    arithmetic over the registry and reads nothing."""
    return next((key for key in SHIPPED if shipped_app_id(project_id, key) == app_id), "")


def _title(entry: Mapping[str, Any]) -> str:
    return str((entry.get("run") or {}).get("title") or entry["title"])


def _current(meta: Any, entry: Mapping[str, Any]) -> bool:
    """Whether a stored version is the shipped app: the same source, and the
    same words and reach in its manifest. Compared against the manifest the
    build writes (``build_manifest``), so what is stored and what is wanted
    are shaped by one function and cannot differ by spelling."""
    from agents.artifacts.app import build_manifest
    from agents.artifacts.runtime import RUNTIME_ARTIFACT_ID, RUNTIME_VERSION

    if not isinstance(meta, dict):
        return False
    app, stored = entry["app"], meta.get("manifest")
    if meta.get("app") != {"entry": app["entry"], "files": dict(app["files"])} or not isinstance(stored, dict):
        return False
    wanted = build_manifest(RUNTIME_ARTIFACT_ID, RUNTIME_VERSION, _title(entry), entry.get("manifest"), app["entry"])
    return all(stored.get(part) == wanted.get(part) for part in _COMPARED)


def _build(entry: Mapping[str, Any]) -> dict | None:
    """The shipped app as it is stored, or None (logged) when it cannot be."""
    from agents.artifacts.runtime import build_app_report

    today = utcnow().date().isoformat()
    # The app holds no figures of its own: its run is its name and one line,
    # and its window is the day this version reached the project.
    run = {**(entry.get("run") or {}), "window": {"from": today, "to": today}}
    built, problems = build_app_report(entry["title"], entry["app"], run, manifest=entry.get("manifest"), story=False)
    if built is None:
        logger.error("shipped app %s does not pass the build checks: %s", entry.get("key"), "; ".join(problems))
        return None
    if not _current(built, entry):
        # Writing it would not make the next check pass, and every listing
        # after would write another version.
        logger.error("shipped app %s is stored in a different shape than it ships in; not written", entry.get("key"))
        return None
    return built


def _ensure(session: Session, project_id: UUID, entry: Mapping[str, Any]) -> None:
    from service.apps import is_listed, list_app, pin_for_members
    from service.artifact_store import SHIPPED_META, latest_of_group, store_designed_report

    app_id = shipped_app_id(project_id, entry["key"])
    head: Artifact | None = latest_of_group(session, app_id)
    # A newest version that is not marked as Duct's release was written by
    # somebody else (a member had the agent change the app). It is theirs: it
    # stops following Duct, and is never written over. The mark is on the
    # version, because a new version inherits its group's ``agent_type``.
    theirs = head is not None and not (head.meta or {}).get(SHIPPED_META)
    if not theirs and (head is None or not _current(head.meta, entry)):
        if (built := _build(entry)) is None:
            return
        try:
            store_designed_report(
                session, project_id=project_id, user_id=None, agent_type=SHIPPED_AGENT_TYPE,
                title=entry["title"], built=built, head=head, group_id=app_id, shipped=True,
            )
        except IntegrityError:
            # Another request wrote this version a moment ago: it is there.
            session.rollback()
    if is_listed(session, project_id, app_id):
        return
    try:
        # Added to the session and written by list_app's own commit, so the
        # listing and the pins land together.
        pin_for_members(session, project_id, app_id)
        list_app(session, project_id, app_id, source=SOURCE_DUCT, icon=str(entry.get("icon") or ""))
    except IntegrityError:
        # Listed by another request between the read and the write.
        session.rollback()


def ensure_shipped_apps(
    session: Session, project: Project, *, registry: Mapping[str, Mapping[str, Any]] | None = None,
) -> None:
    """Make ``project`` hold every app Duct ships, at its shipped version.

    Safe to call on every listing: nothing is written when nothing changed,
    a second caller at the same moment is absorbed, and no error leaves here.
    ``registry`` stands in for ``_shipped.SHIPPED`` in a test.
    """
    project_id = project.id
    for key, entry in (SHIPPED if registry is None else registry).items():
        try:
            _ensure(session, project_id, entry)
        except Exception:  # noqa: BLE001 - the page that lists apps is served whatever happens here
            logger.exception("shipped app %s could not be added to project %s", key, project_id)
            session.rollback()


__all__ = ["SHIPPED_AGENT_TYPE", "SHIPPED_NAMESPACE", "ensure_shipped_apps", "shipped_app_id", "shipped_key_of"]
