"""One edit as data, and the plan the render helper runs for it.

An agent says which pieces of which files, in what order, in what shape.
``compose`` turns that into the engine's own edit (``engine/lib/guard.mjs``
lists what one may say), and works out here what a model gets wrong when asked
for it in pixels: the crop that keeps a face in a vertical frame, where a wide
shot sits inside a tall one, how often a short music bed has to repeat.

Pure: no file is opened and nobody is asked. ``tools.py`` has found every file
and measured it by the time this runs.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from enum import StrEnum
from typing import Any

from pydantic import BaseModel, ConfigDict, Field


class Shape(StrEnum):
    KEEP = "keep"
    PORTRAIT = "9:16"
    FEED = "4:5"
    SQUARE = "1:1"
    WIDE = "16:9"


SIZES: dict[Shape, tuple[int, int]] = {
    Shape.PORTRAIT: (1080, 1920),
    Shape.FEED: (1080, 1350),
    Shape.SQUARE: (1080, 1080),
    Shape.WIDE: (1920, 1080),
}


class Fit(StrEnum):
    FILL = "fill"
    WHOLE = "whole"


class Place(StrEnum):
    FULL = "full"
    CENTER = "center"
    TOP = "top"
    BOTTOM = "bottom"
    TOP_LEFT = "top_left"
    TOP_RIGHT = "top_right"
    BOTTOM_LEFT = "bottom_left"
    BOTTOM_RIGHT = "bottom_right"


MAX_PIECES = 60
MAX_PICTURES = 12
# Under this a piece is a flash, and on the output's frame grid it can be nothing.
MIN_PIECE_SECONDS = 0.1
MAX_SECONDS = 4 * 3600
# What a player and a platform both take. A screen recorded at 120 is not shown at 120.
MIN_FPS, MAX_FPS = 24.0, 60.0
DEFAULT_FPS = 30.0
MAX_SIDE = 3840
# Where a picture sits away from the edge, as a share of the frame's short side.
MARGIN = 0.04
MUSIC_FADE_IN, MUSIC_FADE_OUT = 0.5, 1.5
LOUDNESS = {"i": -14, "tp": -1.5}


class _Args(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Piece(_Args):
    video: str = Field(
        description="The file, as your file tools list it (/folders/Launch/talk.mp4), or the id of a clip Duct made."
    )
    start: float = Field(0, ge=0, description="Where the piece starts, in seconds of that file.")
    end: float | None = Field(None, gt=0, description="Where it ends. Empty for the end of the file.")
    speed: float = Field(1, ge=0.25, le=16, description="2 plays it twice as fast. Speech is hard to follow past 1.3.")
    mute: bool = Field(False, description="Leave this piece's own sound out.")
    focus: float = Field(
        0.5, ge=0, le=1,
        description=(
            "When the new shape cuts the sides off (fit: fill), what to keep in view: 0 the left edge, 0.5 the "
            "middle, 1 the right edge; for a tall video in a wide shape, 0 the top and 1 the bottom. Look at the "
            "video first and put it on the face or the thing that matters."
        ),
    )


class Music(_Args):
    file: str = Field(description="An audio file in the same folder, e.g. /folders/Launch/bed.mp3.")
    volume_db: float = Field(-18, ge=-40, le=0, description="How loud: -18 sits under a voice, -8 carries a silent video.")
    under_speech: bool = Field(True, description="Dip it whenever someone speaks.")


class Picture(_Args):
    picture: str = Field(description="An image in the same folder, or the id of a picture Duct made.")
    at: float = Field(ge=0, description="When it appears, in seconds of the finished video.")
    seconds: float = Field(3, gt=0, le=600, description="How long it stays.")
    place: Place = Place.TOP_RIGHT
    width: float = Field(0.25, gt=0.02, le=1, description="Its width as a share of the frame's. Ignored for full.")


@dataclass(frozen=True)
class Facts:
    """What the helper measured of one file. ``path`` is inside the folder."""

    path: str
    seconds: float
    width: int | None = None
    height: int | None = None
    fps: float | None = None
    has_sound: bool = True


@dataclass(frozen=True)
class Overlay:
    """A picture already drawn at its size and saved in the folder."""

    path: str
    at: float
    seconds: float
    x: int
    y: int


@dataclass(frozen=True)
class Composed:
    edit: dict[str, Any]
    seconds: float
    size: tuple[int, int]
    #: What was changed to make it work, for the agent to pass on.
    notes: list[str]


class PlanProblem(ValueError):
    """An edit that cannot be made as asked, in words the agent can act on."""


def _even(n: float) -> int:
    return max(2, int(round(n / 2)) * 2)


def canvas_of(shape: Shape, first: Facts) -> tuple[int, int]:
    if shape is not Shape.KEEP:
        return SIZES[shape]
    if not first.width or not first.height:
        raise PlanProblem("The first piece has no picture in it, so say which shape the video should be.")
    scale = min(1.0, MAX_SIDE / max(first.width, first.height))
    return _even(first.width * scale), _even(first.height * scale)


def crop_for(facts: Facts, canvas: tuple[int, int], focus: float) -> list[int] | None:
    """The part of the picture that fills ``canvas``, around ``focus`` along the
    side that is cut. None when nothing has to go."""
    width, height = facts.width or 0, facts.height or 0
    wanted = canvas[0] / canvas[1]
    if abs(width / height - wanted) < 1e-3:
        return None
    if width / height > wanted:
        w = min(width, _even(height * wanted))
        return [w, height, int(round((width - w) * focus)), 0]
    h = min(height, _even(width / wanted))
    return [width, h, 0, int(round((height - h) * focus))]


def whole_rect(facts: Facts, canvas: tuple[int, int]) -> list[int]:
    """Where the whole picture sits inside ``canvas``, as large as it goes."""
    scale = min(canvas[0] / (facts.width or 1), canvas[1] / (facts.height or 1))
    w, h = min(canvas[0], _even((facts.width or 1) * scale)), min(canvas[1], _even((facts.height or 1) * scale))
    return [(canvas[0] - w) // 2, (canvas[1] - h) // 2, w, h]


def picture_box(canvas: tuple[int, int], size: tuple[int, int], place: Place, width: float) -> tuple[int, int, int, int]:
    """A picture's ``(x, y, w, h)`` on the frame. ``full`` covers it."""
    cw, ch = canvas
    if place is Place.FULL:
        return 0, 0, cw, ch
    w = cw * width
    h = w * size[1] / size[0]
    edge = round(min(canvas) * MARGIN)
    if h > ch - 2 * edge:
        h = ch - 2 * edge
        w = h * size[0] / size[1]
    w, h = max(1, round(w)), max(1, round(h))
    side = place.value
    x = edge if "left" in side else cw - w - edge if "right" in side else (cw - w) // 2
    y = edge if "top" in side else ch - h - edge if "bottom" in side else (ch - h) // 2
    return x, y, w, h


def compose(
    pieces: list[Piece],
    facts: list[Facts],
    *,
    shape: Shape = Shape.KEEP,
    fit: Fit = Fit.FILL,
    music: tuple[Music, Facts] | None = None,
    overlays: list[Overlay] | None = None,
) -> Composed:
    """The helper's edit for ``pieces``, each with the ``facts`` of its file."""
    canvas = canvas_of(shape, facts[0])
    fps = round(min(MAX_FPS, max(MIN_FPS, facts[0].fps or DEFAULT_FPS)), 3)
    notes: list[str] = []
    sources: dict[str, dict] = {}
    named: dict[tuple, str] = {}
    states: dict[str, dict] = {}
    layout: list[dict] = []
    ranges: list[dict] = []
    frames = 0

    for n, (piece, file) in enumerate(zip(pieces, facts, strict=True), start=1):
        if not file.width or not file.height:
            raise PlanProblem(f"Piece {n} ({file.path}) has no picture in it. Sound goes in as music.")
        end = file.seconds if piece.end is None else piece.end
        if end > file.seconds + 0.05:
            notes.append(f"Piece {n} asked for {end:g} s of a file that is {file.seconds:g} s long; it ends where the file does.")
        end = min(end, file.seconds)
        if end - piece.start < MIN_PIECE_SECONDS:
            raise PlanProblem(
                f"Piece {n} is empty: it starts at {piece.start:g} s and ends at {end:g} s. {file.path} is {file.seconds:g} s long."
            )
        crop = crop_for(file, canvas, piece.focus) if fit is Fit.FILL else None
        key = (file.path, tuple(crop or ()))
        if key not in named:
            named[key] = f"s{len(named) + 1}"
            sources[named[key]] = {
                "path": file.path, **({"crop": crop} if crop else {}), **({"aspect": "keep"} if fit is Fit.WHOLE else {}),
            }
        if fit is Fit.WHOLE:
            rect = whole_rect(file, canvas)
            state = next((name for name, held in states.items() if held["rect"] == rect), None)
            if state is None:
                state = f"r{len(states) + 1}"
                states[state] = {"rect": rect}
            if not layout or layout[-1]["screen"] != state:
                layout.append({"at": {"sec": round(frames / fps, 4)}, "screen": state, "ease": 0})
        # Counted the way the engine counts (``layoutRanges``), so a change of
        # layout lands on the frame the next piece starts on.
        frames += math.floor((math.floor(end * fps + 0.5) - math.floor(piece.start * fps + 0.5)) / piece.speed + 0.5)
        ranges.append({
            "source": named[key], "start": round(piece.start, 3), "end": round(end, 3),
            **({"speed": piece.speed} if piece.speed != 1 else {}), **({"mute": True} if piece.mute else {}),
        })
    if len(sources) > 32:
        raise PlanProblem("That is more than 32 different files or framings in one video. Make it in two, then join them.")
    seconds = frames / fps
    if seconds > MAX_SECONDS:
        raise PlanProblem("That would be more than four hours long.")

    edit: dict[str, Any] = {"fps": fps, "canvas": list(canvas), "sources": sources, "ranges": ranges, "loudness": LOUDNESS}
    if fit is Fit.WHOLE:
        edit["background"] = {"color": "#000000"}
        edit["screen"] = {"states": states, "initial": layout[0]["screen"]}
        if len(layout) > 1:
            edit["layout"] = layout[1:]
    if music is not None:
        edit["audio"] = _music(*music, seconds, notes)
    shown = []
    for overlay in overlays or []:
        if overlay.at >= seconds:
            notes.append(f"A picture at {overlay.at:g} s was left out: the video is {seconds:.1f} s long.")
            continue
        shown.append({
            "file": overlay.path, "at": {"sec": overlay.at}, "dur": round(min(overlay.seconds, seconds - overlay.at), 3),
            "x": overlay.x, "y": overlay.y,
        })
    if shown:
        edit["overlays"] = shown
    return Composed(edit=edit, seconds=round(seconds, 2), size=canvas, notes=notes)


def _music(music: Music, file: Facts, seconds: float, notes: list[str]) -> list[dict]:
    """The bed from the first frame to the last: cut to length, or played again
    until the video is over."""
    if not file.has_sound or file.seconds <= 0:
        raise PlanProblem(f"{file.path} has no sound in it.")
    beds: list[dict] = []
    at = 0.0
    while at < seconds - 0.01:
        length = min(file.seconds, seconds - at)
        last = at + length >= seconds - 0.01
        beds.append({
            "file": file.path, "at": {"sec": round(at, 3)}, "dur": round(length, 3), "gainDb": music.volume_db,
            "role": "music", "duck": music.under_speech,
            **({"fadeIn": MUSIC_FADE_IN} if not beds else {}),
            **({"fadeOut": min(MUSIC_FADE_OUT, round(length / 2, 3))} if last else {}),
        })
        at += length
        if len(beds) >= 500:
            break
    if len(beds) > 1:
        notes.append(f"The music is {file.seconds:g} s long, so it plays {len(beds)} times.")
    return beds


__all__ = [
    "SIZES", "Composed", "Facts", "Fit", "MAX_PICTURES", "MAX_PIECES", "Music", "Overlay", "Picture", "Piece", "Place",
    "PlanProblem", "Shape", "canvas_of", "compose", "crop_for", "picture_box", "whole_rect",
]
