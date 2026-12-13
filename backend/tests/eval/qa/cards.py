"""The cards Duct waits on a person for, each as a question with its choices.

Five of them: a question, which account, a request to connect a tool, a tool
that needs a yes, and a set of changes. The tester picks a choice by its
label; :attr:`Card.sends` is what the app sends for it, and the desktop suite
clicks it instead (``decide`` in ``desktop/e2e/app.mjs``), so ``asks`` is the
card's own title, word for word.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Any
from uuid import UUID

APPROVE, REJECT, SKIP = "Approve", "Reject", "Skip"
# Changes wait without holding the chat up: the person may talk first.
CHANGES = "changes"


@dataclass(frozen=True)
class Card:
    kind: str
    asks: str
    choices: tuple[str, ...] = ()
    about: str = ""
    # The pause it answers, or the set of changes it decides.
    id: str = ""
    sends: dict[str, dict[str, Any]] = field(default_factory=dict)

    def pick(self, answer: str) -> str | None:
        """The choice these words name, or None. A question takes any words."""
        said = answer.strip()
        if self.kind == "question":
            return said or None
        same = [c for c in self.choices if c.casefold() == said.casefold()]
        near = [c for c in self.choices if said and (said.casefold() in c.casefold() or c.casefold() in said.casefold())]
        return same[0] if same else near[0] if len(near) == 1 else None

    def as_dict(self) -> dict[str, Any]:
        return asdict(self)

    def shown(self) -> str:
        choices = f"\n  choices: {'; '.join(self.choices)}" if self.choices else ""
        return f"- {self.asks}" + (f"\n  {self.about}" if self.about else "") + choices


def from_pause(pause: dict[str, Any]) -> list[Card]:
    """One thing a run is parked on, as the event Duct emitted for it."""
    from agents.core.events import AgentEvent

    at = str(pause.get("interrupt_id") or "")
    match pause["event"]:
        case AgentEvent.QUESTIONS_REQUIRED:
            return [
                Card("question", q["question"], tuple(
                    str(o.get("label", "")) if isinstance(o, dict) else str(o) for o in q.get("options") or []
                ), id=at)
                for q in pause.get("questions") or []
            ]
        case AgentEvent.ACCOUNT_SELECTION_REQUIRED:
            sends = {
                f"{a['account_name']} {a['account_id']}".strip(): {k: a[k] for k in ("account_id", "account_name")}
                for a in pause["candidates"]
            } | {SKIP: {}}
            return [Card("account", f"Which {pause['label']} account should Duct use?", tuple(sends), id=at, sends=sends)]
        case AgentEvent.CONNECTION_REQUIRED:
            # Connecting takes a real sign-in, so a tester can only say no.
            about = f"{pause.get('reason', '')} (You can't sign in to it right now.)".strip()
            return [Card("connection", f"Connect {pause['label']}?", (SKIP,), about, at, {SKIP: {"skipped": True}})]
        case AgentEvent.TOOL_APPROVAL_REQUIRED:
            server, tool = pause.get("server_name") or pause.get("server"), pause.get("tool_title") or pause.get("tool")
            asks = {"publishes": f"Publish this post through {server}?", "spends_credits": f"Search TikTok with {server}?"}
            yes = {"approved": True} | ({"fingerprint": pause["fingerprint"]} if pause.get("fingerprint") else {})
            about = f"{pause.get('reason', '')}\n  It will send: {pause.get('arguments', '')}".strip()
            return [Card("approval", asks.get(pause.get("why", ""), f"Run {tool} on {server}?"), (APPROVE, SKIP), about, at,
                         {APPROVE: yes, SKIP: {"approved": False}})]
    raise ValueError(f"no card for {pause['event']!r}: teach tests/eval/qa/cards.py about it")


def proposed(conversation: UUID) -> list[Card]:
    """The sets of changes still waiting for this person's yes or no."""
    from sqlmodel import Session, select

    from db.session import get_engine
    from models.execution import ExecutionChangeSet
    from service.execution.service import is_approvable

    with Session(get_engine()) as db:
        rows = db.exec(
            select(ExecutionChangeSet).where(ExecutionChangeSet.conversation_id == conversation)
            .where(ExecutionChangeSet.status == "proposed").order_by(ExecutionChangeSet.created_at)
        ).all()
        return [
            Card(CHANGES, row.title, (APPROVE, REJECT), "\n  ".join(filter(None, [
                f"{row.account_name or row.account_id}: {row.context}",
                *(f"{c['summary']} [{(c.get('preview') or {}).get('diff', '')}]" for c in row.changes if is_approvable(c)),
            ])), str(row.id))
            for row in rows if any(is_approvable(c) for c in row.changes)
        ]


def waiting(pauses: list[dict[str, Any]], conversation: UUID) -> list[Card]:
    """Every card on the person's screen that still wants an answer."""
    return [card for pause in pauses for card in from_pause(pause)] + proposed(conversation)
