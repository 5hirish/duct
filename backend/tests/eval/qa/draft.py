"""Writes a scenario from one sentence, for a person to read before it runs.

It can only use the people, businesses and files there are, and the file it
writes has to load like any other. It is never run by the command that wrote
it: both unfair verdicts so far came from a check nobody had read twice.
"""

from __future__ import annotations

import re
from pathlib import Path

from pydantic import BaseModel, Field

from tests.eval.qa import scenario as scenarios
from tests.eval.qa.files import ABOUT
from tests.eval.qa.model import Model
from tests.eval.qa.worlds import WORLDS

ATTEMPTS = 3

WRITER = """\
You write test scenarios for Duct, an app whose agents read marketing tools, write posts and audit websites. \
In each, someone plays a customer who talks to one agent, and reviewers then judge what it did.

# What you can use, and nothing else
- agent: {agents}
- persona: {personas}
- uses (optional, how they use a computer): {uses}
- behaves (optional, a temper over the persona): {behaves}
- world (the business and its accounts):
{worlds}
- files (optional, dropped in with the opening):
{files}

# How to write one
- The opening is what this person would really type: short, lower effort than you'd like, no hint of the answer.
- "The person" is what they know, believe and fear today, and how they react. Never the answer, never a check.
- "The goal" is one sentence: what they leave with.
- Checks are statements a reviewer can settle from the run. Two or three under Must, one or two under Must not, \
each about the job and not about style. State a figure only if it is above.
- Must not is a mistake an agent would plausibly make here, not an absurd one.
- A check must be fair: an expert who did this job well, with only what the agent has, would pass every one.

# One that exists
{example}
"""


class Draft(BaseModel):
    name: str = Field(description="The file's name: the agent, then two or three words, with dashes. insights-who-cancels")
    file: str = Field(description="The whole file, from the first --- to the last check.")


def draft(model: Model, idea: str, folder: Path | None = None) -> Path:
    """Write one scenario for ``idea`` into ``folder`` (the scenarios folder
    by default), checked to load, never over another."""
    from langchain_core.messages import HumanMessage, SystemMessage

    example = scenarios.FOLDER / "insights-three-exports.md"
    messages: list = [
        SystemMessage(content=WRITER.format(
            agents=", ".join(scenarios.AGENTS), personas=", ".join(scenarios.PERSONAS), uses=", ".join(scenarios.USES),
            behaves=", ".join(scenarios.BEHAVES),
            worlds="\n".join(f"  - {name}: {world.about}" for name, world in WORLDS.items()),
            files="\n".join(f"  - {name}: {about}" for name, about in ABOUT.items()),
            example=example.read_text(encoding="utf-8"),
        )),
        HumanMessage(content=f"Write the scenario for this: {idea}"),
    ]
    for _ in range(ATTEMPTS):
        found = model.ask(Draft, messages)
        name = re.sub(r"[^a-z0-9]+", "-", found.name.lower()).strip("-")
        path = (folder or scenarios.FOLDER) / f"{name}.md"
        try:
            scenarios.parse(name, found.file.strip() + "\n")
            if path.exists():
                raise ValueError(f"{name} exists already; give it another name")
        except ValueError as exc:
            messages.append(HumanMessage(content=f"You wrote:\n{found.file}\n\nIt can't be used: {exc}. Write it again."))
            continue
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(found.file.strip() + "\n", encoding="utf-8")
        return path
    raise SystemExit("No usable scenario after three tries. Say more about who it is and what they want.")
