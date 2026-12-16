"""Brand fonts stored on a project's ``content_brand`` and uploaded ``ContentAsset`` rows.

Held to exact magic headers on upload and strict CSS family names on save so
no attacker can plant arbitrary stylesheets or scripts through a font slot.
"""

from __future__ import annotations

import re
from uuid import UUID

BRAND_KEY = "fonts"
FONT_SLOTS = ("heading", "body")

#: CSS font-family name characters safe to quote inside ``@font-face``.
_FAMILY = re.compile(r"^[A-Za-z0-9][A-Za-z0-9 _-]{0,59}$")

#: Canonical MIME type -> (extension, allowed file magic prefixes).
FONT_TYPES: dict[str, tuple[str, tuple[bytes, ...]]] = {
    "font/woff2": ("woff2", (b"wOF2",)),
    "font/woff": ("woff", (b"wOFF",)),
    "font/ttf": ("ttf", (b"\x00\x01\x00\x00", b"true", b"ttcf")),
}

_MIME_ALIASES: dict[str, str] = {
    "font/woff2": "font/woff2",
    "application/font-woff2": "font/woff2",
    "font/woff": "font/woff",
    "application/font-woff": "font/woff",
    "font/ttf": "font/ttf",
    "font/sfnt": "font/ttf",
    "application/x-font-ttf": "font/ttf",
    "application/font-sfnt": "font/ttf",
}

_EXT_TO_MIME: dict[str, str] = {
    "woff2": "font/woff2",
    "woff": "font/woff",
    "ttf": "font/ttf",
}


def resolve_font_mime(raw_mime: str, filename: str, data: bytes) -> str | None:
    """Return the verified canonical font MIME type, or ``None`` if invalid."""
    canonical = _MIME_ALIASES.get(raw_mime)
    if canonical is None and raw_mime in ("", "application/octet-stream", "binary/octet-stream"):
        ext = (filename.rsplit(".", 1)[-1] if "." in filename else "").lower()
        canonical = _EXT_TO_MIME.get(ext)
    if canonical is None:
        return None
    _, magics = FONT_TYPES[canonical]
    if not data or not any(data.startswith(m) for m in magics):
        return None
    return canonical


def font_problems(content_brand: dict | None) -> list[str]:
    """Validate ``content_brand.fonts`` slot shapes and family names for a 422."""
    saved = (content_brand or {}).get(BRAND_KEY)
    if saved is None:
        return []
    if not isinstance(saved, dict):
        return ["Brand fonts must be an object."]
    out: list[str] = []
    extra = set(saved) - set(FONT_SLOTS)
    if extra:
        out.append(f"Brand fonts have no slot called {', '.join(sorted(extra))}.")
    for slot in FONT_SLOTS:
        entry = saved.get(slot)
        if entry is None:
            continue
        if not isinstance(entry, dict):
            out.append(f"Brand {slot} font must be an object.")
            continue
        extra_keys = set(entry) - {"asset_id", "family"}
        if extra_keys:
            out.append(f"Brand {slot} font holds only asset_id and family.")
        aid = entry.get("asset_id")
        if not isinstance(aid, str):
            out.append(f"Brand {slot} font requires an asset_id.")
        else:
            try:
                UUID(aid)
            except ValueError:
                out.append(f"Brand {slot} font asset_id must be a UUID.")
        family = entry.get("family")
        if not isinstance(family, str) or not _FAMILY.match(family.strip()):
            out.append(f"Brand {slot} font family must contain 1-60 letters, digits, spaces, _ or -.")
    return out


def font_asset_ids(content_brand: dict | None) -> list[UUID]:
    """Every ``asset_id`` referenced by valid ``content_brand.fonts`` slots."""
    saved = (content_brand or {}).get(BRAND_KEY)
    if not isinstance(saved, dict):
        return []
    ids: list[UUID] = []
    for slot in FONT_SLOTS:
        entry = saved.get(slot)
        if not isinstance(entry, dict) or not isinstance(entry.get("asset_id"), str):
            continue
        try:
            ids.append(UUID(entry["asset_id"]))
        except ValueError:
            continue
    return ids


__all__ = ["BRAND_KEY", "FONT_SLOTS", "FONT_TYPES", "font_asset_ids", "font_problems", "resolve_font_mime"]
