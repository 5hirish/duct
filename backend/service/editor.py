"""Editor Studio's videos: every change to one goes through here (issue #599).

A video row is text about a recording that stays on the person's computer.
The page moves it along by reporting what the computer did (the words it
transcribed, the ranges it compiled, the file it rendered) and by asking the
cloud for the two things only a model writes (the cut list, the publishing
kit). Each function below is one of those steps, and the only place its
status is set.

**Apply is the approval, and it is a person's click.** ``apply`` is called by
one route, on a signed-in member's request, and by nothing else: no agent
tool and no MCP tool reaches it (backend/AGENTS.md, "No approve or apply
tool"). It takes the id of the list the computer compiled, so a list that
changed in another tab while the compile ran is refused, never applied
unseen. Who pressed it is the ``activity_logs`` row it leaves.
"""

from __future__ import annotations

import copy
import hashlib
import json
from uuid import UUID

from sqlalchemy import select
from sqlmodel import Session

from agents.editor.cuts import helper_spec
from models.auth import User
from models.editor import EditorStatus, EditorVideo
from service.activity import log_activity
from utils.dates import utcnow

# About five hours of talking. A row holds every word, so this is also what
# keeps one video's transcript to a few megabytes.
MAX_WORDS = 50_000

ACTIVITY_CATEGORY = "editor"


class EditorConflict(Exception):
    """The step does not fit where the video is. ``code`` is what the page
    switches on; the sentence is for the log."""

    def __init__(self, code: str, detail: str) -> None:
        self.code = code
        super().__init__(detail)


def list_videos(session: Session, project_id: UUID) -> list[EditorVideo]:
    """A project's videos, the one touched last first."""
    return list(
        session.execute(
            select(EditorVideo).where(EditorVideo.project_id == project_id).order_by(EditorVideo.updated_at.desc())
        ).scalars().all()
    )


def spec_of(video: EditorVideo) -> dict | None:
    """What the render helper's ``cut`` job is sent for the list on screen."""
    return helper_spec(video.cut) if video.cut else None


def spec_id(spec: dict) -> str:
    """A short name for one exact list: the same cuts, chapters and level
    give the same id, and any change gives another."""
    return hashlib.sha256(json.dumps(spec, sort_keys=True, separators=(",", ":")).encode()).hexdigest()[:16]


def _save(session: Session, video: EditorVideo) -> EditorVideo:
    video.updated_at = utcnow()
    session.add(video)
    session.commit()
    session.refresh(video)
    return video


def _log(session: Session, video: EditorVideo, user: User, action: str, summary: str, data: dict | None = None) -> None:
    log_activity(
        session,
        category=ACTIVITY_CATEGORY,
        action=action,
        project_id=video.project_id,
        user_id=user.id,
        target_type="editor_video",
        target_id=str(video.id),
        summary=summary,
        data=data,
    )


def create_video(
    session: Session, *, project_id: UUID, user: User, title: str, folder: dict, path: str, probe: dict
) -> EditorVideo:
    video = EditorVideo(
        project_id=project_id, created_by=user.id, title=title, folder=folder, path=path, probe=probe
    )
    return _save(session, video)


def rename(session: Session, video: EditorVideo, title: str) -> EditorVideo:
    video.title = title
    return _save(session, video)


def set_transcript(session: Session, video: EditorVideo, *, model: str, seconds: float, captions: list[dict]) -> EditorVideo:
    """The words, as the person's computer transcribed them. Set once: a cut
    names its words by their place in this list, so a list that has cuts on
    it is never replaced underneath them."""
    if video.cut is not None:
        raise EditorConflict("has_cuts", "the video already has a cut list made from its transcript")
    video.transcript = {"model": model, "seconds": seconds, "captions": captions}
    video.status = EditorStatus.TRANSCRIBED.value
    return _save(session, video)


def words_of(video: EditorVideo) -> list[dict]:
    if not video.transcript:
        raise EditorConflict("no_transcript", "the video has no transcript yet")
    return video.transcript["captions"]


def set_cut(session: Session, video: EditorVideo, cut: dict) -> EditorVideo:
    """A cut list on screen, proposed or edited by hand. Nothing is cut: the
    list that was applied, if any, stays as it was until Apply is pressed on
    this one."""
    words_of(video)
    video.cut = cut
    video.status = EditorStatus.PROPOSED.value
    return _save(session, video)


def apply(session: Session, video: EditorVideo, user: User, *, list_id: str, compiled: dict) -> EditorVideo:
    """The person pressed Apply on the list whose id is ``list_id``, and
    their computer compiled it into ``compiled``. Refused when the list on
    record is no longer that one."""
    spec = spec_of(video)
    if spec is None:
        raise EditorConflict("no_cut", "the video has no cut list to apply")
    if spec_id(spec) != list_id:
        raise EditorConflict("stale", "the cut list changed after it was compiled")
    video.applied = {"cut": copy.deepcopy(video.cut), "list_id": list_id, "compiled": compiled}
    video.status = EditorStatus.APPLIED.value
    video = _save(session, video)
    removed = sum(1 for c in video.cut["cuts"] if not c.get("off"))
    _log(
        session, video, user, "cut_applied",
        f"Applied {removed} cuts to {video.title or video.path}",
        {"list_id": list_id, "cuts": removed, "level": video.cut.get("level"), "seconds": compiled.get("seconds")},
    )
    return video


def applied_of(video: EditorVideo) -> dict:
    if not video.applied:
        raise EditorConflict("not_applied", "no cut list has been applied to the video yet")
    return video.applied


def set_kit(session: Session, video: EditorVideo, kit: dict) -> EditorVideo:
    applied_of(video)
    video.kit = kit
    return _save(session, video)


def record_render(session: Session, video: EditorVideo, user: User, *, out: str, seconds: float) -> EditorVideo:
    """The person's computer finished the file. Only an applied list renders,
    and the record says which one, so a list edited while the render ran
    still reads as not rendered."""
    applied_of(video)
    video.render = {"out": out, "seconds": seconds, "list_id": video.applied.get("list_id")}
    if video.status == EditorStatus.APPLIED.value:
        video.status = EditorStatus.RENDERED.value
    video = _save(session, video)
    _log(session, video, user, "rendered", f"Rendered {video.title or video.path}", {"out": out, "seconds": seconds})
    return video


def delete_video(session: Session, video: EditorVideo, user: User) -> None:
    """Forget the video. The recording and anything rendered stay in the
    person's folder: this never had them."""
    project_id, video_id, name = video.project_id, video.id, video.title or video.path
    session.delete(video)
    session.commit()
    log_activity(
        session,
        category=ACTIVITY_CATEGORY,
        action="deleted",
        project_id=project_id,
        user_id=user.id,
        target_type="editor_video",
        target_id=str(video_id),
        summary=f"Removed {name} from the editor",
    )
