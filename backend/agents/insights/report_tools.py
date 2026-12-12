"""LangChain binder for BuildReport: the insights agent designs a report.

One tool over framework-free logic (``agents/artifacts/runtime.py``): the
agent names sections of Duct's own blocks and writes the data that fills
them; Duct builds the layout, derives the schema, checks the data and stores
it as a run the app draws like any report.

Why a tool and not a ``<duct_artifact>`` payload
------------------------------------------------
A shipped report's run comes back as a tagged payload and gets one repair
turn when it does not fit. A designed report has two parts that can be wrong
(the sections and the data), and a tool call gives the repair for free: what
is wrong comes back as the tool's result, the model reads it and calls again
with the whole report. No second repair mechanism, and a report that never
fits is simply never stored, so the person keeps the chat answer.

Mounted for interactive insights chats with a membership-checked project
only. The unattended report runs fill shipped artifacts and have no use for
it, and a tool with no use is a tool the model tries.

Not on ``ACTIVITY_TOOLS``: like ``CreateArtifact`` it has a better row of its
own, the artifact card (``AgentEvent.ARTIFACT_UPDATED``).
"""

from __future__ import annotations

import asyncio
import json
import logging
from typing import Any, Callable
from uuid import UUID

from pydantic import BaseModel, Field

from agents.artifacts.runtime import CATALOGUE, MAX_SECTIONS, build_report, catalogue_lines, media_assets
from agents.core.errors import safe_excerpt
from agents.core.telemetry import tool_span
from agents.core.tool_calls import current_tool_call_id

logger = logging.getLogger(__name__)

BUILD_REPORT_TOOL = "BuildReport"

BUILD_REPORT_DESCRIPTION = f"""Build a report for a question none of Duct's reports answers, so the person can keep it, refresh it and compare it week to week.

Use it when the answer is numbers the person will want to see again (a channel's cost against what it brings, one page's decline, a campaign comparison). Do not use it for a one-off fact, and fetch the data first: every number in the report must come from a FetchData result in this conversation.

You write the sections and the data; Duct draws them. Each section is one block:
{catalogue_lines()}

Arguments:
- title: what the report answers, in the person's words.
- sections: up to {MAX_SECTIONS}, in reading order. Each is {{"id", "block", "title"}}; a Table must add "columns": [{{"field", "title", "format"?: "number"|"percent"|"decimal"|"change"|"text", "against"?}}]. A "change" column names "field" and "against" and Duct subtracts: never put a difference you computed in a row.
- run: the data. Always "title", "window": {{"from": "YYYY-MM-DD", "to": "YYYY-MM-DD"}} and "verdict" (the answer, one or two sentences). Optional "summary", "takeaway", "sources": [{{"id", "label"?, "status": "read"|"failed"|"skipped"|"empty", "window"?, "note"?}}], "could_not_check": [strings], "method_note". Then one key per section id holding that block's data; null when its data could not be read.
- report: to revise a report you built earlier, its artifact_id. Empty for a new one.

If anything is wrong, nothing is stored and the reply lists each problem as a path and what is wrong: fix them and call again with the whole report."""


class BuildReportArgs(BaseModel):
    title: str = Field(description="What the report answers, in the person's words.")
    sections: list[dict[str, Any]] = Field(description="The sections, in reading order: id, block, title (+ columns for a Table).")
    run: dict[str, Any] = Field(description="The data: title, window, verdict, optional fields, then one key per section id.")
    report: str = Field("", description="artifact_id of a report built earlier, to store this as its next version. Empty for a new one.")


def _missing_assets(project_id: UUID, ids: list[str]) -> list[str]:
    """The pictures and clips a report names that this project does not have."""
    from sqlmodel import select

    from db.session import get_session as db_session
    from models.content import ContentAsset

    if not ids:
        return []
    with next(db_session()) as db:
        known = db.exec(
            select(ContentAsset.id).where(ContentAsset.project_id == project_id, ContentAsset.id.in_([UUID(i) for i in ids]))
        ).all()
    return sorted(set(ids) - {str(i) for i in known})


def build_report_tools_lc(
    project_id: UUID | None,
    *,
    user_id: UUID | None = None,
    conversation_id: UUID | None = None,
    agent_type: str = "insights",
    on_artifact: Callable[[dict], Any] | None = None,
    on_built: Callable[[dict], None] | None = None,
    log_prefix: str = "insights-v1",
) -> list:
    """BuildReport as a StructuredTool, or nothing without a project.

    ``on_built`` receives what the analytics event carries once a report is
    stored: how many calls it took, the blocks it used. The first-try rate is
    the measure this feature is judged by.
    """
    from langchain_core.tools import StructuredTool

    if project_id is None:
        return []

    attempts = {"n": 0}

    async def build(title: str, sections: list, run: dict, report: str = "") -> str:
        with tool_span(tool_name=BUILD_REPORT_TOOL, agent_name=log_prefix):
            attempts["n"] += 1
            built, problems = build_report(title, sections, run)
            if built is not None:
                missing = await asyncio.to_thread(_missing_assets, project_id, media_assets(sections, built["run"]))
                problems = [f"no picture or clip {a} in this project: use an id a tool gave back" for a in missing]
            if problems:
                return "The report was not stored. Fix each of these and call BuildReport again with the whole report:\n" + "\n".join(
                    f"- {p}" for p in problems
                )
            call_id = current_tool_call_id()

            def _store():
                from db.session import get_session as db_session
                from service.artifact_store import resolve_reference, store_designed_report

                with next(db_session()) as db:
                    head = None
                    if (report or "").strip():
                        head = resolve_reference(db, project_id, report.strip())
                        if head is None:
                            raise ValueError(f"no report {report!r} in this project")
                    return store_designed_report(
                        db,
                        project_id=project_id,
                        user_id=user_id,
                        agent_type=agent_type,
                        title=(title or "").strip(),
                        built=built,
                        head=head,
                        conversation_id=conversation_id,
                        tool_call_id=call_id,
                    )

            try:
                row = await asyncio.to_thread(_store)
            except ValueError as exc:
                return f"The report was not stored: {safe_excerpt(exc)}"
            except Exception as exc:  # noqa: BLE001 — a tool fails as text, never raises
                logger.warning("%s: BuildReport store failed", log_prefix, exc_info=True)
                return f"The report was not stored: {safe_excerpt(exc)}"

            from agents.core.artifact_tools import artifact_card

            card = artifact_card(row)
            if on_artifact is not None:
                try:
                    await on_artifact(card)
                except Exception:  # noqa: BLE001 — the card is UI sugar, never fatal
                    logger.debug("%s: report card emit failed", log_prefix, exc_info=True)
            if on_built is not None:
                try:
                    on_built({
                        "attempts": attempts["n"],
                        "sections": len(sections),
                        "blocks": sorted({s["block"] for s in sections if s.get("block") in CATALOGUE}),
                        "version": row.version,
                    })
                except Exception:  # noqa: BLE001 — analytics never breaks a run
                    logger.debug("%s: report analytics failed", log_prefix, exc_info=True)
            attempts["n"] = 0
            return json.dumps({"stored": card, "adjusted": built["adjusted"]}, indent=2)

    return [
        StructuredTool.from_function(
            coroutine=build,
            name=BUILD_REPORT_TOOL,
            description=BUILD_REPORT_DESCRIPTION,
            args_schema=BuildReportArgs,
        )
    ]


__all__ = ["BUILD_REPORT_DESCRIPTION", "BUILD_REPORT_TOOL", "BuildReportArgs", "build_report_tools_lc"]
