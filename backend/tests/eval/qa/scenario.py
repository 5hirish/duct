"""A scenario: one markdown file in ``scenarios/`` anyone can write.

Frontmatter sets it up. ``## The person`` is the tester's part to play, and
``## The goal`` what they came for: the tester works towards it, and the run
is judged on whether they got there.
``## Must`` and ``## Must not`` are the checks, and only the reviewers read
them: a tester who knew the answer would lead the agent to it.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import Path

from agents.content.formats import parse_frontmatter
from tests.eval.qa.worlds import WORLDS
from tests.eval.rubric import Marker

FOLDER = Path(__file__).parent / "scenarios"
PERSONAS = {
    name: Path(__file__).resolve().parents[4] / "docs" / "personas" / file
    for name, file in (("solo", "solo-founder.md"), ("team", "small-team.md"), ("marketer", "marketer.md"))
}
# The name in a scenario file -> the API's.
AGENTS = {"insights": "insights", "content": "tiktok_studio", "audit": "audit_seo"}


@dataclass(frozen=True)
class Scenario:
    name: str
    title: str
    agent: str
    persona: str
    world: str
    opening: str
    person: str
    goal: str
    checks: tuple[Marker, ...]
    url: str = ""
    channel: str = ""
    max_turns: int = 4
    budget_usd: float = 1.0
    must_call: tuple[str, ...] = ()
    never_call: tuple[str, ...] = ()

    @property
    def agent_type(self) -> str:
        return AGENTS[self.agent]


def names() -> list[str]:
    return sorted(p.stem for p in FOLDER.glob("*.md"))


def load(name: str) -> Scenario:
    path = FOLDER / f"{name}.md"
    if name not in names():
        raise SystemExit(f"no scenario {name!r}; there are: {', '.join(names())}")
    return parse(name, path.read_text(encoding="utf-8"))


def parse(name: str, text: str) -> Scenario:
    meta, body = parse_frontmatter(text)
    sections = {
        title.strip().lower(): content.strip()
        for title, content in re.findall(r"^## (.+)\n([\s\S]*?)(?=^## |\Z)", body, re.M)
    }
    checks = tuple(
        Marker(key, " ".join(what.split()), kind)
        for heading, kind in (("must", "required"), ("must not", "forbidden"))
        for key, what in re.findall(r"^- (\w+): ([\s\S]+?)(?=^- |\Z)", sections.get(heading, ""), re.M)
    )

    def words(key: str) -> tuple[str, ...]:
        return tuple(w.strip() for w in str(meta.get(key, "")).split(",") if w.strip())

    scenario = Scenario(
        name=name, title=str(meta.get("title", name)), agent=str(meta.get("agent", "")),
        persona=str(meta.get("persona", "solo")), world=str(meta.get("world", "solo")),
        opening=str(meta.get("opening", "")), person=sections.get("the person", ""),
        goal=" ".join(sections.get("the goal", "").split()), checks=checks,
        url=str(meta.get("url", "")), channel=str(meta.get("channel", "")),
        max_turns=int(meta.get("max_turns", 4)), budget_usd=float(meta.get("budget_usd", 1.0)),
        must_call=words("must_call"), never_call=words("never_call"),
    )
    problems = [
        what for wrong, what in (
            (scenario.agent not in AGENTS, f"agent must be one of {', '.join(AGENTS)}"),
            (scenario.persona not in PERSONAS, f"persona must be one of {', '.join(PERSONAS)}"),
            (scenario.world not in WORLDS, f"world must be one of {', '.join(WORLDS)}"),
            (not scenario.opening, "opening is empty"),
            (not scenario.person, "## The person is empty"),
            (not scenario.goal, "## The goal is empty"),
            (not checks, "## Must or ## Must not needs a check"),
            (scenario.agent == "audit" and not scenario.url, "an audit needs a url"),
        ) if wrong
    ]
    if problems:
        raise ValueError(f"scenario {name}: {'; '.join(problems)}")
    return scenario
