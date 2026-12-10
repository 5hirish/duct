"""Agent registry — canonical list of available agent types and their specs.

Each entry describes one agent type: its public identity (name, description,
capabilities) and the Pydantic model used to validate the POST /sessions body.

Adding a new agent type:
  1. Add a value to AgentType
  2. Add a value to AgentCapability if needed
  3. Define its config Pydantic model (can live anywhere; import here)
  4. Add an entry to AGENT_REGISTRY

``context`` is the fifth thing and the easiest to skip, so it defaults to
everything on: a new agent reads the operator's profile, the project's business
context, its memory and its prior reports without asking. Narrow it only where a
block genuinely does not bear on the work — the cost of one extra block is a few
hundred tokens, and the cost of a missing one is an agent that does not know who
it is answering. See ``agents/core/turn.py``.

What else a live agent must have (effort, tools on demand, connected tools,
folders) is the list "What every live agent gets" in
``docs/engineering/agent-engineering.md``; ``tests/test_agent_defaults.py``
fails for an active entry here that lacks any of it.
"""

from __future__ import annotations

from enum import StrEnum
from typing import Any

from pydantic import BaseModel, ConfigDict, Field

from agents.core.turn import DEFAULT_SPEC, ContextSpec


class AgentType(StrEnum):
    SEO_AUDIT = "audit_seo"
    INSIGHTS = "insights"
    TIKTOK_STUDIO = "tiktok_studio"
    BLOG_WRITER = "blog-writer"     # future
    RESEARCH = "research"           # future


class AgentCapability(StrEnum):
    STREAMING = "streaming"                   # emits SSE events during run
    INTERACTIVE_QUESTIONS = "interactive_questions"  # uses AskUserQuestion mid-run
    VERSIONED_OUTPUT = "versioned_output"     # output evolves through report versions
    CHAT = "chat"                             # session stays alive for follow-up Q&A
    DATA_CONNECTORS = "data_connectors"       # requires OAuth data source connections
    FILE_UPLOAD = "file_upload"               # accepts image/file attachments in chat
    ATTACHED_FOLDERS = "attached_folders"     # works in folders on the person's computer (#603, agents/core/device.py)


class AgentSpec(BaseModel):
    """Public descriptor for one agent type — returned by GET /api/agents."""

    type: AgentType
    name: str
    description: str
    capabilities: list[AgentCapability]
    config_schema: dict[str, Any] = Field(default_factory=dict)
    active: bool = True

    #: Which shared context blocks this agent's turn carries. Not part of the
    #: public GET /api/agents payload — it describes how a run is assembled,
    #: not what a caller may ask for.
    context: ContextSpec = Field(default=DEFAULT_SPEC, exclude=True)

    # ContextSpec is a plain frozen dataclass, not a BaseModel: it is read on
    # every turn and never crosses the wire, so it has no reason to pay for
    # validation. Pydantic needs telling that it is a legitimate field type.
    model_config = ConfigDict(arbitrary_types_allowed=True)


# ---------------------------------------------------------------------------
# Registry
# ---------------------------------------------------------------------------

def _seo_audit_spec() -> AgentSpec:
    from agents.audit.schema import AuditRequest
    return AgentSpec(
        type=AgentType.SEO_AUDIT,
        name="SEO Audit",
        description=(
            "Comprehensive organic growth audit. Crawls your site via its sitemap, "
            "analyses 9 SEO categories with Google-weighted scoring, and produces "
            "a standalone HTML report. Continues as an interactive chat session."
        ),
        capabilities=[
            AgentCapability.STREAMING,
            AgentCapability.INTERACTIVE_QUESTIONS,
            AgentCapability.VERSIONED_OUTPUT,
            AgentCapability.CHAT,
            AgentCapability.FILE_UPLOAD,
        ],
        config_schema=AuditRequest.model_json_schema(),
        # An SEO crawl has no use for the paid-ads half of the business context
        # (budget, CPA, ROAS), and it reaches no connectors, so the data-source
        # inventory would describe tools it cannot call.
        context=ContextSpec(paid_section=False, data_sources=False),
    )


def _insights_spec() -> AgentSpec:
    from agents.insights.schema import InsightsRequest
    return AgentSpec(
        type=AgentType.INSIGHTS,
        name="Growth Insights",
        description=(
            "Paid ads and organic growth intelligence, as a conversation. Reads the "
            "project's memory and business context, works out what it needs to look "
            "at, asks when the answer would change, and says what it could not "
            "verify. Writes its findings as a versioned brief and continues as an "
            "interactive chat session."
        ),
        capabilities=[
            AgentCapability.STREAMING,
            AgentCapability.INTERACTIVE_QUESTIONS,
            AgentCapability.DATA_CONNECTORS,
            AgentCapability.VERSIONED_OUTPUT,
            AgentCapability.CHAT,
            # Its live chats mount DeviceBackend (agents/insights/v1/runner.py).
            AgentCapability.ATTACHED_FOLDERS,
        ],
        config_schema=InsightsRequest.model_json_schema(),
        active=True,
    )


def _blog_writer_spec() -> AgentSpec:
    return AgentSpec(
        type=AgentType.BLOG_WRITER,
        name="Blog Writer",
        description="SEO-optimised blog content generation. Coming soon.",
        capabilities=[
            AgentCapability.STREAMING,
            AgentCapability.INTERACTIVE_QUESTIONS,
            AgentCapability.CHAT,
        ],
        active=False,
    )


def _research_spec() -> AgentSpec:
    return AgentSpec(
        type=AgentType.RESEARCH,
        name="Research",
        description="Deep-dive research and competitive analysis. Coming soon.",
        capabilities=[
            AgentCapability.STREAMING,
            AgentCapability.INTERACTIVE_QUESTIONS,
            AgentCapability.CHAT,
            AgentCapability.FILE_UPLOAD,
        ],
        active=False,
    )


def _tiktok_studio_spec() -> AgentSpec:
    """Spec for the Content Studio agent (plan_month + draft_post).

    Session lifecycle runs through the unified /api/agents/tiktok_studio/*
    endpoints (create → stream → messages). The content-specific CRUD and
    slide-render routes still live under /api/content/*.
    """
    from agents.content.schema import PlanRequest
    return AgentSpec(
        type=AgentType.TIKTOK_STUDIO,
        name="Content Studio",
        description=(
            "30-day content plans + post drafts for TikTok-style carousels. "
            "Researches pillars, drafts captions and slides, generates images, "
            "and publishes through the scheduler the user connects (PostBridge, Zernio)."
        ),
        capabilities=[
            AgentCapability.STREAMING,
            AgentCapability.INTERACTIVE_QUESTIONS,
            AgentCapability.VERSIONED_OUTPUT,
            AgentCapability.CHAT,
            AgentCapability.FILE_UPLOAD,
            # Its live chats mount DeviceBackend and import_from_folder
            # (agents/content/v1/runner.py, agents/content/folder_import.py).
            AgentCapability.ATTACHED_FOLDERS,
        ],
        config_schema=PlanRequest.model_json_schema(),
        # Content writes in the brand's voice from the organic side of the
        # business context; ad budgets and CPA targets say nothing about a
        # carousel. Prior reports are audits and briefs, not drafts.
        context=ContextSpec(paid_section=False, prior_reports=False, data_sources=False),
    )


# Populated at import time — add new agents here
AGENT_REGISTRY: dict[str, AgentSpec] = {
    AgentType.SEO_AUDIT:         _seo_audit_spec(),
    AgentType.INSIGHTS:          _insights_spec(),
    AgentType.TIKTOK_STUDIO:     _tiktok_studio_spec(),
    AgentType.BLOG_WRITER:       _blog_writer_spec(),
    AgentType.RESEARCH:          _research_spec(),
}


def get_spec(agent_type: str) -> AgentSpec | None:
    return AGENT_REGISTRY.get(agent_type)


def list_specs(active_only: bool = False) -> list[AgentSpec]:
    specs = list(AGENT_REGISTRY.values())
    if active_only:
        specs = [s for s in specs if s.active]
    return specs
