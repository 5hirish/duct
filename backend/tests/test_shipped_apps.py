"""Apps that ship with Duct (#910): service/app_host/shipped.py behind ``GET /api/user/apps``.

What must hold: a project gets each shipped app once, listed as Duct's and
pinned for every member with room; listing again writes nothing; a changed
source is the next version of the same app, with its listing, pins and kept
data untouched; another project is never touched; nothing here can fail the
list; and what Duct shipped is not recorded as something the project did.

The registry under test is a small one of the test's own, so these hold
whatever the web half ships; the last tests read the real registry
(``_shipped.SHIPPED``), which must pass the same build checks an agent's app does.
"""

from __future__ import annotations

import copy
import uuid
from datetime import timedelta

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlmodel import Session

import service.artifact_store as store
from agents.content.feed import duct_items
from db.session import get_session
from models.activity import ActivityLog
from models.apps import SOURCE_DUCT, AppListing, AppPin
from models.artifact import Artifact
from models.auth import User
from models.membership import ROLE_COLLABORATOR, ProjectMember
from models.memory import ProjectMemory
from models.project import Project
from routes import app_host, apps as routes
from service import auth as auth_service
from service.app_host import shipped
from service.app_host._shipped import SHIPPED
from service.app_host.catalogue import CATALOGUE
from service.app_host.shipped import SHIPPED_AGENT_TYPE, ensure_shipped_apps, shipped_app_id
from service.app_host.store import store_for
from service.apps import APP_ICONS, MAX_PINNED_APPS, list_app, pinned_apps, set_pinned_apps
from service.artifact_store import artifact_type
from service.membership import ensure_owner_membership
from tests.conftest import make_sqlite_engine
from utils.dates import utcnow

PREFIX = "/api/user/apps"
SOURCE = (
    'import { useTool } from "duct/host";\n'
    "export default function App({ data }) {\n"
    '  const ideas = useTool("post_ideas", {});\n'
    '  return <main className="p-6"><h1>{data.verdict}</h1><p>{ideas.loading ? "Reading" : "Read"}</p></main>;\n'
    "}\n"
)
BRIEF = {
    "key": "daily-brief",
    "title": "Daily brief",
    "icon": "lightbulb",
    "manifest": {
        "description": "One thing worth posting today, from what happened in your business.",
        "display": ["page"],
        "capabilities": {
            "tools": ["storage", "post_ideas", "ask_duct"],
            "reasons": {"post_ideas": "Finds what is worth posting today.", "ask_duct": "Opens Canvas with a draft request typed."},
        },
    },
    "run": {"title": "Daily brief", "verdict": "One thing worth posting today"},
    "app": {"entry": "App.jsx", "files": {"App.jsx": SOURCE}},
}
REGISTRY = {"daily-brief": BRIEF}
# A second app Duct ships, as #950's SEO audit is: its own key, tool and icon.
AUDIT = {
    "key": "seo-audit",
    "title": "SEO audit",
    "icon": "search",
    "manifest": {
        "description": "What search engines see on your site, and what to fix first.",
        "display": ["page"],
        "capabilities": {
            "tools": ["site_check", "ask_duct"],
            "reasons": {"site_check": "Checks your homepage for what search engines look for.", "ask_duct": "Opens Canvas with a fix request typed."},
        },
    },
    "run": {"title": "SEO audit", "verdict": "What to fix on your site first"},
    "app": {"entry": "App.jsx", "files": {"App.jsx": SOURCE.replace("post_ideas", "site_check")}},
}


class _Env:
    def __init__(self, session: Session):
        self.session = session
        self.as_user: User | None = None
        api = FastAPI()
        api.include_router(routes.router, prefix=PREFIX)
        api.include_router(app_host.router, prefix=PREFIX)
        api.dependency_overrides[get_session] = lambda: session
        api.dependency_overrides[auth_service.get_current_user] = lambda: self.as_user
        self.client = TestClient(api)

    def user(self, email: str) -> User:
        user = User(email=email)
        self.session.add(user)
        self.session.commit()
        self.session.refresh(user)
        return user

    def project(self, owner: User, *collaborators: User) -> Project:
        project = Project(user_id=owner.id, name="Solo", slug=f"p-{uuid.uuid4().hex[:8]}")
        self.session.add(project)
        self.session.flush()
        ensure_owner_membership(project, self.session)
        for user in collaborators:
            self.session.add(ProjectMember(project_id=project.id, user_id=user.id, role=ROLE_COLLABORATOR))
        self.session.commit()
        self.session.refresh(project)
        return project

    def versions(self, project: Project, key: str = "daily-brief") -> list[Artifact]:
        self.session.expire_all()
        return list(self.session.execute(
            select(Artifact).where(Artifact.group_id == shipped_app_id(project.id, key)).order_by(Artifact.version)
        ).scalars())

    def listed(self, who: User, project: Project) -> dict:
        self.as_user = who
        res = self.client.get(PREFIX, params={"project_id": str(project.id)})
        assert res.status_code == 200, res.text
        return res.json()

    def rows(self, model) -> list:
        return list(self.session.execute(select(model)).scalars())


@pytest.fixture
def env(monkeypatch):
    engine = make_sqlite_engine(drop_partial_indexes=True)

    def _fake_db():
        yield Session(engine)

    # A version is written on a session of the store's own.
    monkeypatch.setattr(store, "db_session", _fake_db)
    # The route reads the real registry; these tests ship their own.
    monkeypatch.setattr(shipped, "SHIPPED", REGISTRY)
    session = Session(engine)
    yield _Env(session)
    session.close()
    engine.dispose()


def test_a_project_gets_the_app_once_listed_as_ducts_and_pinned_for_every_member(env):
    ana, ben = env.user("ana@solo.example"), env.user("ben@solo.example")
    solo = env.project(ana, ben)
    page = env.listed(ana, solo)
    [row] = env.versions(solo)
    assert page["apps"] == [{
        "app_id": str(shipped_app_id(solo.id, "daily-brief")), "artifact_id": str(row.id), "title": "Daily brief",
        "description": BRIEF["manifest"]["description"], "source": SOURCE_DUCT, "shipped": "daily-brief",
        "icon": "lightbulb", "version": 1, "updated_at": page["apps"][0]["updated_at"], "changed": None,
    }]
    assert page["pins"] == [page["apps"][0]["app_id"]]
    assert env.listed(ben, solo)["pins"] == page["pins"], "pinned for a member who has not opened Apps yet too"
    # Stored as any app is, by the build an agent's app passes.
    assert artifact_type(row) == "app" and row.meta["app"] == BRIEF["app"]
    assert row.meta["manifest"]["capabilities"]["tools"] == ["ask_duct", "post_ideas", "storage"]
    today = utcnow().date().isoformat()
    assert row.structured_json["window"] == {"from": today, "to": today} and row.meta["date_from"] == today


def test_listing_again_writes_nothing(env):
    ana = env.user("ana@solo.example")
    solo = env.project(ana)
    first = env.listed(ana, solo)
    counts = [len(env.rows(model)) for model in (Artifact, AppListing, AppPin, ActivityLog)]
    assert env.listed(ana, solo) == first and env.listed(ana, solo) == first
    assert [len(env.rows(model)) for model in (Artifact, AppListing, AppPin, ActivityLog)] == counts == [1, 1, 1, 1]


def test_a_changed_source_is_the_next_version_and_the_listing_pins_and_data_stay(env, monkeypatch):
    ana, ben = env.user("ana@solo.example"), env.user("ben@solo.example")
    solo = env.project(ana, ben)
    app_id = uuid.UUID(env.listed(ana, solo)["apps"][0]["app_id"])
    set_pinned_apps(env.session, solo.id, ben.id, [])  # Ben unpins it
    store_for(env.session, solo.id, app_id).kv_set("dismissed", ["a1b2c3d4"], user_id=ana.id)
    env.session.commit()

    newer = copy.deepcopy(BRIEF)
    newer["app"]["files"]["App.jsx"] = SOURCE.replace("Reading", "Reading the week")
    monkeypatch.setattr(shipped, "SHIPPED", {"daily-brief": newer})
    page = env.listed(ana, solo)
    v1, v2 = env.versions(solo)
    assert (v1.version, v2.version) == (1, 2) and "Reading the week" in v2.meta["app"]["files"]["App.jsx"]
    assert page["apps"][0] | {"updated_at": ""} == {
        "app_id": str(app_id), "artifact_id": str(v2.id), "title": "Daily brief",
        "description": BRIEF["manifest"]["description"], "source": SOURCE_DUCT, "shipped": "daily-brief",
        "icon": "lightbulb", "version": 2, "updated_at": "", "changed": None,
    }
    assert page["pins"] == [str(app_id)] and pinned_apps(env.session, solo.id, ben.id) == [], "an unpin is kept"
    assert store_for(env.session, solo.id, app_id).kv_get("dismissed") == ["a1b2c3d4"]
    assert len(env.rows(AppListing)) == 1 and env.listed(ana, solo)["apps"][0]["version"] == 2
    assert len(env.versions(solo)) == 2, "and the third listing writes nothing"


def test_a_change_to_what_the_app_may_call_or_says_is_a_new_version_too(env, monkeypatch):
    ana = env.user("ana@solo.example")
    solo = env.project(ana)
    env.listed(ana, solo)
    reworded = copy.deepcopy(BRIEF)
    reworded["manifest"]["capabilities"]["reasons"]["post_ideas"] = "Reads your week and picks what to post."
    monkeypatch.setattr(shipped, "SHIPPED", {"daily-brief": reworded})
    env.listed(ana, solo)
    assert [v.version for v in env.versions(solo)] == [1, 2]
    assert env.versions(solo)[1].meta["manifest"]["capabilities"]["reasons"]["post_ideas"].startswith("Reads your week")


def test_a_version_a_member_had_the_agent_write_is_theirs_and_is_never_written_over(env, monkeypatch):
    from agents.artifacts.runtime import build_app_report
    from service.artifact_store import latest_of_group, store_designed_report

    ana = env.user("ana@solo.example")
    solo = env.project(ana)
    app_id = uuid.UUID(env.listed(ana, solo)["apps"][0]["app_id"])
    # Ana has the canvas agent change the app: the next version is hers.
    head = latest_of_group(env.session, app_id)
    hers = {"entry": "App.jsx", "files": {"App.jsx": SOURCE.replace("Reading", "Ana's own reading")}}
    built, problems = build_app_report("Daily brief", hers, dict(head.structured_json), manifest=BRIEF["manifest"])
    assert built is not None, problems
    store_designed_report(env.session, project_id=solo.id, user_id=ana.id, agent_type="insights", title="Daily brief", built=built, head=head)
    assert [(v.version, bool(v.meta.get("shipped"))) for v in env.versions(solo)] == [(1, True), (2, False)]

    newer = copy.deepcopy(BRIEF)
    newer["app"]["files"]["App.jsx"] = SOURCE.replace("Reading", "Reading the week")
    monkeypatch.setattr(shipped, "SHIPPED", {"daily-brief": newer})
    page = env.listed(ana, solo)
    assert [v.version for v in env.versions(solo)] == [1, 2], "Duct's release does not land on top of hers"
    assert page["apps"][0]["version"] == 2 and "Ana's own reading" in env.versions(solo)[1].meta["app"]["files"]["App.jsx"]


def test_another_project_is_untouched(env):
    ana, cy = env.user("ana@solo.example"), env.user("cy@else.example")
    solo, other = env.project(ana), env.project(cy)
    env.listed(ana, solo)
    assert env.versions(other) == [] and {row.project_id for row in env.rows(Artifact)} == {solo.id}
    assert {row.project_id for row in env.rows(AppListing)} == {solo.id} == {row.project_id for row in env.rows(AppPin)}
    assert shipped_app_id(solo.id, "daily-brief") != shipped_app_id(other.id, "daily-brief")
    assert shipped_app_id(solo.id, "daily-brief") == shipped_app_id(solo.id, "daily-brief")


def test_a_member_with_a_full_sidebar_is_not_given_a_sixth_pin(env):
    ana, ben = env.user("ana@solo.example"), env.user("ben@solo.example")
    solo = env.project(ana, ben)
    mine = []
    for n in range(MAX_PINNED_APPS):
        row = Artifact(
            group_id=uuid.uuid4(), project_id=solo.id, kind="custom-report", title=f"App {n}",
            content_type="application/vnd.duct.artifact-run+json",
            meta={"manifest": {"title": f"App {n}"}, "app": {"entry": "App.jsx", "files": {"App.jsx": "export default () => null"}}},
        )
        env.session.add(row)
        env.session.commit()
        list_app(env.session, solo.id, row.group_id, source="member")
        mine.append(row.group_id)
    set_pinned_apps(env.session, solo.id, ana.id, mine)
    set_pinned_apps(env.session, solo.id, ben.id, mine[:2])
    page = env.listed(ana, solo)
    brief = str(shipped_app_id(solo.id, "daily-brief"))
    assert page["apps"][0]["app_id"] == brief, "listed for everyone, Duct's first"
    assert brief not in page["pins"] and len(page["pins"]) == MAX_PINNED_APPS
    assert env.listed(ben, solo)["pins"] == [str(mine[0]), str(mine[1]), brief], "after the pins they already had"


def test_a_second_shipped_app_is_listed_and_pinned_after_the_first_and_never_past_the_cap(env, monkeypatch):
    ana, ben, cy = env.user("ana@solo.example"), env.user("ben@solo.example"), env.user("cy@solo.example")
    solo = env.project(ana, ben, cy)
    brief, audit = (str(shipped_app_id(solo.id, key)) for key in ("daily-brief", "seo-audit"))
    assert env.listed(ana, solo)["pins"] == [brief]
    # Before the release that ships the second app: Ana fills her sidebar, Ben unpins the brief.
    mine = [uuid.UUID(brief)]
    for n in range(MAX_PINNED_APPS - 1):
        row = Artifact(
            group_id=uuid.uuid4(), project_id=solo.id, kind="custom-report", title=f"App {n}",
            content_type="application/vnd.duct.artifact-run+json",
            meta={"manifest": {"title": f"App {n}"}, "app": {"entry": "App.jsx", "files": {"App.jsx": "export default () => null"}}},
        )
        env.session.add(row)
        env.session.commit()
        list_app(env.session, solo.id, row.group_id, source="member")
        mine.append(row.group_id)
    set_pinned_apps(env.session, solo.id, ana.id, mine)
    set_pinned_apps(env.session, solo.id, ben.id, [])

    monkeypatch.setattr(shipped, "SHIPPED", {"daily-brief": BRIEF, "seo-audit": AUDIT})
    page = env.listed(ana, solo)
    cards = {card["shipped"]: card for card in page["apps"]}
    assert [card["shipped"] for card in page["apps"]] == ["daily-brief", "seo-audit", "", "", "", ""], "Duct's first, then by name"
    assert (cards["seo-audit"]["app_id"], cards["seo-audit"]["title"], cards["seo-audit"]["icon"]) == (audit, "SEO audit", "search")
    assert cards["seo-audit"]["source"] == SOURCE_DUCT and cards["seo-audit"]["version"] == 1
    assert page["pins"] == [str(app_id) for app_id in mine], "a full sidebar keeps its five"
    assert env.listed(ben, solo)["pins"] == [audit], "the new app, and never the one he unpinned"
    assert env.listed(cy, solo)["pins"] == [brief, audit], "after the pin they already had"
    [stored] = env.versions(solo, "seo-audit")
    assert stored.meta["manifest"]["capabilities"]["tools"] == ["ask_duct", "site_check"]
    counts = [len(env.rows(model)) for model in (Artifact, AppListing, AppPin)]
    assert env.listed(ana, solo) == page and [len(env.rows(model)) for model in (Artifact, AppListing, AppPin)] == counts


def test_an_error_while_adding_an_app_never_fails_the_list(env, monkeypatch):
    ana = env.user("ana@solo.example")
    solo = env.project(ana)
    # What the module logged, read at the logger: the suite's logging set-up
    # decides what a capture fixture sees, and this must not turn on it.
    logged: list[str] = []
    for level in ("error", "exception"):
        monkeypatch.setattr(shipped.logger, level, lambda message, *args, **_k: logged.append(message % args))

    def broken(*_a, **_k):
        raise RuntimeError("the store is down")

    monkeypatch.setattr(store, "store_designed_report", broken)
    assert env.listed(ana, solo) == {"apps": [], "pins": [], "max_pins": MAX_PINNED_APPS, "members": 1}
    assert len(logged) == 1 and "could not be added" in logged[0] and env.rows(AppListing) == []
    # A shipped app that fails the build is logged and left out, never raised.
    bad = copy.deepcopy(BRIEF)
    bad["app"]["files"]["App.jsx"] = 'import d3 from "d3";\n' + SOURCE
    monkeypatch.setattr(shipped, "SHIPPED", {"daily-brief": bad, "broken-entry": {"key": "broken-entry"}})
    assert env.listed(ana, solo)["apps"] == []
    assert "does not pass the build checks" in logged[1] and "broken-entry could not be added" in logged[2]


def test_two_requests_that_both_find_it_missing_leave_one_app(env, monkeypatch):
    """The second writer meets ``UNIQUE(group_id, version)``; it is caught, and
    the project holds one version, one listing and one pin."""
    ana = env.user("ana@solo.example")
    solo = env.project(ana)
    real = store.latest_of_group
    raced = {"done": False}

    def first_writer_wins(db, group_id):
        # The other request writes the app between this one's read and its write.
        if not raced["done"]:
            raced["done"] = True
            with Session(env.session.get_bind()) as other:
                ensure_shipped_apps(other, other.get(Project, solo.id), registry=REGISTRY)
            return None
        return real(db, group_id)

    monkeypatch.setattr(store, "latest_of_group", first_writer_wins)
    ensure_shipped_apps(env.session, solo, registry=REGISTRY)
    assert [v.version for v in env.versions(solo)] == [1]
    assert len(env.rows(AppListing)) == 1 and len(env.rows(AppPin)) == 1


def test_what_duct_shipped_is_not_recorded_as_something_the_project_did(env):
    ana = env.user("ana@solo.example")
    solo = env.project(ana)
    env.listed(ana, solo)
    [row] = env.versions(solo)
    assert (row.user_id, row.agent_type, row.conversation_id) == (None, SHIPPED_AGENT_TYPE, None)
    [activity] = env.rows(ActivityLog)
    assert (activity.source, activity.user_id, activity.action) == ("auto", None, "artifact.created")
    assert env.rows(ProjectMemory) == [], "project memory holds what this project learned"
    # The week's work leaves it out, or every project would open on "Duct wrote a brief".
    day = utcnow().date()
    assert duct_items(env.session, solo.id, day - timedelta(days=6), day, already=set()) == []
    [listing] = env.rows(AppListing)
    assert (listing.source, listing.created_by) == (SOURCE_DUCT, None)


# -- the registry Duct really ships ----------------------------------------------------


@pytest.mark.parametrize("key", sorted(SHIPPED))
def test_every_app_duct_ships_passes_the_build_and_is_stored_as_it_ships(key):
    entry = SHIPPED[key]
    assert entry["key"] == key and entry["title"] and entry["icon"] in APP_ICONS
    built = shipped._build(entry)
    assert built is not None, "see the log: the shipped app fails a check an agent's app must pass"
    assert shipped._current(built, entry), "or every listing would write another version"
    for tool in built["manifest"].get("capabilities", {}).get("tools", []):
        assert tool in CATALOGUE


def test_the_real_registry_reaches_a_project_through_the_route(monkeypatch):
    engine = make_sqlite_engine(drop_partial_indexes=True)

    def _fake_db():
        yield Session(engine)

    monkeypatch.setattr(store, "db_session", _fake_db)
    with Session(engine) as session:
        env = _Env(session)
        ana = env.user("ana@solo.example")
        solo = env.project(ana)
        page = env.listed(ana, solo)
        assert [app["app_id"] for app in page["apps"]] == [str(shipped_app_id(solo.id, key)) for key in SHIPPED]
        assert all(app["source"] == SOURCE_DUCT for app in page["apps"]) and page["pins"] == [app["app_id"] for app in page["apps"]]
        assert env.listed(ana, solo) == page and len(env.rows(Artifact)) == len(SHIPPED)
    engine.dispose()
