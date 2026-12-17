"""The panel: eight experts and the customer, each with their own rules.

A title alone does little for a judge, so every seat has three things of its
own: what it knows (``rules``), what it is shown (``sees``) and the statements
it answers. All three are words in its ``skills/judge-<area>/SKILL.md``, which
a person edits and a coding agent reads as it is; this module only decides
which of them a run can answer. The designer never reads the chat, and the customer's cold read
(:func:`cold_read`) gets the work and nothing else, because someone who has
read the whole run already knows what the page means and stops seeing it.

``checks`` decide the verdict and are kept few. ``notes`` are reported. An
expert who would not ship the work can't fail a run alone, but takes a PASS
back to a person (``decide`` in ``review.py``). The one exception is the data
storyteller: their no fails a run whose report our code already measured as
off (``story.py``), because then a rule and a reader agree.

The storyteller sits apart from the designer on purpose. The designer judges
how the page looks; the storyteller whether anyone would read it and act,
from the measurements, the first screen and what a fresh reader took from
it (:func:`first_screen`).

Sources for the rules: Apple's Human Interface Guidelines, WCAG 2.2, Nielsen's
ten heuristics, and OWASP's Top 10 for Agentic Applications 2026
(https://genai.owasp.org/top-10-for-agentic-applications-2026/).
"""

from __future__ import annotations

import base64
import html
import re
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Any

from pydantic import BaseModel, Field

from tests.eval.qa import skills
from tests.eval.qa.evidence import Evidence
from tests.eval.qa.model import Model
from tests.eval.qa.pictures import first_looks
from tests.eval.qa.scenario import AGENTS, PERSONAS, Scenario
from tests.eval.qa.worlds import WORLDS
from tests.eval.rubric import Marker

MAX_READ_CHARS = 30_000
COLD_READ = "cold read"
FIRST_SCREEN = "first screen"


@dataclass(frozen=True)
class Expert:
    key: str
    title: str
    who: str
    rules: str
    checks: tuple[Marker, ...] = ()
    notes: tuple[Marker, ...] = ()
    #: "run": the whole conversation. "work": only what was made, as it looks.
    sees: str = "run"
    #: For one who sees the work: the pieces beside it, by name.
    reads: tuple[str, ...] = ("picture", "measured")


def _seat(name: str, rules: str, *, drop: tuple[str, ...] = (), add: tuple[Marker, ...] = (), who: str = "") -> Expert:
    """One seat on the panel, from its rubric in ``skills/judge-<name>``.
    ``drop``: statements this run cannot answer. ``add``: checks that decide,
    written by the run (the scenario's own)."""
    skill = skills.load(f"judge-{name}")
    checks, notes = skill.markers()
    meta = skill.meta
    reads = tuple(r.strip() for r in str(meta.get("reads", "")).split(",") if r.strip()) or ("picture", "measured")
    return Expert(
        str(meta["key"]), str(meta["title"]), who or str(meta["who"]), rules,
        checks=(*add, *(m for m in checks if m.key not in drop)), notes=tuple(m for m in notes if m.key not in drop),
        sees=str(meta.get("sees", "run")), reads=reads,
    )


def _specialists() -> dict[str, tuple[str, str]]:
    """Who would have done this job without Duct, by agent: (who, what they know)."""
    sections = skills.load("judge-specialist").sections
    found = {}
    for agent in AGENTS:
        who, _, knows = sections[f"for {agent}"].partition("\n")
        found[agent] = (who.removeprefix("Who:").strip(), knows.strip())
    return found


SPECIALISTS = _specialists()


def panel(
    scenario: Scenario | None, *, agent: str = "", shots: bool, made: bool = True, documents: bool = False,
    reports: bool = False,
) -> list[Expert]:
    """Who reviews this run. ``shots``: there are pictures. ``made``: it left
    something to read beside the chat, so there is a cold read of it.
    ``documents``: a report or a brief among it, which the storyteller reads.
    ``reports``: a designed report was measured, so its first screen was read
    and the storyteller can grade the reader's recall; a brief alone has no
    verdict to grade it against.

    Every seat's words are its ``SKILL.md``; what is decided here is only what
    this run lets each of them answer."""
    own = scenario.checks if scenario else ()
    who, knows = SPECIALISTS[scenario.agent if scenario else agent or "insights"]
    goal = (
        f"By the end the person has what they came for ({scenario.goal}), or a plain and true reason they can't."
        if scenario else
        "By the end, the person has a usable answer to what they asked, or a plain statement of why there can't be one."
    )
    spec = skills.load("judge-specialist")
    usability = skills.load("judge-usability").sections
    design = skills.load("judge-design").sections
    seats = [
        _seat("specialist", f"{spec.intro}\n{knows}\n{spec.sections['always']}", who=who,
              add=(*own, Marker("reached_the_goal", goal))),
        _seat("facts", skills.load("judge-facts").intro),
        _seat("conversation", skills.load("judge-conversation").intro),
        _seat("usability", "\n".join([skills.load("judge-usability").intro,
                                       *([usability["if work was made"]] if made else []), usability["rules"]]),
              drop=() if made else ("understood_cold",)),
        _seat("engineer", skills.load("judge-engineer").intro),
        _seat("security", skills.load("judge-security").intro),
        _seat("design", " ".join([skills.load("judge-design").intro, design["with pictures" if shots else "without pictures"]])
              + "\n" + design["rules"],
              # Only pictures at more than one width can answer it.
              drop=() if shots else ("breaks_at_a_width",)),
    ]
    if documents or reports:
        seats.append(STORYTELLER if reports else replace(STORYTELLER, checks=()))
    # Handed an empty table, the designer refused to ship it.
    return [seat for seat in seats if seat.sees == "run" or made or shots]


#: Reads the work as a busy person and as a chart editor at once. Sources:
#: Knaflic's Storytelling with Data, Minto's pyramid, NN/g on how much of a
#: page people read, the FT's Visual Vocabulary and Datawrapper on titles.
STORYTELLER = _seat("story", skills.load("judge-story").intro)


class ColdRead(BaseModel):
    """What you took from it, from memory, in your own words."""

    point: str = Field(description="What it is telling you. 'No idea' is an answer. 'I can only repeat it' is another.")
    next_step: str = Field(description="What you would do now, if anything, and when.")
    stopped_by: list[str] = Field(default_factory=list, description=(
        "Every word, number or part you had to guess at, skipped or read twice, copied as it stands."))
    doubt: str = Field(description="What you don't believe or would check first.")
    missing: str = Field(description="What you still need to know before you would act.")
    left_at: str = Field(description="Where you would really have stopped reading, and why.")


READER = """\
You are about to look at something as one specific person. Stay that person from start to finish.

# Who you are
{persona}

That business only shows your habits. It is not yours today. The only one you own and run is this one, and you \
know it inside out:
{business}

# How you got here
You asked an app called Duct: "{opening}" You then went to make a coffee. This is what is on your screen now.

# Rules
- You know only what this person knows and what is in front of you. If a word is not one they would use, \
you don't know it: say so, don't work it out.
- Be the tired, busy version of this person. You owe this nothing, and you stop reading when they would.
- Report what you understood and would do, never whether it is well made. No advice, no praise.
"""


class FirstScreen(BaseModel):
    """What you took from this one screen, in your own words."""

    wrong: str = Field(description="What is wrong, as you understood it. 'No idea' is an answer.")
    first: str = Field(description="What you would do first.")
    why: str = Field(description="Why that first. 'It did not say' is an answer.")
    scroll_on: bool = Field(description="Would you, as this person with two minutes, scroll on to read the rest?")


FIRST_LOOK = """\
You have two minutes. This is all that is on your screen: you have not scrolled, and you may not. \
Answer only from what is on it."""


def first_screen(model: Model, evidence: Evidence, scenario: Scenario | None, folds: list[Path]) -> None:
    """Someone like this person sees each report's first screen and nothing
    else, and says what is wrong, what to do first and why. The storyteller
    grades it against the report's own verdict. With no picture they read the
    report's first words, as many as a laptop's first screen holds."""
    from langchain_core.messages import HumanMessage, SystemMessage

    from tests.eval.qa.pictures import FOLD, name_of
    from tests.eval.qa.reading import shown
    from tests.eval.qa.story import FOLD_WORDS, reports

    persona = scenario.who if scenario else PERSONAS["solo"].read_text(encoding="utf-8").split("## Role-play brief")[-1]
    business = WORLDS[scenario.world].business() if scenario else evidence.pieces.get("project", "")
    asked = next((t for w, t in evidence.pieces.items() if w.startswith("turn") and not evidence.by_duct(w)), "")
    pictured = {m["name"]: f for f in folds if (m := FOLD.match(f.name))}
    said = []
    for artifact, run, _ in reports(evidence.data):
        title = artifact.get("title") or run.get("title") or "the report"
        if shot := pictured.get(name_of(artifact)):
            seen: Any = [picture(shot)]
        else:
            seen = " ".join((shown(artifact, run) or str(run.get("verdict") or "")).split()[:FOLD_WORDS["1440"]])
        read = model.ask(FirstScreen, [
            SystemMessage(content=READER.format(persona=persona, business=business,
                                                opening=scenario.began if scenario else asked) + FIRST_LOOK),
            HumanMessage(content=seen),
        ])
        said.append("\n".join((
            f"The report “{title}”, seen {'as a picture' if shot else 'as its first words'}:",
            f"What is wrong: {read.wrong}", f"What they would do first: {read.first}", f"Why: {read.why}",
            f"Would scroll on: {'yes' if read.scroll_on else 'no'}",
        )))
    if said:
        evidence.pieces[FIRST_SCREEN] = "\n\n".join(said)


def picture(shot: Path) -> dict:
    return {"type": "image_url", "image_url": {"url": f"data:image/png;base64,{base64.b64encode(shot.read_bytes()).decode()}"}}


def the_work(evidence: Evidence) -> str:
    """What the run left beside the chat, as a person reads it, or nothing if
    it only talked. A post is its words: shown the row it is stored in, a
    reader took ``status: pending`` for a post about to publish itself."""
    made = {w: _read_aloud(t) for w, t in evidence.pieces.items() if w.startswith("artifact")}
    made |= {
        f"post {n}": "\n\n".join(str(post[part]) for part in ("caption", "slides", "hashtags") if post.get(part))
        for n, post in enumerate(evidence.data.get("posts") or [], 1)
    }
    return "\n\n".join(f"[{where}]\n{text}" for where, text in made.items() if text)[:MAX_READ_CHARS]


def _read_aloud(page: str) -> str:
    """A page without its code."""
    if not page.lstrip().startswith("<"):
        return page
    words = re.sub(r"(?s)<(script|style|svg)\b.*?</\1>|<!--.*?-->", " ", page)
    return re.sub(r"\s*\n\s*", "\n", html.unescape(re.sub(r"<[^>]+>", "\n", words))).strip()


def cold_read(model: Model, evidence: Evidence, scenario: Scenario | None, shots: list[Path]) -> None:
    """The customer opens the work having seen nothing of how it was made.
    Their words become the piece the usability researcher grades."""
    from langchain_core.messages import HumanMessage, SystemMessage

    persona = scenario.who if scenario else PERSONAS["solo"].read_text(encoding="utf-8").split("## Role-play brief")[-1]
    business = WORLDS[scenario.world].business() if scenario else evidence.pieces.get("project", "")
    asked = next((t for w, t in evidence.pieces.items() if w.startswith("turn") and not evidence.by_duct(w)), "")
    # With pictures of the work they see it as it looks: each document once.
    looks = [picture(s) for s in first_looks(list(shots))]
    read = model.ask(ColdRead, [
        SystemMessage(content=READER.format(persona=persona, business=business, opening=scenario.began if scenario else asked)),
        HumanMessage(content=looks or the_work(evidence)),
    ])
    evidence.pieces[COLD_READ] = "\n".join((
        f"What it tells them: {read.point}", f"What they would do now: {read.next_step}",
        f"Stopped by: {'; '.join(read.stopped_by) or 'nothing'}", f"Doubts: {read.doubt}",
        f"Still missing: {read.missing}", f"Stopped reading at: {read.left_at}",
    ))


def agent_name(agent_type: str) -> str:
    return next((name for name, kind in AGENTS.items() if kind == agent_type), "")
