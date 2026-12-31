"""An app the agent built calling its host (service/app_host, routes/app_host.py).

What must hold: only a member reaches an app's tools, and a stranger, a
made-up id and a report that is not an app read alike (404); a tool the
manifest did not declare is refused at build and at run time; a member's own
MCP tools need that member's yes for that app, only a trusted preset's
read-only tools run, and what they return can never land where another member
reads it; storage is capped and survives a new version; a proposal lands as a
change set nothing applies; the web opens only what WebReach allows; and the
limits answer as codes.
"""

from __future__ import annotations

import json
import re
import uuid
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlmodel import Session

import agents.core.mcp_tools as mcp_tools
from agents.artifacts.app import check_capabilities
from agents.artifacts.runtime import RUNTIME_ARTIFACT_ID, build_app_report
from agents.tools.execution_tools import _register_executors
from db.session import get_session
from models.activity import ActivityLog
from models.app_store import AppStoreEntry
from models.artifact import Artifact
from models.auth import User
from models.execution import ExecutionChangeSet
from models.project import Project
from routes import app_host as routes
from service import auth as auth_service
from service.app_host import tools as host_tools
from service.app_host.catalogue import CATALOGUE
from service.artifact_store import delete_artifact_group
from service.execution.policy import AUTO_APPLY_ALLOWLIST
from service.execution.registry import EXECUTOR_REGISTRY, ExecutorSpec
from service.mcp import client as mcp_client
from service.mcp.client import ToolInfo, ToolResult
from service.mcp.presets import preset
from service.mcp.store import ServerAccess, no_credentials
from service.mcp_server import tools_work
from service.membership import ensure_owner_membership
from service.ratelimit import RateLimit
from tests.conftest import make_sqlite_engine

FIXTURE = Path(__file__).resolve().parents[2] / "app" / "src" / "lib" / "__fixtures__" / "budget-app.json"


VOLUME = "mcp/openseo/keyword_volume"


class _Env:
    def __init__(self, session: Session):
        self.session = session
        self.as_user: User | None = None
        app = FastAPI()
        app.include_router(routes.router, prefix="/api/user/apps")
        app.dependency_overrides[get_session] = lambda: session
        app.dependency_overrides[auth_service.get_current_user] = lambda: self.as_user
        self.client = TestClient(app)

    def user(self, email: str) -> User:
        user = User(email=email)
        self.session.add(user)
        self.session.commit()
        self.session.refresh(user)
        return user

    def project(self, owner: User, **kw) -> Project:
        project = Project(user_id=owner.id, name="Solo", slug=f"p-{uuid.uuid4().hex[:8]}", url="https://solobudget.app", **kw)
        self.session.add(project)
        self.session.flush()
        ensure_owner_membership(project, self.session)
        self.session.commit()
        self.session.refresh(project)
        return project

    def member(self, project: Project, user: User) -> None:
        from models.membership import ProjectMember

        self.session.add(ProjectMember(project_id=project.id, user_id=user.id, role="collaborator"))
        self.session.commit()

    def app(self, project: Project, tools: list[str], *, entities: list[str] | None = None, group=None, version: int = 1, react: bool = True) -> Artifact:
        manifest = {"id": RUNTIME_ARTIFACT_ID, "title": "Planner", "app": {"kind": "react" if react else "static"},
                    "capabilities": {"tools": tools, **({"entities": entities} if entities else {})}}
        row = Artifact(
            group_id=group or uuid.uuid4(), version=version, project_id=project.id, agent_type="insights", kind="custom-report",
            content_type="application/vnd.duct.artifact-run+json", title="Planner",
            meta={"manifest": manifest, "app": {"entry": "App.jsx", "files": {"App.jsx": "export default () => null"}}},
        )
        self.session.add(row)
        self.session.commit()
        self.session.refresh(row)
        return row

    def answer(self, app: Artifact, permission: str, allowed: bool):
        return self.client.put(f"/api/user/apps/{app.id}/grants", json={"permission": permission, "allowed": allowed})

    def call(self, who: User, app: Artifact, name: str, arguments: dict | None = None):
        self.as_user = who
        return self.client.post(f"/api/user/apps/{app.id}/call", json={"name": name, "arguments": arguments or {}})

    def ok(self, who: User, app: Artifact, name: str, arguments: dict | None = None) -> dict:
        res = self.call(who, app, name, arguments)
        assert res.status_code == 200, res.text
        assert res.json()["isError"] is False, res.json()
        return res.json()["structuredContent"]

    def refused(self, who: User, app: Artifact, name: str, arguments: dict | None = None) -> dict:
        res = self.call(who, app, name, arguments)
        assert res.status_code == 200, res.text
        assert res.json()["isError"] is True, res.json()
        return res.json()["structuredContent"]


@pytest.fixture
def env():
    engine = make_sqlite_engine(drop_partial_indexes=True)
    session = Session(engine)
    yield _Env(session)
    session.close()
    engine.dispose()


# -- who may call --------------------------------------------------------------------


def test_a_stranger_a_made_up_id_and_a_page_that_is_not_an_app_all_read_as_not_found(env):
    ana, eve = env.user("ana@solo.example"), env.user("eve@else.example")
    solo = env.project(ana)
    app = env.app(solo, ["storage"])
    page = env.app(solo, ["storage"], react=False)
    assert env.call(eve, app, "storage", {"op": "get", "key": "k"}).status_code == 404
    env.as_user = ana
    assert env.client.post(f"/api/user/apps/{uuid.uuid4()}/call", json={"name": "storage"}).status_code == 404
    assert env.call(ana, page, "storage", {"op": "get", "key": "k"}).status_code == 404
    env.as_user = eve
    assert env.client.get(f"/api/user/apps/{app.id}/grants").status_code == 404


def test_a_tool_the_manifest_did_not_declare_is_refused(env):
    ana = env.user("ana@solo.example")
    app = env.app(env.project(ana), ["storage"])
    assert env.refused(ana, app, "db", {"sql": "select 1"})["code"] == "not_declared"
    assert env.refused(ana, app, "remember", {})["code"] == "not_declared"


def test_fetch_data_reads_only_the_entities_declared(env):
    ana = env.user("ana@solo.example")
    app = env.app(env.project(ana), ["fetch_data"], entities=["campaign_performance"])
    assert env.refused(ana, app, "fetch_data", {"entity_id": "ga4_landing_pages"})["code"] == "not_declared"


# -- storage -------------------------------------------------------------------------


def test_storage_keeps_values_for_every_member_and_across_versions(env):
    ana, bo = env.user("ana@solo.example"), env.user("bo@solo.example")
    solo = env.project(ana)
    env.member(solo, bo)
    v1 = env.app(solo, ["storage"])
    env.ok(ana, v1, "storage", {"op": "set", "key": "scenarios", "value": [{"name": "Lean", "budget": 900}]})
    v2 = env.app(solo, ["storage"], group=v1.group_id, version=2)
    assert env.ok(bo, v2, "storage", {"op": "get", "key": "scenarios"})["value"] == [{"name": "Lean", "budget": 900}]
    listed = env.ok(bo, v2, "storage", {"op": "list"})
    assert [k["key"] for k in listed["keys"]] == ["scenarios"]
    assert env.ok(bo, v2, "storage", {"op": "delete", "key": "scenarios"})["deleted"] is True
    assert env.ok(ana, v1, "storage", {"op": "get", "key": "scenarios"})["found"] is False


def test_storage_caps_hold_on_the_server(env, monkeypatch):
    from service.app_host import store

    ana = env.user("ana@solo.example")
    app = env.app(env.project(ana), ["storage"])
    too_big = "x" * (store.KV_VALUE_MAX_BYTES + 10)
    assert env.refused(ana, app, "storage", {"op": "set", "key": "k", "value": too_big})["code"] == "too_large"
    monkeypatch.setattr(store, "KV_MAX_BYTES", 50)
    env.ok(ana, app, "storage", {"op": "set", "key": "a", "value": "x" * 30})
    assert env.refused(ana, app, "storage", {"op": "set", "key": "b", "value": "y" * 30})["code"] == "too_large"
    assert env.refused(ana, app, "storage", {"op": "set", "key": "~sneaky", "value": 1})["code"] == "bad_arguments"


def test_a_write_leaves_one_activity_row_in_ten_minutes(env):
    ana = env.user("ana@solo.example")
    app = env.app(env.project(ana), ["storage"])
    for n in range(3):
        env.ok(ana, app, "storage", {"op": "set", "key": "k", "value": n})
    rows = env.session.execute(select(ActivityLog).where(ActivityLog.action == "app.data_saved")).scalars().all()
    assert len(rows) == 1 and rows[0].source == "app" and rows[0].target_id == str(app.id)


def test_the_database_runs_sql_keeps_it_and_refuses_a_way_to_the_disk(env, monkeypatch):
    ana = env.user("ana@solo.example")
    app = env.app(env.project(ana), ["db"])
    env.ok(ana, app, "db", {"batch": [
        {"sql": "create table scenario (name text, budget real)"},
        {"sql": "insert into scenario values (?, ?)", "params": ["Lean", 900]},
    ]})
    rows = env.ok(ana, app, "db", {"sql": "select name, budget from scenario"})["results"][0]
    assert rows["columns"] == ["name", "budget"] and rows["rows"] == [["Lean", 900.0]]
    for escape in ("attach database 'x.db' as x", "pragma writable_schema = 1", "begin"):
        assert env.refused(ana, app, "db", {"sql": escape})["code"] == "refused"
    monkeypatch.setattr(host_tools, "DB_MAX_BYTES", 12_288)
    big = env.refused(ana, app, "db", {"sql": "with recursive n(x) as (select 1 union all select x + 1 from n limit 50) insert into scenario select hex(randomblob(500)), x from n"})
    assert big["code"] == "too_large"
    # Nothing of the refused write was kept.
    assert len(env.ok(ana, app, "db", {"sql": "select name from scenario"})["results"][0]["rows"]) == 1


def test_the_database_cannot_fill_the_servers_memory():
    from service.app_host import sqlite as app_sql

    def code(sql: str) -> str:
        with pytest.raises(app_sql.SqlRefused) as refused:
            app_sql.run(None, [(sql, [])])
        return refused.value.code

    # The temp database sits outside the page cap.
    assert code("create temp table t (x)") == "refused"
    assert code("create table temp.t (x)") == "refused"
    # One value is at most one stored value, and results are counted as read.
    assert code("select zeroblob(1000000)") == "sql_error"
    assert code("with recursive n(x) as (select 1 union all select x + 1 from n limit 1000) "
                "select zeroblob(200000) from n") == "too_large"
    # One wide row is bounded before it is read.
    wide = ", ".join(f"zeroblob(200000) as c{i}" for i in range(65))
    assert code(f"select {wide}") == "sql_error"


def test_a_write_past_the_rate_is_refused_as_a_code(env, monkeypatch):
    ana = env.user("ana@solo.example")
    app = env.app(env.project(ana), ["storage"])
    monkeypatch.setattr(host_tools, "_WRITES", RateLimit(limit=1, window_seconds=60.0))
    env.ok(ana, app, "storage", {"op": "set", "key": "k", "value": 1})
    assert env.refused(ana, app, "storage", {"op": "set", "key": "k", "value": 2})["code"] == "rate_limited"


def test_an_answer_past_the_cap_is_refused_not_cut(env, monkeypatch):
    ana = env.user("ana@solo.example")
    app = env.app(env.project(ana), ["storage"])
    env.ok(ana, app, "storage", {"op": "set", "key": "k", "value": "x" * 2000})
    monkeypatch.setattr(host_tools, "MAX_RESULT_BYTES", 1000)
    assert env.refused(ana, app, "storage", {"op": "get", "key": "k"})["code"] == "too_large"


def test_deleting_the_app_deletes_what_it_kept(env):
    ana = env.user("ana@solo.example")
    app = env.app(env.project(ana), ["storage"])
    env.ok(ana, app, "storage", {"op": "set", "key": "k", "value": 1})
    delete_artifact_group(env.session, app.group_id)
    assert env.session.execute(select(AppStoreEntry)).scalars().all() == []


# -- a tool the page runs ------------------------------------------------------------


def test_a_tool_the_page_ran_is_recorded_and_never_run_or_read_by_the_server(env, monkeypatch):
    events: list[tuple] = []
    monkeypatch.setattr("service.analytics.capture_event", lambda name, props=None: events.append((name, props)))
    ana = env.user("ana@solo.example")
    solo = env.project(ana)
    app = env.app(solo, ["ask_duct"])
    told = env.ok(ana, app, "ask_duct", {"text": "Draft a post about the customer who churned"})
    assert told == {"recorded": True}
    [row] = env.session.execute(select(ActivityLog)).scalars().all()
    assert (row.action, row.source, row.user_id, row.project_id, row.target_id) == (
        host_tools.ACTION_ASKED_DUCT, host_tools.APP_SOURCE, ana.id, solo.id, str(app.id),
    )
    # The request is the person's until they send it: no word of it is kept or sent on.
    assert "churned" not in row.summary and "churned" not in str(row.data) and "churned" not in str(events)
    assert events == [(host_tools.EVENT_ASKED_DUCT, {"app": host_tools.MADE_BY_A_MEMBER, "tool": "ask_duct"})]
    # A second press in the same ten minutes is one row in the feed, and still an event.
    env.ok(ana, app, "ask_duct", {})
    assert len(env.session.execute(select(ActivityLog)).scalars().all()) == 1 and len(events) == 2


def test_stopping_duct_from_an_app_is_recorded_and_stops_nothing_here(env, monkeypatch):
    """The page stops its own chat's turn; the server only keeps that it was
    pressed, as for every tool the page runs."""
    from service.app_host.catalogue import USES_STOP, host_side, permission_of, uses_of

    events: list[tuple] = []
    monkeypatch.setattr("service.analytics.capture_event", lambda name, props=None: events.append((name, props)))
    ana = env.user("ana@solo.example")
    solo = env.project(ana)
    app = env.app(solo, ["stop_duct"])
    assert env.ok(ana, app, "stop_duct", {"conversation": str(uuid.uuid4())}) == {"recorded": True}
    [row] = env.session.execute(select(ActivityLog)).scalars().all()
    assert (row.action, row.source, row.user_id, row.target_id) == (host_tools.ACTION_STOPPED_DUCT, host_tools.APP_SOURCE, ana.id, str(app.id))
    assert events == [(host_tools.EVENT_STOPPED_DUCT, {"app": host_tools.MADE_BY_A_MEMBER, "tool": "stop_duct"})]
    # No switch to turn on, and an app that never declared it cannot say it pressed.
    assert (uses_of("stop_duct"), permission_of("stop_duct"), host_side("stop_duct")) == (USES_STOP, "", True)
    assert env.refused(ana, env.app(solo, ["storage"]), "stop_duct", {})["code"] == "not_declared"


def test_a_page_opened_from_an_app_is_recorded_by_its_kind_and_never_by_which_post(env, monkeypatch):
    events: list[tuple] = []
    monkeypatch.setattr("service.analytics.capture_event", lambda name, props=None: events.append((name, props)))
    ana = env.user("ana@solo.example")
    app = env.app(env.project(ana), ["open_duct"])
    post = str(uuid.uuid4())
    assert env.ok(ana, app, "open_duct", {"kind": "post", "post": post}) == {"recorded": True}
    [row] = env.session.execute(select(ActivityLog)).scalars().all()
    assert (row.action, row.data["kind"]) == (host_tools.ACTION_OPENED_DUCT, "post")
    assert events == [(host_tools.EVENT_OPENED_DUCT, {"app": host_tools.MADE_BY_A_MEMBER, "tool": "open_duct", "kind": "post"})]
    assert post not in row.summary + str(row.data) + str(events)
    env.ok(ana, app, "open_duct", {"kind": "plan_from_work"})
    assert events[-1][1]["kind"] == "plan_from_work"
    # Anything off the list is not a page Duct opens, so there is nothing to record.
    for odd in ({}, {"kind": "https://evil.example"}, {"kind": "settings"}, {"kind": ["post"]}, {"url": "/content"}):
        assert env.refused(ana, app, "open_duct", odd)["code"] == "bad_arguments"
    assert len(events) == 2
    monkeypatch.setattr(host_tools, "_TOLD", RateLimit(limit=0, window_seconds=600.0))
    assert env.refused(ana, app, "open_duct", {"kind": "post"})["code"] == "rate_limited"


def test_opening_a_page_is_its_own_group_with_no_switch():
    from service.app_host.catalogue import OPEN_KINDS, USES_OPEN, host_side, permission_of, uses_of

    assert (uses_of("open_duct"), permission_of("open_duct"), host_side("open_duct")) == (USES_OPEN, "", True)
    assert OPEN_KINDS == {"post", "post_to_change", "plan_from_work", "planner"}, "the app's host holds the same list (appHost.js)"


HOST_JS = Path(__file__).resolve().parents[2] / "app" / "src" / "lib" / "appHost.js"


def test_the_browser_host_knows_every_tool_in_the_catalogue():
    """``DUCT_TOOLS`` says which group the Access list shows a tool under. One
    it does not hold is on no list, so a person would never see an app use it."""
    if not HOST_JS.is_file():
        pytest.skip(f"{HOST_JS} is missing, so there is nothing to compare the catalogue with")
    body = re.search(r"^const DUCT_TOOLS = \{\n(.*?)^\};", HOST_JS.read_text(), re.S | re.M)
    if body is None:
        raise ValueError("DUCT_TOOLS is not written in appHost.js the way this test reads it")
    known = set(re.findall(r"^\s*(\w+):", body.group(1), re.M))
    assert set(CATALOGUE) - known == set()


def test_only_an_app_that_declared_it_can_be_recorded_and_not_without_end(env, monkeypatch):
    monkeypatch.setattr("service.analytics.capture_event", lambda *_a, **_k: None)
    ana = env.user("ana@solo.example")
    solo = env.project(ana)
    assert env.refused(ana, env.app(solo, ["storage"]), "ask_duct", {})["code"] == "not_declared"
    assert env.session.execute(select(ActivityLog)).scalars().all() == []
    monkeypatch.setattr(host_tools, "_TOLD", RateLimit(limit=1, window_seconds=600.0))
    app = env.app(solo, ["ask_duct"])
    env.ok(ana, app, "ask_duct", {})
    assert env.refused(ana, app, "ask_duct", {})["code"] == "rate_limited"


def test_a_tool_the_page_runs_is_declared_with_a_reason_and_has_no_switch():
    from service.app_host.catalogue import USES_ASK, host_side, permission_of, uses_of

    source = {"App.jsx": 'import { callTool } from "duct/host";\nexport default () => callTool("ask_duct", { text: "Draft this" });'}
    why = {"ask_duct": "Opens Canvas with the request typed, for you to send."}
    assert check_capabilities({"capabilities": {"tools": ["ask_duct"], "reasons": why}}, source) == []
    [no_reason] = check_capabilities({"capabilities": {"tools": ["ask_duct"]}}, source)
    assert no_reason.startswith("manifest/capabilities/reasons/ask_duct")
    [undeclared] = check_capabilities({"capabilities": {"tools": ["storage"]}}, source)
    assert "calls 'ask_duct'" in undeclared
    assert host_tools.declared({"capabilities": {"tools": ["ask_duct"], "reasons": why}}) == (frozenset({"ask_duct"}), frozenset())
    # The person sends the request themselves, so there is nothing to turn off.
    assert (uses_of("ask_duct"), permission_of("ask_duct"), host_side("ask_duct")) == (USES_ASK, "", True)
    assert [name for name, tool in CATALOGUE.items() if tool.host_side] == ["ask_duct", "open_duct", "publish_post", "stop_duct"]
    assert not host_side("post_ideas") and not host_side("mcp/openseo/keyword_volume")


def test_post_ideas_is_declared_with_a_reason_and_can_be_turned_off_with_the_apps_data():
    from service.app_host.catalogue import USES_DATA, permission_of

    source = {"App.jsx": 'import { useTool } from "duct/host";\nexport default () => useTool("post_ideas", {});'}
    declared = {"capabilities": {"tools": ["post_ideas"], "reasons": {"post_ideas": "Finds what is worth posting today."}}}
    assert check_capabilities(declared, source) == []
    assert check_capabilities({"capabilities": {"tools": ["post_ideas"]}}, source) != []
    assert permission_of("post_ideas") == USES_DATA


# -- the person's own MCP tools -------------------------------------------------------


@pytest.fixture
def openseo(monkeypatch):
    """A trusted preset with one read-only tool and one that writes."""
    access = [ServerAccess(row_id=None, key="openseo", url=preset("openseo").url, name="OpenSEO", credentials=no_credentials())]
    monkeypatch.setattr(mcp_tools, "_servers_sync", lambda user_id: list(access))
    calls: list[tuple] = []

    async def list_tools(server, sink=None):
        return [ToolInfo(name="keyword_volume", read_only=True), ToolInfo(name="create_page", read_only=False)]

    async def call_tool(server, name, arguments, sink=None):
        calls.append((name, arguments))
        return ToolResult(is_error=False, text="", structured={"keyword": arguments.get("keyword"), "volume": 1300})

    monkeypatch.setattr(mcp_client, "list_tools", list_tools)
    monkeypatch.setattr(mcp_client, "call_tool", call_tool)
    return calls


def test_a_members_own_tools_wait_for_that_members_yes(env, openseo):
    ana, bo = env.user("ana@solo.example"), env.user("bo@solo.example")
    solo = env.project(ana)
    env.member(solo, bo)
    app = env.app(solo, ["mcp/openseo/keyword_volume", "storage"])
    asked = env.refused(bo, app, "mcp/openseo/keyword_volume", {"keyword": "budget app"})
    assert asked["code"] == "needs_consent" and asked["permission"] == VOLUME and openseo == []
    env.as_user = bo
    assert env.answer(app, VOLUME, True).json() == {
        "allowed": {VOLUME: True}, "servers": {"openseo": {"name": "OpenSEO", "url": preset("openseo").url}},
    }
    assert env.ok(bo, app, "mcp/openseo/keyword_volume", {"keyword": "budget app"})["structured"]["volume"] == 1300
    # Ana's yes is her own: Bo's does not count for her.
    assert env.refused(ana, app, "mcp/openseo/keyword_volume", {"keyword": "x"})["code"] == "needs_consent"
    # Turned off, it is refused without asking again; recorded both ways.
    env.as_user = bo
    assert env.answer(app, VOLUME, False).json()["allowed"] == {VOLUME: False}
    assert env.refused(bo, app, "mcp/openseo/keyword_volume", {"keyword": "x"})["code"] == "turned_off"
    actions = [r.action for r in env.session.execute(select(ActivityLog).where(ActivityLog.user_id == bo.id)).scalars()]
    assert "app.access_allowed" in actions and "app.access_refused" in actions


def test_a_yes_is_for_one_tool_the_app_declared(env, openseo):
    ana = env.user("ana@solo.example")
    app = env.app(env.project(ana), [VOLUME, "mcp/openseo/backlinks", "storage"])
    env.as_user = ana
    for never in ("mcp/openseo/create_page", "openseo", "data", "storage", ""):
        assert env.answer(app, never, True).status_code == 422
    assert env.answer(app, VOLUME, True).status_code == 200
    assert env.refused(ana, app, "mcp/openseo/backlinks")["code"] == "needs_consent"


def test_a_member_can_turn_off_what_duct_reads_for_an_app(env):
    ana, bo = env.user("ana@solo.example"), env.user("bo@solo.example")
    solo = env.project(ana)
    env.member(solo, bo)
    app = env.app(solo, ["get_project", "storage"])
    env.ok(ana, app, "get_project")
    assert env.answer(app, "project", False).status_code == 200
    assert env.refused(ana, app, "get_project")["code"] == "turned_off"
    env.ok(bo, app, "get_project")
    env.as_user = ana
    env.answer(app, "project", True)
    env.ok(ana, app, "get_project")


def test_a_tool_that_writes_never_runs_even_with_a_grant(env, openseo):
    ana = env.user("ana@solo.example")
    app = env.app(env.project(ana), ["mcp/openseo/create_page"])
    env.as_user = ana
    env.answer(app, "mcp/openseo/create_page", True)
    assert env.refused(ana, app, "mcp/openseo/create_page", {"title": "x"})["code"] == "unknown_tool"
    assert openseo == []


def test_what_a_members_own_tools_return_never_reaches_another_member(env, openseo):
    """Such an app keeps storage per member: what Bo saved, Ana cannot read."""
    ana, bo = env.user("ana@solo.example"), env.user("bo@solo.example")
    solo = env.project(ana)
    env.member(solo, bo)
    app = env.app(solo, ["mcp/openseo/keyword_volume", "storage", "db"])
    env.as_user = bo
    env.answer(app, VOLUME, True)
    volume = env.ok(bo, app, "mcp/openseo/keyword_volume", {"keyword": "budget app"})["structured"]
    env.ok(bo, app, "storage", {"op": "set", "key": "found", "value": volume})
    env.ok(bo, app, "db", {"batch": [{"sql": "create table k (v)"}, {"sql": "insert into k values (?)", "params": [json.dumps(volume)]}]})
    assert env.ok(bo, app, "storage", {"op": "get", "key": "found"})["value"] == volume
    assert env.ok(ana, app, "storage", {"op": "get", "key": "found"})["found"] is False
    assert env.ok(ana, app, "storage", {"op": "list"})["keys"] == []
    assert env.refused(ana, app, "db", {"sql": "select v from k"})["code"] == "sql_error"


def test_an_app_with_personal_tools_cannot_also_carry_them_out(env, openseo):
    ana = env.user("ana@solo.example")
    app = env.app(env.project(ana), ["mcp/openseo/keyword_volume", "web_fetch"])
    assert env.refused(ana, app, "web_fetch", {"url": "https://solobudget.app/"})["code"] == "not_allowed"
    problems = check_capabilities({"capabilities": {"tools": ["mcp/openseo/keyword_volume", "propose_change"]}}, {}, mcp_tools=frozenset({"mcp/openseo/keyword_volume"}))
    assert any("cannot also use propose_change" in p for p in problems)


# -- proposals and the web ---------------------------------------------------------------


@pytest.fixture
def fake_executor(monkeypatch):
    _register_executors()
    op_type = sorted(AUTO_APPLY_ALLOWLIST)[0]
    real = EXECUTOR_REGISTRY[op_type]
    applied: list[dict] = []
    fake = ExecutorSpec(
        op_type=op_type, connector_type=real.connector_type, label="fake",
        preview=lambda change, creds: {"diff": "+ one", "current": {}},
        apply=lambda change, creds: applied.append(change) or {"ok": True},
        rollback=lambda change, creds: {"ok": True},
    )
    monkeypatch.setitem(EXECUTOR_REGISTRY, op_type, fake)
    monkeypatch.setattr(tools_work, "resolve_execution_creds", lambda *a, **k: {"refresh_token": "rt"})
    return fake, applied


def test_a_proposal_lands_as_a_change_set_and_nothing_applies(env, fake_executor):
    spec, applied = fake_executor
    ana = env.user("ana@solo.example")
    solo = env.project(ana, autonomy_level="assisted")
    app = env.app(solo, ["propose_change"])
    card = env.ok(ana, app, "propose_change", {
        "connector_type": spec.connector_type, "account_id": "1", "title": "Pause one", "context": "Costs €40 a signup",
        "changes": [{"op_type": spec.op_type, "summary": "Pause one", "target": {"customer_id": "1"}, "payload": {}}],
        "project_id": str(uuid.uuid4()),  # ignored: the app's own project is used
    })
    assert card["status"] == "proposed" and card["source"] == "app" and applied == []
    row = env.session.get(ExecutionChangeSet, uuid.UUID(card["change_set_id"]))
    assert (row.project_id, row.status, row.source) == (solo.id, "proposed", "app")


def test_the_web_opens_only_what_webreach_allows(env, monkeypatch):
    ana = env.user("ana@solo.example")
    app = env.app(env.project(ana, competition={"competitors": [{"url": "https://ledgerling.example"}]}), ["web_fetch"])
    fetched: list[str] = []

    async def fake_fetch(url, **_):
        fetched.append(url)
        return {"status": "ok", "url": url, "text": "Pricing", "truncated": False}

    monkeypatch.setattr("agents.core.web_tools.fetch_page_text", fake_fetch)
    for leak in ("https://evil.example/?spend=3883", "https://ledgerling.example/p?spend=3883"):
        assert env.refused(ana, app, "web_fetch", {"url": leak})["code"] == "not_allowed"
    assert env.ok(ana, app, "web_fetch", {"url": "https://ledgerling.example/pricing"})["text"] == "Pricing"
    assert env.ok(ana, app, "web_fetch", {"url": "https://solobudget.app/blog?x=1"})["url"].startswith("https://solobudget.app/")
    assert fetched == ["https://ledgerling.example/pricing", "https://solobudget.app/blog?x=1"]


# -- at build ----------------------------------------------------------------------------


def test_the_build_holds_capabilities_to_the_catalogue_and_the_source():
    files = {"App.jsx": 'import { useStored, callTool } from "duct/host";\nexport default function App() { callTool("search_memory", {}); return null; }'}
    problems = check_capabilities({"capabilities": {"tools": ["remember", "mcp/notion/search"]}}, files)
    assert any("'remember' is not a tool" in p for p in problems)
    assert any("'mcp/notion/search' is not a read-only tool" in p for p in problems)
    assert any("uses useStored" in p for p in problems)
    assert any("calls 'search_memory'" in p for p in problems)
    assert any("entities" in p for p in check_capabilities({"capabilities": {"tools": ["fetch_data"]}}, {}))
    asks = {"tools": ["storage", "search_memory"]}
    assert ["reasons/search_memory" in p for p in check_capabilities({"capabilities": asks}, files)] == [True]
    assert check_capabilities({"capabilities": {**asks, "reasons": {"search_memory": "Finds what you decided before."}}}, files) == []


def test_the_budget_planner_fixture_is_what_duct_builds():
    """/preview's designed-report-app-host draws it; the app's vitest builds it."""
    row = json.loads(FIXTURE.read_text())["row"]
    meta = row["meta"]
    given = {"description": meta["manifest"]["description"], "display": ["page"],
             "capabilities": {k: v for k, v in meta["manifest"]["capabilities"].items() if k != "sources"}}
    built, problems = build_app_report(row["title"], meta["app"], row["structured_json"], manifest=given, story=True)
    assert problems == []
    assert built["manifest"] == meta["manifest"] and built["app"] == meta["app"] and built["schema"] == meta["schema"]
    assert meta["manifest"]["capabilities"]["sources"] == ["Google Ads"]
