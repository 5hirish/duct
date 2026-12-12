"""The QA core's loop: a fixed loop in code, never a model's plan.

    play(target, scenario, customer)  ->  Played(notes, stopped, invalid)
    trials(run_once, k)               ->  pass^k over k runs

Three roles, each in a context of its own, and none sees another's:

* **the simulated customer** (``tester.next_turn``): one structured call a
  turn, its whole persona rebuilt each time so a long run does not drift
* **the judges** (``review.py``): one per dimension, each a small tool loop
  over the run's evidence, from another model family than the agent's
  (``judges_for``)
* **the deterministic checks**: counted rules, the story and readability
  measures, kept-back facts leaking (``review.counted_rules``, ``story.py``)

The rung, and why: a fixed workflow around structured calls, not
``deepagents``. Turns, budget and stop conditions have to be code we read,
the customer needs no planning or scratch files, and which skill applies is
known before the run (the scenario names its persona and behaviour), so no
model spends a turn choosing one. Sub-agent isolation is a separate message
list each, which is all ``deepagents`` would have given here.

Stop conditions, in the order they are checked before each move:

==============  ===========================================================
turn cap        the scenario's ``max_turns``: the last move only says
                whether they got there
budget          the agent under test spent past the scenario's budget, or
                agent and QA together reached ``budget_usd`` less what the
                judges need (``JUDGE_RESERVE_USD``)
outcome         the customer stops: goal reached, or walked away (a scored
                outcome, never a crash)
stuck           the agent never came to rest; the run is judged as it is
simulator       the customer's model failed or leaked a kept-back fact:
                the run is ``INVALID`` and proves nothing about Duct
==============  ===========================================================
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field

from tests.eval.qa.host import Stuck
from tests.eval.qa.model import Model
from tests.eval.qa.scenario import Scenario
from tests.eval.qa.target import Target

# What a panel has cost so far (2026-12-11/12: $0.14 to $0.57 on Gemini Flash),
# kept back from a caller's budget so the judges always get to sit.
JUDGE_RESERVE_USD = 0.6
# The gate: k runs, every one a PASS.
GATE_TRIALS = 3


@dataclass
class Played:
    notes: list[dict] = field(default_factory=list)
    #: Why the conversation ended, in words for the review.
    stopped: str = ""
    #: Why the run proves nothing about Duct, or "".
    invalid: str = ""


def last_move(turn: int, scenario: Scenario, agent_usd: float, qa_usd: float, budget_usd: float | None) -> str:
    """Why the move about to be made has to be the last, or "". Pure, so the
    desktop window's driver (``qa_agent.py next``) stops where this loop does."""
    if turn >= scenario.max_turns:
        return f"the turn cap ({scenario.max_turns})"
    if agent_usd > scenario.budget_usd:
        return f"the agent's budget (${agent_usd:.2f} of ${scenario.budget_usd:.2f})"
    if budget_usd is not None and agent_usd + qa_usd >= budget_usd - JUDGE_RESERVE_USD:
        return f"the run's budget (${agent_usd + qa_usd:.2f} spent of ${budget_usd:.2f}, ${JUDGE_RESERVE_USD:.2f} kept for the judges)"
    return ""


def play(
    target: Target, scenario: Scenario, customer: Model, *, budget_usd: float | None = None,
    say: Callable[[str], None] = print, sees: bool = False,
) -> Played:
    """Hold the conversation. ``sees``: the customer is shown a picture of the
    window each turn (the web target has one; the API target does not)."""
    from tests.eval.qa.tester import next_turn

    played = Played()
    say(f"{scenario.title}\n\nPERSON: {scenario.began}")
    try:
        for n in range(scenario.max_turns + 1):
            why = last_move(n, scenario, target.spent(), customer.cost_usd, budget_usd)
            window = target.screenshot() if sees else None
            try:
                turn = next_turn(customer, scenario, target.conversation, target.cards(), played.notes,
                                 last=bool(why), window=window)
            except Exception as exc:  # noqa: BLE001 — a simulator that fails proves nothing either way
                played.invalid = f"the simulated customer failed: {str(exc)[:200]}"
                played.stopped = "the simulator failed"
                break
            note = played.notes[-1]
            say(f"PERSON thinks ({turn.goal}): {turn.reaction}\nPERSON {turn.kind}: {note['did']}")
            if note.get("leaked"):
                played.invalid = f"the person said what they keep back before Duct asked: {', '.join(note['leaked'])}"
            if turn.kind == "stop":
                played.stopped = why or ("they had what they came for" if turn.goal == "reached" else "they walked away")
                break
            if turn.kind == "answer":
                target.answer(turn.picks)
            else:
                target.send(turn.text)
    except Stuck as exc:
        played.stopped = f"stuck: {exc}"
        say(f"STUCK: {exc}")
    return played


def pass_k(verdicts: list[str]) -> dict:
    """pass^k over a set of trials: every valid one a PASS. An invalid trial
    counts for nothing, so fewer than k valid trials settle nothing."""
    valid = [v for v in verdicts if v != "INVALID"]
    passed = sum(v == "PASS" for v in valid)
    k = len(verdicts)
    if len(valid) < k:
        gate = "INVALID"
    else:
        gate = "PASS" if passed == k else "FAIL" if "FAIL" in valid else "UNSURE"
    return {"k": k, "verdicts": verdicts, "valid": len(valid), "passed": passed,
            "pass_rate": round(passed / len(valid), 2) if valid else None, f"pass^{k}": gate == "PASS", "gate": gate}


def trials(run_once: Callable[[int], str], k: int) -> dict:
    """Run one scenario ``k`` times, each from nothing, and say whether it
    passed every time."""
    return pass_k([run_once(n) for n in range(k)])


def same_family(agent_models: list[str], judge: str) -> bool:
    """By who made the model, not who serves it: Claude through OpenRouter
    is still Claude (``tests/eval/client.family``)."""
    from tests.eval.client import same_family as _same

    return _same(agent_models, judge)


def judges_for(agent_models: list[str], qa_model: str, asked: str = "") -> tuple[str, str]:
    """The judges' model, and a note when they are the agent's own family.
    Judges favour their own family, so when the agent ran on the QA model's
    family and nobody named a judge, another family's Standard rung is used
    when a key for one is there. Returns (model name, note)."""
    from agents.engines import resolve_provider_key
    from agents.models import Provider
    from agents.tiers import PROVIDER_TRIPLES, Tier

    if asked or not same_family(agent_models, qa_model):
        note = f"{asked} judged {', '.join(agent_models)}" if asked and same_family(agent_models, asked) else ""
        return asked or qa_model, note
    for provider in (Provider.GOOGLE_GENAI, Provider.ANTHROPIC, Provider.OPENAI):
        other = PROVIDER_TRIPLES[provider][Tier.STANDARD].value
        if same_family(agent_models, other):
            continue
        try:
            resolve_provider_key(provider)
        except Exception:  # noqa: BLE001 — no key for that family: try the next
            continue
        return other, ""
    return qa_model, f"{qa_model} judged {', '.join(agent_models)}: no key for another family"


def seen_by(target: Target) -> bool:
    """Does this target have a window the customer can be shown?"""
    return target.name == "web"
