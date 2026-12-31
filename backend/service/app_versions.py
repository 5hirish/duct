"""A member's own version of an app (#982).

An app under Apps can be made to work differently by the person using it:
they say what should change in the chat beside it, say yes to a card, and the
canvas agent rewrites it. The result takes the app's place **for that person
alone**. There is still one app in their sidebar, at the same address, with the
same pin; everyone else sees it as it was made, and Undo gives them that back.

Three facts, each in a store that already existed:

* **The version itself** is an artifact like any app the agent builds, in a
  group of its own (``own_group_id``: worked out from the app and the member,
  so two writers of a first version meet at ``UNIQUE(group_id, version)``).
  Never a version of the app's own group: the newest version of that group is
  what every member is served and what Duct's releases follow
  (``service/app_host/shipped.py``). Each row says whose it is and what it
  stands in for (``OWN_META``), written here and by no model.
* **Which one a member sees now** is one ``app_store_entries`` row
  (``kind = "own"``, ``key = <user id>``), beside the grants that member gave
  the same app: on, off (undone, and kept), or waiting for a yes to something
  the new version uses that the app did not. It also holds the version of
  theirs that came before (``Own.before``, one step and no further): that one
  stays in the app's place while a newer one waits, and comes back when the
  newer one is refused or fails as drawn. A second change never costs them
  the first.
* **That it happened** is an ``activity_logs`` row (``app.changed``,
  ``app.change_undone``, ``app.change_brought_back``,
  ``app.change_did_not_work``) and a product event naming the app by its
  shipped key and carrying no words.

A version passes the checks every app passes before it is stored
(``agents/artifacts/app.py``), so one that does not build never takes the
app's place. One that builds and then fails as drawn is the page's to catch:
it shows the app as made, makes sure that one draws, and says so here
(``did_not_work``). The member gets the app back and a line that says why.

What a member's version may reach is what the app it stands in for may reach,
under the same answers: the host keys storage and grants by ``app_of`` (the
app), never by the version's own group. Anything it uses on top waits for a
yes of its own (``new_uses``), and until then the member keeps the app as it
was.

Who may read or write is the route's question (``routes/apps.py``) and the
tool's (``agents/insights/app_change_tools.py``); every function here trusts
the project and the person it is given.
"""

from __future__ import annotations

import json
import logging
from collections.abc import Collection
from dataclasses import asdict, dataclass, replace
from typing import Any
from uuid import UUID, uuid5

from sqlalchemy import select
from sqlmodel import Session

from models.app_store import KIND_OWN, AppStoreEntry
from models.artifact import Artifact
from service.app_host.catalogue import USES_DATA, permission_of
from utils.dates import utcnow

logger = logging.getLogger(__name__)

# The namespace a member's group id is derived in. Fixed for good: change it
# and every changed app goes back to how it was made, with the change lost.
OWN_NAMESPACE = UUID("4673d14f-8505-57ab-8262-d018ccd0aefb")
#: On every version a member had written: ``{"app_id", "user_id",
#: "from_version", "uses", "entities"}``. ``uses`` is what it reaches that the
#: app did not, and ``entities`` the connected data it reads that the app did
#: not, by name: a yes to data is a yes to the sources it was asked for.
OWN_META = "own_version"

# What a member sees in the app's place. The strings cross the wire (the app's
# page reads ``changed.state``), so add one, never change one.
STATE_ON = "on"
STATE_OFF = "off"
STATE_WAITING = "waiting"
_STATES = frozenset({STATE_ON, STATE_OFF, STATE_WAITING})

#: What a change is said to be, in the member's own words through the agent:
#: at most this many lines of this many characters, kept as text.
WHAT_MAX_LINES = 3
WHAT_MAX_CHARS = 160

ACTION_CHANGED = "app.changed"
ACTION_UNDONE = "app.change_undone"
ACTION_BROUGHT_BACK = "app.change_brought_back"
ACTION_DID_NOT_WORK = "app.change_did_not_work"
EVENT_CHANGED = "app_changed"
EVENT_UNDONE = "app_change_undone"
#: How often a change that built still failed as drawn: the number the
#: ten-change test (#982) measured once, kept counting.
EVENT_DID_NOT_WORK = "app_change_did_not_work"
#: As much of what a failed version reported as is kept, for the member to
#: hand back to Duct. It is the version's own text: data, shown to them alone.
WHY_MAX_CHARS = 200


@dataclass(frozen=True)
class Own:
    """One member's version of one app, as its state row holds it."""

    artifact_id: str
    state: str
    #: What changed, in a few plain lines.
    what: tuple[str, ...] = ()
    #: When it was asked for.
    at: str = ""
    #: The app's own version when it was changed.
    from_version: int = 0
    #: Permissions the new version uses that wait for the member's yes.
    needs: tuple[str, ...] = ()
    #: The app's version at which the member said "keep mine".
    kept_at: int = 0
    #: Off because the member said no to ``needs``, not because they undid it.
    refused: bool = False
    #: The connected data beyond the app's own that the member said yes to,
    #: by entity. A later version that reads another one asks again.
    allowed: tuple[str, ...] = ()
    #: Their newest change failed as drawn on their own page, with what it
    #: reported (``why``) and what it was to do (``failed``). Not their choice,
    #: so the page tells them. With a version of theirs before it they are
    #: back on that one (``on``); with none, on the app as made (``off``).
    broken: bool = False
    why: str = ""
    failed: tuple[str, ...] = ()
    #: Their version that was in the app's place when this one was written,
    #: as an ``Own``'s own fields. See the module's note.
    before: dict | None = None


def own_group_id(app_id: UUID, user_id: UUID) -> UUID:
    """The artifact group that holds ``user_id``'s versions of ``app_id``."""
    return uuid5(OWN_NAMESPACE, f"{app_id}:{user_id}")


def tidy_what(lines: Any) -> tuple[str, ...]:
    """A change's lines as they are kept and shown: text, one line each."""
    if isinstance(lines, str):
        lines = [lines]
    if not isinstance(lines, (list, tuple)):
        return ()
    kept = (" ".join(str(line).split())[:WHAT_MAX_CHARS] for line in lines if isinstance(line, str))
    return tuple(line for line in kept if line)[:WHAT_MAX_LINES]


# -- whose version a row is ---------------------------------------------------------


def _mark(row: Artifact | None) -> dict | None:
    mark = (row.meta or {}).get(OWN_META) if row is not None else None
    return mark if isinstance(mark, dict) else None


def _uuid(value: Any) -> UUID | None:
    try:
        return UUID(str(value))
    except (ValueError, TypeError):
        return None


def app_of(row: Artifact) -> UUID:
    """The app a stored version is, for everything keyed by app: its own
    group, or for a member's version the app it stands in for."""
    mark = _mark(row)
    return (_uuid(mark.get("app_id")) if mark else None) or row.group_id


def owner_of(row: Artifact) -> UUID | None:
    """Whose version this is, or None for the app as everyone sees it."""
    mark = _mark(row)
    return _uuid(mark.get("user_id")) if mark else None


def is_theirs(row: Artifact, user_id: UUID | None) -> bool:
    """Whether ``user_id`` may read or write this row as far as versions go:
    anything that is not a member's own version, and their own. Every path
    that hands out an artifact by id or in a list asks it."""
    return owner_of(row) in (None, user_id)


def uses_beyond_the_app(row: Artifact) -> frozenset[str]:
    """Permissions a member's version uses that the app it stands in for did
    not: each needs that member's yes before a call (``tools.run_call``)."""
    mark = _mark(row) or {}
    return frozenset(use for use in mark.get("uses") or [] if isinstance(use, str))


def entities_beyond_the_app(row: Artifact) -> frozenset[str]:
    """Connected data a member's version reads that the app it stands in for
    did not, by entity: each needs that member's yes, by name."""
    mark = _mark(row) or {}
    return frozenset(entity for entity in mark.get("entities") or [] if isinstance(entity, str))


def new_uses(
    tools: Collection[str], entities: Collection[str], base_tools: Collection[str], base_entities: Collection[str],
) -> tuple[str, ...]:
    """What a changed app reaches that the one before it did not, as the
    permissions a member answers. More connected data is the data permission
    again: a yes to Search Console was never a yes to Analytics."""
    before = {permission_of(tool) for tool in base_tools}
    added = {permission_of(tool) for tool in tools} - before - {""}
    if set(entities) - set(base_entities):
        added.add(USES_DATA)
    return tuple(sorted(added))


def own_mark(
    app_id: UUID, user_id: UUID, from_version: int, uses: Collection[str], entities: Collection[str] = (),
) -> dict:
    """What ``store_designed_report`` writes on a member's version.
    ``entities`` is the connected data it reads that the app did not."""
    return {
        "app_id": str(app_id), "user_id": str(user_id), "from_version": int(from_version),
        "uses": sorted(uses), "entities": sorted(set(entities)),
    }


# -- the state row --------------------------------------------------------------------


def _entry(db: Session, project_id: UUID, app_id: UUID, user_id: UUID) -> AppStoreEntry | None:
    return db.execute(
        select(AppStoreEntry).where(
            AppStoreEntry.project_id == project_id, AppStoreEntry.app_id == app_id,
            AppStoreEntry.kind == KIND_OWN, AppStoreEntry.key == str(user_id),
        )
    ).scalars().first()


def _read(value: bytes | None) -> Own | None:
    try:
        held = json.loads((value or b"").decode("utf-8"))
    except (ValueError, UnicodeDecodeError):
        return None
    return _own(held)


def _own(held: Any, *, inner: bool = False) -> Own | None:
    """An ``Own`` from what a state row holds. ``inner`` is the one kept
    under ``before``: it carries no ``before`` of its own."""
    if not isinstance(held, dict) or held.get("state") not in _STATES or _uuid(held.get("artifact_id")) is None:
        return None
    before = None if inner else _own(held.get("before"), inner=True)
    return Own(
        artifact_id=str(held["artifact_id"]),
        state=held["state"],
        what=tidy_what(held.get("what")),
        at=str(held.get("at") or ""),
        from_version=int(held.get("from_version") or 0),
        needs=tuple(need for need in held.get("needs") or [] if isinstance(need, str)),
        kept_at=int(held.get("kept_at") or 0),
        refused=bool(held.get("refused")),
        allowed=tuple(entity for entity in held.get("allowed") or [] if isinstance(entity, str)),
        broken=bool(held.get("broken")),
        why=str(held.get("why") or "")[:WHY_MAX_CHARS],
        failed=tidy_what(held.get("failed")),
        before=asdict(before) if before is not None else None,
    )


def _step_back(own: Own) -> dict:
    """``own`` as the one kept under a newer version's ``before``: in the
    app's place, with nothing asked of it and nothing behind it."""
    return asdict(replace(own, state=STATE_ON, needs=(), refused=False, broken=False, why="", failed=(), before=None))


def _write(db: Session, project_id: UUID, app_id: UUID, user_id: UUID, own: Own) -> Own:
    data = json.dumps(asdict(own), ensure_ascii=False).encode("utf-8")
    row = _entry(db, project_id, app_id, user_id) or AppStoreEntry(
        project_id=project_id, app_id=app_id, kind=KIND_OWN, key=str(user_id), value=data,
    )
    row.value, row.size_bytes, row.updated_by, row.updated_at = data, len(data), user_id, utcnow()
    db.add(row)
    db.flush()
    return own


def own_of(db: Session, project_id: UUID, app_id: UUID, user_id: UUID) -> Own | None:
    """This member's version of this app, in whatever state, or None."""
    row = _entry(db, project_id, app_id, user_id)
    return _read(row.value) if row is not None else None


def owns_of(db: Session, project_id: UUID, user_id: UUID) -> dict[UUID, Own]:
    """Every app of the project this member has a version of: one read, for
    the page that lists apps."""
    rows = db.execute(
        select(AppStoreEntry.app_id, AppStoreEntry.value).where(
            AppStoreEntry.project_id == project_id, AppStoreEntry.kind == KIND_OWN, AppStoreEntry.key == str(user_id),
        )
    ).all()
    return {app_id: own for app_id, value in rows if (own := _read(value)) is not None}


def version_row(db: Session, project_id: UUID, app_id: UUID, user_id: UUID, own: Own | None) -> Artifact | None:
    """The stored version a state row names, checked to be this member's
    version of this app in this project. A row that names anything else is
    read as no version at all."""
    if own is None:
        return None
    row = db.get(Artifact, UUID(own.artifact_id))
    if row is None or row.project_id != project_id or app_of(row) != app_id or owner_of(row) != user_id:
        return None
    return row


def served(db: Session, project_id: UUID, app_id: UUID, user_id: UUID, own: Own | None) -> Artifact | None:
    """The version of theirs ``own`` puts in the app's place: itself when it
    is on, the one before it while it waits for their yes, else none."""
    if own is None:
        return None
    if own.state == STATE_ON:
        return version_row(db, project_id, app_id, user_id, own)
    if own.state == STATE_WAITING:
        return version_row(db, project_id, app_id, user_id, _own(own.before, inner=True))
    return None


def shown_to(db: Session, project_id: UUID, app_id: UUID, user_id: UUID) -> Artifact | None:
    """The version this member is served in the app's place, or None when
    they see the app as everyone does."""
    return served(db, project_id, app_id, user_id, own_of(db, project_id, app_id, user_id))


def duct_is_newer(own: Own, app_version: int) -> bool:
    """Whether the app has a version the member's change was not made from
    and they have not been told of: they see theirs, and are asked which."""
    return own.state == STATE_ON and app_version > max(own.from_version, own.kept_at)


# -- what happens to one ----------------------------------------------------------------


def _record(db: Session, project_id: UUID, app: Artifact, user_id: UUID, action: str, summary: str, event: str = "") -> None:
    from service.activity import log_activity
    from service.analytics import capture_event
    from service.app_host.shipped import shipped_key_of

    app_id = app_of(app)
    log_activity(
        db, category="project", action=action, source="user", project_id=project_id, user_id=user_id,
        target_type="artifact", target_id=str(app.id), summary=summary, data={"app_id": str(app_id)},
    )
    if event:
        capture_event(event, {"app": shipped_key_of(project_id, app_id) or "member"})


def _needs(db: Session, project_id: UUID, app_id: UUID, user_id: UUID, row: Artifact, allowed: Collection[str]) -> tuple[str, ...]:
    """What ``row`` uses beyond the app that this member has not said yes to.

    A permission they answered yes to is answered, with one exception that is
    the point of asking: connected data. Their yes to it was to the sources a
    version read then (``allowed``), so a version that reads another one asks
    again, whatever the blanket answer says."""
    needs = uses_beyond_the_app(row) - {USES_DATA} - _answered_yes(db, project_id, app_id, user_id)
    if entities_beyond_the_app(row) - set(allowed):
        needs = needs | {USES_DATA}
    return tuple(sorted(needs))


def allowed_entities(db: Session, project_id: UUID, app_id: UUID, user_id: UUID) -> frozenset[str]:
    """The connected data beyond the app's own this member said yes to."""
    own = own_of(db, project_id, app_id, user_id)
    return frozenset(own.allowed) if own is not None else frozenset()


def adopt(db: Session, *, project_id: UUID, user_id: UUID, row: Artifact, what: Any) -> Own:
    """A version the agent just wrote takes the app's place for its member,
    or waits for their yes when it reaches something the app did not."""
    app_id, mark = app_of(row), _mark(row) or {}
    before = own_of(db, project_id, app_id, user_id)
    allowed = before.allowed if before is not None else ()
    needs = _needs(db, project_id, app_id, user_id, row, allowed)
    # What they are looking at now stays theirs to fall back on: the version
    # that is on, or the one still standing in for another that waits.
    kept = None
    if before is not None and before.artifact_id != str(row.id):
        if before.state == STATE_ON and version_row(db, project_id, app_id, user_id, before) is not None:
            kept = _step_back(before)
        elif before.state == STATE_WAITING:
            kept = before.before
    own = _write(db, project_id, app_id, user_id, Own(
        artifact_id=str(row.id), state=STATE_WAITING if needs else STATE_ON, what=tidy_what(what),
        at=utcnow().isoformat(), from_version=int(mark.get("from_version") or 0), needs=needs, allowed=allowed, before=kept,
    ))
    _record(db, project_id, row, user_id, ACTION_CHANGED, f"Changed how “{row.title}” works, for themselves", EVENT_CHANGED)
    db.commit()
    return own


def _answered_yes(db: Session, project_id: UUID, app_id: UUID, user_id: UUID) -> set[str]:
    from service.app_host.store import store_for

    return {name for name, yes in store_for(db, project_id, app_id).grants_of(user_id).items() if yes}


def undo(db: Session, project_id: UUID, app_id: UUID, user_id: UUID) -> Own | None:
    """Back to the app as it was made. The version is kept, so it can be
    brought back; nothing the app reads or keeps is touched."""
    own = own_of(db, project_id, app_id, user_id)
    row = version_row(db, project_id, app_id, user_id, own)
    if own is None or row is None:
        return own
    if own.broken:
        # They read that their change did not work and left it: nothing more
        # to tell them, and what they are on (an earlier version of theirs,
        # or the app as made) stays as it is.
        own = _write(db, project_id, app_id, user_id, replace(own, broken=False, why="", failed=()))
        db.commit()
        return own
    if own.state == STATE_OFF:
        return own
    own = _write(db, project_id, app_id, user_id, replace(own, state=STATE_OFF, refused=False))
    _record(db, project_id, row, user_id, ACTION_UNDONE, f"Undid their change to “{row.title}”", EVENT_UNDONE)
    db.commit()
    return own


def did_not_work(db: Session, project_id: UUID, app_id: UUID, user_id: UUID, *, why: str = "") -> Own | None:
    """The member's page drew their version, it failed, and the app as made
    drew in its place. They go back to what they had before that change: the
    version of theirs before it, or the app as made. ``why`` is what the
    version reported, kept with what the change was to do so Duct can be
    asked to make it again."""
    own = own_of(db, project_id, app_id, user_id)
    row = version_row(db, project_id, app_id, user_id, own)
    if own is None or row is None or own.state != STATE_ON:
        return own
    said = " ".join(str(why or "").split())[:WHY_MAX_CHARS]
    earlier = _own(own.before, inner=True)
    if earlier is not None and version_row(db, project_id, app_id, user_id, earlier) is not None:
        told = replace(earlier, allowed=own.allowed, broken=True, why=said, failed=own.what)
    else:
        told = replace(own, state=STATE_OFF, refused=False, broken=True, why=said, failed=own.what, before=None)
    own = _write(db, project_id, app_id, user_id, told)
    _record(db, project_id, row, user_id, ACTION_DID_NOT_WORK, f"Their change to “{row.title}” did not work, so it was set aside", EVENT_DID_NOT_WORK)
    db.commit()
    return own


def bring_back(db: Session, project_id: UUID, app_id: UUID, user_id: UUID) -> Own | None:
    """The change a member undid, in the app's place again."""
    own = own_of(db, project_id, app_id, user_id)
    row = version_row(db, project_id, app_id, user_id, own)
    if own is None or row is None or own.state != STATE_OFF:
        return own
    needs = _needs(db, project_id, app_id, user_id, row, own.allowed)
    own = _write(db, project_id, app_id, user_id, replace(
        own, state=STATE_WAITING if needs else STATE_ON, needs=needs, refused=False, broken=False, why="", failed=(),
    ))
    _record(db, project_id, row, user_id, ACTION_BROUGHT_BACK, f"Brought back their change to “{row.title}”")
    db.commit()
    return own


def answer_access(db: Session, project_id: UUID, app_id: UUID, user_id: UUID, *, allowed: bool) -> Own | None:
    """The member's yes or no to what a waiting version uses on top of the
    app. Yes keeps each answer as any Access answer is kept and puts the
    version in the app's place; no leaves the app as it was."""
    from service.activity import log_activity
    from service.app_host.store import store_for

    own = own_of(db, project_id, app_id, user_id)
    row = version_row(db, project_id, app_id, user_id, own)
    if own is None or row is None or own.state != STATE_WAITING:
        return own
    if allowed:
        store = store_for(db, project_id, app_id)
        for permission in own.needs:
            if store.grant_set(user_id, permission, True):
                log_activity(
                    db, category="project", action="app.access_allowed", source="user", project_id=project_id,
                    user_id=user_id, target_type="artifact", target_id=str(row.id),
                    summary=f"Let their version of “{row.title}” use more", data={"permission": permission, "app_id": str(app_id)},
                )
        # The yes names the sources this version reads, so the next one that reads another asks.
        allowed = tuple(sorted(set(own.allowed) | entities_beyond_the_app(row)))
        own = _write(db, project_id, app_id, user_id, replace(own, state=STATE_ON, needs=(), allowed=allowed))
    else:
        # "Say no and it stays as it is": the version of theirs it would have
        # replaced stays in the app's place, and with none, the app as made.
        earlier = _own(own.before, inner=True)
        if earlier is not None and version_row(db, project_id, app_id, user_id, earlier) is not None:
            own = _write(db, project_id, app_id, user_id, replace(earlier, allowed=own.allowed))
        else:
            own = _write(db, project_id, app_id, user_id, replace(own, state=STATE_OFF, refused=True, before=None))
    db.commit()
    return own


def keep_mine(db: Session, project_id: UUID, app_id: UUID, user_id: UUID, app_version: int) -> Own | None:
    """The member was told the app has a newer version and kept theirs: they
    are not asked again until there is a newer one still."""
    own = own_of(db, project_id, app_id, user_id)
    if own is None or own.state != STATE_ON or app_version <= own.kept_at:
        return own
    own = _write(db, project_id, app_id, user_id, replace(own, kept_at=int(app_version)))
    db.commit()
    return own


def changed_card(own: Own, app_version: int, shown: Artifact | None = None) -> dict:
    """What the app's page is told about a member's version of it. ``shown``
    is the version of theirs in the app's place now (``served``), which is
    not ``artifact_id`` while that one waits for their yes."""
    return {
        "shown": str(shown.id) if shown is not None else "",
        "state": own.state,
        "artifact_id": own.artifact_id,
        "what": list(own.what),
        "at": own.at,
        "needs": list(own.needs),
        "refused": own.refused,
        "newer": duct_is_newer(own, app_version),
        "broken": own.broken,
        "why": own.why,
        "failed": list(own.failed),
    }


__all__ = [
    "ACTION_BROUGHT_BACK", "ACTION_CHANGED", "ACTION_DID_NOT_WORK", "ACTION_UNDONE", "EVENT_CHANGED", "EVENT_DID_NOT_WORK",
    "EVENT_UNDONE", "OWN_META",
    "OWN_NAMESPACE", "STATE_OFF", "STATE_ON", "STATE_WAITING", "WHAT_MAX_CHARS", "WHAT_MAX_LINES", "Own",
    "adopt", "allowed_entities", "answer_access", "app_of", "bring_back", "changed_card", "did_not_work", "duct_is_newer",
    "entities_beyond_the_app", "is_theirs", "keep_mine", "new_uses",
    "own_group_id", "own_mark", "own_of", "owner_of", "owns_of", "served", "shown_to", "tidy_what", "undo",
    "uses_beyond_the_app", "version_row",
]
