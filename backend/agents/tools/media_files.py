"""What a picture or a clip file is, read from its own bytes.

Used wherever a file arrives that Duct did not make: the name a file has says
nothing about what is in it. Framework-free, and no decoder beyond Pillow.
"""

from __future__ import annotations

import logging
from io import BytesIO
from math import gcd
from typing import Any

logger = logging.getLogger(__name__)

# The long edge a picture is kept at: twice a slide's, so it can be cropped.
MAX_PICTURE_EDGE = 4096
_PICTURE_FORMATS = ("PNG", "JPEG", "WEBP")


def is_mp4(data: bytes) -> bool:
    """An MP4 says so in its first box, whatever its name claims. A QuickTime
    file has the same box and another brand."""
    return len(data) >= 12 and data[4:8] == b"ftyp" and data[8:12] != b"qt  "


def redraw_picture(data: bytes) -> tuple[bytes, str] | None:
    """The picture drawn again: upright, at most ``MAX_PICTURE_EDGE`` long, and
    without what the camera wrote into it. None when it is not a picture Duct
    takes."""
    from PIL import Image, ImageOps

    try:
        with Image.open(BytesIO(data), formats=_PICTURE_FORMATS) as opened:
            image = ImageOps.exif_transpose(opened)
            image.thumbnail((MAX_PICTURE_EDGE, MAX_PICTURE_EDGE))
            clear = image.mode in ("RGBA", "LA", "PA") or "transparency" in image.info
            # A new image carries pixels and nothing else.
            drawn = image.convert("RGBA" if clear else "RGB")
            drawn.info = {}
            out = BytesIO()
            if clear:
                drawn.save(out, format="PNG")
                return out.getvalue(), "image/png"
            drawn.save(out, format="JPEG", quality=92)
            return out.getvalue(), "image/jpeg"
    except Exception:  # noqa: BLE001 — Pillow raises many kinds for a bad file
        logger.info("content: an imported file was not a picture", exc_info=True)
        return None


def mp4_facts(data: bytes) -> dict[str, Any]:
    """Length and shape of an MP4 from its own header, without a decoder:
    ``duration_seconds`` from ``mvhd`` and ``aspect_ratio`` ("9:16") from
    the first track with a picture. Whatever the file does not say is left out."""
    facts: dict[str, Any] = {}

    def number(at: int, width: int) -> int:
        return int.from_bytes(data[at:at + width], "big")

    at = data.find(b"mvhd")
    if at >= 0:
        # version 1 writes its times in eight bytes, version 0 in four
        scale_at, width = (at + 24, 8) if data[at + 4:at + 5] == b"\x01" else (at + 16, 4)
        scale, length = number(scale_at, 4), number(scale_at + 4, width)
        if scale and length:
            facts["duration_seconds"] = round(length / scale, 2)
    at = data.find(b"tkhd")
    while at >= 0:
        size_at = at + (92 if data[at + 4:at + 5] == b"\x01" else 80)
        # 16.16 fixed point, and zero on a sound track
        wide, tall = number(size_at, 4) >> 16, number(size_at + 4, 4) >> 16
        if wide and tall:
            # A phone writes a portrait clip sideways and turns it with the
            # track's matrix, whose first number is then zero.
            if number(size_at - 36, 4) == 0:
                wide, tall = tall, wide
            part = gcd(wide, tall)
            facts["aspect_ratio"] = f"{wide // part}:{tall // part}"
            break
        at = data.find(b"tkhd", at + 4)
    return facts
