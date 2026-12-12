"""Revise a page or an app by sending what changes, not the whole of it.

A page report is up to 120,000 characters and an app up to six files, and
every revision and every repair after a refusal used to resend all of it: a
Sonnet app took three or four BuildReport calls of up to 22,900 characters
each (2026-12-12), and "make the table shorter" rewrote the whole page. So
BuildReport also takes ``edits`` against a base (a stored report, or the
agent's own last refused attempt), the way Claude Code's Edit tool works:
each edit names a file, a ``find`` that occurs exactly once in it and its
``replace``. Duct applies them in order and then runs every check a whole
page or app gets, so a patch can never store what a whole report could not.

Why exact-once and all-or-nothing: a ``find`` that matches twice is a guess
about which one the model meant, and half a patch is a page nobody wrote.
Either every edit applies or none does, and the reply says which and why.

Why the run is merged key by key rather than resent: the refusals that cost
the most round trips were reading budgets (a summary of 42 words, a caveat
of 32), which a repair fixes by sending those keys alone. A key set to null
is dropped, so "drop the caveats" can take the words out of the run too;
null keeps no other meaning here, because a page or app reads the keys it
was written for.

Framework-free. The tool that calls it is ``agents/insights/report_tools.py``.
"""

from __future__ import annotations

import copy
from typing import Any

from agents.artifacts.page import ENTRY as PAGE_FILE

#: More than this in one call is a rewrite: send the page or app whole.
MAX_EDITS = 30
_KEYS = frozenset({"file", "find", "replace"})


def merge_run(base: Any, change: Any) -> tuple[dict | None, list[str]]:
    """``base`` with each top-level key of ``change`` put in its place, and a
    key set to null taken out."""
    if change is None:
        return dict(base or {}), []
    if not isinstance(change, dict):
        return None, ["run: with edits, an object of the top-level keys that change"]
    merged = {**(base or {}), **change}
    return {k: v for k, v in merged.items() if v is not None}, []


def apply_edits(base: dict, edits: Any) -> tuple[dict | None, list[str]]:
    """The page or app in ``base`` (``{"page": html}`` or ``{"app": {...}}``)
    with ``edits`` applied in order, or the problems that stop them. Nothing
    is applied unless every edit applies."""
    if not isinstance(edits, list) or any(not isinstance(e, dict) for e in edits):
        return None, ['edits: a list of {"file", "find", "replace"}']
    if len(edits) > MAX_EDITS:
        return None, [f"edits: {len(edits)} edits, at most {MAX_EDITS}; send the page or app whole"]
    is_app = isinstance(base.get("app"), dict)
    files: dict[str, str] = dict(base["app"]["files"]) if is_app else {PAGE_FILE: base.get("page") or ""}
    problems: list[str] = []
    for i, edit in enumerate(edits):
        at = f"edits/{i}"
        if set(edit) - _KEYS or not isinstance(edit.get("find"), str) or not isinstance(edit.get("replace"), str):
            problems.append(f'{at}: each edit is {{"file", "find", "replace"}}, find and replace as text')
            continue
        name = edit.get("file") or (base["app"].get("entry") if is_app else PAGE_FILE)
        if name not in files:
            where = f"the app's files are {', '.join(sorted(files))}" if is_app else f"a page has one file, {PAGE_FILE}"
            problems.append(f"{at}/file: no file {name!r}; {where}")
            continue
        find, text = edit["find"], files[name]
        count = text.count(find) if find else 0
        if not find:
            problems.append(f"{at}/find: empty; copy the text to change from {name}")
        elif count == 0:
            problems.append(f"{at}/find: not in {name}; copy the text exactly as it stands, spaces and line breaks included")
        elif count > 1:
            problems.append(f"{at}/find: in {name} {count} times; add the text around it until it occurs once")
        else:
            files[name] = text.replace(find, edit["replace"], 1)
    if problems:
        return None, problems[:12]
    if is_app:
        app = copy.deepcopy(base["app"])
        app["files"] = files
        return {"app": app}, []
    return {"page": files[PAGE_FILE]}, []


__all__ = ["MAX_EDITS", "PAGE_FILE", "apply_edits", "merge_run"]
