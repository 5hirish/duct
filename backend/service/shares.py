"""Public share links for a report or app the agent made (#838).

The one writer of ``artifact_shares`` (``models/share.py``). A link is a copy
of a report with an unguessable address: previewed as a draft, published by a
member's click, turned off by a member or taken down by the operator.

What is public, and what never is
---------------------------------
``public_payload`` is everything a stranger receives: the title, the run and
the parts of the row the app draws a designed report from (``PUBLIC_META``).
The artifact's row, its project, its conversation, who shared it and the
words a sample had to lose (``guarded``) stay here. A shared app keeps its
manifest, so the page knows which tools it would ask for; nothing answers
them, because there is no route a stranger's call could reach.

Sample or real
--------------
A draft in sample mode holds a run a model wrote (``agents/artifacts/sample``)
and the list of real names and figures still found in the copy (``leaks``).
``publish`` refuses while that list has anything in it, and checks again at
that moment rather than trusting the stored list. Real mode copies the run as
it is and checks nothing: the sharer said so, in a second confirmation the
route requires.

No link exists on a self-hosted or desktop backend (``available``): the page
a link opens is served by Duct's hosted app, and a sidecar on someone's laptop
has no address a stranger could reach.
"""

from __future__ import annotations

import copy
import logging
import secrets
from typing import Any
from uuid import UUID

from sqlalchemy import delete, select, update

from agents.artifacts import sample
from agents.artifacts.runtime import RUNTIME_KIND
from models.artifact import Artifact
from models.project import Project
from service.activity import log_activity
from models.share import (
    MODE_REAL,
    MODE_SAMPLE,
    SHARE_MODES,
    STATUS_DRAFT,
    STATUS_LIVE,
    STATUS_OFF,
    ArtifactShare,
)
from utils.dates import utcnow

logger = logging.getLogger(__name__)

#: 24 random bytes, 192 bits: past guessing, and 32 characters in an address.
TOKEN_BYTES = 24
#: The parts of a designed report's ``meta`` the app draws it from
#: (``designedArtifact`` in app/src/lib/designedReport.js). Nothing else of
#: the row's meta is copied: what it builds on and what was opened first name
#: other frames on a private board.
PUBLIC_META = ("artifact_id", "artifact_version", "layout", "schema", "page", "app", "manifest", "artboard")
#: What a "report this page" note may hold.
REPORT_MAX_CHARS = 1000

#: What a project's own name becomes when the sharer takes the offered fix.
SAMPLE_NAME = "Sample Co"
SAMPLE_SITE = "example.com"

EVENT_VIEW = "view"
EVENT_RUN = "run"
EVENTS = frozenset({EVENT_VIEW, EVENT_RUN})


class ShareError(Exception):
    """A share that cannot go on, as a code the route answers with."""

    def __init__(self, code: str, message: str = "") -> None:
        super().__init__(message or code)
        self.code = code


def available() -> bool:
    """Whether this backend hands out links at all."""
    from config import get_configs

    return not get_configs().duct_local


def shareable(row: Artifact) -> bool:
    """A report, page or app the agent designed. A file, a brief or an audit
    is not: nothing draws one without a member's session behind it. Nor is
    one member's own version of an app (#982): it is how a page works for
    them, and sending a change to other people is not built (#916)."""
    from service.app_versions import OWN_META

    meta = row.meta or {}
    if OWN_META in meta:
        return False
    return row.kind == RUNTIME_KIND and isinstance(meta.get("schema"), dict) and isinstance(row.structured_json, dict)


def snapshot_of(row: Artifact, run: dict | None = None) -> dict:
    """The copy a link shows: ``row`` as it is, or with ``run`` in place of its own."""
    meta = row.meta or {}
    shown = copy.deepcopy(run if run is not None else row.structured_json)
    return {
        "title": str(shown.get("title") or row.title or "Report"),
        "run": shown,
        "meta": {key: copy.deepcopy(meta[key]) for key in PUBLIC_META if meta.get(key) is not None},
    }


def own_terms(db, row: Artifact) -> list[str]:
    """The names of ``row``'s project: a sample must not show them."""
    project = db.get(Project, row.project_id)
    if project is None:
        return []
    return sample.project_terms(name=project.name, company=project.company_name, url=project.url)


def guard(own: list[str], swaps: dict[str, str]) -> dict[str, str]:
    """Every private name with what stands in for it: the model's own choice
    where it made one, a plain stand-in for the project's names."""
    out = {term: (SAMPLE_SITE if "." in term and " " not in term else SAMPLE_NAME) for term in own}
    out.update({real: to for real, to in swaps.items() if real and to})
    return out


def check(share: ArtifactShare, real_run: dict) -> list[dict]:
    """What still stands between this draft and publishing: each real name or
    figure left in the copy, a name with what it could be changed to."""
    if share.mode != MODE_SAMPLE:
        return []
    guarded = share.guarded or {}
    stand_in = {real.casefold(): to for real, to in guarded.items()}
    kept = {str(text) for text in share.kept or []}
    leaks = [
        leak
        for leak in sample.find_leaks(share.snapshot, real_run, list(guarded))
        if not (leak["kind"] == sample.KIND_FIGURE and leak["text"] in kept)
    ]
    for leak in leaks:
        if leak["kind"] == sample.KIND_NAME:
            # Plain here too, so what the sharer is offered is what is written in.
            leak["suggestion"] = sample.plain_name(stand_in.get(str(leak["text"]).casefold())) or SAMPLE_NAME
    # Capped only here, after what the sharer kept is taken out: the list is
    # empty when nothing is left, never because the first few were let through.
    # Names first, so a name is never the one that waits behind the cap.
    leaks.sort(key=lambda leak: leak["kind"] != sample.KIND_NAME)
    return leaks[: sample.MAX_LEAKS]


# ---------------------------------------------------------------------------
# A member's side
# ---------------------------------------------------------------------------

def current(db, group_id: UUID) -> ArtifactShare | None:
    """The link a report has now: the live one, else the newest draft."""
    rows = list(
        db.execute(
            select(ArtifactShare)
            .where(ArtifactShare.group_id == group_id, ArtifactShare.status != STATUS_OFF)
            .order_by(ArtifactShare.created_at.desc())
        ).scalars()
    )
    return next((r for r in rows if r.status == STATUS_LIVE), rows[0] if rows else None)


def start_draft(
    db,
    row: Artifact,
    *,
    user_id: UUID | None,
    mode: str,
    snapshot: dict,
    guarded: dict[str, str] | None = None,
) -> ArtifactShare:
    """A new preview of ``row`` in this mode, in place of the earlier one
    nobody published. The other mode's draft stays, so the sharer can look at
    sample and real in turn without a second sample being written. A live
    link is left alone until a draft is published over it."""
    if mode not in SHARE_MODES:
        raise ShareError("bad_mode")
    for old in db.execute(
        select(ArtifactShare).where(
            ArtifactShare.group_id == row.group_id, ArtifactShare.status == STATUS_DRAFT, ArtifactShare.mode == mode
        )
    ).scalars():
        db.delete(old)
    share = ArtifactShare(
        project_id=row.project_id,
        group_id=row.group_id,
        artifact_id=row.id,
        user_id=user_id,
        mode=mode,
        snapshot=snapshot,
        guarded=dict(guarded or {}) if mode == MODE_SAMPLE else {},
    )
    share.leaks = check(share, row.structured_json or {})
    db.add(share)
    db.commit()
    db.refresh(share)
    return share


def _source_run(db, share: ArtifactShare) -> dict:
    row = db.get(Artifact, share.artifact_id)
    if row is None:
        raise ShareError("gone")
    return row.structured_json or {}


def fix_draft(
    db, share: ArtifactShare, replace: dict[str, str] | None = None, keep: list[str] | None = None
) -> ArtifactShare:
    """What the sharer decides about what the check found, then the copy
    checked again. ``replace`` is "change it to": each name replaced wherever
    the copy holds it. ``keep`` is "that is not my number": a figure the
    check flagged that only happens to equal a real one. The sharer is the
    one who knows, and sees the page before it is public; only a figure the
    check actually flagged can be kept, and never a name.

    Only a name the check flagged can be replaced, for the same reason: this
    is a way to take a real name out of a copy, not a way to write anything
    into a public page. What it is replaced with is made plain words first
    (``sample.plain_name``), because it is written into the page's source."""
    if share.status != STATUS_DRAFT:
        raise ShareError("not_draft")
    named = {str(leak["text"]).casefold() for leak in share.leaks or [] if leak.get("kind") == sample.KIND_NAME}
    swaps = {
        " ".join(str(real).split()): sample.plain_name(to)
        for real, to in (replace or {}).items()
        if " ".join(str(real).split()).casefold() in named
    }
    flagged = {leak["text"] for leak in share.leaks or [] if leak.get("kind") == sample.KIND_FIGURE}
    share.kept = sorted({*(share.kept or []), *(text for text in keep or [] if text in flagged)})
    share.snapshot = sample.swap_names(share.snapshot, swaps, everywhere=True)
    share.leaks = check(share, _source_run(db, share))
    db.add(share)
    db.commit()
    db.refresh(share)
    return share


def _logged(db, share: ArtifactShare, action: str, summary: str, by: UUID | None) -> None:
    """A link going on or off is something a member did to a project, so it is
    in the project's trail (``activity_logs``) with who did it. The token is
    not: the trail is read by every member."""
    log_activity(
        db,
        category="artifact",
        action=action,
        project_id=share.project_id,
        user_id=by,
        target_type="artifact",
        target_id=str(share.artifact_id),
        summary=summary,
        data={"share_id": str(share.id), "group_id": str(share.group_id), "mode": share.mode},
    )


def publish(db, share: ArtifactShare, *, by: UUID | None = None) -> ArtifactShare:
    """Give the draft its address. Any link the report already had goes off in
    the same commit, so a report never has two addresses at once."""
    if share.status == STATUS_LIVE:
        return share
    if share.status != STATUS_DRAFT:
        raise ShareError("not_draft")
    leaks = check(share, _source_run(db, share))
    if leaks:
        share.leaks = leaks
        db.add(share)
        db.commit()
        raise ShareError("leaks")
    now = utcnow()
    db.execute(
        update(ArtifactShare)
        .where(ArtifactShare.group_id == share.group_id, ArtifactShare.status == STATUS_LIVE)
        .values(status=STATUS_OFF, turned_off_at=now)
    )
    # The preview that was not chosen holds a copy nobody asked to keep.
    db.execute(
        delete(ArtifactShare).where(
            ArtifactShare.group_id == share.group_id, ArtifactShare.status == STATUS_DRAFT, ArtifactShare.id != share.id
        )
    )
    share.status = STATUS_LIVE
    share.token = secrets.token_urlsafe(TOKEN_BYTES)
    share.published_at = now
    share.leaks = []
    db.add(share)
    db.commit()
    db.refresh(share)
    title = (share.snapshot or {}).get("title") or "a report"
    numbers = "sample numbers" if share.mode == MODE_SAMPLE else "real numbers"
    _logged(db, share, "artifact.shared", f"Shared “{title}” by a public link ({numbers})", by)
    return share


def turn_off(db, share: ArtifactShare, *, by: UUID | None = None) -> ArtifactShare:
    """The address stops working now, and for good. The token stays on the row
    so the same address can never be minted again."""
    if share.status != STATUS_OFF:
        was_live = share.status == STATUS_LIVE
        share.status = STATUS_OFF
        share.turned_off_at = utcnow()
        db.add(share)
        db.commit()
        db.refresh(share)
        if was_live:
            title = (share.snapshot or {}).get("title") or "a report"
            _logged(db, share, "artifact.unshared", f"Turned off the public link to “{title}”", by)
    return share


def delete_for_group(db, group_id: UUID) -> None:
    """A deleted report takes its links with it (``delete_artifact_group``).
    The caller commits."""
    for share in db.execute(select(ArtifactShare).where(ArtifactShare.group_id == group_id)).scalars():
        db.delete(share)


def member_view(share: ArtifactShare, *, with_snapshot: bool = False) -> dict:
    """A link as its sharer sees it. The token goes only to a member, and only
    while the link is on."""
    out: dict[str, Any] = {
        "id": str(share.id),
        "artifact_id": str(share.artifact_id),
        "status": share.status,
        "mode": share.mode,
        "token": share.token if share.status == STATUS_LIVE else "",
        "leaks": list(share.leaks or []),
        "views": share.views,
        "runs": share.runs,
        "created_at": share.created_at.isoformat(),
        "published_at": share.published_at.isoformat() if share.published_at else None,
    }
    if with_snapshot:
        out["snapshot"] = share.snapshot
    return out


# ---------------------------------------------------------------------------
# A stranger's side
# ---------------------------------------------------------------------------

def by_token(db, token: str) -> ArtifactShare | None:
    """The live link at this address. Off, taken down and never-existed are
    one answer, so an address says nothing about what it used to be."""
    token = (token or "").strip()
    if not token or len(token) > 64:
        return None
    return (
        db.execute(
            select(ArtifactShare).where(ArtifactShare.token == token, ArtifactShare.status == STATUS_LIVE)
        )
        .scalars()
        .first()
    )


def public_payload(share: ArtifactShare) -> dict:
    """Everything a stranger receives."""
    snapshot = share.snapshot or {}
    return {
        "id": str(share.id),
        "sample": share.mode == MODE_SAMPLE,
        "title": snapshot.get("title") or "",
        "run": snapshot.get("run") or {},
        "meta": snapshot.get("meta") or {},
        "published_at": share.published_at.isoformat() if share.published_at else None,
    }


def card(share: ArtifactShare) -> dict:
    """What a pasted link's preview quotes: the title and the verdict, from
    the same copy the page shows, so a sample's card is a sample too."""
    snapshot = share.snapshot or {}
    run = snapshot.get("run") if isinstance(snapshot.get("run"), dict) else {}
    verdict = run.get("verdict")
    return {
        "id": str(share.id),
        "sample": share.mode == MODE_SAMPLE,
        "title": str(snapshot.get("title") or ""),
        "verdict": verdict if isinstance(verdict, str) else "",
    }


def count(db, share: ArtifactShare, event: str) -> None:
    """One more view or run. A count and nothing else: no address, no time."""
    if event not in EVENTS:
        raise ShareError("bad_event")
    column = ArtifactShare.views if event == EVENT_VIEW else ArtifactShare.runs
    # In the database, so two readers at once are both counted.
    db.execute(update(ArtifactShare).where(ArtifactShare.id == share.id).values({column: column + 1}))
    db.commit()


def report(db, share: ArtifactShare, note: str) -> None:
    """A reader says this page should not be here. Kept for the operator, who
    decides (``take_down``); a report alone changes nothing a reader sees."""
    share.reports = (share.reports or 0) + 1
    share.last_report = " ".join(str(note or "").split())[:REPORT_MAX_CHARS]
    db.add(share)
    db.commit()
    logger.warning("share reported: id=%s reports=%s", share.id, share.reports)


def take_down(db, share: ArtifactShare) -> ArtifactShare:
    """The operator's off switch (``scripts/share_takedown.py``)."""
    share.taken_down_at = utcnow()
    if share.status != STATUS_OFF:
        share.status = STATUS_OFF
        share.turned_off_at = share.taken_down_at
    db.add(share)
    db.commit()
    db.refresh(share)
    return share


__all__ = [
    "EVENTS",
    "MODE_REAL",
    "MODE_SAMPLE",
    "ShareError",
    "available",
    "by_token",
    "card",
    "check",
    "count",
    "current",
    "delete_for_group",
    "fix_draft",
    "guard",
    "member_view",
    "own_terms",
    "public_payload",
    "publish",
    "report",
    "shareable",
    "snapshot_of",
    "start_draft",
    "take_down",
    "turn_off",
]
