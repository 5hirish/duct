"""Comment pins: a comment a person drops on one part of an artifact.

A pin is a chat message with an address. The person clicks a block of a
rendered artifact (a report's headline, one of its charts), types a comment,
and the message reaches the session like any other, steered into a running
turn or queued for the next. What makes it a pin is the address it carries:
which artifact, which block of its layout, and the JSON Pointer that block
draws from, so the model reads the comment against the exact data the person
was looking at.

A comment can also be on the canvas's board rather than on a part of one
report: on an empty spot, on a whole frame, or on several frames together
("combine these two"). It then carries ``board`` instead of a block: the
frames it is on and the nearest ones around it, by the ids the ``<board>`` map
uses (``service/artifact_store.board_block``), so the model reads where the
person is pointing against the map it already holds. The app works both out
(app/src/lib/boardComments.js), because where a frame sits is the browser's.

Three rules, and why:

* **No new table.** A thread is the conversation's own rows: the comment is
  the USER event with a ``pin`` beside its content, the reply is the
  assistant message after it, and a resolve is one ``pin_resolved`` event.
  Before a table, the store that already records "what was said"
  (``agent_events``) was the right one.
* **The address is data, never instructions.** Every field is bounded and
  escaped before it reaches the model, because the client writes all of it.
* **The model is told what a pin asks of it, not how to answer.** If the
  comment shows the artifact is wrong, the agent revises it through the
  artifact's own validated path; the generic text tools refuse a run
  (``agents/core/artifact_tools.py``).

Plan and the reasoning behind pins: ``docs/engineering/2026-12-05-canvas-plan.md``.
"""

from __future__ import annotations

from typing import Literal
from xml.sax.saxutils import escape, quoteattr

from pydantic import BaseModel, Field, model_validator

#: The event kind a resolve is stored under (``agents/core/events.EventKind``).
PIN_RESOLVED = "pin_resolved"


#: The edge of any board a person could reach, in its own pixels.
_FAR = 1_000_000
#: What the app calls a kind of frame, in words (``FrameKind`` in
#: app/src/components/canvas/CanvasFrames.jsx). One it adds later is a "frame".
_FRAME_WORDS = {
    "run": "report", "html": "page", "markdown": "document", "doc": "document", "writing": "document being written",
    "plan": "content plan", "post": "post", "media": "picture or clip", "file": "file", "video": "video",
}


class BoardFrame(BaseModel):
    """A frame on the board, as the person saw it named."""

    # The frame's id in the ``<board>`` map; a post's, picture's or video's own.
    id: str = Field(min_length=1, max_length=96)
    kind: str = Field(default="", max_length=16)
    title: str = Field(default="", max_length=160)


class FrameAround(BoardFrame):
    """One near a comment but not under it."""

    side: Literal["left", "right", "above", "below"]
    gap: int = Field(ge=0, le=_FAR)


class BoardSpot(BaseModel):
    """Where on the board a comment is, what it is on and what is around it."""

    x: float = Field(ge=-_FAR, le=_FAR)
    y: float = Field(ge=-_FAR, le=_FAR)
    w: float = Field(default=0, ge=0, le=_FAR)
    h: float = Field(default=0, ge=0, le=_FAR)
    # From the first frame's corner, so the mark follows a frame that is moved.
    dx: float | None = Field(default=None, ge=-_FAR, le=_FAR)
    dy: float | None = Field(default=None, ge=-_FAR, le=_FAR)
    frames: list[BoardFrame] = Field(default_factory=list, max_length=12)
    around: list[FrameAround] = Field(default_factory=list, max_length=6)


class CommentPin(BaseModel):
    """Where a comment was dropped. Every field comes from the client."""

    thread_id: str = Field(min_length=1, max_length=64)
    # The stored artifact row (a UUID), or a slug the artifact tools resolve.
    # With a block, always; empty for a comment on the board.
    artifact_id: str = Field(default="", max_length=96)
    # The layout component the person clicked ("headline", "traffic").
    block: str = Field(default="", max_length=64)
    # Set instead of the two above when the comment is on the board itself.
    board: BoardSpot | None = None
    # The JSON Pointer that block draws from ("/headline"); "" when the
    # block binds nothing of its own (a static heading).
    pointer: str = Field(default="", max_length=200)
    # What the person saw the part called, for the model and for a reload.
    label: str = Field(default="", max_length=120)
    title: str = Field(default="", max_length=160)
    # Where on the block the click landed, as fractions of its box, so the
    # pin is drawn in the same spot after a reload or a resize.
    x: float | None = Field(default=None, ge=0, le=1)
    y: float | None = Field(default=None, ge=0, le=1)
    # An area the person dragged over, from (x, y), as fractions of the same
    # box; absent for a click on one spot.
    w: float | None = Field(default=None, ge=0, le=1)
    h: float | None = Field(default=None, ge=0, le=1)
    # The words under the click or inside the area, as the page showed them.
    # Empty on a page drawn in a sealed frame, which keeps its words: then
    # the area is all the model has to place the comment.
    quote: str = Field(default="", max_length=600)

    @model_validator(mode="after")
    def _is_somewhere(self) -> CommentPin:
        if self.board is None and not (self.artifact_id and self.block):
            raise ValueError("a comment needs a part of an artifact or a place on the board")
        return self


def _where(pin: CommentPin) -> str:
    """Where on the part the comment sits, in words a model can place."""
    if pin.x is None or pin.y is None:
        return ""
    pct = lambda n: round(n * 100)  # noqa: E731
    if pin.w and pin.h:
        return (
            f" They marked an area {pct(pin.x)}–{pct(pin.x + pin.w)}% across and "
            f"{pct(pin.y)}–{pct(pin.y + pin.h)}% down it."
        )
    return f" They clicked {pct(pin.x)}% across and {pct(pin.y)}% down it."


def _frame(frame: BoardFrame) -> str:
    return f"[{escape(frame.id)}] {_FRAME_WORDS.get(frame.kind, 'frame')} · {escape(frame.title or 'Untitled')}"


_SIDES = {"left": "to its left", "right": "to its right", "above": "above it", "below": "below it"}


def _board_context(thread_id: str, board: BoardSpot) -> str:
    """A comment on the board, for the model: what it is on, what is around it,
    and where something new would go. What to do is the person's words."""
    if not board.frames:
        on = "The person left this comment on an empty spot of the board."
        lands = "A new frame you make for it lands on that spot."
    elif len(board.frames) == 1:
        on = f"The person left this comment on one frame of the board, as a whole:\n- {_frame(board.frames[0])}"
        lands = "A change to it is its next version; something new made from it is a new frame, and lands beside it."
    else:
        listed = "\n".join(f"- {_frame(f)}" for f in board.frames)
        on = f"The person marked these {len(board.frames)} frames together and left one comment about them:\n{listed}"
        lands = (
            "Something made from them together is a new frame that builds on each, beside them, "
            "and they stay as they are unless the comment asks to change them."
        )
    around = "".join(f"\n- {_SIDES[f.side]}: {_frame(f)}" for f in board.around)
    return (
        f'<comment_pin place="board" thread={quoteattr(thread_id)}>\n'
        f"{on}"
        f"{chr(10) + 'Nearest around it:' + around if around else ''}\n"
        f"{lands} The ids are the ones in <board>; a post, a picture or a video has its own.\n"
        "</comment_pin>\n\n"
    )


def pin_context(pin: CommentPin) -> str:
    """The XML block that goes in front of a pinned comment for the model."""
    if pin.board is not None:
        return _board_context(pin.thread_id, pin.board)
    attrs = " ".join(
        f"{name}={quoteattr(value)}"
        for name, value in (
            ("artifact", pin.artifact_id),
            ("block", pin.block),
            ("pointer", pin.pointer),
            ("thread", pin.thread_id),
        )
    )
    part = escape(pin.label or pin.block)
    title = escape(pin.title) if pin.title else "the artifact on screen"
    # The page's own words, quoted as data: the client sent them.
    quote = f"\n<marked_text>{escape(pin.quote)}</marked_text>" if pin.quote.strip() else ""
    return (
        f"<comment_pin {attrs}>\n"
        f"The person left this comment on one part of {title}: {part}"
        f"{f' (data at {escape(pin.pointer)})' if pin.pointer else ''}.{_where(pin)}"
        f"{' The text they marked is below.' if quote else ''} "
        "Answer about that part first. If the comment shows the artifact is wrong, "
        "check where the figure came from, then revise the artifact itself and say what changed."
        f"{quote}\n"
        "</comment_pin>\n\n"
    )


def stored_pin(pin: CommentPin) -> dict:
    """The pin as written beside the comment's USER event."""
    return pin.model_dump(exclude_none=True)
