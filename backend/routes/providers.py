"""Which providers this request can actually reach, and what models they offer.

Two reads, both answering questions the browser cannot answer for itself.

``/providers/status`` is the important one. A bring-your-own key lives in the
caller's ``sessionStorage`` (or the desktop keychain) and arrives as an
``X-Provider-*`` header; Duct's own keys live in server config. Neither side
sees both, so "can this model run?" has exactly one honest answer and it is
computed here — which is why this endpoint must be called *with* the provider
headers attached, exactly like a generate call.

``/models/catalogue`` exists so the settings page never hard-codes a model
list. The current Engine dialog does exactly that and it is already wrong:
``engines.js`` advertises ``defaultModel: "Gemini 2.5 Flash"`` for v1 as a
literal string, which stopped being true the moment the catalogue moved on.
Serving the list from ``ModelName`` makes that class of drift impossible.

``POST /api/providers/{id}/verify`` is the only endpoint that can tell a pasted
key from a working one: one real completion on the provider's Light model,
classified into ``invalid_key`` / ``no_billing`` / ``model_access`` /
``rate_limited`` / ``unreachable``, or for a ChatGPT credential
``subscription_quota`` / ``subscription_revoked`` / ``subscription_blocked``.
"""

from __future__ import annotations

import logging

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlmodel import Session

from agents.engines import (
    ENGINE_SUPPORTED_PROVIDERS,
    preferred_image_model,
    preferred_video_model,
    PROVIDER_CONFIG_ATTR,
    Engine,
    default_ollama_model,
    ollama_ready,
    resolve_engine_model,
)
from agents.local_facts import FACTS as LOCAL_FACTS
from agents.media_facts import IMAGE_FACTS, SPEECH_FACTS, VIDEO_FACTS
from agents.models import (
    MODEL_LABELS,
    DEFAULT_IMAGE_MODELS,
    DEFAULT_VIDEO_MODELS,
    IMAGE_PROVIDER_ORDER,
    VIDEO_PROVIDER_ORDER,
    ImageModel,
    ModelName,
    Provider,
    VideoModel,
    compatible_model_id,
    ollama_model_id,
    provider_of,
)
from agents.tiers import (
    DEFAULT_TIER_MODELS,
    JOB_TIER,
    PROVIDER_TRIPLES,
    SKIP_ENGINE,
    SKIP_NO_CREDENTIAL,
    TIER_ORDER,
    Job,
    Tier,
    resolve_tier_model,
)
from agents.core.codex import (
    PLAN_ONLY_MODEL,
    is_plan_credential,
    is_subscription_credential,
    is_usable_credential,
    plan_type_of,
)
from config import allow_server_provider_keys, get_configs
from service.model_settings import get_model_settings
from db.session import get_session as db_session
from models.auth import User
from service.auth import (
    get_current_user,
    get_current_user_optional,
    get_user_provider_keys,
)
from service import compatible, speech
from service.provider_keys import (
    delete_provider_key,
    has_stored_provider_keys,
    save_provider_key,
    stored_provider_keys,
)
from service.ratelimit import RateLimit
from utils.strings import titleize

logger = logging.getLogger(__name__)

router = APIRouter(tags=["providers"])


# Shown on the tile. Kept here rather than in the browser bundle for the same
# reason as the model list: one source, and it is the side that knows.
#
# Written for someone buying an API key, not for someone reading this file: no
# engine names, no SDK names, no model ids. The last set said "the Claude Agent
# SDK (v3)" — an engine deleted months earlier — which is what a string nobody
# reads as copy decays into. `app/src/lib/providerKeys.js` carries the same
# sentences for the tiles the browser paints before this answers; they have to
# match, so change both.
_PROVIDER_LABELS: dict[Provider, tuple[str, str]] = {
    Provider.ANTHROPIC: (
        "Anthropic",
        "Claude models. Needs an API key — a Claude Pro or Max plan can't be used here.",
    ),
    Provider.OPENAI: (
        "OpenAI",
        "GPT models and images, or your own ChatGPT Plus or Pro plan.",
    ),
    Provider.GOOGLE_GENAI: (
        "Google Gemini",
        "Gemini models. Duct's first pick for drawing images.",
    ),
    Provider.OPENROUTER: (
        "OpenRouter",
        "One key, 500+ models — and any OpenAI-compatible service you point it at.",
    ),
    Provider.XAI: (
        "xAI",
        "Grok models, and Grok's own image generation.",
    ),
    Provider.OLLAMA: (
        "Local models",
        "Models on this server's own Ollama. No key: whoever runs Duct offers it.",
    ),
    Provider.OPENAI_COMPATIBLE: (
        "Bring your own provider",
        "Any host or server that speaks OpenAI's API: Together, Groq, vLLM, LM Studio and more.",
    ),
}

# Human-facing tier hint per model, so the picker can group options the way the
# page is organised. Derived from the catalogue's own comments (`gpt-6-astra`
# is annotated "flagship", `luna` "efficient, repeatable work") rather than
# invented here.
_MODEL_TIER_HINT: dict[str, Tier] = {
    ModelName.CLAUDE_FABLE.value: Tier.HEAVY,
    ModelName.CLAUDE_OPUS.value: Tier.HEAVY,
    ModelName.CLAUDE_SONNET.value: Tier.STANDARD,
    ModelName.CLAUDE_HAIKU.value: Tier.LIGHT,
    ModelName.GPT_6_ASTRA.value: Tier.HEAVY,
    ModelName.GPT_6_1_SOL.value: Tier.HEAVY,
    ModelName.GPT_6_LUNA.value: Tier.LIGHT,
    ModelName.GPT_5_MINI.value: Tier.LIGHT,
    ModelName.GPT_4O.value: Tier.STANDARD,
    ModelName.GPT_4O_MINI.value: Tier.LIGHT,
    ModelName.GEMINI_4_CARBON.value: Tier.HEAVY,
    ModelName.GEMINI_4_NEON.value: Tier.HEAVY,
    ModelName.GEMINI_4_HYDROGEN.value: Tier.STANDARD,
    ModelName.GEMINI_3_8_FLASH.value: Tier.STANDARD,
    ModelName.GEMINI_3_5_FLASH_LITE.value: Tier.LIGHT,
    ModelName.GROK_4_7.value: Tier.HEAVY,
}



# What a provider's key adds, in the words the Your AI page lists them under.
# Read from the tables each kind of call resolves against, so a provider that
# gains a picture or a transcription model says so here the same day and the
# page never keeps a list of its own.
CAN_WRITE = "writing"
CAN_DRAW = "pictures"
CAN_FILM = "video"
CAN_TRANSCRIBE = "transcripts"
_SPEECH_PROVIDERS = frozenset(speaker.provider for speaker in speech.SPEAKERS)


def _can(provider: Provider) -> list[str]:
    """The kinds of work a key from ``provider`` makes possible, in page order."""
    can = []
    if any(provider in supported for supported in ENGINE_SUPPORTED_PROVIDERS.values()):
        can.append(CAN_WRITE)
    if provider in IMAGE_PROVIDER_ORDER:
        can.append(CAN_DRAW)
    if provider in VIDEO_PROVIDER_ORDER:
        can.append(CAN_FILM)
    if provider in _SPEECH_PROVIDERS:
        can.append(CAN_TRANSCRIBE)
    return can


def _engines_for(provider: Provider) -> list[str]:
    return [e.value for e in Engine if provider in ENGINE_SUPPORTED_PROVIDERS.get(e, frozenset())]


@router.get("/providers/status")
def providers_status(
    user_keys: dict[Provider, str] = Depends(get_user_provider_keys),
    user: User | None = Depends(get_current_user_optional),
    db: Session = Depends(db_session),
) -> dict:
    """Per-provider reachability — the union of the caller's keys and ours.

    ``source`` is the field the UI actually renders, because "reachable" alone
    hides the thing a customer cares about: whose account pays. One of:

    * ``user``         — a key this request supplied via ``X-Provider-*``
    * ``stored``       — this user's saved key, decrypted per run
    * ``env``          — this instance's own env file (desktop, or local dev)
    * ``cloud``        — Duct's hosted key; our account is paying
    * ``subscription`` — the user's own ChatGPT plan, signed in on this desktop
    * ``none``         — nothing; this provider cannot be reached

    ``can`` on each row is what a key from that provider adds (writing,
    pictures, video, transcripts). ``speech`` and ``scheduled`` beside
    ``images`` and ``videos`` are the same kind of answer for the two jobs that
    had none: which provider a transcript would run on, and whether a run
    nobody starts has anything to spend.

    The env/cloud split matters: they are the same config field and completely
    different answers to "who is paying for this run". So does user/stored: only
    a stored key can serve a scheduled run, which is why the tile says which
    one it is rather than collapsing both to "your key".

    ``cloud`` is unreachable on the hosted deployment unless the run is one
    Duct funds deliberately (``allow_server_provider_keys``), so a tile
    reporting it there is reporting a fallback that will not actually happen.

    Never returns a key, a prefix, or a length — only whether one exists.
    """
    cfg = get_configs()
    saved = has_stored_provider_keys(db, user.id if user else None)
    # A key in the env is only a way in where the gate would actually let a run
    # spend it. On the hosted deployment it will not, so reporting the provider
    # as reachable there would be describing a fallback that no longer happens
    # — the tile would read green and every run would still 402.
    server_usable = allow_server_provider_keys()
    # A server-side key means something different depending on where this
    # instance runs, and the difference is the one a customer actually cares
    # about: on a laptop or a self-hosted box it is *their* env file, and on
    # the hosted deployment it is Duct's account paying. "Duct's key" was true
    # in both cases and informative in neither.
    server_source = "env" if (cfg.duct_local or cfg.app_env == "local") else "cloud"

    providers = []
    # What the *media* tools would see for the same provider, which is not
    # always what the tile says: a ChatGPT plan drives the conversation and
    # cannot buy a picture or a clip (agents/engines.resolve_image_run), so
    # the Images and Videos rows resolve that provider as if the plan were not
    # there. Kept beside the tiles rather than inside them because it is not a
    # fact about the provider, it is a fact about one kind of call.
    media_sources: dict[str, str] = {}
    # And what a run nobody starts would see: a saved or server key always, a
    # key this request carries only while the app that sent it stays open
    # (service/lent_keys.py), a plan never. Its own map because a header key
    # outranks a saved one on the tile, and here the saved one is the answer.
    background_sources: dict[str, str] = {}
    for provider in Provider:
        label, description = _PROVIDER_LABELS.get(provider, (provider.value, ""))
        if provider is Provider.OLLAMA:
            # No key to hold, save or forget: the server either offers models
            # that can run an agent or it does not. `configured` says whether
            # the operator offered Ollama at all, so the settings page shows
            # the tile only where it means something.
            from service.ollama import server_url

            ready = ollama_ready()
            providers.append({
                "id": provider.value,
                "label": label,
                "description": description,
                "reachable": ready,
                "source": "instance" if ready else "none",
                "stored": False,
                "key_mismatch": False,
                "keyless": True,
                "configured": bool(server_url()),
                "engines": _engines_for(provider),
                "can": _can(provider),
            })
            media_sources[provider.value] = "none"
            background_sources[provider.value] = "instance" if ready else "none"
            continue
        # Not `bool(...)`: a supplied value that this provider cannot accept
        # is not a key, and calling it one is what made the Anthropic tile
        # green for a stale ChatGPT token.
        supplied = user_keys.get(provider) or ""
        has_user = is_usable_credential(provider, supplied)
        has_stored = provider in saved
        has_server = server_usable and bool(
            getattr(cfg, PROVIDER_CONFIG_ATTR.get(provider, ""), "")
        )
        if has_user and is_plan_credential(provider, user_keys[provider]):
            source = "subscription"
        elif has_user:
            source = "user"
        elif has_stored:
            source = "stored"
        elif has_server:
            source = server_source
        else:
            source = "none"

        if source == "subscription":
            media_sources[provider.value] = (
                "stored" if has_stored else server_source if has_server else "none"
            )
        else:
            media_sources[provider.value] = source
        background_sources[provider.value] = (
            "stored" if has_stored
            else server_source if has_server
            else "user" if source == "user"
            else "none"
        )

        row = {
            "id": provider.value,
            "label": label,
            "description": description,
            "reachable": source != "none",
            "source": source,
            # Distinct from `source`: a header key outranks a saved one, so a
            # provider can be serving from `user` and still have one saved. The
            # settings page needs to know to offer "Forget".
            "stored": has_stored,
            # Something was sent for this provider and it is not a credential
            # it could ever accept. Distinct from `source`, because the user
            # still has to go remove it even when a stored key is serving.
            "key_mismatch": bool(supplied) and not has_user,
            "keyless": False,
            "engines": _engines_for(provider),
            "can": _can(provider),
            # What a picture, a clip or a transcript would spend here: the
            # tile's source, except that a plan is none. The page offers each
            # account as a choice for those jobs, and "connected" alone would
            # offer a ChatGPT plan that cannot draw.
            "media": media_sources[provider.value],
        }
        if source == "subscription":
            # Which ChatGPT plan, and the one model it serves when it serves
            # only one (Free, Go), so the Models page shows what will run
            # rather than a pick the plan refuses.
            plan = plan_type_of(supplied)
            row["plan_type"] = plan
            row["plan_only_model"] = PLAN_ONLY_MODEL.get(plan)
        if provider is Provider.OPENAI_COMPATIBLE:
            row.update(_endpoint_status(supplied if has_user else "", has_stored, db, user))
        providers.append(row)
    settings = get_model_settings(user.id if user else None)
    return {
        "providers": providers,
        # The saved picks, so each row promises the run's own answer.
        "images": _media_status(
            media_sources, preferred_image_model(settings.image_model),
            IMAGE_PROVIDER_ORDER, DEFAULT_IMAGE_MODELS,
        ),
        "videos": _media_status(
            media_sources, preferred_video_model(settings.video_model),
            VIDEO_PROVIDER_ORDER, DEFAULT_VIDEO_MODELS,
        ),
        "speech": _speech_status(media_sources, settings.speech_model),
        "scheduled": _scheduled_status(background_sources, settings.tiers),
        # The desktop shell decides whether it *can* offer "Continue with
        # ChatGPT"; this decides whether it *may*. An undocumented backend
        # needs a switch that does not wait for an app release.
        "chatgpt_auth_enabled": cfg.chatgpt_auth_enabled,
    }


def _endpoint_status(supplied: str, has_stored: bool, db: Session | None, user: User | None) -> dict:
    """What the endpoint card shows about the serving endpoint, never its key.

    A remembered endpoint is decrypted to describe it: the browser holds no
    copy, and "Remembered" with no address would leave the person guessing
    which server it is. Only the address and the model names leave.
    """
    credential = supplied
    if not credential and has_stored and user is not None:
        credential = stored_provider_keys(db, user.id).get(Provider.OPENAI_COMPATIBLE, "")
    endpoint = compatible.unpack(credential)
    return {
        # Whether this instance lets an endpoint sit on a private network, so
        # the card offers LM Studio on localhost only where it would work.
        "private_ok": compatible.private_allowed(),
        "endpoint": None if endpoint is None else {
            "base_url": endpoint.base_url,
            "host": endpoint.host,
            "has_key": bool(endpoint.api_key),
            "models": [{"id": m.id, "context_length": m.context_length} for m in endpoint.models],
        },
    }


def _media_status(media_sources: dict[str, str], wanted, order, defaults) -> dict:
    """Which provider the image (or video) tools would spend, given the sources above.

    Same preference order as ``resolve_image_run`` / ``resolve_video_run`` and
    the same credentials the tiles were just built from, so the Images and
    Videos rows on the settings page and the run agree by construction.
    ``source`` is ``none`` when no capable provider is reachable — the row then
    asks for a key rather than naming a model nothing can run.

    It reads ``media_sources`` rather than the tiles themselves because the two
    disagree for exactly one credential: a ChatGPT plan is a live OpenAI tile
    and no way to draw at all. Reading the tile is what made the Images row
    promise "gpt-image-2.5-flare, on your ChatGPT plan" to a desktop user whose
    every image then came back 401.

    ``wanted`` is the saved pick, with the resolvers' fall-through: a pick
    whose provider has no key resolves to ``order``. The page has to render
    what will actually happen, and "the model you chose, which cannot run" is
    the one answer it must not give.
    """
    if wanted is not None:
        picked = provider_of(wanted).value
        if media_sources.get(picked, "none") != "none":
            return {"provider": picked, "model": wanted.value, "source": media_sources[picked]}

    for provider in order:
        source = media_sources.get(provider.value, "none")
        if source != "none":
            return {"provider": provider.value, "model": defaults[provider].value, "source": source}
    return {"provider": None, "model": None, "source": "none"}


def _speech_status(media_sources: dict[str, str], preferred: str = "") -> dict:
    """Which provider a transcript would run on, by ``speech.choose``'s rule:
    the saved pick (``preferred``, a speaker's model id) when a key of the
    person's own can run it, else the person's own key before one the instance
    lends, whatever the order of the two providers. A ChatGPT plan never
    appears, since no speaker is OpenAI's; ``media_sources`` already reads
    that provider without it."""
    def row(speaker: speech.Speaker, source: str) -> dict:
        return {"provider": speaker.provider.value, "model": speaker.model, "source": source}

    picked = speech.speaker_of(preferred)
    if picked is not None:
        source = media_sources.get(picked.provider.value, "none")
        if source in speech.OWN_KEY_SOURCES:
            return row(picked, source)
    lent = None
    for speaker in speech.SPEAKERS:
        source = media_sources.get(speaker.provider.value, "none")
        if source in speech.OWN_KEY_SOURCES:
            return row(speaker, source)
        if source != "none" and lent is None:
            lent = row(speaker, source)
    return lent or {"provider": None, "model": None, "source": "none"}


def _scheduled_status(background_sources: dict[str, str], tier_map: dict[str, str]) -> dict:
    """What a run nobody starts would spend (``routes/schedule_jobs.py``).

    Saved keys first, then the keys this person's open app lends
    (``service/lent_keys.py``), which last only while the app is open:
    ``while_open`` says the answer is the second kind, because "set up" and
    "set up as long as you leave the window open" are different promises. A
    ChatGPT plan is neither, so ``background_sources`` never holds one.
    """
    always = {name for name, source in background_sources.items() if source not in ("none", "user")}
    lent = {name for name, source in background_sources.items() if source == "user"}
    # Any job on the Standard tier: the ladder depends on the tier, not the job.
    job = next(j for j in Job if JOB_TIER[j] is Tier.STANDARD)
    for reach, while_open in ((always, False), (always | lent, True)):
        reachable = frozenset(provider for provider in Provider if provider.value in reach)
        resolution = resolve_tier_model(job, Engine.V1, tier_map=tier_map, reachable=reachable) if reachable else None
        if resolution is not None:
            model = getattr(resolution.model, "value", str(resolution.model))
            name = getattr(provider_of(model), "value", None)
            return {
                "provider": name,
                "model": model,
                "source": background_sources.get(name or "", "none"),
                "while_open": while_open,
            }
    return {"provider": None, "model": None, "source": "none", "while_open": False}


class StoreProviderKeyRequest(BaseModel):
    """One provider key to remember for this user."""

    model_config = ConfigDict(extra="forbid")

    # Room for an OpenAI-compatible endpoint, which packs an address, a key and
    # a handful of model names into one value.
    api_key: str = Field(min_length=1, max_length=4096)


def _provider_or_404(provider_id: str) -> Provider:
    try:
        return Provider(provider_id.strip().lower())
    except ValueError:
        raise HTTPException(404, f"Unknown provider {provider_id!r}") from None


@router.put("/providers/{provider_id}/key")
def store_provider_key(
    provider_id: str,
    body: StoreProviderKeyRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(db_session),
) -> dict:
    """Remember this user's key for one provider, encrypted at rest.

    The opt-in half of bring-your-own-key. Without it a key lives only in
    ``sessionStorage`` and rides along as a header, which means it is gone on
    refresh and absent entirely from anything that runs without a browser —
    scheduled briefs, memory consolidation. Those are exactly the runs that
    would otherwise fall back to Duct's key, so "remember it" and "your key
    actually funds your runs" are the same feature.

    Encrypted with CREDENTIALS_ENCRYPTION_KEY (``service/credentials.py``),
    decrypted only to be spent, and never returned by any endpoint — including
    this one, which answers with presence and nothing else.
    """
    provider = _provider_or_404(provider_id)
    if provider is Provider.OLLAMA:
        raise HTTPException(422, "Ollama takes no key. Set OLLAMA_BASE_URL on the server to offer one.")
    key = body.api_key.strip()
    if provider is Provider.OPENAI_COMPATIBLE:
        # Judged again here, not trusted from the card: the address is about
        # to be called by every background run this user has.
        endpoint = compatible.unpack(key)
        if endpoint is None:
            raise HTTPException(422, "Connect the endpoint from its card in Settings.")
        try:
            compatible.canonical_base_url(endpoint.base_url, private_ok=compatible.private_allowed())
        except compatible.UnsafeEndpoint as exc:
            raise HTTPException(422, exc.detail) from None
    if not key:
        raise HTTPException(422, "api_key must not be blank")
    if is_subscription_credential(key):
        # A ChatGPT access token is an hour of someone's account, not a key.
        # Storing it would be pointless (it expires) and storing the refresh
        # token it came from would be exactly the credential pooling the plan's
        # terms forbid — which is why the shell never sends that one.
        raise HTTPException(
            422,
            "A ChatGPT sign-in can't be remembered on Duct. It stays in your desktop keychain; "
            "paste an OpenAI API key to fund runs that happen without the app open.",
        )
    save_provider_key(db, user.id, provider, key)
    return {"provider": provider.value, "stored": True}


@router.delete("/providers/{provider_id}/key")
def forget_provider_key(
    provider_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(db_session),
) -> dict:
    """Forget this user's saved key for one provider. Idempotent.

    Deleting the secret, not merely unlinking it — a "removed" key still on
    disk is the version of this feature nobody wants.
    """
    provider = _provider_or_404(provider_id)
    delete_provider_key(db, user.id, provider)
    return {"provider": provider.value, "stored": False}


# ---------------------------------------------------------------------------
# Verify — a real call, or it is not a verification
# ---------------------------------------------------------------------------

# Why a key did not work, in terms the user can act on. The frontend owns the
# sentence for each; this owns the classification.
VERIFY_INVALID_KEY = "invalid_key"
VERIFY_NO_BILLING = "no_billing"
VERIFY_MODEL_ACCESS = "model_access"
VERIFY_RATE_LIMITED = "rate_limited"
VERIFY_UNREACHABLE = "unreachable"
VERIFY_MISSING_KEY = "missing_key"
VERIFY_UNKNOWN = "unknown"
# The same failures on a ChatGPT plan mean different things and need different
# fixes: a 429 is the plan's usage window, not a key limit; a 401 is a sign-in
# that lapsed, not a typo; a refusal is OpenAI changing the rules for third
# parties, and the only answer is an API key.
VERIFY_SUBSCRIPTION_QUOTA = "subscription_quota"
VERIFY_SUBSCRIPTION_REVOKED = "subscription_revoked"
VERIFY_SUBSCRIPTION_BLOCKED = "subscription_blocked"
# An OpenAI-compatible model that answered without calling the tool it was
# handed, or a server that refused tools outright (vLLM without a tool parser).
# Every Duct agent works by calling tools, so this is a model that cannot run one.
VERIFY_NO_TOOLS = "no_tools"

# A fresh OpenAI account has no credit and fails with a 429 whose body says
# `insufficient_quota`; Anthropic says "credit balance is too low". Both
# classify as rate-limited by status alone, and "try again in a moment" is
# the wrong advice for either — the fix is a billing page.
_NO_BILLING_MARKERS = ("insufficient_quota", "credit balance", "billing", "purchase credits", "exceeded your current quota")

_VERIFY_TIMEOUT_SECONDS = 25.0


def _verify_code(exc: BaseException, *, subscription: bool = False) -> str:
    """A code from the VERIFY_* taxonomy above — always a literal, never
    ``exc`` itself. That is load-bearing: this return value is logged
    unredacted a few lines below the call site, and every branch here has to
    stay a hardcoded string for that to be safe."""
    from agents.core.errors import ErrorCode, classify_error

    text = str(exc).lower()
    code = classify_error(exc)
    if subscription:
        if code is ErrorCode.AUTH:
            return VERIFY_SUBSCRIPTION_REVOKED
        if code is ErrorCode.RATE_LIMITED:
            return VERIFY_SUBSCRIPTION_QUOTA
        if code is ErrorCode.PERMISSION or "originator" in text or "plan" in text:
            return VERIFY_SUBSCRIPTION_BLOCKED
    if any(marker in text for marker in _NO_BILLING_MARKERS):
        return VERIFY_NO_BILLING
    if code is ErrorCode.AUTH:
        return VERIFY_INVALID_KEY
    if code in (ErrorCode.PERMISSION, ErrorCode.MODEL_NOT_FOUND):
        return VERIFY_MODEL_ACCESS
    if code in (ErrorCode.RATE_LIMITED, ErrorCode.OVERLOADED):
        return VERIFY_RATE_LIMITED
    if code in (ErrorCode.NETWORK, ErrorCode.TIMEOUT):
        return VERIFY_UNREACHABLE
    return VERIFY_UNKNOWN


@router.post("/providers/{provider_id}/verify")
async def verify_provider_key(
    provider_id: str,
    user_keys: dict[Provider, str] = Depends(get_user_provider_keys),
    # A user, not an optional one: this makes a vendor call with whatever key
    # arrives in the header, and an anonymous caller must not get to relay
    # through us. Onboarding holds a guest token by this step.
    user: User = Depends(get_current_user),
    db: Session = Depends(db_session),
) -> dict:
    """One minimal completion on the provider's cheapest tier model.

    ``/providers/status`` and ``/models/preview`` resolve; neither calls the
    vendor, so neither can tell a pasted key from a working one. Onboarding
    needs the difference: the common failure on a fresh account is not a
    wrong key but an unfunded one, and the user is about to wait three
    minutes for an audit that would end in that error. Cost is a fraction of
    a cent, on the key being verified.

    Never returns the key. Returns ``ok`` with the model and latency, or a
    ``code`` from the taxonomy above plus a short vendor detail.
    """
    import asyncio
    import time

    from agents.core.lc import resolve_chat_model
    from service.provider_keys import stored_provider_keys

    provider = _provider_or_404(provider_id)
    if provider is Provider.OPENAI_COMPATIBLE:
        credential = (user_keys.get(provider) or "").strip() or (
            stored_provider_keys(db, user.id).get(provider) or ""
        ).strip()
        endpoint = compatible.unpack(credential)
        if endpoint is None:
            return {"ok": False, "code": VERIFY_MISSING_KEY, "detail": "No endpoint is connected."}
        return await _check_tool_calling(credential, endpoint.models[0].id)
    if provider is Provider.OLLAMA:
        # Nothing pasted to test: the question is whether the server answers
        # and holds a model that can run an agent. Asked off the event loop,
        # since the server's own client is synchronous.
        from service.ollama import OllamaUnreachable, installed_models, server_url

        url = server_url()
        if not url:
            return {"ok": False, "code": VERIFY_MISSING_KEY, "detail": "No Ollama server is set (OLLAMA_BASE_URL)."}
        try:
            models = await asyncio.to_thread(installed_models, url)
        except OllamaUnreachable:
            return {"ok": False, "code": VERIFY_UNREACHABLE, "detail": "The Ollama server did not answer."}
        if not any(m.calls_tools for m in models):
            return {
                "ok": False,
                "code": VERIFY_MODEL_ACCESS,
                "detail": "No installed model calls tools. Pull one, for example `ollama pull qwen3`.",
            }
        key, model = "", await asyncio.to_thread(default_ollama_model)
    else:
        key = (user_keys.get(provider) or "").strip()
        if not key:
            key = (stored_provider_keys(db, user.id).get(provider) or "").strip()
        if not key:
            return {"ok": False, "code": VERIFY_MISSING_KEY, "detail": "No key supplied for this provider."}

        picked = PROVIDER_TRIPLES.get(provider, {}).get(Tier.LIGHT)
        model = resolve_engine_model(Engine.V1, provider, picked.value if picked else None)

    started = time.monotonic()
    try:
        llm = resolve_chat_model(provider, model, key, temperature=0.0)
        await asyncio.wait_for(llm.ainvoke("Reply with the single word: ok"), timeout=_VERIFY_TIMEOUT_SECONDS)
    except asyncio.TimeoutError:
        return {"ok": False, "code": VERIFY_UNREACHABLE, "model": str(getattr(model, "value", model)), "detail": "The provider did not answer in time."}
    except Exception as exc:  # noqa: BLE001 — every failure is an answer here
        code = _verify_code(exc, subscription=is_plan_credential(provider, key))
        logger.info("verify: %s on %s failed as %s", provider.value, getattr(model, "value", model), code)
        return {
            "ok": False,
            "code": code,
            "model": str(getattr(model, "value", model)),
            # Bounded and vendor-authored; the frontend prints it under its own
            # sentence — but "vendor-authored" cuts both ways: the key being
            # tested is live in scope, and a provider that echoes an invalid
            # key back in its own error text ("Invalid API key: sk-…") would
            # otherwise put it on screen. error_payload's docstring already
            # names this exact failure mode ("once a URL with a key in it").
            # Redact the literal key rather than trust vendor phrasing.
            "detail": str(exc)[:240].replace(key, "[key]") if key else str(exc)[:240],
        }
    return {
        "ok": True,
        "model": str(getattr(model, "value", model)),
        "latency_ms": int((time.monotonic() - started) * 1000),
    }


_TOOL_CHECK_PROMPT = "Call the confirm_connection tool with ok set to true. Do not answer in words."


_CONFIRM_TOOL = {
    "type": "function",
    "function": {
        "name": "confirm_connection",
        "description": "Confirm the connection works.",
        "parameters": {
            "type": "object",
            "properties": {"ok": {"type": "boolean"}},
            "required": ["ok"],
        },
    },
}


async def _check_tool_calling(credential: str, served_id: str) -> dict:
    """One real call that hands the model a tool, and whether it called it.

    A chat that answers is not enough on an endpoint: every Duct agent works
    by calling tools, and plenty of servers serve models that answer in words
    whatever they are handed, or refuse tools until the operator turns a
    parser on. Not forced with ``tool_choice``, which some servers reject: a
    model that needs forcing would not call one mid-run either.
    """
    import asyncio
    import time

    from agents.core.lc import resolve_chat_model

    model = compatible_model_id(served_id)
    started = time.monotonic()
    try:
        llm = resolve_chat_model(Provider.OPENAI_COMPATIBLE, model, credential, temperature=0.0)
        reply = await asyncio.wait_for(
            llm.bind_tools([_CONFIRM_TOOL]).ainvoke(_TOOL_CHECK_PROMPT),
            timeout=_VERIFY_TIMEOUT_SECONDS,
        )
    except asyncio.TimeoutError:
        return {"ok": False, "code": VERIFY_UNREACHABLE, "model": served_id, "detail": "The model did not answer in time."}
    except Exception as exc:  # noqa: BLE001 — every failure is an answer here
        text = str(exc)
        endpoint = compatible.unpack(credential)
        secret = endpoint.api_key if endpoint else ""
        code = VERIFY_NO_TOOLS if "tool" in text.lower() and "400" in text else _verify_code(exc)
        logger.info("verify: openai_compatible %s failed as %s", served_id, code)
        detail = text[:240].replace(secret, "[key]") if secret else text[:240]
        return {"ok": False, "code": code, "model": served_id, "detail": detail}
    if not getattr(reply, "tool_calls", None):
        return {
            "ok": False,
            "code": VERIFY_NO_TOOLS,
            "model": served_id,
            "detail": "It answered in words instead of calling the tool it was given.",
        }
    return {"ok": True, "model": served_id, "latency_ms": int((time.monotonic() - started) * 1000)}


class ProbeEndpointRequest(BaseModel):
    """An endpoint being connected, before anything is saved."""

    model_config = ConfigDict(extra="forbid")

    base_url: str = Field(min_length=1, max_length=512)
    api_key: str = Field(default="", max_length=1024)
    #: When set, also check that this model calls a tool.
    model: str = Field(default="", max_length=256)


# Each probe calls an address the caller typed, so it is held well under what
# connecting one endpoint needs (a listing and a check or two per attempt).
_PROBES_PER_USER = RateLimit(limit=30, window_seconds=600.0)


@router.post("/providers/openai_compatible/probe")
async def probe_endpoint(
    body: ProbeEndpointRequest,
    user: User = Depends(get_current_user),
) -> dict:
    """What the server at an address offers, and optionally whether one of its
    models can run an agent.

    The connect dialog's one call. Nothing is stored: the card packs what
    comes back into the credential and saves it the way any key is saved.
    Signed in, and rate limited, because it makes a request to an address
    the caller chose; off a private network that address must be public and
    https (``service/compatible.py``).
    """
    import asyncio

    _PROBES_PER_USER.enforce(str(user.id), "Too many connection attempts. Try again in a few minutes.")
    private_ok = compatible.private_allowed()
    try:
        base_url = compatible.canonical_base_url(body.base_url, private_ok=private_ok)
    except compatible.UnsafeEndpoint as exc:
        return {"ok": False, "code": compatible.CODE_REFUSED, "detail": exc.detail}
    api_key = body.api_key.strip()
    try:
        models = await asyncio.to_thread(compatible.discover, base_url, api_key, private_ok=private_ok)
    except compatible.EndpointError as exc:
        return {"ok": False, "code": exc.code, "base_url": base_url, "detail": exc.detail}

    answer: dict = {
        "ok": True,
        "base_url": base_url,
        "models": [{"id": m.id, "context_length": m.context_length} for m in models],
    }
    wanted = body.model.strip()
    if wanted:
        picked = next((m for m in models if m.id == wanted), None)
        if picked is None:
            answer["check"] = {"ok": False, "code": VERIFY_MODEL_ACCESS, "model": wanted, "detail": "The server doesn't list that model."}
        else:
            credential = compatible.pack(compatible.Endpoint(base_url, api_key, (picked,)))
            answer["check"] = await _check_tool_calling(credential, picked.id)
    return answer


@router.get("/models/catalogue")
def get_models_catalogue(
    user_keys: dict[Provider, str] = Depends(get_user_provider_keys),
    user: User | None = Depends(get_current_user_optional),
    db: Session = Depends(db_session),
) -> dict:
    """The catalogue, plus the models of the caller's own endpoint if they
    connected one, from the header first and their remembered one after."""
    credential = user_keys.get(Provider.OPENAI_COMPATIBLE) or ""
    if not credential and user is not None:
        credential = stored_provider_keys(db, user.id).get(Provider.OPENAI_COMPATIBLE, "")
    return models_catalogue(endpoint=compatible.unpack(credential))


# A speaker's model is open when it is one Duct also runs on the person's
# computer under an open licence: that licence, read from the maker's own
# repository (``agents/local_facts.py``), is the only one a feed gives for it.
_OPEN_UPSTREAMS = frozenset(row["upstream"] for row in LOCAL_FACTS.values() if row["open"])


def _listed_label(model_id: str, facts: dict[str, dict]) -> str:
    """The feed's name for a model, else its label (``MODEL_LABELS``, which
    takes the same feed's names), else its id."""
    return (facts.get(model_id) or {}).get("name") or MODEL_LABELS.get(model_id, model_id)


def _id_read_aloud(model_id: str) -> str:
    """A name for a model no feed lists yet, computed from its id and never
    typed: any "vendor/" dropped, each word capitalised, a version token kept
    as written (``grok-voice-transcribe-2.0`` reads "Grok Voice Transcribe
    2.0"). It is the id read aloud and nothing more, used only until a feed
    lists the model and its own name takes over."""
    words = model_id.rsplit("/", 1)[-1].split("-")
    return " ".join(
        word if any(char.isdigit() for char in word) else titleize(word) for word in words if word
    )


def _image_facts(model_id: str) -> dict:
    """What the feeds say of a picture model, in the catalogue's keys. A model
    they do not list yet has every fact unknown (``None``, no sizes), so the
    page shows less about it rather than a guess."""
    row = IMAGE_FACTS.get(model_id) or {}
    price = row.get("price")
    return {
        "name": row.get("name"),
        "sizes": list(row.get("sizes") or ()),
        "references": (
            None if row.get("references_max") is None
            else {"min": row["references_min"], "max": row["references_max"]}
        ),
        "transparent": row.get("transparent"),
        "vector": row.get("vector"),
        "price": dict(price) if price else None,
        "open": row.get("open"),
        "retired": row.get("retired"),
    }


def _video_facts(model_id: str) -> dict:
    """The same for a video model: the unit its price is counted in and no
    rate, since a clip's cost moves with its length, size and sound."""
    row = VIDEO_FACTS.get(model_id) or {}
    return {name: row.get(name) for name in ("name", "open", "retired", "price_unit")}


def models_catalogue(endpoint: compatible.Endpoint | None = None) -> dict:
    """Every model the tier pickers may offer, plus the defaults and the job map.

    The job map ships so the settings page can render "what runs on each tier"
    without a second round trip and without a copy of ``JOB_TIER`` in
    JavaScript that would silently stop matching.

    What the page says *about* a picture, video, transcript or on-computer
    model (its name, sizes, price, licence) is read from the generated facts
    (``agents/media_facts.py``, ``agents/local_facts.py``) and never typed
    here: what no feed holds is ``None``, and the page leaves it out.
    """
    models = []
    for model in ModelName:
        provider = provider_of(model)
        if provider is None:
            continue
        models.append({
            "id": model.value,
            "label": MODEL_LABELS.get(model.value, model.value),
            "provider": provider.value,
            "tier_hint": (_MODEL_TIER_HINT.get(model.value) or Tier.STANDARD).value,
            "engines": _engines_for(provider),
        })
    # The instance's Ollama server lists its own: whatever is pulled there and
    # calls tools, read from the server, so `ollama pull` is how a model joins
    # the picker. A model that cannot call tools could not run any Duct agent.
    from service.ollama import tool_models

    for local in tool_models():
        models.append({
            "id": ollama_model_id(local.tag),
            "label": f"{local.tag} · {local.parameter_size}" if local.parameter_size else local.tag,
            "provider": Provider.OLLAMA.value,
            "tier_hint": Tier.STANDARD.value,
            "engines": _engines_for(Provider.OLLAMA),
        })
    # The models the caller chose on their own endpoint, and only those: a
    # host like Together lists hundreds, and the picker is for choosing among
    # the ones they meant to use.
    for chosen in endpoint.models if endpoint else ():
        models.append({
            "id": compatible_model_id(chosen.id),
            "label": chosen.id,
            "provider": Provider.OPENAI_COMPATIBLE.value,
            "tier_hint": Tier.STANDARD.value,
            "engines": _engines_for(Provider.OPENAI_COMPATIBLE),
        })

    return {
        "models": models,
        "tiers": [
            {
                "id": tier.value,
                "default_model": DEFAULT_TIER_MODELS[tier].value,
                "jobs": [job.value for job, assigned in JOB_TIER.items() if assigned is tier],
            }
            for tier in TIER_ORDER
        ],
        "provider_triples": {
            provider.value: {tier.value: model.value for tier, model in triple.items()}
            for provider, triple in PROVIDER_TRIPLES.items()
        },
        "jobs": [{"id": job.value, "tier": JOB_TIER[job].value} for job in Job],
        # Image models are not tier picks — a run takes its provider's default
        # — but the page lists them so "which providers can draw" is read
        # from the same source as everything else on it.
        "image_models": [
            {
                "id": model.value,
                "label": _listed_label(model.value, IMAGE_FACTS),
                "provider": provider_of(model).value,
                "default": DEFAULT_IMAGE_MODELS.get(provider_of(model)) is model,
                **_image_facts(model.value),
            }
            for model in ImageModel
        ],
        "image_provider_order": [provider.value for provider in IMAGE_PROVIDER_ORDER],
        "video_models": [
            {
                "id": model.value,
                "label": _listed_label(model.value, VIDEO_FACTS),
                "provider": provider_of(model).value,
                "default": DEFAULT_VIDEO_MODELS.get(provider_of(model)) is model,
                **_video_facts(model.value),
            }
            for model in VideoModel
        ],
        "video_provider_order": [provider.value for provider in VIDEO_PROVIDER_ORDER],
        # Best first, as a transcript picks them (``speech.choose``). ``label``
        # is the account the model runs on; ``name`` is the model: the feed's
        # name for it, else its id read aloud, never the account's.
        "speech_models": [
            {
                "id": speaker.model,
                "provider": speaker.provider.value,
                "label": speaker.label,
                "name": (SPEECH_FACTS.get(speaker.model) or {}).get("name") or _id_read_aloud(speaker.model),
                "usd_per_hour": speaker.usd_per_hour,
                "measured": speaker.measured,
                "open": speaker.model in _OPEN_UPSTREAMS,
            }
            for speaker in speech.SPEAKERS
        ],
        # The models the desktop app runs on the person's own computer. The
        # app downloads ``files`` and holds each to its hash, so the addresses
        # ship from here and are pinned to one ``revision``.
        "local_models": [
            {
                "id": model_id,
                "job": row["job"],
                "name": row["name"],
                "maker": row["maker"],
                "maker_name": row["maker_name"],
                "licence": row["licence"],
                "open": row["open"],
                "languages": list(row["languages"]),
                "language_count": len(row["languages"]),
                "bytes": row["bytes"],
                "revision": row["revision"],
                "engine": row["engine"],
                "files": [dict(entry) for entry in row["files"]],
            }
            for model_id, row in LOCAL_FACTS.items()
        ],
    }


class TierPreviewRequest(BaseModel):
    """The three picks, plus the engine they would run on."""

    model_config = ConfigDict(extra="ignore")

    tiers: dict[str, str] = Field(default_factory=dict)
    engine: str = ""


@router.post("/models/preview")
def models_preview(
    body: TierPreviewRequest,
    user_keys: dict[Provider, str] = Depends(get_user_provider_keys),
    user: User | None = Depends(get_current_user_optional),
    db: Session = Depends(db_session),
) -> dict:
    """What each tier would actually run, resolved by the code that will run it.

    The settings page needs to print a sentence like "Light jobs run on Claude
    Sonnet 5.5 until you add an OpenAI key". That sentence is a promise, and a
    promise computed in JavaScript from a list of which keys the browser
    happens to hold is a promise that drifts the first time the resolver gains
    a rule. So the browser sends its draft map and renders whatever comes back
    — ``resolve_tier_model`` is the single author of the claim.

    Called on every change to an unsaved draft, so it stays a pure read: it
    resolves, it does not persist.
    """
    cfg = get_configs()
    # Same gate as providers_status, and for the same reason: this endpoint's
    # output is a promise ("Light jobs run on X"), and a promise that counts a
    # server key the resolver would refuse to spend is a promise that breaks on
    # the first run.
    server_usable = allow_server_provider_keys()
    stored = has_stored_provider_keys(db, user.id if user else None)
    reachable = {
        provider
        for provider in Provider
        if provider is not Provider.OLLAMA
        and (
            is_usable_credential(provider, user_keys.get(provider) or "")
            or provider in stored
            or (server_usable and getattr(cfg, PROVIDER_CONFIG_ATTR.get(provider, ""), ""))
        )
    }
    # The same rule resolve_job_run applies: offered by the instance, no key.
    if ollama_ready():
        reachable.add(Provider.OLLAMA)
    reachable = frozenset(reachable)

    try:
        engine = Engine(body.engine) if body.engine else Engine.V1
    except ValueError:
        engine = Engine.V1

    # One representative job per tier — every job on a tier resolves
    # identically, since the ladder depends on the tier and not the job.
    representative = {tier: next((j for j in Job if JOB_TIER[j] is tier), None) for tier in TIER_ORDER}

    rows = []
    for tier in TIER_ORDER:
        job = representative[tier]
        picked = str(body.tiers.get(tier.value) or DEFAULT_TIER_MODELS[tier].value).strip()
        picked_provider = provider_of(picked)
        resolution = (
            resolve_tier_model(job, engine, tier_map=body.tiers, reachable=reachable)
            if job is not None
            else None
        )

        row = {
            "id": tier.value,
            "model": picked,
            "provider": getattr(picked_provider, "value", None),
            "runnable": bool(resolution and not resolution.degraded),
            "serves": None,
            "reason": None,
        }
        if resolution is None:
            # Nothing below it can run either — the run would fail at the door.
            row["reason"] = (
                SKIP_ENGINE
                if picked_provider not in ENGINE_SUPPORTED_PROVIDERS.get(engine, frozenset())
                else SKIP_NO_CREDENTIAL
            )
        elif resolution.degraded:
            row["reason"] = next(
                (reason for skipped_tier, reason in resolution.skipped if skipped_tier is tier),
                SKIP_NO_CREDENTIAL,
            )
            # `tier` is None when the ladder ran out and the engine's own
            # default caught it — the stock case for Content Studio, whose
            # harness cannot run the Google triple this install ships with.
            row["serves"] = {
                "tier": resolution.tier.value if resolution.tier else None,
                "model": getattr(resolution.model, "value", str(resolution.model)),
                "engine_default": resolution.engine_default,
            }
        rows.append(row)

    return {"engine": engine.value, "tiers": rows}
