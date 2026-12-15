"""Judge client construction + credential resolution.

Two judges, chosen by what the deliverable is:

* **Text** (every rubric without images: the insights brief, the audit
  report) runs through Duct's own model transport on OpenRouter, GLM 5.3
  Flash by default: capable enough for binary markers, and a fraction of a
  frontier model's price per verdict, which is what lets a gate run on every
  harness PR. ``DUCT_JUDGE_PROVIDER`` / ``DUCT_JUDGE_MODEL`` override it.
  It is a different family from the agent (DeepSeek), and only the binary
  markers gate anyway (``tests/eval/gate.py``): self-preference moves a 1–5
  score, and it is the scores that are logged, not gated. When an agent runs
  on the judge's own family (GLM), ``choose_text_judge`` moves the verdict to
  another family, and a scorecard says when it could not.
* **Vision** (the content post's slides) stays on Gemini, below: a slide's
  legibility is graded by looking at it, in one call that returns JSON.

The vision judge is one Gemini call that scores the deliverable. Gemini — a different stack from the one
on — is used here instead of Claude because (a) the grading call must inspect
images and return JSON in a single shot, which google-genai does natively, and
(b) the Gemini key has the rate-limit headroom the raw Anthropic Messages API
path did not.

We call ``google-genai`` directly rather than through an agent harness: the
judge is one multimodal call that must accept image input and emit native
structured output, and needs no tool loop, memory or streaming around it. The
call shape mirrors service/google/brief.py (text + JSON) and
service/google/gemini/client.py (image parts).
"""

from __future__ import annotations

import os
from dataclasses import dataclass

# Default judge model: the v2 engine's Gemini default — multimodal (accepts
# images) and proven with JSON output in service/google/brief.py. Override per
# run with DUCT_JUDGE_MODEL (e.g. "gemini-3.1-flash-preview").
DEFAULT_JUDGE_MODEL = "gemini-3.5-flash-lite"


class JudgeUnavailable(RuntimeError):
    """No usable Gemini credential / SDK is available for the judge."""


def _config_cred(name: str) -> str:
    """Best-effort read of a credential from Duct's settings (covers backend/.env
    for local runs). Never raises if config can't be imported."""
    try:
        from config import get_configs

        return str(getattr(get_configs(), name, "") or "")
    except Exception:
        return ""


def resolve_judge_api_key() -> str:
    """The Gemini API key for the judge — env first, then Duct config."""
    return (
        os.environ.get("GEMINI_API_KEY", "")
        or os.environ.get("GOOGLE_API_KEY", "")
        or _config_cred("gemini_api_key")
    ).strip()


def judge_available() -> bool:
    """True when the google-genai SDK is importable and a Gemini key is present."""
    try:
        from google import genai  # noqa: F401
    except Exception:
        return False
    return bool(resolve_judge_api_key())


def build_judge_client():
    """Construct a ``google.genai.Client`` from the resolved Gemini key. Raises
    ``JudgeUnavailable`` when the SDK is missing or no key is set."""
    try:
        from google import genai
    except Exception as exc:  # pragma: no cover - import guard
        raise JudgeUnavailable("the google-genai SDK is not installed") from exc

    key = resolve_judge_api_key()
    if not key:
        raise JudgeUnavailable("no Gemini credential found (set GEMINI_API_KEY)")
    return genai.Client(api_key=key)


# --- the text judge -----------------------------------------------------------

TEXT_JUDGE_PROVIDER = "openrouter"
# A different family from the agent (DeepSeek), so the judge is not grading
# its own kind, and at 2026-09-30 above DeepSeek V4 Pro on Artificial
# Analysis's Intelligence Index (42 against 36) at a fifth of its price.
DEFAULT_TEXT_JUDGE_MODEL = "z-ai/glm-5.3-flash"

# OpenRouter serves GLM 5.3 Flash through 33 hosts. Seven cannot do the tool
# call a structured verdict is sent as, and five run it at fp4, which blunts
# the close reading a verdict is. Unpinned, a verdict lands on one of those at
# random, so the judge asks only for hosts that take every parameter it sends,
# at fp8 or better. The agent under test keeps default routing: it is graded
# on whatever a customer's OpenRouter key would reach.
TEXT_JUDGE_ROUTING = {"require_parameters": True, "quantizations": ["fp8", "bf16", "fp16", "fp32"]}

# At its default depth GLM thinks for 11–20k tokens over one brief, then
# writes its review as prose instead of the forced tool call: on 2026-09-30
# four calls on one brief all ran past five minutes and none returned a
# verdict, and a verdict that never lands counts as no judge at all. At low
# effort the same brief took 9–32 s and ~1k tokens, and all three calls
# returned the full verdict.
TEXT_JUDGE_REASONING = {"effort": "low"}


def resolve_text_judge() -> tuple[str, str, str]:
    """``(provider, model, api_key)`` for the text judge; the key is empty when
    none is configured. Env first (CI secrets), then Duct's own settings."""
    provider = (os.environ.get("DUCT_JUDGE_PROVIDER") or TEXT_JUDGE_PROVIDER).strip()
    model = (os.environ.get("DUCT_JUDGE_MODEL") or DEFAULT_TEXT_JUDGE_MODEL).strip()
    if provider == "gemini":
        return provider, model, resolve_judge_api_key()
    key = os.environ.get(f"{provider.upper()}_API_KEY", "") or _config_cred(f"{provider}_api_key") or _key_for(provider)
    return provider, model, key.strip()


def text_judge_available() -> bool:
    provider, _, key = resolve_text_judge()
    return provider != "gemini" and bool(key)


# --- the judge's family -------------------------------------------------------

# Who made a model, read from its name: the host does not change the family,
# so DeepSeek and GLM on OpenRouter are two families and Claude on OpenRouter
# is Claude's.
_FAMILY_WORDS = (
    ("claude", "anthropic"), ("gemini", "google"), ("gemma", "google"), ("gpt", "openai"),
    ("grok", "xai"), ("glm", "z-ai"), ("deepseek", "deepseek"), ("kimi", "moonshotai"),
    ("qwen", "qwen"), ("llama", "meta"), ("mistral", "mistral"),
)


def family(model: str) -> str:
    """The family a model id belongs to (``anthropic``, ``google``, ``z-ai``,
    …), or the id's vendor prefix, or "" when it says nothing."""
    name = str(getattr(model, "value", model) or "").strip().lower()
    vendor, _, short = name.rpartition("/")
    for word, found in _FAMILY_WORDS:
        if word in short:
            return found
    return vendor.split("/")[-1] or short.split("-")[0]


def same_family(agent_models, judge: str) -> bool:
    """True when ``judge`` is of the family of any of ``agent_models``."""
    mine = family(judge)
    return bool(mine) and any(family(m) == mine for m in agent_models if m)


@dataclass(frozen=True)
class TextJudge:
    """The text judge for one verdict. ``note`` says when it is the agent's
    own family, which a record must carry: judges favour their own kind."""

    provider: str
    model: str
    key: str
    note: str = ""


def _key_for(provider: str) -> str:
    if provider == TEXT_JUDGE_PROVIDER:
        return (os.environ.get("OPENROUTER_API_KEY", "") or _config_cred("openrouter_api_key")).strip()
    try:
        from agents.engines import resolve_provider_key
        from agents.models import Provider

        return resolve_provider_key(Provider(provider)).key
    except Exception:  # noqa: BLE001 — no key for that family
        return ""


def _other_judges() -> list[tuple[str, str]]:
    """Where the text judge goes when it shares the agent's family: GLM, then
    each native provider's Light rung, which is enough for binary markers."""
    from agents.models import Provider
    from agents.tiers import PROVIDER_TRIPLES, Tier

    natives = (Provider.ANTHROPIC, Provider.GOOGLE_GENAI, Provider.OPENAI)
    return [(TEXT_JUDGE_PROVIDER, DEFAULT_TEXT_JUDGE_MODEL),
            *((p.value, PROVIDER_TRIPLES[p][Tier.LIGHT].value) for p in natives)]


def choose_text_judge(agent_model: str = "") -> TextJudge:
    """The configured text judge, unless it is ``agent_model``'s family: then
    the first other family with a key. A judge named in ``DUCT_JUDGE_MODEL``
    is used as asked; either way a same-family verdict carries a note."""
    provider, model, key = resolve_text_judge()
    if not agent_model or not same_family([agent_model], model):
        return TextJudge(provider, model, key)
    if os.environ.get("DUCT_JUDGE_MODEL"):
        return TextJudge(provider, model, key, f"{model} judged {agent_model}, its own family, as DUCT_JUDGE_MODEL asked")
    for other_provider, other_model in _other_judges():
        if not same_family([agent_model], other_model) and (other_key := _key_for(other_provider)):
            return TextJudge(other_provider, other_model, other_key)
    return TextJudge(provider, model, key, f"{model} judged {agent_model}, its own family: no key for another")
