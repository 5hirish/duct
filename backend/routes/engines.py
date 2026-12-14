"""Inference-engine availability, and what the chosen model can be asked to do.

Reports, per engine, whether it is usable (`active`), needs credentials it can
still recover from (`needs_auth`, OAuth-capable engines only), or is unusable
(`inactive`). The frontend dialog disables non-active rows and shows setup help
for `needs_auth`.

`/engines/thinking` answers the second question the composer needs: which
thinking levels this engine's model actually accepts, already translated into
Duct's four rungs. It is computed here rather than mirrored in JavaScript
because a picker offering a rung the API rejects is worse than no picker. It
answers for the model the composer's tier runs on, on the caller's own keys and
saved map: until 2026-12-10 it described the engine's default model, so the
dial offered Gemini's rungs to somebody whose Heavy was Opus.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends

from agents.engines import (
    ENGINE_DEFAULT_PROVIDER,
    PROVIDER_CONFIG_ATTR,
    Engine,
    resolve_engine_model,
    resolve_job_run,
)
from agents.models import model_label
from agents.registry import AgentType
from agents.thinking import describe_model
from agents.tiers import MAX_TIER, Job
from config import get_configs
from models.auth import User
from routes.schemas import EngineStatus, EngineStatusResponse
from service.auth import get_current_user_optional, get_user_provider_keys
from service.model_settings import get_model_settings
from service.provider_keys import stored_keys_for

router = APIRouter(tags=["engines"])

# The job each agent's answer is, which is what Auto runs (agents/tiers.py).
_AGENT_JOB: dict[str, Job] = {
    AgentType.INSIGHTS: Job.ANALYSIS,
    AgentType.SEO_AUDIT: Job.AUDIT,
    AgentType.TIKTOK_STUDIO: Job.DRAFTING,
}

def _engine_status(engine: Engine, cfg) -> EngineStatus:
    """Whether this engine has credentials *configured on this instance*.

    Deliberately NOT gated on ``allow_server_provider_keys``, unlike
    ``/providers/status``. The two answer different questions and only one of
    them is the customer's: this endpoint takes no provider headers, so it
    cannot see a caller's own key, and its guidance ("Set ANTHROPIC_API_KEY
    from the Claude Console") is addressed to whoever runs the instance. Gating
    it would make it report needs_auth on the hosted deployment forever while
    telling customers to set a server env var they do not have.

    ``/providers/status`` is the header-aware, gated answer to "can MY runs
    reach this?" — that is the one the settings page renders.
    """
    default_provider = ENGINE_DEFAULT_PROVIDER[engine]
    has_api_key = bool(getattr(cfg, PROVIDER_CONFIG_ATTR[default_provider], ""))

    if has_api_key:
        return EngineStatus(key=engine.value, status="active", auth_method="api_key")

    return EngineStatus(
        key=engine.value,
        status="inactive",
        detail="No API key configured for this engine.",
    )


@router.get("/engines/status", response_model=EngineStatusResponse)
def engines_status() -> EngineStatusResponse:
    cfg = get_configs()
    return EngineStatusResponse(engines=[_engine_status(e, cfg) for e in Engine])


@router.get("/engines/thinking")
def engine_thinking(
    engine: str = "",
    tier: str = "",
    agent: str = "",
    user: User | None = Depends(get_current_user_optional),
    user_keys: dict = Depends(get_user_provider_keys),
) -> dict:
    """The model this tier runs on for this agent, and its thinking levels.

    Resolved the way a run resolves it (``resolve_job_run``), so what the
    composer names is what answers. A caller with no key yet gets the engine's
    default model, and an unknown engine falls back rather than 404-ing: the
    picker degrading is a better failure than the composer erroring.
    """
    try:
        resolved = Engine(engine) if engine else Engine.V1
    except ValueError:
        resolved = Engine.V1
    owner = getattr(user, "id", None)
    saved = get_model_settings(owner)
    stored = stored_keys_for(owner)

    def _run(wanted: str):
        return resolve_job_run(
            _AGENT_JOB.get(agent, Job.ANALYSIS),
            engine_override=resolved.value,
            user_keys=user_keys,
            stored_keys=stored,
            tier_map=saved.tiers,
            auto_fallback=saved.auto_fallback,
            log_prefix="composer",
            tier_override=wanted,
        )

    try:
        run = _run(tier)
    except Exception:  # noqa: BLE001 — no key yet, or settings unavailable
        model = resolve_engine_model(resolved, ENGINE_DEFAULT_PROVIDER[resolved])
        return {"engine": resolved.value, "model_label": "", "top_model_label": "", **describe_model(model)}
    # Whether Max is on offer, and what it would run: the composer shows the
    # choice only when a key reaches a top model, so nobody picks a rung that
    # quietly runs as Heavy.
    top = run if tier == MAX_TIER else _run(MAX_TIER)
    top_label = model_label(top.model) if top.tier == MAX_TIER else ""
    return {
        "engine": resolved.value,
        "model_label": model_label(run.model),
        "top_model_label": top_label,
        **describe_model(run.model),
    }
