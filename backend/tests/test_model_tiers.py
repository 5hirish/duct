"""The tier ladder: what it picks, what it skips, and what it must never do.

The invariants worth a test are the ones a future edit could plausibly break
without anything else failing: the ladder only descends, an unreachable tier is
stepped over rather than attempted, and every Job has a tier.
"""

from __future__ import annotations

import pytest

from agents.engines import Engine
from agents.models import Modality, ModelName, Provider, model_emits, provider_of
from agents.tiers import (
    DEFAULT_PROVIDER,
    DEFAULT_TIER_MODELS,
    JOB_TIER,
    PROVIDER_TRIPLES,
    SKIP_COOLED_DOWN,
    SKIP_ENGINE,
    SKIP_NO_CREDENTIAL,
    TIER_ORDER,
    Job,
    Tier,
    resolve_tier_model,
    tier_chain,
)

ALL_PROVIDERS = frozenset(Provider)
ANTHROPIC_ONLY = frozenset({Provider.ANTHROPIC})
GOOGLE_ONLY = frozenset({Provider.GOOGLE_GENAI})

ANTHROPIC_MAP = {
    "heavy": ModelName.CLAUDE_OPUS.value,
    "standard": ModelName.CLAUDE_SONNET.value,
    "light": ModelName.CLAUDE_HAIKU.value,
}


# ---------------------------------------------------------------------------
# provider_of — the credential decision every other rule depends on
# ---------------------------------------------------------------------------

@pytest.mark.parametrize(
    "model,expected",
    [
        (ModelName.CLAUDE_OPUS, Provider.ANTHROPIC),
        (ModelName.GEMINI_3_8_FLASH, Provider.GOOGLE_GENAI),
        (ModelName.GPT_6_1_SOL, Provider.OPENAI),
        ("deepseek/deepseek-v4.1-flash", Provider.OPENROUTER),
        # The one that would spend the wrong key if the prefix test ran first:
        # a vendor-prefixed slug bills through OpenRouter, not through Anthropic.
        ("anthropic/claude-opus-5.5", Provider.OPENROUTER),
    ],
)
def test_provider_of_reads_the_id_shape(model, expected):
    assert provider_of(model) is expected


def test_provider_of_refuses_to_guess():
    """None is an answer. A caller choosing a credential must not get a guess."""
    assert provider_of("made-up-model") is None
    assert provider_of("") is None


# ---------------------------------------------------------------------------
# The ladder
# ---------------------------------------------------------------------------

def test_tier_chain_never_ascends():
    assert tier_chain(Tier.HEAVY) == (Tier.HEAVY, Tier.STANDARD, Tier.LIGHT)
    assert tier_chain(Tier.STANDARD) == (Tier.STANDARD, Tier.LIGHT)
    assert tier_chain(Tier.LIGHT) == (Tier.LIGHT,)


def test_every_job_has_a_tier():
    """A new Job without an assignment would silently resolve to STANDARD."""
    assert set(JOB_TIER) == set(Job)


def test_happy_path_uses_the_assigned_tier():
    got = resolve_tier_model(Job.ANALYSIS, Engine.V1, tier_map=ANTHROPIC_MAP, reachable=ALL_PROVIDERS)
    assert got.model is ModelName.CLAUDE_OPUS
    assert got.tier is Tier.HEAVY
    assert got.skipped == ()
    assert not got.degraded


def test_unreachable_tier_is_skipped_not_attempted():
    """The credential half of MODEL_FALLBACK's rule survives the tier ladder."""
    mixed = {**ANTHROPIC_MAP, "heavy": ModelName.GPT_6_1_SOL.value}
    got = resolve_tier_model(Job.ANALYSIS, Engine.V1, tier_map=mixed, reachable=ANTHROPIC_ONLY)
    assert got.tier is Tier.STANDARD
    assert got.model is ModelName.CLAUDE_SONNET
    assert got.degraded
    assert got.skipped == ((Tier.HEAVY, SKIP_NO_CREDENTIAL),)


def test_ladder_descends_more_than_one_rung():
    two_missing = {
        "heavy": ModelName.GPT_6_1_SOL.value,
        "standard": ModelName.GEMINI_3_8_FLASH.value,
        "light": ModelName.CLAUDE_HAIKU.value,
    }
    got = resolve_tier_model(Job.ANALYSIS, Engine.V1, tier_map=two_missing, reachable=ANTHROPIC_ONLY)
    assert got.tier is Tier.LIGHT
    assert [tier for tier, _ in got.skipped] == [Tier.HEAVY, Tier.STANDARD]


def test_no_tier_is_skipped_for_the_engine_any_more():
    """SKIP_ENGINE fires when a tier names a provider the engine cannot reach.

    It was V3's whole shape — Anthropic-only — and with V3 gone the one
    remaining engine reaches every provider in the catalogue, so the reason is
    dormant. The machinery stays because it is the seam a second engine would
    arrive on; this pins that nothing hits it today.
    """
    google = {t: ModelName.GEMINI_3_8_FLASH.value for t in ("heavy", "standard", "light")}
    got = resolve_tier_model(Job.DRAFTING, Engine.V1, tier_map=google, reachable=ALL_PROVIDERS)

    assert got is not None
    assert SKIP_ENGINE not in {reason for _, reason in got.skipped}
    assert got.provider is Provider.GOOGLE_GENAI


def test_nothing_reachable_at_all_returns_none():
    """Fail at the door, the way insights/setup.resolve_model already does."""
    assert resolve_tier_model(Job.ANALYSIS, Engine.V1, tier_map=ANTHROPIC_MAP, reachable=frozenset()) is None


def test_unknown_model_degrades_to_the_tier_default_not_a_skip():
    """The user asked for this rung; only the model string was wrong."""
    junk = {**ANTHROPIC_MAP, "heavy": "not-a-real-model"}
    got = resolve_tier_model(Job.ANALYSIS, Engine.V1, tier_map=junk, reachable=ALL_PROVIDERS)
    assert got.tier is Tier.HEAVY
    assert got.model is DEFAULT_TIER_MODELS[Tier.HEAVY]
    assert not got.engine_default


def test_empty_map_is_todays_behaviour():
    """An unset map must resolve, so the migration is a no-op."""
    got = resolve_tier_model(Job.ANALYSIS, Engine.V1, tier_map={}, reachable=ALL_PROVIDERS)
    assert got.model is DEFAULT_TIER_MODELS[Tier.HEAVY]


def test_override_tier_lifts_the_starting_rung():
    got = resolve_tier_model(
        Job.RECAP, Engine.V1, tier_map=ANTHROPIC_MAP, reachable=ALL_PROVIDERS, override_tier=Tier.HEAVY
    )
    assert got.tier is Tier.HEAVY
    assert got.requested is Tier.HEAVY


def test_override_still_descends_when_it_cannot_run():
    mixed = {**ANTHROPIC_MAP, "heavy": ModelName.GPT_6_1_SOL.value}
    got = resolve_tier_model(
        Job.RECAP, Engine.V1, tier_map=mixed, reachable=ANTHROPIC_ONLY, override_tier=Tier.HEAVY
    )
    assert got.tier is Tier.STANDARD


# ---------------------------------------------------------------------------
# Defaults
# ---------------------------------------------------------------------------

def test_default_triple_is_single_provider():
    """One key must configure all three tiers, or a new install arrives broken."""
    providers = {provider_of(model) for model in DEFAULT_TIER_MODELS.values()}
    assert providers == {DEFAULT_PROVIDER}


def test_default_provider_is_google_and_matches_the_default_engine():
    """The shipped tier map and the shipped engine must agree on a provider."""
    from agents.engines import ENGINE_DEFAULT_PROVIDER

    assert DEFAULT_PROVIDER is Provider.GOOGLE_GENAI
    assert ENGINE_DEFAULT_PROVIDER[Engine.V1] is DEFAULT_PROVIDER


def test_default_triple_is_three_distinct_rungs():
    """Heavy that equals Standard is not a ladder, it is one model typed twice."""
    assert len(set(DEFAULT_TIER_MODELS.values())) == 3


def test_every_provider_triple_is_single_provider_and_complete():
    for provider, triple in PROVIDER_TRIPLES.items():
        assert set(triple) == set(TIER_ORDER), f"{provider} is missing a tier"
        assert {provider_of(m) for m in triple.values()} == {provider}


def test_google_defaults_run_natively_on_the_default_engine():
    """A stock install with only a Google key resolves every tier natively."""
    for job, expected in (
        (Job.ANALYSIS, Tier.HEAVY),
        (Job.DRAFTING, Tier.STANDARD),
        (Job.MEMORY, Tier.LIGHT),
    ):
        got = resolve_tier_model(job, Engine.V1, reachable=GOOGLE_ONLY)
        assert got is not None and got.tier is expected
        assert not got.degraded and not got.engine_default


def test_the_floor_catches_a_job_no_tier_can_serve():
    """The ladder's floor is the engine's own default. Without it a tier map
    that reaches nothing would strand the job rather than degrade it."""
    unreachable = {t: ModelName.CLAUDE_SONNET.value for t in ("heavy", "standard", "light")}
    got = resolve_tier_model(Job.DRAFTING, Engine.V1, tier_map=unreachable, reachable=GOOGLE_ONLY)

    assert got is not None
    assert got.engine_default and got.tier is None
    assert got.provider is Provider.GOOGLE_GENAI
    # Every tier the job could reach was tried and reported, not silently
    # swallowed — and only those: the ladder starts at the job's own tier and
    # never ascends, so a Standard job never reports skipping Heavy.
    assert [t for t, _ in got.skipped] == list(tier_chain(JOB_TIER[Job.DRAFTING]))


def test_the_floor_never_invents_an_unreachable_provider():
    """No credential for the engine's own default either — say so."""
    unreachable = {t: ModelName.CLAUDE_SONNET.value for t in ("heavy", "standard", "light")}
    assert resolve_tier_model(
        Job.DRAFTING, Engine.V1, tier_map=unreachable, reachable=frozenset()
    ) is None


def test_the_floor_does_not_fire_when_a_tier_can_serve():
    got = resolve_tier_model(
        Job.DRAFTING, Engine.V1, tier_map=ANTHROPIC_MAP, reachable=ANTHROPIC_ONLY
    )
    assert got is not None and not got.engine_default and got.tier is Tier.STANDARD


# ---------------------------------------------------------------------------
# Modality — output, never input
# ---------------------------------------------------------------------------

def test_no_chat_model_claims_image_output():
    """Today's honest answer. When one does, the Images row re-resolves itself."""
    assert not any(model_emits(m, Modality.IMAGE) for m in ModelName)


def test_image_models_emit_images():
    from agents.models import ImageModel

    assert all(model_emits(m, Modality.IMAGE) for m in ImageModel)


# ---------------------------------------------------------------------------
# The credential-source vocabulary
#
# This is a contract, not a detail: the settings page renders `source` directly
# and a second copy of the mapping already rotted once — when `server` split
# into `env`/`cloud`, the provider tiles fell through to "No key set" while the
# tier rows two tabs away correctly said "From env". Pin the vocabulary here.
# ---------------------------------------------------------------------------

SOURCES = {"user", "stored", "env", "cloud", "subscription", "none"}


def test_provider_status_emits_only_known_sources(monkeypatch):
    from routes import providers as providers_route

    rows = providers_route.providers_status(user_keys={}, user=None, db=None)["providers"]
    assert {row["source"] for row in rows} <= SOURCES
    assert {row["id"] for row in rows} == {p.value for p in Provider}
    # reachable and source must never disagree.
    for row in rows:
        assert row["reachable"] is (row["source"] != "none")


def test_a_supplied_key_wins_over_everything_else():
    from routes import providers as providers_route

    rows = providers_route.providers_status(
        user_keys={Provider.OPENAI: "sk-test"}, user=None, db=None
    )["providers"]
    openai = next(row for row in rows if row["id"] == Provider.OPENAI.value)
    assert openai["source"] == "user"


def test_a_server_key_reads_as_env_locally_and_as_nothing_when_deployed(monkeypatch):
    """Same config field, opposite answers to 'can my runs use this'.

    On a laptop or a self-hosted box that key is the user's own, so it is a real
    way in. On the hosted deployment it is Duct's, and `resolve_provider_key`
    will not spend it — so the honest answer to a customer is that this provider
    is not reachable, and the tile asks for a key. Reporting `cloud` there was
    accurate about the config and a lie about what would happen next."""
    from routes import providers as providers_route

    class _Cfg:
        gemini_api_key = "g"
        openai_api_key = ""
        anthropic_api_key = ""
        openrouter_api_key = ""
        chatgpt_auth_enabled = True

        def __init__(self, local):
            self.duct_local = local
            self.app_env = "local" if local else "production"

    for local, expected in ((True, "env"), (False, "none")):
        monkeypatch.setattr(providers_route, "get_configs", lambda local=local: _Cfg(local))
        monkeypatch.setattr(
            providers_route, "allow_server_provider_keys", lambda local=local: local
        )
        rows = providers_route.providers_status(user_keys={}, user=None, db=None)["providers"]
        google = next(r for r in rows if r["id"] == Provider.GOOGLE_GENAI.value)
        assert google["source"] == expected
        assert google["reachable"] is (expected != "none")


# ---------------------------------------------------------------------------
# Quota cooldown — a tier the caller has a key for, that is out of quota now
# ---------------------------------------------------------------------------


def test_a_cooled_tier_is_skipped_and_says_so():
    """Distinct from `no_credential`, which is what makes the message useful.

    "You have no key for this" and "your key is out of quota for the next few
    minutes" call for different actions from the user, so they cannot collapse
    into one reason.
    """
    mixed = {**ANTHROPIC_MAP, "standard": ModelName.GPT_6_1_SOL.value}
    got = resolve_tier_model(
        Job.ANALYSIS,
        Engine.V1,
        tier_map=mixed,
        reachable=ALL_PROVIDERS,
        cooling=frozenset({Provider.ANTHROPIC}),
    )
    # Heavy is Anthropic and cooled; Standard is OpenAI and fine.
    assert got.tier is Tier.STANDARD
    assert got.model is ModelName.GPT_6_1_SOL
    assert got.skipped == ((Tier.HEAVY, SKIP_COOLED_DOWN),)


def test_a_cooled_tier_is_not_a_missing_credential():
    got = resolve_tier_model(
        Job.ANALYSIS,
        Engine.V1,
        tier_map={**ANTHROPIC_MAP, "standard": ModelName.GPT_6_1_SOL.value},
        reachable=ALL_PROVIDERS,
        cooling=frozenset({Provider.ANTHROPIC}),
    )
    assert SKIP_NO_CREDENTIAL not in {reason for _, reason in got.skipped}


def test_the_floor_ignores_cooling():
    """When every tier is cooled, run anyway.

    A 429 the user can retry beats a 402 they cannot act on, and a run that
    refuses to start is strictly worse than one that starts and might succeed —
    the window may have reset since we last heard from the provider. The floor
    is the floor.
    """
    got = resolve_tier_model(
        Job.ANALYSIS,
        Engine.V1,
        tier_map=ANTHROPIC_MAP,
        reachable=ALL_PROVIDERS,
        cooling=ALL_PROVIDERS,
    )
    assert got is not None
    assert got.engine_default
    assert got.tier is None


def test_cooling_nobody_changes_nothing():
    """The happy path must be untouched by the parameter existing."""
    plain = resolve_tier_model(Job.ANALYSIS, Engine.V1, tier_map=ANTHROPIC_MAP, reachable=ALL_PROVIDERS)
    with_empty = resolve_tier_model(
        Job.ANALYSIS, Engine.V1, tier_map=ANTHROPIC_MAP, reachable=ALL_PROVIDERS, cooling=frozenset()
    )
    assert plain == with_empty


@pytest.mark.parametrize("provider", [Provider.ANTHROPIC, Provider.OPENAI, Provider.OPENROUTER])
@pytest.mark.parametrize("tier", list(Tier))
def test_the_composers_tier_holds_for_a_person_with_one_key_and_no_saved_map(monkeypatch, provider, tier):
    """The default map is Google's, so this person runs on their own vendor's
    ladder, and that branch read the job's tier and dropped the one they chose."""
    import config
    from agents.engines import resolve_job_run
    from agents.tiers import PROVIDER_TRIPLES

    monkeypatch.setattr(config, "allow_server_provider_keys", lambda: False)
    key = {Provider.ANTHROPIC: "sk-ant-api03-x", Provider.OPENAI: "sk-proj-x"}.get(provider, "sk-or-v1-x")
    run = resolve_job_run(Job.ANALYSIS, user_keys={provider: key}, tier_override=tier.value)
    assert (run.model, run.tier) == (PROVIDER_TRIPLES[provider][tier], tier.value)


def test_a_chosen_tier_beats_the_operators_generate_model(monkeypatch):
    import config
    from agents.engines import resolve_job_run
    from agents.tiers import DEFAULT_TIER_MODELS

    monkeypatch.setattr(config, "allow_server_provider_keys", lambda: False)
    monkeypatch.setattr(config.get_configs(), "generate_model", ModelName.GEMINI_3_8_FLASH.value)
    keys = {Provider.GOOGLE_GENAI: "AIza-x"}
    assert resolve_job_run(Job.ANALYSIS, user_keys=keys).model == ModelName.GEMINI_3_8_FLASH
    chosen = resolve_job_run(Job.ANALYSIS, user_keys=keys, tier_override="light")
    assert chosen.model == DEFAULT_TIER_MODELS[Tier.LIGHT]


# ---------------------------------------------------------------------------
# Max: the vendor's top model, for one message or one scheduled brief
# ---------------------------------------------------------------------------

@pytest.mark.parametrize(
    ("provider", "key", "top"),
    [
        (Provider.ANTHROPIC, "sk-ant-api03-x", ModelName.CLAUDE_FABLE),
        (Provider.OPENAI, "sk-proj-x", ModelName.GPT_6_ASTRA),
        (Provider.GOOGLE_GENAI, "AIza-x", ModelName.GEMINI_4_CARBON),
    ],
)
def test_max_runs_the_vendors_top_model(monkeypatch, provider, key, top):
    import config
    from agents.engines import resolve_job_run
    from agents.tiers import MAX_TIER

    monkeypatch.setattr(config, "allow_server_provider_keys", lambda: False)
    run = resolve_job_run(Job.ANALYSIS, user_keys={provider: key}, tier_override=MAX_TIER)
    assert (run.model, run.tier, run.provider) == (top, MAX_TIER, provider)


def test_max_with_no_top_model_is_heavy(monkeypatch):
    """xAI sells one model, so Max on an xAI key alone is exactly a Heavy run:
    never a cost the person cannot see."""
    import config
    from agents.engines import resolve_job_run
    from agents.tiers import MAX_TIER

    monkeypatch.setattr(config, "allow_server_provider_keys", lambda: False)
    keys = {Provider.XAI: "xai-x"}
    heavy = resolve_job_run(Job.ANALYSIS, user_keys=keys, tier_override="heavy")
    top = resolve_job_run(Job.ANALYSIS, user_keys=keys, tier_override=MAX_TIER)
    assert (top.model, top.tier) == (heavy.model, heavy.tier) == (ModelName.GROK_4_7, "heavy")


def test_max_prefers_the_vendor_of_the_heavy_pick():
    from agents.tiers import top_model

    both = frozenset({Provider.ANTHROPIC, Provider.OPENAI})
    assert top_model({"heavy": ModelName.GPT_6_1_SOL.value}, both) == (Provider.OPENAI, ModelName.GPT_6_ASTRA)
    assert top_model({"heavy": ModelName.CLAUDE_OPUS.value}, both) == (Provider.ANTHROPIC, ModelName.CLAUDE_FABLE)
    # Heavy on a vendor with no top model: the first vendor that has one.
    assert top_model({}, frozenset({Provider.OPENAI})) == (Provider.OPENAI, ModelName.GPT_6_ASTRA)
    assert top_model({}, frozenset({Provider.GOOGLE_GENAI})) == (Provider.GOOGLE_GENAI, ModelName.GEMINI_4_CARBON)
    assert top_model({}, frozenset({Provider.XAI})) is None


def test_a_top_model_is_never_the_heavy_default_under_another_name():
    from agents.tiers import TOP_MODELS

    for provider, model in TOP_MODELS.items():
        assert provider_of(model.value) is provider
        assert model is not PROVIDER_TRIPLES[provider][Tier.HEAVY]
