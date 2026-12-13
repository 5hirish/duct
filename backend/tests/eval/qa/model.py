"""The model behind the tester and the reviewers, and what it has cost.

Gemini's Standard rung by default: good enough to follow an argument through a
long transcript, reads pictures, and cheap enough that a whole review costs
less than the run it reads. It goes through Duct's own transport, like the
text judge, so a key or a retry behaves here as it does in a session.
"""

from __future__ import annotations

import threading
import time
from typing import Any, TypeVar

from pydantic import BaseModel, ValidationError

ATTEMPTS = 3
# How long to wait out a busy provider: one 503 threw away a ten-minute run.
WAITS = (5, 20, 60)
T = TypeVar("T", bound=BaseModel)


class NoAnswer(RuntimeError):
    """The model answered, but never in the shape it was asked for."""


class Model:
    def __init__(self, name: str = "", *, llm: Any = None) -> None:
        from agents.models import Provider
        from agents.tiers import PROVIDER_TRIPLES, Tier

        self.name = name or PROVIDER_TRIPLES[Provider.GOOGLE_GENAI][Tier.STANDARD].value
        self.cost_usd = 0.0
        self.tokens = {"in": 0, "cached": 0, "out": 0, "calls": 0}
        self._lock = threading.Lock()
        if llm is None:
            from agents.core.lc import resolve_chat_model
            from agents.engines import resolve_provider_key
            from agents.models import provider_of

            provider = provider_of(self.name) or Provider.GOOGLE_GENAI
            llm = resolve_chat_model(
                provider, self.name, resolve_provider_key(provider).key, temperature=0.2, thinking="balanced",
            )
        self.llm = llm

    def call(self, messages: list, tools: list, *, force: str = "") -> Any:
        """One turn with tools. ``force`` names the one it has to call."""
        from agents.core.errors import is_retryable
        from agents.models import cost_usd

        bound = self.llm.bind_tools(tools, **({"tool_choice": force} if force else {}))
        for wait in (*WAITS, None):
            try:
                reply = bound.invoke(messages)
                break
            except Exception as exc:
                if wait is None or not is_retryable(exc):
                    raise
                time.sleep(wait)
        used = reply.usage_metadata or {}
        read, wrote = used.get("input_tokens", 0), used.get("output_tokens", 0)
        cached = (used.get("input_token_details") or {}).get("cache_read", 0)
        cost = cost_usd(self.name, input_tokens=read, output_tokens=wrote, cache_read_tokens=cached)
        with self._lock:
            self.cost_usd += cost or 0.0
            for key, n in (("in", read), ("cached", cached), ("out", wrote), ("calls", 1)):
                self.tokens[key] += n
        return reply

    def ask(self, shape: type[T], messages: list) -> T:
        """One answer in ``shape``."""
        for _ in range(ATTEMPTS):
            reply = self.call(messages, [shape], force=shape.__name__)
            for call in reply.tool_calls:
                try:
                    return shape.model_validate(call["args"])
                except ValidationError:
                    continue
        raise NoAnswer(f"{self.name} never answered as {shape.__name__}")
