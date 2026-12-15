"""LangChain adapter — model transport and stream translation for V1 runners.

Two harness-shaped pieces every V1 runner needs, in one place because there are
now two runners (audit, insights) that need them. Both started life inside
``agents/audit/v1/runner.py``; a third copy is how the twenty-three private
``_utcnow()`` definitions started, so they moved here on the second consumer
rather than the third.

What lives here and what does not:

* ``resolve_chat_model`` is the LangChain half of the **model transport** port
  (``agents/core/ports``). Named ``resolve_chat_model``, not ``resolve_model``,
  because ``agents/models.py`` already owns that name for a different job
  (string → ``ModelName``).
* ``stream_agent`` is the LangChain half of the **events out** port: it drives
  a compiled LangGraph agent and translates its stream into Duct's ``AgentEvent``
  vocabulary, so the frontend cannot tell which harness served a run.
* ``interrupt_pause`` is the LangGraph half of the **human-in-the-loop** port:
  a tool calls it, the thread parks in its checkpoint, and ``stream_agent``
  surfaces the pause as the SSE event the UI already renders. The resume is a
  ``Command`` driven back through ``stream_agent`` by the runner's chat loop.

Everything agent-specific stays in the runner — what the prompt says, which
tools are bound, what an artifact payload means. This module knows only how to
talk to LangChain.

Three runners use it now (audit, insights, content). A V1 runner never talks to
``init_chat_model`` or drives ``astream`` itself. Also here:

* ``build_ask_user_tool``, the LangChain half of the human-in-the-loop port.
* ``structured_output`` for a one-shot typed answer, never
  ``with_structured_output``: it asks Claude for its own JSON-schema output,
  since the integration's default forces a tool call that Fable 5.1 refuses.
* ``compact_thread``, the one emergency compaction on a real ``context_window``
  overflow: LangChain's ``SummarizationMiddleware`` forced by a one-message
  trigger, keeping the last ``COMPACT_KEEP_TOKENS``, written back as the tools
  node so the graph's next step is the request that failed; deepagents' own
  summarisation event is cleared in the same write. Both summarisers put the
  summary text on ``context_compacted``, which the recorder stores as an
  ``EventKind.COMPACTED`` row. deepagents summarises inside the ``model`` node,
  so ``is_summarization_call`` and ``compaction_summary`` read the
  ``lc_source: summarization`` tag rather than a node name.
* ``billed``: who pays for the calls the stream does not show (a sub-agent's, a
  one-shot call before or after a turn). ``UsageTracker`` reads the rest.
  ``aside`` is the config for a call the harness itself makes inside a turn
  (the answer check's grader): kept off the chat, billed once under its own
  scope.
* ``RefusalMiddleware``: a reply whose stop reason says the model declined
  fails the turn as ``ErrorCode.REFUSED``. ``AnswerCheckMiddleware``: the
  canvas agent's finished job is graded once before its turn ends
  (``agents/core/answer_check.py`` holds what is asked and why).
* The image middleware. Whether a model reads images is ``MODEL_SEES_IMAGES``
  (``agents/models.py``), per model, never per provider. Anthropic takes image
  blocks inside a tool result; the OpenAI chat API refuses them, so
  ``ToolImagesInUserTurnMiddleware`` moves them into a user message.
  ``SeenImagePruneMiddleware`` swaps the base64 for a note after the call that
  looked at it, because the Postgres saver writes the whole ``messages``
  channel per superstep and a picture left in state would be copied into every
  later checkpoint.
"""

from __future__ import annotations

import asyncio
import json
import logging
import random
import re
import time
from collections.abc import Awaitable, Callable, Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from typing import Any, Protocol
from uuid import UUID

from langchain.agents.middleware import AgentMiddleware, SummarizationMiddleware, hook_config
from langchain.chat_models import init_chat_model
from langchain_anthropic import ChatAnthropic
from langchain_anthropic.middleware import AnthropicPromptCachingMiddleware
from langchain_core.callbacks import AsyncCallbackHandler
from langchain_core.language_models.fake_chat_models import FakeListChatModel
from langchain_core.messages import AIMessage, HumanMessage, SystemMessage, ToolMessage
from langchain_core.runnables import ensure_config
from langchain_core.tools import StructuredTool
from langchain_core.tracers.context import register_configure_hook
from langgraph.config import get_stream_writer
from langgraph.constants import TAG_NOSTREAM
from langgraph.errors import GraphBubbleUp
from langgraph.types import Command, interrupt
from pydantic import BaseModel, Field

from agents.core import answer_check
from agents.core.codex import build_codex_chat, is_subscription_credential
from agents.core.decisions import read_decision_notice, take_decision_notice, take_waiting_changes
from agents.core.errors import ErrorCode, ModelRefused, classify_error, is_retryable, retry_after_seconds
from agents.core.quota import note_exhausted
from agents.core.refusal import refusal_of
from agents.core.events import AgentEvent, StepStatus
from agents.core.session import (
    take_client_id,
    ANSWERED_CARD,
    ASK_USER_TIMEOUT,
    BaseAgentSession,
    PauseFn,
    make_future_pause,
    WROTE_INSTEAD_NOTE,
    wrote_instead,
)
from agents.core.stream import DuctArtifactStreamParser
from agents.core.telemetry import OP_INVOKE_AGENT, model_span
from agents.models import (
    cost_usd,
    published_window_for,
    thread_budget_for,
    GATEWAY_BASE_URL,
    ModelName,
    Provider,
    binds_thinking_to_conversation,
    compatible_model_id,
    compatible_served_id,
    get_api_key_kwargs,
    is_compatible_model,
    is_ollama_model,
    langchain_provider,
    model_is_blind,
    ollama_model_id,
    ollama_tag,
    takes_temperature,
)
from agents.thinking import thinking_kwargs

logger = logging.getLogger(__name__)

# Cap on clarifying questions in one AskUserQuestion call. Matches the V3
# runners, so a user sees the same maximum whichever engine served the run.
MAX_QUESTIONS = 3


# ---------------------------------------------------------------------------
# Human-in-the-loop — the LangChain half of the AskUser port
# ---------------------------------------------------------------------------

class AskUserArgs(BaseModel):
    """Arguments for the AskUserQuestion tool."""

    questions: list[dict] = Field(
        description=(
            "Clarifying questions for the user. Each item: "
            '{"question": str, "header": str, "options": [{"label": str, "description": str}], '
            '"multiSelect": bool}. The options are drawn as a list of rows the '
            "person picks from, so write them to scan: `label` is the choice itself "
            "in two to five words; `description` is optional, one clause under "
            "twelve words saying what sets this option apart, never the label again "
            "and never the argument for it. An 'Other' row with free text is added "
            "for you; do not write one."
        )
    )


async def interrupt_pause(event: str, payload: dict, *, timeout: float | None = None) -> dict:
    """The checkpointed ``PauseFn``: park the thread on a LangGraph interrupt.

    The payload carries the SSE event name so ``stream_agent`` can emit it
    verbatim when the interrupt surfaces — the tool that paused does not emit
    anything itself. The run resumes when the runner streams a
    ``Command(resume={interrupt_id: answer})`` on the same thread, and the answer
    becomes this call's return value.

    Two properties of ``interrupt()`` matter to callers. It needs a checkpointer,
    so a binder must only hand this out for an agent that has one. And the task
    that paused re-runs from its start on resume, so whatever a tool does before
    calling this happens twice — keep it to idempotent reads. ``timeout`` is
    ignored: a checkpointed pause waits as long as the thread exists.
    """
    del timeout  # the whole point: no clock on a parked thread
    # A plain string, not the AgentEvent member: the checkpointer serialises
    # the payload with msgpack and warns on (soon refuses) an unregistered type.
    card = {"event": str(event), **payload}
    answer = interrupt(card)
    # Another card's answer: this re-run reached a pause the person never saw
    # before the one they answered. Ask this one, as a pause of its own (the
    # next interrupt in the task). A message typed instead passes any card.
    while isinstance(answer, dict) and answer.get(ANSWERED_CARD) not in (None, str(event)) and not wrote_instead(answer):
        answer = interrupt(card)
    if not isinstance(answer, dict):
        return {}
    return {k: v for k, v in answer.items() if k != ANSWERED_CARD}


def bind_tool_lc(coroutine: Any, *, name: str, description: str, args_schema: type) -> StructuredTool:
    """One async function as a LangChain tool. The binder a domain module
    reaches for instead of importing the framework itself: the content
    runner's ``research_trends`` is a closure over the run, and the only
    framework-shaped thing about it is this call."""
    return StructuredTool.from_function(
        coroutine=coroutine, name=name, description=description, args_schema=args_schema
    )


def build_ask_user_tool(
    session: BaseAgentSession,
    session_id: str,
    emit: Callable,
    *,
    pause: PauseFn | None = None,
    log_prefix: str = "agent-v1",
    timeout: float = ASK_USER_TIMEOUT,
    description: str = (
        "Ask the user up to 3 clarifying questions when their answer would "
        "materially change your conclusions. Use sparingly and early; never ask "
        "about information already provided."
    ),
) -> StructuredTool:
    """AskUserQuestion as a LangChain tool, parked on the pause port.

    The tool call blocks until the user answers, which is what keeps the agent
    loop paused — the same behaviour V3 gets from its ``can_use_tool`` hook.
    ``pause`` defaults to the in-process Future bridge (right for an agent with
    no checkpointer, like audit v1); a runner with durable threads passes
    ``interrupt_pause`` so the question outlives the process that asked it.
    """
    pause = pause or make_future_pause(
        session, session_id, emit, timeout=timeout, log_prefix=log_prefix
    )

    async def ask_user_question(questions: list[dict]) -> str:
        answers = await pause(
            AgentEvent.QUESTIONS_REQUIRED,
            {"questions": questions[:MAX_QUESTIONS]},
            timeout=timeout,
        )
        if wrote_instead(answers):
            return WROTE_INSTEAD_NOTE
        if not answers:
            return (
                "The user did not answer in time. Continue using the information "
                "you already have; do not ask again."
            )
        said = "\n".join(f"{k}: {v}" for k, v in answers.items())
        # "Shall I apply it?" answered yes has applied nothing. The model has
        # to read that beside the yes, or it reports a change nobody made.
        waiting = await take_waiting_changes(session)
        return f"{said}\n\n{waiting}".rstrip() if waiting else said

    return StructuredTool.from_function(
        coroutine=ask_user_question,
        name="AskUserQuestion",
        description=description,
        args_schema=AskUserArgs,
    )


# ---------------------------------------------------------------------------
# Model transport
# ---------------------------------------------------------------------------

def default_base_url(provider: Provider) -> str:
    """Installation-level endpoint override for gateway providers.

    Read here rather than threaded through every route because it is an
    install-wide setting, not a per-request one — and because agents/models.py
    stays a config-free leaf module. Direct vendors never consult it.
    """
    from config import get_configs
    if provider is Provider.OLLAMA:
        return get_configs().ollama_base_url or ""
    if provider not in GATEWAY_BASE_URL:
        return ""
    return getattr(get_configs(), "openrouter_base_url", "") or ""


def _ollama_context_length(model: ModelName | str) -> int:
    """The context Duct asks Ollama to load for this model, and budgets in.

    The configured length (``OLLAMA_CONTEXT_LENGTH``), held to the length the
    model was trained on when the server says what that is.
    """
    from config import get_configs
    from service.ollama import model_or_none

    wanted = get_configs().ollama_context_length
    info = model_or_none(ollama_tag(model))
    trained = info.context_length if info is not None else 0
    return min(wanted, trained) if trained else wanted


def duct_window(model: ModelName | str) -> int:
    """The window Duct budgets this model's threads in."""
    if is_ollama_model(model):
        return _ollama_context_length(model)
    if is_compatible_model(model):
        from service.compatible import window_for

        return window_for(str(getattr(model, "value", model)))
    return thread_budget_for(model)


def model_window(model: ModelName | str) -> int | None:
    """The window the model itself has, for the gauge to name beside Duct's
    budget. A local or self-hosted model's is the one Duct already reads off
    the server; a hosted one's is the provider's published figure."""
    if is_ollama_model(model) or is_compatible_model(model):
        return duct_window(model)
    return published_window_for(model)


def _ollama_kwargs(model: ModelName | str, thinking: str) -> dict:
    """What ChatOllama needs that no other provider's class takes.

    ``num_ctx`` is the one that matters. Without it Ollama loads the model at
    its own default, 4,096 tokens on a machine without a large GPU, and drops
    what does not fit, Duct's system prompt and tool schemas included, without
    an error: the run just goes wrong. ``reasoning`` keeps a thinking model's
    reasoning out of its answer (it arrives as ``reasoning_content``, which the
    stream already shows as thinking); sent only to a model the server says
    thinks, because Ollama refuses it from one that cannot. A "quick" run asks
    for none, the way the other providers' dials go to their lowest rung.
    """
    from service.ollama import model_or_none

    kwargs: dict[str, Any] = {"num_ctx": _ollama_context_length(model)}
    info = model_or_none(ollama_tag(model))
    if info is not None and info.thinks:
        kwargs["reasoning"] = thinking != "quick"
    return kwargs


def _thinking_kwargs_for(provider: Provider, model, thinking: str) -> dict:
    """``thinking_kwargs`` translated into what this provider's class accepts.

    ``agents/thinking.py`` is deliberately provider-blind: it answers "what does
    this *model* call this rung" and emits LangChain's standard
    ``reasoning_effort``. That kwarg is standard across ChatAnthropic, ChatOpenAI
    and ChatGoogleGenerativeAI — but **not** ChatOpenRouter, which takes
    OpenRouter's unified ``reasoning={"effort": …}`` object instead.

    The failure mode this exists to prevent is silent: ChatOpenRouter accepts an
    unknown kwarg, warns, and forwards it inside ``model_kwargs``, so a mistyped
    dial reaches the API as a junk top-level field and the run appears to work
    at whatever depth the model defaulted to. Translating at the transport
    boundary — where the provider is known — keeps thinking.py from growing a
    provider axis it has no reason to have.
    """
    kwargs = thinking_kwargs(model, thinking)
    effort = kwargs.pop("reasoning_effort", None)
    if effort and provider is Provider.OPENROUTER:
        kwargs["reasoning"] = {"effort": effort}
    elif effort:
        kwargs["reasoning_effort"] = effort
    if provider is Provider.ANTHROPIC and binds_thinking_to_conversation(model):
        kwargs.update(_bound_thinking_kwargs(summarized=bool(effort)))
    return kwargs


# The Anthropic beta that lets a request say what to do with a thinking block
# whose conversation has changed since it was produced.
THINKING_BINDING_BETA = "thinking-binding-controls-2026-08-01"


def _bound_thinking_kwargs(*, summarized: bool) -> dict:
    """Drop a stale thinking block rather than refuse the request.

    On a model that binds each thinking block to the conversation before it
    (``agents/models.CLAUDE_BOUND_THINKING``), replaying one after an earlier
    turn changed is a 400 on accounts created on or after 2026-08-31, and the
    harness changes earlier turns on purpose — ``ClearToolUsesEdit`` prunes old
    tool results, ``SeenImagePruneMiddleware`` swaps an image for a note, and
    compaction rewrites the thread. ``drop_block`` makes the API drop the
    first stale block and every one after it instead: the turn loses that
    reasoning and the run carries on. Older accounts are opted into the same
    check by it, which costs them the same reasoning after an edit and buys
    one behaviour for every customer rather than a 400 that depends on when
    their account was opened.

    Setting ``thinking`` explicitly switches off langchain-anthropic's own
    default of ``{"type": "adaptive", "display": "summarized"}`` when an effort
    is set, so ``summarized`` restates that default: the reasoning pane shows
    a summary exactly when it did before.
    """
    config: dict[str, Any] = {
        "type": "adaptive",
        "block_binding": {"prefix_mismatch_behavior": "drop_block"},
    }
    if summarized:
        config["display"] = "summarized"
    return {"thinking": config, "betas": [THINKING_BINDING_BETA]}


def resolve_chat_model(
    provider: Provider,
    model: ModelName | str,
    api_key: str,
    temperature: float | None = 1.0,
    *,
    base_url: str = "",
    thinking: str = "",
    cache_key: str = "",
):
    """Any LangChain-supported provider — this is the point of the migration.

    ``model`` may be a plain string: OpenRouter slugs are passed through
    un-enumerated (see ``agents/engines.resolve_engine_model``). ``base_url`` is
    only consulted by gateway providers.

    ``thinking`` is a *Duct* level ("quick" … "exhaustive"), not a provider
    value. It resolves through agents/thinking.py to whatever this model calls
    that rung, and contributes nothing when the model has no such dial — which
    is why it is safe to pass unconditionally from every call site.

    ``cache_key`` is the thread the calls belong to. OpenAI routes a request
    carrying ``prompt_cache_key`` to the machine holding that prefix, so a
    tool loop's ten calls on the same conversation hit the cache instead of
    landing on ten machines and rebuilding it. It contributes nothing on the
    other providers: Gemini caches implicitly, and Anthropic caches only a
    request that asks for it, which is a middleware's job, not the
    transport's (``prompt_caching_middleware``).

    ``temperature`` is dropped for a model that refuses one while it reasons
    (``agents/models.takes_temperature``), so a caller asking for 0 on a
    verify call or a memory pass does not need to know which models those are.
    """
    cache = _cache_kwargs(provider, cache_key)
    if not takes_temperature(model):
        temperature = None
    # A ChatGPT access token is not an API key and does not go to the public
    # API: the credential's own shape sends it to the Codex backend. Decided
    # here, at the one seam every run passes through, so no runner knows.
    if provider is Provider.OPENAI and is_subscription_credential(api_key):
        llm = build_codex_chat(
            model,
            api_key=api_key,
            temperature=temperature,
            **_thinking_kwargs_for(provider, model, thinking),
            **cache,
            **_retry_kwargs(provider),
        )
    elif provider is Provider.OPENAI_COMPATIBLE:
        return _compatible_chat(model, api_key, temperature)
    elif provider is Provider.OLLAMA:
        # Ollama knows the model by its tag, not by Duct's namespaced id.
        llm = init_chat_model(
            model=ollama_tag(model),
            model_provider=langchain_provider(provider),
            temperature=temperature,
            **_ollama_kwargs(model, thinking),
            **get_api_key_kwargs(provider, api_key, base_url=base_url or default_base_url(provider)),
        )
    else:
        llm = init_chat_model(
            model=getattr(model, "value", model),
            model_provider=langchain_provider(provider),
            temperature=temperature,
            **_thinking_kwargs_for(provider, model, thinking),
            **cache,
            **_retry_kwargs(provider),
            **get_api_key_kwargs(provider, api_key, base_url=base_url or default_base_url(provider)),
        )
        llm = _bound_reply(llm, provider)
    return _within_ducts_window(llm, model)


# Marks a chat model as the user's own endpoint for readers that hold only the
# model object (``structured_output``): it is a ChatOpenAI like OpenAI's own.
DUCT_PROVIDER_METADATA = "duct_provider"


def _compatible_chat(model: ModelName | str, credential: str, temperature: float | None) -> Any:
    """ChatOpenAI at the user's own endpoint, on one of the models they chose.

    The credential carries the address, the key and the chosen models with
    their context lengths, so nothing here asks the server anything. A model
    id that is not one of theirs (a run that resolved here with no tier
    naming this provider) takes the first they chose. No thinking dial and no
    cache key: neither is part of the shape every server accepts, and an
    unknown field is a 400 on some of them. Off a private network every
    request is held to a public address (``guarded_http_clients``).
    """
    from service import compatible

    endpoint = compatible.unpack(credential)
    if endpoint is None:
        raise ValueError("That isn't an OpenAI-compatible endpoint Duct can read. Connect it again in Settings.")
    served = compatible_served_id(model) if is_compatible_model(model) else endpoint.models[0].id
    known = endpoint.model(served)
    window = known.window if known else compatible.DEFAULT_CONTEXT_LENGTH
    model_id = compatible_model_id(served)
    compatible.remember_window(model_id, window)
    llm = init_chat_model(
        model=served,
        model_provider=langchain_provider(Provider.OPENAI_COMPATIBLE),
        temperature=temperature,
        stream_usage=True,
        metadata={DUCT_PROVIDER_METADATA: Provider.OPENAI_COMPATIBLE.value},
        **_retry_kwargs(Provider.OPENAI_COMPATIBLE),
        **get_api_key_kwargs(Provider.OPENAI_COMPATIBLE, endpoint.api_key, base_url=endpoint.base_url),
        **compatible.guarded_http_clients(private_ok=compatible.private_allowed()),
    )
    return _within_ducts_window(llm, model_id)


def _within_ducts_window(llm: Any, model: ModelName | str) -> Any:
    """The model's profile says the window Duct budgets, not the one published.

    deepagents sizes its summariser from `model.profile["max_input_tokens"]`:
    the trigger is 0.85 of it. The integrations publish the vendor's figure —
    a million tokens on Opus 5.5 and Sonnet 5.5 — while Duct budgets those
    threads at 200k (THREAD_BUDGET, for the reason given there: every turn
    re-sends the whole thread), so the summariser was set to fire at ~850k,
    past the point where a run had already failed on cost or on the budget's
    own overflow path. Writing Duct's window into the profile makes every
    fraction deepagents derives — trigger, keep, argument truncation — a
    fraction of the budget. Rulebook gap 3. The rest of the profile is kept;
    the integrations read other keys from it (output limits, modalities).
    """
    window = duct_window(model)
    profile = dict(getattr(llm, "profile", None) or {})
    if profile.get("max_input_tokens") != window:
        profile["max_input_tokens"] = window
        try:
            llm.profile = profile
        except (AttributeError, TypeError, ValueError):  # a model class that refuses assignment
            logger.debug("lc: could not set the window on %s's profile", model, exc_info=True)
    return llm


def structured_output(llm: Any, schema: type[BaseModel], **kwargs: Any) -> Any:
    """``llm.with_structured_output(schema)`` on a method that constrains the
    reply on this provider, for a one-shot structured call.

    Each integration picks its own default, and Anthropic's is the weak one:
    ``function_calling`` forces a tool call, which Fable 5.1, Opus 5.5 and
    Sonnet 5.5 refuse outright (a 400 through langchain-anthropic 1.7.2; from
    1.7.4 the call is simply not forced, a best effort —
    langchain-ai/langchain#40766), as the API does beside extended thinking.
    ``json_schema`` is Claude's own structured output, constrained decoding on
    every Claude in the catalogue.

    A user's own OpenAI-compatible endpoint asks for a JSON schema and falls
    back to a tool call (below). Everyone else keeps their default. OpenAI (the ChatGPT plan included)
    and Gemini already default to ``json_schema``. OpenRouter and xAI default
    to tool calling, and OpenRouter fronts open-weight models whose hosts do
    not all accept a JSON-schema response format — moving them is a change
    to measure live, not to ride along with this one.
    """
    if isinstance(llm, ChatAnthropic):
        kwargs.setdefault("method", "json_schema")
    elif (getattr(llm, "metadata", None) or {}).get(DUCT_PROVIDER_METADATA) == Provider.OPENAI_COMPATIBLE.value:
        # Constrained decoding first: vLLM, llama.cpp, LM Studio, Ollama and
        # the open-weight hosts implement a JSON-schema response format, and a
        # small model held to the schema answers where it would reply in words
        # to a forced tool call (measured on qwen3 0.6B: 3/3 against 0/3). A
        # server that refuses the format, or a reply that does not parse, falls
        # back to a tool call, the one thing connecting the endpoint proved.
        if "method" not in kwargs:
            primary = llm.with_structured_output(schema, method="json_schema", **kwargs)
            return primary.with_fallbacks([llm.with_structured_output(schema, method="function_calling", **kwargs)])
    return llm.with_structured_output(schema, **kwargs)


# The OpenAI request field that pins a conversation to one cache. Not a
# declared ChatOpenAI field, so it rides in ``model_kwargs`` and lands as a
# top-level request parameter on both the Responses and Completions shapes.
PROMPT_CACHE_KEY_FIELD = "prompt_cache_key"

# Retry in exactly one layer: `ReportedRetryMiddleware`, which reports each
# attempt as MODEL_RETRYING, honours Retry-After and cools the credential
# down when it gives up. Every provider SDK retries underneath by default
# (Anthropic and OpenAI twice, Gemini six times), invisibly: four reported
# attempts over two silent ones each was a minute of "retrying" the UI could
# not explain, and a dead provider took that long to fall back. Gemini's
# SDK reads 0 as "use the default", so 1 is its "once".
SDK_RETRIES = 0
SDK_RETRIES_GEMINI = 1


def _retry_kwargs(provider: Provider) -> dict:
    return {"max_retries": SDK_RETRIES_GEMINI if provider is Provider.GOOGLE_GENAI else SDK_RETRIES}


#: The most a single OpenRouter reply may run to, reasoning included. A brief
#: call writes about 4,000 tokens; this leaves room for deep reasoning and a
#: long report. Claude Code's default reply limit is the same figure.
OPENROUTER_REPLY_TOKENS = 32_000


def _bound_reply(llm: Any, provider: Provider) -> Any:
    """A reply limit for OpenRouter, which reserves credit against it, and for
    Anthropic, whose default reserves most of the window (below).

    ChatOpenRouter sends no ``max_tokens`` unless told, and OpenRouter then
    holds the account's balance against the model's whole output limit before
    the call starts: 131,072 tokens on DeepSeek V4 Flash. On 2026-11-10 every
    eval trial died on that reservation (``PaymentRequiredResponseError``,
    "can only afford 96603") while a trial actually writes about 4,100. A
    customer on a small OpenRouter balance hits the same wall on every call,
    and on an expensive model the reservation alone can exceed a few dollars.
    A model whose profile lists a lower output limit gets that instead, since
    asking for more than a model can write is a 400 on some hosts. Other
    providers bill what was written and are left alone.
    """
    own = (getattr(llm, "profile", None) or {}).get("max_output_tokens")
    if provider is Provider.ANTHROPIC:
        # langchain-anthropic fills ``max_tokens`` with the model's whole output
        # limit: 128,000 on Sonnet 5.5 and Haiku 5.5. deepagents reserves that
        # much of the window for the reply, which left 62,000 tokens of a
        # 200,000 window for the thread, and a canvas job on Sonnet died on
        # "context remains above the input budget" at its ninth call with the
        # window two thirds empty (2026-12-11). The same limit as OpenRouter's:
        # thinking is adaptive here, so no budget has to fit under it.
        #
        # A model newer than the installed integration has no profile, and
        # gets the integration's 4,096 default: with thinking always on, a
        # reply that stops mid-thought (Fable 5.2 on langchain-anthropic
        # 1.7.10). It gets the same limit as every other Claude model.
        current = getattr(llm, "max_tokens", None)
        if not isinstance(current, int) or (own and current <= OPENROUTER_REPLY_TOKENS):
            return llm
    elif provider is not Provider.OPENROUTER or getattr(llm, "max_tokens", None):
        return llm
    limit = min(OPENROUTER_REPLY_TOKENS, own) if isinstance(own, int) and own > 0 else OPENROUTER_REPLY_TOKENS
    try:
        llm.max_tokens = limit
    except (AttributeError, TypeError, ValueError):  # a model class that refuses assignment
        logger.debug("lc: could not set a reply limit on %s", type(llm).__name__, exc_info=True)
    return llm


def _cache_kwargs(provider: Provider, cache_key: str) -> dict:
    if provider is not Provider.OPENAI or not cache_key:
        return {}
    return {"model_kwargs": {PROMPT_CACHE_KEY_FIELD: cache_key}}


def prompt_caching_middleware() -> list[AgentMiddleware]:
    """What a ``create_agent`` graph mounts so Anthropic caches its prefix.

    Anthropic bills a cached prefix at a tenth of the input price, but only
    caches a request carrying ``cache_control``: nothing is cached by default.
    ``create_deep_agent`` appends this middleware itself; a plain
    ``create_agent`` gets nothing, so the audit re-bought its whole prompt at
    full price on every call of its tool loop until this existed. Innermost
    in the list, where deepagents puts it, so it marks the request a fallback
    model actually sends. ``ignore`` makes it a no-op on every other model,
    which is why it is safe to mount unconditionally.
    """
    return [AnthropicPromptCachingMiddleware(unsupported_model_behavior="ignore")]


# ---------------------------------------------------------------------------
# Stream translation
# ---------------------------------------------------------------------------

# What the model itself produced. A full AIMessage arrives when a node returns
# one whole (a fake model, a non-streaming provider); chunks arrive from a
# streaming call.
MODEL_MESSAGE_TYPES = ("ai", "AIMessageChunk")


def is_model_message(message: Any) -> bool:
    """True for a message the model wrote, as opposed to one a node wrote into
    the thread on the user's behalf (a steer) or a tool result."""
    return getattr(message, "type", "") in MODEL_MESSAGE_TYPES


def split_chunk(message: Any) -> tuple[str, str]:
    """Separate visible text from reasoning in a stream chunk.

    Providers differ: a plain string, or a list of typed blocks where reasoning
    arrives as ``thinking`` / ``reasoning``. Unknown block types are ignored
    rather than leaked into the artifact.
    """
    content = getattr(message, "content", None)
    if isinstance(content, str):
        return content, ""
    if not isinstance(content, list):
        return "", ""

    text_parts: list[str] = []
    thinking_parts: list[str] = []
    for block in content:
        if not isinstance(block, dict):
            continue
        kind = block.get("type")
        if kind == "text":
            text_parts.append(block.get("text", ""))
        elif kind in ("thinking", "reasoning"):
            thinking_parts.append(block.get("thinking") or block.get("text", ""))
    return "".join(text_parts), "".join(thinking_parts)


# LangChain names a middleware's graph nodes ``<Middleware>.<hook>``. Those
# nodes rewrite history — summarisation replaces it, context editing prunes
# tool results — and their updates carry the *surviving* messages, old tool
# calls included. Dispatching tool traffic from them replayed every earlier
# fetch as a fresh STEP_STARTED after each compaction.
MIDDLEWARE_NODE_SUFFIXES = (".before_model", ".after_model", ".before_agent", ".after_agent")
SUMMARIZATION_NODE_MARK = "summarization"
# What both summarisers stamp on their own model call (``metadata.lc_source``)
# and on the summary message they write (``additional_kwargs.lc_source``).
SUMMARIZATION_SOURCE = "summarization"
# deepagents' summariser leaves the history in place and records the summary
# and its cutoff under this state key instead.
SUMMARIZATION_EVENT_KEY = "_summarization_event"


def is_middleware_node(node: Any) -> bool:
    return str(node).endswith(MIDDLEWARE_NODE_SUFFIXES)


def is_summarization_node(node: Any) -> bool:
    return SUMMARIZATION_NODE_MARK in str(node).lower()


def is_summarization_call(meta: dict | None) -> bool:
    """True for a streamed chunk of a summariser's own model call.

    The node name is not enough. LangChain's `SummarizationMiddleware`
    summarises in ``before_model`` and so has a node of its own, but
    deepagents' summariser — the one every deep-rung session mounts — runs
    inside ``wrap_model_call``, so its call streams from the ordinary
    ``model`` node beside the reply it precedes. Matched on the node alone,
    that summary streamed into the chat as the agent's prose, was billed as
    ``thread`` and drew no compaction divider. Both summarisers tag the call
    with ``lc_source``, and LangGraph carries it into the chunk's metadata.
    """
    meta = meta or {}
    return meta.get("lc_source") == SUMMARIZATION_SOURCE or is_summarization_node(meta.get("langgraph_node"))


# The framing each summariser wraps its summary in: LangChain's (and
# deepagents' when offloading history failed) opens with this sentence;
# deepagents' usual one names the offloaded file and puts the summary in
# <summary> tags. The transcript shows the summary, not the framing. Greedy,
# so a summary that quotes the tag keeps its tail.
_SUMMARY_PREFIX = "Here is a summary of the conversation to date:"
_SUMMARY_TAG = re.compile(r"<summary>(.*)</summary>", re.DOTALL)


def compaction_summary(messages: Any) -> str:
    """The summary a summariser just wrote, or "" when none is in the update.

    The summariser tags its message (``additional_kwargs.lc_source ==
    "summarization"``), which is the only stable handle on it: the message is
    a HumanMessage like the user's own, so matching on type would be wrong the
    moment a kept user turn sits beside it.
    """
    for message in messages or []:
        kwargs = getattr(message, "additional_kwargs", None) or {}
        if kwargs.get("lc_source") != SUMMARIZATION_SOURCE:
            continue
        text = getattr(message, "content", "")
        if not isinstance(text, str):
            continue
        tagged = _SUMMARY_TAG.search(text)
        if tagged:
            return tagged.group(1).strip()
        return text.removeprefix(_SUMMARY_PREFIX).strip()
    return ""


def _states(delta: Any) -> list[dict]:
    return [d for d in (delta if isinstance(delta, list) else [delta]) if isinstance(d, dict)]


def _served_model_id(name: Any, configured: Any) -> str:
    """The id a call is priced and windowed by: the model that answered when
    the response names one, else the thread's.

    Ollama names its bare tag, which would read as a model Duct does not know
    (no price, a 200k window it never had); it gets the namespace back.
    """
    if not name:
        return str(getattr(configured, "value", configured) or "")
    if is_ollama_model(configured) and not is_ollama_model(name):
        return ollama_model_id(str(name))
    if is_compatible_model(configured) and not is_compatible_model(name):
        return compatible_model_id(str(name))
    return str(name)


class UsageTracker:
    """Turn the per-chunk ``usage_metadata`` of a stream into one TOKEN_USAGE
    per model call.

    Providers attach usage to the last chunk of a call (Anthropic on
    ``message_delta``, OpenAI on its final chunk), and LangChain defines chunk
    usage as additive, so summing until the call's stop marker is right for
    both shapes. A call with no stop marker — a non-streaming fake, a provider
    that omits it — is flushed at the end of the turn.

    ``scope`` says whose context the call filled: a subagent's calls run in a
    nested namespace and count toward the bill, but the gauge follows the
    thread the user is talking to.
    """

    def __init__(self, model: Any) -> None:
        self.model = model
        self._pending: dict | None = None

    def feed(self, message: Any, meta: dict | None) -> dict | None:
        usage = getattr(message, "usage_metadata", None)
        response = getattr(message, "response_metadata", None) or {}
        if usage:
            if self._pending is None:
                self._pending = {
                    "input_tokens": 0, "output_tokens": 0,
                    "cache_read_tokens": 0, "cache_creation_tokens": 0,
                    "model": "", "scope": _usage_scope(meta),
                }
            details = usage.get("input_token_details") or {}
            self._pending["input_tokens"] += int(usage.get("input_tokens") or 0)
            self._pending["output_tokens"] += int(usage.get("output_tokens") or 0)
            self._pending["cache_read_tokens"] += int(details.get("cache_read") or 0)
            self._pending["cache_creation_tokens"] += int(details.get("cache_creation") or 0)
        if response.get("model_name") and self._pending is not None:
            self._pending["model"] = _served_model_id(response["model_name"], self.model)
        # Ollama names the end of a call `done_reason`.
        if self._pending is not None and (
            response.get("stop_reason") or response.get("finish_reason") or response.get("done_reason")
        ):
            return self.flush()
        return None

    def flush(self) -> dict | None:
        if self._pending is None:
            return None
        usage, self._pending = self._pending, None
        return _usage_event(usage, usage["model"] or getattr(self.model, "value", self.model) or "")


def _usage_event(usage: dict, model: Any) -> dict:
    """One call's TOKEN_USAGE, priced by the model that answered."""
    return {
        "event": AgentEvent.TOKEN_USAGE,
        **usage,
        "model": str(model),
        "total_tokens": usage["input_tokens"] + usage["output_tokens"],
        # Duct's budget (the wire name predates the split), and the model's
        # own window beside it, so the gauge can say both.
        "context_window": duct_window(model),
        "model_window": model_window(model),
        # None for a model the price table does not know: the tooltip then
        # shows tokens without a dollar figure rather than a made-up one.
        "cost_usd": cost_usd(
            model,
            input_tokens=usage["input_tokens"],
            output_tokens=usage["output_tokens"],
            cache_read_tokens=usage["cache_read_tokens"],
            cache_creation_tokens=usage["cache_creation_tokens"],
        ),
    }


# On the config of a turn ``stream_agent`` drives, so ``_Biller`` can tell the
# calls that stream shows from the ones it leaves out.
_STREAMED = "duct_streamed"
_TRACKED_SCOPES = ("thread", "compaction")
#: A call outside any graph the person is talking to: a research pass before
#: the first turn, a report's summary after it.
SCOPE_BACKGROUND = "background"
#: The answer check's grader (``AnswerCheckMiddleware``): a call of the harness
#: inside a turn, so what checking costs can be summed apart from the work.
SCOPE_CHECK = "check"
# On the config of a call that names its own scope (``aside``).
_SCOPE = "duct_scope"


class _Biller(AsyncCallbackHandler):
    """Bills every model call that is not the agent's own.

    ``UsageTracker`` reads the agent's calls off the graph's message stream.
    LangGraph leaves a nested graph's messages out of that stream, so a
    sub-agent's calls (the verifier's, on every brief) were on nobody's bill,
    and neither was a one-shot call made beside a turn or still running after
    it. LangChain reports every finished call here, at whatever depth. The
    agent's own stay the tracker's: they drive the context gauge.
    """

    #: On the run's own loop and in order, so a row is written before the turn ends.
    run_inline = True

    def __init__(self, emit: Callable[[dict], Awaitable[None]]) -> None:
        self._emit = emit
        self._calls: dict[UUID, dict] = {}

    async def on_chat_model_start(self, serialized, messages, *, run_id, metadata=None, **kwargs) -> None:  # noqa: ARG002
        meta = metadata or {}
        scope = meta.get(_SCOPE) or (_usage_scope(meta) if meta.get(_STREAMED) else SCOPE_BACKGROUND)
        if scope not in _TRACKED_SCOPES:
            self._calls[run_id] = {**meta, "scope": scope}

    async def on_llm_error(self, error, *, run_id, **kwargs) -> None:  # noqa: ARG002
        self._calls.pop(run_id, None)

    async def on_llm_end(self, response, *, run_id, **kwargs) -> None:  # noqa: ARG002
        meta = self._calls.pop(run_id, None)
        message = next((getattr(g, "message", None) for gs in response.generations for g in gs), None)
        used = getattr(message, "usage_metadata", None)
        if meta is None or not used:
            return
        details = used.get("input_token_details") or {}
        answered = (getattr(message, "response_metadata", None) or {}).get("model_name")
        await self._emit(_usage_event(
            {
                "input_tokens": int(used.get("input_tokens") or 0),
                "output_tokens": int(used.get("output_tokens") or 0),
                "cache_read_tokens": int(details.get("cache_read") or 0),
                "cache_creation_tokens": int(details.get("cache_creation") or 0),
                "scope": meta["scope"],
            },
            _duct_model_id(answered or meta.get("ls_model_name"), meta),
        ))


def _duct_model_id(name: Any, meta: dict) -> str:
    """The id Duct prices a call by, from what the call says of itself: a
    server of the person's own names the model without Duct's prefix."""
    name = str(name or "")
    if name and meta.get(DUCT_PROVIDER_METADATA) == Provider.OPENAI_COMPATIBLE.value and not is_compatible_model(name):
        return compatible_model_id(name)
    if name and meta.get("ls_provider") == Provider.OLLAMA.value and not is_ollama_model(name):
        return ollama_model_id(name)
    return name


_BILLER: ContextVar[_Biller | None] = ContextVar("duct_biller", default=None)
register_configure_hook(_BILLER, inheritable=True)


@contextmanager
def billed(emit: Callable[[dict], Awaitable[None]]) -> Iterator[None]:
    """Every model call made in here, by anything, is billed through ``emit``.

    ``stream_agent`` opens one for its turn. Open one around a call made
    outside a turn. A task started in here keeps the bill it was started under.
    """
    token = _BILLER.set(_Biller(emit))
    try:
        yield
    finally:
        _BILLER.reset(token)


def stop_billing() -> None:
    """In this context from here on: for a caller that counts its own calls."""
    _BILLER.set(None)


def aside(scope: str) -> dict:
    """The config for a model call the harness makes inside a turn, which is
    not the agent speaking: off the chat, and on the bill once.

    A call made from a middleware node runs in the thread's own namespace, so
    left alone it streams into the person's chat as the agent's words and is
    counted as the thread's context. ``TAG_NOSTREAM`` keeps LangGraph from
    putting it on the messages stream at all, which also means ``UsageTracker``
    never sees it; naming a scope hands it to ``_Biller`` instead. (A call
    inside a tool needs none of this: its namespace is nested, which already
    reads as a sub-agent's.) Call it where the model call is made: it carries
    the surrounding run's metadata and tags on.
    """
    inherited = ensure_config()
    return {
        "tags": [*(inherited.get("tags") or []), TAG_NOSTREAM],
        "metadata": {**(inherited.get("metadata") or {}), _SCOPE: scope},
    }


def _usage_scope(meta: dict | None) -> str:
    """``thread`` for the agent the user is talking to, ``subagent`` for a
    model call nested inside one of its tool calls, ``compaction`` for the
    summariser. All three count toward the bill; only the first drives the
    context gauge — the summariser's prompt is the history being replaced,
    not the context the next turn will run in.

    Nesting is checked first: deepagents mounts a summariser on every
    subagent too, and that one compacts the subagent's context, not the
    thread's. Its state update never reaches this stream, so announcing it
    as the thread's compaction would leave the chat "compacting" for good."""
    meta = meta or {}
    namespace = str(meta.get("langgraph_checkpoint_ns") or "")
    if "tools:" in namespace or "|" in namespace:
        return "subagent"
    return "compaction" if is_summarization_call(meta) else "thread"


def usage_from_messages(messages: list, model: Any) -> dict:
    """The usage a stored thread shows on open: its last model call and the
    running total, from the ``usage_metadata`` each AI message keeps.

    Summarisation drops old messages, so the total is of what survives —
    which is also what the next call will pay for again.
    """
    last: dict | None = None
    total = {"input_tokens": 0, "output_tokens": 0, "cache_read_tokens": 0, "calls": 0, "cost_usd": None}
    for message in messages or []:
        usage = getattr(message, "usage_metadata", None)
        if not usage:
            continue
        details = usage.get("input_token_details") or {}
        # The message may name the model that actually answered (a fallback);
        # price by that when it does, else by the thread's configured model.
        served = _served_model_id((getattr(message, "response_metadata", None) or {}).get("model_name"), model)
        last = {
            "input_tokens": int(usage.get("input_tokens") or 0),
            "output_tokens": int(usage.get("output_tokens") or 0),
            "cache_read_tokens": int(details.get("cache_read") or 0),
        }
        last["cost_usd"] = cost_usd(
            served,
            input_tokens=last["input_tokens"],
            output_tokens=last["output_tokens"],
            cache_read_tokens=last["cache_read_tokens"],
            cache_creation_tokens=int(details.get("cache_creation") or 0),
        )
        total["input_tokens"] += last["input_tokens"]
        total["output_tokens"] += last["output_tokens"]
        total["cache_read_tokens"] += last["cache_read_tokens"]
        total["calls"] += 1
        if last["cost_usd"] is not None:
            total["cost_usd"] = round((total["cost_usd"] or 0.0) + last["cost_usd"], 6)
    return {
        "last": last,
        "total": total,
        "context_window": duct_window(model),
        "model_window": model_window(model),
        "model": str(getattr(model, "value", model) or ""),
    }


# A search the provider runs inside its own model call (Anthropic's
# ``web_search``) is reported under the name of Duct's own search tool, so the
# card, the transcript and a session audit read it the same on every provider.
_SERVER_TOOL_NAMES = {"web_search": "WebSearch"}


def _server_tool_traffic(msg: Any) -> list[tuple[str, dict, str, Any, bool]]:
    """(tool, args, id, result, is_error) for each provider-side tool call in a
    reply. These arrive as content blocks, never as ``tool_calls``, so nothing
    else in the stream would see them."""
    content = getattr(msg, "content", None)
    if not isinstance(content, list):
        return []
    uses = {
        b.get("id"): b for b in content
        if isinstance(b, dict) and b.get("type") == "server_tool_use" and b.get("name") in _SERVER_TOOL_NAMES
    }
    out = []
    for block in content:
        if not isinstance(block, dict) or not str(block.get("type", "")).endswith("_tool_result"):
            continue
        use = uses.get(block.get("tool_use_id"))
        if use is None:
            continue
        args = use.get("input") if isinstance(use.get("input"), dict) else {}
        found = block.get("content")
        is_error = not isinstance(found, list)
        sources = [
            {"title": r.get("title", ""), "url": r.get("url", "")}
            for r in (found if isinstance(found, list) else [])
            if isinstance(r, dict) and r.get("url")
        ]
        result = json.dumps({
            "status": "error" if is_error else "ok",
            "query": args.get("query", ""),
            "sources": sources,
            "message": "" if not is_error else str((found or {}).get("error_code", "search failed")),
        })
        out.append((_SERVER_TOOL_NAMES[use["name"]], args, use.get("id") or "", result, is_error))
    return out


async def _dispatch_updates(
    chunk: Any,
    *,
    on_todo: Callable[[list], Awaitable[None]] | None,
    on_tool_use: Callable[[str, Any, str], Awaitable[None]] | None,
    on_tool_result: Callable[[str, Any, str, bool], Awaitable[None]] | None,
    on_compacted: Callable[[str], Awaitable[None]] | None = None,
) -> None:
    """Read one ``updates`` chunk for todos, tool traffic and compaction.

    Defensive throughout: the shape is ``{node_name: state_delta}``, but
    LangGraph also puts control keys (``__interrupt__``) alongside the nodes,
    and middleware may deliver a list of deltas. Anything unrecognised is
    skipped — a stream translator must never be the thing that ends a run.
    """
    if not isinstance(chunk, dict):
        return
    for node, delta in chunk.items():
        if str(node).startswith("__"):
            continue
        if is_middleware_node(node):
            # A summariser that returned messages replaced the history; the
            # summary rides along so the transcript can show what it kept.
            if (
                on_compacted is not None
                and is_summarization_node(node)
                and any(state.get("messages") for state in _states(delta))
            ):
                await on_compacted(
                    next((compaction_summary(s.get("messages")) for s in _states(delta) if s.get("messages")), "")
                )
            continue
        for state in delta if isinstance(delta, list) else [delta]:
            if not isinstance(state, dict):
                continue
            event = state.get(SUMMARIZATION_EVENT_KEY)
            if on_compacted is not None and isinstance(event, dict):
                # deepagents' summariser runs inside the model node, so its
                # summary arrives here, on the model's own update, rather
                # than from a middleware node of its own.
                await on_compacted(compaction_summary([event.get("summary_message")]))
            todos = state.get("todos")
            if todos and on_todo is not None:
                await on_todo(list(todos))
            for msg in state.get("messages") or []:
                for name, args, call_id, result, is_error in _server_tool_traffic(msg):
                    if on_tool_use is not None:
                        await on_tool_use(name, args, call_id)
                    if on_tool_result is not None:
                        await on_tool_result(name, result, call_id, is_error)
                for call in getattr(msg, "tool_calls", None) or []:
                    if on_tool_use is not None and isinstance(call, dict):
                        await on_tool_use(
                            call.get("name", ""), call.get("args"), call.get("id", "") or ""
                        )
                if getattr(msg, "type", "") == "tool" and on_tool_result is not None:
                    await on_tool_result(
                        getattr(msg, "name", "") or "",
                        getattr(msg, "content", ""),
                        getattr(msg, "tool_call_id", "") or "",
                        getattr(msg, "status", "") == "error",
                    )


def _turn_input(prompt: str | list | Command | None) -> Any:
    """What ``astream`` is fed for one turn.

    A string (or a block list, when the message carries attachments) is a
    fresh user message. ``None`` continues whatever the thread was
    doing — an unfinished run picks up from its last checkpoint, and a parked
    one re-raises its live pauses (which is how a resumed session shows the
    question it is still waiting on). A ``Command`` is a resume with answers.
    """
    if isinstance(prompt, (str, list)):  # a list is text plus attachments
        return {"messages": [{"role": "user", "content": prompt}]}
    return prompt


def pause_from_interrupt(item: Any) -> dict | None:
    """The SSE payload for one LangGraph ``Interrupt``, or None if it is not ours.

    Every Duct pause is raised through ``interrupt_pause`` and so carries its
    ``event``. Anything else — a ``interrupt_on`` review from deepagents'
    middleware, a subagent's ad-hoc interrupt — has no card in the UI and is
    reported as a failed turn rather than guessed at.
    """
    value = getattr(item, "value", None)
    if not isinstance(value, dict) or not value.get("event"):
        return None
    return {**value, "interrupt_id": getattr(item, "id", "") or ""}


def live_pauses(snapshot: Any) -> list[dict]:
    """The pauses a thread is still parked on, from ``aget_state``.

    Read off the tasks, not ``snapshot.interrupts``. A pause is live only
    while its task has no result — until langgraph 1.2.13 (#9103) the field
    still listed an interrupt whose task had completed while the superstep's
    other task was pending, and the UI re-showed the answered card. The
    field agrees now; the task result is the ground truth either way, and
    ``pause_from_interrupt`` still has to drop interrupts that are not ours.
    """
    out: list[dict] = []
    for task in getattr(snapshot, "tasks", ()) or ():
        if getattr(task, "result", None) is not None:
            continue
        for item in getattr(task, "interrupts", ()) or ():
            pause = pause_from_interrupt(item)
            if pause is not None:
                out.append(pause)
    return out


class _InspectionModel(FakeListChatModel):
    """A chat model that is never called.

    ``aget_state`` needs a compiled graph to work out ``next``, and compiling a
    deepagents graph needs a model object — but reading a thread makes no model
    call, so a placeholder is the honest choice over resolving a real provider
    (and a real key) for a lookup.
    """

    def bind_tools(self, tools, **kwargs):  # noqa: ARG002 - never invoked
        return self


def inspection_chat_model() -> Any:
    """The placeholder model for building an agent only to read its thread."""
    return _InspectionModel(responses=[""])


# ---------------------------------------------------------------------------
# Retries that say so
# ---------------------------------------------------------------------------

# Four attempts is ~7 s of waiting at the default backoff (1, 2, 4 s) — about
# what a rate-limit window or an overloaded provider needs, and short enough
# that a user watching the status row is not left wondering.
MODEL_RETRY_ATTEMPTS = 4
MODEL_RETRY_INITIAL_DELAY = 1.0
MODEL_RETRY_MAX_DELAY = 8.0
# A provider's own Retry-After wins over the schedule above, up to this long.
# Past it the call is not retried at all (see ReportedRetryMiddleware): the
# user is better served by a failure they can act on now than by a status row
# counting down a minute and then failing anyway.
MODEL_RETRY_HEADER_MAX_DELAY = 30.0
_RETRY_JITTER = 0.25


def retry_delay(attempt: int, exc: BaseException | None = None) -> float:
    """Seconds to wait after the ``attempt``-th failure (1-based).

    What the provider asked for if it said (``Retry-After``), otherwise the
    jittered exponential schedule.
    """
    asked = retry_after_seconds(exc) if exc is not None else None
    if asked is not None:
        return min(asked, MODEL_RETRY_HEADER_MAX_DELAY)
    delay = min(MODEL_RETRY_INITIAL_DELAY * 2 ** (attempt - 1), MODEL_RETRY_MAX_DELAY)
    return max(0.0, delay + random.uniform(-delay * _RETRY_JITTER, delay * _RETRY_JITTER))


async def _retry_sleep(seconds: float) -> None:
    await asyncio.sleep(seconds)


def emit_custom(payload: dict) -> None:
    """Put a Duct event on the run's ``custom`` stream, if there is one.

    ``stream_agent`` forwards custom chunks that carry an ``event``, so this is
    how anything running inside the graph — a tool, a middleware — reaches the
    SSE stream without holding the session's emit. Outside a run it is a no-op:
    a unit test that calls the middleware directly must not need a graph.
    """
    try:
        writer = get_stream_writer()
    except Exception:  # noqa: BLE001 - no run context
        return
    if writer is not None:
        writer(payload)


def chat_message_text(chat_msg: Any) -> str:
    """A queued chat message as plain text.

    ``routes/agents.py`` queues ``{"role": "user", "content": ...}`` where the
    content is a string or a content-block list (image uploads), so unwrap the
    envelope and flatten the list form rather than handing either to a prompt
    slot. Plain strings are accepted too — that is what a runner's internal
    nudges put on the same queue.
    """
    if isinstance(chat_msg, dict):
        chat_msg = chat_msg.get("content", "")
    if isinstance(chat_msg, str):
        return chat_msg
    if isinstance(chat_msg, list):
        return "\n".join(
            block.get("text", "")
            for block in chat_msg
            if isinstance(block, dict) and block.get("type") == "text"
        )
    return str(chat_msg or "")


def _standard_block(block: Any) -> Any:
    """An attachment block in LangChain's provider-neutral shape.

    The app sends an image the Messages API way (``source.data``); LangChain
    translates that for OpenAI but not for every adapter, while its own
    ``base64`` + ``mime_type`` shape is the one every adapter reads."""
    if not isinstance(block, dict) or block.get("type") != "image":
        return block
    source = block.get("source")
    if not isinstance(source, dict) or source.get("type") != "base64":
        return block
    return {"type": "image", "base64": source.get("data", ""), "mime_type": source.get("media_type") or "image/png"}


def chat_message_content(chat_msg: Any) -> str | list:
    """A queued chat message as what the model should be handed: a string
    stays a string, a block list stays a block list (images normalised).

    ``chat_message_text`` is for prompt slots and memory search. A turn must
    not use it: flattening dropped every attachment on a follow-up, so the
    model answered "I can't see the image" about a picture the person had
    just sent, on a vision model.
    """
    content = chat_msg.get("content", "") if isinstance(chat_msg, dict) else chat_msg
    if isinstance(content, list):
        return [_standard_block(b) for b in content if isinstance(b, dict)]
    return chat_message_text(chat_msg)


def merge_chat_contents(contents: list[str | list]) -> str | list:
    """Several queued messages as one turn: joined text, or one block list
    when any of them carries an attachment."""
    contents = [c for c in contents if c]
    if all(isinstance(c, str) for c in contents):
        return "\n\n".join(contents)
    blocks: list = []
    for c in contents:
        blocks.extend(c if isinstance(c, list) else [{"type": "text", "text": c}])
    return blocks


def drain_steers(queue: Any) -> list[tuple[Any, str]]:
    """Everything waiting on a steer queue, as (message, client id), without
    blocking. Empty when there is no queue."""
    out: list[tuple[Any, str]] = []
    if queue is None:
        return out
    while True:
        try:
            item = queue.get_nowait()
        except asyncio.QueueEmpty:
            return out
        out.append(take_client_id(item))


def steer_messages(items: list[tuple[Any, str]]) -> list[HumanMessage]:
    """User messages for steered items; each consumed one is reported."""
    messages: list[HumanMessage] = []
    for item, client_id in items:
        content = chat_message_content(item)
        if not content:
            continue
        messages.append(HumanMessage(content=content))
        if client_id:
            emit_custom({"event": AgentEvent.USER_INPUT_CONSUMED, "client_message_id": client_id})
    return messages


# ---------------------------------------------------------------------------
# Emergency compaction
# ---------------------------------------------------------------------------

# How much of the most recent history survives an emergency compaction, in
# tokens. pi keeps the same 20k; enough for the turn in progress to keep its
# footing, small enough that the retried request fits with room to answer.
COMPACT_KEEP_TOKENS = 20_000
# The node whose successor is the model call. Writing the rewritten history
# "as" this node makes the graph's next step the request that just failed,
# now with the smaller context — the same place the loop would have been had
# a tool batch just finished.
_RESUME_AS_NODE = "tools"


async def compact_thread(agent: Any, config: dict, model: Any, *, keep_tokens: int | None = None) -> str | None:
    """Summarise a thread's history in place so the next model call fits.

    The automatic summariser works from an estimate, and the provider counts
    for real; when the two disagree the request comes back as "too long" and,
    before this, the conversation was over — "start fresh" was the only action
    offered, an hour into an insights thread. OpenCode and pi both make one
    bounded compact-and-retry attempt at that point; so does this.

    LangChain's own `SummarizationMiddleware` does the cutting (never between
    a tool call and its result) and the summary, forced by a trigger of one
    message; the rewrite replaces the thread's messages with the summary plus
    the most recent ``keep_tokens`` worth. deepagents' summariser keeps its own
    event with a cutoff *index* into the message list, which the rewrite would
    leave pointing past the end — and its fallback for that is to send the
    model the summary alone — so the event is cleared in the same write.

    Returns the summary it wrote (the transcript shows it under the
    compaction divider), or None when there is nothing to cut, which the
    caller treats as the ordinary failure.
    """
    snapshot = await agent.aget_state(config)
    values = getattr(snapshot, "values", None) or {}
    messages = list(values.get("messages") or [])
    if not messages:
        return None
    summariser = SummarizationMiddleware(
        model=model,
        trigger=("messages", 1),
        keep=("tokens", keep_tokens or COMPACT_KEEP_TOKENS),
    )
    update = await summariser.abefore_model({"messages": messages}, None)  # type: ignore[arg-type]
    if not update:
        return None
    await agent.aupdate_state(
        config, {**update, SUMMARIZATION_EVENT_KEY: None}, as_node=_RESUME_AS_NODE
    )
    return compaction_summary(update.get("messages"))


class SeenImagePruneMiddleware(AgentMiddleware):
    """Drop image bytes from a tool result once the model has looked at it.

    A content run on Anthropic gets every generated or rendered image back
    as a base64 block so the model can critique what it made — 50–400 KB a
    time. The thread is durable: the Postgres saver writes the whole
    ``messages`` channel on every superstep, so each image would be copied
    into every later checkpoint of the conversation, and the context pruner
    (ContextEditingMiddleware) trims only the model *request*, never state.

    ``after_model`` runs after a model call, and a tool result always
    precedes the call that reads it, so any image block present here has
    been seen exactly once. The replacement keeps the message id (the
    reducer swaps in place), the text block with the asset URL, and a note
    saying where the picture went.
    """

    PLACEHOLDER = "[image shown once; the file is at the asset_url in this result]"

    def _prune(self, state) -> dict | None:
        replacements = []
        for message in state.get("messages") or []:
            if getattr(message, "type", "") != "tool" or not isinstance(message.content, list):
                continue
            if not any(_is_image_block(block) for block in message.content):
                continue
            content = [
                {"type": "text", "text": self.PLACEHOLDER} if _is_image_block(block) else block
                for block in message.content
            ]
            replacements.append(message.model_copy(update={"content": content}))
        return {"messages": replacements} if replacements else None

    def after_model(self, state, runtime):  # type: ignore[override]
        del runtime
        return self._prune(state)

    async def aafter_model(self, state, runtime):  # type: ignore[override]
        del runtime
        return self._prune(state)


def _is_image_block(block: Any) -> bool:
    return isinstance(block, dict) and block.get("type") == "image" and bool(block.get("base64"))


# Providers whose API takes an image inside a tool result. Everywhere else a
# picture a tool returns is handed over in a user message straight after the
# results (``ToolImagesInUserTurnMiddleware``), which every vision API takes.
TOOL_RESULT_IMAGE_PROVIDERS = frozenset({"anthropic"})

TOOL_IMAGE_NOTE = "[image: shown in the next message]"
TOOL_IMAGES_LEAD = "The pictures the tool calls above returned, in order:"


def images_out_of_tool_results(messages: list) -> list:
    """The request's messages with tool-result images moved into one user
    message after each run of tool results.

    OpenAI's chat API refuses an image in a ``tool`` message and other
    gateways vary, so a content run there used to get a URL instead of the
    slide it rendered and could not check its own work, which the old engine
    always could. Only the request changes: the thread keeps the tool result
    as written, and ``SeenImagePruneMiddleware`` still drops the bytes from
    state once the model has looked.
    """
    out: list = []
    pending: list = []

    def flush() -> None:
        if pending:
            out.append(HumanMessage(content=[{"type": "text", "text": TOOL_IMAGES_LEAD}, *pending]))
            pending.clear()

    for message in messages:
        is_tool = getattr(message, "type", "") == "tool"
        if not is_tool:
            flush()
        if is_tool and isinstance(message.content, list) and any(_is_image_block(b) for b in message.content):
            pending.extend(b for b in message.content if _is_image_block(b))
            content = [{"type": "text", "text": TOOL_IMAGE_NOTE} if _is_image_block(b) else b for b in message.content]
            message = message.model_copy(update={"content": content})
        out.append(message)
    flush()
    return out


class ToolImagesInUserTurnMiddleware(AgentMiddleware):
    """Show the model the pictures its tools returned, on any vision provider.

    Mounted where the provider takes images but not inside tool results
    (``TOOL_RESULT_IMAGE_PROVIDERS``); see ``images_out_of_tool_results``.
    """

    def _moved(self, request):
        messages = images_out_of_tool_results(list(request.messages))
        return request.override(messages=messages) if messages != list(request.messages) else request

    async def awrap_model_call(self, request, handler):  # type: ignore[override]
        return await handler(self._moved(request))

    def wrap_model_call(self, request, handler):  # type: ignore[override]
        return handler(self._moved(request))


# What each provider's LangChain class writes in ``response_metadata``. The two
# OpenAI shapes share one class, so they share one name.
_MESSAGE_PROVIDER: dict[Provider, str] = {
    Provider.ANTHROPIC: "anthropic",
    Provider.GOOGLE_GENAI: "google_genai",
    Provider.OPENAI: "openai",
    Provider.OPENAI_COMPATIBLE: "openai",
    Provider.OPENROUTER: "openrouter",
    Provider.XAI: "xai",
    Provider.OLLAMA: "ollama",
}

UNSEEN_IMAGE_NOTE = "[an image was here; this model cannot see pictures]"
_TOOL_CALL_ID_UNSAFE = re.compile(r"[^a-zA-Z0-9_-]")


def portable_history(messages: list, provider: Provider, model: ModelName | str | None = None) -> list:
    """A thread another provider wrote part of, as this one will accept it.

    A chat can change provider between two turns: the person moved the dial
    (``agents/core/dials.py``), or a tier stepped down since they last wrote.
    What one provider's model leaves behind is not all portable. Gemini's
    thinking has the same shape as Claude's, so it was sent to Claude under
    Gemini's signature, which Claude refuses; and a gateway's call ids can hold
    characters Claude refuses too. So a reply from elsewhere is carried as what
    it said and what it called: the reasoning, which no other model can use,
    stays in the thread and out of the request.

    Pictures go too when the model is one Duct knows cannot see: a text-only
    model refuses the whole request over one image three turns back. An id Duct
    does not know keeps them, since the person's own endpoint may well see.

    Only the request changes. The thread keeps every reply as written, so a
    chat moved back finds its own reasoning where it left it.
    """
    ours = _MESSAGE_PROVIDER.get(provider, "")
    blind = model is not None and model_is_blind(model)
    out: list = []
    renamed: dict[str, str] = {}
    used: set[str] = set()
    for message in messages:
        if isinstance(message, AIMessage):
            theirs = str((message.response_metadata or {}).get("model_provider") or "")
            if theirs and ours and theirs != ours:
                message, ids = _carried(message, used)
                renamed |= ids
                if message is None:
                    continue
            else:
                for call in message.tool_calls:
                    used.add(str(call.get("id") or ""))
                    renamed.pop(str(call.get("id") or ""), None)
        elif isinstance(message, ToolMessage) and message.tool_call_id in renamed:
            message = message.model_copy(update={"tool_call_id": renamed[message.tool_call_id]})
        if blind and isinstance(message.content, list) and any(_pictures(b) for b in message.content):
            message = message.model_copy(update={"content": [
                {"type": "text", "text": UNSEEN_IMAGE_NOTE} if _pictures(b) else b for b in message.content
            ]})
        out.append(message)
    return out


def _pictures(block: Any) -> bool:
    return isinstance(block, dict) and block.get("type") in ("image", "image_url", "input_image")


def _carried(message: AIMessage, used: set[str]) -> tuple[AIMessage | None, dict[str, str]]:
    """Another provider's reply as words and calls, and its renamed call ids.
    None for a reply that was only reasoning."""
    words = [
        {"type": "text", "text": block if isinstance(block, str) else block.get("text", "")}
        for block in ([message.content] if isinstance(message.content, str) else message.content)
        if isinstance(block, str) or (isinstance(block, dict) and block.get("type") == "text")
    ]
    words = [block for block in words if block["text"]]
    ids: dict[str, str] = {}
    calls = []
    for call in message.tool_calls:
        old = str(call.get("id") or "")
        stem = _TOOL_CALL_ID_UNSAFE.sub("_", old)[:48] or "call"
        new, n = stem, 1
        while new in used:
            n += 1
            new = f"{stem}_{n}"
        used.add(new)
        ids[old] = new
        calls.append({**call, "id": new})
    if not words and not calls:
        return None, ids
    return AIMessage(content=words or "", tool_calls=calls, id=message.id, name=message.name), ids


class PortableHistoryMiddleware(AgentMiddleware):
    """``portable_history`` on every model call. A thread one provider wrote
    throughout passes through untouched, so its cached prefix holds."""

    def __init__(self, provider: Provider, model: ModelName | str | None = None) -> None:
        super().__init__()
        self.provider = provider
        self.model = model

    def _ported(self, request):
        messages = portable_history(list(request.messages), self.provider, self.model)
        return request.override(messages=messages) if messages != list(request.messages) else request

    async def awrap_model_call(self, request, handler):  # type: ignore[override]
        return await handler(self._ported(request))

    def wrap_model_call(self, request, handler):  # type: ignore[override]
        return handler(self._ported(request))


class SteerMiddleware(AgentMiddleware):
    """Hand the model what the user typed while it was working.

    Codex drains its pending input at the top of every model call; this is
    that, as a ``before_model`` hook — a node in the graph, so the injected
    message is checkpointed with the rest of the thread and survives a
    restart. The message lands after whatever tool result the model was
    waiting on, which is the earliest point it could honestly be read.

    What arrives after the turn's last model call is not lost: the runner
    checks the queue when a turn ends and starts a follow-up with it.

    A click on one of the thread's cards is handed over the same way, ahead of
    anything typed (``agents/core/decisions.py``).
    """

    def __init__(self, session: Any) -> None:
        super().__init__()
        self.session = session

    def _drain(self, news: str) -> dict | None:
        messages = [HumanMessage(content=news)] if news else []
        messages += steer_messages(drain_steers(getattr(self.session, "steer_queue", None)))
        return {"messages": messages} if messages else None

    def _has_news(self) -> bool:
        return bool(getattr(self.session, "decision_news", ""))

    def before_model(self, state, runtime):  # type: ignore[override]
        del state, runtime
        return self._drain(read_decision_notice(self.session) if self._has_news() else "")

    async def abefore_model(self, state, runtime):  # type: ignore[override]
        del state, runtime
        return self._drain(await take_decision_notice(self.session) if self._has_news() else "")


class ReportedRetryMiddleware(AgentMiddleware):
    """Retry a model call on a transient failure, and tell the UI each time.

    LangChain's ``ModelRetryMiddleware`` does the retrying but has no
    per-attempt hook, so from the browser a 429 with three retries behind it
    looked like a 10-second hang. Codex shows "Reconnecting… 2/5" in its status
    row for exactly this; MODEL_RETRYING is that event.

    What counts as transient is ``agents/core/errors.is_retryable`` — the same
    classifier that stamps the code on the failure event once attempts run out,
    so a rate limit retries and a rejected API key fails on the first try.
    """

    def __init__(
        self,
        *,
        attempts: int = MODEL_RETRY_ATTEMPTS,
        identity: str = "",
        provider: Provider | None = None,
    ) -> None:
        super().__init__()
        self.attempts = max(1, attempts)
        # Who to cool down when the retries were not enough. Both empty for a
        # caller that injected its own model — there is no credential of ours
        # to attribute the limit to, and guessing one would bench a tier for
        # somebody else.
        self.identity = identity
        self.provider = provider

    def _report(self, exc: Exception, attempt: int, delay: float) -> None:
        code = classify_error(exc)
        logger.warning(
            "model call failed (%s), retrying %d/%d in %.1fs", code, attempt, self.attempts, delay
        )
        # `retry_in` is a duration, not a timestamp: the client anchors it to
        # its own clock on receipt, so a skewed server clock cannot show a
        # countdown that is already over.
        emit_custom({
            "event": AgentEvent.MODEL_RETRYING,
            "attempt": attempt,
            "max_attempts": self.attempts,
            "code": code,
            "retry_in": round(delay, 1),
        })

    def _give_up(self, exc: Exception, attempt: int) -> bool:
        if attempt >= self.attempts or not is_retryable(exc):
            return self._done(exc)
        # A provider asking for longer than the cap is not "having a moment";
        # waiting the cap and retrying only fails again. pi fails immediately
        # above its limit for the same reason, and the code on the failure
        # ("rate limited") is the truth the user can act on.
        asked = retry_after_seconds(exc)
        if asked is not None and asked > MODEL_RETRY_HEADER_MAX_DELAY:
            return self._done(exc)
        return False

    def _done(self, exc: Exception) -> bool:
        """Always gives up. Records a rate limit on the way out.

        This is the one place that knows the difference between a provider
        having a moment and a provider genuinely out of quota — everything
        above it is still retrying. Only RATE_LIMITED is recorded: a rejected
        key must keep failing loudly rather than quietly demoting a tier for
        five minutes.
        """
        if self.identity and self.provider is not None:
            if classify_error(exc) is ErrorCode.RATE_LIMITED:
                note_exhausted(self.identity, self.provider, seconds=retry_after_seconds(exc))
        return True

    def _span(self, request):
        """One ``chat`` span per attempt. This middleware is the innermost
        wrapper around the model call, so a span opened here measures the
        provider and nothing else — the turn-level span in ``stream_agent``
        measures everything, and the difference between them is the tool
        time."""
        chat = getattr(request, "model", None)
        name = getattr(chat, "model_name", None) or getattr(chat, "model", None) or "unknown"
        return model_span(
            provider=self.provider.value if self.provider is not None else "unknown",
            model=str(name),
        )

    async def awrap_model_call(self, request, handler):  # type: ignore[override]
        for attempt in range(1, self.attempts + 1):
            try:
                with self._span(request):
                    return await handler(request)
            except Exception as exc:
                if self._give_up(exc, attempt):
                    raise
                delay = retry_delay(attempt, exc)
                self._report(exc, attempt, delay)
                await _retry_sleep(delay)
        raise AssertionError("unreachable")  # pragma: no cover

    def wrap_model_call(self, request, handler):  # type: ignore[override]
        for attempt in range(1, self.attempts + 1):
            try:
                with self._span(request):
                    return handler(request)
            except Exception as exc:
                if self._give_up(exc, attempt):
                    raise
                delay = retry_delay(attempt, exc)
                self._report(exc, attempt, delay)
                time.sleep(delay)
        raise AssertionError("unreachable")  # pragma: no cover


class RefusalMiddleware(AgentMiddleware):
    """A reply that is a refusal fails the call, as ``ModelRefused``.

    A model that declines answers 200 with a stop reason and little or no
    text (``agents/core/refusal.py``), so the loop took it for a finished
    answer and the turn ended on an empty bubble. Raised here it is a failure
    with a code (``ErrorCode.REFUSED``), and the person is told what to do.

    Mounted outside the fallback and the retry, so neither ever sees it: the
    same request gets the same answer, and the cheaper sibling would be billed
    to say it again. In a sub-agent the raise leaves through the ``task`` tool,
    where the parent's tool-error middleware turns it into a result
    (``deep_session.tool_error_message``).
    """

    @staticmethod
    def _checked(response: Any) -> Any:
        reply = getattr(response, "model_response", response)
        for message in getattr(reply, "result", None) or [reply]:
            if reason := refusal_of(message):
                raise ModelRefused(reason)
        return response

    async def awrap_model_call(self, request, handler):  # type: ignore[override]
        return self._checked(await handler(request))

    def wrap_model_call(self, request, handler):  # type: ignore[override]
        return self._checked(handler(request))


#: How long a finished answer waits for its grader. The person has read the
#: answer by now and is watching "working", so a provider that hangs must not
#: hold the turn open: past this the answer stands. It was 60 s, and on
#: 2026-12-15 the grader on Gemini 3.8 Flash took 33 to 56 s on a 15,000-
#: character job at every thinking level (the input's size barely moved it),
#: so in the canvas eval 4 graders in 6 ran out and the check never ran. A
#: Light model answered in a second but missed what the grader exists to
#: catch. Each verdict's ``seconds`` is counted, so this can be read again.
ANSWER_CHECK_TIMEOUT_SECONDS = 120.0


class AnswerCheckMiddleware(AgentMiddleware):
    """Grade a finished job once before its turn ends, and send it back once.

    What is graded, against what, and what the agent is sent are
    ``agents/core/answer_check.py``; this is the harness half. An
    ``after_agent`` hook, because that node runs once when the loop is about
    to end and so costs a superstep a turn, where an ``after_model`` hook
    costs one for every model call (``SUPERSTEPS_PER_MODEL_CALL``). A failed
    check writes Duct's note to the thread and jumps back to the model; the
    note is in the checkpoint, so a thread resumed mid-revision is not sent
    back a second time.

    Not ``deepagents.middleware.RubricMiddleware``, which is the same shape:
    it grades whenever state carries a rubric (a lookup too), builds a graph
    of its own for the grader outside the shared assembly, asks for the
    verdict with a forced tool call where the model's profile promises no
    structured output, sends the grader the last thirty messages as they are,
    needs a second grader call to allow one revision, and files its feedback
    as a plain user message.

    A grader that fails, times out or answers nothing leaves the answer as it
    is: the check is a second look, never a gate. ``on_verdict`` hears counts.
    """

    def __init__(
        self,
        llm: Any,
        *,
        run_limit: int = 0,
        on_verdict: Callable[[dict], None] | None = None,
        log_prefix: str = "agent",
    ) -> None:
        super().__init__()
        self._llm = llm
        # The run's model-call guard: with no call left there is nothing to
        # send the agent back to, and the limit's own notice is not an answer.
        self._run_limit = run_limit
        self._on_verdict = on_verdict
        self._log_prefix = log_prefix

    @hook_config(can_jump_to=["model"])
    def after_agent(self, state, runtime):  # type: ignore[override]
        # The grader is an async call; a graph driven synchronously (nothing
        # in Duct is) ends its turn as the model left it.
        del state, runtime
        return None

    @hook_config(can_jump_to=["model"])
    async def aafter_agent(self, state, runtime):  # type: ignore[override]
        del runtime
        held, unread, started = "", 0, time.monotonic()
        try:
            job = answer_check.read_job(state.get("messages") or [], server_tools=_server_tool_traffic)
            if job is None:
                return None
            if self._run_limit and int(state.get("run_model_call_count") or 0) >= self._run_limit:
                return None
            # A fact for the grader, and counted; whether it mattered is its call.
            unread = len(job.unread)
            # Counted, never sent back: by now the chat has streamed, and a
            # revision would add a correction under it, not take it away.
            held = answer_check.held_in_chat(job.answer)
            verdict = await asyncio.wait_for(
                structured_output(self._llm, answer_check.Verdict).ainvoke(
                    [SystemMessage(content=answer_check.GRADER_PROMPT), HumanMessage(content=answer_check.grader_turn(job))],
                    config=aside(SCOPE_CHECK),
                ),
                timeout=ANSWER_CHECK_TIMEOUT_SECONDS,
            )
            if not isinstance(verdict, answer_check.Verdict):
                raise TypeError("the grader returned no verdict")
        except GraphBubbleUp:
            raise
        except Exception as exc:  # noqa: BLE001 — a second look, never a gate: the answer stands
            logger.warning("%s: answer check failed (%s); the answer stands", self._log_prefix, classify_error(exc), exc_info=True)
            self._heard({"error": True, "failed": 0, "criteria": [], "revised": False, "held_in_chat": bool(held),
                         "pages_not_opened": unread, "seconds": round(time.monotonic() - started, 1)})
            return None
        found = answer_check.gaps(verdict)
        logger.info(
            "%s: answer check, %d of %d failed%s", self._log_prefix, len(found), len(answer_check.RUBRIC),
            f" ({', '.join(found)}): sent back once" if found else "",
        )
        self._heard({"error": False, "failed": len(found), "criteria": sorted(found), "revised": bool(found), "held_in_chat": bool(held),
                     "pages_not_opened": unread, "seconds": round(time.monotonic() - started, 1)})
        if not found:
            return None
        return self._send_back(found)

    def _send_back(self, found: dict[str, str]) -> dict:
        # The correction streams into the bubble the answer is in, so it
        # starts on a paragraph of its own.
        emit_custom({"event": AgentEvent.AGENT_MESSAGE_CHUNK, "text": "\n\n"})
        return {
            "messages": [HumanMessage(
                content=answer_check.revision_note(found), additional_kwargs={"lc_source": answer_check.SOURCE},
            )],
            "jump_to": "model",
        }

    def _heard(self, facts: dict) -> None:
        if self._on_verdict is None:
            return
        try:
            self._on_verdict(facts)
        except Exception:  # noqa: BLE001 — a count, never the run
            logger.debug("answer check: on_verdict failed", exc_info=True)


class ToolDrafts(Protocol):
    """Where a tool call's arguments go while the model is still writing them.

    For a tool whose arguments are the deliverable (a report's page), the
    person can watch it form instead of waiting minutes for the store. The
    runner that mounts such a tool hands ``stream_agent`` one of these;
    ``agents/insights/report_tools.ReportDrafts`` is the one there is.
    ``partial`` gets the arguments parsed so far (``whole`` False) at most
    every ``DRAFT_EVERY_S``, then once whole when the call is complete, and
    ``result`` gets what the tool returned.
    """

    names: frozenset[str]

    async def partial(self, call_id: str, name: str, args: dict, whole: bool) -> None: ...

    async def result(self, call_id: str, name: str, result: Any, is_error: bool) -> None: ...


# How often a streaming call's arguments are parsed and sent: a re-parse of
# everything so far, so throttled, never per chunk. Past ``DRAFT_BIG_CHARS``
# a frame is tens of kilobytes on the wire, and once a second still reads as
# live (app/AGENTS.md: a stream that re-parses is throttled, not debounced).
DRAFT_EVERY_S = 0.25
DRAFT_BIG_EVERY_S = 1.0
DRAFT_BIG_CHARS = 16_000


def partial_arguments(text: str) -> dict:
    """A tool call's arguments as far as they are written: ``{}`` when no
    object can be read yet.

    langchain-core's ``parse_partial_json`` (MIT, already locked) closes an
    open string, array and object and drops a dangling key or a cut number,
    which is what a cut-off argument stream needs.
    """
    from langchain_core.utils.json import parse_partial_json

    if not text.strip():
        return {}
    try:
        parsed = parse_partial_json(text)
    except Exception:  # noqa: BLE001 — a draft that cannot be read waits for more
        return {}
    return parsed if isinstance(parsed, dict) else {}


class ToolArgStream:
    """Collects the argument deltas of the calls ``drafts`` watches, from the
    lead's message stream, and hands them on parsed and throttled.

    Anthropic streams a tool's input as JSON deltas (``tool_call_chunks``,
    keyed by the block's index; only the first names the tool). OpenAI does
    the same; Gemini sends the call whole in one chunk, which is simply the
    first and only partial. Either way the complete arguments follow from
    the updates stream (``whole``), so a provider that streams nothing still
    reaches the final frame.
    """

    def __init__(self, drafts: ToolDrafts, *, clock: Callable[[], float] = time.monotonic) -> None:
        self._drafts = drafts
        self._clock = clock
        # (message id, block index) → {"name", "id", "raw", "sent"}
        self._calls: dict[tuple[str, Any], dict[str, Any]] = {}
        self._last = 0.0

    async def feed(self, message: Any) -> None:
        for piece in getattr(message, "tool_call_chunks", None) or ():
            if not isinstance(piece, dict):
                continue
            key = (str(getattr(message, "id", "") or ""), piece.get("index") if piece.get("index") is not None else piece.get("id"))
            call = self._calls.get(key)
            if call is None:
                if not piece.get("name"):
                    continue  # a continuation of a call this never saw open
                call = self._calls[key] = {"name": piece["name"], "id": str(piece.get("id") or ""), "raw": "", "sent": -1}
            if call["name"] not in self._drafts.names:
                continue
            call["id"] = call["id"] or str(piece.get("id") or "")
            call["raw"] += str(piece.get("args") or "")
            await self._maybe_send(call)

    async def _maybe_send(self, call: dict[str, Any]) -> None:
        raw = call["raw"]
        if not call["id"] or len(raw) == call["sent"]:
            return
        now = self._clock()
        every = DRAFT_BIG_EVERY_S if len(raw) > DRAFT_BIG_CHARS else DRAFT_EVERY_S
        if call["sent"] >= 0 and now - self._last < every:
            return
        args = partial_arguments(raw)
        if not args:
            return
        call["sent"], self._last = len(raw), now
        await self._send(call["id"], call["name"], args, False)

    async def whole(self, name: str, args: Any, call_id: str) -> None:
        if name in self._drafts.names and isinstance(args, dict):
            await self._send(call_id, name, args, True)

    async def result(self, name: str, result: Any, call_id: str, is_error: bool) -> None:
        if name not in self._drafts.names:
            return
        try:
            await self._drafts.result(call_id, name, result, is_error)
        except Exception:  # noqa: BLE001 — a frame, never the run
            logger.debug("tool drafts: result failed", exc_info=True)

    async def _send(self, call_id: str, name: str, args: dict, whole: bool) -> None:
        try:
            await self._drafts.partial(call_id, name, args, whole)
        except Exception:  # noqa: BLE001 — a frame, never the run
            logger.debug("tool drafts: partial failed", exc_info=True)


class TurnClock:
    """Where one turn's wall-clock went, for the line logged at its end.

    The transcript already holds every timestamp; this prints the answer
    instead of leaving it to an evening with a SQL script. Tool calls are
    timed from the ``tool_use`` in the model's message to the matching
    ``tool`` message, so a sub-agent dispatch counts as one long tool call,
    which is what it costs the person waiting. Parallel calls overlap, so
    the tool total can exceed the turn — read it as "time the model was
    waiting on something", not as a partition of the turn.
    """

    SLOWEST_SHOWN = 3

    def __init__(self) -> None:
        self.started = time.perf_counter()
        self._open: dict[str, tuple[str, float]] = {}
        self._done: list[tuple[str, float]] = []

    def tool_started(self, name: str, tool_use_id: str) -> None:
        self._open[tool_use_id] = (name, time.perf_counter())

    def tool_finished(self, name: str, tool_use_id: str) -> None:
        opened = self._open.pop(tool_use_id, None)
        started = opened[1] if opened else time.perf_counter()
        self._done.append((opened[0] if opened else name, time.perf_counter() - started))

    def summary(self) -> str:
        elapsed = time.perf_counter() - self.started
        if not self._done:
            return f"turn {elapsed:.1f}s, no tool calls"
        tools = sum(seconds for _, seconds in self._done)
        slowest = ", ".join(
            f"{name} {seconds:.1f}s"
            for name, seconds in sorted(self._done, key=lambda item: -item[1])[: self.SLOWEST_SHOWN]
        )
        return (
            f"turn {elapsed:.1f}s: {len(self._done)} tool calls {tools:.1f}s "
            f"(slowest {slowest}), model+overhead ~{max(elapsed - tools, 0):.1f}s"
        )


async def stream_agent(
    agent: Any,
    prompt: str | list | Command | None,
    emit: Callable,
    *,
    on_artifact_chunk_event: str = AgentEvent.ARTIFACT_CHUNK,
    on_artifact_close: Callable,
    log_prefix: str = "agent-v1",
    config: dict | None = None,
    provider: Provider | None = None,
    model: ModelName | str = "",
    conversation_id: str = "",
    user_id: str = "",
    on_todo: Callable[[list], Awaitable[None]] | None = None,
    on_tool_use: Callable[[str, Any, str], Awaitable[None]] | None = None,
    on_tool_result: Callable[[str, Any, str, bool], Awaitable[None]] | None = None,
    on_pause: Callable[[list[dict]], Awaitable[None]] | None = None,
    drafts: ToolDrafts | None = None,
) -> list[dict]:
    """Drive one agent turn and translate its stream into Duct's SSE vocabulary.

    Emits the same ``AgentEvent`` values as the V3 (Claude Agent SDK) runners so
    the frontend is unchanged: AGENT_MESSAGE_CHUNK for prose, ARTIFACT_CHUNK for
    tokens inside ``<duct_artifact>``, THINKING_CHUNK for reasoning deltas,
    MESSAGE_STOP at the end of the turn.

    ``prompt`` is a user message, ``None`` to continue the thread, or a
    ``Command`` to resume it with answers — see ``_turn_input``.

    Returns the pauses the turn ended on: the run is parked on every one of
    them and continues only when each is resumed by id. They are emitted as
    their SSE events *before* MESSAGE_STOP, so the transcript closes the
    streaming bubble with the card already in place. An empty list means the
    turn ran to completion. ``on_pause`` receives the same list *before* the
    events go out — the answer route has to know what the run is parked on by
    the time a client could possibly reply, and a client replies fast.

    Custom stream chunks — anything a tool writes through LangGraph's stream
    writer — are forwarded when they carry an ``event``, so progress emitted
    from inside a tool (or a subagent's tool) reaches the UI on the same wire.

    The optional ``on_todo`` / ``on_tool_*`` hooks read the ``updates`` stream.
    They default to ``None``, so a caller that wants only prose gets exactly the
    behaviour this had before they existed.

    ``drafts`` receives the arguments of the tools it names while the lead
    model writes them (``ToolArgStream``). ``None``, the default, streams
    none: only an interactive chat that mounts such a tool passes one.
    """
    # What the model call in progress has said so far. A call that fails
    # part way is sent again by the retry layer, and the person had already
    # read its first words: MODEL_RETRYING carries these counts so the app
    # and the recorder take them back before the retry's answer arrives.
    said = {"text": 0, "thinking": 0}

    async def _say(text: str) -> None:
        said["text"] += len(text)
        await emit({"event": AgentEvent.AGENT_MESSAGE_CHUNK, "text": text})

    parser = DuctArtifactStreamParser(
        on_text=_say,
        on_artifact_chunk=lambda text: emit({"event": on_artifact_chunk_event, "text": text}),
        on_artifact_close=on_artifact_close,
        log_prefix=log_prefix,
    )

    # The turn is an `invoke_agent` span; each model call inside it is a
    # `chat` span from ReportedRetryMiddleware and each tool call a span from
    # its binder. See core/telemetry.py for where they go.
    usage = UsageTracker(model)
    # The summariser's text while its call streams; None when none is running.
    summary_parts: list[str] | None = None
    # Summaries already announced from the message stream whose state update
    # has yet to arrive — see where it is incremented.
    announced = 0
    clock = TurnClock()

    async def _compacted(summary: str) -> None:
        nonlocal summary_parts
        summary_parts = None
        await emit({"event": AgentEvent.CONTEXT_COMPACTED, "summary": summary})

    async def _on_compacted(summary: str) -> None:
        nonlocal announced
        if announced:
            announced -= 1
            return
        await _compacted(summary)

    arg_stream = ToolArgStream(drafts) if drafts is not None else None

    async def _timed_tool_use(name: str, tool_input: Any, tool_use_id: str) -> None:
        clock.tool_started(name, tool_use_id)
        if arg_stream is not None:
            await arg_stream.whole(name, tool_input, tool_use_id)
        if on_tool_use is not None:
            await on_tool_use(name, tool_input, tool_use_id)

    async def _timed_tool_result(name: str, result: Any, tool_use_id: str, is_error: bool) -> None:
        clock.tool_finished(name, tool_use_id)
        if on_tool_result is not None:
            await on_tool_result(name, result, tool_use_id, is_error)
        if arg_stream is not None:
            await arg_stream.result(name, result, tool_use_id, is_error)

    turn_config = dict(config or {})
    turn_config["metadata"] = {**(turn_config.get("metadata") or {}), _STREAMED: True}
    if conversation_id:
        from service.analytics import langchain_callback

        callback = langchain_callback(
            session_id=conversation_id,
            distinct_id=user_id,
        )
        if callback is not None:
            turn_config["callbacks"] = [*(turn_config.get("callbacks") or []), callback]

    with billed(emit), model_span(
        provider=(provider or Provider.ANTHROPIC).value,
        model=getattr(model, "value", model) or "unknown",
        operation=OP_INVOKE_AGENT,
        conversation_id=conversation_id,
        agent_name=log_prefix,
    ):
        pauses: list[dict] = []
        foreign_interrupts = 0
        try:
            async for mode, chunk in agent.astream(
                _turn_input(prompt),
                turn_config,
                stream_mode=["messages", "updates", "custom"],
            ):
                if mode == "custom":
                    if isinstance(chunk, dict) and chunk.get("event") == AgentEvent.AGENT_MESSAGE_CHUNK:
                        # Words written from inside the graph join the agent's own
                        # in order: the parser still holds the last characters of
                        # what the model just said, and an event sent straight out
                        # would land ahead of them.
                        await parser.feed(str(chunk.get("text") or ""))
                    elif isinstance(chunk, dict) and chunk.get("event") == AgentEvent.MODEL_RETRYING:
                        parser.discard(said["text"])
                        await emit({**chunk, "discard_text": said["text"], "discard_thinking": said["thinking"]})
                        said["text"] = said["thinking"] = 0
                    elif isinstance(chunk, dict) and chunk.get("event"):
                        await emit(dict(chunk))
                    continue
                if mode == "updates":
                    # A node finished: the model call that was speaking is done,
                    # and a retry from here on is a new call's.
                    said["text"] = said["thinking"] = 0
                    if isinstance(chunk, dict):
                        for item in chunk.get("__interrupt__") or ():
                            pause = pause_from_interrupt(item)
                            if pause is None:
                                foreign_interrupts += 1
                            else:
                                pauses.append(pause)
                    await _dispatch_updates(
                        chunk,
                        on_todo=on_todo,
                        on_tool_use=_timed_tool_use,
                        on_tool_result=_timed_tool_result,
                        on_compacted=_on_compacted,
                    )
                    continue
                if mode != "messages":
                    continue
                message, meta = chunk
                if not is_model_message(message):
                    # LangGraph's messages stream also carries any message a node
                    # *writes* — and SteerMiddleware writes the user's own words.
                    # Streamed on, a message typed mid-turn came back as a grey
                    # bubble, as if the agent had said it.
                    continue
                meta = meta if isinstance(meta, dict) else {}
                scope = _usage_scope(meta)
                if scope == "compaction" and summary_parts is None:
                    summary_parts = []
                    await emit({"event": AgentEvent.CONTEXT_COMPACTING})
                elif scope == "thread" and summary_parts is not None:
                    # deepagents summarises inside the model call it is about to
                    # make, so its state update lands only after the reply that
                    # already runs on the summary. Announced from the update, the
                    # divider would sit below that reply and the gauge would mark
                    # the new, smaller context stale. The reply's first chunk is
                    # when the summary took effect; the update is then skipped as
                    # a repeat. (LangChain's summariser has a node of its own,
                    # whose update arrives before any reply and announces it.)
                    announced += 1
                    await _compacted("".join(summary_parts).strip())
                if scope in _TRACKED_SCOPES and (counted := usage.feed(message, meta)) is not None:
                    await emit(counted)
                if scope == "compaction":
                    # The summariser's output is history, not a reply. It used to
                    # stream into the transcript as if the agent had said it.
                    summary_parts.append(split_chunk(message)[0])
                    continue
                if scope == "subagent":
                    # A subagent's tokens are its report to the *agent*, which
                    # relays what matters; ``_Biller`` counts them and nothing
                    # else happens. Streamed as prose they read as the agent talking —
                    # and a draft_post subagent's report is a whole PostDraft
                    # in JSON, which is how a raw payload landed in the chat.
                    continue
                text, thinking = split_chunk(message)
                if thinking:
                    said["thinking"] += len(thinking)
                    await emit({"event": AgentEvent.THINKING_CHUNK, "text": thinking})
                if text:
                    await parser.feed(text)
                if arg_stream is not None and scope == "thread":
                    await arg_stream.feed(message)
        except Exception:
            # A turn that fails still shows its last words: the parser holds
            # back a short tail, which only a flush lets out.
            await parser.flush()
            raise

    # The parser holds back the last few characters of every chunk in case they
    # are a split `<duct_artifact>` open tag, so a turn's tail only reaches the
    # stream on flush. Both V3 runners do this at their message_stop; V1 did
    # not, which silently truncated every turn by up to 14 characters — visible
    # as a short chat reply vanishing entirely.
    await parser.flush()
    if (counted := usage.flush()) is not None:
        await emit(counted)
    if on_pause is not None:
        await on_pause(list(pauses))
    for pause in pauses:
        await emit(dict(pause))
    if foreign_interrupts:
        # The thread is parked on something no card can answer. Say so rather
        # than leave the UI in "working" forever; the next user message starts
        # a fresh turn on the same thread.
        logger.warning("%s: %d interrupt(s) without a Duct event", log_prefix, foreign_interrupts)
        await emit({
            "event": AgentEvent.STEP_FAILED,
            "status": StepStatus.ERROR,
            "error": "The agent paused on something this app cannot answer. Try rephrasing.",
        })
    await emit({"event": AgentEvent.MESSAGE_STOP})
    logger.info("%s: %s", log_prefix, clock.summary())
    return pauses
