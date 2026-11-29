"""The harness half of the device bridge: deepagents' file tools on attached folders.

``DeviceBackend`` is a ``BackendProtocol`` whose every operation is a
``device_call`` (``agents/core/device.py``). It is mounted under
``/folders/`` beside the virtual scratch space, so ``ls``, ``read_file``,
``write_file``, ``edit_file``, ``glob`` and ``grep`` reach the person's
folders by path and everything else stays graph state.

What it does not have, structurally rather than by instruction: no
``execute`` (it is not a ``SandboxBackendProtocol``) and no ``delete`` (a
delete is the person's decision, made on an approval card, never a tool the
model holds). A write never overwrites: the shell refuses an existing name,
so changing a file goes through ``edit``, and the shell lets ``edit`` touch
only files this agent made in that folder (issue #603, "Approval").

The folder a call goes to is looked up on the session at call time, not when
the agent was built, so a folder attached or removed mid-chat takes effect
on the next call.

Only the async methods do anything: the harness calls them from the running
loop, and a device call is an awaited Future on that loop. The sync ones
answer with an error rather than block a thread on a loop they cannot reach.
"""

from __future__ import annotations

from typing import Any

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
    DeviceCode,
    DeviceOp,
    DevicePathError,
    EmitFn,
    call_device,
    device_error,
    split_path,
)

_SYNC_ONLY = "Attached folders are reached asynchronously; this call path cannot reach them."
_NO_DELETE = "Deleting a file in an attached folder is the person's decision. Ask them in chat."


def _words(result: dict) -> str:
    return str(result.get("message") or device_error(DeviceCode.FAILED)["message"])


class DeviceBackend(BackendProtocol):
    """Every file operation under ``/folders/`` as a call to the person's computer."""

    def __init__(self, session: Any, emit: EmitFn) -> None:
        self._session = session
        self._emit = emit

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
        result = await self._call(
            DeviceOp.EDIT, mount, rel, old_string=str(old_string), new_string=str(new_string), replace_all=bool(replace_all)
        )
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
