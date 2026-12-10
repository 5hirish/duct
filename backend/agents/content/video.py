"""A video post's clip, as the tool, the routes and publishing all read it.

A clip is a ``content_assets`` row with a ``video/*`` type and its post id,
one row per take; the post's ``video`` column names the chosen one (the
*cut*) and carries what the viewport shows without a second query. Three
callers need the same answers — which takes a post has, what the cut is, and
which file publishing sends — so they are answered once, here, rather than in
``agents/content/tools.py`` and ``routes/content.py`` separately.

Framework-free: SQLModel and the asset model, nothing from an agent harness.
"""

from __future__ import annotations

from math import gcd
from typing import Any
from uuid import UUID

from sqlmodel import Session, select

from models.content import ContentAsset, ContentPost

#: Where a clip's opening is sampled for see_opening, in seconds. Most people
#: who leave a short video leave in the first two seconds; six stills across
#: them show whether something fills the frame at once and changes by the
#: time a thumb decides, which one cover frame cannot.
OPENING_SECONDS: tuple[float, ...] = (0.0, 0.3, 0.6, 1.0, 1.5, 2.0)
#: The longest still (base64) see_opening takes from the browser. It sends
#: 360x640 JPEGs of a few tens of KB; this is ample room and keeps a forged
#: request from parking megabytes in the session.
MAX_STILL_B64 = 400_000

#: How many takes a post lists, newest first. The player shows these; older
#: ones stay in the media library.
MAX_TAKES = 6

VIDEO_POST_TYPE = "video"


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


def is_video_asset(asset: ContentAsset) -> bool:
    return str(asset.mime_type or "").startswith("video/")


def made_by_model(asset: ContentAsset) -> bool:
    """A model made this file, so TikTok's AI-generated label covers it.

    An upload is the person's own. A take the app exported with the words on
    it (``source="export"``) copies its source's ``model``, so it is a model's
    only when the clip under the words was: labelling a person's own footage
    as AI-made is as wrong as leaving a generated clip unlabelled."""
    source = asset.source or "upload"
    if source == "upload":
        return False
    if source == "export":
        return bool(asset.model)
    return True


def cut_of(asset: ContentAsset) -> dict[str, Any]:
    """What ``content_posts.video`` stores for a chosen take. Everything but
    the ids comes from the asset's own params, so re-choosing an older take
    restores its facts exactly."""
    params = asset.params or {}
    return {
        "asset_id": str(asset.id),
        "url": asset.url,
        "mime_type": asset.mime_type,
        "prompt": asset.prompt,
        "model": asset.model,
        "duration_seconds": params.get("duration_seconds"),
        "aspect_ratio": params.get("aspect_ratio"),
        "resolution": params.get("resolution"),
        "first_frame_url": params.get("first_frame_url") or "",
        "cost_usd": params.get("cost_usd"),
        # A model made it, so TikTok's AI-generated label applies.
        "generated": made_by_model(asset),
        # A take the app saved with the video's words on it, and the take it
        # was made from (routes/content.py save_post_take).
        "words_on_screen": bool(params.get("words_on_screen")),
        "from_asset_id": params.get("from_asset_id") or "",
    }


def video_takes(db: Session, post: ContentPost) -> list[dict[str, Any]]:
    """The post's clips, newest first, each marked when it is the cut."""
    rows = db.exec(
        select(ContentAsset)
        .where(ContentAsset.post_id == post.id, ContentAsset.project_id == post.project_id)
        .where(ContentAsset.mime_type.like("video/%"))
        .order_by(ContentAsset.created_at.desc())
        .limit(MAX_TAKES)
    ).all()
    cut_id = str((post.video or {}).get("asset_id") or "")
    return [
        {**cut_of(row), "is_cut": str(row.id) == cut_id, "created_at": row.created_at.isoformat()}
        for row in rows
    ]


def take_for(db: Session, post: ContentPost, asset_id: Any) -> ContentAsset | None:
    """One of this post's clips by id, or None — never another post's."""
    try:
        row = db.get(ContentAsset, UUID(str(asset_id)))
    except ValueError:
        return None
    if row is None or row.post_id != post.id or row.project_id != post.project_id:
        return None
    return row if is_video_asset(row) else None


def publish_asset(db: Session, post: ContentPost) -> ContentAsset | None:
    """The one file a video post publishes: its cut, alone. None when the post
    has no clip yet, which the publish paths turn into "make one first"."""
    cut_id = (post.video or {}).get("asset_id")
    return take_for(db, post, cut_id) if cut_id else None
