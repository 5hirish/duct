"""Shared request/response models for API routes."""

from __future__ import annotations

from enum import StrEnum
from typing import Any

from pydantic import BaseModel, Field


# The wizard's request/response contract used to live here: ReportRequest,
# GenerateRequest (connectors + accounts + goal + date range) and the
# UnifiedInsight envelope they produced. All four went with the six-step form
# that filled them in — the autonomous session takes a project and a sentence.
# See docs/engineering/2026-08-31-autonomous-insights-agent-plan.md.


class RefreshRoutineTarget(BaseModel):
    customer_id: str = ""
    account_name: str = ""
    currency_code: str = "USD"
    login_customer_id: str = ""
    property_id: str = ""
    site_url: str = ""


class InsightRefreshRequest(BaseModel):
    # No credentials: each connector's are read from the caller's stored rows,
    # so a refresh works from any tab, browser or the desktop app alike.
    connections: list[str] = Field(default_factory=list)
    date_preset: str = "30"
    date_from: str = ""
    date_to: str = ""
    targets: dict[str, RefreshRoutineTarget] = Field(default_factory=dict)


class InsightRefreshResponse(BaseModel):
    refreshed_at: str
    briefs: dict[str, Any] = Field(default_factory=dict)
    date_from: str
    date_to: str


class HealthResponse(BaseModel):
    # "degraded" with the reasons in `problems` when the server runs but is
    # losing something; still served as a 200 (routes/health.py says why).
    status: str = Field(default="ok")
    problems: list[str] | None = None


class EngineStatus(BaseModel):
    """Availability of a single inference engine, for the engine picker UI."""

    key: str = Field(description="Engine key: v1")
    status: str = Field(description="active | inactive")
    auth_method: str | None = Field(
        default=None, description="How an active engine is authenticated: api_key"
    )
    detail: str | None = Field(
        default=None, description="Human-readable guidance, shown when status is inactive"
    )


class EngineStatusResponse(BaseModel):
    engines: list[EngineStatus]


class RootLinks(BaseModel):
    """Public entrypoints for humans and tooling hitting the API host root."""

    health: str = "/health"
    openapi: str | None = Field(default=None, description="OpenAPI schema URL when exposed")
    docs: str | None = Field(default=None, description="Swagger UI when exposed")


class RootResponse(BaseModel):
    service: str = "Duct API"
    version: str
    links: RootLinks = Field(default_factory=RootLinks)


class BusinessContextFieldType(StrEnum):
    TEXT = "text"
    NUMBER = "number"
    SELECT = "select"
    TEXTAREA = "textarea"


class BusinessContextFieldShowIf(StrEnum):
    ALWAYS = "always"
    ADS_SELECTED = "ads_selected"


class BusinessContextFieldOption(BaseModel):
    value: str
    label: str


class BusinessContextField(BaseModel):
    key: str
    label: str
    type: BusinessContextFieldType
    placeholder: str = ""
    options: list[BusinessContextFieldOption] = Field(default_factory=list)
    min: float | int | None = None
    max: float | int | None = None
    step: float | int | None = None
    rows: int | None = None
    full_width: bool = False
    empty_if_zero: bool = False
    show_if: BusinessContextFieldShowIf = BusinessContextFieldShowIf.ALWAYS


class InsightGoalDescriptor(BaseModel):
    key: str
    icon: str = ""
    label: str
    description: str = ""


class InsightMode(BaseModel):
    key: str
    emoji: str = ""
    label: str
    short_label: str = ""
    tagline: str = ""
    active: bool = False
    locked_connections: list[str] = Field(default_factory=list)
    goals: list[InsightGoalDescriptor] = Field(default_factory=list)
    business_context_fields: list[BusinessContextField] = Field(default_factory=list)


class InsightModesResponse(BaseModel):
    modes: list[InsightMode] = Field(default_factory=list)


class ProjectConfigOption(BaseModel):
    value: str
    label: str


class ProjectConfigResponse(BaseModel):
    industry_options: list[ProjectConfigOption] = Field(default_factory=list)
    business_model_options: list[ProjectConfigOption] = Field(default_factory=list)
    north_star_metric_options: list[ProjectConfigOption] = Field(default_factory=list)
    growth_stage_milestone_options: list[ProjectConfigOption] = Field(default_factory=list)
