"""The Post studio app's tools (#963): ``read_posts``, ``skip_draft`` and
``take_back`` (``service/app_host/posts.py``), and ``publish_post``, which the
server never runs.

What must hold. The app is told what waits for a yes, longest first, with every
slide and every word a person would be saying yes to, and counts that stay true
when a list is cut. Only this project's posts, accounts and pictures are read or
changed, for a member. A post past its time is asked about at the project's own
scheduler, on the owner's key and inside a deadline, and one not yet due never is.
A skip and a take-back do what Content Studio's own
buttons do, through the same code, and a booking is cancelled before the row
says so, and neither runs before the member said yes to it. Nothing an app can call publishes. Every string and the whole answer
are bounded, and what is counted holds no word of a post.

The clock is held at Monday, 11 January 2027, 08:00 UTC, the approved boards' day.
"""

from __future__ import annotations

import ast
import asyncio
import json
import pathlib
import uuid
from datetime import date, datetime, timedelta, timezone

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlmodel import Session

import agents.content.drafts as drafts
import agents.content.overdue as overdue
import routes.content as content_routes
import service.app_host.tools as host_tools
from agents.brand.channels import Platform
from agents.content.drafts import POST_FAILED, POST_TARGET, SkipReason
from agents.content.publishing import SLIDE_RENDER, cover_urls
from agents.content.schema import ContentStatus
from agents.core.events import EventKind
from db.session import get_session
from models.activity import ActivityLog
from models.artifact import Artifact
from models.auth import User
from models.content import AgentConversation, AgentEvent, ContentAsset, ContentPlan, ContentPost, ContentSocialLink
from models.membership import ROLE_COLLABORATOR, ProjectMember
from models.memory import ProjectMemory
from models.project import Project
from routes import app_host as routes
from service import auth as auth_service
from service.app_host import posts
from service.app_host.catalogue import (
    ACTS, CATALOGUE, NOT_WITH_PERSONAL, USES_PROJECT, USES_PUBLISH, USES_RESTORE, USES_SKIP, USES_UNSCHEDULE,
    permission_of, uses_of,
)
from service.app_host.store import store_for
from service.membership import ensure_owner_membership
from service.post_words import ACTION_CHANGED, ACTION_RESTORED, record_change, words_of
from service.ratelimit import RateLimit
from tests.conftest import make_sqlite_engine
from tests.fakes import PostBridgeQueue, connect_scheduler

NOW = datetime(2027, 1, 11, 8, 0, tzinfo=timezone.utc)
TOOLS = ("read_posts", "skip_draft", "take_back", "restore_words", "publish_post", "ask_duct", "open_duct")
PB_ID = PostBridgeQueue.POST_ID


def at(day: int, hour: int = 9, minute: int = 0) -> datetime:
    return datetime(2027, 1, day, hour, minute, tzinfo=timezone.utc)


def duct(asset: ContentAsset) -> str:
    return f"duct://assets/{asset.id}"


class _Env:
    """A project, its Post studio app, and posts as the studio stores them."""

    def __init__(self, session: Session, monkeypatch):
        self.session = session
        self.monkeypatch = monkeypatch
        self.as_user: User | None = None
        self.events: list[tuple[str, dict]] = []
        api = FastAPI()
        api.include_router(routes.router, prefix="/api/user/apps")
        api.include_router(content_routes.router, prefix="/api")
        api.dependency_overrides[get_session] = lambda: session
        api.dependency_overrides[auth_service.get_current_user] = lambda: self.as_user
        self.client = TestClient(api)
        for module in (host_tools, posts, drafts):
            monkeypatch.setattr(module, "utcnow", lambda: NOW)
        monkeypatch.setattr(posts, "capture_event", lambda name, props=None: self.events.append((name, props)))
        monkeypatch.setattr(overdue, "_settled_at", {})
        # A window left full by another test is not this one's.
        for limit in ("_READS", "_SKIPS", "_TAKE_BACKS", "_RESTORES"):
            monkeypatch.setattr(posts, limit, RateLimit(limit=1000, window_seconds=600.0))

    def save(self, row):
        self.session.add(row)
        self.session.commit()
        self.session.refresh(row)
        return row

    def user(self, email: str) -> User:
        return self.save(User(email=email))

    def project(self, owner: User, *collaborators: User, **fields) -> Project:
        project = Project(user_id=owner.id, name="Solo", slug=f"p-{uuid.uuid4().hex[:8]}", **fields)
        self.session.add(project)
        self.session.flush()
        ensure_owner_membership(project, self.session)
        for user in collaborators:
            self.session.add(ProjectMember(project_id=project.id, user_id=user.id, role=ROLE_COLLABORATOR))
        return self.save(project)

    def app(self, project: Project, tools: tuple[str, ...] = TOOLS, *, yes: tuple[User, ...] = ()) -> Artifact:
        """The app, already allowed to skip and to take back by each of ``yes``."""
        app = self._app(project, tools)
        for user in yes:
            for permission in ACTS:
                store_for(self.session, project.id, app.group_id).grant_set(user.id, permission, True)
        self.session.commit()
        return app

    def answer(self, who: User, app: Artifact, permission: str, allowed: bool) -> dict:
        """What the page keeps once the person answered its question."""
        self.as_user = who
        reply = self.client.put(f"/api/user/apps/{app.id}/grants", json={"permission": permission, "allowed": allowed})
        assert reply.status_code == 200, reply.text
        return reply.json()

    def _app(self, project: Project, tools: tuple[str, ...]) -> Artifact:
        manifest = {"title": "Post studio", "app": {"kind": "react"}, "capabilities": {"tools": list(tools)}}
        return self.save(Artifact(
            group_id=uuid.uuid4(), project_id=project.id, agent_type="duct", kind="custom-report", title="Post studio",
            content_type="application/vnd.duct.artifact-run+json",
            meta={"manifest": manifest, "app": {"entry": "App.jsx", "files": {"App.jsx": "export default () => null"}}},
        ))

    def post(self, project: Project, channel: str | list[str] = "linkedin", status: str = ContentStatus.DRAFT, **fields) -> ContentPost:
        fields.setdefault("post_type", "text")
        fields.setdefault("topic", "Why Solo starts at 12%")
        fields.setdefault("caption", "Every guide says to put 30% aside.")
        fields.setdefault("created_at", at(8))
        return self.save(ContentPost(
            project_id=project.id, post_dir_slug=uuid.uuid4().hex, status=status,
            platforms=[channel] if isinstance(channel, str) else channel, **fields,
        ))

    def asset(self, project: Project, post: ContentPost | None = None, asset_type: str = "generated", **fields) -> ContentAsset:
        fields.setdefault("mime_type", "image/png")
        return self.save(ContentAsset(
            project_id=project.id, post_id=post.id if post else None, asset_type=asset_type,
            url=f"https://cdn.solo.test/{uuid.uuid4().hex}", **fields,
        ))

    def link(self, project: Project, platform: str, username: str, publisher: str = "post_bridge") -> ContentSocialLink:
        return self.save(ContentSocialLink(
            project_id=project.id, publisher=publisher, external_account_id=uuid.uuid4().hex, platform=platform, username=username,
        ))

    def scheduler(self, owner: User, queue: PostBridgeQueue | None = None) -> PostBridgeQueue:
        """PostBridge, connected on the owner's key and faked beneath its client."""
        queue = queue or PostBridgeQueue()
        connect_scheduler(self.monkeypatch, self.session, owner.id, queue.publisher)
        return queue

    def booked(self, project: Project, queue: PostBridgeQueue, *, remote: str = "scheduled", ref: str = PB_ID, **fields) -> ContentPost:
        """A post the scheduler is holding, as a publish leaves it."""
        fields.setdefault("scheduled_at", at(14, 18))
        post = self.post(project, "tiktok", ContentStatus.SCHEDULED, publisher="post_bridge", publisher_post_id=ref, published_via="duct", **fields)
        queue.posts[ref] = {"id": ref, "caption": post.caption, "status": remote, "scheduled_at": fields["scheduled_at"].isoformat()}
        return post

    def call(self, who: User, app: Artifact, name: str = "read_posts", **arguments) -> dict:
        self.as_user = who
        reply = self.client.post(f"/api/user/apps/{app.id}/call", json={"name": name, "arguments": arguments})
        assert reply.status_code == 200, reply.text
        return reply.json()

    def ok(self, who: User, app: Artifact, name: str = "read_posts", **arguments) -> dict:
        body = self.call(who, app, name, **arguments)
        assert body["isError"] is False, body
        return body["structuredContent"]

    def refused(self, who: User, app: Artifact, name: str = "read_posts", **arguments) -> dict:
        body = self.call(who, app, name, **arguments)
        assert body["isError"] is True, body
        return body["structuredContent"]


@pytest.fixture
def env(monkeypatch):
    engine = make_sqlite_engine(drop_partial_indexes=True)
    session = Session(engine)
    yield _Env(session, monkeypatch)
    session.close()
    engine.dispose()


@pytest.fixture
def ana(env):
    return env.user("ana@solo.example")


def titles(rows: list[dict]) -> list[str]:
    return [row["title"] for row in rows]


# -- what waits -------------------------------------------------------------------------


def test_the_draft_that_waited_longest_comes_first_and_every_list_holds_its_own(env, ana):
    project = env.project(ana)
    env.post(project, topic="Newer", created_at=at(9))
    env.post(project, topic="Oldest", created_at=at(6))
    env.post(project, topic="Out later", status=ContentStatus.SCHEDULED, scheduled_at=at(18))
    env.post(project, topic="Out sooner", status=ContentStatus.SCHEDULED, scheduled_at=at(14))
    env.post(project, topic="Refused", status=ContentStatus.FAILED, scheduled_at=at(9))
    env.post(project, topic="Out", status=ContentStatus.POSTED, posted_at=at(10))
    env.post(project, topic="Said no", status=ContentStatus.DISCARDED)
    env.post(project, topic="Still in a chat", status=ContentStatus.PENDING)

    answer = env.ok(ana, env.app(project))

    assert answer["status"] == posts.STATUS_POSTS
    assert titles(answer["waiting"]) == ["Oldest", "Newer"]
    assert titles(answer["going_out"]) == ["Out sooner", "Out later"]
    assert titles(answer["not_out"]) == ["Refused"]
    assert titles(answer["went_out"]) == ["Out"]
    assert answer["counts"] == {"waiting": 2, "going_out": 2, "not_out": 1, "posted": 1}


def test_a_carousel_is_told_slide_by_slide_as_it_would_go_out(env, ana):
    project = env.project(ana)
    post = env.post(project, "instagram", post_type="slideshow", topic="The 12% rule", hashtags=["freelancetax", "#solo", " "])
    raw = env.asset(project, post)
    old = env.asset(project, post, SLIDE_RENDER, params={"slide_id": "slide-01"}, created_at=at(8, 9))
    render = env.asset(project, post, SLIDE_RENDER, params={"slide_id": "slide-01", "width": 1080, "height": 1920}, created_at=at(8, 10))
    env.asset(project, post, SLIDE_RENDER, params={"slide_id": "slide-01", "width": 1080, "height": 1350}, created_at=at(8, 11))
    cells = [env.asset(project, post) for _ in range(2)]
    post.slides = [
        {"slide_id": "slide-01", "headline": "The 12% rule", "image_url": raw.url},
        {"slide_id": "slide-02", "headline": "Move 12%", "subtext": "The same day.", "image_url": raw.url, "image_asset_id": str(raw.id)},
        {"slide_id": "slide-03", "headline": "Two ways", "items": [{"label": "Before", "image_url": cells[0].url}, {"label": "After", "image_url": cells[1].url}]},
        {"slide_id": "slide-04", "headline": "Nothing drawn yet", "subtext": "Its line."},
    ]
    env.save(post)

    [draft] = env.ok(ana, env.app(project))["waiting"]

    assert (draft["kind"], draft["slides_total"]) == ("slideshow", 4)
    assert draft["slides"] == [
        # The newest render at the frame most platforms get, not the older one or another size.
        {"pictures": [duct(render)], "composed": True, "headline": "The 12% rule", "line": ""},
        {"pictures": [duct(raw)], "composed": False, "headline": "Move 12%", "line": "The same day."},
        {"pictures": [duct(c) for c in cells], "composed": False, "headline": "Two ways", "line": "Before · After"},
        {"pictures": [], "composed": False, "headline": "Nothing drawn yet", "line": "Its line."},
    ]
    assert draft["picture"] == duct(render) and old.id != render.id
    # The same picture a card shows for it.
    assert cover_urls(env.session, [post])[post.id] == render.url
    assert draft["hashtags"] == ["#freelancetax", "#solo"]


def test_a_picture_of_another_projects_is_never_named(env, ana):
    project, other = env.project(ana), env.project(env.user("bo@solo.example"))
    theirs = env.asset(other)
    env.post(project, "instagram", post_type="slideshow", slides=[{"slide_id": "s", "headline": "H", "image_url": theirs.url, "image_asset_id": str(theirs.id)}])

    answer = env.ok(ana, env.app(project))

    assert answer["waiting"][0]["slides"][0]["pictures"] == [] and str(theirs.id) not in json.dumps(answer)


def test_a_video_has_its_still_its_length_and_its_file(env, ana):
    project = env.project(ana)
    post = env.post(project, "tiktok", post_type="video")
    still = env.asset(project, post)
    clip = env.asset(project, post, mime_type="video/mp4")
    post.video = {"asset_id": str(clip.id), "url": clip.url, "first_frame_url": still.url, "duration_seconds": 23.6, "aspect_ratio": "9:16"}
    env.save(post)

    [draft] = env.ok(ana, env.app(project))["waiting"]

    assert draft["video"] == {"file": duct(clip), "still": duct(still), "seconds": 24, "shape": "9:16"}
    assert (draft["kind"], draft["picture"], draft["slides"]) == ("video", duct(still), [])


def test_a_video_with_no_clip_yet_says_so(env, ana):
    project = env.project(ana)
    env.post(project, "tiktok", post_type="video")
    [draft] = env.ok(ana, env.app(project))["waiting"]
    assert draft["video"] is None and draft["picture"] is None


def test_the_words_keep_their_lines_and_say_when_they_were_cut(env, ana):
    project = env.project(ana)
    env.post(project, caption="First line.\n\nSecond line.", replies=["And a thread.", ""], created_at=at(6))
    env.post(project, caption="x" * (posts.WORDS_MAX_CHARS + 1), created_at=at(7))

    whole, cut = env.ok(ana, env.app(project))["waiting"]

    assert (whole["words"], whole["words_cut"], whole["replies"]) == ("First line.\n\nSecond line.", False, 1)
    assert cut["words_cut"] is True and len(cut["words"]) == posts.WORDS_MAX_CHARS and cut["words"].endswith("…")


def test_the_day_written_and_the_plans_day_are_the_readers(env, ana):
    project = env.project(ana)
    plan = env.save(ContentPlan(project_id=project.id, name="Plan", start_date=date(2027, 1, 11), days=[{}, {}, {}]))
    post = env.post(project, plan_id=plan.id, created_at=at(7, 23, 30))
    plan.days = [{"topic": "x"}, {"topic": "y"}, {"topic": "z", "post_id": str(post.id)}]
    env.save(plan)
    app = env.app(project)

    [utc] = env.ok(ana, app)["waiting"]
    [madrid] = env.ok(ana, app, tz="Europe/Madrid")["waiting"]

    assert (utc["written"], madrid["written"]) == ("2027-01-07", "2027-01-08")
    assert utc["plan_day"] == madrid["plan_day"] == "2027-01-13"


def test_the_suggested_time_is_the_one_the_drafts_queue_offers(env, ana, monkeypatch):
    monkeypatch.setattr(content_routes, "utcnow", lambda: NOW)
    project = env.project(ana)
    for day in range(1, 7):
        env.post(project, "instagram", ContentStatus.POSTED, posted_at=at(day, 17), perf={"views": 100 * day})
    env.post(project, "instagram", created_at=at(5))
    env.post(project, "tiktok", created_at=at(6))
    env.post(project, [], created_at=at(7))

    known, usual, nowhere = env.ok(ana, env.app(project), tz="Europe/Madrid")["waiting"]

    for draft, channel in ((known, "instagram"), (usual, "tiktok")):
        slot = env.client.get(f"/api/content/best-slot?project_id={project.id}&channel={channel}&tz=Europe/Madrid").json()
        assert (draft["suggested"]["at"], draft["suggested"]["reason"], draft["suggested"]["posts"]) == (slot["at"], slot["reason"], slot["posts"])
    assert known["suggested"] == {"at": "2027-01-11T17:00:00+00:00", "day": "2027-01-11", "time": "18:00", "reason": "history", "posts": 6}
    assert usual["suggested"]["reason"] == "default"
    # A draft for no channel has no hour to be good at.
    assert nowhere["suggested"] is None and nowhere["channels"] == []


# -- what is going out, what did not, what did ---------------------------------------------


def test_a_scheduled_post_names_its_accounts_and_its_scheduler(env, ana):
    env.scheduler(ana)
    project = env.project(ana)
    env.link(project, "tiktok", "solobudget")
    env.link(project, "tiktok", "@elsewhere", publisher="zernio")
    env.link(project, "linkedin", "solo-budget")
    env.post(project, "tiktok", ContentStatus.SCHEDULED, scheduled_at=at(14, 18), publisher="post_bridge", publisher_post_id="x")
    env.post(project, ["linkedin", "tiktok"])

    answer = env.ok(ana, env.app(project), tz="Europe/Madrid")

    [going] = answer["going_out"]
    assert (going["accounts"], going["accounts_total"], going["scheduler"]) == ([{"channel": "tiktok", "handle": "@solobudget"}], 1, "PostBridge")
    assert (going["day"], going["time"], going["awaiting_result"]) == ("2027-01-14", "19:00", False)
    assert [a["handle"] for a in answer["waiting"][0]["accounts"]] == ["@solobudget", "@solo-budget"]


def test_with_no_scheduler_connected_there_is_none_to_name(env, ana):
    project = env.project(ana)
    env.link(project, "linkedin", "solo-budget")
    env.post(project)
    [draft] = env.ok(ana, env.app(project))["waiting"]
    assert (draft["scheduler"], draft["accounts"]) == (None, [])


def test_the_accounts_of_a_scheduled_post_are_said_to_be_the_linked_ones(env, ana):
    """Nothing keeps the accounts a post was booked for, so the answer never
    lets the app say it knows them."""
    project = env.project(ana)
    env.post(project, status=ContentStatus.SCHEDULED, scheduled_at=at(14))
    [going] = env.ok(ana, env.app(project))["going_out"]
    assert going["accounts_are"] == posts.ACCOUNTS_LINKED == "linked"
    assert not [c for c in ContentPost.__table__.columns.keys() if "account" in c], "a post stores its accounts now: tell those, as booked"


# -- a post whose time has passed ------------------------------------------------------------


class _Watched(PostBridgeQueue):
    """Notes whether the database connection was given back before it was asked."""

    def __init__(self, session: Session) -> None:
        super().__init__()
        self.session, self.held = session, []

    def __call__(self, req):
        self.held.append(self.session.in_transaction())
        return super().__call__(req)


class _Slow(PostBridgeQueue):
    """Never answers about ``silent``; answers about the rest at once."""

    silent = PB_ID

    async def __call__(self, req):
        if self.silent in req.url.path:
            self.requests.append((req.method, req.url.path, None))
            await asyncio.sleep(60)
        return super().__call__(req)


def test_a_post_that_went_out_is_told_as_out(env, ana):
    queue = env.scheduler(ana, _Watched(env.session))
    project = env.project(ana)
    post = env.booked(project, queue, remote="posted", scheduled_at=at(10))
    queue.results[PB_ID] = [{"id": "r", "post_id": PB_ID, "success": True, "social_account_id": 1, "platform_data": {"url": "https://tiktok.test/1"}}]

    answer = env.ok(ana, env.app(project))

    assert (answer["going_out"], [p["post"] for p in answer["went_out"]]) == ([], [str(post.id)])
    # When it was due, not when somebody looked.
    assert answer["went_out"][0]["day"] == "2027-01-10" and answer["counts"]["posted"] == 1
    env.session.refresh(post)
    assert (post.status, post.published_url) == (ContentStatus.POSTED, "https://tiktok.test/1")
    assert queue.held and not any(queue.held), "the connection was held while the scheduler was asked"
    assert {method for method, _ in queue.calls()} == {"GET"}


def test_a_post_the_scheduler_refused_is_told_with_its_sentence_cut_to_size(env, ana):
    queue = env.scheduler(ana)
    project = env.project(ana)
    post = env.booked(project, queue, remote="failed", scheduled_at=at(10))
    queue.results[PB_ID] = [{"id": "r", "post_id": PB_ID, "success": False, "social_account_id": 1, "error": {"message": "TikTok needs reconnecting. " + "x" * 600}}]
    app = env.app(project)

    answer = env.ok(ana, app)

    assert answer["going_out"] == [] and answer["counts"]["not_out"] == 1
    [failed] = answer["not_out"]
    assert (failed["post"], failed["day"]) == (str(post.id), "2027-01-10")
    assert failed["scheduler_said"].startswith("TikTok needs reconnecting.") and len(failed["scheduler_said"]) == posts.REASON_MAX_CHARS
    [row] = env.session.execute(select(ActivityLog)).scalars().all()
    assert (row.action, row.source, row.target_id) == (POST_FAILED, "auto", str(post.id))
    # Settled: the next reading tells the same and asks nobody.
    asked = len(queue.calls())
    assert env.ok(ana, app)["not_out"][0]["scheduler_said"] == failed["scheduler_said"] and len(queue.calls()) == asked


def test_a_scheduler_that_does_not_answer_in_time_holds_up_no_answer_it_gave(env, ana, monkeypatch):
    monkeypatch.setattr(overdue, "SETTLE_DEADLINE", 0.3)
    queue = env.scheduler(ana, _Slow())
    project = env.project(ana)
    silent = env.booked(project, queue, remote="posted", scheduled_at=at(9))
    env.booked(project, queue, remote="posted", ref="pb_quick", scheduled_at=at(10), topic="Quick")

    answer = env.ok(ana, env.app(project))

    [going] = answer["going_out"]
    assert (going["post"], going["awaiting_result"], going["awaiting_why"]) == (str(silent.id), True, "timeout")
    assert titles(answer["went_out"]) == ["Quick"]
    env.session.refresh(silent)
    assert (silent.status, silent.publisher_post_id) == (ContentStatus.SCHEDULED, PB_ID)


def test_a_post_not_yet_due_is_never_asked_about(env, ana):
    queue = env.scheduler(ana)
    project = env.project(ana)
    env.booked(project, queue, ref="pb_later", scheduled_at=NOW + timedelta(minutes=1))
    untimed = env.booked(project, queue, ref="pb_untimed", scheduled_at=at(20))
    untimed.scheduled_at = None
    env.save(untimed)
    app = env.app(project)
    answer = env.ok(ana, app)
    assert queue.calls() == [] and {(p["awaiting_result"], p["awaiting_why"]) for p in answer["going_out"]} == {(False, None)}

    env.booked(project, queue, scheduled_at=at(10))
    env.ok(ana, app)
    assert queue.calls() == [("GET", f"/v1/posts/{PB_ID}")]


def test_a_post_of_another_projects_is_never_asked_about(env, ana):
    queue = env.scheduler(ana)
    env.booked(env.project(ana), queue, remote="posted", scheduled_at=at(10))
    project = env.project(ana)
    env.ok(ana, env.app(project))
    assert queue.calls() == []


def test_one_still_queued_says_so_and_is_not_asked_about_again_for_a_minute(env, ana):
    queue = env.scheduler(ana)
    project = env.project(ana)
    env.booked(project, queue, scheduled_at=at(10))
    app = env.app(project)
    whys = [env.ok(ana, app)["going_out"][0]["awaiting_why"] for _ in range(2)]
    assert whys == ["still_queued", "just_asked"] and len(queue.calls()) == 1
    # Content Studio's list shares the window: it is one step, whoever runs it.
    env.as_user = ana
    assert env.client.get("/api/content/posts", params={"project_id": str(project.id)}).status_code == 200
    assert len(queue.calls()) == 1


def test_more_overdue_than_one_reading_asks_about_wait_in_line(env, ana, monkeypatch):
    monkeypatch.setattr(overdue, "SETTLE_BATCH", 2)
    queue = env.scheduler(ana)
    project = env.project(ana)
    for n in range(3):
        env.booked(project, queue, ref=f"pb_{n}", scheduled_at=at(5 + n))
    going = env.ok(ana, env.app(project))["going_out"]
    assert [p["awaiting_why"] for p in going] == ["still_queued", "still_queued", "in_line"] and len(queue.calls()) == 2


@pytest.mark.parametrize("status, why", [(503, "unreachable"), (429, "busy"), (401, "key"), (400, "refused")])
def test_a_scheduler_that_will_not_say_leaves_the_post_and_a_code(env, ana, status, why):
    class Refusing(PostBridgeQueue):
        def __call__(self, req):
            return httpx.Response(status, json={"message": "Not today, see https://internal.example"})

    queue = env.scheduler(ana, Refusing())
    project = env.project(ana)
    post = env.booked(project, queue, scheduled_at=at(10))
    answer = env.ok(ana, env.app(project))
    assert (answer["going_out"][0]["awaiting_result"], answer["going_out"][0]["awaiting_why"]) == (True, why)
    assert "internal.example" not in json.dumps(answer)
    env.session.refresh(post)
    assert post.status == ContentStatus.SCHEDULED


def test_it_is_asked_on_the_owners_key_for_a_member_who_has_none(env, ana):
    queue = env.scheduler(ana)
    bo = env.user("bo@solo.example")
    project = env.project(ana, bo)
    env.booked(project, queue, remote="posted", scheduled_at=at(10))
    assert env.ok(bo, env.app(project))["counts"] == {"waiting": 0, "going_out": 0, "not_out": 0, "posted": 1}


def test_a_members_own_key_is_never_spent_for_an_owner_who_has_none(env, ana):
    bo = env.user("bo@solo.example")
    queue = env.scheduler(bo)
    project = env.project(ana, bo)
    env.booked(project, queue, remote="posted", scheduled_at=at(10))
    env.post(project, status=ContentStatus.SCHEDULED, scheduled_at=at(11, 7), topic="By hand")
    going = env.ok(bo, env.app(project))["going_out"]
    assert [p["awaiting_why"] for p in going] == ["not_connected", "not_booked"] and queue.calls() == []


def test_a_post_taken_back_while_the_scheduler_was_asked_stays_a_draft(env, ana):
    """The answer was about a booking that is gone by the time it arrives."""
    class TakenBackMeanwhile(PostBridgeQueue):
        def __call__(self, req):
            answer = super().__call__(req)
            post = env.session.get(ContentPost, taken.id)
            post.status, post.publisher_post_id, post.scheduled_at = ContentStatus.DRAFT.value, "", None
            env.save(post)
            return answer

    queue = env.scheduler(ana, TakenBackMeanwhile())
    project = env.project(ana)
    taken = env.booked(project, queue, remote="failed", scheduled_at=at(10))
    answer = env.ok(ana, env.app(project))
    assert answer["counts"] == {"waiting": 1, "going_out": 0, "not_out": 0, "posted": 0}
    assert env.session.execute(select(ActivityLog)).scalars().all() == []


def test_a_post_that_did_not_go_out_carries_the_schedulers_sentence_cut_to_size(env, ana):
    project = env.project(ana)
    post = env.post(project, "instagram", ContentStatus.FAILED, scheduled_at=at(9))
    for reason, when in (("An older reason.", at(8)), ("Instagram did not answer in time. " + "x" * 500, at(9))):
        env.save(ActivityLog(
            project_id=project.id, category="content", action=POST_FAILED, target_type=POST_TARGET, target_id=str(post.id),
            summary="", data={"reason": reason}, created_at=when,
        ))
    [failed] = env.ok(ana, env.app(project))["not_out"]
    assert failed["scheduler_said"].startswith("Instagram did not answer in time.") and len(failed["scheduler_said"]) == posts.REASON_MAX_CHARS
    # Everything a draft has, because trying again is another yes.
    assert failed["day"] == "2027-01-09" and failed["words"] and failed["suggested"]


def test_what_went_out_is_newest_first_with_numbers_or_none_and_the_rest_on_asking(env, ana):
    project = env.project(ana)
    for day in range(1, 11):
        env.post(project, status=ContentStatus.POSTED, posted_at=at(day), topic=f"Day {day}", perf={"view_count": 18_400, "likes": 0} if day == 9 else {})
    app = env.app(project)

    latest, rest = env.ok(ana, app), env.ok(ana, app, went_out="all")

    assert titles(latest["went_out"]) == ["Day 10", "Day 9", "Day 8"] and latest["counts"]["posted"] == 10
    assert latest["went_out"][0]["numbers"] is None, "none yet is not four zeros"
    assert latest["went_out"][1]["numbers"] == {"views": 18_400, "likes": 0, "comments": None, "shares": None}
    assert len(rest["went_out"]) == 10


def test_a_channel_narrows_the_lists_and_never_the_chips(env, ana):
    project = env.project(ana)
    env.post(project, ["linkedin", "tiktok"], topic="Both")
    env.post(project, "tiktok", ContentStatus.POSTED, posted_at=at(9), topic="Only TikTok")
    env.post(project, "instagram", topic="Only Instagram")
    app = env.app(project)

    everything, tiktok = env.ok(ana, app), env.ok(ana, app, channel="tiktok")

    assert [(c["channel"], c["posts"]) for c in everything["channels"]] == [("tiktok", 2), ("instagram", 1), ("linkedin", 1)]
    assert tiktok["channels"] == everything["channels"]
    assert (titles(tiktok["waiting"]), titles(tiktok["went_out"]), tiktok["channel"]) == (["Both"], ["Only TikTok"], "tiktok")
    assert tiktok["counts"] == {"waiting": 1, "going_out": 0, "not_out": 0, "posted": 1}
    # A channel with nothing on it is an empty list, and the project still has posts.
    assert env.ok(ana, app, channel="youtube")["status"] == posts.STATUS_POSTS


def test_no_posts_is_its_own_status(env, ana):
    answer = env.ok(ana, env.app(env.project(ana)))
    assert answer["status"] == posts.STATUS_NO_POSTS and answer["channels"] == [] and set(answer["counts"].values()) == {0}


# -- whose it is, how much, and what it leaves behind ------------------------------------------


def test_only_the_apps_own_project_is_read_and_only_by_a_member(env, ana):
    bo = env.user("bo@solo.example")
    project = env.project(ana, bo)
    env.post(env.project(ana), topic="Another project's")
    env.post(project, topic="Ours")
    app = env.app(project)

    assert titles(env.ok(bo, app)["waiting"]) == ["Ours"]
    env.as_user = env.user("eve@elsewhere.example")
    assert env.client.post(f"/api/user/apps/{app.id}/call", json={"name": "read_posts", "arguments": {}}).status_code == 404


def test_the_longest_project_still_fits_in_one_answer(env, ana):
    env.scheduler(ana)
    project = env.project(ana)
    every = [str(p) for p in Platform]
    for channel in every:
        env.link(project, channel, "h" * 200)
    slide = {"headline": '"' * 900, "subtext": '"' * 900}
    longest = {
        "topic": "t" * 5000, "caption": '"\n' * 20_000, "hashtags": ["#" + "h" * 300] * 100, "post_type": "slideshow",
        "slides": [{"slide_id": f"s{i}", **slide} for i in range(60)],
    }
    for status, n in ((ContentStatus.DRAFT, 25), (ContentStatus.FAILED, 7), (ContentStatus.SCHEDULED, 25), (ContentStatus.POSTED, 60)):
        for i in range(n):
            env.post(project, every, status, scheduled_at=at(20), posted_at=at(9) if status == ContentStatus.POSTED else None, perf={"views": 10**9}, **longest)

    answer = env.ok(ana, env.app(project), went_out="all")

    assert len(json.dumps(answer, ensure_ascii=False)) < host_tools.MAX_RESULT_BYTES
    assert answer["counts"] == {"waiting": 25, "going_out": 25, "not_out": 7, "posted": 60}
    assert len(answer["not_out"]) >= 2 and len(answer["going_out"]) == posts.GOING_OUT_LISTED and len(answer["went_out"]) == 50
    [first, *_] = answer["not_out"]
    assert len(first["slides"]) == posts.SLIDES_LISTED and first["slides_total"] == 60
    assert first["accounts_total"] == len(every) and len(first["accounts"]) == posts.ACCOUNTS_LISTED


def test_twenty_ordinary_drafts_are_all_told(env, ana):
    project = env.project(ana)
    for i in range(30):
        env.post(project, caption="A sentence of an ordinary length. " * 60, created_at=at(5) + timedelta(hours=i))
    answer = env.ok(ana, env.app(project))
    assert len(answer["waiting"]) == posts.WAITING_LISTED and answer["counts"]["waiting"] == 30


def test_a_read_leaves_nothing_behind_but_a_count_with_no_word_in_it(env, ana):
    project = env.project(ana)
    post = env.post(project, topic="Secret pricing")
    before = post.updated_at
    env.ok(ana, env.app(project), channel="linkedin")
    env.session.refresh(post)
    assert post.updated_at == before and env.session.execute(select(ActivityLog)).scalars().all() == []
    assert env.events == [(host_tools.EVENT_POSTS_SHOWN, {
        "app": host_tools.MADE_BY_A_MEMBER, "status": "posts", "narrowed": True, "waiting": 1, "going_out": 0, "not_out": 0, "posted": 0,
    })]


@pytest.mark.parametrize("odd", [{"channel": "myspace"}, {"channel": ["tiktok"]}, {"went_out": "everything"}, {"went_out": ["all"]}])
def test_an_argument_it_does_not_know_is_refused(env, ana, odd):
    assert env.refused(ana, env.app(env.project(ana)), **odd)["code"] == "bad_arguments"


def test_a_row_no_writer_makes_today_is_read_and_not_a_crash(env, ana):
    project = env.project(ana)
    env.post(project, "myspace", post_type="carousel", topic="", caption="", hashtags=[3, None], slides=["x", {"items": ["y"]}], replies=[None], video={"asset_id": 7}, created_at=at(5))
    env.post(project, "tiktok", post_type="video", video={"asset_id": "nope", "duration_seconds": "long"})
    env.post(project, status=ContentStatus.SCHEDULED)
    env.post(project, status=ContentStatus.POSTED)
    answer = env.ok(ana, env.app(project), today="yesterday", tz="Mars/Olympus")
    assert (answer["waiting"][0]["channels"], answer["waiting"][0]["title"]) == ([], "")
    assert answer["going_out"][0]["at"] is None and answer["went_out"][0]["day"] is None


# -- skip -------------------------------------------------------------------------------------


def test_a_skip_from_the_app_is_the_skip_the_drafts_queue_makes(env, ana):
    project = env.project(ana)
    here, there = (env.post(project, topic="Our pricing maths") for _ in range(2))
    app = env.app(project, yes=(ana,))

    told = env.ok(ana, app, "skip_draft", post=str(here.id), reason="too_revealing")
    env.as_user = ana
    assert env.client.post(f"/api/content/posts/{there.id}/skip", json={"reason": "too_revealing"}).status_code == 200

    assert told == {"post": str(here.id), "state": "skipped", "channels": ["linkedin"], "plan_day": None, "reason": "too_revealing", "learned": True}
    for post in (here, there):
        env.session.refresh(post)
        assert post.status == ContentStatus.DISCARDED
    memories = env.session.execute(select(ProjectMemory).where(ProjectMemory.project_id == project.id)).scalars().all()
    # Both teach the same lesson in the same words, so memory keeps it once or twice, never two ways.
    assert {(m.kind, m.title, m.source_type) for m in memories} == {
        ("feedback", 'Skipped a LinkedIn draft on "Our pricing maths": it gave too much away', "user"),
    }
    assert env.events == [(host_tools.EVENT_DRAFT_SKIPPED, {"app": host_tools.MADE_BY_A_MEMBER, "reason": "too_revealing", "learned": True})]
    assert env.session.execute(select(ActivityLog)).scalars().all() == []


def test_a_skip_says_which_day_of_the_plan_it_was_for(env, ana):
    project = env.project(ana)
    plan = env.save(ContentPlan(project_id=project.id, name="Plan", start_date=date(2027, 1, 13), days=[]))
    post = env.post(project, plan_id=plan.id)
    plan.days = [{"post_id": str(post.id)}]
    env.save(plan)
    app = env.app(project, (*TOOLS, "read_plans"), yes=(ana,))
    assert env.ok(ana, app, "skip_draft", post=str(post.id), reason="not_true")["plan_day"] == "2027-01-13"
    # "Wednesday is marked skipped in your plan": the plan says so of that very day.
    [row] = env.ok(ana, app, "read_plans", plan=str(plan.id))["plan"]["rows"]
    assert (row["day"], row["state"]) == ("2027-01-13", "skipped")


def test_only_a_waiting_draft_can_be_skipped_and_only_for_one_of_the_five_reasons(env, ana):
    project = env.project(ana)
    app = env.app(project, yes=(ana,))
    draft = env.post(project)
    for reason in ("meh", None, ["not_true"]):
        assert env.refused(ana, app, "skip_draft", post=str(draft.id), reason=reason)["code"] == "bad_arguments"
    for status in (ContentStatus.SCHEDULED, ContentStatus.POSTED, ContentStatus.FAILED, ContentStatus.DISCARDED):
        assert env.refused(ana, app, "skip_draft", post=str(env.post(project, status=status).id), reason="not_true")["code"] == "not_waiting"
    assert {r.value for r in SkipReason} == {"not_true", "too_revealing", "not_interesting", "already_said", "wrong_voice"}
    env.session.refresh(draft)
    assert draft.status == ContentStatus.DRAFT


# -- take back ------------------------------------------------------------------------------------


def test_taking_a_post_back_cancels_the_booking_and_deletes_nothing(env, ana):
    queue = env.scheduler(ana)
    project = env.project(ana)
    post = env.booked(project, queue, caption="Kept whole.")

    told = env.ok(ana, env.app(project, yes=(ana,)), "take_back", post=str(post.id))

    assert told == {"post": str(post.id), "state": "waiting", "channels": ["tiktok"], "plan_day": None, "cancelled": True}
    # One request, to cancel: nothing was created, edited or published there.
    assert queue.calls() == [("DELETE", f"/v1/posts/{PB_ID}")] and queue.posts == {}
    env.session.refresh(post)
    assert (post.status, post.scheduled_at, post.publisher_post_id, post.caption) == (ContentStatus.DRAFT, None, "", "Kept whole.")
    assert env.events == [(host_tools.EVENT_POST_TAKEN_BACK, {"app": host_tools.MADE_BY_A_MEMBER, "booked": True})]
    assert env.session.execute(select(ActivityLog)).scalars().all() == []


def test_a_collaborator_takes_a_post_back_on_the_owners_key(env, ana):
    queue = env.scheduler(ana)
    bo = env.user("bo@solo.example")
    project = env.project(ana, bo)
    post = env.booked(project, queue)
    assert env.ok(bo, env.app(project, yes=(bo,)), "take_back", post=str(post.id))["cancelled"] is True


def test_a_post_that_went_out_meanwhile_is_marked_posted_and_not_a_draft(env, ana):
    queue = env.scheduler(ana)
    project = env.project(ana)
    post = env.booked(project, queue, remote="posted")
    app = env.app(project, yes=(ana,))

    assert env.refused(ana, app, "take_back", post=str(post.id))["code"] == "already_out"

    env.session.refresh(post)
    assert post.status == ContentStatus.POSTED and post.publisher_post_id == PB_ID
    assert env.refused(ana, app, "take_back", post=str(post.id))["code"] == "already_out"


def test_a_scheduler_that_does_not_answer_leaves_the_post_scheduled(env, ana):
    queue = env.scheduler(ana)
    project = env.project(ana)
    post = env.booked(project, queue)
    queue.down = True

    told = env.refused(ana, env.app(project, yes=(ana,)), "take_back", post=str(post.id))

    assert (told["code"], told["why"]) == ("scheduler_failed", "unreachable") and "maintenance" not in json.dumps(told)
    env.session.refresh(post)
    assert (post.status, post.publisher_post_id) == (ContentStatus.SCHEDULED, PB_ID)
    assert env.events == []


def test_a_booking_at_a_scheduler_no_longer_connected_stays_and_says_so(env, ana):
    project = env.project(ana)
    post = env.booked(project, PostBridgeQueue())
    assert env.refused(ana, env.app(project, yes=(ana,)), "take_back", post=str(post.id))["code"] == "not_connected"
    env.session.refresh(post)
    assert post.status == ContentStatus.SCHEDULED


def test_a_post_marked_scheduled_by_hand_has_no_booking_to_cancel(env, ana):
    project = env.project(ana)
    post = env.post(project, status=ContentStatus.SCHEDULED, scheduled_at=at(14))
    assert env.ok(ana, env.app(project, yes=(ana,)), "take_back", post=str(post.id))["cancelled"] is False
    env.session.refresh(post)
    assert (post.status, post.scheduled_at) == (ContentStatus.DRAFT, None)


def test_only_a_scheduled_post_can_be_taken_back(env, ana):
    project = env.project(ana)
    app = env.app(project, yes=(ana,))
    for status in (ContentStatus.DRAFT, ContentStatus.FAILED, ContentStatus.DISCARDED):
        assert env.refused(ana, app, "take_back", post=str(env.post(project, status=status).id))["code"] == "not_scheduled"


# -- both writes ---------------------------------------------------------------------------------------


@pytest.mark.parametrize("tool, status", [("skip_draft", ContentStatus.DRAFT), ("take_back", ContentStatus.SCHEDULED)])
def test_a_reference_is_good_only_for_a_post_of_the_apps_project(env, ana, tool, status):
    project = env.project(ana)
    app = env.app(project, yes=(ana,))
    # Ana owns this one too, and it is still not this app's.
    elsewhere = env.post(env.project(ana), status=status)
    unsaved = env.post(project, status=ContentStatus.PENDING)
    for ref in (str(elsewhere.id), str(unsaved.id), str(uuid.uuid4())):
        assert env.refused(ana, app, tool, post=ref, reason="not_true")["code"] == "not_found"
    for ref in (None, "", "x", 7, [str(elsewhere.id)]):
        assert env.refused(ana, app, tool, post=ref, reason="not_true")["code"] == "bad_arguments"
    env.session.refresh(elsewhere)
    env.session.refresh(unsaved)
    assert (elsewhere.status, unsaved.status) == (status, ContentStatus.PENDING)


_WRITES = pytest.mark.parametrize("tool, status, group, does, other", [
    ("skip_draft", ContentStatus.DRAFT, USES_SKIP, "skip a draft for you", "take_back"),
    ("take_back", ContentStatus.SCHEDULED, USES_UNSCHEDULE, "take a scheduled post back to a draft", "skip_draft"),
])


@_WRITES
def test_neither_write_runs_until_the_member_said_yes_to_that_one(env, ana, tool, status, group, does, other):
    project = env.project(ana)
    app = env.app(project)
    post = env.post(project, status=status)
    call = {"post": str(post.id), "reason": "not_true"}

    asked = env.refused(ana, app, tool, **call)

    assert (asked["code"], asked["permission"]) == ("needs_consent", group) and does in asked["error"]
    env.session.refresh(post)
    assert post.status == status and env.events == []
    # Asked before anything is looked up: a refusal says nothing of the post.
    assert env.refused(ana, app, tool, post=str(uuid.uuid4()), reason="not_true") == asked
    env.ok(ana, app)   # reading waits for nobody

    assert env.answer(ana, app, group, True)["allowed"] == {group: True}
    assert env.refused(ana, app, other, **call)["code"] == "needs_consent", "a yes to one is not a yes to the other"
    env.ok(ana, app, tool, **call)
    env.session.refresh(post)
    assert post.status != status
    [row] = env.session.execute(select(ActivityLog)).scalars().all()
    assert (row.action, row.summary) == ("app.access_allowed", f"Let “Post studio” {does}")


@_WRITES
def test_a_no_is_kept_and_not_asked_again(env, ana, tool, status, group, does, other):
    project = env.project(ana)
    app = env.app(project)
    post = env.post(project, status=status)

    assert env.answer(ana, app, group, False)["allowed"] == {group: False}

    assert env.refused(ana, app, tool, post=str(post.id), reason="not_true")["code"] == "turned_off"
    env.session.refresh(post)
    assert post.status == status
    env.ok(ana, app)
    assert env.refused(ana, app, other, post=str(post.id), reason="not_true")["code"] == "needs_consent"
    [row] = env.session.execute(select(ActivityLog)).scalars().all()
    assert (row.action, row.summary) == ("app.access_refused", f"Did not let “Post studio” {does}")


@_WRITES
def test_a_yes_is_one_members_for_one_app(env, ana, tool, status, group, does, other):
    bo = env.user("bo@solo.example")
    project = env.project(ana, bo)
    app = env.app(project, yes=(ana,))
    call = {"post": str(env.post(project, status=status).id), "reason": "not_true"}
    assert env.refused(bo, app, tool, **call)["code"] == "needs_consent"
    assert env.refused(ana, env.app(project), tool, **call)["code"] == "needs_consent"


def test_only_an_app_that_declared_a_write_can_be_allowed_it(env, ana):
    app = env.app(env.project(ana), ("read_posts", "skip_draft"))
    env.as_user = ana
    assert env.client.put(f"/api/user/apps/{app.id}/grants", json={"permission": USES_UNSCHEDULE, "allowed": True}).status_code == 422
    env.answer(ana, app, USES_SKIP, True)
    assert env.client.get(f"/api/user/apps/{app.id}/grants").json()["allowed"] == {USES_SKIP: True}


@pytest.mark.parametrize("tool, limit, status", [
    ("read_posts", "_READS", ContentStatus.DRAFT), ("skip_draft", "_SKIPS", ContentStatus.DRAFT), ("take_back", "_TAKE_BACKS", ContentStatus.SCHEDULED),
])
def test_each_has_a_limit_of_its_own(env, ana, monkeypatch, tool, limit, status):
    project = env.project(ana)
    post = env.post(project, status=status)
    monkeypatch.setattr(posts, limit, RateLimit(limit=0, window_seconds=600.0))
    arguments = {} if tool == "read_posts" else {"post": str(post.id), "reason": "not_true"}
    assert env.refused(ana, env.app(project, yes=(ana,)), tool, **arguments)["code"] == "rate_limited"
    env.session.refresh(post)
    assert post.status == status


# -- words Duct changed, and getting them back (#981) ----------------------------------------------------

OLD_WORDS = "Every guide says to put 30% aside. Solo starts you at 12%. The full breakdown is in Solo."
NEW_WORDS = "Every guide says 30%. Solo starts you at 12%."


def _duct_changes(env, post: ContentPost, *, by: User, conversation: uuid.UUID | None = None, **now) -> None:
    """The post writer saving over a saved post, as ``submit_post_draft`` does, in ``by``'s chat."""
    before = words_of(post)
    for field, value in now.items():
        setattr(post, field, value)
    env.save(post)
    record_change(env.session, post, before, user_id=by.id, conversation_id=conversation, agent_type="insights")


def test_a_draft_duct_changed_says_so_and_gets_its_earlier_words_back(env, ana):
    project = env.project(ana)
    post = env.post(project, caption=OLD_WORDS, title="Why 12%", hashtags=["solo", "tax"])
    untouched = env.post(project, topic="Another", created_at=at(9))
    app = env.app(project, yes=(ana,))
    assert [draft["changed"] for draft in env.ok(ana, app)["waiting"]] == [None, None]

    _duct_changes(env, post, by=ana, caption=NEW_WORDS, hashtags=["solo"])

    first, second = env.ok(ana, app)["waiting"]
    assert first["words"] == NEW_WORDS and second["changed"] is None
    # Who, the day in the reader's zone, and the reference the restore takes.
    assert first["changed"]["by"] == "duct" and date.fromisoformat(first["changed"]["day"]) and uuid.UUID(first["changed"]["edit"])
    told = env.ok(ana, app, "restore_words", post=str(post.id), edit=first["changed"]["edit"])

    assert told == {"post": str(post.id), "state": "waiting", "channels": ["linkedin"], "plan_day": None, "restored": True}
    env.session.refresh(post)
    env.session.refresh(untouched)
    assert (post.caption, post.title, post.hashtags, post.status) == (OLD_WORDS, "Why 12%", ["solo", "tax"], ContentStatus.DRAFT)
    assert env.ok(ana, app)["waiting"][0]["changed"] is None
    actions = [row.action for row in env.session.execute(select(ActivityLog).order_by(ActivityLog.created_at)).scalars()]
    assert actions == [ACTION_CHANGED, ACTION_RESTORED]
    assert (host_tools.EVENT_WORDS_RESTORED, {"app": host_tools.MADE_BY_A_MEMBER}) in env.events
    # Undone once: the same reference is spent.
    assert env.refused(ana, app, "restore_words", post=str(post.id), edit=first["changed"]["edit"])["code"] == "changed_since"


def test_words_edited_again_since_are_the_newer_truth(env, ana):
    project = env.project(ana)
    post = env.post(project, caption=OLD_WORDS)
    app = env.app(project, yes=(ana,))
    _duct_changes(env, post, by=ana, caption=NEW_WORDS)
    edit = env.ok(ana, app)["waiting"][0]["changed"]["edit"]

    post.caption = "Her own third version."
    env.save(post)

    assert env.ok(ana, app)["waiting"][0]["changed"] is None
    assert env.refused(ana, app, "restore_words", post=str(post.id), edit=edit)["code"] == "changed_since"
    env.session.refresh(post)
    assert post.caption == "Her own third version."


def test_only_the_newest_change_can_be_undone(env, ana):
    project = env.project(ana)
    post = env.post(project, caption=OLD_WORDS)
    app = env.app(project, yes=(ana,))
    _duct_changes(env, post, by=ana, caption=NEW_WORDS)
    older = env.ok(ana, app)["waiting"][0]["changed"]["edit"]
    _duct_changes(env, post, by=ana, caption="Shorter still.")

    newest = env.ok(ana, app)["waiting"][0]["changed"]["edit"]
    assert newest != older
    assert env.refused(ana, app, "restore_words", post=str(post.id), edit=older)["code"] == "changed_since"
    env.ok(ana, app, "restore_words", post=str(post.id), edit=newest)
    env.session.refresh(post)
    assert post.caption == NEW_WORDS


def test_one_request_is_one_change_however_many_times_the_writer_saved(env, ana):
    """A draft, then the same draft tightened, while answering one message:
    Undo gives back the words from before she asked, not the half-way ones."""
    project = env.project(ana)
    post = env.post(project, caption=OLD_WORDS)
    app = env.app(project, yes=(ana,))
    chat = env.save(AgentConversation(project_id=project.id, agent_type="insights", mode="chat"))

    def says(seq: int) -> None:
        env.save(AgentEvent(conversation_id=chat.id, seq=seq, kind=EventKind.USER, data={"content": "shorter"}))

    says(1)
    _duct_changes(env, post, by=ana, conversation=chat.id, caption=NEW_WORDS)
    _duct_changes(env, post, by=ana, conversation=chat.id, caption="Shorter still.")
    [row] = env.session.execute(select(ActivityLog)).scalars().all()
    assert (row.data["before"]["caption"], row.data["after"]["caption"]) == (OLD_WORDS, "Shorter still.")

    # She says something more: what Duct does next is a change of its own.
    says(2)
    _duct_changes(env, post, by=ana, conversation=chat.id, caption="With a hook. Shorter still.")
    assert len(env.session.execute(select(ActivityLog)).scalars().all()) == 2
    env.ok(ana, app, "restore_words", post=str(post.id), edit=env.ok(ana, app)["waiting"][0]["changed"]["edit"])
    env.session.refresh(post)
    assert post.caption == "Shorter still."


def test_a_change_put_back_by_the_writer_itself_leaves_nothing_to_undo(env, ana):
    project = env.project(ana)
    post = env.post(project, caption=OLD_WORDS)
    chat = env.save(AgentConversation(project_id=project.id, agent_type="insights", mode="chat"))
    _duct_changes(env, post, by=ana, conversation=chat.id, caption=NEW_WORDS)
    _duct_changes(env, post, by=ana, conversation=chat.id, caption=OLD_WORDS)
    assert env.ok(ana, env.app(project))["waiting"][0]["changed"] is None


def test_only_the_member_whose_chat_changed_the_words_can_put_them_back(env, ana):
    ben = env.user("ben@solo.example")
    project = env.project(ana, ben)
    post = env.post(project, caption=OLD_WORDS)
    app = env.app(project, yes=(ana, ben))
    _duct_changes(env, post, by=ana, caption=NEW_WORDS)
    edit = env.ok(ana, app)["waiting"][0]["changed"]["edit"]

    # Ben reads the new words, with no mark and no way back: he did not ask for them.
    theirs = env.ok(ben, app)["waiting"][0]
    assert theirs["words"] == NEW_WORDS and theirs["changed"] is None
    assert env.refused(ben, app, "restore_words", post=str(post.id), edit=edit)["code"] == "changed_since"
    env.session.refresh(post)
    assert post.caption == NEW_WORDS
    env.ok(ana, app, "restore_words", post=str(post.id), edit=edit)


def test_a_save_that_changed_no_word_and_an_unsaved_draft_leave_no_mark(env, ana):
    project = env.project(ana)
    post = env.post(project, caption=OLD_WORDS)
    unsaved = env.post(project, status=ContentStatus.PENDING, caption=OLD_WORDS)
    _duct_changes(env, post, by=ana, topic="Renamed, same words")
    _duct_changes(env, unsaved, by=ana, caption=NEW_WORDS)
    assert env.session.execute(select(ActivityLog)).scalars().all() == []
    assert env.ok(ana, env.app(project))["waiting"][0]["changed"] is None


def test_words_are_put_back_only_on_a_waiting_draft_of_this_project(env, ana):
    project, other = env.project(ana), env.project(env.user("eve@else.example"))
    queue = env.scheduler(ana)
    booked = env.booked(project, queue)
    theirs = env.post(other, caption=OLD_WORDS)
    app = env.app(project, yes=(ana,))
    _duct_changes(env, booked, by=ana, caption=NEW_WORDS)
    _duct_changes(env, theirs, by=ana, caption=NEW_WORDS)
    edits = {str(row.target_id): str(row.id) for row in env.session.execute(select(ActivityLog)).scalars()}

    assert env.refused(ana, app, "restore_words", post=str(booked.id), edit=edits[str(booked.id)])["code"] == "not_waiting"
    assert env.refused(ana, app, "restore_words", post=str(theirs.id), edit=edits[str(theirs.id)])["code"] == "not_found"
    assert env.refused(ana, app, "restore_words", post=str(booked.id), edit="nope")["code"] == "bad_arguments"
    # One post's change is no key to another's words.
    mine = env.post(project, caption=OLD_WORDS, created_at=at(7))
    assert env.refused(ana, app, "restore_words", post=str(mine.id), edit=edits[str(booked.id)])["code"] == "changed_since"
    for post in (booked, theirs):
        env.session.refresh(post)
        assert post.caption == NEW_WORDS


def test_putting_words_back_waits_for_a_yes_of_its_own(env, ana):
    project = env.project(ana)
    post = env.post(project, caption=OLD_WORDS)
    app = env.app(project)
    _duct_changes(env, post, by=ana, caption=NEW_WORDS)
    edit = env.ok(ana, app)["waiting"][0]["changed"]["edit"]

    asked = env.refused(ana, app, "restore_words", post=str(post.id), edit=edit)
    assert (asked["code"], asked["permission"]) == ("needs_consent", USES_RESTORE)
    assert "put back a draft's words" in asked["error"]
    env.answer(ana, app, USES_SKIP, True)
    assert env.refused(ana, app, "restore_words", post=str(post.id), edit=edit)["code"] == "needs_consent"
    env.answer(ana, app, USES_RESTORE, True)
    env.ok(ana, app, "restore_words", post=str(post.id), edit=edit)


# -- nothing here publishes ---------------------------------------------------------------------------------


def test_one_group_a_tool_and_a_write_says_it_is_one():
    assert (uses_of("read_posts"), CATALOGUE["read_posts"].writes, CATALOGUE["read_posts"].open_world) == (USES_PROJECT, False, True)
    groups = {name: uses_of(name) for name in ("skip_draft", "take_back", "restore_words", "publish_post")}
    assert groups == {"skip_draft": USES_SKIP, "take_back": USES_UNSCHEDULE, "restore_words": USES_RESTORE, "publish_post": USES_PUBLISH}
    assert all([name for name, tool in CATALOGUE.items() if tool.uses == group] == [mine] for mine, group in groups.items())
    assert ACTS == {USES_SKIP, USES_UNSCHEDULE, USES_RESTORE}
    assert CATALOGUE["skip_draft"].writes and CATALOGUE["take_back"].writes and CATALOGUE["restore_words"].writes
    assert [permission_of(name) for name in groups] == [USES_SKIP, USES_UNSCHEDULE, USES_RESTORE, ""]
    assert {"skip_draft", "take_back", "restore_words"} <= NOT_WITH_PERSONAL


def test_the_server_never_opens_a_dialog_or_publishes_for_an_app(env, ana, monkeypatch):
    """A page's word that it opened the dialog reaches no scheduler, changes no
    post, and keeps nothing it was told beside it."""
    events: list[tuple] = []
    monkeypatch.setattr("service.analytics.capture_event", lambda name, props=None: events.append((name, props)))
    queue = env.scheduler(ana)
    project = env.project(ana)
    post = env.post(project)

    told = env.ok(ana, env.app(project), "publish_post", post=str(post.id), social_account_ids=["1"], scheduled_at="2027-01-13T09:00:00Z")

    assert told == {"recorded": True} and queue.calls() == []
    env.session.refresh(post)
    assert post.status == ContentStatus.DRAFT
    [row] = env.session.execute(select(ActivityLog)).scalars().all()
    assert row.action == host_tools.ACTION_OPENED_PUBLISH
    assert events == [(host_tools.EVENT_OPENED_PUBLISH, {"app": host_tools.MADE_BY_A_MEMBER, "tool": "publish_post"})]
    assert str(post.id) not in row.summary + str(row.data) + str(events)


# What puts words on a social account: publishing's own two, and the port's.
_SENDS = {"send_post", "record_published", "create_post", "publish_post_route", "push_edit"}


def test_no_code_an_app_can_reach_names_a_way_to_publish():
    """The app host may read publishing's rules and cancel through them. A
    module there that imports or calls what sends a post is a decision to be
    made here, not a line in a diff."""
    host = pathlib.Path(posts.__file__).parent
    for path in host.glob("*.py"):
        if path.name == "_shipped.py":
            continue   # an app's source, as data
        tree = ast.parse(path.read_text())
        used = {n.id for n in ast.walk(tree) if isinstance(n, ast.Name)} | {n.attr for n in ast.walk(tree) if isinstance(n, ast.Attribute)}
        used |= {a.name for n in ast.walk(tree) if isinstance(n, ast.ImportFrom) for a in n.names}
        assert not used & _SENDS, f"{path.name} can publish: {used & _SENDS}"
