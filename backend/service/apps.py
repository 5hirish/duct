"""What is under Apps in a project, and what each person pinned there (#915).

Apps have their own place in the sidebar. This module owns the two facts it
draws from (``models/apps.py``):

* **Listed.** An app is under Apps once ``list_app`` wrote its row, and only
  while the newest version of its artifact is still an app. Nothing else puts
  one there: an app the agent just built stays on its board until Duct ships
  it (``service/app_host/shipped.py``) or a member publishes it.
* **Pinned.** A person keeps up to ``MAX_PINNED_APPS`` of a project's listed
  apps in their sidebar, in the order they chose. ``set_pinned_apps`` replaces
  the whole list at once, so a second tab still showing the old one cannot
  add a pin past the cap: the cap is checked against the list that is stored,
  never against the one a tab remembers.

What a card carries is named field by field (``_card``). An app's row holds
its whole source in ``meta``, and the page that lists apps has no use for it.
A card says which app Duct ships it is (``shipped``: the key, "" for one a
member made), so the page finds "this project's SEO audit" by that and never
by a title, which a person can change.

Who may read or write is the route's question (``routes/apps.py``); every
function here trusts the project and the person it is given.
"""

from __future__ import annotations

from collections.abc import Collection, Iterable
from uuid import UUID

from sqlalchemy import and_, delete, func, select
from sqlmodel import Session

from models.apps import APP_SOURCES, SOURCE_DUCT, AppListing, AppPin
from models.artifact import Artifact
from models.membership import ProjectMember
from models.project import Project
from service.app_host.shipped import shipped_key_of
from service.app_versions import STATE_ON, Own, changed_card, owns_of, version_row
from service.artifact_store import ArtifactType, artifact_type

#: How many apps one person pins on one project: each pin is a row of its own
#: in the sidebar, and five was the call made with the section (#915). Sent
#: to the app as ``max_pins``, which reads it from there and never spells the
#: number itself.
MAX_PINNED_APPS = 5

#: The icons a listing may name, as lucide spells them today. The app draws
#: only the names it imports (``app/src/lib/appPins.js``, whose test reads
#: this line and fails when the two differ), so one outside this list would
#: be a listing with no picture, and ``list_app`` refuses it; ``""`` is the
#: default icon.
APP_ICONS = frozenset({"lightbulb", "calculator", "chart-pie", "search", "hash", "chart-column", "app-window", "calendar-days", "send"})

# Why a pin list was refused. The strings cross the wire as ``detail.reason``
# and the app chooses its words by them, so add one, never change one.
TOO_MANY_PINS = "too_many_pins"
UNKNOWN_APP = "unknown_app"

# What ``artifact_type`` calls an app (it has no named constant of its own).
_APP: ArtifactType = "app"


class PinsRefused(Exception):
    """A pin list that was not stored, as a reason the route answers with."""

    def __init__(self, reason: str, message: str) -> None:
        super().__init__(message)
        self.reason = reason


def list_app(
    db: Session, project_id: UUID, app_id: UUID, *, source: str, icon: str = "", created_by: UUID | None = None
) -> AppListing:
    """Put an app under Apps: the one write that does, for an app Duct ships
    (#910) and, with #916, for one a member publishes.

    Calling it again for the same app changes how it is listed (``source``,
    ``icon``) and never adds a second row. ``app_id`` is the artifact's group
    id. Whether that group is an app is read when the page is drawn
    (``listed_apps``), not here, so a listing outlives a version that is not
    one without showing it.
    """
    if source not in APP_SOURCES:
        raise ValueError(f"Unknown app source {source!r}; one of {sorted(APP_SOURCES)}.")
    if icon and icon not in APP_ICONS:
        raise ValueError(f"Unknown app icon {icon!r}; one of {sorted(APP_ICONS)}, or empty for the default.")
    listing = db.execute(
        select(AppListing).where(AppListing.project_id == project_id, AppListing.app_id == app_id)
    ).scalars().first()
    if listing is None:
        listing = AppListing(project_id=project_id, app_id=app_id, source=source, icon=icon, created_by=created_by)
    else:
        listing.source, listing.icon = source, icon
    db.add(listing)
    db.commit()
    db.refresh(listing)
    return listing


def is_listed(db: Session, project_id: UUID, app_id: UUID) -> bool:
    """Whether ``list_app`` has written this app's row. One indexed read, for
    a caller that only needs the answer (the page's read is ``listed_apps``)."""
    found = db.execute(
        select(AppListing.id).where(AppListing.project_id == project_id, AppListing.app_id == app_id)
    ).first()
    return found is not None


def pin_for_members(db: Session, project_id: UUID, app_id: UUID) -> int:
    """Pin an app, after the pins they already have, for every member of the
    project with room under ``MAX_PINNED_APPS``, and say for how many.

    For an app Duct ships, once, when it is first listed: a member who then
    unpins it is never given it back, and one who joins later pins it
    themselves. Commits nothing, so the caller's ``list_app`` writes the
    listing and the pins together or not at all.
    """
    members = db.execute(select(ProjectMember.user_id).where(ProjectMember.project_id == project_id)).scalars().all()
    held = {
        user_id: (count, last)
        for user_id, count, last in db.execute(
            select(AppPin.user_id, func.count(AppPin.id), func.max(AppPin.position))
            .where(AppPin.project_id == project_id)
            .group_by(AppPin.user_id)
        )
    }
    has_it = set(
        db.execute(select(AppPin.user_id).where(AppPin.project_id == project_id, AppPin.app_id == app_id)).scalars()
    )
    pinned = 0
    for user_id in members:
        count, last = held.get(user_id, (0, -1))
        if user_id in has_it or count >= MAX_PINNED_APPS:
            continue
        db.add(AppPin(project_id=project_id, user_id=user_id, app_id=app_id, position=last + 1))
        pinned += 1
    return pinned


def _listed(
    db: Session, project_id: UUID, *, only: Collection[UUID] | None = None
) -> list[tuple[AppListing, Artifact]]:
    """Each listing of the project beside the newest version of its app, for
    the ones that are still apps; ``only`` narrows it to some app ids.

    Only the newest row of each group is loaded: every version of an app
    carries its whole source, and the sidebar asks on every page.
    """
    if only is not None and not only:
        return []
    stmt = select(AppListing).where(AppListing.project_id == project_id)
    if only is not None:
        stmt = stmt.where(AppListing.app_id.in_(only))
    listings = {listing.app_id: listing for listing in db.execute(stmt).scalars()}
    if not listings:
        return []
    # The project is named again here, so a listing can never show a group
    # that belongs to another project.
    newest = (
        select(Artifact.group_id, func.max(Artifact.version).label("version"))
        .where(Artifact.project_id == project_id, Artifact.group_id.in_(list(listings)))
        .group_by(Artifact.group_id)
        .subquery()
    )
    rows = db.execute(
        select(Artifact).join(
            newest, and_(Artifact.group_id == newest.c.group_id, Artifact.version == newest.c.version)
        )
    ).scalars()
    return [(listings[row.group_id], row) for row in rows if artifact_type(row) == _APP]


def listed_app(db: Session, project_id: UUID, app_id: UUID) -> tuple[AppListing, Artifact] | None:
    """One app of the project's list beside its newest version, or None for an
    id the project does not list or that is no longer an app."""
    return next(iter(_listed(db, project_id, only=[app_id])), None)


def _description(row: Artifact) -> str:
    """The one line under an app's name: what its manifest says it does."""
    manifest = (row.meta or {}).get("manifest")
    description = manifest.get("description") if isinstance(manifest, dict) else None
    return description if isinstance(description, str) else ""


def _card(listing: AppListing, row: Artifact, own: Own | None = None, mine: Artifact | None = None) -> dict:
    """One app as the person asking is served it. ``own`` is their version of
    it, if they ever had one written (``service/app_versions.py``), and
    ``mine`` that version's row while it is in the app's place: the card then
    names it, under the app's own id, name and place."""
    drawn = mine or row
    return {
        "app_id": str(listing.app_id),
        "artifact_id": str(drawn.id),
        "title": row.title,
        "description": _description(row),
        "source": listing.source,
        # The key the app ships under ("daily-brief"), or "" for a member's own.
        "shipped": shipped_key_of(listing.project_id, listing.app_id),
        "icon": listing.icon,
        "version": row.version,
        # A version is never rewritten, so the newest one's birth is when the
        # app last changed.
        "updated_at": drawn.created_at.isoformat(),
        # Their own version of it: on, undone or waiting for a yes. None for
        # an app they see as everyone does and always have.
        "changed": changed_card(own, row.version) if own is not None else None,
    }


def _cards(db: Session, project_id: UUID, user_id: UUID | None, only: Collection[UUID] | None = None) -> list[dict]:
    owns = owns_of(db, project_id, user_id) if user_id is not None else {}
    cards = []
    for listing, row in _listed(db, project_id, only=only):
        own = owns.get(listing.app_id)
        mine = version_row(db, project_id, listing.app_id, user_id, own) if own is not None and user_id is not None else None
        if own is not None and mine is None:
            own = None  # a state row that names no version of theirs says nothing
        cards.append(_card(listing, row, own, mine if own is not None and own.state == STATE_ON else None))
    return cards


def listed_apps(db: Session, project_id: UUID, user_id: UUID | None = None) -> list[dict]:
    """The project's apps as the Apps page draws them for ``user_id``: the
    ones Duct ships first, then by name (and by id under one name, so two apps
    called the same never trade places between two loads). An app that person
    changed for themselves is listed once, in its place, as theirs."""
    cards = _cards(db, project_id, user_id)
    return sorted(cards, key=lambda card: (card["source"] != SOURCE_DUCT, card["title"].casefold(), card["app_id"]))


def app_card(db: Session, project_id: UUID, app_id: UUID, user_id: UUID) -> dict | None:
    """One listed app as ``user_id`` is served it, or None for one the
    project does not list."""
    return next(iter(_cards(db, project_id, user_id, only=[app_id])), None)


def pinned_apps(db: Session, project_id: UUID, user_id: UUID) -> list[UUID]:
    """The app ids this person pinned on this project, in their order.

    Only the ones still under Apps: a pin whose app is no longer listed
    stays stored but is left out, and is dropped by the next list the person
    saves.
    """
    pinned = list(
        db.execute(
            select(AppPin.app_id)
            .where(AppPin.project_id == project_id, AppPin.user_id == user_id)
            .order_by(AppPin.position)
        ).scalars()
    )
    if not pinned:
        return []
    listed = {listing.app_id for listing, _ in _listed(db, project_id, only=pinned)}
    return [app_id for app_id in pinned if app_id in listed]


def set_pinned_apps(db: Session, project_id: UUID, user_id: UUID, app_ids: Iterable[UUID]) -> list[UUID]:
    """Replace this person's pins on this project with ``app_ids``, in that
    order, and return what was stored. An id given twice counts once.

    Raises ``PinsRefused`` for more than ``MAX_PINNED_APPS`` and for an id
    that is not one of this project's listed apps, having written nothing.
    """
    wanted = list(dict.fromkeys(app_ids))
    if len(wanted) > MAX_PINNED_APPS:
        raise PinsRefused(TOO_MANY_PINS, f"You can pin up to {MAX_PINNED_APPS} apps. Unpin one to pin another.")
    listed = {listing.app_id for listing, _ in _listed(db, project_id, only=wanted)}
    if any(app_id not in listed for app_id in wanted):
        raise PinsRefused(UNKNOWN_APP, "That app is no longer under Apps.")
    # Two saves from one person arriving together would each clear the list
    # they can see and add their own, leaving both. The project row is held
    # for the rest of the transaction so the second waits for the first (the
    # lock ``service/project_writes.py`` takes; nothing on SQLite, which
    # writes one at a time anyway).
    db.execute(select(Project.id).where(Project.id == project_id).with_for_update())
    # A statement, not ``db.delete`` on each row: a flush writes its inserts
    # before its deletes, and an app kept in the list would then collide with
    # its own old pin.
    db.execute(delete(AppPin).where(AppPin.project_id == project_id, AppPin.user_id == user_id))
    db.add_all(
        AppPin(project_id=project_id, user_id=user_id, app_id=app_id, position=position)
        for position, app_id in enumerate(wanted)
    )
    db.commit()
    return wanted


def delete_for_app(db: Session, app_id: UUID) -> None:
    """A deleted app leaves Apps and every sidebar it was pinned in
    (``delete_artifact_group``). The caller commits."""
    db.execute(delete(AppListing).where(AppListing.app_id == app_id))
    db.execute(delete(AppPin).where(AppPin.app_id == app_id))
