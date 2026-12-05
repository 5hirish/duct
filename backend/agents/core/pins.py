"""Comment pins: a comment a person drops on one part of an artifact.

A pin is a chat message with an address. The person clicks a block of a
rendered artifact (a report's headline, one of its charts), types a comment,
and the message reaches the session like any other, steered into a running
turn or queued for the next. What makes it a pin is the address it carries:
which artifact, which block of its layout, and the JSON Pointer that block
draws from, so the model reads the comment against the exact data the person
was looking at.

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

from xml.sax.saxutils import escape, quoteattr

from pydantic import BaseModel, Field

#: The event kind a resolve is stored under (``agents/core/events.EventKind``).
PIN_RESOLVED = "pin_resolved"


class CommentPin(BaseModel):
    """Where a comment was dropped. Every field comes from the client."""

    thread_id: str = Field(min_length=1, max_length=64)
    # The stored artifact row (a UUID), or a slug the artifact tools resolve.
    artifact_id: str = Field(min_length=1, max_length=96)
    # The layout component the person clicked ("headline", "traffic").
    block: str = Field(min_length=1, max_length=64)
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


def pin_context(pin: CommentPin) -> str:
    """The XML block that goes in front of a pinned comment for the model."""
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
    return (
        f"<comment_pin {attrs}>\n"
        f"The person left this comment on one part of {title}: {part}"
        f"{f' (data at {escape(pin.pointer)})' if pin.pointer else ''}. "
        "Answer about that part first. If the comment shows the artifact is wrong, "
        "check where the figure came from, then revise the artifact itself and say what changed.\n"
        "</comment_pin>\n\n"
    )


def stored_pin(pin: CommentPin) -> dict:
    """The pin as written beside the comment's USER event."""
    return pin.model_dump()
