"""Pages the agent wrote to its scratch files instead of to the person.

The harness gives the agent a private filesystem (``write_file`` over graph
state). A brief belongs in ``<duct_artifact>``, and the prompt says so, but a
model that has both sometimes files the page under a path it made up
(``/root/.duct/artifacts/…md``) and tells the person it is on their board.
Nobody can open that file. Seen in two of six scheduled briefs on 2026-09-28
and in 6 of 255 canvas runs on 2026-12-11.

So the write is noticed and the page is published when the turn ends, through
the same door as a wrapped one. Code and not another prompt line: a sentence
saying files are not on the board did not stop it.

Left where they are: a file in a folder the person attached (it is on their
computer, which is where it was meant to go), a file with no heading (notes),
one written before the turn's wrapped page (its draft), and a copy of it.

A table or a picture the agent writes (``FILE_TYPES``: a CSV to download, an
SVG chart) is something the person can use as it is, so on the canvas it goes
on the board as itself, as a file (``service/artifact_store.store_file``),
not a brief. A ``.txt`` is not one of them: like a Markdown file with no
heading, it is nearly always the agent's own notes.
"""

from __future__ import annotations

import posixpath
from collections.abc import Mapping
from typing import Any

from agents.core.device import FOLDERS_ROOT
from agents.insights.brief import has_heading, parse_brief

_WRITE, _EDIT = "write_file", "edit_file"
_PAGE_SUFFIXES = (".md", ".markdown", ".html", ".htm")
#: Shorter than this is a title and a line, not something to keep.
PAGE_MIN_CHARS = 120
#: Files shown on the canvas's board as themselves, by suffix.
FILE_TYPES = {
    ".csv": "text/csv",
    ".tsv": "text/tab-separated-values",
    ".json": "application/json",
    ".svg": "image/svg+xml",
}


def _path(args: Mapping[str, Any]) -> str:
    """The path as the filesystem keys it: absolute and without ``..``."""
    return posixpath.normpath("/" + str(args.get("file_path") or "").strip().lstrip("/"))


def _is_page(text: str) -> bool:
    brief = parse_brief(text)
    return len(brief.body.strip()) >= PAGE_MIN_CHARS and (brief.format == "html" or has_heading(brief.body))


def _content(stored: Any) -> str:
    """A scratch file's text: the state keeps ``{"content": …}``, as one string
    or, in threads written by an older harness, as lines."""
    content = stored.get("content") if isinstance(stored, Mapping) else stored
    if isinstance(content, (list, tuple)):
        return "\n".join(str(line) for line in content)
    return str(content or "")


class ScratchPages:
    """The pages one session has filed and not yet shown."""

    def __init__(self) -> None:
        self._waiting: dict[str, str] = {}  # path -> what the write carried
        self._shown: dict[str, str] = {}    # path -> the text last published
        self._titles: set[str] = set()      # what the turn wrapped itself
        self._files: dict[str, str] = {}    # path -> what a write of a FILE_TYPES file carried

    def saw(self, tool: str, args: Any) -> None:
        """Every tool call the lead agent makes."""
        if tool not in (_WRITE, _EDIT) or not isinstance(args, Mapping):
            return
        path = _path(args)
        if path.startswith(FOLDERS_ROOT):
            return
        written = str(args.get("content") or "") if tool == _WRITE else ""
        if posixpath.splitext(path.lower())[1] in FILE_TYPES:
            self._files.pop(path, None)
            self._files[path] = written
            return
        if not path.lower().endswith(_PAGE_SUFFIXES):
            return
        self._waiting.pop(path, None)  # rewritten: it goes to the back of the line
        self._waiting[path] = written

    def wrapped(self, raw: str) -> None:
        """A page reached the person the usual way: what was filed before it
        was the draft of it, and a file by its title after it is a copy."""
        self._waiting.clear()
        self._titles.add(parse_brief(raw).title.casefold())

    @property
    def waiting(self) -> bool:
        return bool(self._waiting or self._files)

    def take(self, files: Mapping[str, Any] | None) -> list[str]:
        """The pages to publish, oldest first, as the files stand now."""
        pages: list[str] = []
        for path, written in self._waiting.items():
            text = _content((files or {}).get(path)) or written
            copied = parse_brief(text).title.casefold() in self._titles
            if _is_page(text) and not copied and self._shown.get(path) != text:
                self._shown[path] = text
                pages.append(text)
        self._waiting.clear()
        self._titles.clear()
        return pages

    def take_files(self, files: Mapping[str, Any] | None) -> list[tuple[str, str, str]]:
        """The files to show as themselves, oldest first, as ``(path,
        content type, text)``: each as it stands now, and only when it changed
        since it was last shown."""
        out: list[tuple[str, str, str]] = []
        for path, written in self._files.items():
            text = _content((files or {}).get(path)) or written
            if text.strip() and self._shown.get(path) != text:
                self._shown[path] = text
                out.append((path, FILE_TYPES[posixpath.splitext(path.lower())[1]], text))
        self._files.clear()
        return out
