"""The harness half of the device bridge: deepagents' file tools on attached folders.

``DeviceBackend`` is a ``BackendProtocol`` whose every operation is a
``device_call`` (``agents/core/device.py``). It is mounted under
``/folders/`` beside the virtual scratch space, so ``ls``, ``read_file``,
``write_file``, ``edit_file``, ``glob`` and ``grep`` reach the person's
folders by path and everything else stays graph state.

What it does not have, structurally rather than by instruction: no
``execute`` (it is not a ``SandboxBackendProtocol``) and no ``delete``. A
write never overwrites: the shell refuses an existing name, so changing a
file goes through ``edit``, and the shell lets ``edit`` touch only files this
agent made in that folder.

Two things are the person's decision, and wait for it on an approval card
(issue #603, "Approval"): editing a file Duct did not make, and moving one to
the system Trash (``move_to_trash``, never a delete for good). The card is a
pause (``agents/core/lc.interrupt_pause``), the same ``TOOL_APPROVAL_REQUIRED``
card an MCP write raises, so the run parks and nothing reaches the computer
until a yes. Not deepagents' ``interrupt_on``: that would gate the tool for
every path, the scratch space included, and its review has no card in the
app. A pause re-runs the tool from the top on resume, so everything before
the question is a read or a refused edit, both harmless twice.

PDFs, decks and spreadsheets come over in pieces (``device.fetch_file``, the
``bytes`` op Content's pictures and clips use) and become text through
``service/documents.py``, the readers onboarding uses: capped, tested, and
kept in memory only for the call. The model reads text, whichever model
it is.

The folder a call goes to is looked up on the session at call time, not when
the agent was built, so a folder attached or removed mid-chat takes effect
on the next call.

Only the async methods do anything: the harness calls them from the running
loop, and a device call is an awaited Future on that loop. The sync ones
answer with an error rather than block a thread on a loop they cannot reach.
"""

from __future__ import annotations

import asyncio
from typing import Any

from pydantic import BaseModel, Field

from deepagents.backends.protocol import (
    BackendProtocol,
    DeleteResult,
    EditResult,
    GlobResult,
    GrepResult,
    LsResult,
    ReadResult,
    WriteResult,
)

from agents.core.device import (
    CODE_WORDS,
    FOLDERS_ROOT,
    DeviceCode,
    DeviceOp,
    DevicePathError,
    EmitFn,
    call_device,
    device_error,
    fetch_file,
    split_path,
)
from agents.core.events import AgentEvent
from agents.core.lc import bind_tool_lc
from agents.core.session import WROTE_INSTEAD_NOTE, wrote_instead
from service.documents import FOLDER_EXTENSIONS, DocumentError, Unreadable, extract_document, kind_of
from service.documents import MAX_BYTES as MAX_DOCUMENT_BYTES

_SYNC_ONLY = "Attached folders are reached asynchronously; this call path cannot reach them."
_NO_DELETE = (
    "Files in an attached folder are never deleted for good. To remove one, use move_to_trash: "
    "the person approves it on a card and can put it back from the Trash."
)

# Why the approval card asks, in the app's words (ToolApproval.jsx).
WHY_TRASHES = "trashes_file"
WHY_EDITS = "edits_their_file"
# What a card shows of an edit, whole. A longer one is refused rather than
# cut, the MCP card's rule: what is approved is what was shown.
APPROVAL_PREVIEW_CHARS = 4000
# A checkpointed pause ignores it; the in-process one gives up after it.
APPROVAL_TIMEOUT = 600.0
_TOO_LONG_TO_SHOW = (
    "That change is too long to show the person for approval, so nothing was changed. "
    "Make it in smaller edits, or write your version as a new file beside it."
)
_NOBODY_TO_ASK = "Nobody is here to approve that, so the file is as it was. Tell the person what you would change."

# Why a document gave no text, said for the model (service/documents.Unreadable).
DOCUMENT_WORDS: dict[str, str] = {
    Unreadable.UNSUPPORTED: "That kind of file cannot be read as text.",
    Unreadable.TOO_LARGE: "That file is too large to read.",
    Unreadable.ENCRYPTED: "That file is password-protected. Ask the person for a copy without the password.",
    Unreadable.NO_TEXT: "That file has no text to read: it is likely a scan or only pictures.",
    Unreadable.DAMAGED: "That file could not be opened: it is damaged, or not the kind its name says.",
}


def _words(result: dict) -> str:
    return str(result.get("message") or device_error(DeviceCode.FAILED)["message"])


class DeviceBackend(BackendProtocol):
    """Every file operation under ``/folders/`` as a call to the person's computer."""

    def __init__(self, session: Any, emit: EmitFn, pause: Any = None) -> None:
        """``pause`` is the run's ``PauseFn``; with none (nobody there to ask),
        what needs a yes is refused and the agent is told why."""
        self._session = session
        self._emit = emit
        self._pause = pause

    # -- plumbing --------------------------------------------------------

    def _target(self, path: str, *, file: bool) -> tuple[str, str] | dict:
        """``(mount, relative path)``, or a failed result. The root lists the
        mounts; a file operation needs a path inside one."""
        try:
            mount, rel = split_path(path)
        except DevicePathError as err:
            return device_error(err.code)
        if not mount:
            return device_error(DeviceCode.IS_DIRECTORY) if file else ("", "")
        if mount not in (getattr(self._session, "folders", None) or {}):
            return device_error(DeviceCode.NOT_ATTACHED)
        if file and not rel:
            return device_error(DeviceCode.IS_DIRECTORY)
        return mount, rel

    async def _call(self, op: DeviceOp, mount: str, rel: str, **args: Any) -> dict:
        return await call_device(self._session, self._emit, op, mount=mount, path=rel, **args)

    @staticmethod
    def _join(mount: str, rel: str) -> str:
        rel = str(rel or "").strip("/")
        return f"/{mount}/{rel}" if rel else f"/{mount}/"

    async def _approve(self, why: str, mount: str, rel: str, *, reason: str = "", preview: str = "") -> str | None:
        """Ask the person on a card: None for a yes, else what the model reads
        instead (a no, or a message they wrote in place of answering). The
        card names the folder and the file, never a path on the disk."""
        folder = (getattr(self._session, "folders", None) or {}).get(mount)
        answer = await self._pause(
            AgentEvent.TOOL_APPROVAL_REQUIRED,
            {
                "server": mount,
                "server_name": getattr(folder, "name", "") or mount,
                "tool": rel,
                "tool_title": rel.rsplit("/", 1)[-1],
                "reason": str(reason or "")[:300],
                "why": why,
                "arguments": preview,
            },
            timeout=APPROVAL_TIMEOUT,
        )
        if (answer or {}).get("approved"):
            return None
        return f"Nothing changed. {WROTE_INSTEAD_NOTE}" if wrote_instead(answer) else CODE_WORDS[DeviceCode.DECLINED]

    async def _read_document(self, mount: str, rel: str, offset: int, limit: int) -> ReadResult:
        """A PDF, deck or spreadsheet as numbered lines of text, the same window
        a text read gives."""
        got = await fetch_file(self._session, self._emit, f"{FOLDERS_ROOT}{mount}/{rel}", max_bytes=MAX_DOCUMENT_BYTES)
        if not got.get("ok"):
            if got.get("code") == DeviceCode.TOO_LARGE:
                return ReadResult(error=DOCUMENT_WORDS[Unreadable.TOO_LARGE])
            return ReadResult(error=_words(got))
        raw = got["data"]
        try:
            doc = await asyncio.to_thread(extract_document, rel.rsplit("/", 1)[-1], raw, extensions=FOLDER_EXTENSIONS)
        except DocumentError as err:
            return ReadResult(error=DOCUMENT_WORDS.get(err.reason, CODE_WORDS[DeviceCode.NOT_TEXT]))
        lines = doc.text.split("\n")
        if doc.truncated:
            lines.append("[Duct read only the start of this file: the first pages and about 40,000 characters.]")
        total = len(lines)
        if offset >= total:
            return ReadResult(file_data={"content": "", "encoding": "utf-8"})
        end = min(total, offset + limit)
        return ReadResult(
            file_data={"content": "\n".join(lines[offset:end]), "encoding": "utf-8"},
            start_line=offset + 1,
            end_line=end,
            total_lines=total,
            next_offset=end if end < total else None,
        )

    # -- async: what the harness calls ----------------------------------

    async def als(self, path: str) -> LsResult:
        target = self._target(path, file=False)
        if isinstance(target, dict):
            return LsResult(error=_words(target))
        mount, rel = target
        if not mount:
            folders = getattr(self._session, "folders", None) or {}
            return LsResult(entries=[{"path": f"/{name}/", "is_dir": True} for name in folders])
        result = await self._call(DeviceOp.LS, mount, rel)
        if not result.get("ok"):
            return LsResult(error=_words(result))
        entries = []
        for entry in result.get("entries") or []:
            if not isinstance(entry, dict) or not entry.get("path"):
                continue
            info: dict = {"path": self._join(mount, entry["path"]), "is_dir": bool(entry.get("is_dir"))}
            if isinstance(entry.get("size"), int):
                info["size"] = entry["size"]
            if entry.get("modified_at"):
                info["modified_at"] = str(entry["modified_at"])
            entries.append(info)
        return LsResult(entries=entries)

    async def aread(self, file_path: str, offset: int = 0, limit: int = 2000) -> ReadResult:
        if limit <= 0:
            return ReadResult(no_lines_requested=True)
        target = self._target(file_path, file=True)
        if isinstance(target, dict):
            return ReadResult(error=_words(target))
        mount, rel = target
        if kind_of(rel, FOLDER_EXTENSIONS) is not None:
            return await self._read_document(mount, rel, max(0, int(offset)), int(limit))
        result = await self._call(DeviceOp.READ, mount, rel, offset=max(0, int(offset)), limit=int(limit))
        if not result.get("ok"):
            return ReadResult(error=_words(result))
        content = str(result.get("content") or "")
        data = {"content": content, "encoding": "utf-8"}
        start, end, total = result.get("start_line"), result.get("end_line"), result.get("total_lines")
        if not (isinstance(start, int) and isinstance(end, int) and 1 <= start <= end):
            # An empty file, or a window past its end: content alone.
            return ReadResult(file_data=data)
        total = total if isinstance(total, int) and total >= end else end
        return ReadResult(
            file_data=data,
            start_line=start,
            end_line=end,
            total_lines=total,
            next_offset=end if end < total else None,
        )

    async def awrite(self, file_path: str, content: str) -> WriteResult:
        target = self._target(file_path, file=True)
        if isinstance(target, dict):
            return WriteResult(error=_words(target))
        mount, rel = target
        result = await self._call(DeviceOp.WRITE, mount, rel, content=str(content))
        if not result.get("ok"):
            return WriteResult(error=_words(result))
        return WriteResult(path=self._join(mount, rel))

    async def aedit(self, file_path: str, old_string: str, new_string: str, replace_all: bool = False) -> EditResult:  # noqa: FBT001, FBT002
        target = self._target(file_path, file=True)
        if isinstance(target, dict):
            return EditResult(error=_words(target))
        mount, rel = target
        change = {"old_string": str(old_string), "new_string": str(new_string), "replace_all": bool(replace_all)}
        result = await self._call(DeviceOp.EDIT, mount, rel, **change)
        if result.get("code") == DeviceCode.NOT_YOURS:
            # The shell matched the text first, so this edit would apply: the
            # person decides whether it does.
            if self._pause is None:
                return EditResult(error=_NOBODY_TO_ASK)
            preview = _edit_preview(change["old_string"], change["new_string"], all_of_them=change["replace_all"])
            if len(preview) > APPROVAL_PREVIEW_CHARS:
                return EditResult(error=_TOO_LONG_TO_SHOW)
            refused = await self._approve(WHY_EDITS, mount, rel, preview=preview)
            if refused:
                return EditResult(error=refused)
            result = await self._call(DeviceOp.EDIT, mount, rel, **change, approved=True)
        if not result.get("ok"):
            return EditResult(error=_words(result))
        occurrences = result.get("occurrences")
        return EditResult(path=self._join(mount, rel), occurrences=occurrences if isinstance(occurrences, int) else 1)

    async def aglob(self, pattern: str, path: str | None = None) -> GlobResult:
        target = self._target(path or "/", file=False)
        if isinstance(target, dict):
            return GlobResult(error=_words(target))
        mounts = [target[0]] if target[0] else list(getattr(self._session, "folders", None) or {})
        matches: list[dict] = []
        truncated = False
        for mount in mounts:
            rel = target[1] if target[0] else ""
            result = await self._call(DeviceOp.GLOB, mount, rel, pattern=str(pattern))
            if not result.get("ok"):
                if target[0]:
                    return GlobResult(error=_words(result))
                continue
            truncated = truncated or bool(result.get("truncated"))
            for entry in result.get("matches") or []:
                if isinstance(entry, dict) and entry.get("path"):
                    matches.append({"path": self._join(mount, entry["path"]), "is_dir": bool(entry.get("is_dir"))})
        return GlobResult(matches=matches, truncated=truncated)

    async def agrep(
        self, pattern: str, path: str | None = None, glob: str | None = None, max_count: int | None = None
    ) -> GrepResult:
        target = self._target(path or "/", file=False)
        if isinstance(target, dict):
            return GrepResult(error=_words(target))
        mounts = [target[0]] if target[0] else list(getattr(self._session, "folders", None) or {})
        matches: list[dict] = []
        truncated = False
        for mount in mounts:
            rel = target[1] if target[0] else ""
            args: dict = {"pattern": str(pattern)}
            if glob:
                args["glob"] = str(glob)
            if max_count:
                args["max_count"] = int(max_count)
            result = await self._call(DeviceOp.GREP, mount, rel, **args)
            if not result.get("ok"):
                if target[0]:
                    return GrepResult(error=_words(result))
                continue
            truncated = truncated or bool(result.get("truncated"))
            for match in result.get("matches") or []:
                if not isinstance(match, dict) or not match.get("path") or not isinstance(match.get("line"), int):
                    continue
                matches.append({"path": self._join(mount, match["path"]), "line": match["line"], "text": str(match.get("text") or "")})
        return GrepResult(matches=matches, truncated=truncated)

    async def adelete(self, file_path: str) -> DeleteResult:
        return DeleteResult(error=_NO_DELETE)

    async def atrash(self, file_path: str, reason: str = "") -> str:
        """Move one file to the system Trash once the person says yes. Returns
        what the agent reads."""
        if self._pause is None:
            return _NOBODY_TO_ASK
        relative = str(file_path or "")
        if not relative.startswith(FOLDERS_ROOT):
            return f"Only a file in an attached folder can be moved to the Trash: a path under {FOLDERS_ROOT}."
        target = self._target(relative[len(FOLDERS_ROOT) - 1:], file=True)
        if isinstance(target, dict):
            return _words(target)
        mount, rel = target
        # Ask only about a file that is there: a listing of its directory is a
        # read, harmless when a resume runs this again.
        parent = rel.rsplit("/", 1)[0] if "/" in rel else ""
        listing = await self._call(DeviceOp.LS, mount, parent)
        if not listing.get("ok"):
            return _words(listing)
        entry = next((e for e in listing.get("entries") or [] if isinstance(e, dict) and e.get("path") == rel), None)
        if entry is None:
            return _words(device_error(DeviceCode.NOT_FOUND))
        if entry.get("is_dir"):
            return "That is a folder. Only one file at a time goes to the Trash; name the files inside it."
        refused = await self._approve(WHY_TRASHES, mount, rel, reason=reason)
        if refused:
            return refused
        result = await self._call(DeviceOp.TRASH, mount, rel)
        if not result.get("ok"):
            return _words(result)
        return f"Moved {self._join(mount, rel)} to the Trash. The person can put it back from there."

    # -- sync: never used by the async harness ---------------------------

    def ls(self, path: str) -> LsResult:
        return LsResult(error=_SYNC_ONLY)

    def read(self, file_path: str, offset: int = 0, limit: int = 2000) -> ReadResult:
        return ReadResult(error=_SYNC_ONLY)

    def write(self, file_path: str, content: str) -> WriteResult:
        return WriteResult(error=_SYNC_ONLY)

    def edit(self, file_path: str, old_string: str, new_string: str, replace_all: bool = False) -> EditResult:  # noqa: FBT001, FBT002
        return EditResult(error=_SYNC_ONLY)

    def glob(self, pattern: str, path: str | None = None) -> GlobResult:
        return GlobResult(error=_SYNC_ONLY)

    def grep(self, pattern: str, path: str | None = None, glob: str | None = None, max_count: int | None = None) -> GrepResult:
        return GrepResult(error=_SYNC_ONLY)

    def delete(self, file_path: str) -> DeleteResult:
        return DeleteResult(error=_NO_DELETE)


def _edit_preview(old: str, new: str, *, all_of_them: bool) -> str:
    """The change as the card shows it: what goes, then what replaces it."""
    where = "Every place it says:" if all_of_them else "Where it says:"
    return f"{where}\n{old}\n\nIt will say:\n{new}"


class TrashArgs(BaseModel):
    file_path: str = Field(description="The file's path, under /folders/, as ls or glob gave it.")
    reason: str = Field(
        default="",
        max_length=300,
        description="One sentence the person reads on the card: why this file should go.",
    )


TRASH_TOOL = "move_to_trash"
TRASH_DESCRIPTION = (
    "Move one file in an attached folder (a /folders/ path) to the system Trash, where the "
    "person can put it back. The person approves each file on a card first, so give the "
    "reason they will read. Files only, never a folder. If they say no, leave the file."
)


def build_trash_tool_lc(backend: DeviceBackend) -> Any:
    """``move_to_trash``, mounted beside the file tools when the person is
    there to approve it."""

    async def move_to_trash(file_path: str, reason: str = "") -> str:
        return await backend.atrash(file_path, reason)

    return bind_tool_lc(move_to_trash, name=TRASH_TOOL, description=TRASH_DESCRIPTION, args_schema=TrashArgs)
