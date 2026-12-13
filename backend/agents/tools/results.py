"""What a tool hands back to the model: the same few shapes in every tool file.

A failure is returned, never raised: an exception leaves the tool node and ends
the run, while a payload lets the model read the problem and correct course.
"""

from __future__ import annotations

import base64
import json

from pydantic import BaseModel


def ok(payload: dict | list | str) -> str:
    return payload if isinstance(payload, str) else json.dumps(payload, default=str)


def ok_model(m: BaseModel) -> str:
    """Success result from a typed model (text-only)."""
    return ok(m.model_dump(mode="json"))


def err(message: str) -> str:
    """An error the model can react to, in the shape every agent's tools use."""
    return json.dumps({"status": "error", "message": message})


def image_block(b64: str, mime: str) -> dict:
    """One image as a LangChain standard content block. ChatAnthropic turns it
    into a base64 image source inside the tool_result; that is how the model
    gets to *see* what it generated."""
    return {"type": "image", "base64": b64, "mime_type": mime}


def with_pictures(blocks: list[dict], m: BaseModel, *, vision: bool) -> str | list[dict]:
    """The pictures plus the typed payload where the model can look, the
    payload alone where it cannot."""
    if not vision:
        return ok({**m.model_dump(mode="json"), "preview": "not shown — this model cannot view images in tool results"})
    return [*blocks, {"type": "text", "text": m.model_dump_json()}]


def downscale_for_vision(data: bytes, mime: str, max_edge: int = 1536) -> tuple[str, str]:
    """A picture as the model is shown it: the long edge capped and an opaque
    photo re-encoded as JPEG. Claude resizes to 1568px on its side anyway, so
    this trims the upload and loses nothing; the original is what is kept.
    Returns (base64, mime type), and the original bytes on any error."""
    try:
        from io import BytesIO

        from PIL import Image

        img = Image.open(BytesIO(data))
        long_edge = max(img.width, img.height)
        if long_edge > max_edge:
            scale = max_edge / long_edge
            img = img.resize((max(1, round(img.width * scale)), max(1, round(img.height * scale))))
        buf = BytesIO()
        if img.mode in ("RGBA", "LA", "P"):
            img.save(buf, format="PNG")
            return base64.b64encode(buf.getvalue()).decode("ascii"), "image/png"
        img.convert("RGB").save(buf, format="JPEG", quality=85)
        return base64.b64encode(buf.getvalue()).decode("ascii"), "image/jpeg"
    except Exception:  # noqa: BLE001 — Pillow raises many kinds for a bad file
        return base64.b64encode(data).decode("ascii"), mime
