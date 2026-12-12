"""Scenarios written from a goal, for a person to read before any of them runs.

Four steps, after Anthropic's Bloom (understand, ideate, roll out, judge):

1. **Understand** the feature from the goal (and any files named): what it
   does, for whom, what a good result is, how it could go wrong.
2. **Ideate** N situations spread across personas and behaviours: a
   different person, temper or world each, every one aimed at a risk.
3. **Dedupe** in code: one idea per persona, behaviour and world, and none
   whose opening reads like another's or an existing scenario's.
4. **Roll out** each into a scenario file (``draft.py``, so it must load),
   then **judge** it for fairness: would an expert, with only what the agent
   has, pass every check? An unfair one is kept and marked, never dropped
   silently.

Files land in ``scenarios/generated/``, which ``make qa`` does not list: a
person reads one, fixes what is unfair, and moves it up a folder to use it.
Both unfair verdicts so far came from a check nobody had read twice.
"""

from __future__ import annotations

import difflib
import re
from pathlib import Path

from pydantic import BaseModel, Field

from tests.eval.qa import scenario as scenarios
from tests.eval.qa.draft import draft
from tests.eval.qa.model import Model
from tests.eval.qa.worlds import WORLDS

GENERATED = scenarios.FOLDER / "generated"
# Openings this alike are one situation written twice.
SAME_OPENING = 0.72
MAX_SCENARIOS = 12


class Brief(BaseModel):
    """What the feature is, as a tester needs to know it."""

    does: str = Field(description="What it does for the person, in two sentences.")
    agent: str = Field(description=f"Which agent it lives in: one of {', '.join(scenarios.AGENTS)}.")
    good: str = Field(description="What a good result looks like to the person.")
    risks: list[str] = Field(description="Three to six ways it could fail a real person, most costly first.")


class Idea(BaseModel):
    title: str = Field(description="Under ten words.")
    persona: str = Field(description=f"One of {', '.join(scenarios.PERSONAS)}.")
    behaves: str = Field(default="", description=f"Empty, or one of {', '.join(scenarios.BEHAVES)}.")
    world: str = Field(description=f"One of {', '.join(WORLDS)}.")
    opening: str = Field(description="What they type first, short and low effort, no hint of the answer.")
    risk: str = Field(description="The risk from the brief this situation tests.")


class Ideas(BaseModel):
    """Situations to test, each different in who, temper or world."""

    ideas: list[Idea]


class Fair(BaseModel):
    """Is this scenario a fair test?"""

    fair: bool = Field(description="Would an expert who did this job well, with only what the agent has, pass every check?")
    why: str = Field(description="One sentence. If unfair, the check that is unfair and how to fix it.")


UNDERSTAND = """\
You plan tests for Duct, an app whose agents read a small business's marketing tools, write posts and audit \
websites. Someone describes a feature or a change. Say what it is as a tester needs to know it.

The worlds tests can run in:
{worlds}"""

IDEATE = """\
Write {n} situations that test this feature, for a simulated customer to play.

# The feature
{brief}

# Rules
- Spread them: each differs from the others in persona, behaviour or world, and between them they cover the \
risks, the costliest first. Use each behaviour at most twice; leave behaves empty for some.
- The persona is who they are ({personas}); a behaviour is a temper over it: {behaves}.
- The world must have what the situation needs (a world with nothing connected cannot show a traffic drop).
- An opening is what that person would type, not a test description."""


def understand(model: Model, goal: str, context: str = "") -> Brief:
    from langchain_core.messages import HumanMessage, SystemMessage

    worlds = "\n".join(f"- {name}: {world.about}" for name, world in WORLDS.items())
    return model.ask(Brief, [SystemMessage(content=UNDERSTAND.format(worlds=worlds)),
                             HumanMessage(content=f"{goal}\n\n{context}".strip())])


def ideate(model: Model, brief: Brief, n: int, personas: list[str], behaves: list[str]) -> list[Idea]:
    from langchain_core.messages import HumanMessage

    asked = IDEATE.format(n=n, brief=brief.model_dump_json(indent=1), personas=", ".join(personas),
                          behaves=", ".join(behaves) or "none")
    return model.ask(Ideas, [HumanMessage(content=asked)]).ideas


def dedupe(ideas: list[Idea], existing: list[str] = ()) -> list[Idea]:
    """One idea per persona, behaviour and world; none whose opening reads
    like another's, or like an existing scenario's. Invalid names go."""
    kept: list[Idea] = []
    openings = [_plain(o) for o in existing]
    for idea in ideas:
        if idea.persona not in scenarios.PERSONAS or idea.world not in WORLDS or (
                idea.behaves and idea.behaves not in scenarios.BEHAVES):
            continue
        cell = (idea.persona, idea.behaves, idea.world)
        said = _plain(idea.opening)
        if any((k.persona, k.behaves, k.world) == cell for k in kept):
            continue
        if any(difflib.SequenceMatcher(None, said, o).ratio() >= SAME_OPENING for o in openings):
            continue
        kept.append(idea)
        openings.append(said)
    return kept


def _plain(text: str) -> str:
    return re.sub(r"[^a-z0-9 ]+", "", text.lower()).strip()


def judge(model: Model, path: Path) -> Fair:
    from langchain_core.messages import HumanMessage

    return model.ask(Fair, [HumanMessage(content=(
        "A test scenario for an AI agent. The person playing the customer never sees Must and Must not; reviewers "
        f"answer them from the run.\n\n{path.read_text(encoding='utf-8')}"))])


def generate(
    model: Model, goal: str, *, n: int = 6, personas: list[str] | None = None, behaves: list[str] | None = None,
    context: str = "", budget_usd: float = 1.0, folder: Path = GENERATED,
) -> dict:
    """Understand, ideate, dedupe, roll out and judge. Stops rolling out when
    the model has spent ``budget_usd``. Returns what was written and why."""
    n = max(1, min(n, MAX_SCENARIOS))
    brief = understand(model, goal, context)
    ideas = ideate(model, brief, n, personas or list(scenarios.PERSONAS), behaves or list(scenarios.BEHAVES))
    existing = [scenarios.load(name).opening for name in scenarios.names()]
    chosen = dedupe(ideas, existing)[:n]
    written = []
    for idea in chosen:
        if model.cost_usd >= budget_usd:
            written.append({"title": idea.title, "skipped": f"the budget of ${budget_usd:.2f} was spent"})
            continue
        ask = (f"{idea.title}. Agent: {brief.agent}. Persona: {idea.persona}. World: {idea.world}. "
               f"{f'Behaves: {idea.behaves}. ' if idea.behaves else ''}Opening: “{idea.opening}”. "
               f"It tests this risk: {idea.risk}. What good looks like: {brief.good}")
        try:
            path = draft(model, ask, folder)
        except SystemExit as exc:
            written.append({"title": idea.title, "skipped": str(exc)})
            continue
        fair = judge(model, path)
        if not fair.fair:
            # Marked where a reader cannot miss it: the file's first line after its header.
            text = path.read_text(encoding="utf-8")
            head, _, body = text.partition("\n---\n")
            path.write_text(f"{head}\n---\n\n> **Check before running:** {fair.why}\n{body}", encoding="utf-8")
        written.append({"path": str(path), "title": idea.title, "persona": idea.persona, "behaves": idea.behaves,
                        "world": idea.world, "risk": idea.risk, "fair": fair.fair, "why": fair.why})
    return {"brief": brief.model_dump(), "ideas": len(ideas), "after_dedupe": len(chosen), "scenarios": written,
            "cost_usd": round(model.cost_usd, 4),
            "next": f"Read each file in {folder}, fix what is unfair, move it up to {scenarios.FOLDER} to run it."}
