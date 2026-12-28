"""The Planner app's tool (#962): ``read_plans`` (``service/app_host/plans.py``)
and the board's rules it stands on (``agents/content/plan_board.py``).

What must hold. The app is told what the plan board would show: which plan is
open today, where each post stands, and counts that add up. A day is the
reader's, not the server's. Only this project's plans and posts are read, for
a member, and a reference is handed out only for a post that is there. Every
string and the whole answer are bounded, whatever a plan holds. When a day last
changed is read off the chats that changed it and claimed only when known. An
answer writes nothing, and what is counted holds no word of a plan.

The clock is held at Monday, 11 January 2027, 08:00 UTC, the approved boards' day.
"""

from __future__ import annotations

import json
import uuid
from datetime import date, datetime, timedelta, timezone

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.dialects import postgresql
from sqlmodel import Session

import service.app_host.tools as host_tools
from agents.brand.channels import Platform
from agents.content.plan_proposal import ACCEPTED, PROPOSED, REJECTED
from agents.content.schema import ContentStatus, ContentTool
from agents.core.events import EventKind
from db.session import get_session
from models.activity import ActivityLog
from models.artifact import Artifact
from models.auth import User
from models.content import AgentConversation, AgentEvent, ContentPlan, ContentPost, ContentSocialLink
from models.membership import ROLE_COLLABORATOR, ProjectMember
from models.project import Project
from routes import app_host as routes
from service import auth as auth_service
from service.app_host import plans
from service.app_host.catalogue import CATALOGUE, USES_PROJECT, permission_of
from service.membership import ensure_owner_membership
from service.ratelimit import RateLimit
from tests.conftest import make_sqlite_engine

NOW = datetime(2027, 1, 11, 8, 0, tzinfo=timezone.utc)
TODAY = NOW.date()
WED = date(2027, 1, 6)

STRATEGY = {
    "exploit": "text", "exploit_evidence": "Text posts got the most replies, median 14 over 6 posts.",
    "explore": "video", "explore_evidence": "No short video has gone out yet.",
    "lesson": "Posts that open with question_open_loop got twice the replies.",
    "best_times": "Weekdays before 10:00.", "experiment": "Two short videos, judged on saves.", "review_notes": "Less about pricing.",
    "mix": {"goal": "engagement", "channels": [
        {"channel": "linkedin", "last_days": 3, "standing": "leads", "scaling": "text", "testing": ["image"]},
        {"channel": "instagram", "last_days": 3, "standing": "holds", "scaling": "slideshow", "testing": []},
        {"channel": "tiktok", "last_days": 0, "standing": "untested", "scaling": "", "testing": ["video"]},
    ]},
}


def at(day: int, hour: int = 9, minute: int = 0) -> datetime:
    return datetime(2027, 1, day, hour, minute, tzinfo=timezone.utc)


def planned(topic: str, channel: str = "linkedin", kind: str = "text", **more) -> dict:
    return {"topic": topic, "pillar": "Money", "platforms": [channel], "post_type": kind, "status": "pending", **more}


class _Env:
    """A project, its Planner app, and plans and posts as the studio stores them."""

    def __init__(self, session: Session, monkeypatch):
        self.session = session
        self.as_user: User | None = None
        self.events: list[tuple[str, dict]] = []
        api = FastAPI()
        api.include_router(routes.router, prefix="/api/user/apps")
        api.dependency_overrides[get_session] = lambda: session
        api.dependency_overrides[auth_service.get_current_user] = lambda: self.as_user
        self.client = TestClient(api)
        monkeypatch.setattr(host_tools, "utcnow", lambda: NOW)
        monkeypatch.setattr(plans, "utcnow", lambda: NOW)
        monkeypatch.setattr(plans, "capture_event", lambda name, props=None: self.events.append((name, props)))

    def _save(self, row):
        self.session.add(row)
        self.session.commit()
        self.session.refresh(row)
        return row

    def user(self, email: str) -> User:
        return self._save(User(email=email))

    def project(self, owner: User, *collaborators: User, **fields) -> Project:
        project = Project(user_id=owner.id, name="Solo", slug=f"p-{uuid.uuid4().hex[:8]}", **fields)
        self.session.add(project)
        self.session.flush()
        ensure_owner_membership(project, self.session)
        for user in collaborators:
            self.session.add(ProjectMember(project_id=project.id, user_id=user.id, role=ROLE_COLLABORATOR))
        return self._save(project)

    def app(self, project: Project, tools: tuple[str, ...] = ("read_plans", "ask_duct", "open_duct")) -> Artifact:
        manifest = {"title": "Planner", "app": {"kind": "react"}, "capabilities": {"tools": list(tools)}}
        return self._save(Artifact(
            group_id=uuid.uuid4(), project_id=project.id, agent_type="duct", kind="custom-report", title="Planner",
            content_type="application/vnd.duct.artifact-run+json",
            meta={"manifest": manifest, "app": {"entry": "App.jsx", "files": {"App.jsx": "export default () => null"}}},
        ))

    def plan(self, project: Project, days: list, start: date | None = WED, *, name: str = "Two weeks of posts", made: datetime = at(5), strategy: dict | None = None) -> ContentPlan:
        return self._save(ContentPlan(
            project_id=project.id, name=name, start_date=start, days=days, strategy=strategy or {}, created_at=made, updated_at=made,
        ))

    def post(self, plan: ContentPlan, index: int, status: str = ContentStatus.DRAFT, *, project: Project | None = None, **fields) -> ContentPost:
        """The post drafted for a day of the plan, and the day pointing at it."""
        fields.setdefault("platforms", [])
        post = self._save(ContentPost(
            project_id=project.id if project else plan.project_id, plan_id=plan.id, post_dir_slug=uuid.uuid4().hex,
            status=status, post_type=fields.pop("post_type", plan.days[index]["post_type"]), **fields,
        ))
        days = [dict(d) for d in plan.days]
        days[index].update(post_id=str(post.id), status="posted" if status == ContentStatus.POSTED else "draft")
        plan.days = days
        self._save(plan)
        return post

    def chat(self, project: Project, *rows: tuple[str, dict, datetime]) -> None:
        """A chat's transcript: ``(kind, data, when)``."""
        chat = self._save(AgentConversation(agent_type="insights", project_id=project.id, last_active_at=NOW))
        for seq, (kind, data, when) in enumerate(rows, 1):
            self.session.add(AgentEvent(conversation_id=chat.id, seq=seq, kind=kind, data=data, created_at=when))
        self.session.commit()

    def call(self, who: User, app: Artifact, today: date = TODAY, **arguments) -> dict:
        self.as_user = who
        reply = self.client.post(f"/api/user/apps/{app.id}/call", json={"name": "read_plans", "arguments": {"today": today.isoformat(), **arguments}})
        assert reply.status_code == 200, reply.text
        return reply.json()

    def read(self, who: User, app: Artifact, today: date = TODAY, **arguments) -> dict:
        body = self.call(who, app, today, **arguments)
        assert body["isError"] is False, body
        return body["structuredContent"]

    def refused(self, who: User, app: Artifact, **arguments) -> str:
        body = self.call(who, app, **arguments)
        assert body["isError"] is True, body
        return body["structuredContent"]["code"]


@pytest.fixture
def env(monkeypatch):
    engine = make_sqlite_engine(drop_partial_indexes=True)
    session = Session(engine)
    yield _Env(session, monkeypatch)
    session.close()
    engine.dispose()


def second_week(env: _Env, project: Project) -> ContentPlan:
    """The approved boards' case: nine posts, four out, Friday's not, today's
    approved, tomorrow's drafted, two to write."""
    plan = env.plan(project, [
        planned("Three things I stopped putting in proposals"),
        planned("What I charge for, and what I don't", "instagram", "slideshow"),
        planned("What a late invoice really costs", "instagram", "slideshow"),
        planned("A Saturday reset for your numbers", "tiktok", "video"),
        planned("The question I ask before every project"),
        planned("What I'd tell myself in year one"),
        planned("Your first freelance budget in 5 steps", "instagram", "slideshow"),
        planned("The email that got three late invoices paid", kind="image"),
        planned("Tax pots are here: set one up in a minute", "tiktok", "video", sources=[
            {"ref": "gh:pr-412", "kind": "pull_request", "title": "tax pots", "url": "https://github.com/solo/app/pull/412", "raw": "#412"},
            {"ref": "gh:r-1.4", "kind": "release", "title": "1.4"},
        ]),
    ], strategy=STRATEGY)
    for index in (0, 1, 3, 4):
        env.post(plan, index, ContentStatus.POSTED, posted_at=at(6 + index, 9, 2))
    env.post(plan, 5, ContentStatus.SCHEDULED, scheduled_at=at(11, 9))
    env.post(plan, 6, ContentStatus.DRAFT)
    return plan


def states(answer: dict) -> list[str]:
    return [row["state"] for row in answer["plan"]["rows"]]


# -- the plan on its second week --------------------------------------------------------


def test_a_plan_in_its_second_week_is_told_as_the_board_shows_it(env):
    ana = env.user("ana@solo.example")
    project = env.project(ana)
    plan = second_week(env, project)
    answer = env.read(ana, env.app(project))
    assert (answer["status"], answer["day"], answer["plans_total"], answer["new_plan_from"]) == ("plan", "2027-01-11", 1, "2027-01-15")
    shown = answer["plan"]
    assert (shown["id"], shown["first_day"], shown["last_day"], shown["state"]) == (str(plan.id), "2027-01-06", "2027-01-14", "current")
    assert shown["week"] == {"number": 2, "of": 2}
    assert shown["counts"] == {"total": 9, "posted": 4, "not_out": 1, "to_go": 4, "skipped": 0}
    assert answer["plans"] == [{k: shown[k] for k in ("id", "name", "first_day", "last_day", "state", "counts")}]
    assert [(c["channel"], c["total"], c["posted"], c["not_out"], c["to_go"]) for c in shown["channels"]] == [
        ("linkedin", 4, 2, 0, 2), ("instagram", 3, 1, 1, 1), ("tiktok", 2, 1, 0, 1),
    ]
    assert states(answer) == ["posted", "posted", "not_out", "posted", "posted", "approved", "drafted", "to_write", "to_write"]
    assert [row["number"] for row in shown["rows"]] == list(range(1, 10)) and shown["next_to_write"] == 8
    friday, today = shown["rows"][2], shown["rows"][5]
    assert (friday["day"], friday["not_out_because"], friday["post"], friday["at"]) == ("2027-01-08", "day_passed", None, None)
    assert today["day"] == "2027-01-11" and today["time"] == "09:00" and today["awaiting_result"] is False
    assert today["post"] == plan.days[5]["post_id"]
    # Shipped work by its title and how many more: no address leaves with it.
    assert shown["rows"][8]["source"] == {"kind": "pull_request", "title": "tax pots", "more": 1}
    assert "github.com" not in json.dumps(answer)


def test_why_this_plan_is_the_agents_sentences_beside_ducts_facts(env):
    ana = env.user("ana@solo.example")
    project = env.project(ana)
    second_week(env, project)
    why = env.read(ana, env.app(project))["plan"]["why"]
    assert why["built_on"] == "Posts that open with question open loop got twice the replies.", "a data name is made readable"
    assert (why["best_times"], why["judged_on"], why["tries_out"]) == ("Weekdays before 10:00.", "engagement", "Two short videos, judged on saves.")
    linkedin, instagram, tiktok = why["channels"]
    assert (linkedin["posts"], linkedin["kinds"], linkedin["standing"], linkedin["change"]) == (
        4, [{"kind": "text", "posts": 3}, {"kind": "image", "posts": 1}], "leads", 1,
    )
    # The plan holds one sentence for what it leans on, and it is about text.
    assert linkedin["leans_on"] == {"kind": "text", "reason": STRATEGY["exploit_evidence"]}
    assert linkedin["tries"] == [{"kind": "image", "reason": ""}]
    assert instagram["leans_on"] == {"kind": "slideshow", "reason": ""} and instagram["tries"] == []
    assert tiktok["leans_on"] is None and tiktok["tries"] == [{"kind": "video", "reason": STRATEGY["explore_evidence"]}]


def test_a_plan_from_before_any_strategy_was_kept_has_channels_and_no_reasons(env):
    ana = env.user("ana@solo.example")
    project = env.project(ana)
    env.plan(project, [planned("One"), planned("Two", "tiktok", "video")], TODAY)
    why = env.read(ana, env.app(project))["plan"]["why"]
    assert {k: why[k] for k in ("built_on", "best_times", "judged_on", "tries_out")} == {"built_on": "", "best_times": "", "judged_on": "", "tries_out": ""}
    assert [(c["channel"], c["leans_on"], c["tries"], c["standing"], c["change"]) for c in why["channels"]] == [
        ("linkedin", None, [], None, None), ("tiktok", None, [], None, None),
    ]


# -- where a post stands -----------------------------------------------------------------


def test_every_standing_and_the_ones_a_passed_day_does_not_change(env):
    ana = env.user("ana@solo.example")
    project = env.project(ana)
    yesterday = TODAY - timedelta(days=1)
    plan = env.plan(project, [planned(f"Post {n}") for n in range(6)], yesterday - timedelta(days=5))
    env.post(plan, 0, ContentStatus.FAILED, scheduled_at=at(5))
    env.post(plan, 1, ContentStatus.DISCARDED)
    env.post(plan, 2, ContentStatus.DRAFT)
    env.post(plan, 3, ContentStatus.SCHEDULED, scheduled_at=at(10, 9))
    unsaved = env.post(plan, 4, ContentStatus.PENDING)
    shown = env.read(ana, env.app(project))["plan"]
    rows = sorted(shown["rows"], key=lambda r: r["number"])
    assert [(r["state"], r["not_out_because"]) for r in rows] == [
        ("not_out", "refused"), ("skipped", None),
        ("drafted", None),   # a draft can still go out late
        ("approved", None),  # its time has passed, and nobody has asked the scheduler yet
        ("drafted", None),   # an open draft not saved yet: the day already says so
        ("not_out", "day_passed"),
    ]
    assert rows[3]["awaiting_result"] is True and rows[4]["post"] == str(unsaved.id)
    # What she skipped is no part of the plan's total, and the rest adds up to it.
    assert shown["counts"] == {"total": 5, "posted": 0, "not_out": 2, "to_go": 3, "skipped": 1}
    assert shown["state"] == "ended" and shown["next_to_write"] is None and shown["week"] is None


def test_a_post_moved_to_another_day_sits_on_that_day_and_keeps_its_number(env):
    ana = env.user("ana@solo.example")
    project = env.project(ana)
    plan = env.plan(project, [planned("One"), planned("Two"), planned("Three")], TODAY)
    env.post(plan, 0, ContentStatus.SCHEDULED, scheduled_at=at(13, 7), platforms=["linkedin", "threads"], post_type="image")
    rows = env.read(ana, env.app(project))["plan"]["rows"]
    assert [(r["number"], r["day"]) for r in rows] == [(2, "2027-01-12"), (3, "2027-01-13"), (1, "2027-01-13")]
    assert rows[2]["channels"] == ["linkedin", "threads"] and rows[2]["kind"] == "image", "the post says where and what, once there is one"


def test_a_day_is_the_readers_and_a_zone_nobody_knows_is_utc(env):
    ana = env.user("ana@solo.example")
    project = env.project(ana)
    plan = env.plan(project, [planned("Late"), planned("Two")], TODAY)
    env.post(plan, 0, ContentStatus.SCHEDULED, scheduled_at=at(12, 3, 30))
    app = env.app(project)
    row = next(r for r in env.read(ana, app, tz="America/New_York")["plan"]["rows"] if r["number"] == 1)
    assert (row["day"], row["time"], row["at"]) == ("2027-01-11", "22:30", "2027-01-12T03:30:00+00:00")
    for odd in ("Mars/Olympus", 7, "../../etc/passwd", ""):
        row = next(r for r in env.read(ana, app, tz=odd)["plan"]["rows"] if r["number"] == 1)
        assert (row["day"], row["time"]) == ("2027-01-12", "03:30")
    # Her own date, a day behind the server's: today's post is still ahead.
    assert env.read(ana, app, TODAY - timedelta(days=1))["plan"]["state"] == "upcoming"
    assert env.read(ana, app, TODAY - timedelta(days=400))["day"] == TODAY.isoformat(), "a made-up day is the server's"


# -- which plan --------------------------------------------------------------------------


def test_the_plan_covering_today_opens_and_any_other_is_asked_for_by_id(env):
    ana = env.user("ana@solo.example")
    project = env.project(ana)
    old = env.plan(project, [planned("Old")] * 7, date(2026, 12, 1), name="December", made=at(1))
    current = env.plan(project, [planned("Now")] * 7, TODAY - timedelta(days=2), name="January (Jan 9 - Jan 15)", made=at(2))
    ahead = env.plan(project, [planned("Next")] * 7, date(2027, 1, 16), name="After", made=at(3))
    app = env.app(project)
    answer = env.read(ana, app)
    assert [(p["id"], p["state"]) for p in answer["plans"]] == [(str(ahead.id), "upcoming"), (str(current.id), "current"), (str(old.id), "ended")]
    assert answer["plan"]["id"] == str(current.id) and answer["plan"]["name"] == "January", "the dates in its name are said by the app"
    assert answer["new_plan_from"] == "2027-01-23"
    picked = env.read(ana, app, plan=str(old.id))
    assert (picked["plan"]["id"], picked["plan"]["state"], picked["plan"]["counts"]["not_out"]) == (str(old.id), "ended", 7)


def test_with_no_plan_today_the_one_that_ended_last_opens_flagged_ended(env):
    ana = env.user("ana@solo.example")
    project = env.project(ana)
    last = env.plan(project, [planned("Late")] * 7, date(2027, 1, 1), made=at(1))
    env.plan(project, [planned("Early")] * 7, date(2026, 12, 1), made=at(3))
    env.plan(project, [planned("Ahead")] * 7, date(2027, 2, 1), made=at(4))
    app = env.app(project)
    shown = env.read(ana, app)["plan"]
    assert (shown["id"], shown["state"]) == (str(last.id), "ended")


def test_a_plan_with_no_dates_is_told_and_breaks_nothing(env):
    ana = env.user("ana@solo.example")
    project = env.project(ana)
    env.plan(project, [planned("Undated", "myspace", "hologram", status=["odd"]), "not a day"], None)
    answer = env.read(ana, env.app(project))
    assert (answer["plan"]["state"], answer["plan"]["first_day"], answer["new_plan_from"]) == ("upcoming", None, TODAY.isoformat())
    row = answer["plan"]["rows"][0]
    # A channel Duct does not know is dropped: its name could end up in a request.
    assert (row["day"], row["channels"], row["kind"], row["state"]) == (None, [], "slideshow", "to_write")
    assert answer["plan"]["next_to_write"] is None, "nothing to name it by"


def test_no_plan_says_what_duct_plans_from_and_what_is_ready(env):
    ana = env.user("ana@solo.example")
    bare = env.read(ana, env.app(env.project(ana)))
    assert bare == {"status": "no_plan", "day": "2027-01-11", "plans_from": {
        "ready": 0, "total": 3, "voice": {"ready": False, "text": ""},
        "topics": {"ready": False, "count": 0, "names": []}, "accounts": {"ready": False, "count": 0, "channels": []},
    }}
    project = env.project(
        ana, description="Budgeting for freelancers", content_brand={"tone": " "},
        content_pillars={"items": [{"name": f"Topic {n}"} for n in range(7)] + [{"name": ""}, "odd"]},
    )
    for name, platform in (("priya.budgets", "linkedin"), ("priya.tok", "tiktok"), ("solo", "linkedin")):
        env.session.add(ContentSocialLink(project_id=project.id, external_account_id=name, platform=platform, username=name))
    env.session.commit()
    answer = env.read(ana, env.app(project))
    assert answer["plans_from"] == {
        "ready": 3, "total": 3, "voice": {"ready": True, "text": "Budgeting for freelancers"},
        "topics": {"ready": True, "count": 7, "names": [f"Topic {n}" for n in range(5)]},
        "accounts": {"ready": True, "count": 3, "channels": ["linkedin", "tiktok"]},
    }
    assert "priya" not in json.dumps(answer), "an account is told by its channel"


# -- whose rows ---------------------------------------------------------------------------


def test_only_this_projects_plans_and_posts_are_read(env):
    ana, ben, eve = env.user("ana@solo.example"), env.user("ben@solo.example"), env.user("eve@else.example")
    mine, theirs = env.project(ana, ben), env.project(eve)
    their_plan = env.plan(theirs, [planned("Secret")], TODAY)
    their_post = env.post(their_plan, 0, ContentStatus.POSTED, posted_at=at(11, 7), topic="Secret")
    # A day that names another project's post: a client may patch any field of a day.
    env.plan(mine, [planned("Mine", post_id=str(their_post.id))], TODAY)
    app = env.app(mine)
    assert env.refused(ana, app, plan=str(their_plan.id)) == "not_found"
    assert env.refused(ana, app, plan=str(uuid.uuid4())) == "not_found"
    answer = env.read(ben, app)
    assert (answer["plans_total"], answer["plan"]["rows"][0]["post"], states(answer)) == (1, None, ["to_write"])
    assert "Secret" not in json.dumps(answer)
    env.as_user = eve
    reply = env.client.post(f"/api/user/apps/{app.id}/call", json={"name": "read_plans", "arguments": {}})
    assert reply.status_code == 404, "membership, not the app's id"


def test_a_reference_is_given_only_while_the_post_is_there(env):
    ana = env.user("ana@solo.example")
    project = env.project(ana)
    plan = env.plan(project, [planned("Gone"), planned("Here")], TODAY)
    gone, here = env.post(plan, 0), env.post(plan, 1)
    env.session.delete(gone)
    env.session.commit()
    rows = env.read(ana, env.app(project))["plan"]["rows"]
    assert [(r["state"], r["post"]) for r in rows] == [("drafted", None), ("drafted", str(here.id))]


# -- when a day last changed ------------------------------------------------------------------


def _said(tool: str, **result) -> dict:
    return {"name": tool, "tool_use_id": "t", "is_error": False, "result": json.dumps({"status": PROPOSED, **result})}


def _decided(plan: ContentPlan, decision: str = ACCEPTED) -> dict:
    return {"decision": decision, "proposal_id": "p", "plan_id": str(plan.id) if decision == ACCEPTED else None, "name": plan.name}


def _changed(env: _Env, who: User, app: Artifact, **arguments) -> dict[str, str]:
    return {r["day"]: r["changed"] for r in env.read(who, app, **arguments)["plan"]["rows"] if r["changed"]}


def test_a_day_says_when_an_accepted_revision_last_changed_it(env):
    ana = env.user("ana@solo.example")
    project = env.project(ana)
    plan = env.plan(project, [planned(f"Post {n}") for n in range(9)])
    revise, result, decision = ContentTool.REVISE_PLAN_DAYS, EventKind.TOOL_RESULT, EventKind.PLAN_DECISION
    env.chat(
        project,
        (result, _said(revise, changed=["2027-01-12"]), at(7)),
        (result, _said(revise, changed=["2027-01-13"]), at(7)),  # a second change to the same proposal
        (decision, _decided(plan), at(9, 23, 30)),
        (result, _said(revise, changed=["2027-01-14"]), at(10)),
        (decision, _decided(plan, REJECTED), at(10)),
    )
    env.chat(
        project,
        (result, {**_said(revise, changed=["2027-01-14"]), "is_error": True}, at(10)),
        (result, {"name": "fetch_data", "result": {"status": PROPOSED, "changed": ["2027-01-14"]}}, at(10)),
        (result, _said(revise, changed=["2027-01-13"]), at(10)),
        (decision, _decided(plan), at(11, 7)),
        (result, _said(revise, changed=["2027-01-14"]), at(11, 7)),  # still waiting for a yes
    )
    app = env.app(project)
    assert _changed(env, ana, app) == {"2027-01-12": "2027-01-09", "2027-01-13": "2027-01-11"}
    assert _changed(env, ana, app, tz="Asia/Tokyo")["2027-01-12"] == "2027-01-10", "the reader's day"


def test_a_whole_plan_written_over_another_claims_no_changed_day(env):
    ana = env.user("ana@solo.example")
    project = env.project(ana)
    plan, other = env.plan(project, [planned("Post")] * 9), env.plan(project, [planned("Post")] * 9, date(2027, 3, 1))
    result, decision = EventKind.TOOL_RESULT, EventKind.PLAN_DECISION
    env.chat(
        project,
        (result, _said(ContentTool.REVISE_PLAN_DAYS, changed=["2027-01-12"]), at(7)), (decision, _decided(plan), at(7)),
        (result, _said(ContentTool.SUBMIT_PLAN), at(8)), (decision, _decided(plan), at(8)),
    )
    env.chat(project, (result, _said(ContentTool.REVISE_PLAN_DAYS, changed=["2027-01-13"]), at(9)), (decision, _decided(other), at(9)))
    assert _changed(env, ana, env.app(project)) == {}


def test_the_transcript_is_asked_by_tool_name_on_postgres_too():
    named = AgentEvent.data["name"].as_string().in_([ContentTool.REVISE_PLAN_DAYS])
    assert "data ->> " in str(select(AgentEvent.id).where(named).compile(dialect=postgresql.dialect()))


# -- bounded, limited, counted ---------------------------------------------------------------------


def test_thirty_days_on_six_channels_with_long_words_fit_and_are_cut(env):
    ana = env.user("ana@solo.example")
    project = env.project(ana)
    six = [str(p) for p in list(Platform)[:6]]
    words = "Überstunden 請求書 " * 400
    source = [{"kind": words, "title": words, "ref": "gh:pr-1"}] * 6
    days = [planned(words, platforms=six, sources=source) for _ in range(30)]
    long = {k: words for k in ("exploit_evidence", "explore_evidence", "lesson", "best_times", "experiment")}
    for n in range(30):
        env.plan(project, days, TODAY - timedelta(days=n), name=words, made=at(1) - timedelta(days=n), strategy={**STRATEGY, **long})
    answer = env.read(ana, env.app(project))
    size = len(json.dumps(answer, ensure_ascii=False).encode())
    assert size < host_tools.MAX_RESULT_BYTES / 3, size
    assert (answer["plans_total"], len(answer["plans"]), len(answer["plan"]["rows"])) == (30, plans.PLANS_LISTED, 30)
    row, why = answer["plan"]["rows"][0], answer["plan"]["why"]
    assert (len(answer["plan"]["name"]), len(row["topic"]), len(row["source"]["title"]), len(row["source"]["kind"]), len(why["built_on"])) == tuple(
        pytest.approx(limit, abs=1) for limit in
        (plans.NAME_MAX_CHARS, plans.TOPIC_MAX_CHARS, plans.SOURCE_MAX_CHARS, plans.LABEL_MAX_CHARS, plans.REASON_MAX_CHARS)
    )
    assert row["topic"].endswith("…") and row["channels"] == six and len(answer["plan"]["channels"]) == 6


def test_an_answer_is_counted_with_no_word_of_the_plan_and_changes_nothing(env):
    ana = env.user("ana@solo.example")
    project = env.project(ana)
    app = env.app(project)
    env.read(ana, app)
    second_week(env, project)
    env.read(ana, app)
    assert env.events == [
        (host_tools.EVENT_PLAN_SHOWN, {"app": "member", "status": "no_plan", "plans": 0, "posts": 0, "posted": 0, "not_out": 0, "to_go": 0}),
        (host_tools.EVENT_PLAN_SHOWN, {"app": "member", "status": "plan", "plans": 1, "posts": 9, "posted": 4, "not_out": 1, "to_go": 4}),
    ]
    assert env.session.execute(select(ActivityLog)).scalars().all() == []
    assert not env.session.new and not env.session.dirty


def test_a_read_is_declared_allowed_limited_and_asked_for_properly(env, monkeypatch):
    ana = env.user("ana@solo.example")
    project = env.project(ana)
    app = env.app(project)
    assert env.refused(ana, env.app(project, ("ask_duct",))) == "not_declared"
    for odd in ("not-an-id", 7, ["x"]):
        assert env.refused(ana, app, plan=odd) == "bad_arguments"
    assert env.read(ana, app, plan="")["status"] == env.read(ana, app, plan=None)["status"] == "no_plan"
    tool = CATALOGUE["read_plans"]
    assert (tool.uses, tool.writes, tool.host_side, permission_of("read_plans")) == (USES_PROJECT, False, False, USES_PROJECT)
    monkeypatch.setattr(plans, "_READS", RateLimit(limit=0, window_seconds=600.0))
    assert env.refused(ana, app) == "rate_limited"
    env.client.put(f"/api/user/apps/{app.id}/grants", json={"permission": USES_PROJECT, "allowed": False})
    assert env.refused(ana, app) == "turned_off", "the project's details, off for this member"
