"""The header of a skill file: what stands between its two ``---`` lines.

Read by every Markdown file that says what it is for before it says how: a
content format (``agents/content/formats.py``) and a skill
(``agents/skills``). Both follow the Agent Skills convention, so either file is
a valid ``SKILL.md`` elsewhere and one from elsewhere can be dropped in.

No YAML dependency: the grammar is ``key: value``, ``key: [a, b]``, ``key:``
followed by ``- item`` lines, and ``key:`` followed by indented ``name: value``
lines (the convention's ``metadata``), which is all a header needs.
"""

from __future__ import annotations

import re
from typing import Any

_FRONTMATTER_RE = re.compile(r"\A---\s*\n(.*?)\n---\s*\n?", re.S)


def _scalar(raw: str) -> Any:
    text = raw.strip()
    if len(text) >= 2 and text[0] == text[-1] and text[0] in "\"'":
        return text[1:-1]
    if text.startswith("[") and text.endswith("]"):
        inner = text[1:-1].strip()
        return [_scalar(x) for x in inner.split(",")] if inner else []
    return text


def parse_frontmatter(text: str) -> tuple[dict[str, Any], str]:
    """Split ``text`` into its header dict and the Markdown body.

    A file with no header parses as ``({}, text)`` so a plain spec still loads;
    the validator then says what is missing.
    """
    m = _FRONTMATTER_RE.match(text)
    if not m:
        return {}, text
    meta: dict[str, Any] = {}
    key: str | None = None
    for line in m.group(1).splitlines():
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        stripped = line.strip()
        if stripped.startswith("- ") and key is not None:
            # A block list item under the key above. The key was set to [] when
            # its own line carried no value.
            if not isinstance(meta.get(key), list):
                meta[key] = []
            meta[key].append(_scalar(stripped[2:]))
            continue
        if ":" not in stripped:
            continue
        k, _, v = stripped.partition(":")
        under = meta.get(key) if key is not None and line[0].isspace() else None
        if under == [] or isinstance(under, dict):
            # An indented ``name: value`` under a key that carried no value.
            meta[key] = {**(under or {}), k.strip(): _scalar(v)}
            continue
        key = k.strip()
        meta[key] = _scalar(v) if v.strip() else []
    return meta, text[m.end():]


def render_frontmatter(meta: dict[str, Any]) -> str:
    """The inverse of :func:`parse_frontmatter`, for export as a SKILL.md."""
    lines = ["---"]
    for k, v in meta.items():
        if isinstance(v, list):
            lines.append(f"{k}: [{', '.join(str(x) for x in v)}]")
        else:
            text = str(v)
            if ":" in text or text.startswith(("[", "'", '"')):
                text = '"' + text.replace('"', '\\"') + '"'
            lines.append(f"{k}: {text}")
    lines.append("---")
    return "\n".join(lines) + "\n"


__all__ = ["parse_frontmatter", "render_frontmatter"]
