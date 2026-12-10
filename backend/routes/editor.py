"""Editor Studio endpoints: /api/editor/* (Bearer JWT), issue #599.

The recording stays on the person's computer, so nothing here takes or serves
a file. The page reports what the desktop shell's render helper did (probe,
transcript, compiled cut, render) and asks for the two things a model writes
(the cut list and the publishing kit), each on the caller's own provider key.

Every route is membership-checked (``service/membership``): a project named in
the request, or a video read through its own ``project_id``. A non-member
gets 404. ``POST .../apply`` is the approval gate and is only ever this
route: see ``service/editor.py``.
"""

from __future__ import annotations

import re
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import AfterValidator, BaseModel, ConfigDict, Field, StringConstraints, model_validator
from sqlmodel import Session
from starlette.status import HTTP_409_CONFLICT, HTTP_502_BAD_GATEWAY

from agents.core.errors import error_payload
from agents.editor import cuts as cut_list
from agents.editor import kit as kit_writer
from agents.editor.schema import CutLevel, CutReason
from agents.editor.transcript import kept_text
from agents.engines import JobRun, ProviderKeyRequired, resolve_job_run
from agents.tiers import Job
from db.session import get_session
from models.auth import User
from models.editor import EditorVideo
from service import editor as videos
from service.analytics import capture_event
from service.auth import get_current_user, get_user_provider_keys
from service.membership import get_project_for_user, get_project_row_for_user
from service.model_settings import get_model_settings
from service.provider_keys import stored_keys_for
from service.ratelimit import RateLimit

router = APIRouter(prefix="/editor", tags=["editor"], dependencies=[Depends(get_current_user)])

# A cut list or a kit is one to a few heavy-tier calls on the caller's key.
# Nobody asks for twenty in ten minutes; a page stuck in a loop would.
_MODEL_CALLS_PER_USER = RateLimit(limit=20, window_seconds=600.0)
_MODEL_CALLS_DETAIL = "That is a lot of cut lists in a row. Try again in a few minutes."

# What a compile or a transcript may carry. The helper holds the same lines
# for its own input (engine/lib/guard.mjs); these stop a page sending more.
MAX_CUTS = 20_000
MAX_RANGES = 40_000
MAX_CHAPTERS = 100
MAX_SECONDS = 1_000_000

_DRIVE = re.compile(r"^[A-Za-z]:")


def _relative(value: str) -> str:
    """A path inside the attached folder, as the helper reports it. The cloud
    never holds a place on someone's disk, so nothing absolute and nothing
    that climbs out is stored."""
    path = value.replace("\\", "/")
    if not path or path.startswith("/") or _DRIVE.match(path) or "\x00" in path:
        raise ValueError("must be a path inside the attached folder")
    if any(part in ("", ".", "..") for part in path.split("/")):
        raise ValueError("must be a path inside the attached folder")
    return path


RelativePath = Annotated[str, StringConstraints(min_length=1, max_length=1024), AfterValidator(_relative)]
Line = Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)]
Seconds = Annotated[float, Field(ge=0, le=MAX_SECONDS)]


class _Body(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Folder(_Body):
    """Which attached folder, as the shell names it: never a path."""

    grant_id: Annotated[str, StringConstraints(min_length=1, max_length=200, pattern=r"^[A-Za-z0-9_.\-]+$")]
    name: Line


class Probe(_Body):
    """The helper's ``probe`` result, minus the path (it is the video's own)."""

    seconds: Annotated[float, Field(gt=0, le=MAX_SECONDS)]
    width: Annotated[int, Field(ge=0, le=20_000)] | None = None
    height: Annotated[int, Field(ge=0, le=20_000)] | None = None
    fps: Annotated[float, Field(gt=0, le=1000)] | None = None
    audioStreams: Annotated[int, Field(ge=0, le=64)] = 0
    bytes: Annotated[int, Field(ge=0)] | None = None


class NewVideo(_Body):
    project_id: UUID
    title: Line = ""
    folder: Folder
    path: RelativePath
    probe: Probe


class Rename(_Body):
    title: Line


class Word(_Body):
    text: Annotated[str, StringConstraints(min_length=1, max_length=200)]
    startMs: Annotated[float, Field(ge=0, le=1e9)]
    endMs: Annotated[float, Field(ge=0, le=1e9)]

    @model_validator(mode="after")
    def _ends_after_it_starts(self) -> Word:
        if self.endMs < self.startMs or not self.text.strip():
            raise ValueError("a word needs text and an end at or after its start")
        return self


class Transcript(_Body):
    """The helper's ``transcribe`` result."""

    model: Annotated[str, StringConstraints(min_length=1, max_length=200)]
    seconds: Seconds
    captions: Annotated[list[Word], Field(min_length=1, max_length=videos.MAX_WORDS)]


class Propose(_Body):
    level: CutLevel = CutLevel.MEDIUM


class CutEdit(_Body):
    words: tuple[Annotated[int, Field(ge=0)], Annotated[int, Field(ge=0)]]
    why: CutReason = CutReason.YOURS
    off: bool = False


class ChapterEdit(_Body):
    word: Annotated[int, Field(ge=0)]
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]


class CutListEdit(_Body):
    """The list as the person left it: word numbers and reasons only. The text
    of each cut is read from the transcript, never taken from the page."""

    level: CutLevel
    cuts: Annotated[list[CutEdit], Field(max_length=MAX_CUTS)]
    chapters: Annotated[list[ChapterEdit], Field(max_length=MAX_CHAPTERS)] = []


class Range(_Body):
    start: Seconds
    end: Seconds


class Lengths(_Body):
    source: Seconds
    cut: Seconds


class Compiled(_Body):
    """What the helper's ``cut`` job made of the list: the pieces of the
    recording that stay. ``removed`` (a line per word) is left on the
    computer; the counts say the same thing in a few numbers."""

    fps: Annotated[float, Field(gt=0, le=1000)]
    seconds: Lengths
    ranges: Annotated[list[Range], Field(min_length=1, max_length=MAX_RANGES)]
    counts: dict[Annotated[str, StringConstraints(max_length=40)], Annotated[int, Field(ge=0)]] = {}
    chapters: Annotated[list[Annotated[str, StringConstraints(max_length=200)]], Field(max_length=MAX_CHAPTERS)] | None = None
    chapterProblem: Annotated[str, StringConstraints(max_length=500)] | None = None


class Apply(_Body):
    list_id: Annotated[str, StringConstraints(min_length=16, max_length=16)]
    compiled: Compiled


class KitEdit(_Body):
    titles: Annotated[list[Annotated[str, StringConstraints(max_length=200)]], Field(max_length=10)] = []
    description: Annotated[str, StringConstraints(max_length=5000)] = ""
    tags: Annotated[list[Annotated[str, StringConstraints(max_length=100)]], Field(max_length=30)] = []


class Rendered(_Body):
    out: RelativePath
    seconds: Seconds


# ---------------------------------------------------------------------------
# What a video looks like on the wire
# ---------------------------------------------------------------------------


def _cut_counts(video: EditorVideo) -> dict | None:
    """The list on screen in a few numbers, so the list of videos can say
    "11 cuts are ready to review" without carrying a transcript per row:
    the cuts that are on, by reason, and how long the person talks in them.
    The pauses that also go are measured on the audio, at Apply."""
    if not video.cut:
        return None
    words = (video.transcript or {}).get("captions") or []
    on = [c for c in video.cut.get("cuts", []) if not c.get("off")]
    by_reason: dict[str, int] = {}
    spoken_ms = 0
    for c in on:
        by_reason[c["why"]] = by_reason.get(c["why"], 0) + 1
        first, last = c["words"]
        if 0 <= first <= last < len(words):
            spoken_ms += max(0, words[last]["endMs"] - words[first]["startMs"])
    return {"on": len(on), "by_reason": by_reason, "spoken_seconds": round(spoken_ms / 1000, 1)}


def _kept_seconds(video: EditorVideo) -> float | None:
    """How long the applied cut is, as the computer measured it at Apply."""
    return ((video.applied or {}).get("compiled") or {}).get("seconds", {}).get("cut")


def _summary(video: EditorVideo) -> dict:
    """A row of the list: everything but the words."""
    return {
        "id": str(video.id),
        "project_id": str(video.project_id),
        "title": video.title,
        "status": video.status,
        "folder": video.folder,
        "path": video.path,
        "probe": video.probe,
        "words": len(video.transcript["captions"]) if video.transcript else 0,
        "cuts": _cut_counts(video),
        "kept_seconds": _kept_seconds(video),
        "render": video.render,
        "created_at": video.created_at.isoformat(),
        "updated_at": video.updated_at.isoformat(),
    }


def _full(video: EditorVideo) -> dict:
    """One video, with what the page hands the helper next: ``spec`` is the
    ``cut`` job's input for the list on screen, and ``list_id`` names that
    exact list for Apply."""
    spec = videos.spec_of(video)
    return {
        **_summary(video),
        "transcript": video.transcript,
        "cut": video.cut,
        "spec": spec,
        "list_id": videos.spec_id(spec) if spec else None,
        "applied": video.applied,
        "kit": video.kit,
    }


def _video(session: Session, user: User, video_id: UUID) -> EditorVideo:
    return get_project_row_for_user(session, user, EditorVideo, video_id, label="Video")


def _conflict(exc: videos.EditorConflict) -> HTTPException:
    return HTTPException(HTTP_409_CONFLICT, detail={"reason": exc.code, "message": _CONFLICTS[exc.code]})


# Sentences a person can act on; the page keys its own copy on ``reason``.
_CONFLICTS = {
    "has_cuts": "This video already has a cut list. Add the recording again to transcribe it afresh.",
    "no_transcript": "Transcribe the video first.",
    "no_cut": "There is no cut list to apply yet.",
    "stale": "The cut list changed. Review it and apply again.",
    "not_applied": "Apply a cut list first.",
}


def _model_run(user: User, user_keys: dict) -> JobRun:
    """The model and key a cut list or a kit runs on: the caller's own, by the
    same resolution as every other run (``resolve_job_run``)."""
    _MODEL_CALLS_PER_USER.enforce(str(user.id), _MODEL_CALLS_DETAIL)
    settings = get_model_settings(user.id)
    run = resolve_job_run(
        Job.EDITING,
        engine_override=settings.engine,
        user_keys=user_keys,
        stored_keys=stored_keys_for(user.id),
        tier_map=settings.tiers,
        auto_fallback=settings.auto_fallback,
        log_prefix="editor",
    )
    if not run.api_key:
        # The one credential the gate returns without a key (the operator's
        # `claude` login) cannot drive a LangChain call.
        raise ProviderKeyRequired(
            run.provider,
            f"The editor needs a {run.provider.value} API key. Add your key in Settings → Providers.",
        )
    return run


def _release(session: Session) -> None:
    """Hand the connection back before a model call. A cut list for a long
    recording takes minutes, and the read that preceded it would otherwise
    hold a connection open in a transaction for all of them. The video is
    read again afterwards, so one deleted meanwhile is a 404, not a write."""
    session.commit()


def _llm(run: JobRun):
    from agents.core.lc import resolve_chat_model

    # Temperature 0: the same recording and level should give the same list.
    return resolve_chat_model(run.provider, run.model, run.api_key, temperature=0)


# ---------------------------------------------------------------------------
# Videos
# ---------------------------------------------------------------------------


@router.get("/videos")
def list_videos(
    project_id: UUID,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> list[dict]:
    get_project_for_user(project_id, user, session)
    return [_summary(v) for v in videos.list_videos(session, project_id)]


@router.post("/videos", status_code=201)
def add_video(
    body: NewVideo,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> dict:
    """A recording the person picked in an attached folder, with what the
    helper's probe said about it."""
    get_project_for_user(body.project_id, user, session)
    video = videos.create_video(
        session,
        project_id=body.project_id,
        user=user,
        title=body.title,
        folder=body.folder.model_dump(),
        path=body.path,
        probe=body.probe.model_dump(),
    )
    capture_event("editor_video_added", {"seconds": round(body.probe.seconds)})
    return _full(video)


@router.get("/videos/{video_id}")
def get_video(
    video_id: UUID,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> dict:
    return _full(_video(session, user, video_id))


@router.patch("/videos/{video_id}")
def rename_video(
    video_id: UUID,
    body: Rename,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> dict:
    return _full(videos.rename(session, _video(session, user, video_id), body.title))


@router.delete("/videos/{video_id}", status_code=204)
def delete_video(
    video_id: UUID,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> None:
    videos.delete_video(session, _video(session, user, video_id), user)


# ---------------------------------------------------------------------------
# Words, then a cut list
# ---------------------------------------------------------------------------


@router.put("/videos/{video_id}/transcript")
def put_transcript(
    video_id: UUID,
    body: Transcript,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> dict:
    """The words, transcribed on the person's computer with their own key.
    The audio never came here; only this text does."""
    video = _video(session, user, video_id)
    try:
        video = videos.set_transcript(
            session, video, model=body.model, seconds=body.seconds,
            captions=[w.model_dump() for w in body.captions],
        )
    except videos.EditorConflict as exc:
        raise _conflict(exc) from exc
    capture_event("editor_video_transcribed", {"words": len(body.captions), "seconds": round(body.seconds)})
    return _full(video)


@router.post("/videos/{video_id}/cut/propose")
async def propose_cut(
    video_id: UUID,
    body: Propose,
    user: User = Depends(get_current_user),
    user_keys: dict = Depends(get_user_provider_keys),
    session: Session = Depends(get_session),
) -> dict:
    """Ask a model for a cut list at ``level``. It replaces the list on
    screen and cuts nothing: every cut is held to the words it names
    (``agents/editor/cuts.py``) and waits for Apply."""
    video = _video(session, user, video_id)
    try:
        words = videos.words_of(video)
    except videos.EditorConflict as exc:
        raise _conflict(exc) from exc
    run = _model_run(user, user_keys)
    _release(session)
    try:
        proposal = await cut_list.propose(_llm(run), words, body.level)
    except cut_list.CutProposalFailed as exc:
        raise HTTPException(HTTP_502_BAD_GATEWAY, detail=error_payload(exc)) from exc
    video = videos.set_cut(session, _video(session, user, video_id), proposal)
    capture_event("editor_cut_proposed", {
        "level": body.level.value,
        "words": len(words),
        "cuts": len(proposal["cuts"]),
        "set_aside": sum(proposal["notes"].values()),
    })
    return _full(video)


@router.put("/videos/{video_id}/cut")
def edit_cut(
    video_id: UUID,
    body: CutListEdit,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> dict:
    """The list as the person left it: a cut switched off, one of their own
    added, a chapter renamed. Still nothing is cut."""
    video = _video(session, user, video_id)
    try:
        words = videos.words_of(video)
        cut = cut_list.edited(
            words,
            body.level,
            [{"words": list(c.words), "why": c.why.value, "off": c.off} for c in body.cuts],
            [c.model_dump() for c in body.chapters],
        )
        video = videos.set_cut(session, video, cut)
    except videos.EditorConflict as exc:
        raise _conflict(exc) from exc
    except ValueError as exc:
        raise HTTPException(422, detail={"reason": "bad_cut", "message": str(exc)}) from exc
    return _full(video)


@router.post("/videos/{video_id}/apply")
def apply_cut(
    video_id: UUID,
    body: Apply,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> dict:
    """The person pressed Apply. ``list_id`` is the list their computer
    compiled; if the list on record is another one by now, this is a 409 and
    nothing is applied."""
    video = _video(session, user, video_id)
    try:
        video = videos.apply(session, video, user, list_id=body.list_id, compiled=body.compiled.model_dump())
    except videos.EditorConflict as exc:
        raise _conflict(exc) from exc
    capture_event("editor_cut_applied", {
        "level": video.cut.get("level"),
        "cuts": sum(1 for c in video.cut["cuts"] if not c.get("off")),
        "switched_off": sum(1 for c in video.cut["cuts"] if c.get("off")),
        "seconds_before": round(body.compiled.seconds.source),
        "seconds_after": round(body.compiled.seconds.cut),
    })
    return _full(video)


# ---------------------------------------------------------------------------
# After Apply: the file, and what goes beside it
# ---------------------------------------------------------------------------


@router.post("/videos/{video_id}/render")
def record_render(
    video_id: UUID,
    body: Rendered,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> dict:
    """The person's computer finished rendering. This records where the file
    is inside their folder; the file itself stays there."""
    video = _video(session, user, video_id)
    try:
        video = videos.record_render(session, video, user, out=body.out, seconds=body.seconds)
    except videos.EditorConflict as exc:
        raise _conflict(exc) from exc
    capture_event("editor_video_rendered", {"seconds": round(body.seconds)})
    return _full(video)


@router.post("/videos/{video_id}/kit")
async def write_kit(
    video_id: UUID,
    user: User = Depends(get_current_user),
    user_keys: dict = Depends(get_user_provider_keys),
    session: Session = Depends(get_session),
) -> dict:
    """Titles, a description and tags for the cut that was applied, written
    from the words that are left."""
    video = _video(session, user, video_id)
    try:
        applied = videos.applied_of(video)
        words = videos.words_of(video)
    except videos.EditorConflict as exc:
        raise _conflict(exc) from exc
    run = _model_run(user, user_keys)
    chapters = applied["compiled"].get("chapters") or [c["title"] for c in applied["cut"]["chapters"]]
    spoken = kept_text(words, applied["cut"]["cuts"])
    _release(session)
    kit = await kit_writer.write_kit(_llm(run), spoken, chapters)
    if kit is None:
        raise HTTPException(HTTP_502_BAD_GATEWAY, detail={"reason": "kit_failed", "message": "The kit could not be written. Try again."})
    try:
        video = videos.set_kit(session, _video(session, user, video_id), kit)
    except videos.EditorConflict as exc:
        raise _conflict(exc) from exc
    capture_event("editor_kit_written")
    return _full(video)


@router.put("/videos/{video_id}/kit")
def edit_kit(
    video_id: UUID,
    body: KitEdit,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> dict:
    video = _video(session, user, video_id)
    try:
        video = videos.set_kit(session, video, kit_writer.tidy(body.model_dump()))
    except videos.EditorConflict as exc:
        raise _conflict(exc) from exc
    return _full(video)
