"""The Daily brief (#910): the picker, and the ``post_ideas`` tool an app calls.

What must hold.

**The picker** (``agents/content/post_ideas.py``): an idea stands only on
items the week's digest holds, where each came from is written by code, and a
private repository's address never reaches the answer. A reply with nothing
left is a quiet day, never an error; a failed call is the caller's to answer.

**The tool** (``service/app_host/ideas.py``): a day is answered once and read
back after; a week not worth a post, and a project with nothing to read, make
no model call at all; the call is on the member's own key and on their bill,
once; yesterday's story is not offered again; only an app that declared the
tool, opened by a member, reaches it.

The model is a fake at LangChain's own structured-output seam
(``tests/fakes.structured_fake``); nothing here opens a socket.
"""

from __future__ import annotations

import uuid
from datetime import date, timedelta

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlmodel import Session

import agents.content.feed_more as feed_more
import agents.content.work as work
import agents.engines as engines
import agents.insights.fetchers as fetchers
import config
import db.session as db_session
import service.usage as usage
from agents.content.feed import FeedItem, FeedOptions, FeedSource, build_digest
from agents.content.post_ideas import (
    IDEAS_SYSTEM, MAX_FACTS, MAX_IDEAS, POST_LINE_CHARS, SOURCE_FAILED, SOURCE_NOT_CONNECTED, SOURCE_QUIET,
    SOURCE_READ, IdeasReply, build_ideas_messages, hold_ideas, pick_ideas, source_lines, source_words,
)
from agents.models import Provider
from db.session import get_session
from models.activity import ActivityLog
from models.app_store import KIND_IDEAS, AppStoreEntry
from models.artifact import Artifact
from models.auth import User
from models.membership import ROLE_COLLABORATOR, ProjectMember
from models.project import Project
from routes import app_host as routes
from service import auth as auth_service
from service.app_host import ideas
from service.app_host.store import IDEAS_KEPT_DAYS, store_for
from service.app_host.tools import ACTION_IDEAS_WRITTEN, APP_SOURCE, EVENT_IDEAS_SHOWN, MADE_BY_A_MEMBER
from service.membership import ensure_owner_membership
from service.ratelimit import RateLimit
from tests.conftest import make_sqlite_engine
from tests.fakes import structured_fake
from utils.dates import utcnow

DAY = date(2026, 12, 24)
WINDOW = (DAY - timedelta(days=6), DAY)
REPO = "https://github.com/acme/app"

RELEASE = {"kind": "release", "ref": "v1.4.0", "title": "v1.4.0: invoices in two clicks", "state": "release",
           "author": "maker", "url": f"{REPO}/releases/tag/v1.4.0", "at": "2026-12-20T09:00:00Z"}
PULL = {"kind": "pull_request", "ref": "#412", "title": "feat(invoices): send from the job card", "state": "merged",
        "author": "maker", "url": f"{REPO}/pull/412", "at": "2026-12-22T15:00:00Z", "body": "Why: two clicks, not six."}
HELD_PULL = {"kind": "pull_request", "ref": "#415", "title": "feat(billing): annual plans", "state": "merged",
             "author": "maker", "url": f"{REPO}/pull/415", "at": "2026-12-21T15:00:00Z",
             "body": "Why: asked for weekly.\n\nLaunch: hold until pricing is live"}
CHORE = {"kind": "commit", "ref": "a" * 10, "title": "chore: tidy", "author": "maker", "at": "2026-12-22T10:00:00Z"}
REPORT = FeedItem(ref="art:growth-brief", kind="artifact", title="Growth brief", url="/artifacts/abc", at="2026-12-21")
ROLLBACK = FeedItem(ref="cs:1a2b3c4d", kind="change_set", title="Pause the old campaign (google_ads, rolled_back)",
                    at="2026-12-19", state="rolled_back")
POST = FeedItem(ref="rs:0123456789", kind="post", title="How we cut invoicing to two clicks",
                url="https://acme.example/blog/two-clicks", at="2026-12-21T08:00:00+00:00")
STARS = FeedItem(ref="ms:stars-100", kind="milestone", title="100 GitHub stars", url=f"{REPO}/stargazers", at="2026-12-23")


def _digest(*, visibility: str = "", rows: tuple = (RELEASE, PULL, HELD_PULL), duct: tuple = (REPORT, ROLLBACK), extra=None):
    return build_digest(
        FeedOptions(), WINDOW, github_rows=list(rows), duct=list(duct), already=set(),
        github_repo={"visibility": visibility} if visibility else None, extra=extra,
    )


def _idea(*refs: str, **fields) -> dict:
    return {
        "audience": "Solo tradespeople who invoice from their phone",
        "idea": "You can now send an invoice from the job card in two clicks.",
        "facts": [{"text": f"What {ref} says", "ref": ref} for ref in refs],
        "post_line": "I used to need six clicks to send an invoice. Now it is two.",
        **fields,
    }


def _held(digest, *ideas: dict) -> list[dict]:
    return hold_ideas(IdeasReply.model_validate({"ideas": list(ideas)}), digest, today=DAY)


# -- the picker: a reply is held to the digest ---------------------------------------


def test_a_fact_the_digest_does_not_hold_is_dropped_and_an_idea_with_none_left_goes_with_it():
    kept = _held(
        _digest(),
        _idea("gh:pr-412", "gh:pr-999"),  # one real item, one made up
        _idea("gh:pr-999"),               # nothing real under it
        _idea("gh:pr-415"),               # its own Launch line holds it back
    )
    assert [[f["ref"] for f in idea["facts"]] for idea in kept] == [["gh:pr-412"]]


def test_a_reply_with_nothing_in_it_is_a_quiet_day():
    digest = _digest()
    assert hold_ideas(None, digest, today=DAY) == []
    assert hold_ideas({"ideas": []}, digest, today=DAY) == []
    assert _held(digest, _idea("gh:pr-412", post_line="  ")) == [], "an idea with no line to post is not one"


def test_at_most_three_ideas_and_three_facts_each_one_fact_an_item_and_every_line_clipped():
    refs = ("gh:r-v1.4.0", "gh:pr-412", "art:growth-brief", "cs:1a2b3c4d")
    kept = _held(_digest(), *[_idea(*refs, "gh:pr-412", post_line="word " * 200) for _ in range(5)])
    assert len(kept) == MAX_IDEAS
    for idea in kept:
        assert [f["ref"] for f in idea["facts"]] == list(refs[:MAX_FACTS])
        assert len(idea["post_line"]) <= POST_LINE_CHARS and idea["post_line"].endswith("…")
    assert len({idea["id"] for idea in kept}) == 1, "the same idea has the same id however often it is read"
    assert len(kept[0]["id"]) == 8


def test_where_a_fact_came_from_is_written_by_code_from_the_item():
    digest = _digest(extra=[type("Feed", (), {"items": [POST, STARS], "left_out": {}, "notes": []})()])
    words = {ref: source_words(item) for ref, item in digest.refs().items()}
    assert words == {
        "gh:r-v1.4.0": "GitHub · released 20 Dec",
        "gh:pr-412": "GitHub · merged 22 Dec",
        "gh:pr-415": "GitHub · merged 21 Dec",
        "art:growth-brief": "Duct report · 21 Dec",
        "cs:1a2b3c4d": "Duct change · rolled back 19 Dec",
        "rs:0123456789": "Your blog · published 21 Dec",
        "ms:stars-100": "Milestone · reached 23 Dec",
    }
    [idea] = _held(digest, _idea("rs:0123456789"))
    assert idea["facts"] == [{
        "text": "What rs:0123456789 says", "ref": "rs:0123456789", "source": "Your blog · published 21 Dec",
        "kind": "post", "at": "2026-12-21", "url": "https://acme.example/blog/two-clicks",
    }]


@pytest.mark.parametrize("visibility, shown", [("", False), ("private", False), ("public", True)])
def test_an_address_on_a_repository_that_is_not_public_never_reaches_the_answer(visibility, shown):
    digest = _digest(visibility=visibility, extra=[type("Feed", (), {"items": [STARS], "left_out": {}, "notes": []})()])
    [idea] = _held(digest, _idea("gh:pr-412", "ms:stars-100", "art:growth-brief"))
    urls = {f["ref"]: f["url"] for f in idea["facts"]}
    assert urls["art:growth-brief"] == "", "a path inside Duct is not an address"
    assert urls["gh:pr-412"] == (f"{REPO}/pull/412" if shown else "")
    assert urls["ms:stars-100"] == (f"{REPO}/stargazers" if shown else ""), "a star count links to the repository"


async def test_the_project_rides_in_the_user_turn_and_the_system_prompt_is_the_same_for_everyone():
    digest = _digest()
    model = structured_fake(IdeasReply, {"ideas": [_idea("gh:pr-412")]})
    kept = await pick_ideas(
        model, digest, business="<business_context>\nBusiness: Northwind Tools\n</business_context>",
        audience="Solo electricians", language="Spanish", today=DAY,
    )
    assert [f["ref"] for f in kept[0]["facts"]] == ["gh:pr-412"]
    [request] = model.requests
    system, human = request["messages"]
    assert system.content == IDEAS_SYSTEM == build_ideas_messages(digest, today=DAY)[0][1]
    for mine in ("Northwind Tools", "Solo electricians", "Spanish", "gh:pr-412"):
        assert mine in human.content and mine not in system.content


async def test_a_model_that_fails_raises_to_the_caller():
    class _Down:
        def with_structured_output(self, _schema, **_kwargs):
            class _Call:
                async def ainvoke(self, _messages):
                    raise RuntimeError("provider blew up")

            return _Call()

    with pytest.raises(RuntimeError):
        await pick_ideas(_Down(), _digest(), today=DAY)


def test_the_list_of_what_was_read_says_how_each_source_ended():
    digest = _digest(rows=(RELEASE, PULL, PULL | {"ref": "#413"}), duct=())
    digest.source_status = {FeedSource.GITHUB: "ok", FeedSource.DUCT: "ok", FeedSource.RSS: "not_connected"}
    assert source_lines(digest) == [
        {"label": "GitHub", "status": SOURCE_READ, "note": "1 release, 2 merged pull requests."},
        {"label": "Duct reports and changes", "status": SOURCE_QUIET, "note": "Nothing new this week."},
        {"label": "Your blog", "status": SOURCE_NOT_CONNECTED, "note": "Not connected."},
    ]
    digest.source_status[FeedSource.GITHUB] = "fetch_failed"
    digest.items = []
    assert source_lines(digest)[0] == {"label": "GitHub", "status": SOURCE_FAILED, "note": "Could not be read this time."}
    # A sign-in the provider refused was connected once: it says what to do, never "not connected".
    digest.source_status[FeedSource.GITHUB] = "reauth_required"
    assert source_lines(digest)[0] == {
        "label": "GitHub", "status": SOURCE_FAILED, "note": "Its sign-in expired. Sign in again in the Toolbox.",
    }


# -- the tool ---------------------------------------------------------------------------


def _at(day: date) -> str:
    return f"{day.isoformat()}T09:00:00Z"


class _Env:
    """A project, its Daily brief app, and everything the tool reaches, faked
    at its seam: the connector read, the model, the bill."""

    def __init__(self, session: Session, monkeypatch):
        self.session = session
        self.as_user: User | None = None
        self.github: dict = {"status": "not_connected", "message": "GitHub is not connected."}
        self.model = structured_fake(IdeasReply, {"ideas": []})
        self.keys: dict = {Provider.ANTHROPIC: "sk-ant-a-test-key"}
        self.billed: list[dict] = []
        self.runs: list = []
        # Whether the request still held its database connection at each read
        # and at the model call: it must have given it back before either.
        self.held_while_working: list[bool] = []
        api = FastAPI()
        api.include_router(routes.router, prefix="/api/user/apps")
        api.dependency_overrides[get_session] = lambda: session
        api.dependency_overrides[auth_service.get_current_user] = lambda: self.as_user
        self.client = TestClient(api)
        # The hosted shape: a member's own key or none. A developer's env file
        # or shell may hold a key of the instance's, and no test may lean on it.
        monkeypatch.setattr(config, "allow_server_provider_keys", lambda: False)
        monkeypatch.setattr(engines, "ollama_ready", lambda: False)
        monkeypatch.setattr(fetchers, "fetch_entity", self._fetch)
        monkeypatch.setattr(work, "github_repository_facts", lambda *_: None)
        monkeypatch.setattr(feed_more, "_stars", lambda *_: None)
        monkeypatch.setattr(ideas, "stored_keys_for", lambda _user_id: dict(self.keys))
        monkeypatch.setattr(ideas, "_chat_model", self._model_for)
        monkeypatch.setattr(usage, "record_usage_event", lambda body, **whose: self.billed.append({**body, **whose}))
        self.events: list[tuple[str, dict]] = []
        monkeypatch.setattr(ideas, "capture_event", lambda name, props=None: self.events.append((name, props)))

    def _model_for(self, run):
        self.runs.append(run)
        self.held_while_working.append(self.session.in_transaction())
        return self.model

    def _fetch(self, entity_id: str, **_kw) -> dict:
        self.held_while_working.append(self.session.in_transaction())
        return self.github if entity_id == "github_work_events" else {"status": "not_connected"}

    def shipped(self, *rows: dict) -> None:
        self.github = {"status": "ok", "data": {"rows": list(rows)}}

    def answers(self, *ideas_: dict) -> None:
        self.model = structured_fake(IdeasReply, {"ideas": list(ideas_)})

    @property
    def model_calls(self) -> int:
        return len(self.model.requests)

    def user(self, email: str) -> User:
        user = User(email=email)
        self.session.add(user)
        self.session.commit()
        self.session.refresh(user)
        return user

    def project(self, owner: User, *collaborators: User) -> Project:
        project = Project(user_id=owner.id, name="Northwind Tools", slug=f"p-{uuid.uuid4().hex[:8]}",
                          audience={"primary_segment": "Solo electricians"})
        self.session.add(project)
        self.session.flush()
        ensure_owner_membership(project, self.session)
        for user in collaborators:
            self.session.add(ProjectMember(project_id=project.id, user_id=user.id, role=ROLE_COLLABORATOR))
        self.session.commit()
        self.session.refresh(project)
        return project

    def app(self, project: Project, tools: tuple[str, ...] = ("post_ideas", "storage")) -> Artifact:
        manifest = {"title": "Daily brief", "app": {"kind": "react"}, "capabilities": {"tools": list(tools)}}
        row = Artifact(
            group_id=uuid.uuid4(), project_id=project.id, agent_type="duct", kind="custom-report", title="Daily brief",
            content_type="application/vnd.duct.artifact-run+json",
            meta={"manifest": manifest, "app": {"entry": "App.jsx", "files": {"App.jsx": "export default () => null"}}},
        )
        self.session.add(row)
        self.session.commit()
        self.session.refresh(row)
        return row

    def call(self, who: User, app: Artifact, today: date | None = None, name: str = "post_ideas"):
        self.as_user = who
        arguments = {"today": (today or TODAY).isoformat()}
        return self.client.post(f"/api/user/apps/{app.id}/call", json={"name": name, "arguments": arguments})

    def brief(self, who: User, app: Artifact, today: date | None = None) -> dict:
        body = self.call(who, app, today).json()
        assert body["isError"] is False, body
        return body["structuredContent"]

    def refused(self, who: User, app: Artifact, today: date | None = None, name: str = "post_ideas") -> str:
        body = self.call(who, app, today, name).json()
        assert body["isError"] is True, body
        return body["structuredContent"]["code"]


# The server's own day: the tool takes the app's "today" only when it is this
# or the day beside it.
TODAY = utcnow().date()
A_RELEASE = RELEASE | {"at": _at(TODAY - timedelta(days=2))}
A_PULL = PULL | {"at": _at(TODAY - timedelta(days=1))}
ON_THE_PULL = _idea("gh:pr-412")
ON_THE_RELEASE = _idea("gh:r-v1.4.0", idea="Version 1.4 is out, and invoicing takes two clicks.")


@pytest.fixture
def env(monkeypatch):
    engine = make_sqlite_engine(drop_partial_indexes=True)
    # The reader opens sessions of its own for Duct's record.
    monkeypatch.setattr(db_session, "get_engine", lambda: engine)
    session = Session(engine)
    yield _Env(session, monkeypatch)
    session.close()
    engine.dispose()


def test_a_day_with_ideas_is_answered_in_the_shape_the_app_reads(env):
    ana = env.user("ana@northwind.example")
    app = env.app(env.project(ana))
    env.shipped(A_RELEASE, A_PULL)
    env.answers(ON_THE_PULL | {"check_first": "Confirm the release is live for everyone."})
    brief = env.brief(ana, app)
    assert brief == {
        "status": "ideas",
        "day": TODAY.isoformat(),
        "window": {"from": (TODAY - timedelta(days=6)).isoformat(), "to": TODAY.isoformat()},
        "ideas": [{
            "id": brief["ideas"][0]["id"],
            "audience": "Solo tradespeople who invoice from their phone",
            "idea": "You can now send an invoice from the job card in two clicks.",
            "facts": [{
                "text": "What gh:pr-412 says",
                "source": f"GitHub · merged {(TODAY - timedelta(days=1)).day} {(TODAY - timedelta(days=1)).strftime('%b')}",
                "kind": "pull_request", "at": (TODAY - timedelta(days=1)).isoformat(),
                "url": "",  # nothing said the repository is public
            }],
            "post_line": "I used to need six clicks to send an invoice. Now it is two.",
            "check_first": "Confirm the release is live for everyone.",
        }],
        "sources": [
            {"label": "GitHub", "status": "read", "note": "1 release, 1 merged pull request."},
            {"label": "Duct reports and changes", "status": "quiet", "note": "Nothing new this week."},
            {"label": "Your blog", "status": "not_connected", "note": "Not connected."},
        ],
    }


def test_a_day_is_answered_once_and_read_back_for_every_member_after(env):
    ana, ben = env.user("ana@northwind.example"), env.user("ben@northwind.example")
    app = env.app(env.project(ana, ben))
    env.shipped(A_RELEASE, A_PULL)
    env.answers(ON_THE_PULL)
    first = env.brief(ana, app)
    assert env.brief(ana, app) == first and env.brief(ben, app) == first
    assert env.model_calls == 1 and len(env.billed) == 1
    assert env.held_while_working and not any(env.held_while_working), "no connection is held across the network"
    [row] = env.billed
    assert (row["user_id"], row["project_id"], row["agent_type"], row["provider"], row["tier"], row["on_plan"]) == (
        ana.id, app.project_id, "post_ideas", "anthropic", "light", False)


def test_a_written_day_is_one_row_in_the_feed_and_every_answer_is_an_event(env):
    ana, ben = env.user("ana@northwind.example"), env.user("ben@northwind.example")
    app = env.app(env.project(ana, ben))
    env.shipped(A_RELEASE, A_PULL)
    env.answers(ON_THE_PULL, ON_THE_RELEASE)
    env.brief(ana, app)
    env.brief(ben, app)
    env.brief(ana, app)
    # The model call on Ana's key is something Duct did to the project: said once, to her.
    [row] = env.session.execute(select(ActivityLog)).scalars().all()
    assert (row.action, row.source, row.user_id, row.project_id, row.target_id) == (
        ACTION_IDEAS_WRITTEN, APP_SOURCE, ana.id, app.project_id, str(app.id),
    )
    assert row.summary == "“Daily brief” wrote 2 post ideas for today"
    assert row.data == {"day": TODAY.isoformat(), "ideas": 2, "app_id": str(app.group_id)}
    # Every open is an event, with how the day came out and no word of it.
    shown = {"app": MADE_BY_A_MEMBER, "status": "ideas", "ideas": 2}
    assert env.events == [
        (EVENT_IDEAS_SHOWN, shown | {"read_back": False}),
        (EVENT_IDEAS_SHOWN, shown | {"read_back": True}),
        (EVENT_IDEAS_SHOWN, shown | {"read_back": True}),
    ]
    assert "invoice" not in str(env.events) and "invoice" not in row.summary


def test_a_day_with_nothing_to_offer_is_an_event_and_no_row_in_the_feed(env):
    ana = env.user("ana@northwind.example")
    app = env.app(env.project(ana))
    assert env.brief(ana, app)["status"] == "empty"
    env.shipped(A_PULL)
    assert env.brief(ana, app)["status"] == "quiet"
    assert [(name, props["status"], props["ideas"]) for name, props in env.events] == [
        (EVENT_IDEAS_SHOWN, "empty", 0), (EVENT_IDEAS_SHOWN, "quiet", 0),
    ]
    assert env.session.execute(select(ActivityLog)).scalars().all() == []


def test_the_shipped_brief_is_named_by_its_key_in_an_event(env, monkeypatch):
    from service.app_host import shipped

    ana = env.user("ana@northwind.example")
    project = env.project(ana)
    app = env.app(project)
    app.group_id = shipped.shipped_app_id(project.id, "daily-brief")
    env.session.add(app)
    env.session.commit()
    env.brief(ana, app)
    assert env.events[0][1]["app"] == "daily-brief"


def test_a_week_with_nothing_new_is_quiet_with_no_model_call_and_is_worked_out_again(env):
    ana = env.user("ana@northwind.example")
    app = env.app(env.project(ana))
    env.shipped(CHORE | {"at": _at(TODAY)})
    quiet = env.brief(ana, app)
    assert (quiet["status"], quiet["ideas"]) == ("quiet", [])
    assert quiet["sources"][0] == {"label": "GitHub", "status": "quiet", "note": "Nothing new this week."}
    assert env.model_calls == 0 and env.billed == []
    assert env.session.execute(select(AppStoreEntry)).scalars().all() == [], "only a day with ideas is kept"
    # Something ships later the same day: the next open finds it.
    env.shipped(A_RELEASE)
    env.answers(ON_THE_RELEASE)
    assert env.brief(ana, app)["status"] == "ideas"


def test_a_project_with_nothing_to_read_is_empty_with_no_model_call_and_needs_no_key(env):
    ana = env.user("ana@northwind.example")
    app = env.app(env.project(ana))
    env.keys = {}
    empty = env.brief(ana, app)
    assert (empty["status"], empty["ideas"]) == ("empty", [])
    assert [line["status"] for line in empty["sources"]] == ["not_connected", "quiet", "not_connected"]
    assert env.model_calls == 0


def test_a_model_that_finds_nothing_worth_a_post_is_a_quiet_day_asked_once(env):
    ana, ben = env.user("ana@northwind.example"), env.user("ben@northwind.example")
    app = env.app(env.project(ana, ben))
    env.shipped(A_RELEASE)
    env.answers(_idea("gh:pr-999"))  # stands on nothing the week holds
    assert env.brief(ana, app)["status"] == "quiet"
    assert env.model_calls == 1
    # The same week, opened again by anyone: quiet from code, nobody pays twice.
    assert env.brief(ana, app)["status"] == env.brief(ben, app)["status"] == "quiet"
    assert env.model_calls == 1 and len(env.billed) == 1
    # It is no answer for the day: tomorrow's "already told" reads nothing from it.
    assert store_for(env.session, app.project_id, app.group_id).ideas_since(TODAY.isoformat()) == []


def test_something_new_on_a_day_the_model_passed_is_asked_about(env):
    ana = env.user("ana@northwind.example")
    app = env.app(env.project(ana))
    env.shipped(A_RELEASE)
    env.answers()
    assert env.brief(ana, app)["status"] == "quiet" and env.model_calls == 1
    quiet = env.model
    env.shipped(A_RELEASE, A_PULL)
    env.answers(ON_THE_PULL)
    brief = env.brief(ana, app)
    assert brief["status"] == "ideas" and env.model_calls == 1 and len(quiet.requests) == 1
    assert env.brief(ana, app) == brief, "and the day's answer is kept as any other"


def test_a_member_with_no_ai_key_is_told_so_and_nothing_is_called(env):
    ana = env.user("ana@northwind.example")
    app = env.app(env.project(ana))
    env.shipped(A_RELEASE)
    env.keys = {}
    assert env.refused(ana, app) == "no_key"
    assert env.model_calls == 0 and env.billed == []


def test_the_request_s_own_key_is_the_one_spent(env):
    ana = env.user("ana@northwind.example")
    app = env.app(env.project(ana))
    env.shipped(A_RELEASE)
    env.answers(ON_THE_RELEASE)
    env.keys = {}
    env.as_user = ana
    res = env.client.post(
        f"/api/user/apps/{app.id}/call", json={"name": "post_ideas", "arguments": {"today": TODAY.isoformat()}},
        headers={"X-Provider-OpenAI": "sk-a-test-key-from-the-request"},
    )
    assert res.json()["structuredContent"]["status"] == "ideas"
    [run] = env.runs
    assert (run.provider, run.api_key, run.tier) == (Provider.OPENAI, "sk-a-test-key-from-the-request", "light")


def test_a_model_that_fails_or_never_answers_is_a_code_and_nothing_is_kept(env, monkeypatch):
    ana = env.user("ana@northwind.example")
    app = env.app(env.project(ana))
    env.shipped(A_RELEASE)

    async def fails(*_a, **_k):
        raise RuntimeError("provider blew up: sk-ant-a-test-key")

    monkeypatch.setattr(ideas, "pick_ideas", fails)
    body = env.call(ana, app).json()
    assert body["structuredContent"]["code"] == "failed" and "sk-ant" not in str(body)

    async def hangs(*_a, **_k):
        import asyncio

        await asyncio.sleep(5)

    monkeypatch.setattr(ideas, "pick_ideas", hangs)
    monkeypatch.setattr(ideas, "IDEAS_TIMEOUT_SECONDS", 0.01)
    assert env.refused(ana, app) == "timeout"
    assert env.session.execute(select(AppStoreEntry)).scalars().all() == []


def test_model_calls_and_reads_each_have_a_limit_and_a_kept_day_costs_neither(env, monkeypatch):
    ana = env.user("ana@northwind.example")
    app = env.app(env.project(ana))
    env.shipped(A_RELEASE)
    env.answers(_idea("gh:pr-999"))  # the model passes, and something new means it is asked again
    monkeypatch.setattr(ideas, "_CALLS", RateLimit(limit=1, window_seconds=3600.0))
    assert env.brief(ana, app)["status"] == "quiet"
    env.shipped(A_RELEASE, A_PULL)
    assert env.refused(ana, app) == "rate_limited" and env.model_calls == 1

    monkeypatch.setattr(ideas, "_CALLS", RateLimit(limit=6, window_seconds=3600.0))
    monkeypatch.setattr(ideas, "_READS", RateLimit(limit=1, window_seconds=600.0))
    env.answers(ON_THE_RELEASE)
    kept = env.brief(ana, app)
    assert kept["status"] == "ideas"
    assert env.brief(ana, app) == kept, "read back from the store: no read, so no limit"
    assert env.refused(ana, app, TODAY - timedelta(days=1)) == "rate_limited", "another day is another read"


def test_yesterdays_story_is_not_offered_again_today(env):
    ana = env.user("ana@northwind.example")
    app = env.app(env.project(ana))
    env.shipped(A_RELEASE)
    env.answers(ON_THE_RELEASE)
    yesterday = TODAY - timedelta(days=1)
    assert env.brief(ana, app, yesterday)["status"] == "ideas"
    # The same week read a day later: the release was told, and nothing else shipped.
    today = env.brief(ana, app, TODAY)
    assert today["status"] == "quiet" and env.model_calls == 1
    # A pull request merges: today's idea stands on it, never on the release.
    env.shipped(A_RELEASE, A_PULL, PULL | {"ref": "#413", "at": _at(TODAY)}, PULL | {"ref": "#414", "at": _at(TODAY)})
    env.answers(ON_THE_RELEASE, ON_THE_PULL)
    [idea] = env.brief(ana, app, TODAY)["ideas"]
    assert idea["idea"] == ON_THE_PULL["idea"]


def test_a_fortnight_of_answers_is_kept_and_no_more(env):
    ana = env.user("ana@northwind.example")
    app = env.app(env.project(ana))
    store = store_for(env.session, app.project_id, app.group_id)
    old, edge = DAY - timedelta(days=IDEAS_KEPT_DAYS + 1), DAY - timedelta(days=IDEAS_KEPT_DAYS)
    for day in (old, edge):
        store.ideas_set(day.isoformat(), {"brief": {"day": day.isoformat()}, "refs": [f"gh:pr-{day.day}"]})
    store.ideas_set(DAY.isoformat(), {"brief": {"day": DAY.isoformat()}, "refs": []})
    env.session.commit()
    kept = env.session.execute(select(AppStoreEntry.key).where(AppStoreEntry.kind == KIND_IDEAS)).scalars().all()
    assert sorted(kept) == [edge.isoformat(), DAY.isoformat()]
    assert store.ideas_get(old.isoformat()) is None and store.ideas_get(DAY.isoformat()) == {"brief": {"day": DAY.isoformat()}, "refs": []}
    # The app's own storage cannot see or name what the host keeps for it.
    assert store.kv_list() == [] and store.kv_get(DAY.isoformat()) is None


@pytest.mark.parametrize("sent, used", [
    ("2026-12-25", date(2026, 12, 25)),   # the reader is a day ahead of UTC
    ("2026-12-23", date(2026, 12, 23)),   # or a day behind
    ("2026-12-27", DAY),                  # a wrong clock: the server's own day
    ("2020-01-01", DAY),
    ("tomorrow", DAY),
    (None, DAY),
    (20261224, DAY),
])
def test_the_apps_today_is_used_only_beside_the_servers(sent, used):
    assert ideas.brief_day(sent, server_today=DAY) == used


def test_only_a_member_and_only_an_app_that_declared_it_reaches_the_tool(env):
    ana, eve = env.user("ana@northwind.example"), env.user("eve@else.example")
    project = env.project(ana)
    app, other = env.app(project), env.app(project, tools=("storage",))
    env.shipped(A_RELEASE)
    assert env.call(eve, app).status_code == 404
    assert env.refused(ana, other) == "not_declared"
    assert env.model_calls == 0


def test_a_member_who_turned_the_apps_data_off_is_refused_before_anything_is_read(env):
    ana = env.user("ana@northwind.example")
    app = env.app(env.project(ana))
    env.shipped(A_RELEASE)
    env.as_user = ana
    assert env.client.put(f"/api/user/apps/{app.id}/grants", json={"permission": "data", "allowed": False}).status_code == 200
    assert env.refused(ana, app) == "turned_off" and env.model_calls == 0
