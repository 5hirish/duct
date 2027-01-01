"""The Apps section (#915): service/apps.py behind routes/apps.py.

What must hold: an app is under Apps only once it is listed and only while it
is still an app; a card never carries the app's source; pins are one person's
on one project, kept in their order and capped on the server, and a refused
list changes nothing; only a member reads or writes either route; deleting
the app takes its listing and its pins; and the app host's ``/{artifact_id}``
routes, mounted at the same prefix, do not swallow ``/pins``.
"""

from __future__ import annotations

import uuid

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlmodel import Session

from db.session import get_session, get_session_optional
from models.apps import SOURCE_DUCT, SOURCE_MEMBER, AppListing, AppPin
from models.artifact import Artifact
from models.auth import User
from models.membership import ROLE_COLLABORATOR, ProjectMember
from models.project import Project
from routes import app_host, apps as routes, namespace
from service import auth as auth_service
from service.app_host import shipped
from service.apps import APP_ICONS, MAX_PINNED_APPS, TOO_MANY_PINS, UNKNOWN_APP, list_app, pinned_apps
from service.artifact_store import delete_artifact_group
from service.membership import ensure_owner_membership
from tests.conftest import make_sqlite_engine

PREFIX = "/api/user/apps"
#: What an app's row holds that a card must not: its code.
APP_SOURCE = "export default () => 'the app's own code'"


class _Env:
    def __init__(self, session: Session):
        self.session = session
        self.as_user: User | None = None
        api = FastAPI()
        # The order routes/namespace.py mounts them in.
        api.include_router(routes.router, prefix=PREFIX)
        api.include_router(app_host.router, prefix=PREFIX)
        api.dependency_overrides[get_session] = lambda: session
        api.dependency_overrides[auth_service.get_current_user] = lambda: self.as_user
        self.api = api
        self.client = TestClient(api)

    def user(self, email: str) -> User:
        user = User(email=email)
        self.session.add(user)
        self.session.commit()
        self.session.refresh(user)
        return user

    def project(self, owner: User) -> Project:
        project = Project(user_id=owner.id, name="Solo", slug=f"p-{uuid.uuid4().hex[:8]}")
        self.session.add(project)
        self.session.flush()
        ensure_owner_membership(project, self.session)
        self.session.commit()
        self.session.refresh(project)
        return project

    def member(self, project: Project, user: User) -> None:
        self.session.add(ProjectMember(project_id=project.id, user_id=user.id, role=ROLE_COLLABORATOR))
        self.session.commit()

    def artifact(
        self, project: Project, title: str, *, is_app: bool = True, group: uuid.UUID | None = None,
        version: int = 1, description: str | None = None,
    ) -> Artifact:
        """One version of a designed report: an app when it carries source."""
        manifest = {"title": title, **({"description": description} if description is not None else {})}
        meta: dict = {"manifest": manifest}
        if is_app:
            meta["app"] = {"entry": "App.jsx", "files": {"App.jsx": APP_SOURCE}}
        row = Artifact(
            group_id=group or uuid.uuid4(), version=version, project_id=project.id, agent_type="insights",
            kind="custom-report", content_type="application/vnd.duct.artifact-run+json", title=title, meta=meta,
        )
        self.session.add(row)
        self.session.commit()
        self.session.refresh(row)
        return row

    def listed(self, project: Project, title: str, *, source: str = SOURCE_MEMBER, icon: str = "") -> Artifact:
        """An app that is under Apps."""
        row = self.artifact(project, title)
        list_app(self.session, project.id, row.group_id, source=source, icon=icon)
        return row

    def get(self, who: User, project: Project):
        self.as_user = who
        return self.client.get(PREFIX, params={"project_id": str(project.id)})

    def page(self, who: User, project: Project) -> dict:
        res = self.get(who, project)
        assert res.status_code == 200, res.text
        return res.json()

    def pin(self, who: User, project: Project, apps: list):
        """PUT the whole list; ``apps`` are rows or bare ids."""
        self.as_user = who
        ids = [str(getattr(app, "group_id", app)) for app in apps]
        return self.client.put(f"{PREFIX}/pins", params={"project_id": str(project.id)}, json={"app_ids": ids})


@pytest.fixture
def env(monkeypatch):
    engine = make_sqlite_engine(drop_partial_indexes=True)
    # Listing also adds the apps Duct ships (tests/test_shipped_apps.py); these
    # tests are about the section itself, so Duct ships none here.
    monkeypatch.setattr(shipped, "SHIPPED", {})
    session = Session(engine)
    yield _Env(session)
    session.close()
    engine.dispose()


def _ids(rows: list[Artifact]) -> list[str]:
    return [str(row.group_id) for row in rows]


# -- what is under Apps ---------------------------------------------------------------


def test_a_project_with_nothing_listed_has_an_empty_page(env):
    ana = env.user("ana@solo.example")
    solo = env.project(ana)
    env.artifact(solo, "Planner")  # an app on a board, never listed
    page = env.page(ana, solo)
    assert page["apps"] == [] and page["pins"] == []
    assert page["max_pins"] == MAX_PINNED_APPS == 5
    assert page["members"] == 1


def test_a_listed_app_is_a_card_of_its_newest_version_without_its_source(env):
    ana = env.user("ana@solo.example")
    solo = env.project(ana)
    v1 = env.artifact(solo, "Planner", description="An old line.")
    v2 = env.artifact(solo, "Budget planner", group=v1.group_id, version=2, description="Plan a month of spend.")
    list_app(env.session, solo.id, v1.group_id, source=SOURCE_MEMBER, icon="calculator", created_by=ana.id)

    res = env.get(ana, solo)
    assert res.json()["apps"] == [{
        "app_id": str(v1.group_id),
        "artifact_id": str(v2.id),
        "title": "Budget planner",
        "description": "Plan a month of spend.",
        "source": SOURCE_MEMBER,
        "shipped": "",
        "icon": "calculator",
        "version": 2,
        "updated_at": v2.created_at.isoformat(),
        "changed": None,
    }]
    assert APP_SOURCE not in res.text and "meta" not in res.json()["apps"][0]


def test_an_app_with_no_description_has_an_empty_one(env):
    ana = env.user("ana@solo.example")
    solo = env.project(ana)
    env.listed(solo, "Planner")
    assert env.page(ana, solo)["apps"][0]["description"] == ""


def test_only_something_that_is_still_an_app_appears(env):
    ana = env.user("ana@solo.example")
    solo = env.project(ana)
    kept = env.listed(solo, "Planner")
    report = env.artifact(solo, "Weekly report", is_app=False)
    list_app(env.session, solo.id, report.group_id, source=SOURCE_MEMBER)
    was_app = env.listed(solo, "Was an app")
    env.artifact(solo, "Was an app", is_app=False, group=was_app.group_id, version=2)
    list_app(env.session, solo.id, uuid.uuid4(), source=SOURCE_MEMBER)  # its app is gone
    assert [card["app_id"] for card in env.page(ana, solo)["apps"]] == _ids([kept])


def test_a_listing_shows_nothing_of_another_projects_app(env):
    ana, eve = env.user("ana@solo.example"), env.user("eve@else.example")
    solo, other = env.project(ana), env.project(eve)
    theirs = env.listed(other, "Their app")
    list_app(env.session, solo.id, theirs.group_id, source=SOURCE_MEMBER)
    assert env.page(ana, solo)["apps"] == []


def test_apps_duct_ships_come_first_then_by_name(env):
    ana = env.user("ana@solo.example")
    solo = env.project(ana)
    env.listed(solo, "budget planner")
    env.listed(solo, "Zebra brief", source=SOURCE_DUCT, icon="lightbulb")
    env.listed(solo, "Apple calculator")
    env.listed(solo, "Daily brief", source=SOURCE_DUCT)
    titles = [card["title"] for card in env.page(ana, solo)["apps"]]
    assert titles == ["Daily brief", "Zebra brief", "Apple calculator", "budget planner"]


def test_two_apps_with_one_name_keep_their_order_between_loads(env):
    ana = env.user("ana@solo.example")
    solo = env.project(ana)
    twins = sorted(_ids([env.listed(solo, "Planner") for _ in range(4)]))
    assert [card["app_id"] for card in env.page(ana, solo)["apps"]] == twins


def test_listing_an_app_twice_keeps_one_row_and_the_latest_icon(env):
    ana = env.user("ana@solo.example")
    solo = env.project(ana)
    app = env.listed(solo, "Planner", icon="hash")
    list_app(env.session, solo.id, app.group_id, source=SOURCE_MEMBER, icon="search")
    assert [card["icon"] for card in env.page(ana, solo)["apps"]] == ["search"]
    assert len(env.session.execute(select(AppListing)).scalars().all()) == 1


def test_a_listing_names_only_a_known_source_and_icon(env):
    ana = env.user("ana@solo.example")
    solo = env.project(ana)
    app = env.artifact(solo, "Planner")
    with pytest.raises(ValueError):
        list_app(env.session, solo.id, app.group_id, source="someone")
    with pytest.raises(ValueError):
        list_app(env.session, solo.id, app.group_id, source=SOURCE_MEMBER, icon="not-an-icon")
    assert "not-an-icon" not in APP_ICONS
    assert env.session.execute(select(AppListing)).scalars().all() == []


def test_members_counts_everyone_on_the_project(env):
    ana, bo = env.user("ana@solo.example"), env.user("bo@solo.example")
    solo = env.project(ana)
    env.member(solo, bo)
    assert env.page(bo, solo)["members"] == 2


# -- pins -----------------------------------------------------------------------------


def test_pin_reorder_and_unpin_replace_the_whole_list(env):
    ana = env.user("ana@solo.example")
    solo = env.project(ana)
    a, b, c = (env.listed(solo, name) for name in ("A", "B", "C"))

    res = env.pin(ana, solo, [a, b])
    assert res.status_code == 200 and res.json() == {"pins": _ids([a, b])}
    assert env.page(ana, solo)["pins"] == _ids([a, b])

    assert env.pin(ana, solo, [c, b, a]).json()["pins"] == _ids([c, b, a])
    assert env.page(ana, solo)["pins"] == _ids([c, b, a])

    assert env.pin(ana, solo, [b]).json()["pins"] == _ids([b])
    assert env.pin(ana, solo, []).json()["pins"] == []
    assert env.page(ana, solo)["pins"] == []
    assert env.session.execute(select(AppPin)).scalars().all() == []


def test_an_app_pinned_twice_in_one_list_is_pinned_once(env):
    ana = env.user("ana@solo.example")
    solo = env.project(ana)
    a, b = env.listed(solo, "A"), env.listed(solo, "B")
    assert env.pin(ana, solo, [a, b, a]).json()["pins"] == _ids([a, b])
    assert env.page(ana, solo)["pins"] == _ids([a, b])


def test_pins_are_each_persons_own(env):
    ana, bo = env.user("ana@solo.example"), env.user("bo@solo.example")
    solo = env.project(ana)
    env.member(solo, bo)
    a, b = env.listed(solo, "A"), env.listed(solo, "B")
    env.pin(ana, solo, [a, b])
    assert env.page(bo, solo)["pins"] == []
    env.pin(bo, solo, [b])
    assert env.page(bo, solo)["pins"] == _ids([b])
    assert env.page(ana, solo)["pins"] == _ids([a, b])


def test_pins_are_per_project(env):
    ana = env.user("ana@solo.example")
    solo, side = env.project(ana), env.project(ana)
    a, z = env.listed(solo, "A"), env.listed(side, "Z")
    env.pin(ana, solo, [a])
    env.pin(ana, side, [z])
    assert env.page(ana, solo)["pins"] == _ids([a])
    assert env.page(ana, side)["pins"] == _ids([z])
    env.pin(ana, side, [])
    assert env.page(ana, solo)["pins"] == _ids([a])


def test_a_sixth_pin_is_refused_with_the_reason_and_nothing_changes(env):
    ana = env.user("ana@solo.example")
    solo = env.project(ana)
    apps = [env.listed(solo, f"App {n}") for n in range(MAX_PINNED_APPS + 1)]
    five = apps[:MAX_PINNED_APPS]
    assert env.pin(ana, solo, five).status_code == 200

    res = env.pin(ana, solo, apps)
    assert res.status_code == 422
    detail = res.json()["detail"]
    assert detail["reason"] == TOO_MANY_PINS == "too_many_pins"
    assert detail["max_pins"] == MAX_PINNED_APPS and detail["message"]
    assert env.page(ana, solo)["pins"] == _ids(five)


def test_a_list_far_past_the_cap_is_refused_and_nothing_changes(env):
    ana = env.user("ana@solo.example")
    solo = env.project(ana)
    a = env.listed(solo, "A")
    env.pin(ana, solo, [a])
    res = env.pin(ana, solo, [uuid.uuid4() for _ in range(routes.PINS_BODY_MAX_IDS + 1)])
    assert res.status_code == 422
    assert env.page(ana, solo)["pins"] == _ids([a])


@pytest.mark.parametrize("stranger_app", ["made_up", "other_project", "not_listed", "not_an_app"])
def test_an_app_that_is_not_listed_here_cannot_be_pinned_and_nothing_changes(env, stranger_app):
    ana, eve = env.user("ana@solo.example"), env.user("eve@else.example")
    solo = env.project(ana)
    a = env.listed(solo, "A")
    env.pin(ana, solo, [a])

    if stranger_app == "made_up":
        unknown = uuid.uuid4()
    elif stranger_app == "other_project":
        unknown = env.listed(env.project(eve), "Theirs").group_id
    elif stranger_app == "not_listed":
        unknown = env.artifact(solo, "On a board").group_id
    else:
        report = env.artifact(solo, "Weekly report", is_app=False)
        list_app(env.session, solo.id, report.group_id, source=SOURCE_MEMBER)
        unknown = report.group_id

    res = env.pin(ana, solo, [unknown, a])
    assert res.status_code == 422
    detail = res.json()["detail"]
    assert detail["reason"] == UNKNOWN_APP == "unknown_app" and detail["message"]
    assert env.page(ana, solo)["pins"] == _ids([a])


def test_a_pin_whose_app_stopped_being_an_app_is_left_out(env):
    ana = env.user("ana@solo.example")
    solo = env.project(ana)
    a, b = env.listed(solo, "A"), env.listed(solo, "B")
    env.pin(ana, solo, [a, b])
    env.artifact(solo, "A", is_app=False, group=a.group_id, version=2)
    page = env.page(ana, solo)
    assert page["pins"] == _ids([b])
    assert set(page["pins"]) <= {card["app_id"] for card in page["apps"]}


# -- who may -------------------------------------------------------------------------


def test_a_non_member_reads_and_pins_nothing_and_is_not_told_the_project_exists(env):
    ana, eve = env.user("ana@solo.example"), env.user("eve@else.example")
    solo = env.project(ana)
    a = env.listed(solo, "A")

    assert env.get(eve, solo).status_code == 404
    assert env.client.get(PREFIX, params={"project_id": str(uuid.uuid4())}).status_code == 404
    assert env.pin(eve, solo, [a]).status_code == 404
    assert pinned_apps(env.session, solo.id, eve.id) == []
    assert env.session.execute(select(AppPin)).scalars().all() == []


def test_a_signed_out_caller_is_refused(env):
    project_id = str(uuid.uuid4())
    # The real dependency, with no token to read and no database to reach.
    del env.api.dependency_overrides[auth_service.get_current_user]
    env.api.dependency_overrides[get_session_optional] = lambda: None
    assert env.client.get(PREFIX, params={"project_id": project_id}).status_code == 401
    res = env.client.put(f"{PREFIX}/pins", params={"project_id": project_id}, json={"app_ids": []})
    assert res.status_code == 401


# -- deleting the app -----------------------------------------------------------------


def test_deleting_the_app_takes_its_listing_and_every_pin(env):
    ana, bo = env.user("ana@solo.example"), env.user("bo@solo.example")
    solo = env.project(ana)
    env.member(solo, bo)
    gone, kept = env.listed(solo, "Gone"), env.listed(solo, "Kept")
    env.pin(ana, solo, [gone, kept])
    env.pin(bo, solo, [gone])

    delete_artifact_group(env.session, gone.group_id)

    assert [row.app_id for row in env.session.execute(select(AppListing)).scalars()] == [kept.group_id]
    assert [row.app_id for row in env.session.execute(select(AppPin)).scalars()] == [kept.group_id]
    page = env.page(ana, solo)
    assert [card["app_id"] for card in page["apps"]] == _ids([kept]) and page["pins"] == _ids([kept])
    assert env.page(bo, solo)["pins"] == []


# -- sharing a prefix with the app host ------------------------------------------------


def test_pins_reaches_its_own_handler_beside_the_app_host(env):
    """On the real mount (``routes/namespace.py``), where the host's
    ``/{artifact_id}`` routes share the prefix: ``PUT /pins`` stores the list,
    and the host still answers its own paths."""
    ana = env.user("ana@solo.example")
    solo = env.project(ana)
    a = env.listed(solo, "A")

    mounted = FastAPI()
    mounted.include_router(namespace.router)
    mounted.dependency_overrides[get_session] = lambda: env.session
    mounted.dependency_overrides[auth_service.validate_api_key] = lambda: None
    mounted.dependency_overrides[auth_service.get_current_user] = lambda: ana
    client = TestClient(mounted)

    res = client.put(f"{PREFIX}/pins", params={"project_id": str(solo.id)}, json={"app_ids": _ids([a])})
    assert res.status_code == 200 and res.json() == {"pins": _ids([a])}
    assert pinned_apps(env.session, solo.id, ana.id) == [a.group_id]

    host = client.get(f"{PREFIX}/{uuid.uuid4()}/grants")
    assert host.status_code == 404 and host.json()["detail"] == app_host.NOT_FOUND
