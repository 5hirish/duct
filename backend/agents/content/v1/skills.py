"""The skills the canvas agent can load, with the tools and rules behind each.

``agents/skills/library`` holds the steps; this is where they meet Content's
own tools. A runner calls :func:`build_canvas_skills` and mounts what comes
back: the sets to hide until asked for, and the reader who checks a post.
"""

from __future__ import annotations

from dataclasses import dataclass, field, replace
from typing import Any
from uuid import UUID

from agents.content.claims import told_text
from agents.content.prompts import planning_rules, post_rules, visual_rules
from agents.content.schema import ContentTool
from agents.content.v1.planner import build_planner_tools_lc, restore_planner
from agents.content.v1.runner import VIDEO_CLIPS_PER_RUN, EmitFn
from agents.content.v1.video import VIDEO_EDITS_PER_RUN, build_video_tools_lc
from agents.content.v1.writer import build_writer_tools_lc, restore_writer
from agents.core.deep_session import RunLimits, tool_sources_middleware
from agents.models import ModelName, Provider, model_sees_images
from agents.tools.video.tools import EDIT_VIDEO
from agents.skills import CONTENT_PLANNER, POST_WRITER, VIDEO_EDITOR, VISUALS, builtin_skills, skill_guidance


@dataclass
class CanvasSkills:
    sets: dict[str, tuple[list[Any], str]] = field(default_factory=dict)
    subagents: list[dict] = field(default_factory=list)
    middleware: list[Any] = field(default_factory=list)
    #: The tools return pictures, which must not follow the thread for good.
    sees_images: bool = False

    @property
    def tools(self) -> list[Any]:
        """Every tool once: two skills may work with the same one."""
        return list({tool.name: tool for members, _words in self.sets.values() for tool in members}.values())

    @staticmethod
    def limits(of_chat: RunLimits) -> RunLimits:
        """The chat's own limits, and one on each tool that leaves something
        behind: a clip costs dollars, an edit a file on the person's disk."""
        return replace(of_chat, per_tool_run_limits=(
            (ContentTool.GENERATE_VIDEO.value, VIDEO_CLIPS_PER_RUN), (EDIT_VIDEO, VIDEO_EDITS_PER_RUN),
        ))


def build_canvas_skills(
    chat: Any,
    project_id: UUID,
    emit: EmitFn,
    *,
    api_key: str,
    provider: Provider,
    model: ModelName | str,
    thinking: str,
    gemini_api_key: str,
    web_tools: list[Any],
    llm: Any,
    injected_llm: bool,
    guards: list[Any],
) -> CanvasSkills:
    """``llm`` runs the reader who checks a post; ``injected_llm`` says it is a
    test's, which the planner's research must then use too."""
    vision = model_sees_images(model)
    planner = build_planner_tools_lc(
        chat, project_id, emit, api_key=api_key, provider=provider, model=model, thinking=thinking,
        gemini_api_key=gemini_api_key, web_tools=web_tools, llm=llm if injected_llm else None,
    )
    writer, reviewers = build_writer_tools_lc(chat, project_id, emit, vision=vision, llm=llm, guards=guards)
    video = build_video_tools_lc(chat, project_id, emit, vision=vision, llm=llm, writer=chat.writer)
    built = {
        CONTENT_PLANNER: (planner, planning_rules()),
        POST_WRITER: (writer, post_rules()),
        VISUALS: (writer, visual_rules(vision=vision)),
        VIDEO_EDITOR: ({**writer, **video}, ""),
    }
    # One object per name, so a reader two skills share is mounted once.
    shared: dict[str, Any] = {}
    sets = {}
    for name, skill in builtin_skills().items():
        tools, rules = built[name]
        sets[name] = ([shared.setdefault(t, tools[t]) for t in skill.tools], skill_guidance(skill, rules))

    def told(heard: list[tuple[str, str]]) -> None:
        chat.writer.told = told_text(heard)

    return CanvasSkills(
        sets=sets, subagents=reviewers, sees_images=vision,
        # A post's figures are held to what this chat was told.
        middleware=[tool_sources_middleware((ContentTool.SUBMIT_POST_DRAFT, ContentTool.EDIT_SLIDE), told)],
    )


async def restore_board(chat: Any, emit: EmitFn) -> None:
    """Give a reopened chat its plan, and the post it was working on, back."""
    await restore_planner(chat, emit)
    await restore_writer(chat)


__all__ = ["CanvasSkills", "build_canvas_skills", "restore_board"]
