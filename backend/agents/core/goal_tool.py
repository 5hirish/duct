"""``SayGoal``: what the agent takes the request to be for, said before the work.

A prompt asked for this first. Gemini read the rule, worked in silence for four
minutes and then opened its finished answer with the goal (2026-12-11), which is
the one moment it is no use: the person could no longer correct it. A tool call
rides in the same response as the first fetches, so the words are on screen
while the data is still loading and the rule costs no round trip.

The two sentences go out as the agent's own chat text, on the event its prose
uses, so they are stored, reloaded and translated like anything else it says.
Nothing waits on them: the person corrects a wrong one by typing.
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

DESCRIPTION = (
    "Tell the person what you take their request to be for, before you do the work, so they can "
    "correct you while you read. Call it in the same response as your first fetches, once for a "
    "job and again only if the goal changes. Both sentences appear in the chat as your words: do "
    "not write them a second time. Not for a question that only asks what a number is."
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


def build_say_goal_tool_lc(emit: Callable[[dict[str, Any]], Awaitable[None]]) -> Any:
    async def say_goal(goal: str, done: str) -> str:
        await emit({"event": AgentEvent.AGENT_MESSAGE_CHUNK, "text": f"{goal.strip()} {done.strip()}\n\n"})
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
