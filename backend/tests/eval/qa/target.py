"""Where the simulated customer meets Duct: one interface, three places.

The loop (``loop.py``) and the judges never know which one they have:

==========  ==============================================================
``api``     Duct's own API in this process, spoken to over HTTP as the app
            speaks to it (``host.py``). What ``make qa`` has always done
``web``     the real web app in Chromium, driven by Playwright
            (``scripts/shots/drive.mjs``): the customer's words go in its
            composer and its cards are pressed, and the customer sees a
            picture of the window each turn
``desktop`` the real Tauri window, driven by WebdriverIO. Inverted: the
            JavaScript test owns the window and calls this core through the
            CLI (``qa_agent.py next`` for the customer's move, ``review`` for
            the judges), because WebdriverIO lives in Node and a Python
            WebDriver client would be a second driver to keep up
            (``desktop/e2e/qa.test.mjs``)
==========  ==============================================================

In both Python targets the API runs in this process, so what the agent said,
which cards wait and what it made are read the same way: off the database
and the live session (``host.py``). Only acting and seeing differ.
"""

from __future__ import annotations

import json
import logging
import os
import shutil
import subprocess
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Protocol
from urllib.parse import quote
from uuid import UUID

from tests.eval.qa.cards import CHANGES, Card, waiting
from tests.eval.qa.host import Account, Chat, Stuck, chat_state, last_seq, pauses, rest, spent_usd
from tests.eval.qa.scenario import Scenario

REPO = Path(__file__).resolve().parents[4]
DRIVER = REPO / "scripts" / "shots" / "drive.mjs"
START_SECONDS = 180.0
# What the browser driver is given: where programs are, and where Playwright is. Never a model key.
PASSED_ON = ("PATH", "HOME", "TMPDIR", "LANG", "PLAYWRIGHT_FROM", "PLAYWRIGHT_BROWSERS_PATH", "CHROMIUM")
log = logging.getLogger(__name__)


@dataclass
class Reply:
    """What changed after one move: Duct's words, the tools it called, the
    cards waiting on the person and the documents beside the chat."""

    text: str
    tool_calls: list[str]
    cards: list[Card]
    artifacts: list[dict]
    failed: str = ""

    def as_dict(self) -> dict[str, Any]:
        return {"text": self.text, "tool_calls": self.tool_calls, "failed": self.failed,
                "cards": [c.as_dict() for c in self.cards], "artifacts": self.artifacts}


class Target(Protocol):
    """One place a conversation with Duct happens."""

    name: str
    conversation: UUID

    def send(self, message: str) -> Reply: ...
    def answer(self, picks: list[tuple[Card, str]]) -> Reply: ...
    def cards(self) -> list[Card]: ...
    def artifacts(self) -> list[dict]: ...
    def spent(self) -> float: ...
    def screenshot(self, width: int = 1440, theme: str = "light") -> Path | None: ...
    def measure(self) -> dict: ...
    def shots(self) -> list[Path]: ...
    def close(self) -> None: ...


@dataclass
class _Local:
    """What both Python targets share: the API is in this process."""

    scenario: Scenario
    folder: Path
    conversation: UUID = field(init=False)

    def cards(self) -> list[Card]:
        return waiting(pauses(str(self.conversation)), self.conversation)

    def artifacts(self) -> list[dict]:
        from tests.eval.qa.evidence import bundle, latest

        return [{k: a.get(k) for k in ("id", "slug", "title", "version", "content_type")}
                for a in latest(bundle(self.conversation)["artifacts"]).values()]

    def spent(self) -> float:
        return spent_usd(self.conversation)

    def _since(self, after: int) -> Reply:
        _, events = chat_state(self.conversation)
        new = [e for e in events if e.seq > after]
        return Reply(
            text="\n\n".join((e.data or {}).get("text", "") for e in new if e.kind == "assistant").strip(),
            tool_calls=[(e.data or {}).get("name", "") for e in new if e.kind == "tool_use"],
            cards=self.cards(), artifacts=self.artifacts(),
            failed=next(((e.data or {}).get("error", "") for e in new if e.kind == "failure"), ""),
        )

    def measure(self) -> dict:
        return {}


class ApiTarget(_Local):
    """Duct's API, as ``make qa`` has always talked to it. It sees the work
    through the camera (``pictures.board``) once the run is over."""

    name = "api"

    def __init__(self, base: str, scenario: Scenario, folder: Path, *, tier: str = "", model: str = "") -> None:
        super().__init__(scenario, folder)
        self.chat = Chat(base, scenario, tier=tier, model=model)
        self.conversation = self.chat.conversation
        self._board: list[Path] | None = None

    def send(self, message: str) -> Reply:
        before = last_seq(self.conversation)
        self.chat.say(message)
        return self._since(before)

    def answer(self, picks: list[tuple[Card, str]]) -> Reply:
        before = last_seq(self.conversation)
        self.chat.decide(picks)
        return self._since(before)

    def screenshot(self, width: int = 1440, theme: str = "light") -> Path | None:
        """A picture of the newest document at that width, drawn by the app."""
        from tests.eval.qa.evidence import bundle
        from tests.eval.qa.pictures import board

        if self._board is None:
            self._board, _ = board(bundle(self.conversation), self.folder / "shots")
        return next((s for s in self._board if s.name.endswith(f"-{width}-{theme}.png")), None)

    def measure(self) -> dict:
        found = self.folder / "shots" / "measured.json"
        return json.loads(found.read_text(encoding="utf-8")) if found.exists() else {}

    def shots(self) -> list[Path]:
        # The judges' camera runs after the conversation (``judge``), as it always has.
        return []

    def close(self) -> None:
        self.chat.close()


class WebTarget(_Local):
    """The real web app in a browser. The customer types in its composer and
    presses its cards; Duct's API is this process's, reached by rewriting the
    page's requests, so the app's dev server is used as it is."""

    name = "web"

    def __init__(self, base: str, scenario: Scenario, folder: Path, *, app: str, model: str = "") -> None:
        super().__init__(scenario, folder)
        if scenario.agent != "insights" or scenario.files:
            raise SystemExit(f"{scenario.name}: the web target opens insights chats without files for now. Use --target api.")
        node = shutil.which("node")
        if not node:
            raise SystemExit("the web target needs node")
        self.account = Account(base, scenario, model=model)
        self.folder.mkdir(parents=True, exist_ok=True)
        env = {k: os.environ[k] for k in PASSED_ON if k in os.environ}
        self._driver = subprocess.Popen(
            [node, str(DRIVER), "--app", app, "--api", base], cwd=REPO, env=env, text=True,
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=(self.folder / "driver.log").open("w"),
        )
        self._turn = 0
        project = self.account.project
        where = (f"/canvas?project={project['id']}" if scenario.screen == "canvas"
                 else f"/insights/session?project={project['id']}&q={quote(scenario.opening)}")
        from config import get_configs

        # The key the app sends anyway (it ships to every browser); this API wants the one it was started with.
        self._do("open", path=where, token=self.account.token, tiers=self.account.tiers, project=project,
                 opening=scenario.opening if scenario.screen == "canvas" else "", api_key=get_configs().duct_api_key or "")
        self.conversation = self._find_chat()
        rest(self.conversation)

    def _do(self, do: str, **args: Any) -> dict:
        if self._driver.poll() is not None:
            raise Stuck(f"the browser driver stopped (see {self.folder / 'driver.log'})")
        self._driver.stdin.write(json.dumps({"do": do, **args}) + "\n")
        self._driver.stdin.flush()
        said = json.loads(self._driver.stdout.readline() or '{"ok": false, "error": "the driver said nothing"}')
        if not said.get("ok"):
            raise Stuck(f"the browser could not {do}: {said.get('error')}")
        return said

    def _find_chat(self) -> UUID:
        """The chat the page opened: its first message starts one."""
        from sqlmodel import Session, select

        from db.session import get_engine
        from models.content.conversation import AgentConversation

        deadline = time.monotonic() + START_SECONDS
        while time.monotonic() < deadline:
            with Session(get_engine()) as db:
                found = db.exec(
                    select(AgentConversation.id).where(AgentConversation.project_id == UUID(self.account.project["id"]))
                    .where(AgentConversation.agent_type == self.scenario.agent_type)
                    # A dev build mounts a page twice and cancels the first chat at once.
                    .where(AgentConversation.run_status != "cancelled").order_by(AgentConversation.created_at.desc())
                ).first()
            if found:
                return found
            time.sleep(0.5)
        raise Stuck("the page never started a chat")

    def send(self, message: str) -> Reply:
        before = last_seq(self.conversation)
        self._do("say", text=message)
        rest(self.conversation, before)
        return self._since(before)

    def answer(self, picks: list[tuple[Card, str]]) -> Reply:
        before = last_seq(self.conversation)
        asked = {card.asks: choice for card, choice in picks if card.kind == "question"}
        if asked:
            self._do("answer", answers=asked)
        for card, choice in picks:
            if card.kind != "question":
                self._do("decide", kind=card.kind, asks=card.asks, choice=choice)
        # Duct takes a no to its changes in silence.
        quiet = all(card.kind == CHANGES and choice != "Approve" for card, choice in picks)
        rest(self.conversation, before, quiet=quiet)
        return self._since(before)

    def screenshot(self, width: int = 1440, theme: str = "light") -> Path | None:
        path = self.folder / f"turn-{self._turn}.png" if (width, theme) == (1440, "light") else \
            self.folder / f"window-{width}-{theme}.png"
        self._turn += (width, theme) == (1440, "light")
        self._do("shot", path=str(path), width=width, theme=theme)
        return path

    def measure(self) -> dict:
        return self._do("measure").get("measured") or {}

    def shots(self) -> list[Path]:
        return sorted(self.folder.glob("turn-*.png")) + sorted(self.folder.glob("window-*.png"))

    def close(self) -> None:
        if self._driver.poll() is None:
            try:
                self._do("close")
            except Stuck:
                pass
            try:
                self._driver.wait(timeout=20)
            except subprocess.TimeoutExpired:
                self._driver.kill()


TARGETS = ("api", "web", "desktop")


def open_target(kind: str, base: str, scenario: Scenario, folder: Path, *, tier: str = "", model: str = "") -> Target:
    """A target of ``kind`` for one conversation. The desktop is driven from
    its own test (see the module docstring)."""
    if kind == "api":
        return ApiTarget(base, scenario, folder, tier=tier, model=model)
    if kind == "web":
        app = os.environ.get("DUCT_QA_APP", "").rstrip("/")
        if not app:
            raise SystemExit("the web target needs the app: set DUCT_QA_APP=<its address> (a running `next dev`)")
        return WebTarget(base, scenario, folder, app=app, model=model)
    if kind == "desktop":
        raise SystemExit("the desktop window drives this core itself: SCENARIO=<name> npm --prefix desktop run e2e:qa")
    raise SystemExit(f"no target {kind!r}; there are: {', '.join(TARGETS)}")
