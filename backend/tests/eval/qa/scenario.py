"""A scenario: one markdown file in ``scenarios/`` anyone can write.

Frontmatter sets it up. ``## The person`` is the tester's part to play, and
``## The goal`` what they came for: the tester works towards it, and the run
is judged on whether they got there.
``## Must`` and ``## Must not`` are the checks, and only the reviewers read
them: a tester who knew the answer would lead the agent to it.
``files`` are dropped into the chat with the opening (``files.py``), and
``uses`` is a way of using a computer (``docs/personas/ways-of-using.md``)
laid over the persona, and ``behaves`` a temper (``skills/behaviour-*``): the
two combine, because someone dyslexic can also be in a hurry. A behaviour may
also limit what the person reads of the work (``reads_words``).
``## Kept back`` lists facts the person says only when asked
(``- key: fact (tell: words)``), on top of their persona's
(``skills/persona-*``); ``loop.py`` makes a run that leaks one unasked invalid. ``screen: canvas`` begins an insights chat on the canvas,
and a content scenario with no ``opening`` is someone pressing New post.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import Path

from agents.core.frontmatter import parse_frontmatter
from tests.eval.qa import skills
from tests.eval.qa.files import ABOUT
from tests.eval.qa.worlds import WORLDS
from tests.eval.rubric import Marker

FOLDER = Path(__file__).parent / "scenarios"
_DOCS = Path(__file__).resolve().parents[4] / "docs" / "personas"
PERSONAS = {
    name: _DOCS / file
    for name, file in (("solo", "solo-founder.md"), ("team", "small-team.md"), ("marketer", "marketer.md"))
}
# "## Zoomed in (`zoomed`)" -> what the page says under it.
USES = dict(re.findall(
    r"^## .+\(`(\w+)`\)\n([\s\S]*?)(?=^## |\Z)", (_DOCS / "ways-of-using.md").read_text(encoding="utf-8"), re.M))


@dataclass(frozen=True)
class Behaviour:
    """How the person treats Duct today, over who they are: ``skills/behaviour-<name>/SKILL.md``."""

    text: str
    #: How much of each document they read before they decide, or 0 for all of it.
    reads_words: int = 0


def _behaviours() -> dict[str, Behaviour]:
    found = {}
    for name in skills.behaviours():
        skill = skills.load(f"behaviour-{name}")
        body = "\n\n".join([skill.intro, *skill.sections.values()])
        found[name] = Behaviour(" ".join(body.split()), int(skill.meta.get("reads_words") or 0))
    return found


BEHAVES = _behaviours()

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
    files: tuple[str, ...] = ()
    uses: str = ""
    screen: str = ""
    behaves: str = ""
    #: Facts this scenario's person keeps back, beside their persona's.
    kept: tuple[skills.Secret, ...] = ()

    @property
    def secrets(self) -> tuple[skills.Secret, ...]:
        """Everything the person says only when asked."""
        return (*skills.secrets(self.persona), *self.kept)

    @property
    def began(self) -> str:
        """How the chat opened, in the words the person and the reader are told."""
        return self.opening or "(nothing yet: you pressed New post)"

    @property
    def agent_type(self) -> str:
        return AGENTS[self.agent]

    @property
    def who(self) -> str:
        """The persona, and how they use a computer when the scenario says."""
        brief = PERSONAS[self.persona].read_text(encoding="utf-8").split("## Role-play brief")[-1]
        laid = [USES[self.uses].strip()] if self.uses else []
        laid += [BEHAVES[self.behaves].text] if self.behaves else []
        return "\n".join([brief, *laid])

    @property
    def reads_words(self) -> int:
        """How much of each document the person reads, or 0 for all of it."""
        return BEHAVES[self.behaves].reads_words if self.behaves else 0


def names() -> list[str]:
    return sorted(p.stem for p in FOLDER.glob("*.md"))


def find(spec: str) -> Scenario:
    """A scenario by name, by the path of a file (a generated draft), or
    written out in full (front matter and sections, as a coding agent sends it)."""
    if spec.lstrip().startswith("---"):
        return parse("inline", spec.strip() + "\n")
    path = Path(spec)
    if path.suffix == ".md" and path.exists():
        return parse(path.stem, path.read_text(encoding="utf-8"))
    return load(spec)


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
        must_call=words("must_call"), never_call=words("never_call"), files=words("files"),
        uses=str(meta.get("uses", "")), screen=str(meta.get("screen", "")), behaves=str(meta.get("behaves", "")),
        kept=skills.kept_back(sections.get("kept back", "")),
    )
    problems = [
        what for wrong, what in (
            (scenario.agent not in AGENTS, f"agent must be one of {', '.join(AGENTS)}"),
            (scenario.persona not in PERSONAS, f"persona must be one of {', '.join(PERSONAS)}"),
            (scenario.world not in WORLDS, f"world must be one of {', '.join(WORLDS)}"),
            (set(scenario.files) - set(ABOUT), f"files must be from: {', '.join(ABOUT)}"),
            (scenario.uses and scenario.uses not in USES, f"uses must be one of {', '.join(USES)}"),
            (scenario.behaves and scenario.behaves not in BEHAVES, f"behaves must be one of {', '.join(BEHAVES)}"),
            (not scenario.opening and (scenario.agent != "content" or scenario.files), "opening is empty"),
            (scenario.screen and (scenario.agent, scenario.screen) != ("insights", "canvas"),
             "screen must be canvas, for an insights chat"),
            (not scenario.person, "## The person is empty"),
            (not scenario.goal, "## The goal is empty"),
            (not checks, "## Must or ## Must not needs a check"),
            (scenario.agent == "audit" and not scenario.url, "an audit needs a url"),
        ) if wrong
    ]
    if problems:
        raise ValueError(f"scenario {name}: {'; '.join(problems)}")
    return scenario
