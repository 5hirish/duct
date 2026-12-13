"""The QA agent's people and rubrics, as ``SKILL.md`` files anyone can read.

Three shelves in ``skills/``, each folder one Agent Skill (front matter
``name`` and ``description``), so Claude Code and Gemini CLI read them as they
are and a person edits words, never Python:

* ``persona-<id>``    who the simulated customer is: points at the persona
                      page in ``docs/personas/`` (written once, there) and
                      adds the facts the customer keeps back until asked
* ``behaviour-<name>`` a temper laid over any persona: vague, uncooperative,
                      impatient, adversarial
* ``judge-<area>``    one judge's rubric: who they are, their rules, and the
                      statements they answer, under headings that say what
                      each does to the verdict

Nothing here chooses: the loop in code picks which file applies (the
scenario names the persona and the behaviour, the run decides the panel), so
no model spends a turn deciding which skill to load.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from functools import cache
from pathlib import Path

from agents.core.frontmatter import parse_frontmatter
from tests.eval.rubric import Marker

SHELF = Path(__file__).parent / "skills"
# A judge's statements, by what each does to the verdict.
HEADINGS = {
    "fails the run if true": ("checks", "forbidden"),
    "fails the run if false": ("checks", "required"),
    "noted if true": ("notes", "forbidden"),
    "noted if false": ("notes", "required"),
}
# "- key: what it says (tell: words)" under ## Kept back.
_KEPT = re.compile(r"^- (\w+): (.+?)\s*\(tell: ([^)]+)\)\s*$", re.M)
_MARKER = re.compile(r"^- (\w+): (.+)$", re.M)


@dataclass(frozen=True)
class Secret:
    """A fact the customer keeps back until Duct asks. ``tell`` is words only
    saying it would use: seen in a message nobody asked for, the customer
    broke character and the run proves nothing (``loop.py``)."""

    key: str
    fact: str
    tell: str


@dataclass(frozen=True)
class Skill:
    name: str
    description: str
    meta: dict
    #: The text before the first ``##``.
    intro: str
    #: ``## Heading`` (lower case) -> what is under it.
    sections: dict[str, str]

    def markers(self) -> tuple[tuple[Marker, ...], tuple[Marker, ...]]:
        """The statements a judge answers: (checks that decide, notes)."""
        found: dict[str, list[Marker]] = {"checks": [], "notes": []}
        # In the file's order, which is the order the judge reads them in.
        for heading, text in self.sections.items():
            if heading not in HEADINGS:
                continue
            shelf, kind = HEADINGS[heading]
            for key, said in _MARKER.findall(text):
                found[shelf].append(Marker(key, " ".join(said.split()), kind))
        return tuple(found["checks"]), tuple(found["notes"])

    def secrets(self) -> tuple[Secret, ...]:
        return kept_back(self.sections.get("kept back", ""))


def kept_back(text: str) -> tuple[Secret, ...]:
    """The facts listed under a ``## Kept back`` heading."""
    return tuple(Secret(k, " ".join(f.split()), t.strip()) for k, f, t in _KEPT.findall(text))


def parse(name: str, text: str) -> Skill:
    meta, body = parse_frontmatter(text)
    if meta.get("name") != name or not meta.get("description"):
        raise ValueError(f"skill {name}: its front matter needs name: {name} and a description")
    parts = re.split(r"^## (.+)\n", body, flags=re.M)
    sections = {title.strip().lower(): content.strip() for title, content in zip(parts[1::2], parts[2::2])}
    return Skill(name, str(meta["description"]), meta.get("metadata") or {}, parts[0].strip(), sections)


@cache
def load(name: str) -> Skill:
    path = SHELF / name / "SKILL.md"
    if not path.exists():
        raise KeyError(f"no skill {name!r}; there are: {', '.join(names())}")
    return parse(name, path.read_text(encoding="utf-8"))


def names(prefix: str = "") -> list[str]:
    return sorted(p.parent.name for p in SHELF.glob(f"{prefix}*/SKILL.md"))


def behaviours() -> list[str]:
    return [n.removeprefix("behaviour-") for n in names("behaviour-")]


def secrets(persona: str) -> tuple[Secret, ...]:
    return load(f"persona-{persona}").secrets()
