"""Content's post writer, working inside another agent's chat.

What the canvas agent's ``post-writer`` and ``visuals`` skills work with
(``agents/skills/library``). As with the planner (``planner.py``), it is
Content Studio's own writer and not a second one: the same ``submit_post_draft``
with its length, voice and figures checks, the same review by a reader who did
not write the post, the same one-at-a-time pictures on the person's own image
key. Publishing is not here: it is the button on the post.

Three things differ, because no run opened this session on a post:

* **The agent opens the post** with ``open_post``, a new one for a channel or
  one there already, and reads there what Content's opening turn would have
  told it. The writers refuse until it has. One post is open at a time.
* **The writer keeps a session of its own** (``ContentSession``, on
  ``InsightsSession.writer``): the post open now, what the run may spend on
  pictures, and the slide renders the browser owes. It is never registered; it
  shares the chat's id and stream, and the render routes find it through the
  chat (``routes/content.py``).
* **A chat holds several posts**, so it is never filed as one post's own chat.
  Which ones are on its board is kept in the conversation's ``meta``.

A picture or a clip need not be for a post at all: one that is for none stands
on the board by itself (``MEDIA_ADDED``), is kept there the same way, and can
go in a report or a brief by its id. The tools call the picture and video
models themselves, on the person's keys, so this holds whatever model the chat
runs on.
"""

from __future__ import annotations

import asyncio
import logging
from datetime import date
from typing import Any
from uuid import UUID

from pydantic import BaseModel, Field

from agents.content import channels
from agents.content.events import ContentEvent
from agents.content.prompts import build_post_brief
from agents.content.schema import ContentSession, Day, make_session
from agents.content.subagents import REVIEW_POST_TOOLS, build_review_post_subagent
from agents.content.tools import _build_post_payload, build_content_tools_lc
from agents.content.v1.runner import EmitFn, _day_story, _load_brand_context, _recent_posts
from agents.core.lc import bind_tool_lc
from agents.skills import POST_WRITER, VISUALS

logger = logging.getLogger(__name__)

OPEN_POST_TOOL = "open_post"
OPEN_POST_DESCRIPTION = (
    "Open the post you are about to write, change or make pictures for, and read what it is held to: the "
    "brand and its voice, the channel's rules, what was posted lately, and the shape of a post. For a new "
    "one give its channel and what it is about; for a day of the saved plan give the date; for one there "
    "is already give its id. It is on the board from then on. One post is open at a time: open again to "
    "move to another, or to start a second one."
)
#: Where a conversation keeps the posts on its board, oldest first.
BOARD_POSTS_KEY = "board_posts"
#: And the pictures and clips that are for no post, oldest first.
BOARD_MEDIA_KEY = "board_media"
MAX_ON_BOARD = 20
#: As much of a post's first line as names it.
_NAMED_CHARS = 160


class OpenPostArgs(BaseModel):
    channel: channels.Platform | None = Field(
        None, description="Where the post goes. Empty for a planned day or a post there already, which know."
    )
    topic: str = Field("", description="What a new post is about, in a few words.")
    plan_date: date | None = Field(None, description="A day of the saved plan to write, YYYY-MM-DD.")
    post_id: UUID | None = Field(None, description="A post there is already.")


def writer_session(chat: Any, project_id: UUID) -> ContentSession:
    """The writer of this chat, made on first use and kept: the agent is built
    again when the person moves a dial, and the post open now stays open."""
    if chat.writer is None:
        writer = make_session(chat.session_id, project_id, "draft_post")
        writer.as_skill = True
        writer.event_queue = chat.event_queue
        writer.user_id = chat.user_id
        writer.conversation_id = chat.conversation_id
        chat.writer = writer
    return chat.writer


# ---------------------------------------------------------------------------
# What is on the board
# ---------------------------------------------------------------------------

def _db():
    from sqlmodel import Session

    from db.session import get_engine

    return Session(get_engine())


def _keep_on_board(conversation_id: UUID | None, kept_as: str, row_id: str, replaces: str = "") -> None:
    from models.content import AgentConversation

    if conversation_id is None:
        return
    with _db() as db:
        conversation = db.get(AgentConversation, conversation_id)
        if conversation is None:
            return
        meta = dict(conversation.meta or {})
        kept = [r for r in meta.get(kept_as) or [] if r != row_id]
        if replaces in kept:
            kept[kept.index(replaces)] = row_id
        else:
            kept.append(row_id)
        meta[kept_as] = kept[-MAX_ON_BOARD:]
        conversation.meta = meta
        db.add(conversation)
        db.commit()


def _last_on_board(conversation_id: UUID, project_id: UUID) -> tuple[UUID, str] | None:
    """The post this conversation worked on last, and its channel."""
    from models.content import AgentConversation, ContentPost

    with _db() as db:
        conversation = db.get(AgentConversation, conversation_id)
        for post_id in reversed(((conversation.meta or {}) if conversation else {}).get(BOARD_POSTS_KEY) or []):
            row = db.get(ContentPost, UUID(str(post_id)))
            if row is not None and row.project_id == project_id:
                return row.id, channels.primary_channel(row.platforms)
    return None


async def restore_writer(chat: Any) -> None:
    """Open the last post again when a chat is reopened, so "shorter" still
    means that one. The board reads its posts back itself (the app's
    InsightsWorkspace), which also covers a page reloaded mid-chat."""
    writer = chat.writer
    if writer is None or writer.conversation_id is None or writer.post_id is not None:
        return
    try:
        last = await asyncio.to_thread(_last_on_board, writer.conversation_id, writer.project_id)
    except Exception:  # noqa: BLE001 — the chat still opens, with no post open in it
        logger.warning("writer: no post reopened for conversation %s", writer.conversation_id, exc_info=True)
        return
    if last is not None:
        writer.post_id, writer.channel = last


def _on_board(session_id: str, post: dict) -> dict:
    return {
        "event": ContentEvent.POST_DRAFT_UPDATED, "session_id": session_id, "post_id": post["id"], "payload": post,
    }


# ---------------------------------------------------------------------------
# Opening a post
# ---------------------------------------------------------------------------

def _planned_day(project_id: UUID, when: date) -> tuple[UUID, int, Day] | None:
    """The saved plan's day on ``when``: the plan, the day's index, the day.
    The newest plan wins where two cover the date, as the calendar has it."""
    from sqlmodel import select

    from models.content import ContentPlan

    with _db() as db:
        plans = db.exec(
            select(ContentPlan).where(ContentPlan.project_id == project_id).order_by(ContentPlan.created_at.desc())
        ).all()
        for plan in plans:
            index = (when - plan.start_date).days if plan.start_date else -1
            if 0 <= index < len(plan.days or []) and isinstance(plan.days[index], dict):
                return plan.id, index, Day.model_validate(plan.days[index])
    return None


def _saved_post(project_id: UUID, post_id: UUID) -> dict | None:
    from models.content import ContentPost

    with _db() as db:
        row = db.get(ContentPost, post_id)
        return _build_post_payload(row, db) if row is not None and row.project_id == project_id else None


async def start_on_post(writer: ContentSession, post_id: UUID) -> str:
    """The chat was started from a post in Content Studio: keep that post on
    its board, and say in the agent's turn which one the person means.

    It is named, not opened: ``open_post`` is what reads the agent the brand
    and the channel's rules, and an edit made without them is the edit this
    would invite. ``""`` for a post that is gone or another project's, and the
    chat is then an ordinary one."""
    try:
        post = await asyncio.to_thread(_saved_post, writer.project_id, post_id)
        if post is None:
            return ""
        await asyncio.to_thread(_keep_on_board, writer.conversation_id, BOARD_POSTS_KEY, str(post_id))
    except Exception:  # noqa: BLE001 — the person's question still runs without it
        logger.warning("writer: chat not started on post %s", post_id, exc_info=True)
        return ""
    about = " ".join((post.get("hook_text") or post.get("topic") or "untitled").split())[:_NAMED_CHARS]
    return (
        "<post_on_the_board>\n"
        f"They started this chat from one of their posts, for {channels.primary_channel(post['platforms'])}, and it is "
        f"on the board beside it: \"{about}\" (id {post_id}). What they ask is about this post unless they say "
        f"otherwise. You have not read it: load {POST_WRITER} for its words or {VISUALS} for its pictures, and call "
        f"{OPEN_POST_TOOL} with that id before anything else about it.\n"
        "</post_on_the_board>"
    )


async def _open(
    writer: ContentSession, emit: EmitFn, *, channel: str | None, topic: str, plan_date: date | None, post_id: UUID | None,
) -> str:
    project_id = writer.project_id
    plan_id, index, day = None, None, None
    if plan_date is not None:
        found = await asyncio.to_thread(_planned_day, project_id, plan_date)
        if found is None:
            return f"The saved plan has nothing on {plan_date.isoformat()}. A plan still waiting for a yes is not saved."
        plan_id, index, day = found
        post_id = post_id or day.post_id
    post = await asyncio.to_thread(_saved_post, project_id, post_id) if post_id is not None else None
    if post_id is not None and post is None:
        return "There is no such post in this project. fetch_content_history lists the ones there are."
    wanted = channels.primary_channel(post["platforms"]) if post else (
        channel or (channels.primary_channel(day.platforms) if day else "")
    )
    if not wanted:
        return "Say which channel the post is for: the brand's own are in <business_context>. Ask when it is not clear."
    brand, recent = await asyncio.gather(
        asyncio.to_thread(_load_brand_context, project_id), asyncio.to_thread(_recent_posts, project_id),
    )
    if day is not None and day.sources:
        writer.story = await asyncio.to_thread(_day_story, writer.user_id, project_id, day)

    # Only now, so a call that came to nothing leaves the post that was open.
    writer.plan_id, writer.day_index = plan_id, index
    writer.post_id, writer.channel = UUID(post["id"]) if post else None, wanted
    writer.draft_check_due = False
    if post is not None:
        await emit(_on_board(writer.session_id, post))
    return build_post_brief(
        brand, channel=channels.resolve(wanted), day=day, topic=topic or (post or {}).get("topic") or "",
        recent_posts=recent, saved=post is not None,
    )


def build_writer_tools_lc(
    chat: Any, project_id: UUID, emit: EmitFn, *, vision: bool, llm: Any, guards: list[Any],
) -> tuple[dict[str, Any], list[dict]]:
    """``(tools by name, sub-agents)``: what the two skills pick from, and the
    reader who checks a draft. ``guards`` are the chat's own sub-agent limits."""
    writer = writer_session(chat, project_id)
    kept: set[str] = set()

    async def emit_and_keep(event: dict) -> None:
        kind, kept_as, row_id = event.get("event"), "", ""
        if kind == ContentEvent.POST_DRAFT_UPDATED:
            kept_as, row_id = BOARD_POSTS_KEY, str(event.get("post_id") or "")
        elif kind == ContentEvent.MEDIA_ADDED:
            kept_as, row_id = BOARD_MEDIA_KEY, event["media"]["id"]
        if row_id and row_id not in kept:
            kept.add(row_id)
            try:
                await asyncio.to_thread(
                    _keep_on_board, writer.conversation_id, kept_as, row_id, str(event.get("replaces") or ""))
            except Exception:  # noqa: BLE001 — the row is saved; only a reopened board would miss it
                logger.warning("writer: %s not kept on the board", row_id, exc_info=True)
        await emit(event)

    async def open_post(
        channel: str | None = None, topic: str = "", plan_date: date | None = None, post_id: UUID | None = None,
    ) -> str:
        try:
            return await _open(
                writer, emit_and_keep, channel=channel, topic=topic, plan_date=plan_date, post_id=post_id)
        except Exception:  # noqa: BLE001 — a post that cannot open is said, never a dead turn
            logger.warning("writer: could not open a post", exc_info=True)
            return "The post could not be opened just now. Try once more, then tell the person."

    tools = [
        bind_tool_lc(open_post, name=OPEN_POST_TOOL, description=OPEN_POST_DESCRIPTION, args_schema=OpenPostArgs),
        # The chat has its own memory tools, and nothing here publishes.
        *build_content_tools_lc(project_id, emit_and_keep, writer, vision=vision, remember=False),
    ]
    by_name = {tool.name: tool for tool in tools}
    reviewer = build_review_post_subagent([by_name[n] for n in REVIEW_POST_TOOLS], llm, middleware=guards)
    return by_name, [reviewer]


__all__ = ["OPEN_POST_TOOL", "build_writer_tools_lc", "restore_writer", "start_on_post", "writer_session"]
