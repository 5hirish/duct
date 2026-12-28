"""The SEO audit app's tool (#950): ``site_check`` (``service/app_host/site_check.py``).

What must hold. A site is checked by the audit's own code and at most once a
day: the first call fetches and keeps the day, every later one reads it back,
and ``again`` is the only way to a second fetch. An earlier day becomes
``previous``, with the checks that moved. A competitor is kept under its own
host and never reads an audit report; the project's own site leads with its
newest stored audit, whichever agent stored it. Only a site the project owns
or names is opened, and never an address that is not public. Only an app that
declared the tool, opened by a member who has not turned the web off, reaches
it. What is counted holds no address and no word of the site.

The fetch is faked at the seams the audit's own tests use
(``tests/test_audit_prefetch.py``): the root fetch in ``agents.audit.prefetch``
and the plan in ``agents.audit.crawl``. The extractor and the twelve checks are
the real ones. Nothing here opens a socket or resolves a name.
"""

from __future__ import annotations

import asyncio
import json
import uuid
from dataclasses import dataclass, field
from datetime import date, timedelta

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlmodel import Session

import agents.audit.crawl as audit_crawl
import agents.audit.prefetch as prefetch
import db.session as db_session
from agents.artifacts.app import check_capabilities
from agents.audit.schema import AuditReport, CrawlPlan, EffortLevel, ImpactLevel, ReportMode, StructuredAuditData
from agents.audit.summary import MAX_FIXES, audit_summary, open_finding_ids
from db.session import get_session
from models.activity import ActivityLog
from models.app_store import KIND_CHECK, AppStoreEntry
from models.artifact import Artifact
from models.auth import User
from models.membership import ROLE_COLLABORATOR, ProjectMember
from models.project import Project
from routes import app_host as routes
from service import auth as auth_service
from service.app_host import site_check
from service.app_host.catalogue import NOT_WITH_PERSONAL, USES_PROJECT, USES_WEB, permission_of
from service.app_host.site_check import FACT_TEXT_MAX_CHARS
from service.app_host.store import CHECK_VALUE_MAX_BYTES, CHECKS_KEPT_DAYS, StorageRefused, store_for
from service.app_host.tools import EVENT_SITE_CHECKED, MADE_BY_A_MEMBER
from service.artifact_store import audit_report_version, resolve_reference
from service.crawl.fetcher import SSRFError
from service.membership import ensure_owner_membership
from service.ratelimit import RateLimit
from tests.conftest import make_sqlite_engine
from utils.dates import utcnow

SOLO = "https://solobudget.app"
RIVAL = "https://www.ledgerling.example"
# The server's own day: the tool takes the app's "today" only when it is this
# or the day beside it.
TODAY = utcnow().date()
YESTERDAY = TODAY - timedelta(days=1)

TITLE = "Budgeting for people who freelance | Solo"
DESCRIPTION = (
    "Solo is a budgeting app for freelancers: plan irregular income, set aside tax as you earn, "
    "and see what is safe to spend this month."
)
HEADING = "Budget on an income that moves"


def homepage(*, title: str = TITLE, description: str = DESCRIPTION, heading: str = HEADING, picture: bool = True) -> str:
    """A homepage that passes every check, less what a test takes out."""
    head = f"<title>{title}</title>" if title else ""
    head += f'<meta name="description" content="{description}">' if description else ""
    head += '<meta property="og:image" content="https://solobudget.app/og.png">' if picture else ""
    head += '<script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"Solo"}</script>'
    body = (f"<h1>{heading}</h1>" if heading else "") + "<p>" + "plan " * 80 + "</p>"
    return f"<html><head>{head}</head><body>{body}</body></html>"


@dataclass
class _Fetched:
    """The shape of ``service.crawl.fetcher.FetchResult``."""

    text: str = ""
    status: int = 200
    headers: dict = field(default_factory=dict)
    redirect_chain: list = field(default_factory=list)
    ttfb_ms: float = 120.0
    final_url: str = ""


class _Client:
    async def __aenter__(self):
        return self

    async def __aexit__(self, *_):
        return False


class _Env:
    """A project, its SEO audit app, and the web faked at the audit's seams."""

    def __init__(self, engine, session: Session, monkeypatch):
        self.engine = engine
        self.session = session
        self.as_user: User | None = None
        # What each site answers with; a site not here gives no answer at all.
        self.pages: dict[str, _Fetched] = {}
        self.sitemap_pages = 14
        self.plan_takes = 0.0
        self.private: set[str] = set()
        self.fetched: list[str] = []
        self.resolved: list[str] = []
        # Whether the request still held its database connection while the
        # site was read: it must have given it back first.
        self.held_while_reading: list[bool] = []
        self.before_answer = None
        self.events: list[tuple[str, dict]] = []
        api = FastAPI()
        api.include_router(routes.router, prefix="/api/user/apps")
        api.dependency_overrides[get_session] = lambda: session
        api.dependency_overrides[auth_service.get_current_user] = lambda: self.as_user
        self.client = TestClient(api)
        monkeypatch.setattr(prefetch, "assert_public_url", self._public)
        monkeypatch.setattr(prefetch, "make_client", lambda: _Client())
        monkeypatch.setattr(prefetch, "fetch", self._fetch)
        monkeypatch.setattr(audit_crawl, "read_plan", self._plan)
        monkeypatch.setattr(site_check, "capture_event", lambda name, props=None: self.events.append((name, props)))

    async def _public(self, url: str) -> None:
        self.resolved.append(url)
        if url in self.private:
            raise SSRFError(f"{url} resolves to a private address")

    async def _fetch(self, _client, url: str) -> _Fetched:
        self.fetched.append(url)
        self.held_while_reading.append(self.session.in_transaction())
        if self.before_answer is not None:
            self.before_answer()
        page = self.pages.get(url)
        return _Fetched(status=0) if page is None else _Fetched(**{**page.__dict__, "final_url": page.final_url or url})

    async def _plan(self, _client, root_url: str, **_kw):
        await asyncio.sleep(self.plan_takes)
        plan = CrawlPlan(root_url=root_url, sitemap_url=root_url + "sitemap.xml", total_sitemap_urls=self.sitemap_pages)
        return plan, "User-agent: *\nAllow: /\n", ""

    def serves(self, address: str, **page) -> None:
        self.pages[address] = _Fetched(text=homepage(**page))

    def user(self, email: str) -> User:
        user = User(email=email)
        self.session.add(user)
        self.session.commit()
        self.session.refresh(user)
        return user

    def project(self, owner: User, *collaborators: User, url: str = SOLO, rivals: tuple[str, ...] = (RIVAL,)) -> Project:
        project = Project(
            user_id=owner.id, name="Solo", slug=f"p-{uuid.uuid4().hex[:8]}", url=url,
            competition={"competitors": [{"url": rival} for rival in rivals]},
        )
        self.session.add(project)
        self.session.flush()
        ensure_owner_membership(project, self.session)
        for user in collaborators:
            self.session.add(ProjectMember(project_id=project.id, user_id=user.id, role=ROLE_COLLABORATOR))
        self.session.commit()
        self.session.refresh(project)
        return project

    def app(self, project: Project, tools: tuple[str, ...] = ("site_check", "audit_summary", "ask_duct")) -> Artifact:
        manifest = {"title": "SEO audit", "app": {"kind": "react"}, "capabilities": {"tools": list(tools)}}
        row = Artifact(
            group_id=uuid.uuid4(), project_id=project.id, agent_type="duct", kind="custom-report", title="SEO audit",
            content_type="application/vnd.duct.artifact-run+json",
            meta={"manifest": manifest, "app": {"entry": "App.jsx", "files": {"App.jsx": "export default () => null"}}},
        )
        self.session.add(row)
        self.session.commit()
        self.session.refresh(row)
        return row

    def call(self, who: User, app: Artifact, today: date | None = None, **arguments):
        self.as_user = who
        arguments = {"today": (today or TODAY).isoformat(), **arguments}
        return self.client.post(f"/api/user/apps/{app.id}/call", json={"name": "site_check", "arguments": arguments})

    def checked(self, who: User, app: Artifact, today: date | None = None, **arguments) -> dict:
        body = self.call(who, app, today, **arguments).json()
        assert body["isError"] is False, body
        return body["structuredContent"]

    def refused(self, who: User, app: Artifact, today: date | None = None, **arguments) -> dict:
        body = self.call(who, app, today, **arguments).json()
        assert body["isError"] is True, body
        return body["structuredContent"]

    def audit(self, who: User, app: Artifact) -> dict | None:
        """What ``audit_summary`` answers: the stored audit in brief, or None."""
        self.as_user = who
        body = self.client.post(f"/api/user/apps/{app.id}/call", json={"name": "audit_summary", "arguments": {}}).json()
        assert body["isError"] is False, body
        assert set(body["structuredContent"]) == {"audit"}
        return body["structuredContent"]["audit"]

    def kept(self) -> list[str]:
        self.session.expire_all()
        return sorted(self.session.execute(select(AppStoreEntry.key).where(AppStoreEntry.kind == KIND_CHECK)).scalars())


@pytest.fixture
def env(monkeypatch):
    engine = make_sqlite_engine(drop_partial_indexes=True)
    # GetArtifact opens a session of its own.
    monkeypatch.setattr(db_session, "get_engine", lambda: engine)
    session = Session(engine)
    yield _Env(engine, session, monkeypatch)
    session.close()
    engine.dispose()


def _statuses(answer: dict) -> dict[str, str]:
    return {c["id"]: c["status"] for c in answer["quick_check"]["checks"]}


# -- a day is checked once ---------------------------------------------------------------


def test_the_first_check_of_the_projects_site_is_answered_in_the_shape_the_app_reads(env):
    ana = env.user("ana@solo.example")
    app = env.app(env.project(ana))
    env.serves(SOLO, description="")
    answer = env.checked(ana, app)
    assert set(answer) == {
        "status", "day", "site", "checked_at", "read_back", "passed", "total", "quick_check", "previous",
    }
    assert (answer["status"], answer["day"], answer["read_back"]) == ("checked", TODAY.isoformat(), False)
    assert answer["site"] == {"host": "solobudget.app", "url": SOLO, "own": True}
    assert (answer["passed"], answer["total"]) == (11, 12)
    # The checks are the audit's own answer, as the SEO Audit page gets it.
    assert set(answer["quick_check"]) == {"score", "band", "complete", "checks"}
    assert answer["quick_check"]["score"] == 92 and answer["quick_check"]["complete"] is True
    assert _statuses(answer)["description"] == "fail" and _statuses(answer)["sitemap"] == "pass"
    assert answer["previous"] is None and env.audit(ana, app) is None
    assert env.fetched == [SOLO] and env.held_while_reading == [False]
    assert env.kept() == [f"solobudget.app/{TODAY.isoformat()}"]
    assert env.session.execute(select(ActivityLog)).scalars().all() == [], "a check changes nothing in the project"


def test_a_site_is_fetched_once_a_day_and_read_back_for_every_member_after(env):
    ana, ben = env.user("ana@solo.example"), env.user("ben@solo.example")
    app = env.app(env.project(ana, ben))
    env.serves(SOLO)
    first = env.checked(ana, app)
    env.serves(SOLO, title="")  # the site changes; today's answer does not
    again = env.checked(ben, app)
    assert again == {**first, "read_back": True}
    assert env.fetched == [SOLO] and len(env.kept()) == 1


def test_asking_again_fetches_and_replaces_the_day(env):
    ana = env.user("ana@solo.example")
    app = env.app(env.project(ana))
    env.serves(SOLO, title="")
    assert _statuses(env.checked(ana, app))["title"] == "fail"
    env.serves(SOLO)
    fixed = env.checked(ana, app, again=True)
    assert _statuses(fixed)["title"] == "pass" and fixed["read_back"] is False
    assert env.fetched == [SOLO, SOLO] and len(env.kept()) == 1
    assert _statuses(env.checked(ana, app))["title"] == "pass", "the replaced day is what is read back"
    assert env.checked(ana, app, again="yes")["read_back"] is True, "only true asks again"


def test_two_members_checking_in_the_same_moment_are_given_one_answer(env):
    ana = env.user("ana@solo.example")
    project = env.project(ana)
    app = env.app(project)
    env.serves(SOLO)
    theirs = {"at": "2026-12-27T08:00:00+00:00", "url": SOLO, "quick_check": {"score": 50, "band": "needs_work", "complete": True, "checks": []}}

    def another_member_keeps_it_first():
        with Session(env.engine) as other:
            store_for(other, project.id, app.group_id).checks_set("solobudget.app", TODAY.isoformat(), theirs)
            other.commit()

    env.before_answer = another_member_keeps_it_first
    answer = env.checked(ana, app)
    assert answer["quick_check"]["score"] == 50 and answer["read_back"] is True and len(env.kept()) == 1


# -- what changed since last time ------------------------------------------------------------


def test_an_earlier_day_becomes_previous_with_the_checks_that_moved(env):
    ana = env.user("ana@solo.example")
    app = env.app(env.project(ana))
    env.serves(SOLO, description="", heading="")
    before = env.checked(ana, app, YESTERDAY)
    assert before["previous"] is None and before["quick_check"]["score"] == 83
    # Overnight: the description is written, and the title is cut too short.
    env.serves(SOLO, title="Solo", heading="")
    answer = env.checked(ana, app, TODAY)
    assert answer["previous"] == {
        "day": YESTERDAY.isoformat(), "score": 83, "passed": before["passed"], "score_change": 5,
        "now_passing": ["description"], "new_problems": ["title"],
    }
    assert env.checked(ana, app, TODAY)["previous"] == answer["previous"], "the same when read back"


def test_only_a_check_that_answered_on_both_days_is_compared():
    def day(**statuses) -> dict:
        return {"quick_check": {"score": 70, "checks": [{"id": k, "status": v} for k, v in statuses.items()]}}

    was = day(sitemap="pending", indexable="unknown", title="warn", speed="pass", alt="fail", share="fail")
    now = day(sitemap="pass", indexable="pass", title="fail", speed="pass", alt="warn", share="pending")
    moved = site_check._previous({"2026-12-20": was}, date(2026, 12, 27), now)
    # The sitemap was never read last time, so it did not "start passing";
    # a warning that became a failure is a new problem; a failure that became
    # a warning is still a problem and neither.
    assert (moved["now_passing"], moved["new_problems"]) == ([], ["title"])
    assert moved["passed"] == 1, "that day's own count of passes, whatever answered today"
    assert site_check._previous({"2026-12-27": was}, date(2026, 12, 27), now) is None, "today is not before today"
    long_ago = (date(2026, 12, 27) - timedelta(days=CHECKS_KEPT_DAYS + 1)).isoformat()
    assert site_check._previous({long_ago: was}, date(2026, 12, 27), now) is None, "a day past the month is not kept"


def test_a_month_of_days_is_kept_and_no_more_whatever_the_site(env):
    ana = env.user("ana@solo.example")
    app = env.app(env.project(ana))
    store = store_for(env.session, app.project_id, app.group_id)
    day = date(2026, 12, 27)
    old, edge = day - timedelta(days=CHECKS_KEPT_DAYS + 1), day - timedelta(days=CHECKS_KEPT_DAYS)
    for kept in (old, edge):
        store.checks_set("solobudget.app", kept.isoformat(), {"at": kept.isoformat()})
        store.checks_set("ledgerling.example", kept.isoformat(), {"at": kept.isoformat()})
    store.checks_set("solobudget.app", day.isoformat(), {"at": day.isoformat()})
    env.session.commit()
    assert env.kept() == [
        f"ledgerling.example/{edge.isoformat()}", f"solobudget.app/{edge.isoformat()}", f"solobudget.app/{day.isoformat()}",
    ]
    assert sorted(store.checks_get("solobudget.app")) == [edge.isoformat(), day.isoformat()]
    # A host that only starts like another is another site.
    assert store.checks_get("solobudget.ap") == {} and store.checks_get("budget.app") == {}
    # The app's own storage cannot see or name what the host keeps for it.
    assert store.kv_list() == [] and store.kv_get(f"solobudget.app/{day.isoformat()}") is None


# -- which sites are opened ------------------------------------------------------------------


def test_a_project_with_no_website_is_told_so_and_nothing_is_opened(env):
    ana = env.user("ana@solo.example")
    app = env.app(env.project(ana, url=""))
    assert env.checked(ana, app) == {"status": "no_site", "day": TODAY.isoformat()}
    assert env.checked(ana, app, url="  ") == {"status": "no_site", "day": TODAY.isoformat()}
    assert env.fetched == [] and env.kept() == []


def test_a_competitor_is_checked_at_its_homepage_kept_apart_and_reads_no_audit(env):
    ana = env.user("ana@solo.example")
    project = env.project(ana)
    app = env.app(project)
    env.serves(SOLO)
    env.serves("https://www.ledgerling.example/", picture=False)
    _store_audit(env, project, _audit(RIVAL, score=88), agent_type="insights")
    rival = env.checked(ana, app, url="www.ledgerling.example/pricing")
    assert rival["site"] == {"host": "ledgerling.example", "url": "https://www.ledgerling.example/", "own": False}
    assert _statuses(rival)["share"] == "fail" and "audit" not in rival
    assert env.audit(ana, app) is None, "a stored audit of another site is never the project's own"
    own = env.checked(ana, app)
    assert own["site"]["own"] is True and _statuses(own)["share"] == "pass"
    assert env.fetched == ["https://www.ledgerling.example/", SOLO], "the homepage, whatever page the app named"
    assert env.kept() == [f"ledgerling.example/{TODAY.isoformat()}", f"solobudget.app/{TODAY.isoformat()}"]
    assert env.checked(ana, app, url=RIVAL)["read_back"] is True
    # The project's own site named by its address is the project's own.
    assert env.checked(ana, app, url="https://www.solobudget.app/blog?x=1")["site"] == own["site"]
    assert env.fetched == ["https://www.ledgerling.example/", SOLO]


def test_a_site_the_project_does_not_name_is_refused_before_its_name_is_resolved(env):
    ana = env.user("ana@solo.example")
    app = env.app(env.project(ana))
    for address in ("https://evil.example", "https://spend-3883.ledgerling.example", "evil.example/?spend=3883"):
        said = env.refused(ana, app, url=address)
        assert said["code"] == "not_allowed" and said["reason"] in ("not_named", "not_plain"), address
    assert env.refused(ana, app, url="https://evil.example")["reason"] == "not_named"
    assert env.refused(ana, app, url="https://spend-3883.ledgerling.example")["reason"] == "not_plain"
    assert env.refused(ana, app, url=["https://ledgerling.example"])["code"] == "bad_arguments"
    assert env.refused(ana, app, url="https://")["code"] == "bad_arguments"
    assert env.resolved == [] and env.fetched == [] and env.kept() == []


@pytest.mark.parametrize("address", ["http://127.0.0.1/", "http://localhost:3000", "http://169.254.169.254/latest", "ftp://ledgerling.example"])
def test_an_address_that_is_not_public_is_refused_as_a_code(env, address):
    ana = env.user("ana@solo.example")
    # As another site, and as the project's own website.
    for app, arguments in ((env.app(env.project(ana)), {"url": address}), (env.app(env.project(ana, url=address)), {})):
        said = env.refused(ana, app, **arguments)
        assert (said["code"], said["reason"]) == ("not_allowed", "not_public")
    assert env.resolved == [] and env.fetched == [] and env.kept() == []


def test_a_public_name_that_points_at_a_private_address_is_refused_and_nothing_is_kept(env):
    ana = env.user("ana@solo.example")
    app = env.app(env.project(ana))
    env.private.add(SOLO)
    said = env.refused(ana, app)
    assert (said["code"], said["reason"]) == ("not_allowed", "not_public")
    assert env.resolved == [SOLO] and env.fetched == [] and env.kept() == []


def test_a_site_that_turns_the_reader_away_is_blocked_and_nothing_is_kept(env):
    ana = env.user("ana@solo.example")
    app = env.app(env.project(ana))
    env.pages[SOLO] = _Fetched(text="<html><title>Just a moment...</title></html>", status=403)
    assert env.checked(ana, app) == {
        "status": "blocked", "day": TODAY.isoformat(),
        "site": {"host": "solobudget.app", "url": SOLO, "own": True}, "http_status": 403,
    }
    assert env.kept() == []


def test_a_site_that_gives_no_answer_is_a_code_and_nothing_is_kept(env, monkeypatch):
    ana = env.user("ana@solo.example")
    app = env.app(env.project(ana))
    assert env.refused(ana, app)["code"] == "fetch_failed"
    env.serves(SOLO)
    env.plan_takes = 0.2
    monkeypatch.setattr(site_check, "CHECK_DEADLINE_SECONDS", 0.01)
    assert env.refused(ana, app)["code"] == "timeout"
    assert env.kept() == []


def test_checks_still_waiting_on_the_sitemap_are_pending_and_left_out_of_the_score(env, monkeypatch):
    ana = env.user("ana@solo.example")
    app = env.app(env.project(ana))
    env.serves(SOLO)
    env.plan_takes = 0.2
    monkeypatch.setattr(site_check, "PLAN_WAIT_SECONDS", 0.01)
    answer = env.checked(ana, app)
    assert (_statuses(answer)["sitemap"], _statuses(answer)["indexable"]) == ("pending", "pending")
    assert answer["quick_check"]["complete"] is False and answer["quick_check"]["score"] == 100
    assert (answer["passed"], answer["total"]) == (10, 12)
    assert len(env.kept()) == 1, "kept as it settled; asking again is how it is finished"


# -- who reaches it, and how often --------------------------------------------------------------


def test_only_a_member_and_only_an_app_that_declared_it_reaches_the_tool(env):
    ana, eve = env.user("ana@solo.example"), env.user("eve@else.example")
    project = env.project(ana)
    app, other = env.app(project), env.app(project, tools=("storage",))
    env.serves(SOLO)
    assert env.call(eve, app).status_code == 404
    assert env.refused(ana, other)["code"] == "not_declared"
    assert env.fetched == []


def test_a_member_who_turned_the_web_off_for_the_app_is_refused_before_anything_is_opened(env):
    ana, ben = env.user("ana@solo.example"), env.user("ben@solo.example")
    app = env.app(env.project(ana, ben))
    env.serves(SOLO)
    env.as_user = ana
    assert env.client.put(f"/api/user/apps/{app.id}/grants", json={"permission": "web", "allowed": False}).status_code == 200
    assert env.refused(ana, app)["code"] == "turned_off" and env.fetched == []
    assert env.checked(ben, app)["status"] == "checked", "the switch is each member's own"
    assert env.refused(ana, app)["code"] == "turned_off", "a kept day is not read for them either"


def test_the_tool_is_declared_with_a_reason_under_the_web_and_never_beside_a_members_own_tools(env):
    source = {"App.jsx": 'import { callTool } from "duct/host";\nexport default () => callTool("site_check", {});'}
    declared = {"capabilities": {"tools": ["site_check"], "reasons": {"site_check": "Checks your homepage for what search engines look for."}}}
    assert check_capabilities(declared, source) == []
    assert check_capabilities({"capabilities": {"tools": ["site_check"]}}, source) != []
    assert permission_of("site_check") == USES_WEB and "site_check" in NOT_WITH_PERSONAL
    mixed = {"capabilities": {"tools": ["mcp/openseo/keyword_volume", "site_check"]}}
    problems = check_capabilities(mixed, {}, mcp_tools=frozenset({"mcp/openseo/keyword_volume"}))
    assert any("cannot also use site_check" in p for p in problems)
    # A manifest from before the rule meets it at the call.
    ana = env.user("ana@solo.example")
    app = env.app(env.project(ana), tools=("mcp/openseo/keyword_volume", "site_check"))
    assert env.refused(ana, app)["code"] == "not_allowed" and env.fetched == []


def test_fetches_and_answers_each_have_a_limit_and_a_kept_day_costs_no_fetch(env, monkeypatch):
    ana = env.user("ana@solo.example")
    app = env.app(env.project(ana))
    env.serves(SOLO)
    env.serves("https://www.ledgerling.example/")
    monkeypatch.setattr(site_check, "_FETCHES", RateLimit(limit=1, window_seconds=3600.0))
    assert env.checked(ana, app)["read_back"] is False
    said = env.refused(ana, app, url=RIVAL)
    assert said["code"] == "rate_limited" and said["retry_after"] > 0
    assert env.refused(ana, app, again=True)["code"] == "rate_limited"
    assert env.checked(ana, app)["read_back"] is True, "read back from the store: no fetch, so no fetch limit"
    assert env.fetched == [SOLO]

    monkeypatch.setattr(site_check, "_READS", RateLimit(limit=1, window_seconds=600.0))
    assert env.checked(ana, app)["read_back"] is True
    assert env.refused(ana, app)["code"] == "rate_limited"


# -- what is counted ---------------------------------------------------------------------------


def test_every_answer_is_an_event_that_holds_no_address_and_no_word_of_the_site(env):
    ana = env.user("ana@solo.example")
    project = env.project(ana)
    app = env.app(project)
    env.serves(SOLO, description="")
    env.serves("https://www.ledgerling.example/")
    env.checked(ana, app)
    env.checked(ana, app)
    env.checked(ana, app, url=RIVAL)
    env.pages[SOLO] = _Fetched(text="", status=403)
    env.checked(ana, app, again=True)
    env.checked(ana, env.app(env.project(ana, url="")))
    env.refused(ana, app, url="https://evil.example")
    assert env.events == [
        (EVENT_SITE_CHECKED, {"app": MADE_BY_A_MEMBER, "status": "checked", "passed": 11, "total": 12, "read_back": False, "own": True}),
        (EVENT_SITE_CHECKED, {"app": MADE_BY_A_MEMBER, "status": "checked", "passed": 11, "total": 12, "read_back": True, "own": True}),
        (EVENT_SITE_CHECKED, {"app": MADE_BY_A_MEMBER, "status": "checked", "passed": 12, "total": 12, "read_back": False, "own": False}),
        (EVENT_SITE_CHECKED, {"app": MADE_BY_A_MEMBER, "status": "blocked", "passed": 0, "total": 0, "read_back": False, "own": True}),
        (EVENT_SITE_CHECKED, {"app": MADE_BY_A_MEMBER, "status": "no_site", "passed": 0, "total": 0, "read_back": False, "own": True}),
    ]
    said = json.dumps(env.events)
    for words in ("solobudget", "ledgerling", "http", TITLE, HEADING, "freelance", str(project.id)):
        assert words not in said


def test_the_shipped_app_is_named_by_its_key_in_an_event(env, monkeypatch):
    from service.app_host import shipped

    ana = env.user("ana@solo.example")
    project = env.project(ana)
    app = env.app(project)
    monkeypatch.setattr(shipped, "SHIPPED", {"seo-audit": {}})
    monkeypatch.setattr(shipped, "shipped_app_id", lambda project_id, key: app.group_id if (project_id, key) == (project.id, "seo-audit") else uuid.uuid4())
    env.serves(SOLO)
    env.checked(ana, app)
    assert env.events[-1][1]["app"] == "seo-audit"


# -- the stored full audit -----------------------------------------------------------------------


def _finding(fid: str, severity: str = "fail", **over) -> dict:
    return {
        "id": fid, "severity": severity, "title": f"Finding {fid}", "description": f"What {fid} costs you.",
        "tooltip": "In plain words.", "recommendation": f"Fix {fid}.", "impact": "medium", "effort": "medium", **over,
    }


def _category(cid: str, score: int, *findings: dict) -> dict:
    return {"id": cid, "label": cid.replace("_", " ").title(), "score": score, "tooltip": "What this area measures.", "findings": list(findings)}


def _audit(url: str = SOLO, *, score: int = 62, at: str = "2026-12-20T10:02:11+00:00", findings: tuple[str, ...] = ("thin-titles", "no-sitemap", "slow-home"),
           priorities: list[dict] | None = None) -> StructuredAuditData:
    held = [_finding(fid) for fid in findings]
    return StructuredAuditData.model_validate({
        "url": url, "generated_at": at, "overall_score": score, "score_band": "needs_work",
        "pages_crawled": 24, "total_sitemap_urls": 48, "headline": "Solo is easy to read and hard to find.",
        "key_signals": ["24 pages read", "3 things to fix", "Titles are the quick win", "a fourth nobody shows"],
        "categories": [
            _category("technical_foundation", 71, *held[1:]),
            _category("on_page_seo", 48, *held[:1], _finding("clear-headings", "pass")),
            _category("content_quality", 90),
        ],
        "top_priorities": priorities if priorities is not None else [
            {"rank": n, "title": f"Fix {fid}", "why_it_matters": f"{fid} is costing you clicks.", "severity": "fail",
             "affected_url_count": 4 * n, "category_id": "on_page_seo", "finding_id": fid}
            for n, fid in enumerate(findings, start=1)
        ],
    })


def _store_audit(env: _Env, project: Project, data: StructuredAuditData, *, agent_type: str, group: uuid.UUID | None = None,
                 version: int = 1, slug: str | None = None, stored: timedelta = timedelta(0)) -> Artifact:
    """One version of an audit report as the audit's own adapter shapes it
    (``audit_report_version``), so the row is the one both agents store."""
    report = AuditReport(url=data.url, generated_at=data.generated_at, report_mode=ReportMode.template, structured_data=data)
    spec = audit_report_version({"payload": report.model_dump(mode="json"), "version_id": version})
    row = Artifact(
        group_id=group or uuid.uuid4(), version=version, project_id=project.id, agent_type=agent_type, kind="report",
        content_type=spec.content_type, title=spec.title, slug=spec.slug_stem if slug is None else slug,
        structured_json=json.loads(json.dumps(spec.structured_json, default=str)), meta=spec.meta,
        conversation_id=uuid.uuid4(), created_at=utcnow() + stored,
    )
    env.session.add(row)
    env.session.commit()
    env.session.refresh(row)
    return row


def test_the_projects_own_site_leads_with_its_newest_stored_audit_whichever_agent_stored_it(env):
    ana = env.user("ana@solo.example")
    project = env.project(ana)
    app = env.app(project)
    env.serves(SOLO)
    # The SEO Audit screen's, a fortnight ago; then the canvas audited the site again, twice in one chat.
    first = _store_audit(env, project, _audit(score=55, at="2026-12-06T09:00:00+00:00", findings=("thin-titles", "no-sitemap", "no-https")),
                         agent_type="audit_seo", slug="seo-audit-solobudget.app", stored=timedelta(days=-21))
    again = _store_audit(env, project, _audit(score=58, at="2026-12-13T09:00:00+00:00", findings=("thin-titles", "no-sitemap", "no-https")),
                         agent_type="insights", slug="seo-audit-solobudget.app-2", stored=timedelta(days=-14))
    newest = _store_audit(env, project, _audit(), agent_type="insights", group=again.group_id, version=2,
                          slug="seo-audit-solobudget.app-2", stored=timedelta(days=-7))
    # Never this site's: another site's audit, another project's, and a brief that is no audit.
    _store_audit(env, project, _audit(RIVAL, score=88), agent_type="insights", slug="seo-audit-ledgerling.example")
    _store_audit(env, env.project(env.user("eve@else.example")), _audit(score=99), agent_type="audit_seo")
    env.session.add(Artifact(group_id=uuid.uuid4(), project_id=project.id, agent_type="insights", kind="brief", title="Brief",
                             content_type="text/markdown", meta={"url": SOLO, "overall_score": 12}))
    env.session.commit()

    audit = env.audit(ana, app)
    assert env.fetched == [], "a stored report is read from the project: nothing is opened"
    assert audit == {
        "ref": "art:seo-audit-solobudget.app-2",
        "at": "2026-12-20T10:02:11+00:00",
        "score": 62, "band": "needs_work", "headline": "Solo is easy to read and hard to find.",
        "signals": ["24 pages read", "3 things to fix", "Titles are the quick win"],
        "pages_read": 24, "pages_listed": 48, "findings": 3,
        "areas": [
            {"id": "on_page_seo", "label": "On Page Seo", "score": 48},
            {"id": "technical_foundation", "label": "Technical Foundation", "score": 71},
            {"id": "content_quality", "label": "Content Quality", "score": 90},
        ],
        "fixes": [
            {"rank": 1, "title": "Fix thin-titles", "why": "thin-titles is costing you clicks.", "impact": "medium", "effort": "medium", "pages": 4},
            {"rank": 2, "title": "Fix no-sitemap", "why": "no-sitemap is costing you clicks.", "impact": "medium", "effort": "medium", "pages": 8},
            {"rank": 3, "title": "Fix slow-home", "why": "slow-home is costing you clicks.", "impact": "medium", "effort": "medium", "pages": 12},
        ],
        # Against the version before it: one finding fixed, one new.
        "since": {"at": "2026-12-13T09:00:00+00:00", "score_change": 4, "gone": 1, "new": 1},
        "history": [{"at": "2026-12-13T09:00:00+00:00", "score": 58}, {"at": "2026-12-06T09:00:00+00:00", "score": 55}],
    }
    # The reference opens the report the summary was read from, from a chat that never held it.
    assert resolve_reference(env.session, project.id, audit["ref"]).id == newest.id
    from agents.core.artifact_tools import GET_ARTIFACT_TOOL, build_artifact_tools_lc

    get = next(t for t in build_artifact_tools_lc(project.id, conversation_id=uuid.uuid4()) if t.name == GET_ARTIFACT_TOOL)
    opened = json.loads(asyncio.run(get.ainvoke({"artifact_id": audit["ref"]})))
    assert opened["artifact_id"] == str(newest.id) and opened["structured_json"]["structured_data"]["overall_score"] == 62
    assert first.id != newest.id and env.audit(ana, app) == audit, "worked out again on every call"


def test_one_stored_audit_has_nothing_to_compare_with_and_one_with_no_slug_is_named_by_its_id(env):
    ana = env.user("ana@solo.example")
    project = env.project(ana, url="solobudget.app")
    app = env.app(project)
    env.serves("https://solobudget.app")
    row = _store_audit(env, project, _audit("https://www.solobudget.app/"), agent_type="audit_seo", slug="")
    audit = env.audit(ana, app)
    assert (audit["since"], audit["history"], audit["ref"]) == (None, [], str(row.group_id))
    assert resolve_reference(env.session, project.id, audit["ref"]).id == row.id
    # A report in a shape this version cannot read is passed over, never an error.
    row.structured_json = {"url": SOLO, "structured_data": {"overall_score": "high"}}
    env.session.add(row)
    env.session.commit()
    assert env.audit(ana, app) is None


def test_the_stored_audit_is_the_projects_and_a_member_turns_it_off_apart_from_the_web(env):
    """``site_check`` opens a public page; ``audit_summary`` reads a report the
    project holds. A member who allowed one has not allowed the other."""
    assert (permission_of("site_check"), permission_of("audit_summary")) == (USES_WEB, USES_PROJECT)
    ana = env.user("ana@solo.example")
    project = env.project(ana)
    env.serves(SOLO)
    _store_audit(env, project, _audit(), agent_type="audit_seo", slug="seo-audit-solobudget.app")
    # An app that declared only the page check is never handed the report.
    page_only = env.app(project, tools=("site_check",))
    assert "audit" not in env.checked(ana, page_only)
    env.as_user = ana
    undeclared = env.client.post(f"/api/user/apps/{page_only.id}/call", json={"name": "audit_summary", "arguments": {}}).json()
    assert undeclared["isError"] is True and undeclared["structuredContent"]["code"] == "not_declared"
    # One that declared both: her no to "your project's details" stops the report and leaves the check.
    app = env.app(project)
    assert env.audit(ana, app)["score"] == 62
    store_for(env.session, project.id, app.group_id).grant_set(ana.id, USES_PROJECT, False)
    env.session.commit()
    off = env.client.post(f"/api/user/apps/{app.id}/call", json={"name": "audit_summary", "arguments": {}}).json()
    assert off["isError"] is True and off["structuredContent"]["code"] == "turned_off"
    assert env.checked(ana, app)["status"] == "checked"


def test_what_a_page_says_about_itself_is_cut_to_size_before_it_is_kept(env):
    """A title can be as long as the page: a kept day stays a small row, and
    the count beside the words is still the real one."""
    ana = env.user("ana@solo.example")
    app = env.app(env.project(ana))
    long_title = "Solo " * 40_000
    env.serves(SOLO, title=long_title, heading="H" * 5_000)
    answer = env.checked(ana, app)
    facts = {check["id"]: check["facts"] for check in answer["quick_check"]["checks"]}
    assert len(facts["title"]["text"]) == FACT_TEXT_MAX_CHARS and facts["title"]["text"].endswith("…")
    assert facts["title"]["length"] == len(long_title.strip()), "what the check measured is untouched"
    assert len(facts["heading"]["text"]) == FACT_TEXT_MAX_CHARS
    row = env.session.execute(select(AppStoreEntry).where(AppStoreEntry.kind == KIND_CHECK)).scalars().one()
    assert row.size_bytes < CHECK_VALUE_MAX_BYTES
    assert env.checked(ana, app)["quick_check"] == answer["quick_check"], "read back as it was kept"


def test_a_day_too_large_to_keep_is_refused_before_it_is_written(env):
    ana = env.user("ana@solo.example")
    project = env.project(ana)
    app = env.app(project)
    store = store_for(env.session, project.id, app.group_id)
    with pytest.raises(StorageRefused):
        store.checks_set("solobudget.app", TODAY.isoformat(), {"quick_check": {"checks": ["x" * CHECK_VALUE_MAX_BYTES]}})
    assert env.kept() == []


def test_a_fix_is_a_priority_joined_to_its_finding_as_the_reports_first_screen_joins_them():
    data = _audit(findings=("a", "b"), priorities=[
        # Out of order, one whose finding is gone, one with no words at all, and more than five.
        {"rank": 3, "title": "", "why_it_matters": "", "severity": "warn", "affected_url_count": 2, "category_id": "on_page_seo", "finding_id": "b"},
        {"rank": 1, "title": "Write real titles", "why_it_matters": "Titles are what people click.", "severity": "fail",
         "affected_url_count": 9, "category_id": "on_page_seo", "finding_id": "a"},
        {"rank": 2, "title": "Add a sitemap", "why_it_matters": "", "severity": "fail", "category_id": "x", "finding_id": "renamed"},
        {"rank": 4, "title": "", "why_it_matters": "", "severity": "warn", "category_id": "x", "finding_id": "gone"},
        *[{"rank": n, "title": f"Later {n}", "why_it_matters": "", "severity": "warn", "category_id": "x", "finding_id": "gone"} for n in range(5, 9)],
    ])
    data.categories[1].findings[0].impact = ImpactLevel.critical
    data.categories[1].findings[0].effort = EffortLevel.low
    fixes = audit_summary(data)["fixes"]
    assert len(fixes) == MAX_FIXES and [f["rank"] for f in fixes] == [1, 2, 3, 4, 5]
    assert fixes[0] == {"rank": 1, "title": "Write real titles", "why": "Titles are what people click.", "impact": "high", "effort": "low", "pages": 9}
    assert fixes[1] == {"rank": 2, "title": "Add a sitemap", "why": "", "impact": "high", "effort": "medium", "pages": 0}
    assert fixes[2] == {"rank": 3, "title": "Finding b", "why": "What b costs you.", "impact": "medium", "effort": "medium", "pages": 2}
    assert [f["title"] for f in fixes[3:]] == ["Later 5", "Later 6"], "a priority with no words is left out before the five are counted"
    assert open_finding_ids(data) == {"a", "b"}, "what passed is not a finding to act on"
    long = _audit(priorities=[{"rank": 1, "title": "word " * 200, "why_it_matters": "", "severity": "fail", "category_id": "x", "finding_id": "x"}])
    assert len(audit_summary(long)["fixes"][0]["title"]) <= 160
