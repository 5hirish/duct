"""Three models the user picks, one job-to-tier assignment Duct owns.

The user configures **Heavy, Standard and Light**. Duct decides which of the
three every internal job deserves. That division is the whole point: the
customer knows their budget and their preferred vendor, and only Duct knows
that the verification subagent is a narrow arithmetic check while the analyst
pass is the deliverable's ceiling. Exposing one dropdown per call site would
make the user learn our internals in order to spend their money correctly.

The ladder is the second half. ``TIER_ORDER`` is descending and
``resolve_tier_model`` walks it, so a job assigned to Heavy runs on Standard
when Heavy's provider has no credential, and on Light when neither does. It
never walks back up.

**Why this may hop providers when ``models.MODEL_FALLBACK`` may not.** That
dict is deliberately same-provider, one-step, and its docstring gives two
reasons: a fallback has to run on the key the caller handed us, and reaching
for Duct's own key "would move a customer's spend onto our account without
asking". The tier ladder answers the second directly — *the user chose these
three models and this order*, so the hop is asked for rather than assumed. The
first is physical and survives untouched: a tier whose provider is not in
``reachable`` is **skipped**, never attempted. The two mechanisms compose —
``MODEL_FALLBACK`` retries within a tier, this walks between them.

Layering follows the rest of the stack: ``models.py`` owns what a model *is*,
``engines.py`` owns which engine *may use* it, and this owns which tier *gets*
it. Nothing here re-implements either; it calls them.
"""

from __future__ import annotations

from dataclasses import dataclass
from enum import StrEnum
from typing import Any

from agents.engines import (
    ENGINE_DEFAULT_PROVIDER,
    ENGINE_SUPPORTED_PROVIDERS,
    Engine,
    resolve_engine_model,
)
from agents.models import ModelName, Provider, provider_of


class Tier(StrEnum):
    """What kind of model a job gets. Ordered by capability, descending.

    Named Heavy / Standard / Light rather than the obvious Intelligent /
    Balanced / Quick because ``agents/thinking.py`` already ships a
    user-facing four-rung dial labelled Quick, Balanced, Deep, Exhaustive, and
    both controls appear in the same composer. Tier and thinking are
    orthogonal — a Heavy model can run at Quick thinking — and two dials
    sharing words would read as one duplicated dial.
    """

    HEAVY = "heavy"
    STANDARD = "standard"
    LIGHT = "light"


# Descending. The fallback ladder *is* this tuple; there is no other ordering
# of tiers anywhere in the codebase, and nothing may reverse it.
TIER_ORDER: tuple[Tier, ...] = (Tier.HEAVY, Tier.STANDARD, Tier.LIGHT)


class Job(StrEnum):
    """A model-consuming step, named for what it produces rather than where it lives.

    These are internal identities, not a user-facing vocabulary — the settings
    page shows them only inside a "what runs on each tier" disclosure. Adding
    one requires a ``JOB_TIER`` entry, which the test below this module's
    coverage enforces.
    """

    ANALYSIS = "analysis"          # insights: the pass that writes the brief
    AUDIT = "audit"                # SEO audit: category scoring and findings
    VERIFICATION = "verification"  # the subagent that proves a number
    SYNTHESIS = "synthesis"        # structured JSON from prepared briefs
    DRAFTING = "drafting"          # content: plans, captions, slide copy
    CHAT = "chat"                  # follow-up conversation on a finished artifact
    RESEARCH = "research"          # crawled pages, connector briefs
    MEMORY = "memory"              # background consolidation
    RECAP = "recap"                # conversation summaries and titles
    EDITING = "editing"            # Editor Studio: the cut list and the publishing kit
    IDEAS = "ideas"                # the Daily brief: which of the week's work is worth a post


# Duct's assignment. Versioned here, shown read-only in the UI, and not
# user-editable — a per-job picker is precisely the design tiers replaced.
#
# The split is by how much judgement the step needs, not by how visible it is:
# RESEARCH reads enormous context and decides almost nothing, so it sits with
# the background work rather than with the analysis it feeds.
JOB_TIER: dict[Job, Tier] = {
    Job.ANALYSIS:     Tier.HEAVY,
    Job.AUDIT:        Tier.HEAVY,
    Job.VERIFICATION: Tier.STANDARD,
    Job.SYNTHESIS:    Tier.STANDARD,
    Job.DRAFTING:     Tier.STANDARD,
    Job.CHAT:         Tier.STANDARD,
    Job.RESEARCH:     Tier.LIGHT,
    Job.MEMORY:       Tier.LIGHT,
    Job.RECAP:        Tier.LIGHT,
    # Deciding which of a person's own sentences go is judgement over a long
    # context, and a wrong cut is heard by every viewer.
    Job.EDITING:      Tier.HEAVY,
    # Choosing among a week's items Duct already filtered and ranked, once a
    # day on the person's own key: little judgement over a short context, and
    # the reply is held to those items in code (agents/content/post_ideas.py).
    Job.IDEAS:        Tier.LIGHT,
}

# Single-provider triples, one per vendor's own three rungs. Keyed by the
# provider whose key the customer actually has, which is the real-world
# starting condition the "fill from one provider" control exists to serve.
#
# OpenRouter is absent on purpose: its catalogue is a curated sample of 500+
# models rather than a vendor's own ladder, so picking three on the user's
# behalf would be inventing one rather than naming one.
PROVIDER_TRIPLES: dict[Provider, dict[Tier, ModelName]] = {
    # Google — the shipped default. A real three-rung ladder: Neon, Hydrogen,
    # Flash-Lite. All three verified against the live ListModels response and
    # a real generateContent call, because a default that names a model id
    # Google does not serve 404s on every fresh install. Carbon is the Max
    # model and not Heavy: at `high` the two score 60.1 and 59.8 on Artificial
    # Analysis's index (2026-12-17), and Neon costs a quarter less.
    Provider.GOOGLE_GENAI: {
        Tier.HEAVY: ModelName.GEMINI_4_NEON,
        Tier.STANDARD: ModelName.GEMINI_4_HYDROGEN,
        Tier.LIGHT: ModelName.GEMINI_3_5_FLASH_LITE,
    },
    Provider.ANTHROPIC: {
        Tier.HEAVY: ModelName.CLAUDE_OPUS,
        Tier.STANDARD: ModelName.CLAUDE_SONNET,
        Tier.LIGHT: ModelName.CLAUDE_HAIKU,
    },
    # OpenAI — GPT-6.1 Sol on both upper rungs, not Astra on Heavy. Astra is
    # $10/$50, Fable's price class, and Fable is not Anthropic's Heavy default
    # either: offered, not defaulted. OpenAI puts 6.1 Sol near Astra on agentic
    # work at a fifth of the price, which is the Heavy rung's whole case. Sol
    # costs what 5.6 Terra did on input and less on output, so neither rung got
    # more expensive in the move to GPT-6.
    Provider.OPENAI: {
        Tier.HEAVY: ModelName.GPT_6_1_SOL,
        Tier.STANDARD: ModelName.GPT_6_1_SOL,
        Tier.LIGHT: ModelName.GPT_6_LUNA,
    },
    # OpenRouter — the open-weight ladder, which is what someone reaching for
    # OpenRouter is usually reaching for; the frontier models it also proxies
    # are cheaper bought direct. The rungs are the ones ``agents/models.py``
    # already argues for: kimi-k3 is "the capable end of the open-weight list,
    # not a volume model", and DeepSeek V4 Pro and V4.1 Flash are the reasoning
    # and volume rungs of one vendor. All three carry ``tools``, which is
    # non-negotiable here — every Duct agent is a tool-calling agent.
    Provider.OPENROUTER: {
        Tier.HEAVY: ModelName.OR_KIMI_K3,
        Tier.STANDARD: ModelName.OR_DEEPSEEK_V4_PRO,
        Tier.LIGHT: ModelName.OR_DEEPSEEK_V4_1_FLASH,
    },
    # xAI ships one model, so all three rungs are it. That reads odd next to
    # the ladders above and it is still the honest answer: on an xAI key alone
    # every job runs on Grok. Naming it three times beats leaving the provider
    # out of "use one provider for all three", which is what a user with only
    # this key would have read as "Duct cannot use my key".
    Provider.XAI: {
        Tier.HEAVY: ModelName.GROK_4_7,
        Tier.STANDARD: ModelName.GROK_4_7,
        Tier.LIGHT: ModelName.GROK_4_7,
    },
}

# One rung above Heavy, and never a tier. Three vendors sell a model priced above
# their own Heavy default (Fable and Astra at two to five times it, Carbon at a
# third more), and the question was where they go. Not a fourth tier: a tier is a slot every job
# can be assigned to, and no job deserves that price every time. So "max" is a
# composer choice for one message, and a switch on one scheduled brief, both
# asked for by the person and both shown only when a key reaches one of these.
#
# It never walks: a Max nobody can serve runs as Heavy (``resolve_job_run``),
# and Heavy then steps down as it always has.
MAX_TIER = "max"

# Each vendor's top model, where it sells one above the Heavy default. A
# vendor whose best model *is* its Heavy default has no entry, so Max is
# never a second name for the model Heavy already runs.
TOP_MODELS: dict[Provider, ModelName] = {
    Provider.ANTHROPIC: ModelName.CLAUDE_FABLE,
    Provider.OPENAI: ModelName.GPT_6_ASTRA,
    Provider.GOOGLE_GENAI: ModelName.GEMINI_4_CARBON,
}


def top_model(
    tier_map: dict[str, str] | None,
    usable: frozenset[Provider] | set[Provider],
) -> tuple[Provider, ModelName] | None:
    """The top model Max runs on, or ``None`` when no usable key reaches one.

    The vendor of the person's Heavy pick first, because that is the vendor
    they chose for the work they act on; then the others in ``TOP_MODELS``
    order. ``usable`` is what the caller can spend right now: reachable,
    supported by the engine, and not cooling.
    """
    _, heavy_provider = tier_pick(Tier.HEAVY, tier_map)
    order = [heavy_provider, *(p for p in TOP_MODELS if p is not heavy_provider)]
    for provider in order:
        if provider in TOP_MODELS and provider in usable:
            return provider, TOP_MODELS[provider]
    return None


# The provider a fresh install runs on. Google, matching
# ``ENGINE_DEFAULT_PROVIDER[Engine.V1]`` — v1 is the default engine and the
# consolidation target, so the default tier map and the default engine agree
# rather than quietly disagreeing.
DEFAULT_PROVIDER: Provider = Provider.GOOGLE_GENAI

# What a fresh install gets, and what "reset to defaults" writes. Derived from
# the triple above so there is one definition of "Google's three rungs".
#
# Single-provider by construction, and that is load-bearing: one key has to
# configure all three tiers or a new customer finds two of three broken on
# arrival.
DEFAULT_TIER_MODELS: dict[Tier, ModelName] = PROVIDER_TRIPLES[DEFAULT_PROVIDER]


# Why a tier was stepped over. Rendered verbatim by the settings page, so the
# preview a user reads and the reason a run logs are the same string.
SKIP_NO_CREDENTIAL = "no_credential"
SKIP_ENGINE = "engine_unsupported"
# Reachable, and out of quota right now. Kept distinct from SKIP_NO_CREDENTIAL
# because "you have no key for this" and "your key is out of quota for the next
# few minutes" are different sentences, and the user gets shown the difference.
SKIP_COOLED_DOWN = "quota_exhausted"


@dataclass(frozen=True)
class TierResolution:
    """What a job actually got, and everything that was stepped over to get there."""

    model: ModelName | str
    provider: Provider
    requested: Tier
    # None when no tier could serve and the engine's own default was used.
    tier: Tier | None = None
    # (tier, reason) in the order they were skipped. Empty on the happy path.
    skipped: tuple[tuple[Tier, str], ...] = ()
    # True when this came from the engine floor rather than from the user's map.
    engine_default: bool = False

    @property
    def degraded(self) -> bool:
        """True when the job did not run on the tier it was assigned."""
        return self.tier is not self.requested


def tier_chain(start: Tier) -> tuple[Tier, ...]:
    """``start`` and every tier below it, in descending order.

    Never includes a tier above ``start``: an upgrade is a cost surprise the
    user did not ask for. Mirrors ``execution/policy.effective_autonomy``,
    where a model may only ever lower the posture, never raise it.
    """
    index = TIER_ORDER.index(start)
    return TIER_ORDER[index:]


def tier_pick(tier: Tier, tier_map: dict[str, str] | None = None) -> tuple[str, Provider]:
    """The model and provider a tier resolves to, before anything is skipped.

    Shared with ``engines.resolve_job_run``, which needs to know *whose* quota
    stepped a tier over. Two copies of the fallback rule below would drift, and
    the drift would be silent — a wrong provider here names the wrong vendor in
    a message the user is meant to act on.
    """
    raw = str((tier_map or {}).get(tier.value) or "").strip()
    # An unusable pick degrades to the tier's default rather than skipping the
    # tier — the user asked for this rung, only the model was wrong.
    candidate = raw or DEFAULT_TIER_MODELS[tier].value
    provider = provider_of(candidate)
    if provider is None:
        return (
            DEFAULT_TIER_MODELS[tier].value,
            provider_of(DEFAULT_TIER_MODELS[tier].value) or Provider.ANTHROPIC,
        )
    return candidate, provider


def resolve_tier_model(
    job: Job,
    engine: Engine,
    *,
    tier_map: dict[str, str] | None = None,
    reachable: frozenset[Provider] = frozenset(),
    cooling: frozenset[Provider] = frozenset(),
    override_tier: Tier | None = None,
) -> TierResolution | None:
    """The model for ``job``, walking down from its tier until one can run.

    ``tier_map`` is the user's three picks, keyed by tier value; absent or
    partial is fine, and a missing tier falls back to ``DEFAULT_TIER_MODELS``.
    ``reachable`` is the set of providers this *request* has a credential for —
    passed in rather than read from config because credentials are per-request
    and a module that reaches for globals races across concurrent callers
    carrying different bring-your-own keys (the rule
    ``models.get_api_key_kwargs`` already states).

    ``cooling`` is the subset of ``reachable`` whose provider told us, minutes
    ago, that this caller's account is out of quota (``agents/core/quota.py``).
    It is a separate set rather than a subtraction from ``reachable`` so the
    skip reason stays honest — and the engine floor below deliberately ignores
    it: when every tier is cooled, a 429 the user can retry beats a 402 they
    cannot act on. The floor is the floor.

    ``override_tier`` is the composer's per-run lift: it moves the starting
    rung, so a run "at Heavy" still descends normally if Heavy cannot run.

    Returns ``None`` when no tier is reachable at all. Callers should treat
    that the way ``insights/setup.resolve_model`` already does — fail at the
    door rather than halfway through a brief.
    """
    start = override_tier or JOB_TIER.get(job, Tier.STANDARD)
    supported = ENGINE_SUPPORTED_PROVIDERS.get(engine, frozenset())
    picks = tier_map or {}
    skipped: list[tuple[Tier, str]] = []

    for tier in tier_chain(start):
        candidate, provider = tier_pick(tier, picks)

        if provider not in supported:
            skipped.append((tier, SKIP_ENGINE))
            continue
        if provider not in reachable:
            skipped.append((tier, SKIP_NO_CREDENTIAL))
            continue
        if provider in cooling:
            skipped.append((tier, SKIP_COOLED_DOWN))
            continue

        # engines.py has the final word on whether this engine may serve this
        # model — it is where CLI-only ids and OpenRouter passthrough live.
        model = resolve_engine_model(engine, provider, candidate)
        return TierResolution(
            model=model,
            tier=tier,
            provider=provider,
            requested=start,
            skipped=tuple(skipped),
        )

    # No tier could serve. Fall to the engine's own default — today's
    # behaviour, and the floor the whole design stands on.
    #
    # It was earned by an engine whose supported providers did not overlap the
    # shipped default triple, which left an agent with no model at all on a
    # stock install. The floor never invents a provider — it uses the engine's
    # declared default, and only when that is actually reachable.
    floor_provider = ENGINE_DEFAULT_PROVIDER[engine]
    if floor_provider in reachable:
        return TierResolution(
            model=resolve_engine_model(engine, floor_provider),
            tier=None,
            provider=floor_provider,
            requested=start,
            skipped=tuple(skipped),
            engine_default=True,
        )

    # Nothing at all. Fail at the door rather than halfway through a brief.
    return None


def tier_fields(run: Any) -> dict[str, Any]:
    """The tier provenance for a run-start event, or nothing at all.

    Nothing at all is the point. When no tier was stepped over there is no chip
    to render and no fact to carry, and transparency that speaks when nothing
    happened is the noise that teaches people to ignore it. So the happy path
    emits exactly the payload it emitted before this existed.

    Takes anything carrying the four fields — ``engines.JobRun`` and
    ``insights.setup.InsightsRun`` both do — because the alternative is each
    route assembling the same dict slightly differently.
    """
    skipped = tuple(getattr(run, "tier_skipped", ()) or ())
    if not skipped:
        return {}
    return {
        "tier": getattr(run, "tier", "") or "",
        "tier_requested": getattr(run, "tier_requested", "") or "",
        "tier_skipped": [
            {"tier": tier, "reason": reason, "detail": describe_skip(Tier(tier), reason)}
            for tier, reason in skipped
        ],
        # Seconds, not a timestamp — the client anchors it to its own clock, the
        # rule MODEL_RETRYING's `retry_in` already follows.
        "tier_retry_in": round(float(getattr(run, "tier_retry_in", 0.0) or 0.0), 1),
    }


def describe_skip(tier: Tier, reason: str) -> str:
    """One sentence for a skipped tier, for logs and for the settings page."""
    if reason == SKIP_NO_CREDENTIAL:
        return f"{tier.value} has no API key for its provider"
    if reason == SKIP_ENGINE:
        return f"{tier.value}'s provider is not supported by this engine"
    if reason == SKIP_COOLED_DOWN:
        return f"{tier.value}'s provider is out of quota right now"
    return f"{tier.value} was unavailable"
