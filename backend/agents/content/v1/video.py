"""The canvas chat's video work: what the ``video-editor`` skill works with.

The tools are ``agents/tools/video/tools.py``, and nothing in them is Content's.
This binds them to one chat, and keeps what they put on its board.

A video made here is a file on the person's computer, so the board keeps a card
about it (its name, its folder, its length) and never the file: the app plays it
from the folder where that folder is attached, and says where it is anywhere
else. A cut list's card names its video in Editor Studio.
"""

from __future__ import annotations

import asyncio
import logging
from typing import Any
from uuid import UUID

from agents.content.folder_import import build_folder_import_tool_lc
from agents.content.v1.runner import EmitFn
from agents.content.v1.writer import MAX_ON_BOARD, _db
from agents.core.events import AgentEvent
from agents.core.lc import bind_tool_lc
from agents.core.telemetry import tool_span
from agents.tools.video.tools import VideoDesk, VideoHome, VideoTool, build_video_tools

logger = logging.getLogger(__name__)

#: A few versions and a fix to each. More in one turn is a loop, not an editor.
VIDEO_EDITS_PER_RUN = 8
#: Where a conversation keeps the videos on its board, oldest first.
BOARD_VIDEOS_KEY = "board_videos"


def video_desk(chat: Any) -> VideoDesk:
    """This chat's desk, made on first use and kept when the agent is built again."""
    if chat.video is None:
        chat.video = VideoDesk()
    return chat.video


def _keep_video(conversation_id: UUID | None, card: dict) -> None:
    from models.content import AgentConversation

    if conversation_id is None:
        return
    with _db() as db:
        conversation = db.get(AgentConversation, conversation_id)
        if conversation is None:
            return
        meta = dict(conversation.meta or {})
        kept = [v for v in meta.get(BOARD_VIDEOS_KEY) or [] if isinstance(v, dict) and v.get("id") != card["id"]]
        meta[BOARD_VIDEOS_KEY] = [*kept, card][-MAX_ON_BOARD:]
        conversation.meta = meta
        db.add(conversation)
        db.commit()


def _bound(tool: VideoTool) -> Any:
    async def run(**args: Any) -> str | list[dict]:
        with tool_span(tool_name=tool.name, agent_name="canvas"):
            return await tool.fn(**args)

    return bind_tool_lc(run, name=tool.name, description=tool.description, args_schema=tool.args)


def build_video_tools_lc(
    chat: Any, project_id: UUID, emit: EmitFn, *, vision: bool, llm: Any, writer: Any,
) -> dict[str, Any]:
    """The video tools by name, and the one that takes a finished video into
    the post ``writer`` has open."""

    async def emit_and_keep(event: dict) -> None:
        if event.get("event") == AgentEvent.VIDEO_ADDED:
            try:
                await asyncio.to_thread(_keep_video, chat.conversation_id, event["video"])
            except Exception:  # noqa: BLE001 — the file is in their folder; only a reopened board would miss it
                logger.warning("video: card not kept on the board", exc_info=True)
        await emit(event)

    home = VideoHome(
        session=chat, emit=emit_and_keep, project_id=project_id, desk=video_desk(chat), open_db=_db, vision=vision, llm=llm,
    )
    take = build_folder_import_tool_lc(project_id, writer, emit, vision=vision, log_prefix="canvas", folders_of=chat)
    return {**{name: _bound(tool) for name, tool in build_video_tools(home).items()}, take.name: take}


__all__ = ["BOARD_VIDEOS_KEY", "build_video_tools_lc", "video_desk"]
