"""``import_from_folder``: a picture or a clip off the person's computer, into the post.

The agent's file tools read text. A folder attached to a content chat mostly
holds what text tools refuse: product shots, a screen recording, the photo
from last week's event. This is the one way their bytes travel, and it is a
tool of its own so they never pass through the model: the desktop shell hands
the file over in pieces (``agents/core/device.fetch_file``), Duct saves it
beside what it generates, and the model gets an asset id and, where it can
see, the picture.

The rules, each a decision:

* **A picture is drawn again before it is kept.** A phone writes where a photo
  was taken into the file, and what Duct saves has a public address. Drawing
  it again drops that, turns it the right way up, and refuses a file that is
  not the picture its name claims.
* **A clip becomes a take of the post in this chat**, the way a generated one
  does, so the player, the review and publishing see it at once and the
  earlier takes stay. It is marked as the person's own footage, so it does not
  get TikTok's AI label (``video.made_by_model``).
* **MP4 only.** It is what the player, the export and every scheduler take.
* **It needs the desktop app that can send bytes.** An older one says
  ``failed``, and the agent is told to say "update Duct for desktop" rather
  than that the file is broken.

Framework-free but for the one-line binder at the end.
"""

from __future__ import annotations

import asyncio
import json
import logging
import math
from datetime import datetime, timezone
from typing import Any
from uuid import UUID

from pydantic import BaseModel, Field

from agents.content.events import ContentEvent
from agents.content.schema import ContentSession
from agents.content.tools import (
    _attach_image_to_slide,
    _build_post_payload,
    _open_db,
    _post_lock,
    _require_item,
    _require_post,
    _require_slide,
)
from agents.content.video import VIDEO_POST_TYPE, cut_of
from agents.core.device import DeviceCode, EmitFn, fetch_file
from agents.core.lc import bind_tool_lc
from agents.core.telemetry import tool_span
from agents.tools.media_files import is_mp4, mp4_facts, redraw_picture
from agents.tools.results import downscale_for_vision, image_block
from models.content import ContentAsset

logger = logging.getLogger(__name__)

IMPORT_TOOL = "import_from_folder"

MAX_PICTURE_BYTES = 20 * 1024 * 1024
MAX_CLIP_BYTES = 100 * 1024 * 1024
_CLIP_NAMES = (".mp4", ".m4v", ".mov")

DESCRIPTION = (
    "Bring one picture (PNG, JPEG, WebP, up to 20 MB) or one clip (MP4, up to 100 MB) from "
    "an attached folder into Duct. `path` is the file as your file tools list it, under "
    "/folders/. A picture comes back as an asset id: pass `slide_id` to put it on that "
    "slide as it is, or use the id as a reference for generate_image or as "
    "generate_video's first frame. A clip becomes the newest take of this chat's post and "
    "the one it plays. Only a file the person asked to use, never a whole folder. Text "
    "files are read with read_file, not with this."
)

_LIMITS = "over the limit: 20 MB for a picture, 100 MB for a clip. Ask for a smaller export."
_WORDS: dict[str, str] = {
    DeviceCode.TOO_LARGE: f"That file is {_LIMITS}",
    DeviceCode.FAILED: (
        "The computer could not send that file. If the folder otherwise lists and reads, the "
        "person's Duct desktop app is older than this feature: tell them to update it, then try again."
    ),
}


class ImportArgs(BaseModel):
    path: str = Field(description="The file, e.g. /folders/Launch/hero.jpg.")
    slide_id: str = Field("", description="For a picture: the slide to put it on, as it is.")
    item_index: int | None = Field(None, ge=0, description="For a collage or before-after slide: the cell, from 0.")


def _error(message: str) -> str:
    return json.dumps({"status": "error", "message": message})


def _keep(db: Any, project_id: UUID, data: bytes, mime: str, *, name: str, post_id: UUID | None, params: dict) -> ContentAsset:
    from service.generated_media import persist_generated_media

    return persist_generated_media(
        project_id, data, mime, db=db, prompt="", model="", post_id=post_id, source="upload",
        params={**params, "size_bytes": len(data), "file_name": name[:200]},
    )


async def import_file(
    project_id: UUID, session: ContentSession, emit: EmitFn, *,
    path: str, slide_id: str = "", item_index: int | None = None, vision: bool = True, folders_of: Any = None,
) -> str | list[dict]:
    """Fetch, check, keep, and put it where it was asked for. Every failure is
    a sentence the model can act on."""
    # The name decides only how much is worth fetching; the bytes decide what it is.
    clip = path.strip().lower().endswith(_CLIP_NAMES)
    got = await fetch_file(folders_of or session, emit, path, max_bytes=MAX_CLIP_BYTES if clip else MAX_PICTURE_BYTES)
    if not got.get("ok"):
        if got.get("code") == DeviceCode.TOO_LARGE and got.get("size"):
            # Rounded up: a byte over 20 MB must not read as "20.0 MB, over the limit".
            return _error(f"That file is {math.ceil(got['size'] / 1024 / 1024 * 10) / 10:,.1f} MB, {_LIMITS}")
        return _error(_WORDS.get(got.get("code", ""), got.get("message", "")))
    data, name = got["data"], got["name"]
    if is_mp4(data):
        return await _import_clip(project_id, session, emit, data, name)
    drawn = await asyncio.to_thread(redraw_picture, data)
    if drawn is None:
        return _error(
            f"{name} is not a file this can bring in: a picture has to be PNG, JPEG or WebP, and a "
            "clip has to be an MP4 (a MOV needs exporting as MP4 first)."
        )
    return await _import_picture(
        project_id, session, emit, drawn, name, slide_id=slide_id.strip(), item_index=item_index, vision=vision,
    )


async def _import_picture(
    project_id: UUID, session: ContentSession, emit: EmitFn, drawn: tuple[bytes, str], name: str,
    *, slide_id: str, item_index: int | None, vision: bool,
) -> str | list[dict]:
    data, mime = drawn
    attached = False
    async with _post_lock(str(session.post_id)):
        with _open_db() as db:
            row = None
            if slide_id:
                # Before anything is stored: a slide that is not there is the
                # model's to correct, not a picture left in the library.
                row, err = _require_post(db, project_id, session.post_id)
                if err:
                    return err
                slide, _at, err = _require_slide(row, slide_id)
                if err or (err := _require_item(slide, item_index)):
                    return err
            asset = _keep(db, project_id, data, mime, name=name, post_id=session.post_id, params={})
            answer = {"status": "ok", "kind": "picture", "asset_id": str(asset.id), "url": asset.url}
            if row is not None:
                attached = _attach_image_to_slide(
                    db, row, slide_id, asset_id=str(asset.id), url=asset.url, item_index=item_index,
                )
                db.commit()
                db.refresh(row)
                await emit({
                    "event": ContentEvent.POST_DRAFT_UPDATED,
                    "session_id": session.session_id,
                    "post_id": str(row.id),
                    "payload": _build_post_payload(row, db),
                })
    answer["attached_to"] = slide_id if attached else None
    text = json.dumps(answer)
    if not vision:
        return text
    return [image_block(*await asyncio.to_thread(downscale_for_vision, data, mime)), {"type": "text", "text": text}]


async def _import_clip(project_id: UUID, session: ContentSession, emit: EmitFn, data: bytes, name: str) -> str:
    async with _post_lock(str(session.post_id)):
        with _open_db() as db:
            row, err = _require_post(db, project_id, session.post_id)
            if err:
                return _error("A clip joins a post, and this chat has none yet. Save the post's draft first, then bring the clip in.")
            facts = mp4_facts(data)
            asset = _keep(db, project_id, data, "video/mp4", name=name, post_id=row.id, params=facts)
            row.video = cut_of(asset)
            row.post_type = VIDEO_POST_TYPE
            row.updated_at = datetime.now(timezone.utc)
            db.add(row)
            db.commit()
            db.refresh(row)
            await emit({
                "event": ContentEvent.POST_DRAFT_UPDATED,
                "session_id": session.session_id,
                "post_id": str(row.id),
                "payload": _build_post_payload(row, db),
            })
            return json.dumps({
                "status": "ok", "kind": "clip", "asset_id": str(asset.id), "url": asset.url,
                "attached_to_post": str(row.id), **facts,
            })


def build_folder_import_tool_lc(
    project_id: UUID, session: ContentSession, emit: EmitFn, *, vision: bool, log_prefix: str = "content-v1",
    folders_of: Any = None,
) -> Any:
    """``import_from_folder`` bound to this project, this chat and its post.
    ``folders_of`` is the chat the folders are attached to, where the post is a
    skill's and its session has none of its own."""

    async def import_from_folder(path: str, slide_id: str = "", item_index: int | None = None) -> str | list[dict]:
        with tool_span(tool_name=IMPORT_TOOL, agent_name=log_prefix):
            try:
                return await import_file(
                    project_id, session, emit, path=path, slide_id=slide_id or "", item_index=item_index, vision=vision,
                    folders_of=folders_of,
                )
            except Exception:
                logger.exception("content: import_from_folder failed")
                return _error("Bringing that file in hit a snag. Try once more, then tell the person.")

    return bind_tool_lc(import_from_folder, name=IMPORT_TOOL, description=DESCRIPTION, args_schema=ImportArgs)


__all__ = ["IMPORT_TOOL", "build_folder_import_tool_lc", "import_file"]
