"""Content's planner, working inside another agent's chat.

The canvas agent loads a skill to plan posts (``agents/skills/library/
content-planner``). What the skill works with is here, and it is Content
Studio's own planner, not a second one: the same reading of the last plan and
of what each channel earned, the same research pass, the same ``submit_plan``
with its checks, and the same proposal, which only a person's Accept writes
(``agents/content/plan_proposal.py``).

Two things differ, because no run opened this session on a period:

* **The agent opens the dates** with ``open_plan``, and reads there what
  Content's opening turn would have told it. The writers refuse until it has.
* **The planner keeps a session of its own** (``ContentSession``, on
  ``InsightsSession.planner``): the period, the numbers the plan is held to
  and the proposal on the board. It is never registered. It shares the chat's
  id, conversation and stream, so the accept and reject routes find it through
  the chat (``routes/content.py``) and the board hears them.
"""

from __future__ import annotations

import asyncio
import logging
from datetime import date
from typing import Any
from uuid import UUID

from pydantic import BaseModel, Field

from agents.content.events import ContentEvent
from agents.content.plan_period import MAX_PLAN_DAYS, PlanPeriod, requested_period
from agents.content.plan_proposal import ACCEPTED
from agents.content.plan_review import load_plan_review, render_plan_review
from agents.content.prompts import build_plan_brief
from agents.content.schema import ContentSession, make_session
from agents.content.tools import build_content_tools_lc
from agents.content.v1.runner import (
    ContentRunner,
    EmitFn,
    _channel_mix,
    _load_brand_context,
    _resolve_plan_period,
    _restore_proposal,
    _safely,
)
from agents.content.voice_rules import render_voice_stanza
from agents.core.lc import bind_tool_lc
from agents.models import ModelName, Provider
from utils.dates import utcnow

logger = logging.getLogger(__name__)

OPEN_PLAN_TOOL = "open_plan"
OPEN_PLAN_DESCRIPTION = (
    "Open the dates a content plan covers and read what it is planned from: the brand and its "
    "channels, what the last plan did, what each channel's posts earned and how many days each "
    "gets, the plan already on those dates if there is one, and the steps. Call it first, once "
    "per period. A period that already has a plan opens that plan, on its own dates."
)


class OpenPlanArgs(BaseModel):
    start: date | None = Field(
        None, description="First day, YYYY-MM-DD. Empty for the month in progress."
    )
    days: int | None = Field(
        None, ge=1, le=MAX_PLAN_DAYS,
        description="How many days, one post each: 7, 14, 30. Empty for the rest of that month.",
    )


def planner_session(chat: Any, project_id: UUID, *, gemini_api_key: str = "") -> ContentSession:
    """The planner of this chat, made on first use. One per chat: the agent is
    built again when the person moves a dial, and the proposal on the board
    must still be the one Accept writes."""
    planner = chat.planner
    if planner is None:
        planner = make_session(chat.session_id, project_id, "plan_month")
        planner.as_skill = True
        planner.event_queue = chat.event_queue
        planner.user_id = chat.user_id
        planner.conversation_id = chat.conversation_id
        chat.planner = planner
    planner.gemini_api_key = gemini_api_key
    return planner


async def _open(planner: ContentSession, start: date | None, days: int | None) -> str:
    project_id = planner.project_id
    today = utcnow().date()
    wanted = requested_period(start or today, days) if start or days else None
    # Opened afresh each time: the plan the last period found is not the plan
    # on these dates.
    planner.plan_id = None
    current_days = await asyncio.to_thread(_resolve_plan_period, planner, wanted, today)
    period = PlanPeriod(planner.period_start, planner.period_days)
    brand = await asyncio.to_thread(_load_brand_context, project_id)
    planner.active_channels = list(brand.active_channels or [])
    performance, review = await asyncio.gather(
        _channel_mix(project_id, brand, period.days),
        _safely(
            asyncio.to_thread(load_plan_review, project_id, today=today, period=period), None, "plan review",
        ),
    )
    planner.channel_mix = performance
    held = planner.proposal
    waiting = (
        f"A plan you proposed ({held.name}, from {held.start_date.isoformat()}) is still on the board "
        "waiting for their answer. revise_plan_days changes that one; submit_plan replaces it.\n\n"
        if held is not None else ""
    )
    return waiting + build_plan_brief(
        brand, review=render_plan_review(review), performance=performance, period=period,
        voice=render_voice_stanza(brand.voice_rules, brand.writing_samples, with_rules=False),
        current_days=current_days,
    )


def build_planner_tools_lc(
    chat: Any,
    project_id: UUID,
    emit: EmitFn,
    *,
    api_key: str,
    provider: Provider,
    model: ModelName | str,
    thinking: str = "",
    gemini_api_key: str = "",
    web_tools: list[Any] | None = None,
    llm: Any = None,
) -> dict[str, Any]:
    """Everything the planner can give a chat, by tool name. The skill's own
    list picks from it (``agents/skills``).

    ``web_tools`` are the chat's, with its rule on which addresses may open:
    the research pass runs on them, never on a fetch of its own. ``llm`` is a
    test's model, which the research pass must then use too.
    """
    planner = planner_session(chat, project_id, gemini_api_key=gemini_api_key)

    async def open_plan(start: date | None = None, days: int | None = None) -> str:
        try:
            return await _open(planner, start, days)
        except Exception:  # noqa: BLE001 — a plan that cannot open is said, never a dead turn
            logger.warning("planner: could not open a period", exc_info=True)
            planner.period_days = 0
            return "The plan could not be opened just now. Try once more, then tell the person."

    content = ContentRunner(api_key=api_key, provider=provider, model=model, thinking=thinking)
    tools = [
        bind_tool_lc(open_plan, name=OPEN_PLAN_TOOL, description=OPEN_PLAN_DESCRIPTION, args_schema=OpenPlanArgs),
        content._build_research_tool(planner, emit, llm, web_tools=web_tools),
        # The chat has its own memory tools, and nothing here publishes.
        *build_content_tools_lc(project_id, emit, planner, vision=False, remember=False),
    ]
    return {tool.name: tool for tool in tools}


def _accepted_plan(conversation_id: UUID, project_id: UUID) -> dict | None:
    """The last plan the person accepted in this conversation, as the board
    draws one, or None. From the record of their click, so it needs no store."""
    from sqlmodel import Session

    from agents.content.persistence import plan_decisions_since
    from db.session import get_engine
    from models.content import ContentPlan

    with Session(get_engine()) as db:
        rows = [r for r in plan_decisions_since(db, conversation_id, None) if (r.data or {}).get("plan_id")]
        plan = db.get(ContentPlan, UUID(str(rows[-1].data["plan_id"]))) if rows else None
        if plan is None or plan.project_id != project_id:
            return None
        return {
            "id": str(plan.id), "status": ACCEPTED, "name": plan.name,
            "start_date": plan.start_date.isoformat() if plan.start_date else None,
            "days": list(plan.days or []), "character": plan.character or {}, "strategy": plan.strategy or {},
        }


def _held(conversation_id: UUID):
    from sqlmodel import Session

    from agents.content.plan_proposal import held_proposal
    from db.session import get_engine

    with Session(get_engine()) as db:
        return held_proposal(db, conversation_id)


async def restore_planner(chat: Any, emit: EmitFn) -> None:
    """Put a reopened chat's plan back on the board: the proposal still waiting
    on the person, with its buttons, or the plan they last accepted."""
    planner = chat.planner
    if planner is None or planner.conversation_id is None or planner.proposal is not None:
        return
    try:
        held = await asyncio.to_thread(_held, planner.conversation_id)
        if held is not None and held.project_id == planner.project_id and held.days:
            # Open the dates it was made for, so it is checked against the plan
            # that is on them now (_restore_proposal).
            await asyncio.to_thread(
                _resolve_plan_period, planner, PlanPeriod(held.start_date, len(held.days)), utcnow().date(),
            )
            await _restore_proposal(planner, emit)
            if planner.proposal is not None:
                return
        saved = await asyncio.to_thread(_accepted_plan, planner.conversation_id, planner.project_id)
    except Exception:  # noqa: BLE001 — the chat still opens; its board starts without the plan
        logger.warning("planner: no plan restored for conversation %s", planner.conversation_id, exc_info=True)
        return
    if saved is not None:
        await emit({
            "event": ContentEvent.PLAN_GENERATED,
            "session_id": chat.session_id,
            "plan_id": saved["id"],
            "payload": saved,
            "replay": True,
        })


__all__ = ["OPEN_PLAN_TOOL", "build_planner_tools_lc", "planner_session", "restore_planner"]
