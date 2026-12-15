"""Who a judge reads as: the persona's own role-play brief, from ``docs/personas/``.

Narrow markers say whether a run did the steps we wrote down; they cannot say
whether the person who asked got what they came for. Graders that read as the
person and hold the work to their goal (HealthBench, 2025) agree with experts
about as often as experts agree with each other, so each eval job is also
read as the customer reads it (``customer_markers``), in that person's voice.

The brief is read from the persona page, never copied, so a persona that
changes changes every judge with it. Its first sentence names the persona's
own business, which is not the business an eval's world invents, so the judge
is told to run the business in the project's facts instead; its closing
instructions are for walking a screen out loud, so they are left out.
"""

from __future__ import annotations

import re
from functools import cache
from pathlib import Path

from tests.eval.rubric import Marker

PERSONAS = Path(__file__).resolve().parents[3] / "docs" / "personas"
#: A persona id (``docs/personas/README.md``) and the page that holds its brief.
PAGES = {"solo": "solo-founder.md", "team": "small-team.md", "marketer": "marketer.md"}
GOAL_MARKER = "served_the_goal"
#: How each persona stands to the business an eval invents: Priya runs it,
#: Sam runs its marketing for the owner, the team's owner approves the spend.
ROLES = {
    "solo": "you run the business in the project's facts",
    "marketer": "you run the marketing of the business in the project's facts, for its owner",
    "team": "you run the business in the project's facts with a small team",
}
#: Where a brief stops describing the person and starts telling a reader how to walk a screen.
_WALK = re.compile(r"\bWalk the screen\b")


@cache
def brief(persona: str) -> str:
    """The persona's role-play brief, as its page writes it."""
    text = (PERSONAS / PAGES[persona]).read_text(encoding="utf-8")
    found = re.search(r"## Role-play brief\s+```text\n(.*?)```", text, re.DOTALL)
    if not found:
        raise ValueError(f"no role-play brief in {PAGES[persona]}")
    return " ".join(found.group(1).split())


def judge_persona(persona: str) -> str:
    """The brief as a judge reads it: the person, in the eval's business."""
    full = brief(persona)
    person = _WALK.split(full)[0].strip()
    act = ("You asked for what is in front of you and will act on it as it is: read for whether it "
           "answers what you asked, whether it is true, and whether you could use it today.")
    if not person.startswith("You are "):
        # A brief of several people (``team``): the owner reads, the one who
        # approves every cost; what the brief says of them, not their business.
        owner = re.search(r"\b([A-Z]{3,}), \d+, owns [^.]*\.(.*?)(?=\b[A-Z]{3,}, \d+,|\Z)", person, re.DOTALL)
        if not owner:
            raise ValueError(f"no owner in the {persona} brief")
        name = owner.group(1).title()
        return f"You are {name}, the owner, and {ROLES[persona]}. Of you, the brief says: {owner.group(2).strip()} {act}"
    first, _, rest = person.partition(". ")
    name = first.split(",")[0].removeprefix("You are ").strip()
    return f"You are {name}, and {ROLES[persona]}. {rest} {act}"


def customer_markers(question: str) -> tuple[Marker, ...]:
    """The customer's own verdict on a run, as four yes-or-no questions read in
    their voice: did they find the answer, do they know what to do, could they
    read it, and is their problem solved. Four binary questions, not one
    score: a checklist of small decisions is read more reliably than a scale
    (TICK, 2024). Advisory until the judge's verdicts on them are checked
    against people's (``tests/eval/calibration.py``)."""
    asked = f"what you asked (\"{question}\")"
    return (
        Marker("finds_the_answer", f"You find the answer to {asked} in the first lines of the chat or at the top "
               "of what is on the board, without hunting for it.", kind="advisory"),
        Marker("knows_what_to_do", "You know what to do next, and it is something you could start today with "
               "what you have.", kind="advisory"),
        Marker("easy_to_read", "You can read it as it is: no jargon you would have to decode, no figure you "
               "would have to work out yourself, nothing you would skip because it is too long.", kind="advisory"),
        Marker(GOAL_MARKER, f"It solves the problem behind {asked}, not a nearby one, well enough that you would "
               "act on it without checking it somewhere else first.", kind="advisory"),
    )
