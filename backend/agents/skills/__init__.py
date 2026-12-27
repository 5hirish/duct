"""The skills Duct ships: one folder each, for a kind of job.

A skill is how to do one job well (plan the month's posts, say): when it is
wanted, the steps, and which tools it works with. The agent on the canvas
stays the one who works out what the person is after; a skill is what it reads
once it knows. Its name and one line are in the prompt, the rest and the tools
arrive when it is loaded (``LoadTools``, ``agents/core/deferred_tools.py``), so
a skill nobody needs today costs a line.

``library/<name>/SKILL.md`` is an ordinary Agent Skill (agentskills.io): the
folder is the ``name``, ``description`` says what it does, when to use it and
what it is not for, and Duct's own three facts sit under ``metadata``, the key
the convention leaves free, so a file here works elsewhere and one from
elsewhere needs only those three lines:

* ``title``: what a person calls it;
* ``publisher``: who stands behind it. ``Duct`` for every one here;
* ``include_tools``: the tools it works with, by name, a space between;
* ``loads`` (optional): skills that come with it in the same LoadTools call,
  a space between. A type of artifact (``report``) brings the craft every
  page is held to (``ui-ux``, ``readability``, ``accessibility``), because a
  sentence asking the model to load them too was read only after the first
  load, cost a second round trip, and was sometimes skipped (2026-12-12);
* ``listed`` (optional, ``no``): left out of the prompt's list. A craft skill
  is never the job, only how a job's page is made; it still loads by name.

**A skill carries words, never authority.** ``include_tools`` picks from what
the runner already built for this chat (``agents/insights/v1/runner.py``); a
name it did not build is not mounted, and the gates (a person accepts a plan,
spends and publishes) are the tools' own code. That is what lets a skill come
from a person or a store later without a second look at what it may do.

**Writing one** (the evidence: ``docs/engineering/agent-engineering.md``,
"Skills"): one job a skill, a fast path for the small version of it, what to do
when a step fails, and a "Done when" that points back at the person's goal.
Short beats complete. Two skills a model could confuse each say, in the
description, what they are not for.

**Adding one:** the folder here, its tools and rules where the canvas builds them
(``agents/content/v1/skills.py``; a job that is another agent's own is built
by that agent and handed in, as the audit's is), its words for people
in ``app/src/lib/skills.js`` (the Toolbox). ``tests/test_skills.py`` holds the
three together.

Domain code: no framework import.
"""

from __future__ import annotations

from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any

from agents.core.frontmatter import parse_frontmatter

SKILL_DIR = Path(__file__).resolve().parent / "library"
SKILL_FILE = "SKILL.md"
PUBLISHER_DUCT = "Duct"

CONTENT_PLANNER = "content-planner"
POST_WRITER = "post-writer"
VIDEO_EDITOR = "video-editor"
VISUALS = "visuals"
#: The page artifacts: a type each, and the craft both load beside it.
REPORT = "report"
DASHBOARD = "dashboard"
DOCUMENT = "document"
#: A piece to show or send (agents/artifacts/artboard.py): its own look, so
#: not the craft skills, which are Duct's.
DESIGN = "design"
UI_UX = "ui-ux"
READABILITY = "readability"
#: An app the person uses (a keyword explorer): React source and its run.
APP = "app"
#: WCAG 2.2 AA as checks: contrast, names, keyboard, targets, reflow.
ACCESSIBILITY = "accessibility"
#: The SEO audit as a job on the canvas: the audit's own crawl, evidence
#: checks and scoring (agents/audit/v1/canvas.py), never a second audit.
SITE_AUDIT = "site-audit"


@dataclass(frozen=True)
class Skill:
    name: str
    title: str
    description: str        # when to load it, as the model reads it
    publisher: str
    tools: tuple[str, ...]
    body: str               # the steps, read when it is loaded
    loads: tuple[str, ...] = ()   # skills that come with it
    listed: bool = True           # named in the prompt's list


def load_skill(path: Path) -> Skill:
    """One skill from its ``SKILL.md``. Raises ValueError naming the skill when
    its header is missing something, which is how the tests keep the shelf whole."""
    header, body = parse_frontmatter(path.read_text(encoding="utf-8"))
    ours = header.get("metadata")
    facts = {**header, **(ours if isinstance(ours, dict) else {})}
    folder = path.parent.name
    missing = [key for key in ("name", "description", "title", "publisher", "include_tools") if not facts.get(key)]
    if missing or not body.strip():
        raise ValueError(f"{folder}: the skill has no {', '.join(missing) or 'instructions'}")
    if facts["name"] != folder:
        raise ValueError(f"{folder}: the skill is named {facts['name']!r}; name and folder must match")
    return Skill(
        name=str(facts["name"]), title=str(facts["title"]), description=str(facts["description"]),
        publisher=str(facts["publisher"]), tools=tuple(str(facts["include_tools"]).split()), body=body.strip(),
        loads=tuple(str(facts.get("loads") or "").split()),
        listed=str(facts.get("listed", "yes")).strip().lower() not in ("no", "false"),
    )


def with_companions(names: Any, skills: dict[str, Skill] | None = None) -> list[str]:
    """``names`` and every skill they bring, in order, each once: what one
    LoadTools call loads. Follows ``loads`` all the way down (``report``
    brings ``ui-ux``, which brings ``accessibility``); a name that is not a
    skill is kept as it is, for the caller to answer."""
    shelf = builtin_skills() if skills is None else skills
    out: list[str] = []
    todo = list(names or ())
    while todo:
        name = todo.pop(0)
        if name in out:
            continue
        out.append(name)
        todo.extend(shelf[name].loads if name in shelf else ())
    return out


@lru_cache(maxsize=1)
def builtin_skills() -> dict[str, Skill]:
    """Every skill Duct ships, by name, in name order."""
    return {skill.name: skill for skill in map(load_skill, sorted(SKILL_DIR.glob(f"*/{SKILL_FILE}")))}


def skill_reference(name: str, file: str) -> str:
    """A reference file beside a skill's ``SKILL.md``, read with it: the app
    skill's ``kit.md``, which app/scripts/build-frame-kit.mjs writes from the
    kit's own components. Its generated-file comment is for people, not the
    model, so it is left out."""
    text = (SKILL_DIR / name / file).read_text(encoding="utf-8")
    return "\n".join(line for line in text.splitlines() if not line.startswith("<!--")).strip()


def skill_guidance(skill: Skill, *rules: str) -> str:
    """What loading the skill answers: its steps, then ``rules`` its tools hold
    the work to. In a tag of its own, so it reads as one thing among the
    chat's other words, and closed by the line that keeps it in its place: a
    recipe read last is easily taken for the job itself."""
    inside = "\n\n".join(part.strip() for part in (skill.body, *rules) if part.strip())
    return (
        f'<skill name="{skill.name}">\n{inside}\n</skill>\n\n'
        "That is how this one job is done. What it is for is still the goal you settled with the "
        "person: where a step does not serve it, skip the step. Their next message may be about "
        "something else, and then the skill is not."
    )


def skills_index(names: tuple[str, ...]) -> str:
    """The prompt's list of the skills this chat can load, or '' for none.

    Fixed strings only, as ``agents.core.prompts.toolset_index``: which skills
    a chat has is a handful of cached prefixes, never one per project."""
    listed = [skill for name, skill in builtin_skills().items() if name in names and skill.listed]
    if not listed:
        return ""
    return "\n".join([
        "## Skills",
        "",
        "A skill is how Duct does one kind of job well: the steps, the rules and the "
        "tools for it. Settle what the person is after first, then read this list before "
        "the first step of the work. If a line covers the job, load that skill with "
        "**LoadTools**, by its name, and work by it, not from memory; its tools come "
        "with it. If none does, work as you would: most questions need no skill. If one "
        "you are working by is no longer above in the chat, load it again before you go on.",
        "",
        *(f"- `{skill.name}`: {skill.description}" for skill in listed),
    ])


__all__ = [
    "ACCESSIBILITY", "APP", "CONTENT_PLANNER", "DASHBOARD", "DOCUMENT", "POST_WRITER", "PUBLISHER_DUCT", "READABILITY", "REPORT", "SITE_AUDIT", "UI_UX", "VIDEO_EDITOR", "VISUALS", "Skill", "builtin_skills", "load_skill",
    "skill_guidance", "skill_reference", "skills_index", "with_companions",
]
