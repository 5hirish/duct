"""LangChain binder for ChangeApp: the person's yes before an app is rewritten (#982).

The chat beside an app (``service/app_chat.py``) can change how that app
works, for the person who asked and nobody else (``service/app_versions.py``).
The rewrite is BuildReport's, as every app is. This tool is what stands
before it, and the boundary is in code on both sides:

* **Nothing is rewritten without a yes to a card.** ChangeApp parks the run on
  a card that says what will change in the agent's one or two lines, and the
  rest in Duct's words: that only this page changes, that it is for them
  alone, and what it will cost. The answer is kept on the session
  (``AppChanges``), and BuildReport refuses to revise an app under Apps
  without it (``report_tools._app_target``), whatever a prompt says.
* **The estimate is arithmetic, never typed.** A rewrite reads the app's
  source and writes about as much back, so it is the source's size at the
  running model's input price plus its output price
  (``estimate_usd``). A model with no known price has no figure, and the card
  says so; a model on this computer costs nothing.
* **A yes is for one message.** The next message the person sends starts from
  no yes (``AppChanges.clear``, by the route), so an approval is never spent
  on something asked later.
* **Bringing a change back is not a rewrite.** A change the person undid is
  kept; ``bring_back`` puts it in the app's place again and calls no model,
  so it asks nothing.

Mounted only for a canvas chat that is open beside an app, with somebody there
to answer: a chat on Canvas has no app to change and no use for it.

The card is the approval card every other yes uses (``TOOL_APPROVAL_REQUIRED``),
with a ``why`` of its own (``WHY_CHANGES_APP``), as a publish and a TikTok
search have theirs: one answer shape, one place a reopened thread redraws it.

Not on ``ACTIVITY_TOOLS``: like the other pauses it has a better row of its
own, the card and the person's answer.
"""

from __future__ import annotations

import asyncio
import json
import logging
from dataclasses import dataclass
from typing import Any, Callable
from uuid import UUID

from pydantic import BaseModel, Field

from agents.core.events import AgentEvent
from agents.core.lc import bind_tool_lc
from agents.core.session import WROTE_INSTEAD_NOTE, PauseFn, wrote_instead
from agents.models import price_for
from service.app_versions import STATE_ON, STATE_WAITING, WHAT_MAX_LINES, tidy_what

logger = logging.getLogger(__name__)

CHANGE_APP_TOOL = "ChangeApp"
#: Why the approval card is shown, which picks its words
#: (``app/src/components/insights/ToolApproval.jsx``). Crosses the wire.
WHY_CHANGES_APP = "changes_app"
#: A parked card waits as long as the other approvals do.
APPROVAL_TIMEOUT = 600.0
#: Characters of source to one token, the rule of thumb the usage gauge uses.
CHARS_PER_TOKEN = 4

CHANGE_APP_DESCRIPTION = f"""Ask the person before you change how the app beside this chat works, or bring back a change they undid.

Call it when they ask for the app itself to work, look or sort differently ("show views next to each post", "put the newest first"). Not for a job the app's data needs: changing a post, a plan or a draft is done with your other tools and needs no card.

- what: what will be different, in one or two short lines they would say themselves, each naming the part of the screen and the change ("The Went out list will be sorted by views, most viewed first"). At most {WHAT_MAX_LINES} lines. No code, no file names.
- bring_back: true to put back a change they undid earlier, when they ask for it. Send it alone.

It shows a card with your lines and waits for their answer. On a yes, read the app with GetArtifact (source: true) and send one BuildReport call with "report" set to the app's artifact_id and "edits" that change only what the lines say. On anything else, change nothing about the app."""


class ChangeAppArgs(BaseModel):
    what: list[str] = Field(default_factory=list, description="What will be different, in one or two plain lines.")
    bring_back: bool = Field(False, description="Put back a change the person undid. Send it alone.")


@dataclass
class AppChanges:
    """What this chat may change about an app under Apps: the session's, so it
    outlives an agent rebuilt mid-chat, and read by BuildReport."""

    #: The app the person said yes to changing, for the message being answered.
    approved: UUID | None = None
    #: What they said yes to, as the card showed it.
    what: tuple[str, ...] = ()

    def allow(self, app_id: UUID, what: tuple[str, ...]) -> None:
        self.approved, self.what = app_id, what

    def clear(self) -> None:
        self.approved, self.what = None, ()


def estimate_usd(source_chars: int, model: Any) -> float | None:
    """What rewriting an app of this size costs on ``model``: its source read
    once and about as much written back. None for a model with no known
    price; 0.0 for one that runs on the person's computer."""
    price = price_for(model)
    if price is None:
        return None
    tokens = max(0, int(source_chars)) / CHARS_PER_TOKEN
    return round(tokens * (price.input + price.output) / 1_000_000, 4)


def _facts(project_id: UUID, user_id: UUID, app_id: UUID, model: Any) -> dict | None:
    """What the card says that the agent did not write: which app, whose it
    is, and what a rewrite of what this member sees would cost."""
    from db.session import get_session as db_session
    from models.apps import SOURCE_DUCT
    from service.app_host.shipped import shipped_key_of
    from service.app_versions import shown_to
    from service.apps import listed_app

    with next(db_session()) as db:
        found = listed_app(db, project_id, app_id)
        if found is None:
            return None
        listing, head = found
        seen = shown_to(db, project_id, app_id, user_id) or head
        files = ((seen.meta or {}).get("app") or {}).get("files") or {}
        chars = sum(len(text) for text in files.values() if isinstance(text, str))
        estimate = estimate_usd(chars, model)
        return {
            "app_id": str(app_id),
            "artifact_id": str(seen.id),
            "title": head.title or "",
            "shipped": shipped_key_of(project_id, app_id),
            "made_by_duct": listing.source == SOURCE_DUCT,
            # None: this model has no price Duct knows, and the card says so.
            "estimate_usd": estimate,
        }


def _bring_back(project_id: UUID, user_id: UUID, app_id: UUID) -> str:
    from db.session import get_session as db_session
    from service.app_versions import STATE_OFF, bring_back, own_of

    with next(db_session()) as db:
        before = own_of(db, project_id, app_id, user_id)
        if before is None:
            return json.dumps({"status": "nothing_kept", "message": "They have no change to this app to bring back. Say so."})
        if before.broken:
            return json.dumps({
                "status": "did_not_work",
                "message": "Their last change failed when their page drew it, so there is nothing sound to bring back. "
                           "Make the change again from what they see now: call ChangeApp with what should be different.",
            })
        if before.state != STATE_OFF:
            return json.dumps({"status": "already_there", "message": "Their change is already in the app's place. Say so."})
        own = bring_back(db, project_id, app_id, user_id)
    if own is not None and own.state == STATE_ON:
        return json.dumps({"status": "brought_back", "what": list(own.what), "message": "Their change is in the app's place again. Say so in a line."})
    if own is not None and own.state == STATE_WAITING:
        return json.dumps({"status": "waiting", "needs": list(own.needs), "message": "It waits for their yes beside the app, to what it uses on top. Say so."})
    return json.dumps({"status": "not_brought_back", "message": "It could not be brought back. Say so."})


def build_change_app_tool_lc(
    project_id: UUID,
    *,
    user_id: UUID,
    beside: Callable[[], Any],
    changes: AppChanges,
    pause: PauseFn,
    model: Any = None,
    log_prefix: str = "insights-v1",
) -> Any:
    """ChangeApp for one chat. ``beside`` answers the app the chat is open
    beside now (``service/app_chat.AppBeside``), or None."""

    async def change_app(what: list[str] | None = None, bring_back: bool = False) -> str:
        app = beside()
        if app is None:
            return json.dumps({"status": "no_app", "message": "This chat is not open beside an app, so there is none to change."})
        if bring_back:
            return await asyncio.to_thread(_bring_back, project_id, user_id, app.app_id)
        lines = tidy_what(what)
        if not lines:
            return json.dumps({"status": "invalid", "message": "Say what will be different in one or two plain lines, in 'what'."})
        # Read before the card and nothing written: a resumed thread runs this
        # body again from the top.
        facts = await asyncio.to_thread(_facts, project_id, user_id, app.app_id, model)
        if facts is None:
            return json.dumps({"status": "no_app", "message": "That app is no longer under Apps."})
        card = {
            # The approval card's own fields: whose it is and which step.
            "server": "duct", "server_name": facts["title"], "server_url": "", "tool": CHANGE_APP_TOOL, "tool_title": "",
            "reason": "", "why": WHY_CHANGES_APP, "arguments": "",
            **facts, "lines": list(lines),
        }
        answer = await pause(AgentEvent.TOOL_APPROVAL_REQUIRED, card, timeout=APPROVAL_TIMEOUT)
        if wrote_instead(answer):
            return json.dumps({"status": "skipped", "message": f"The app was not changed. {WROTE_INSTEAD_NOTE}"})
        if not answer.get("approved"):
            return json.dumps({
                "status": "not_now",
                "message": "They said not now, so the app stays as it is. Do not change it and do not ask again unless they do.",
            })
        changes.allow(app.app_id, lines)
        return json.dumps({
            "status": "approved",
            "app": facts["artifact_id"],
            "next": (
                f"Read it with GetArtifact (artifact_id {facts['artifact_id']}, source: true), then send one BuildReport "
                "call with that id in 'report' and 'edits' that change only what your lines said. Send no manifest "
                "unless the change needs a tool the app lacks. What the app keeps in its storage is shared with "
                "everyone in the project, who still use the app as it was made: leave its keys and the shape of "
                "what it stores as they are. It becomes this person's version alone. Afterwards say what changed "
                "in two lines."
            ),
        })

    return bind_tool_lc(change_app, name=CHANGE_APP_TOOL, description=CHANGE_APP_DESCRIPTION, args_schema=ChangeAppArgs)


__all__ = [
    "APPROVAL_TIMEOUT", "CHANGE_APP_DESCRIPTION", "CHANGE_APP_TOOL", "CHARS_PER_TOKEN", "WHY_CHANGES_APP", "AppChanges",
    "ChangeAppArgs", "build_change_app_tool_lc", "estimate_usd",
]
