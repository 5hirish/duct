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
"""

from __future__ import annotations

from collections.abc import Callable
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
