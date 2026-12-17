"""A piece somebody designed, beside a report that answers with numbers.

BuildReport grew up as an analysis: a verdict of 12 words, a window of dates,
a reading budget, every figure held to the run. Each of those is right for an
answer and wrong for a landing page, a deck or an app's first screen, which
has a headline instead of a verdict and sells instead of reporting.

So a page or an app may name its **artboard**, the surface it is designed
for. That one word does two jobs: the limits made for an analysis do not
apply, and the board draws the frame at that surface's size
(``app/src/lib/artboards.js``, whose names must match these).

What still holds, because it protects the person and not a format:

* nothing loads from outside, and an app keeps every check on its source;
* no viewport height: the frame takes the height of what is in it, so a
  section of ``100vh`` grows the frame that sizes it, without end;
* a figure no source gave is named to the agent (``unsourced_figures``), not
  refused: "14-day trial" in a mock is for the person to confirm, and code
  cannot tell a placeholder from an invented claim.

Framework-free. Stored as ``meta.artboard`` beside the page or the app.
"""

from __future__ import annotations

import re
from typing import Any

from agents.artifacts.page import (
    _NUMBER,
    _OUTSIDE,
    _Text,
    _known,
    _value,
    MAX_PAGE_CHARS,
    run_figures,
)

PHONE = "phone"
DESKTOP = "desktop"
SLIDES = "slides"
#: Each artboard, with what it is for as the agent reads it.
ARTBOARDS: dict[str, str] = {
    PHONE: "390 wide: a mobile page or an app's screens",
    DESKTOP: "1280 wide: a landing page, a one-pager, a web app",
    SLIDES: "1280×720 each: a deck, one <section data-slide> a slide",
}
#: A deck past this is a document.
MAX_SLIDES = 20

_VIEWPORT_HEIGHT = re.compile(r"(?<![\w-])(?:\d*\.)?\d+[dsl]?vh\b|(?<![\w-])(?:min-|max-)?h-(?:screen|dvh|svh|lvh)\b")
_SLIDE = re.compile(r"<section\b[^>]*\bdata-slide\b", re.I)


def check_artboard(artboard: Any) -> list[str]:
    if artboard in ARTBOARDS:
        return []
    return [f"artboard: one of {', '.join(ARTBOARDS)}, or leave it out for a report; not {str(artboard)[:40]!r}"]


def check_height(source: str, at: str) -> list[str]:
    """``source`` sized by the viewport, which for a frame is its own height."""
    if found := _VIEWPORT_HEIGHT.search(source):
        return [f"{at}: {found.group(0)!r} sizes by the viewport, and the frame is as tall as its content; give a height in px or rem"]
    return []


def check_piece(page: Any, artboard: str) -> list[str]:
    """Every way a designed page cannot be stored, as lines a model can act on."""
    if not isinstance(page, str) or not page.strip():
        return ["page: one HTML document, with its CSS and JS inline"]
    problems: list[str] = []
    if len(page) > MAX_PAGE_CHARS:
        problems.append(f"page: {len(page)} characters, at most {MAX_PAGE_CHARS}")
    if "<html" not in page.lower():
        problems.append("page: a whole document, from <!doctype html> to </html>")
    for pattern in _OUTSIDE:
        if found := pattern.search(page):
            problems.append(f"page: loads or calls something outside the page ({found.group(0).strip()!r}); inline it, or leave it out")
            break
    problems += check_height(page, "page")
    if artboard == SLIDES:
        slides = len(_SLIDE.findall(page))
        if not 1 <= slides <= MAX_SLIDES:
            problems.append(f"page: {slides} slides, from 1 to {MAX_SLIDES}; each is a <section data-slide>")
    return problems


def unsourced_figures(page: str, run: Any) -> list[str]:
    """Figures of two digits or more in the page's words that the run does not
    hold, as written: what the agent has to have from the person, or call a
    placeholder."""
    parsed = _Text()
    parsed.feed(page)
    figures = run_figures(run)
    return sorted({
        token for token in _NUMBER.findall(" ".join(parsed.text))
        if (v := _value(token)) is not None and v >= 10 and not _known(v, figures)
    })


__all__ = [
    "ARTBOARDS", "DESKTOP", "MAX_SLIDES", "PHONE", "SLIDES",
    "check_artboard", "check_height", "check_piece", "unsourced_figures",
]
