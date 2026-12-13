"""``SayGoal``: what the agent takes the request to be for, said before the work.

A prompt asked for this first. Gemini read the rule, worked in silence for four
minutes and then opened its finished answer with the goal (2026-12-11), which is
the one moment it is no use: the person could no longer correct it. A tool call
rides in the same response as the first fetches, so the words are on screen
while the data is still loading and the rule costs no round trip.

The two sentences go out as the agent's own chat text, on the event its prose
uses, so they are stored, reloaded and translated like anything else it says.
Nothing waits on them: the person corrects a wrong one by typing.

``steps`` is the route of a job with several parts, said in the same call. A
checklist tool the model kept up to date was tried first and cost two of five
model turns (36 seconds of a 198-second run), so this one is written once,
costs no turn, and is changed by saying so.
"""

from __future__ import annotations

import json
from collections.abc import Awaitable, Callable
from typing import Any

from langchain_core.tools import StructuredTool
from pydantic import BaseModel, Field

from agents.core.events import AgentEvent

SAY_GOAL_TOOL = "SayGoal"
MAX_CHARS = 280
MAX_STEPS = 5
MAX_STEP_CHARS = 140

DESCRIPTION = (
    "Tell the person what you take their request to be for, before you do the work, so they can "
    "correct you while you read. Call it in the same response as your first fetches, once for a "
    "job and again only if the goal changes. Both sentences appear in the chat as your words: do "
    "not write them a second time. For an objective that takes several results in order, add "
    "`steps`. Not for a question that only asks what a number is."
)


class SayGoalArgs(BaseModel):
    goal: str = Field(
        max_length=MAX_CHARS,
        description="One sentence to the person, in their language: what they are deciding or trying to reach, "
        "with the target or date it must meet.",
    )
    done: str = Field(
        max_length=MAX_CHARS,
        description="One full sentence to the person, such as \"You'll have ...\": what they can do once you finish.",
    )
    steps: list[str] = Field(
        default_factory=list,
        max_length=MAX_STEPS,
        description="Only for an objective with several parts: two to five results in the order you will reach "
        "them, each a few words naming what the person will have, not what you will do. Leave empty otherwise.",
    )


def said(goal: str, done: str, steps: list[str]) -> str:
    """The goal as the person reads it: two sentences, and the route as a
    numbered list when the job has one."""
    route = [" ".join(str(s).split())[:MAX_STEP_CHARS] for s in steps if str(s).strip()][:MAX_STEPS]
    listed = "".join(f"{i}. {step}\n" for i, step in enumerate(route, 1))
    return f"{goal.strip()} {done.strip()}\n\n" + (f"{listed}\n" if len(route) > 1 else "")


def build_say_goal_tool_lc(emit: Callable[[dict[str, Any]], Awaitable[None]]) -> Any:
    async def say_goal(goal: str, done: str, steps: list[str] | None = None) -> str:
        await emit({"event": AgentEvent.AGENT_MESSAGE_CHUNK, "text": said(goal, done, steps or [])})
        return json.dumps({
            "status": "ok",
            "said": True,
            "next": "Work to that goal. Your last chat message opens with the answer to it, in words, even when a "
            "page on the board holds the detail. Do not repeat these sentences.",
        })

    return StructuredTool.from_function(
        coroutine=say_goal, name=SAY_GOAL_TOOL, description=DESCRIPTION, args_schema=SayGoalArgs,
    )


__all__ = ["DESCRIPTION", "MAX_CHARS", "SAY_GOAL_TOOL", "build_say_goal_tool_lc"]
