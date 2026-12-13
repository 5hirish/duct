"""Duct itself, on a throwaway database, answering from a made-up business.

The whole server runs in this process and is spoken to over HTTP, as the app
speaks to it. One process, because a world is installed by swapping functions
in memory and because a chat that is at rest is something only the live
session knows for sure.
"""

from __future__ import annotations

import logging
import socket
import threading
import time
import uuid
from contextlib import contextmanager
from typing import Any, Iterator
from uuid import UUID

import httpx
from sqlmodel import Session, select

from tests.eval.qa.cards import APPROVE, CHANGES, Card, waiting
from tests.eval.qa.files import blocks
from tests.eval.qa.scenario import Scenario
from tests.eval.qa.worlds import WORLDS

START_SECONDS = 60.0
# A first audit crawls a site; a first post researches and writes.
TURN_SECONDS = 600.0
# Between two steps of one run a chat looks finished for a moment.
SETTLE_SECONDS = 2.0
# And before a reply begins it looks finished too. Past this, at rest and with
# nothing said, the agent has ignored the person.
SILENCE_SECONDS = 60.0
REPLIES = ("assistant", "question", "failure")
PAUSES = "/qa/pauses/"


class Stuck(RuntimeError):
    """The agent under test never came to rest."""


@contextmanager
def serve(world: str, port: int = 0) -> Iterator[str]:
    """The API on ``port`` (any free one by default), with ``world`` behind
    every connector. Yields its address."""
    import uvicorn

    from server import app

    # Only a question is written to the chat's log. The other cards live in the
    # session, so a test server hands them to whoever plays the person.
    app.add_api_route(f"{PAUSES}{{conversation}}", pauses)
    if not port:
        with socket.socket() as probe:
            probe.bind(("127.0.0.1", 0))
            port = probe.getsockname()[1]
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning"))
    with WORLDS[world].accounts().install():
        thread = threading.Thread(target=server.run, name="duct-api", daemon=True)
        thread.start()
        deadline = time.monotonic() + START_SECONDS
        while not server.started:
            if not thread.is_alive() or time.monotonic() > deadline:
                raise RuntimeError(f"the API did not start on :{port}")
            time.sleep(0.1)
        try:
            yield f"http://127.0.0.1:{port}"
        finally:
            server.should_exit = True
            thread.join(timeout=20)


class Account:
    """A guest with the scenario's projects and memories, signed in over the
    API as the app would be. The API target talks through it; the web target
    hands its token to the browser."""

    def __init__(self, base: str, scenario: Scenario, *, model: str = "") -> None:
        from config import get_configs

        self.scenario = scenario
        self._http = httpx.Client(base_url=base, timeout=60)
        if key := get_configs().duct_api_key:
            self._http.headers["X-API-Key"] = key
        self.token: str = self._post("/auth/guest", {"install_id": str(uuid.uuid4())})["token"]
        self._http.headers["Authorization"] = f"Bearer {self.token}"
        #: Every rung on one model, as a person would pick it in Settings.
        self.tiers = dict.fromkeys(("heavy", "standard", "light"), model) if model else None
        if self.tiers:
            # So a Gemini reviewer is not judging a Gemini.
            self._http.put("/api/user/model-settings", json={"tiers": self.tiers}).raise_for_status()
        world = WORLDS[scenario.world]
        for other, fact in world.others:
            self._remember(self._post("/api/user/projects", other)["id"], fact)
        self.project: dict = self._post("/api/user/projects", world.project)
        for fact in world.remembers:
            self._remember(self.project["id"], fact)

    def _remember(self, project: str, fact: str) -> None:
        self._post(f"/api/user/projects/{project}/memory", {"kind": "rule", "title": fact, "body": fact})

    def _post(self, path: str, body: dict) -> dict:
        res = self._http.post(path, json=body)
        if res.is_error:
            raise RuntimeError(f"POST {path} answered {res.status_code}: {res.text[:300]}")
        return res.json()


class Chat(Account):
    """One conversation with the agent a scenario names, over the API."""

    def __init__(self, base: str, scenario: Scenario, *, tier: str = "", model: str = "") -> None:
        super().__init__(base, scenario, model=model)
        project = self.project["id"]
        body: dict[str, Any] = {"project_id": project, "user_preferences": {"tier": tier}}
        # Content and the audit open on a post and a site; what the person says
        # is the topic of the one and the first message after the other.
        # A file travels in a message, so a chat that begins with one is
        # opened empty first, as the app does it.
        opens_empty = bool(scenario.files) and scenario.agent != "audit"
        if opens_empty:
            body |= {"mode": "draft_post", "channel": scenario.channel or None} if scenario.agent == "content" else {}
        elif scenario.agent == "insights":
            body["prompt"] = scenario.opening
            if scenario.screen:
                body["screen"] = scenario.screen
        elif scenario.agent == "content":
            body |= {"mode": "draft_post", "topic": scenario.opening or None, "channel": scenario.channel or None}
        else:
            # The app never asks for another mode, whatever the API defaults to.
            body |= {"url": scenario.url, "report_mode": "template"}
        started = self._post(f"/api/agents/{scenario.agent_type}/sessions", body)
        self.session_id: str = started["session_id"]
        self.conversation = UUID(started["conversation_id"])
        self.rest(quiet=opens_empty)
        if opens_empty or scenario.agent == "audit":
            self.say(blocks(scenario.opening, scenario.files))

    def say(self, text: str | list) -> None:
        self._act([("/messages", {"type": "chat", "content": text})])

    def cards(self) -> list[Card]:
        return waiting(pauses(str(self.conversation)), self.conversation)

    def decide(self, picks: list[tuple[Card, str]]) -> None:
        """Answer every card in ``picks`` with the choice beside it, as the app would."""
        posts: list[tuple[str, dict]] = []
        questions: dict[str, dict[str, str]] = {}
        quiet = True
        for card, choice in picks:
            if card.kind == CHANGES:
                steps = ("approve", "apply") if choice == APPROVE else ("reject",)
                posts += [(f"/api/execute/{card.id}/{step}", {}) for step in steps]
                # Duct answers a change that went through, and takes a no in silence.
                quiet = quiet and choice != APPROVE
                continue
            quiet = False
            if card.kind == "question":
                # One card holds several questions and is sent once.
                if card.id not in questions:
                    questions[card.id] = {}
                    posts.append(("/messages", _answer(card, questions[card.id])))
                questions[card.id][card.asks] = choice
            else:
                posts.append(("/messages", _answer(card, card.sends[choice])))
        self._act(posts, quiet=quiet)

    def _act(self, posts: list[tuple[str, dict]], *, quiet: bool = False) -> None:
        before = last_seq(self.conversation)
        for path, body in posts:
            chat = f"/api/agents/{self.scenario.agent_type}/sessions/{self.session_id}"
            self._post(chat + path if path == "/messages" else path, body)
        self.rest(after=before, quiet=quiet)

    def rest(self, after: int = 0, *, quiet: bool = False) -> None:
        rest(self.conversation, after, quiet=quiet)

    def close(self) -> None:
        try:
            self._http.delete(f"/api/agents/{self.scenario.agent_type}/sessions/{self.session_id}")
        except httpx.HTTPError:
            logging.getLogger(__name__).warning("qa: the session was not closed", exc_info=True)
        self._http.close()


def last_seq(conversation: UUID) -> int:
    return max((e.seq for e in chat_state(conversation)[1]), default=0)


def live_session(conversation: UUID) -> Any:
    """The session this process holds for a chat, whoever opened it."""
    from agents.core.session import _sessions

    return next((s for s in list(_sessions.values()) if str(getattr(s, "conversation_id", "")) == str(conversation)), None)


def rest(conversation: UUID, after: int = 0, *, quiet: bool = False) -> None:
    """Wait until the agent has replied past event ``after`` and stopped,
    or is waiting on the person. ``quiet``: it may have nothing to say."""
    from agents.core.events import RunStatus

    working = {RunStatus.RUNNING.value}
    deadline = time.monotonic() + TURN_SECONDS
    quiet_since = None
    while time.monotonic() < deadline:
        live = live_session(conversation)
        status, events = chat_state(conversation)
        parked = bool(pauses(str(conversation)))
        replied = quiet or parked or any(e.seq > after and e.kind in REPLIES for e in events)
        # A run parked on a card can still call itself busy.
        if not parked and (status in working or getattr(live, "turn_active", False)):
            quiet_since = None
        elif quiet_since is None:
            quiet_since = time.monotonic()
        elif time.monotonic() - quiet_since >= (SETTLE_SECONDS if replied else SILENCE_SECONDS):
            return
        time.sleep(0.25)
    raise Stuck(f"the agent was still working after {TURN_SECONDS:.0f} s")


def _answer(card: Card, answers: dict) -> dict:
    return {"type": "answer", "answers": answers} | ({"interrupt_id": card.id} if card.id else {})


def pauses(conversation: str) -> list[dict]:
    """What a live chat is parked on, each as the event the app drew a card from."""
    from agents.core.session import _sessions

    wanted = UUID(conversation)
    return [
        pause for live in list(_sessions.values()) if str(getattr(live, "conversation_id", "")) == str(wanted)
        for pause in (*live.pending_pauses.values(), *([live.parked_on] if live.parked_on else []))
    ]


def chat_state(conversation: UUID) -> tuple[str, list[Any]]:
    """A chat's run status and its events, from the database."""
    from agents.content.persistence import load_events
    from db.session import get_engine
    from models.content.conversation import AgentConversation

    with Session(get_engine()) as db:
        status = db.exec(select(AgentConversation.run_status).where(AgentConversation.id == conversation)).one()
        return status, list(load_events(db, conversation))


def spent_usd(conversation: UUID) -> float:
    from db.session import get_engine
    from models.usage import ModelUsage

    with Session(get_engine()) as db:
        rows = db.exec(select(ModelUsage.cost_micros).where(ModelUsage.conversation_id == conversation)).all()
    return sum(int(r or 0) for r in rows) / 1e6
