"""The agent sees a piece it designed, once, before it says it is done.

A designed piece (``artboard.py``) was checked by reading its source, which
says nothing of a headline that wraps onto a picture or a section that came out
empty. So when BuildReport stores one on the canvas, Duct asks the app the
person has open for a picture of it (``PIECE_LOOK_REQUESTED``), and the tool's
own result carries the pictures back (``app/src/lib/pieceCamera.js`` takes them).

Code holds the shape of it, not a prompt line:

- **One look at a piece for each message from the person.** The fix that
  follows is stored without another, so it is one round and never a loop.
- **No app, no wait worth having.** The picture has to come from a browser. One
  that does not answer in ``LOOK_TIMEOUT_SECONDS`` is not asked again until the
  person writes, and the agent is told the piece went unseen, so it cannot say
  it looked.
- **Facts beside the pictures, never a verdict**: where the picture stops, an
  error the page reported. What is wrong with it is the model's to see.

The canvas chat alone has one, on a model that reads images
(``agents/insights/v1/runner.py``): a scheduled run has nobody's app to ask.

Framework-free. The session holds a ``Looks``; ``routes/agents.py`` hands it
the app's answer.
"""

from __future__ import annotations

import asyncio
import base64
import logging
from dataclasses import dataclass, field
from io import BytesIO
from typing import Any, Awaitable, Callable
from uuid import uuid4

from agents.core.events import AgentEvent

logger = logging.getLogger(__name__)

#: Long enough for an app's kit, its fonts and its pictures to load.
LOOK_TIMEOUT_SECONDS = 25.0
#: The most pictures one look hands over, and the longest side of one. Past
#: 2,000 px a side Anthropic refuses a request that holds many images, and one
#: refused picture would fail the turn. ``pieceCamera.js`` keeps the same two.
LOOK_MAX_PICTURES = 6
LOOK_MAX_SIDE = 1600
#: One answer from the app, whole.
MAX_LOOK_BYTES = 8 * 1024 * 1024
PROBLEM_CHARS = 200

UNSEEN = {
    "not_seen": "nobody's app could show this piece, so you have not seen it as drawn",
    "now": "check the source for text that could overflow or overlap, and do not say you looked at it",
}
SEEN = (
    "The pictures above are this piece as drawn, in reading order. Look for what a visitor would trip on: words cut "
    "off or overlapping, hard to read on what is behind them, an empty or broken area, things that do not line up, "
    "nothing that reads first. A shadow that falls the wrong way is the camera's and not the page's. Fix what you see in one BuildReport call with edits, or leave it if it holds up. "
    "Duct shows you each piece once a message, so the fix comes back without a picture."
)


@dataclass
class Look:
    """What came back: JPEGs in base64, in reading order, and what to say with them."""

    pictures: list[str]
    note: dict


def _sound(picture: Any) -> bool:
    """A JPEG that opens, within the size every provider takes."""
    from PIL import Image

    try:
        with Image.open(BytesIO(base64.b64decode(picture, validate=True))) as image:
            image.verify()
            return image.format == "JPEG" and max(image.size) <= LOOK_MAX_SIDE
    except Exception:  # noqa: BLE001 — whatever is wrong with it, it is not shown
        return False


def _note(answer: dict, app: bool) -> dict:
    drawn, whole = answer.get("drawn"), answer.get("whole")
    cut = isinstance(drawn, int) and isinstance(whole, int) and drawn < whole
    return {
        "seen": SEEN,
        **({"stops_at": f"the pictures show the first {drawn} of {whole} px"} if cut else {}),
        **({"only": "its opening screen: nothing was pressed"} if app else {}),
        **({"page_error": str(answer["problem"])[:PROBLEM_CHARS]} if answer.get("problem") else {}),
    }


@dataclass
class Looks:
    """A session's looks: what is being waited for, and what was seen since
    the person last wrote."""

    _waiting: dict[str, asyncio.Future] = field(default_factory=dict)
    _seen: set[str] = field(default_factory=set)
    _unanswered: bool = False

    def person_wrote(self) -> None:
        """A new message (``routes/agents.py``): anything may be looked at
        again, and whoever wrote it has an app open."""
        self._seen.clear()
        self._unanswered = False

    def answer(self, look_id: str, answer: dict) -> bool:
        """Hand the app's pictures to the waiting look. False when nothing
        waits for that id: it timed out, or was answered."""
        fut = self._waiting.get(look_id)
        if fut is None or fut.done():
            return False
        fut.set_result(answer)
        return True

    async def at(
        self, emit: Callable[[dict], Awaitable[None]], *, artifact_id: str, group_id: str, app: bool = False,
    ) -> Look | None:
        """The stored version as drawn, or None when this piece was looked at
        already since the person wrote."""
        if group_id in self._seen:
            return None
        self._seen.add(group_id)
        if self._unanswered:
            return Look([], UNSEEN)
        look_id = uuid4().hex
        fut: asyncio.Future = asyncio.get_running_loop().create_future()
        self._waiting[look_id] = fut
        try:
            await emit({"event": AgentEvent.PIECE_LOOK_REQUESTED, "look_id": look_id, "artifact_id": artifact_id})
            answer = await asyncio.wait_for(fut, timeout=LOOK_TIMEOUT_SECONDS)
        except asyncio.TimeoutError:
            logger.info("look: no app drew %s in time", artifact_id)
            self._unanswered = True
            return Look([], UNSEEN)
        finally:
            self._waiting.pop(look_id, None)
        sent = list(answer.get("pictures") or [])[:LOOK_MAX_PICTURES]
        sound = await asyncio.to_thread(lambda: [p for p in sent if _sound(p)])
        if not sound:
            problem = str(answer.get("problem") or "")[:PROBLEM_CHARS]
            return Look([], {**UNSEEN, **({"page_error": problem} if problem else {})})
        return Look(sound, _note(answer, app))


__all__ = ["LOOK_MAX_PICTURES", "LOOK_MAX_SIDE", "LOOK_TIMEOUT_SECONDS", "MAX_LOOK_BYTES", "Look", "Looks"]
