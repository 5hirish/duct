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
import re
from uuid import UUID

from sqlalchemy import select
from sqlmodel import Session

from agents.tools.video.cuts import helper_spec
from agents.tools.video.words import text_of
from models.auth import User
from models.editor import EditorStatus, EditorVideo, PublishState
from service.activity import log_activity
from utils.dates import utcnow

# About five hours of talking. A row holds every word, so this is also what
# keeps one video's transcript to a few megabytes.
MAX_WORDS = 50_000
# Zooms come from the helper's suggestions (``suggestZooms`` in engine/lib/zooms.mjs), which keeps to the
# plan guard's limits; the depths are the ones the page offers (``ZOOM_DEPTHS`` there).
MAX_ZOOMS = 2000
MAX_ZOOM_POINTS = 2000
MAX_ZOOM_SECONDS = 3600
ZOOM_DEPTHS = (1.25, 1.5, 2.0)
ZOOM_DEPTH = 1.5
# A look is how the video is framed, by the id the helper lists it under (``probe``'s ``looks``, from
# engine/lib/look.mjs). Which ids exist is the helper's to say, so this holds only the shape of one.
# Plain is what the page calls no look at all, and it is stored as none.
LOOK_ID = r"^[a-z0-9][a-z0-9-]{0,39}$"
PLAIN_LOOK = "plain"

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


def video_of(session: Session, project_id: UUID, grant_id: str, path: str, *, with_words: bool = False) -> EditorVideo | None:
    """The newest video made from one recording, found by where it is: how an
    agent that was given a file finds what the person already did with it."""
    rows = session.execute(
        select(EditorVideo).where(EditorVideo.project_id == project_id, EditorVideo.path == path)
        .order_by(EditorVideo.updated_at.desc())
    ).scalars()
    return next(
        (v for v in rows if (v.folder or {}).get("grant_id") == grant_id and (v.transcript or not with_words)), None,
    )


def spec_of(video: EditorVideo) -> dict | None:
    """What the render helper's ``cut`` job is sent for the list on screen."""
    return helper_spec(video.cut) if video.cut else None


def spec_id(spec: dict) -> str:
    """A short hash of one ``cut`` job input, or of anything else as JSON."""
    return hashlib.sha256(json.dumps(spec, sort_keys=True, separators=(",", ":")).encode()).hexdigest()[:16]


def kept_zooms(cut: dict | None) -> list[dict]:
    """The zooms a render puts in: the ones the person kept, without the flag."""
    return [{k: v for k, v in z.items() if k != "kept"} for z in (cut or {}).get("zooms") or [] if z.get("kept")]


def look_of(cut: dict | None) -> str | None:
    """The look a render frames the video in, or None for Plain."""
    return (cut or {}).get("look") or None


def captions_on(cut: dict | None) -> bool:
    """Whether a render draws the words on the video. They are on unless the
    person switched them off, so a list from before captions has them."""
    return (cut or {}).get("captions") is not False


def list_id_of(cut: dict) -> str:
    """A short name for one exact list: the same cuts, chapters, level, kept
    zooms, look and captions give the same id, and any change gives another.
    Zooms, the look and captions are not the ``cut`` job's business, but each
    changes the video, so it is a new list to apply and render. A list with
    none of them, and captions as they start (on), keeps the id it always
    had."""
    more = {"zooms": kept_zooms(cut), "look": look_of(cut), "captions": None if captions_on(cut) else "off"}
    return spec_id({**helper_spec(cut), **{k: v for k, v in more.items() if v}})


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


_EDGES = re.compile(r"^\W+|\W+$")


def _core(text: str) -> str:
    """A word without the punctuation around it: ``Tact.`` is ``Tact``."""
    return _EDGES.sub("", text)


def _respelled(value, renames: dict[str, str]):
    """``value`` with each old spelling replaced where it stands as a word of
    its own, in every string inside it."""
    if isinstance(value, str):
        for old, new in renames.items():
            value = re.sub(rf"(?<!\w){re.escape(old)}(?!\w)", lambda _m, new=new: new, value)
        return value
    if isinstance(value, list):
        return [_respelled(v, renames) for v in value]
    if isinstance(value, dict):
        return {k: _respelled(v, renames) for k, v in value.items()}
    return value


def _on_the_video(word: dict, compiled: dict) -> bool:
    """Whether a word is in the video this cut makes: its middle falls in a
    piece that stays, the helper's own rule for the captions it writes
    (``retimeCaptions`` in engine/lib/timeline.mjs). The pieces are asked and
    not the list, because the helper keeps some words a cut names."""
    middle = (word["startMs"] + word["endMs"]) / 2000
    return any(piece["start"] <= middle < piece["end"] for piece in compiled.get("ranges") or [])


def correct_words(session: Session, video: EditorVideo, fixes: dict[int, str]) -> EditorVideo:
    """The person's spelling for words the speech model got wrong, by place.

    A word keeps its time, so no cut moves: the list and what was applied
    stay what they were, under the list's new id (an id is made from the words
    a cut removes). A spelling that is gone from the transcript is also
    corrected in what was written from it, the chapters and the publishing
    kit; one still said elsewhere is left there, because the person fixed one
    word and not the other.

    The finished file is another matter. A word that was kept is drawn on the
    video and written in the caption files beside it, so respelling one leaves
    the render, and a post made from it, showing the old spelling: both stop
    naming a list, which is how every reader of them already knows a file
    that is out of date. A word inside a cut is in neither, and asks for
    nothing."""
    words = words_of(video)
    if any(not 0 <= at < len(words) for at in fixes):
        raise ValueError("that word is not in the transcript")
    outdated = bool(video.applied) and any(
        text != words[at]["text"] and _on_the_video(words[at], video.applied["compiled"]) for at, text in fixes.items()
    )
    fixed = [{**w, "text": fixes[n]} if n in fixes else w for n, w in enumerate(words)]
    said = {_core(w["text"]) for w in fixed}
    renames = {
        old: new
        for old, new in ((_core(words[at]["text"]), _core(text)) for at, text in fixes.items())
        if old and new and old != new and old not in said
    }
    video.transcript = {**video.transcript, "captions": fixed}

    def relisted(cut: dict) -> dict:
        return {
            **cut,
            "cuts": [{**c, "text": text_of(fixed, *c["words"])} for c in cut["cuts"]],
            "chapters": _respelled(cut["chapters"], renames),
        }

    ids: dict[str, str] = {}
    if video.cut:
        was = list_id_of(video.cut)
        video.cut = relisted(video.cut)
        ids[was] = list_id_of(video.cut)
    if video.applied:
        cut = relisted(video.applied["cut"])
        ids[video.applied["list_id"]] = list_id_of(cut)
        video.applied = {
            **video.applied, "cut": cut, "list_id": ids[video.applied["list_id"]],
            "compiled": {**video.applied["compiled"], "chapters": _respelled(video.applied["compiled"].get("chapters"), renames)},
        }
    for step in ("render", "publish"):
        held = getattr(video, step)
        if held and outdated:
            setattr(video, step, {**held, "list_id": None})
        elif held and held.get("list_id") in ids:
            setattr(video, step, {**held, "list_id": ids[held["list_id"]]})
    if outdated and video.status == EditorStatus.RENDERED.value:
        video.status = EditorStatus.APPLIED.value
    if video.kit:
        video.kit = _respelled(video.kit, renames)
    return _save(session, video)


def set_cut(session: Session, video: EditorVideo, cut: dict) -> EditorVideo:
    """A cut list on screen, proposed or edited by hand. Nothing is cut: the
    list that was applied, if any, stays as it was until Apply is pressed on
    this one."""
    words_of(video)
    # Zooms are decided on their own tab: a fresh proposal of the cuts keeps them.
    if "zooms" not in cut and (video.cut or {}).get("zooms"):
        cut = {**cut, "zooms": video.cut["zooms"]}
    # So is the look. Left out, the one chosen stays; Plain is said as the key with nothing in it.
    look = look_of(cut if "look" in cut else video.cut)
    cut = {k: v for k, v in cut.items() if k != "look"} | ({"look": look} if look else {})
    # And whether the words are drawn on the video. Only "off" is written down: on is how a list starts.
    captions = captions_on(cut if "captions" in cut else video.cut)
    cut = {k: v for k, v in cut.items() if k != "captions"} | ({} if captions else {"captions": False})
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
    if list_id_of(video.cut) != list_id:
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


def record_render(
    session: Session, video: EditorVideo, user: User, *, out: str, seconds: float, srt: str | None = None,
) -> EditorVideo:
    """The person's computer finished the file. Only an applied list renders,
    and the record says which one, so a list edited while the render ran
    still reads as not rendered. ``srt`` is the caption file the same render
    wrote beside it, where it wrote one."""
    applied_of(video)
    video.render = {
        "out": out, "seconds": seconds, "list_id": video.applied.get("list_id"), **({"srt": srt} if srt else {}),
    }
    if video.status == EditorStatus.APPLIED.value:
        video.status = EditorStatus.RENDERED.value
    video = _save(session, video)
    _log(session, video, user, "rendered", f"Rendered {video.title or video.path}", {"out": out, "seconds": seconds})
    return video


def rendered_of(video: EditorVideo) -> dict:
    """The finished file's record. Only the render of the list that is
    applied counts: an edit since takes the status back, and the file in the
    folder is then an older cut."""
    if video.status != EditorStatus.RENDERED.value or not video.render:
        raise EditorConflict("not_rendered", "the applied cut list has not been rendered yet")
    return video.render


def start_upload(session: Session, video: EditorVideo, destination: dict, *, media: dict, size: int) -> EditorVideo:
    """A scheduler agreed to take the file and the computer is about to send
    it. ``media`` is the scheduler's name for the file; it stays on the row,
    so the post that follows cannot be made to name another."""
    render = rendered_of(video)
    video.publish = {
        **destination,
        "state": PublishState.UPLOADING.value,
        "media": media,
        "bytes": size,
        "list_id": render.get("list_id"),
        "at": utcnow().isoformat(),
    }
    return _save(session, video)


def uploading_of(video: EditorVideo) -> dict:
    publish = video.publish or {}
    if publish.get("state") != PublishState.UPLOADING.value or not publish.get("media"):
        raise EditorConflict("not_uploaded", "no file has been sent for this video")
    if publish.get("list_id") != rendered_of(video).get("list_id"):
        raise EditorConflict("stale", "the file that was sent is an older cut")
    return publish


def record_publish(
    session: Session, video: EditorVideo, user: User, *,
    state: PublishState, post_id: str, url: str, reason: str, title: str, visibility: str, captions: str = "",
) -> EditorVideo:
    """The scheduler answered the post a member asked for. Publishing is
    their click (``POST .../publish``), and this is the record of it.
    ``captions`` is the language of the caption file sent with it, "" when
    the post went without one."""
    publish = uploading_of(video)
    video.publish = {
        **publish,
        "state": state.value, "post_id": post_id, "url": url, "reason": reason,
        "title": title, "visibility": visibility, "captions": captions, "at": utcnow().isoformat(),
    }
    video = _save(session, video)
    if state != PublishState.FAILED:
        where = f"{publish.get('platform', '')} ({publish.get('username', '')})"
        _log(
            session, video, user, "published", f"Published {video.title or video.path} to {where}",
            {"platform": publish.get("platform"), "publisher": publish.get("publisher"), "visibility": visibility},
        )
    return video


def settle_publish(session: Session, video: EditorVideo, *, state: PublishState, url: str, reason: str) -> EditorVideo:
    """What the scheduler says became of a post that was still going up."""
    publish = video.publish or {}
    if publish.get("state") != PublishState.PUBLISHING.value:
        return video
    video.publish = {**publish, "state": state.value, "url": url or publish.get("url", ""), "reason": reason}
    return _save(session, video)


def record_views(session: Session, video: EditorVideo, views: int | None) -> EditorVideo:
    """The views a published video's scheduler reported, and when Duct asked.
    The time is kept even when the count is unknown, so a scheduler that has
    none yet is not asked on every read. Nobody changed the video, so
    ``updated_at`` stays and the list keeps its order (last touched first)."""
    count = {"views": views} if views is not None else {}
    video.publish = {**(video.publish or {}), **count, "views_read_at": utcnow().isoformat()}
    session.add(video)
    session.commit()
    session.refresh(video)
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
