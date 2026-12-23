"""Bill a run for every model call it makes, at whatever depth.

Duct's own count (``TOKEN_USAGE``, ``agents/core/lc.UsageTracker``) is read off
the graph's message stream, and LangGraph leaves a nested graph's messages out
of that stream unless ``subgraphs`` is asked for. ``stream_agent`` does not ask,
so a sub-agent's calls are missing from it: seen on 2026-12-11, when a run
whose specialist made two of its four calls was billed for two. A comparison
of one agent with a team cannot be read off a count that leaves the team out.

This listens where LangChain reports every finished call, through a context
variable, so it follows the run into its sub-agents and needs nothing from
the product. Each trial runs on its own thread and loop, so each has its own.

It also says **what a run sent**, by part (:func:`watch`). A provider reports
how many tokens a call read, never what they were, so nothing told a long
system prompt from a large pull, and each fix for one (a shorter prompt, a
pull kept out of the thread, a script that reads the rows instead of the
model) was argued without knowing which the bill was made of.
"""

from __future__ import annotations

import json
from collections.abc import Callable, Sequence
from contextvars import ContextVar
from typing import Any

from langchain_core.callbacks import BaseCallbackHandler
from langchain_core.tracers.context import register_configure_hook

from agents.models import cost_usd


class _Meter(BaseCallbackHandler):
    #: On the run's own loop, in order, so two calls ending together cannot
    #: lose one another's figures.
    run_inline = True

    def __init__(self, model: str, bill: Callable[[dict], None]) -> None:
        self._model = model
        self._bill = bill

    def on_llm_end(self, response: Any, **_kwargs: Any) -> None:
        for generations in response.generations:
            for generation in generations:
                usage = getattr(getattr(generation, "message", None), "usage_metadata", None) or {}
                details = usage.get("input_token_details") or {}
                counts = {
                    "input_tokens": int(usage.get("input_tokens") or 0),
                    "output_tokens": int(usage.get("output_tokens") or 0),
                    "cache_read_tokens": int(details.get("cache_read") or 0),
                    "cache_creation_tokens": int(details.get("cache_creation") or 0),
                }
                self._bill({**counts, "cost_usd": cost_usd(self._model, **counts)})


_METER: ContextVar[_Meter | None] = ContextVar("eval_meter", default=None)
register_configure_hook(_METER, inheritable=True)


def meter(model: str, bill: Callable[[dict], None]) -> None:
    """From here on, in this context, ``bill`` is called once per model call
    with its tokens and its cost at ``model``'s price."""
    _METER.set(_Meter(model, bill))


#: The parts of one request to a model. ``turns`` is everything said in the
#: thread: the person's messages (the project's context rides in the first)
#: and the model's own, tool calls included.
SYSTEM, TOOLS, RESULTS, TURNS = "system", "tools", "results", "turns"
PARTS = (SYSTEM, TOOLS, RESULTS, TURNS)

_PART_OF = {"system": SYSTEM, "tool": RESULTS}


def _chars(value: Any) -> int:
    """How much text ``value`` is: a string as it stands, anything else as the
    JSON a provider is sent."""
    return len(value) if isinstance(value, str) else len(json.dumps(value, default=str))


def sent_chars(messages: Sequence[Any], tools: Sequence[Any] = ()) -> dict[str, int]:
    """The characters of one request, by part.

    Characters, because a tokenizer is the provider's and differs by model. It
    undercounts ``results``: rows of figures run to more tokens a character
    than prose does, so a pull's share of the bill is somewhat above its share
    here.
    """
    out = dict.fromkeys(PARTS, 0)
    for message in messages:
        part = _PART_OF.get(getattr(message, "type", ""), TURNS)
        out[part] += _chars(message.content) + sum(_chars(call) for call in getattr(message, "tool_calls", None) or ())
    out[TOOLS] = sum(_chars(tool) for tool in tools)
    return out


class _Sent(BaseCallbackHandler):
    run_inline = True

    def __init__(self, tally: dict[str, int]) -> None:
        self._tally = tally

    def on_chat_model_start(self, serialized: Any, messages: Any, **kwargs: Any) -> None:  # noqa: ARG002
        tools = (kwargs.get("invocation_params") or {}).get("tools") or ()
        for request in messages:
            for part, chars in sent_chars(request, tools).items():
                self._tally[part] = self._tally.get(part, 0) + chars


_SENT: ContextVar[_Sent | None] = ContextVar("eval_sent", default=None)
register_configure_hook(_SENT, inheritable=True)


def watch(tally: dict[str, int]) -> None:
    """From here on, in this context, every request to a model adds its
    characters to ``tally`` by part: summed over the run's calls, so a system
    prompt sent twelve times counts twelve times. That is what was sent, not
    what it cost: a part the provider read from its cache is billed at a
    fraction, which the report's cache share says beside it."""
    _SENT.set(_Sent(tally))


def unwatch() -> None:
    """Stop counting: what follows a run in the same context (its judge) is
    not the run."""
    _SENT.set(None)
