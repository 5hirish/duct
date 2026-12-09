"""The composer's dials while a chat is open: which tier, how hard it thinks.

Both used to bind when the session was built, so a person who moved the dial
in the middle of a chat watched it move and got the same model back until they
opened the thread again (2026-12-10). Now the choice that rides on a message is
the one that answers it.

Three parts, each in the layer that knows its half:

* **The route** (``routes/agents.py``) calls ``redial`` for every chat message.
  It compares what the message asks for, and the models the person has saved,
  with what the session runs on. A difference is resolved through the same
  function that opened the session, so a tier with no key steps down here as it
  does there.
* **The session** carries the answer (``next_run``) to the loop.
* **The loop** (``DeepSession``) takes it at the start of the next turn and asks
  the runner to build its agent again on the same thread. Built again, not
  patched: the prompt (a model that cannot see pictures), the search tool, the
  sub-agents, the fallback and the quota bookkeeping all follow from the model,
  and this is exactly what reopening the thread does.

A turn in progress keeps the model it began with, so a message steered into one
is answered by that model and the turn after it moves. An answer to a card
never moves it either: it continues a tool call the old model made.

A session with no ``resolve_run`` cannot be moved: the public teaser, which is
on Duct's key, and every scheduled run.
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Callable, Mapping
from contextlib import contextmanager
from dataclasses import dataclass
from typing import Any

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class Dials:
    """What a session runs on, in the person's terms. ``models`` is their saved
    tier map and engine, so a model changed in Settings reaches an open chat;
    ``providers`` is whose keys they hold (names, never a key), so a key added
    for a tier that had none does too."""

    tier: str = ""
    thinking: str = ""
    models: tuple = ()
    providers: frozenset = frozenset()


@dataclass(frozen=True)
class NextRun:
    """A resolved run waiting for the next turn. ``run`` is what the session's
    resolver returned (``JobRun``, ``InsightsRun``): provider, model, key."""

    run: Any
    dials: Dials
    before: Dials


@dataclass(frozen=True)
class Rebuilt:
    """What a runner hands the loop after building its agent on a new run."""

    agent: Any
    provider: Any
    model: Any
    summariser: Any
    #: For the CONTEXT row a session review reads.
    system_prompt: str = ""
    thinking: str = ""
    api_key: str = ""


def _saved_models(user_id: Any) -> tuple:
    from service.model_settings import get_model_settings

    saved = get_model_settings(user_id)
    return (saved.engine, *sorted(saved.tiers.items()))


def _providers(user_id: Any, keys: Mapping | None) -> frozenset:
    from service.provider_keys import stored_providers_for

    brought = {provider for provider, key in (keys or {}).items() if (key or "").strip()}
    return frozenset(str(getattr(p, "value", p)) for p in brought | stored_providers_for(user_id))


def arm(session: Any, *, tier: str, thinking: str, resolve_run: Callable[[str, Mapping], Any]) -> None:
    """Remember what a session opened on, and how to resolve another.

    ``resolve_run(tier, keys)`` is the agent's own resolution, the one that
    opened the session. Synchronous: it reads saved settings and keys."""
    if session is None:
        return
    owner = getattr(session, "user_id", None)
    session.dials = Dials(
        tier=tier, thinking=thinking, models=_saved_models(owner),
        providers=_providers(owner, getattr(session, "lent_keys", None)),
    )
    session.resolve_run = resolve_run


async def redial(session: Any, *, tier: str | None, thinking: str | None, keys: Mapping | None = None) -> None:
    """Move the session to what this message asks for, from its next turn.

    ``None`` is a client that does not say, and keeps what the session has.
    Never raises: with no key for the new choice the chat carries on with the
    model it has, and the next message tries again."""
    resolve_run = getattr(session, "resolve_run", None)
    before = getattr(session, "dials", None)
    if resolve_run is None or before is None:
        return

    def _resolve() -> NextRun | None:
        owner = getattr(session, "user_id", None)
        wanted = Dials(
            tier=before.tier if tier is None else tier,
            thinking=before.thinking if thinking is None else thinking,
            models=_saved_models(owner),
            providers=_providers(owner, keys),
        )
        if wanted == before:
            return None
        return NextRun(run=resolve_run(wanted.tier, dict(keys or {})), dials=wanted, before=before)

    try:
        # Off the event loop: it reads the database on every message.
        following = await asyncio.to_thread(_resolve)
    except Exception:  # noqa: BLE001 — a dial that cannot be honoured never costs the message
        logger.warning("dials: session %s keeps its model", getattr(session, "session_id", ""), exc_info=True)
        return
    if following is None:
        return
    session.dials = following.dials
    session.next_run = following
    logger.info(
        "dials: session %s moves to %s (tier=%s thinking=%s)",
        getattr(session, "session_id", ""), getattr(following.run, "model", ""),
        following.dials.tier or "auto", following.dials.thinking or "default",
    )


@contextmanager
def moving(runner: Any):
    """A runner's own fields, put back if building its agent on them fails, so
    a chat that stays on the old model stays on all of it."""
    held = dict(vars(runner))
    try:
        yield runner
    except BaseException:
        vars(runner).clear()
        vars(runner).update(held)
        raise


def take_next_run(session: Any) -> NextRun | None:
    """The waiting run, once."""
    following = getattr(session, "next_run", None)
    if following is not None:
        session.next_run = None
    return following


__all__ = ["Dials", "NextRun", "Rebuilt", "arm", "moving", "redial", "take_next_run"]
