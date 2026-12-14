"""The device bridge: an agent's file work, done on the person's own computer.

A folder attached to a chat lives on the person's disk, and the run lives
here. Every operation on it is one ``device_call``: this module emits the
event, the desktop page runs the shell command and posts the result to
``POST /api/agents/{type}/sessions/{id}/device-calls/{call_id}``, and the tool
gets it back, all inside the turn (issue #603).

The transport is an in-process Future, the one ``render_slide`` uses
(``agents/content/tools.py``), and deliberately not a LangGraph interrupt: a
pause ends the streamed turn and marks the run "paused" on every call, which
is right for a question to a person and wrong for a file read that takes
milliseconds. Moving a file to the Trash, or editing one the agent did not
make, is the person's decision: ``device_backend.py`` asks on an approval card
(that one is a pause) and only a yes becomes a device call here.

Framework-free on purpose (``tests/test_harness_boundaries.py``): this holds
the contract (what is asked, what may come back, how a path is named) and
``agents/core/device_backend.py`` binds it to the harness's file tools.

What the cloud never holds: an absolute path. The agent names a file as
``/folders/<mount>/<path inside it>``; the session knows each mount by a
display name and the grant id the shell issued, and the shell alone maps a
grant to a directory. A path is normalised here and refused if it climbs out
of its folder, and the shell checks again against the real directory,
symlinks resolved, because a check made in the cloud cannot see the disk.
"""

from __future__ import annotations

import asyncio
import base64
import binascii
import logging
import re
from dataclasses import dataclass
from enum import StrEnum
from typing import Any, Awaitable, Callable
from uuid import uuid4

from agents.core.events import AgentEvent

logger = logging.getLogger(__name__)

EmitFn = Callable[[dict], Awaitable[None]]

# Where attached folders appear to the agent. Everything else in its file
# tools stays the virtual scratch space (graph state), as before.
FOLDERS_ROOT = "/folders/"

# A file operation on a local disk answers in milliseconds; reading a large
# export or searching a deep tree takes seconds. Past this the desktop app is
# not answering (closed, asleep, a browser tab), and the tool says so rather
# than holding the turn.
DEVICE_CALL_TIMEOUT = 30.0

# A chat that needs more folders than this is a project, not a chat.
MAX_FOLDERS = 8
# What a mount name may be, after cleaning: the folder's own name, made safe
# to sit in a path the model writes.
_MOUNT_MAX = 48
_UNSAFE = re.compile(r"[^\w .,()+&'-]+", re.UNICODE)


class DeviceOp(StrEnum):
    """What the shell is asked to do. Each is one fixed command; there is no
    way to ask it to run anything else (no shell, issue #603)."""

    LS = "ls"
    READ = "read"
    WRITE = "write"
    EDIT = "edit"
    GLOB = "glob"
    GREP = "grep"
    # A piece of a file as it is, base64: a picture, a clip, or a PDF, deck or
    # spreadsheet for ``service/documents.py``'s readers, which READ refuses as
    # not text. Asked for by ``fetch_file`` alone, never by a file tool, so no
    # model call carries the bytes. Shells from before 0.8.2
    # answer ``failed``.
    BYTES = "bytes"
    # A picture or a clip Duct made, put in the folder as a new file so it can be
    # cut together with what is there (``send_file``). Media files only, never
    # over anything, in pieces like BYTES. Shells from before 0.11 answer ``failed``.
    SAVE = "save"
    # Editor Studio's render helper, for an agent: started, then asked about
    # (``run_job``). The page runs these, not the shell's folder command
    # (``app/src/lib/deviceJobs.js``), and only the jobs in ``DeviceJob``.
    JOB_START = "job_start"
    JOB_WAIT = "job_wait"
    JOB_CANCEL = "job_cancel"
    # To the system Trash, never deleted for good, and only after the person's
    # yes on a card (``device_backend.DeviceBackend.atrash``).
    TRASH = "trash"


class DeviceJob(StrEnum):
    """What an agent may have the render helper do (``engine/helper.mjs``). Its
    other two stay the person's: ``transcribe`` takes a key and ``upload``
    sends a file somewhere."""

    PROBE = "probe"
    STILLS = "stills"
    AUDIO = "audio"
    CUT = "cut"
    RENDER = "render"


class DeviceCode(StrEnum):
    """Why a device call did not do what was asked. A code, never a message:
    the agent reads a sentence built from it, and the shell's own wording (a
    path, an OS error) never reaches the model unfiltered."""

    DESKTOP_REQUIRED = "desktop_required"   # no desktop app answered
    TIMEOUT = "timeout"                     # it answered too late
    NOT_ATTACHED = "not_attached"           # no such folder on this chat
    OUTSIDE_FOLDER = "outside_folder"       # the path leaves its folder
    NOT_FOUND = "not_found"
    IS_DIRECTORY = "is_directory"
    NOT_TEXT = "not_text"                   # binary; the reader cannot show it as text
    TOO_LARGE = "too_large"
    EXISTS = "exists"                       # write refused: the file is already there
    NO_MATCH = "no_match"                   # edit: old text not found, or found more than once
    NOT_YOURS = "not_yours"                 # edit: a file Duct did not make; that change is the person's
    REVOKED = "revoked"                     # the person took the folder away
    DECLINED = "declined"                   # the person said no on the approval card
    # A job's own endings.
    NO_EDITOR = "no_editor"                 # this desktop app cannot edit video
    BUSY = "busy"                           # two renders are running already
    NO_AUDIO = "no_audio"
    CANCELLED = "cancelled"                 # the person, or quitting Duct, stopped it
    LOST = "lost"                           # the app was restarted under the job
    FAILED = "failed"                       # anything else the shell reports


# The sentence the agent reads for each code. The person sees the chat, not
# these, so they are written for the model: what happened and what to do.
CODE_WORDS: dict[str, str] = {
    DeviceCode.DESKTOP_REQUIRED: (
        "The person's computer is not connected: attached folders are reached through "
        "the Duct desktop app, and it did not answer. Tell them to open Duct for desktop "
        "to continue with this folder; do not guess at its contents."
    ),
    DeviceCode.TIMEOUT: "The desktop app did not answer in time. Try once more, then tell the person.",
    DeviceCode.NOT_ATTACHED: "No folder by that name is attached to this chat. List /folders/ to see the ones that are.",
    DeviceCode.OUTSIDE_FOLDER: "That path leaves the attached folder. Only files inside it can be reached.",
    DeviceCode.NOT_FOUND: "No such file or folder.",
    DeviceCode.IS_DIRECTORY: "That is a folder, not a file. List it instead.",
    DeviceCode.NOT_TEXT: "That file is not text, so it cannot be read this way.",
    DeviceCode.TOO_LARGE: "That file is too large to read whole. Read it in parts with offset and limit, or search it.",
    DeviceCode.EXISTS: "A file already has that name. Choose another name; files you did not make are not overwritten.",
    DeviceCode.NO_MATCH: "The text to replace was not found exactly once. Read the file again and copy the text exactly.",
    DeviceCode.NOT_YOURS: (
        "That file was not made by Duct, so it is not changed here. Write your version as a new "
        "file beside it, or ask the person to make the change."
    ),
    DeviceCode.REVOKED: "The person removed this folder from Duct. Do not use it again in this chat.",
    DeviceCode.DECLINED: (
        "The person said no, so the file is as it was. Carry on without this change, and do not "
        "ask again for the same one in this chat."
    ),
    DeviceCode.NO_EDITOR: (
        "This computer's Duct desktop app cannot edit video. Tell the person to update Duct for "
        "desktop; Editor Studio says what is missing."
    ),
    DeviceCode.BUSY: "The computer is already busy with two other videos. Wait for one to finish, then try again.",
    DeviceCode.NO_AUDIO: "That file has no sound in it.",
    DeviceCode.CANCELLED: "It was stopped before it finished. Ask the person before starting it again.",
    DeviceCode.LOST: "Duct was restarted while that was running, so there is no result. Try once more.",
    DeviceCode.FAILED: "The computer could not do that.",
}


class DevicePathError(ValueError):
    """A path the agent wrote that names no place inside an attached folder."""

    def __init__(self, code: DeviceCode) -> None:
        super().__init__(code.value)
        self.code = code


@dataclass(frozen=True)
class AttachedFolder:
    """One folder on one chat, as the cloud knows it: a name to show and the
    shell's grant id. Never a path."""

    grant_id: str
    name: str


def mount_name(name: str, taken: set[str] | frozenset[str] = frozenset()) -> str:
    """The folder's name as it appears under ``/folders/``: readable, safe in a
    path, and unique on this chat ("Exports", then "Exports 2")."""
    base = _UNSAFE.sub(" ", str(name or "")).strip(" .") or "Folder"
    base = re.sub(r"\s+", " ", base)[:_MOUNT_MAX].strip(" .") or "Folder"
    candidate, n = base, 2
    while candidate.casefold() in {t.casefold() for t in taken}:
        candidate = f"{base} {n}"
        n += 1
    return candidate


def mount_folders(folders: list[dict] | list[AttachedFolder]) -> dict[str, AttachedFolder]:
    """The chat's folders keyed by mount name, in the order given, at most
    ``MAX_FOLDERS``. A grant listed twice is mounted once."""
    mounts: dict[str, AttachedFolder] = {}
    seen: set[str] = set()
    for raw in folders:
        folder = raw if isinstance(raw, AttachedFolder) else AttachedFolder(
            grant_id=str((raw or {}).get("grant_id") or "").strip(),
            name=str((raw or {}).get("name") or ""),
        )
        if not folder.grant_id or folder.grant_id in seen:
            continue
        seen.add(folder.grant_id)
        mounts[mount_name(folder.name, set(mounts))] = folder
        if len(mounts) >= MAX_FOLDERS:
            break
    return mounts


def split_path(path: str) -> tuple[str, str]:
    """``/<mount>/<rest>`` (as the harness hands it, the ``/folders`` prefix
    already stripped) to ``(mount, rest)``, ``rest`` relative and normalised
    with ``/`` separators. ``("", "")`` is the folders root itself.

    Refuses what could name a place outside the folder before it reaches the
    shell: ``..`` anywhere, a NUL, a backslash (a Windows separator the shell
    would honour), and a drive or UNC prefix. ``.`` segments and doubled
    slashes are dropped.
    """
    text = str(path or "")
    if "\x00" in text or "\\" in text:
        raise DevicePathError(DeviceCode.OUTSIDE_FOLDER)
    parts = [p for p in text.split("/") if p not in ("", ".")]
    if any(p == ".." for p in parts):
        raise DevicePathError(DeviceCode.OUTSIDE_FOLDER)
    if parts and re.fullmatch(r"[A-Za-z]:", parts[0]):
        raise DevicePathError(DeviceCode.OUTSIDE_FOLDER)
    if not parts:
        return "", ""
    return parts[0], "/".join(parts[1:])


def folders_note(mounts: dict[str, AttachedFolder]) -> str:
    """What the agent is told about this chat's folders, in its user turn.
    Names only: the agent never needs to know where a folder is on disk."""
    if not mounts:
        return ""
    lines = "\n".join(f"- {FOLDERS_ROOT}{name}/" for name in mounts)
    return (
        "<attached_folders>\n"
        "Folders on the person's computer, attached to this chat. Read and search them "
        "with your file tools at these paths; write what you make into them. Nothing "
        "outside them can be reached.\n"
        f"{lines}\n"
        "</attached_folders>"
    )


# The note for a chat whose folders were all taken away, so an agent told
# about one earlier stops reaching for it.
NO_FOLDERS_NOTE = (
    "<attached_folders>\nNo folders are attached to this chat any more. "
    "Do not use /folders/ paths.\n</attached_folders>"
)

# Where a conversation keeps the folders it was given (``AgentConversation.meta``),
# so a reopened chat comes back with them and a browser can show which folders
# it worked in. Names and grant ids, never a path.
META_KEY = "folders"


def folders_change_note(session: Any) -> str:
    """The note this turn should carry about the chat's folders, or "" when the
    agent already knows the current list. Marks the list as told, so the next
    turn does not repeat it."""
    mounts = getattr(session, "folders", None) or {}
    current = tuple(sorted(mounts))
    if current == tuple(getattr(session, "folders_announced", ()) or ()):
        return ""
    session.folders_announced = current
    return folders_note(mounts) or NO_FOLDERS_NOTE


def folders_to_meta(mounts: dict[str, AttachedFolder]) -> list[dict]:
    """The chat's folders as a conversation stores them, in mount order."""
    return [{"grant_id": f.grant_id, "name": f.name} for f in mounts.values()]


def folders_from_meta(meta: Any) -> dict[str, AttachedFolder]:
    """The folders a stored conversation was given, mounted again. Anything
    malformed in ``meta`` is skipped rather than trusted."""
    raw = (meta or {}).get(META_KEY) if isinstance(meta, dict) else None
    if not isinstance(raw, list):
        return {}
    return mount_folders([r for r in raw if isinstance(r, dict)])


def device_error(code: str, detail: str = "") -> dict:
    """A failed result, in the one shape every caller reads."""
    known = code if code in CODE_WORDS else DeviceCode.FAILED.value
    return {"ok": False, "code": known, "message": CODE_WORDS[known] + (f" ({detail})" if detail else "")}


async def call_device(
    session: Any,
    emit: EmitFn,
    op: DeviceOp,
    *,
    mount: str,
    path: str = "",
    timeout: float = DEVICE_CALL_TIMEOUT,
    **args: Any,
) -> dict:
    """Ask the person's computer to do one thing in one attached folder.

    Returns the shell's result (``{"ok": True, ...}``) or a failure from
    ``device_error``. Never raises for anything the person or the computer
    did: a missing desktop app is an answer the agent relays, not a crash.
    """
    mounts: dict[str, AttachedFolder] = getattr(session, "folders", None) or {}
    folder = mounts.get(mount)
    if folder is None:
        return device_error(DeviceCode.NOT_ATTACHED)
    futures: dict = getattr(session, "device_calls", None)
    if futures is None:
        return device_error(DeviceCode.DESKTOP_REQUIRED)

    call_id = uuid4().hex
    fut: asyncio.Future = asyncio.get_running_loop().create_future()
    futures[call_id] = fut
    try:
        await emit({
            "event": AgentEvent.DEVICE_CALL,
            "session_id": getattr(session, "session_id", ""),
            "call_id": call_id,
            "op": str(op),
            "grant_id": folder.grant_id,
            "path": path,
            "args": args,
        })
        result = await asyncio.wait_for(asyncio.shield(fut), timeout=timeout)
    except asyncio.TimeoutError:
        logger.info("device: %s on %s timed out", op, mount)
        return device_error(DeviceCode.TIMEOUT)
    finally:
        futures.pop(call_id, None)
    return normalise_result(result)


# How much of a file one BYTES call carries. In base64 it is two thirds of what
# the session route takes in one answer, and the shell caps it the same.
FETCH_CHUNK_BYTES = 512 * 1024
# Calls in flight at once. A clip is a couple of hundred of them, and the
# person's upload is the slow part, not the disk.
FETCH_PARALLEL = 4


async def fetch_file(session: Any, emit: EmitFn, path: str, *, max_bytes: int) -> dict:
    """One file out of an attached folder, whole: ``{"ok": True, "data": bytes,
    "name": ...}`` or a failure from ``device_error``.

    ``path`` is what the agent writes, ``/folders/<mount>/...``. The first
    piece says how large the file is, so one past ``max_bytes`` costs a single
    call; the rest come in parallel. A file that changed size on the way is
    refused rather than stitched together from two versions.
    """
    try:
        mount, rel = split_path(str(path or "").strip().removeprefix(FOLDERS_ROOT.rstrip("/")))
    except DevicePathError as err:
        return device_error(err.code)
    if not rel:
        return device_error(DeviceCode.IS_DIRECTORY if mount else DeviceCode.NOT_ATTACHED)

    async def piece(offset: int) -> tuple[bytes, int] | dict:
        result = await call_device(
            session, emit, DeviceOp.BYTES, mount=mount, path=rel, offset=offset, limit=FETCH_CHUNK_BYTES,
        )
        if not result.get("ok"):
            return result
        try:
            return base64.b64decode(str(result.get("data") or ""), validate=True), int(result["size"])
        except (binascii.Error, KeyError, TypeError, ValueError):
            return device_error(DeviceCode.FAILED)

    first = await piece(0)
    if isinstance(first, dict):
        return first
    head, size = first
    if size > max_bytes:
        # The size, so a caller can say by how much.
        return {**device_error(DeviceCode.TOO_LARGE), "size": size}
    gate = asyncio.Semaphore(FETCH_PARALLEL)

    async def rest(offset: int) -> tuple[bytes, int] | dict:
        async with gate:
            return await piece(offset)

    pieces = await asyncio.gather(*(rest(at) for at in range(len(head), size, FETCH_CHUNK_BYTES))) if head else []
    data = [head]
    for got in pieces:
        if isinstance(got, dict):
            return got
        data.append(got[0])
    whole = b"".join(data)
    if len(whole) != size or any(not isinstance(got, dict) and got[1] != size for got in pieces):
        return device_error(DeviceCode.FAILED, "the file changed while it was being read")
    return {"ok": True, "data": whole, "name": rel.rsplit("/", 1)[-1]}


async def send_file(session: Any, emit: EmitFn, mount: str, path: str, data: bytes) -> dict:
    """``data`` as a new file at ``path`` in an attached folder, or a failure
    from ``device_error``. One piece after another: each goes on the end of the
    last, and the shell refuses one out of turn."""
    for offset in range(0, max(len(data), 1), FETCH_CHUNK_BYTES):
        result = await call_device(
            session, emit, DeviceOp.SAVE, mount=mount, path=path, offset=offset,
            data=base64.b64encode(data[offset : offset + FETCH_CHUNK_BYTES]).decode("ascii"),
        )
        if not result.get("ok"):
            return result
    return {"ok": True, "path": path}


# The page holds one JOB_WAIT open this long before it says "still running", so
# a render of ten minutes is thirty calls and not six hundred.
JOB_HOLD = 20.0
# What the page gets to answer in. A page that closed mid-render is found out
# here, not when the whole job's time is up; the job itself goes on, and a page
# opened again answers for it, because the shell keeps the job by its id.
JOB_CALL_TIMEOUT = JOB_HOLD + DEVICE_CALL_TIMEOUT
JOB_LOST_AFTER = 3


async def run_job(session: Any, emit: EmitFn, mount: str, job: DeviceJob, request: dict, *, timeout: float) -> dict:
    """One job of the render helper, start to end: ``{"ok": True, "result":
    ...}`` or a failure from ``device_error``. Stopping the turn stops the job."""
    started = await call_device(session, emit, DeviceOp.JOB_START, mount=mount, job=str(job), request=request)
    if not started.get("ok"):
        return started
    job_id = str(started.get("job_id") or "")
    until = asyncio.get_running_loop().time() + timeout
    unanswered = 0
    try:
        while asyncio.get_running_loop().time() < until:
            seen = await call_device(
                session, emit, DeviceOp.JOB_WAIT, mount=mount, timeout=JOB_CALL_TIMEOUT,
                job_id=job_id, hold_ms=int(JOB_HOLD * 1000),
            )
            if seen.get("ok") and seen.get("state") == "done":
                return {"ok": True, "result": seen.get("result") or {}}
            if seen.get("ok"):
                unanswered = 0
                continue
            unanswered += 1
            if seen.get("code") != DeviceCode.TIMEOUT or unanswered >= JOB_LOST_AFTER:
                return seen
    except asyncio.CancelledError:
        await _stop_job(session, emit, mount, job_id)
        raise
    await _stop_job(session, emit, mount, job_id)
    return device_error(DeviceCode.TIMEOUT)


async def _stop_job(session: Any, emit: EmitFn, mount: str, job_id: str) -> None:
    """Said, not waited for: whoever stopped the turn is not kept for an answer."""
    folder = (getattr(session, "folders", None) or {}).get(mount)
    if folder is None:
        return
    try:
        await emit({
            "event": AgentEvent.DEVICE_CALL, "session_id": getattr(session, "session_id", ""), "call_id": uuid4().hex,
            "op": str(DeviceOp.JOB_CANCEL), "grant_id": folder.grant_id, "path": "", "args": {"job_id": job_id},
        })
    except Exception:  # noqa: BLE001 — the job ends by itself if this never arrives
        logger.info("device: job %s not told to stop", job_id, exc_info=True)


def normalise_result(result: Any) -> dict:
    """What the page posted, held to the result shape. A failure keeps only its
    code: the shell's own message names local paths and OS errors, which are
    not the model's business and not the cloud's."""
    if not isinstance(result, dict):
        return device_error(DeviceCode.FAILED)
    if result.get("ok") is True:
        return {k: v for k, v in result.items() if k != "message"}
    return device_error(str(result.get("code") or DeviceCode.FAILED))


def resolve_device_call(session: Any, call_id: str, result: dict) -> bool:
    """Hand the page's answer to the waiting call. False when nothing is
    waiting for that id (it timed out, or it was answered already)."""
    futures: dict = getattr(session, "device_calls", None) or {}
    fut = futures.get(call_id)
    if fut is None or fut.done():
        return False
    fut.set_result(result)
    return True
