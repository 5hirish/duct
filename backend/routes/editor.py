"""Editor Studio endpoints: /api/editor/* (Bearer JWT), issue #599.

The recording stays on the person's computer, so nothing here keeps or serves
a file; a transcript's voice passes through a few minutes at a time on its way
to the person's own speech model. The page reports what the desktop shell's render helper did (probe,
transcript, compiled cut, render) and asks for the two things a model writes
(the cut list and the publishing kit), each on the caller's own provider key. Publishing follows the same split: the
computer sends the finished file to the scheduler itself, and these routes
only ask the scheduler where it goes and, on a member's click, create the post
(``service/editor_publish.py``).

Every route is membership-checked (``service/membership``): a project named in
the request, or a video read through its own ``project_id``. A non-member
gets 404. ``POST .../apply`` is the approval gate and is only ever this
route: see ``service/editor.py``.
"""

from __future__ import annotations

import base64
import binascii
import posixpath
import re
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import (
    AfterValidator,
    BaseModel,
    BeforeValidator,
    ConfigDict,
    Field,
    SerializerFunctionWrapHandler,
    StrictBool,
    StringConstraints,
    model_serializer,
    model_validator,
)
from sqlmodel import Session
from starlette.status import HTTP_409_CONFLICT, HTTP_502_BAD_GATEWAY

from agents.core.codex import is_plan_credential
from agents.core.errors import error_payload
from agents.tools.video import cuts as cut_list
from agents.editor import kit as kit_writer
from agents.tools.video.cut_list import CutLevel, CutReason
from agents.tools.video.words import MAX_MARKS, kept_text
from agents.engines import JobRun, ProviderKeyRequired, resolve_job_run
from agents.models import served_model
from agents.tiers import Job
from db.session import get_session
from models.auth import User
from models.editor import EditorVideo, PublishState
from models.project import Project
from service import editor as videos
from service import editor_publish as publishing
from service import speech
from service.auth import get_current_user, get_user_provider_keys
from service.membership import get_project_for_user, get_project_row_for_user
from service.model_settings import get_model_settings
from service.provider_keys import stored_keys_for
from service.publishers.base import PublisherError, Visibility
from service.ratelimit import RateLimit
from service.usage import recorded

router = APIRouter(prefix="/editor", tags=["editor"], dependencies=[Depends(get_current_user)])

# A cut list or a kit is one to a few heavy-tier calls on the caller's key.
# Nobody asks for twenty in ten minutes; a page stuck in a loop would.
_MODEL_CALLS_PER_USER = RateLimit(limit=20, window_seconds=600.0)
_MODEL_CALLS_DETAIL = "That is a lot of cut lists in a row. Try again in a few minutes."

# A ticket is one call to the scheduler on the project owner's key. A person
# sends a video or two; a page stuck in a loop asks for hundreds.
_TICKETS_PER_USER = RateLimit(limit=12, window_seconds=600.0)
_TICKETS_DETAIL = "That is a lot of uploads in a row. Try again in a few minutes."

# A piece is five minutes of voice, so this is ten hours of recording in ten minutes.
_PIECES_PER_USER = RateLimit(limit=120, window_seconds=600.0)
_PIECES_DETAIL = "That is a lot of audio in a row. Try again in a few minutes."
# The helper's five-minute piece is 1.8 MB (48 kbit/s); the JSON carries it as base64.
MAX_PIECE_CHARS = 8_000_000

# What a compile or a transcript may carry. The helper holds the same lines
# for its own input (engine/lib/guard.mjs); these stop a page sending more.
MAX_CUTS = 20_000
MAX_RANGES = 40_000
MAX_CHAPTERS = 100
MAX_SECONDS = 1_000_000
# Far above any scheduler's own cap, which is checked per destination.
MAX_UPLOAD_BYTES = 64 * 1024**3
# YouTube's own cap on a custom thumbnail. The helper's frame is a tenth of it.
MAX_THUMBNAIL_BYTES = 2 * 1024**2
_MAX_THUMBNAIL_CHARS = -(-MAX_THUMBNAIL_BYTES // 3) * 4
_JPEG_START = b"\xff\xd8\xff"
# The most a scheduler takes of a caption file. An hour of talk is about 100 KB.
MAX_CAPTION_BYTES = 1024**2
# One caption's times, as SubRip writes them: a file with none is not one.
_SRT_TIMES = re.compile(r"^\d{2,}:\d{2}:\d{2},\d{3} --> \d{2,}:\d{2}:\d{2},\d{3}\s*$", re.MULTILINE)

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


def _jpeg(value: object) -> bytes:
    """A picture the helper took, as base64: a JPEG within YouTube's size, or refused."""
    if not isinstance(value, str) or len(value) > _MAX_THUMBNAIL_CHARS:
        raise ValueError("must be a JPEG of at most 2 MB, as base64")
    try:
        data = base64.b64decode(value, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise ValueError("must be a JPEG of at most 2 MB, as base64") from exc
    if not data.startswith(_JPEG_START) or len(data) > MAX_THUMBNAIL_BYTES:
        raise ValueError("must be a JPEG of at most 2 MB, as base64")
    return data


Jpeg = Annotated[bytes, BeforeValidator(_jpeg)]


def _srt_path(value: str) -> str:
    if not value.lower().endswith(".srt"):
        raise ValueError("must be a .srt file")
    return value


def _srt(value: str) -> str:
    """A caption file as the helper writes it: SubRip text a scheduler will
    take. Its words are the person's own and go to their own channel, so the
    shape is checked and the words are not."""
    if len(value.encode()) > MAX_CAPTION_BYTES or "\x00" in value or not _SRT_TIMES.search(value):
        raise ValueError("must be a SubRip caption file of at most 1 MB")
    return value


SrtPath = Annotated[RelativePath, AfterValidator(_srt_path)]
Srt = Annotated[str, AfterValidator(_srt)]
# A language as a platform labels a caption track: two letters, then any
# region or script ("en", "pt-BR", "zh-Hant").
Language = Annotated[str, StringConstraints(pattern=r"^[a-z]{2}(-[A-Za-z0-9]{2,8}){0,2}$", max_length=20)]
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
    """One word and when it is said. ``endMs`` often runs into the pause
    after the word: a speech model says a word ends where the next begins.
    ``soundEndMs`` is where its last sound was heard, from a computer that
    listened for it (#966); absent from every other transcript. The helper
    places a cut's edge by it (``heardUntil`` in engine/lib/cut.mjs)."""

    text: Annotated[str, StringConstraints(min_length=1, max_length=200)]
    startMs: Annotated[float, Field(ge=0, le=1e9)]
    endMs: Annotated[float, Field(ge=0, le=1e9)]
    soundEndMs: Annotated[float, Field(ge=0, le=1e9)] | None = None

    @model_validator(mode="after")
    def _ends_after_it_starts(self) -> Word:
        if self.endMs < self.startMs or not self.text.strip():
            raise ValueError("a word needs text and an end at or after its start")
        if self.soundEndMs is not None and not self.startMs <= self.soundEndMs <= self.endMs:
            raise ValueError("a word's sound ends between its start and its end")
        return self


class Transcript(_Body):
    """The helper's ``transcribe`` result."""

    model: Annotated[str, StringConstraints(min_length=1, max_length=200)]
    seconds: Seconds
    captions: Annotated[list[Word], Field(min_length=1, max_length=videos.MAX_WORDS)]


class WordFix(_Body):
    """A word as the person spells it. One entry may become two words ("Duct app"); it stays one place in the list."""

    at: Annotated[int, Field(ge=0, lt=videos.MAX_WORDS)]
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80, pattern=r"^[^\x00-\x1f]+$")]


class WordFixes(_Body):
    words: Annotated[list[WordFix], Field(min_length=1, max_length=2000)]


class Propose(_Body):
    level: CutLevel = CutLevel.MEDIUM
    # The moments the person marked while they recorded, in milliseconds of the recording. The page
    # reads them from the take on the person's computer; the model is shown where each falls.
    marks: Annotated[list[Annotated[int, Field(ge=0, le=MAX_SECONDS * 1000)]], Field(max_length=MAX_MARKS)] = []


class CutEdit(_Body):
    words: tuple[Annotated[int, Field(ge=0)], Annotated[int, Field(ge=0)]]
    why: CutReason = CutReason.YOURS
    off: bool = False


class ChapterEdit(_Body):
    word: Annotated[int, Field(ge=0)]
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]


Pixel = Annotated[int, Field(ge=0, le=20_000)]


def _depth(value: float) -> float:
    if value not in videos.ZOOM_DEPTHS:
        raise ValueError(f"a zoom is one of {', '.join(map(str, videos.ZOOM_DEPTHS))} deep")
    return value


class ZoomEdit(_Body):
    """A zoom the person kept or skipped, as the helper suggested it from their
    clicks (``probe``'s ``zooms``) and at the depth they picked. Times are
    seconds in the recording; ``x``/``y`` and the path are its pixels."""

    start: Seconds
    end: Seconds
    click: Seconds
    x: Pixel
    y: Pixel
    path: Annotated[list[tuple[Seconds, Pixel, Pixel]], Field(max_length=videos.MAX_ZOOM_POINTS)] | None = None
    depth: Annotated[float, AfterValidator(_depth)] = videos.ZOOM_DEPTH
    kept: bool

    @model_validator(mode="after")
    def _in_order(self) -> ZoomEdit:
        if not self.start <= self.click <= self.end or self.end - self.start > videos.MAX_ZOOM_SECONDS or self.end == self.start:
            raise ValueError("a zoom starts, is clicked and ends in that order, and lasts at most an hour")
        return self


class CutListEdit(_Body):
    """The list as the person left it: word numbers and reasons only. The text
    of each cut is read from the transcript, never taken from the page.
    ``zooms`` left out keeps the zooms already decided, ``look`` left out
    keeps the look already chosen (``plain`` chooses none), and ``captions``
    left out keeps the words on the video or off it, as they were."""

    level: CutLevel
    cuts: Annotated[list[CutEdit], Field(max_length=MAX_CUTS)]
    chapters: Annotated[list[ChapterEdit], Field(max_length=MAX_CHAPTERS)] = []
    zooms: Annotated[list[ZoomEdit], Field(max_length=videos.MAX_ZOOMS)] | None = None
    look: Annotated[str, StringConstraints(pattern=videos.LOOK_ID)] | None = None
    captions: StrictBool | None = None


class Range(_Body):
    """A piece of the recording that stays. A wait the helper keeps (a page
    loading, an agent answering) plays fast with its sound off: ``speed`` and
    ``mute`` are on those pieces only, in the helper's own bounds
    (``guardEdit`` in engine/lib/guard.mjs)."""

    start: Seconds
    end: Seconds
    speed: Annotated[float, Field(ge=0.1, le=100)] | None = None
    mute: bool | None = None

    @model_serializer(mode="wrap")
    def _only_what_was_said(self, handler: SerializerFunctionWrapHandler) -> dict:
        # Stored as sent: an ordinary piece stays {start, end}, as before waits.
        return {k: v for k, v in handler(self).items() if v is not None}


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
    # Words of a habit cut the helper left in, because no quiet join was beside them: `[index, why]`.
    kept: Annotated[list[tuple[Annotated[int, Field(ge=0)], Annotated[str, StringConstraints(max_length=40)]]], Field(max_length=MAX_CUTS)] | None = None


class Apply(_Body):
    list_id: Annotated[str, StringConstraints(min_length=16, max_length=16)]
    compiled: Compiled


class KitEdit(_Body):
    titles: Annotated[list[Annotated[str, StringConstraints(max_length=200)]], Field(max_length=10)] = []
    description: Annotated[str, StringConstraints(max_length=5000)] = ""
    tags: Annotated[list[Annotated[str, StringConstraints(max_length=100)]], Field(max_length=30)] = []


class Rendered(_Body):
    """``srt`` is the caption file the render wrote beside ``out``, when it
    wrote one. The helper names it after the video, and no other name is
    kept: any member writes this record, and the page of whoever publishes
    reads that file off their own computer and sends its words out. A record
    that could name any file would make one member's click publish another
    file from the folder."""

    out: RelativePath
    seconds: Seconds
    srt: SrtPath | None = None

    @model_validator(mode="after")
    def _the_videos_own(self) -> Rendered:
        if self.srt is not None and self.srt != f"{posixpath.splitext(self.out)[0]}.srt":
            raise ValueError("srt must be the video's own name with .srt")
        return self


class UploadAsk(_Body):
    """Which linked account the video goes to, and how large the file the
    computer measured is."""

    account: UUID
    bytes: Annotated[int, Field(gt=0, le=MAX_UPLOAD_BYTES)]


class CaptionsAsk(_Body):
    """The render's caption file, read off the person's computer by the page,
    and the language they said is spoken in it."""

    text: Srt
    language: Language


class PublishAsk(_Body):
    """What the person saw on the card when they pressed Publish. ``thumbnail``
    is the frame they picked, taken on their computer; without one the
    platform picks its own. ``captions`` is the caption file of the render,
    for a platform where viewers switch captions on themselves."""

    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
    description: Annotated[str, StringConstraints(max_length=5000)] = ""
    tags: Annotated[list[Annotated[str, StringConstraints(max_length=100)]], Field(max_length=30)] = []
    visibility: Visibility = Visibility.PRIVATE
    thumbnail: Jpeg | None = None
    captions: CaptionsAsk | None = None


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
        "publish": publishing.wire(video.publish),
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
        "list_id": videos.list_id_of(video.cut) if spec else None,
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
    "not_rendered": "Render the applied cut first.",
    "no_destination": "That account cannot take this video. Pick another, or link one in Content → Accounts.",
    "too_long": "The video is longer than this scheduler carries to that platform.",
    "too_large": "The file is larger than this scheduler carries to that platform.",
    "unsupported": "The scheduler does not take this kind of file. Render it as MP4.",
    "not_uploaded": "The file has not been sent yet. Publish again from Duct for desktop.",
}


def _model_run(user: User, user_keys: dict) -> JobRun:
    """The model and key a cut list or a kit runs on: the caller's own, by the
    same resolution as every other run (``resolve_job_run``)."""
    _MODEL_CALLS_PER_USER.enforce(str(user.id), _MODEL_CALLS_DETAIL)
    return _resolve_run(user, user_keys)


def _resolve_run(user: User, user_keys: dict) -> JobRun:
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
            f"The editor needs a {run.provider.value} API key. Add your key in Settings → Your AI.",
        )
    return run


def _release(session: Session) -> None:
    """Hand the connection back before a model call. A cut list for a long
    recording takes minutes, and the read that preceded it would otherwise
    hold a connection open in a transaction for all of them. The video is
    read again afterwards, so one deleted meanwhile is a 404, not a write."""
    session.commit()


# How the usage page names the editor's calls (AGENT_LABELS in app/src/lib/usageApi.js).
USAGE_AGENT = "editor"


def _billed(run: JobRun, user: User, video: EditorVideo):
    """The editor has no session, so its model calls are recorded here."""
    return recorded(
        user_id=user.id, project_id=video.project_id, agent_type=USAGE_AGENT,
        provider=run.provider.value, on_plan=is_plan_credential(run.provider, run.api_key),
    )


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
    return _full(video)


@router.get("/videos/{video_id}")
async def get_video(
    video_id: UUID,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> dict:
    """One video. A published one learns its views here, when they are old (``_with_views``)."""
    return _full(await _with_views(session, user, video_id, _video(session, user, video_id)))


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


class Piece(_Body):
    """A few minutes of the recording's voice, as the helper's ``audio`` job cut it."""

    mp3: Annotated[str, StringConstraints(min_length=1, max_length=MAX_PIECE_CHARS)]


def _speaker(user: User, user_keys: dict) -> tuple[speech.Speaker, str] | None:
    """Who transcribes for this person and on which key: their saved pick
    where a key of theirs can run it (``speech.choose``)."""
    return speech.choose(
        user_keys, stored_keys_for(user.id), preferred=get_model_settings(user.id).speech_model,
    )


def _cuts(user: User, user_keys: dict) -> tuple[bool, float | None]:
    """Whether a cut list can be made for this person, and about what it costs
    for a minute of recording: zero on a ChatGPT plan, None where Duct has no
    price for the model. ``(False, None)`` when no model of theirs can read
    the words, which is not the same as a price nobody knows."""
    try:
        run = _resolve_run(user, user_keys)
    except ProviderKeyRequired:
        return False, None
    model, plan = served_model(run.provider, run.model, run.api_key)
    return True, 0.0 if plan else cut_list.usd_per_minute(model)


@router.get("/speech")
def speech_ready(user: User = Depends(get_current_user), user_keys: dict = Depends(get_user_provider_keys)) -> dict:
    """Which of this person's keys a transcript would run on, and which
    providers would do when they have none. ``usd_per_minute`` is about what
    each step costs per minute of recording, None where that is not known.
    ``cuts_ready`` is whether the step after the transcript can run at all: a
    computer that makes its own transcripts needs no key, and the card has to
    say before she presses that marking the cuts still needs a model."""
    chosen = _speaker(user, user_keys)
    cuts_ready, cuts_usd = _cuts(user, user_keys)
    return {
        "provider": chosen[0].provider.value if chosen else None,
        "label": chosen[0].label if chosen else None,
        "works_with": [s.label for s in speech.SPEAKERS],
        "cuts_ready": cuts_ready,
        "usd_per_minute": {
            "transcribe": chosen[0].usd_per_hour / 60 if chosen else None,
            "cuts": cuts_usd,
        },
    }


@router.post("/speech")
async def transcribe_piece(
    body: Piece,
    user: User = Depends(get_current_user),
    user_keys: dict = Depends(get_user_provider_keys),
) -> dict:
    """The words in one piece, timed from its start. The audio is passed to the
    provider and dropped (``service/speech.py``)."""
    chosen = _speaker(user, user_keys)
    if chosen is None:
        raise HTTPException(HTTP_409_CONFLICT, detail={"reason": "no_key", "message": "No key here can transcribe a recording."})
    _PIECES_PER_USER.enforce(str(user.id), _PIECES_DETAIL)
    try:
        mp3 = base64.b64decode(body.mp3, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise HTTPException(422, detail={"reason": "bad_audio", "message": "That is not audio."}) from exc
    speaker, key = chosen
    try:
        words = await speech.transcribe(speaker, key, mp3)
    except speech.SpeechError as exc:
        raise HTTPException(HTTP_502_BAD_GATEWAY, detail={"reason": exc.code, "message": "The recording could not be transcribed."}) from exc
    return {"model": speaker.model, "words": [{"text": w.text, "start": w.start, "end": w.end} for w in words]}


@router.put("/videos/{video_id}/transcript")
def put_transcript(
    video_id: UUID,
    body: Transcript,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> dict:
    """The words of the whole recording, put together by the page from its pieces."""
    video = _video(session, user, video_id)
    try:
        video = videos.set_transcript(
            session, video, model=body.model, seconds=body.seconds,
            # A word nobody listened for has no sound end, and no key for one.
            captions=[w.model_dump(exclude_none=True) for w in body.captions],
        )
    except videos.EditorConflict as exc:
        raise _conflict(exc) from exc
    return _full(video)


@router.patch("/videos/{video_id}/transcript")
def correct_transcript(
    video_id: UUID,
    body: WordFixes,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> dict:
    """Words the speech model got wrong, spelled by the person. No cut moves."""
    video = _video(session, user, video_id)
    try:
        video = videos.correct_words(session, video, {w.at: w.text for w in body.words})
    except videos.EditorConflict as exc:
        raise _conflict(exc) from exc
    except ValueError as exc:
        raise HTTPException(422, detail={"reason": "bad_word", "message": str(exc)}) from exc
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
    (``agents/tools/video/cuts.py``) and waits for Apply."""
    video = _video(session, user, video_id)
    try:
        words = videos.words_of(video)
    except videos.EditorConflict as exc:
        raise _conflict(exc) from exc
    run = _model_run(user, user_keys)
    bill = _billed(run, user, video)
    _release(session)
    try:
        with bill:
            proposal = await cut_list.propose(_llm(run), words, body.level, sorted(body.marks))
    except cut_list.CutProposalFailed as exc:
        raise HTTPException(HTTP_502_BAD_GATEWAY, detail=error_payload(exc)) from exc
    video = videos.set_cut(session, _video(session, user, video_id), proposal)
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
        if body.zooms is not None:
            cut["zooms"] = sorted((z.model_dump(exclude_none=True, mode="json") for z in body.zooms), key=lambda z: z["start"])
        if body.look is not None:
            cut["look"] = None if body.look == videos.PLAIN_LOOK else body.look
        if body.captions is not None:
            cut["captions"] = body.captions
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
        video = videos.record_render(session, video, user, out=body.out, seconds=body.seconds, srt=body.srt)
    except videos.EditorConflict as exc:
        raise _conflict(exc) from exc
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
    bill = _billed(run, user, video)
    _release(session)
    with bill:
        kit = await kit_writer.write_kit(_llm(run), spoken, chapters)
    if kit is None:
        raise HTTPException(HTTP_502_BAD_GATEWAY, detail={"reason": "kit_failed", "message": "The kit could not be written. Try again."})
    try:
        video = videos.set_kit(session, _video(session, user, video_id), kit)
    except videos.EditorConflict as exc:
        raise _conflict(exc) from exc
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


# ---------------------------------------------------------------------------
# Publishing: the computer sends the file, a member's click creates the post
# ---------------------------------------------------------------------------


def _project(session: Session, video: EditorVideo) -> Project:
    return session.get(Project, video.project_id)


async def _with_views(session: Session, user: User, video_id: UUID, video: EditorVideo) -> EditorVideo:
    """The video, with its views read again from its scheduler when the count
    on record is older than ``VIEWS_FRESH_FOR``. Anything that stops the read
    leaves the video as it was: a count is something to show, never a reason
    a read fails."""
    held = video.publish or {}
    if not publishing.views_due(held):
        return video
    try:
        pub = publishing.open_held(session, _project(session, video), held)
    except videos.EditorConflict:
        return video
    _release(session)
    views = await publishing.ask_views(pub, held)
    return publishing.note_views(session, _video(session, user, video_id), held["post_id"], views)


def _refused(exc: PublisherError) -> HTTPException:
    """A scheduler's refusal, in its own words: they are written for the
    person whose account it is."""
    return HTTPException(HTTP_502_BAD_GATEWAY, detail={"reason": "scheduler_refused", "message": exc.message})


@router.get("/videos/{video_id}/publish")
async def publish_options(
    video_id: UUID,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> dict:
    """Where the finished video can go, and what became of it if it went. A
    post still going up is asked about here, so opening the tab is what
    learns that it landed; one that is up learns its views."""
    video = _video(session, user, video_id)
    held = video.publish or {}
    if held.get("state") == PublishState.PUBLISHING.value and held.get("post_id"):
        try:
            pub = publishing.open_held(session, _project(session, video), held)
        except videos.EditorConflict:
            pub = None
        if pub is not None:
            _release(session)
            remote = await publishing.ask_status(pub, held["post_id"])
            video = _video(session, user, video_id)
            if remote is not None:
                video = publishing.settle(session, video, remote)
    video = await _with_views(session, user, video_id, video)
    return {**publishing.options(session, _project(session, video)), "publish": publishing.wire(video.publish)}


@router.post("/videos/{video_id}/publish/ticket")
async def upload_ticket(
    video_id: UUID,
    body: UploadAsk,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> dict:
    """Ask the account's scheduler where the person's computer should send
    the file. Nothing is sent from here, and nothing is published: the answer
    is an address the desktop shell PUTs the file to."""
    video = _video(session, user, video_id)
    project = _project(session, video)
    try:
        destination, name, mime = publishing.prepare(session, project, video, link_id=str(body.account), size=body.bytes)
        pub = publishing.open_for(session, project, destination)
    except videos.EditorConflict as exc:
        raise _conflict(exc) from exc
    _TICKETS_PER_USER.enforce(str(user.id), _TICKETS_DETAIL)
    _release(session)
    try:
        ticket, ref = await publishing.ask_ticket(pub, name=name, mime=mime, size=body.bytes)
    except PublisherError as exc:
        raise _refused(exc) from exc
    try:
        video = videos.start_upload(
            session, _video(session, user, video_id),
            {
                "link_id": destination.link_id, "platform": destination.platform,
                "platform_label": destination.platform_label, "username": destination.username,
                "publisher": destination.publisher, "publisher_label": destination.publisher_label,
            },
            media={"id": ref.id, "mime_type": ref.mime_type}, size=body.bytes,
        )
    except videos.EditorConflict as exc:
        raise _conflict(exc) from exc
    return {"ticket": {"url": ticket.url, "headers": ticket.headers, "host": ticket.host}, "video": _full(video)}


@router.post("/videos/{video_id}/publish")
async def publish_video(
    video_id: UUID,
    body: PublishAsk,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> dict:
    """The person pressed Publish on the card. The post is created for the
    file their computer sent, with the words, the picture and the caption
    file they saw, and only by this route: no agent and no MCP tool publishes."""
    video = _video(session, user, video_id)
    try:
        held = videos.uploading_of(video)
        target = publishing.target_of(session, held)
        pub = publishing.open_held(session, _project(session, video), held)
    except videos.EditorConflict as exc:
        raise _conflict(exc) from exc
    _release(session)
    captions = publishing.CaptionFile(body.captions.text, body.captions.language) if body.captions else None
    try:
        remote, said = await publishing.send(
            pub, held, target,
            title=body.title, description=body.description, tags=body.tags, visibility=body.visibility,
            thumbnail=body.thumbnail, captions=captions,
        )
    except PublisherError as exc:
        raise _refused(exc) from exc
    try:
        video = publishing.record(
            session, _video(session, user, video_id), user, remote,
            title=body.title, visibility=body.visibility, captions=said,
        )
    except videos.EditorConflict as exc:
        raise _conflict(exc) from exc
    return _full(video)
