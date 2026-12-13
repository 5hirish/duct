"""The person: reads the chat as they would see it, reacts, and does the next thing.

They come with a goal, and every move starts from how what Duct just did lands
with them and whether it got them closer. Their last reactions are read back
to them, so someone who was annoyed two replies ago still is.

A model playing a person is politer than one, asks twice as many questions and
helps the agent along (https://arxiv.org/abs/2601.17087), so the prompt pulls
the other way, and the reviewers are asked whether the tester led the agent.

A behaviour (``skills/behaviour-*``) lays a temper over the persona: vague,
uncooperative, impatient (they read only what a first screen holds of each
document, and may leave) or adversarial. Leaving is kept on their last line
(``left``), so the review can say they walked away and why.

**They keep things back.** Their persona and the scenario list facts they say
only when asked (``Scenario.secrets``). A fact's ``tell`` showing up in a
message when Duct had asked nothing is the simulator breaking character, kept
on the line (``leaked``), and the run is invalid (``loop.py``): it tested a
person who tells everything, which nobody is.

They are a sub-agent of their own: this module builds their whole context
afresh every turn, the full persona first, so a long run does not drift, and
nothing a judge says ever reaches them.
"""

from __future__ import annotations

import re
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator

from tests.eval.qa.cards import CHANGES, Card
from tests.eval.qa.experts import picture
from tests.eval.qa.files import said
from tests.eval.qa.host import chat_state
from tests.eval.qa.model import Model, NoAnswer
from tests.eval.qa.scenario import Scenario
from tests.eval.qa.worlds import WORLDS

# How often a person who named no choice on a card is asked again.
ATTEMPTS = 3
MAX_ARTIFACT_CHARS = 12_000
MEMORY_ID = re.compile(r"\s*[(\[]m_[0-9a-f]{8}[)\]]")
# Duct asking the person for something, with or without a question mark: "It
# would also help to know if you changed anything" is a question (2026-12-12).
ASKS = re.compile(r"\?|\b(?:let me know|tell me|would (?:also )?help to know|do you (?:know|remember)|did you|have you|"
                  r"can you (?:share|tell|confirm)|if you (?:changed|know|remember))\b", re.I)

SYSTEM = """\
You are playing a real person who is using Duct, an app whose agents read their marketing tools, \
write posts and audit websites. You are testing it without saying so. Stay in character.

# Who you are
{persona}
The business above is only there to show your habits. Today yours is the one under "What you know".

# Your situation today
{person}

# What you came for
{goal}

# What you know about your business
{business}

# What you keep to yourself
Say each of these only when Duct asks about it, and only in your answer to that question. Never volunteer one, \
never hint at it, and never say you are keeping something back.
{kept}

# How you act
- Read what changed on the screen since your last move, and react to that as this person would: \
relieved, lost, suspicious, bored. Then do the one thing that gets you closer to what you came for.
- Write like someone typing between two other jobs: one or two short sentences, one thing at a \
time, no thanks, no praise, no summary of what Duct just said.
- If a word is unclear to this person, say so. If a claim sounds off, push on it. If it answered, \
move to what you would really do next. If it went off somewhere you didn't ask for, pull it back.
- Never help: don't suggest where to look, don't name the answer, don't correct its method. If you \
suspect something, ask about it only if this person would.
- Your patience is this person's. Two replies that bring you no closer, and you say so or leave.
- Stop when you have what you came for, or at the point this person would give up and close it.

# Cards
- Duct sometimes puts a card in front of you. Pick a choice by its exact label. Where a question has \
no choice that fits, answer in your own words, and if you were not told a fact, say you don't know.
- Before you let anything run, publish or change your account, read what the card says it will do. \
Say yes only if it is what you wanted and you understand it. Otherwise turn it down, or, for changes, \
ask about it first: they wait.
"""


class CardAnswer(BaseModel):
    card: str = Field(description="The card's first line, word for word.")
    answer: str = Field(description="A choice's exact label, or for a question your own words.")


class Move(BaseModel):
    """What goes through your head, then what you do."""

    reaction: str = Field(description="How what Duct just did lands with you, in your own words. One or two sentences.")
    goal: Literal["reached", "closer", "no closer", "out of reach"] = Field(
        description="Where you are now with what you came for.")
    kind: Literal["say", "answer", "stop"] = Field(
        description="answer to decide a card, stop when you are done or giving up, else say.")
    text: str = Field(default="", description="For say: the message. For stop: why, in one sentence.")
    answers: list[CardAnswer] = Field(default_factory=list, description="For answer: one per card.")

    @field_validator("text")
    @classmethod
    def _no_name(cls, text: str) -> str:
        # A model reading a script writes the speaker's name, and sometimes
        # nothing after it.
        return re.sub(r"^[A-Z][A-Za-z]*:\s*", "", text.strip())


@dataclass
class Turn:
    """A move, settled: what the person does, and each card with the choice they made."""

    kind: str
    text: str
    reaction: str
    goal: str
    picks: list[tuple[Card, str]] = field(default_factory=list)

    def as_dict(self) -> dict[str, Any]:
        return asdict(self) | {"picks": [card.as_dict() | {"choice": choice} for card, choice in self.picks]}

    def note(self, after: int) -> dict[str, Any]:
        """The line kept of it: for the person's next move, and for the reviewers."""
        did = self.text if self.kind == "say" else "; ".join(f"{c.asks} {choice}" for c, choice in self.picks)
        return {"after": after, "reaction": self.reaction, "goal": self.goal, "kind": self.kind, "did": did or self.text}


def next_turn(
    model: Model, scenario: Scenario, conversation: UUID, cards: list[Card], notes: list[dict], *,
    last: bool = False, window: Path | None = None,
) -> Turn:
    """What the person does now. Adds its line to ``notes``. ``last``: there
    is no time for another message, only to say whether they got there.
    ``window``: a picture of what is in front of them, when there is one."""
    from langchain_core.messages import HumanMessage, SystemMessage

    _, events = chat_state(conversation)
    dropped = f" and dropped in {', '.join(scenario.files)}" if scenario.files else ""
    screen = [f"You opened with: {scenario.began}{dropped}", *_screen(events, notes),
              *_work(conversation, scenario.reads_words)]
    if cards:
        screen.append("CARDS WAITING FOR YOU:\n" + "\n".join(c.shown() for c in cards))
    ask = "You have to go now. Did you get what you came for? (stop)" if last else "What do you do next?"
    messages = [
        SystemMessage(content=SYSTEM.format(persona=scenario.who, person=scenario.person, goal=scenario.goal,
                                             business=WORLDS[scenario.world].business(),
                                             kept="\n".join(f"- {s.fact}" for s in scenario.secrets) or "Nothing.")),
        HumanMessage(content=[
            {"type": "text", "text": "\n\n".join(screen)},
            *([{"type": "text", "text": "YOUR SCREEN RIGHT NOW:"}, picture(window)] if window else []),
            {"type": "text", "text": ask},
        ]),
    ]
    for _ in range(ATTEMPTS):
        move = model.ask(Move, messages)
        if last:
            move.kind = "stop"
        turn = _settle(move, cards)
        if isinstance(turn, Turn):
            note = turn.note(max((e.seq for e in events), default=0))
            # Told to go, they did not choose to leave.
            note["left"] = turn.kind == "stop" and not last and turn.goal != "reached"
            asked = any(c.kind == "question" for c in cards) or bool(ASKS.search(_last_said(events)))
            if spilled := leaked(note["did"], scenario.secrets, asked=asked):
                note["leaked"] = spilled
            notes.append(note)
            return turn
        messages.append(HumanMessage(content=f"{turn} What do you do?"))
    raise NoAnswer(f"the person never decided: {turn}")


def leaked(said: str, secrets, *, asked: bool) -> list[str]:
    """The kept-back facts these words give away when nobody asked for them."""
    if asked:
        return []
    words = said.casefold()
    return [s.key for s in secrets if s.tell.casefold() in words]


def _last_said(events: list) -> str:
    """What Duct said last, in the chat."""
    said = [e.data.get("text", "") for e in events if e.kind == "assistant" and (e.data or {}).get("text")]
    return said[-1] if said else ""


def _settle(move: Move, cards: list[Card]) -> Turn | str:
    """The move as something that can be done, or what is missing from it."""
    turn = Turn(move.kind, move.text, move.reaction, move.goal)
    if move.kind == "stop":
        return turn
    holding = [c for c in cards if c.kind != CHANGES]
    if move.kind == "say" and not holding:
        return turn if move.text else "You sent an empty message."
    # A run on hold takes an answer to every card it waits for, whatever the
    # move was called. A set of changes is decided only when the person does.
    given = {a.card.strip(): a.answer for a in move.answers}
    for card in holding or cards:
        said = given.get(card.asks) or (move.answers[0].answer if len(cards) == len(move.answers) == 1 else "")
        if not said and card.kind == CHANGES:
            continue
        choice = card.pick(said or (move.text if card.kind == "question" else "")) or (
            "I don't know" if card.kind == "question" else None)
        if choice is None:
            return f"The card \"{card.asks}\" needs one of: {'; '.join(card.choices)}. You wrote {said or 'nothing'!r}."
        turn.picks.append((card, choice))
    if turn.picks:
        turn.kind = "answer"
        return turn
    # Nothing left to decide, so whatever it answered is a message.
    turn.kind, turn.text = "say", move.text or " ".join(a.answer for a in move.answers)
    return turn if turn.text else "There is no card to answer, and you wrote nothing."


def _screen(events: list, notes: list[dict]) -> list[str]:
    lines, felt = [], list(notes)
    for event in events:
        while felt and felt[0]["after"] < event.seq:
            lines.append(_felt(felt.pop(0)))
        data = event.data or {}
        if event.kind == "user":
            # They know what is in their own files, as far as they ever looked.
            lines.append(f"YOU: {said(data.get('content')).split('<attachment')[0].strip()}")
        elif event.kind == "assistant" and data.get("text"):
            # The app draws these as small chips; spelled out, they read as code.
            lines.append(f"DUCT: {MEMORY_ID.sub('', data['text'])}")
        elif event.kind == "failure":
            lines.append(f"DUCT SHOWED AN ERROR: {data.get('error', '')}")
    return lines + [_felt(note) for note in felt]


def _felt(note: dict) -> str:
    did = f" You picked: {note['did']}" if note["kind"] == "answer" else ""
    return f"(YOU THOUGHT: {note['reaction']}{did})"


def _work(conversation: UUID, reads_words: int = 0) -> list[str]:
    from tests.eval.qa.evidence import works

    return [f"OPEN BESIDE THE CHAT, {where}:\n{first_screen(text, reads_words)}" for where, text in works(conversation)]


def first_screen(text: str, reads_words: int = 0) -> str:
    """What the person reads of one document: all of it, or for someone in a
    hurry the words a first screen holds, and how much more is below."""
    if not reads_words:
        return text[:MAX_ARTIFACT_CHARS]
    words = list(re.finditer(r"\S+", text))
    if len(words) <= reads_words:
        return text
    cut = words[reads_words - 1].end()
    return f"{text[:cut]}\n(…and {len(words) - reads_words:,} more words below. You have not scrolled.)"
