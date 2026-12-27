"""The site audit on the canvas: the SEO audit's own crawl, evidence check,
scoring and stored report, run by the canvas agent as a skill
(agents/audit/v1/canvas.py). The loop is real, the model is a fake, and the
site is served at the seams the audit's own crawl tests use."""

from __future__ import annotations

import json
import uuid

import pytest
from langchain_core.messages import AIMessage, HumanMessage
from sqlmodel import Session, select

import agents.audit.crawl as crawl_module
import agents.audit.v1.tools as audit_tools
import service.artifact_store as store
from agents.audit.schema import CrawlPlan
from agents.audit.v1.canvas import AUDIT_WEB_TOOLS, CRAWL_SITE_TOOL, restore_audit
from agents.core.activity import ACTIVITY_TOOLS, ActivityKind
from agents.core.deferred_tools import LOAD_TOOLS
from agents.core.events import AgentEvent, StepStatus
from agents.core.web_reach import REFUSED, REFUSED_CARRIES
from agents.insights.v1.runner import AutonomousInsightsRunner
from agents.models import ModelName, Provider
from agents.registry import AgentType
from agents.skills import SITE_AUDIT, builtin_skills
from models.artifact import Artifact
from service.crawl.fetcher import FetchResult
from tests.fakes import RecordingFake
from tests.test_skills import _call, _chat
from tests.test_skills import world as world  # noqa: PLC0414 — the fixture

ROOT = "https://kestrel.studio"
PRICING, POST = f"{ROOT}/pricing", f"{ROOT}/blog/tax"
LOAD = _call(LOAD_TOOLS, sets=[SITE_AUDIT])

# Three pages: a home page with everything, a pricing page with no title, and
# a post. So "no title on /pricing" is true of this site and "no H1 on the
# home page" is not.
PAGES = {
    ROOT: (
        "<html><head><title>Kestrel Studio, booking for small studios</title>"
        '<meta name="description" content="Booking software."></head>'
        '<body><h1>Booking for studios</h1><a href="/pricing">Pricing</a></body></html>'
    ),
    PRICING: "<html><head></head><body><h1>Pricing</h1><p>Two plans.</p></body></html>",
    POST: "<html><head><title>How a studio sets tax aside each month</title></head><body><h1>Tax</h1></body></html>",
}


@pytest.fixture(autouse=True)
def no_findings_pass(monkeypatch):
    """A stored version starts a pass that files its findings in memory, on
    whatever key the person has (tests/test_report_findings.py). Not what is
    tested here, and a developer's own key must not start one."""
    async def nothing(*_args, **_kwargs) -> int:
        return 0

    monkeypatch.setattr(store, "extract_artifact_findings", nothing)


@pytest.fixture
def site(monkeypatch):
    """The audit's crawl, with its three HTTP seams answered from ``PAGES``.
    Returns every address a page fetch was asked for."""
    asked: list[str] = []

    async def plan(_client, root_url, **_kwargs):
        return CrawlPlan(
            root_url=root_url, sitemap_url=f"{root_url}/sitemap.xml",
            landing_pages=[root_url, PRICING], blog_posts=[POST], total_sitemap_urls=3,
        )

    async def text(_client, _url):
        return "", 404

    async def page(_client, url):
        asked.append(url)
        return FetchResult(text=PAGES.get(url, ""), status=200 if url in PAGES else 0)

    monkeypatch.setattr(crawl_module, "fetch_crawl_plan", plan)
    monkeypatch.setattr(crawl_module, "fetch_text", text)
    monkeypatch.setattr(crawl_module, "fetch", page)
    monkeypatch.setattr(audit_tools, "fetch", page)
    return asked


async def _audit(world, chat, emitted, *answers, said: str = f"Audit {ROOT} for me.", **build):
    """One turn of the canvas agent, as ``test_skills._run`` runs one, with
    the person's own words: which site they name decides what may be opened."""
    llm = RecordingFake(responses=[*answers, AIMessage(content="Done.")])
    runner = AutonomousInsightsRunner(
        api_key="unused-no-network", provider=Provider.ANTHROPIC, model=ModelName.CLAUDE_SONNET, canvas=True)
    agent = runner.build_agent(
        llm=llm, session=chat, session_id=chat.session_id, emit=emitted, project_id=world["project"],
        user_id=world["owner"].id, conversation_id=world["conversation"], remember=False, **build,
    )
    out = await agent.ainvoke(
        {"messages": [HumanMessage(content=said)]},
        config={"configurable": {"thread_id": f"audit-{uuid.uuid4()}"}},
    )
    return out["messages"], [{t["function"]["name"] for t in r["tools"]} for r in llm.requests], llm


def _answers(messages, tool: str) -> list[str]:
    return [str(m.content) for m in messages if m.type == "tool" and m.name == tool]


def _finding(fid: str, check: str, url: str) -> dict:
    return {
        "id": fid, "severity": "fail", "check": check, "title": fid.replace("-", " "),
        "description": "What is happening.", "tooltip": "Why it matters.",
        "affected_urls": [{"url": url, "issue_value": "missing"}], "recommendation": "Add it.",
    }


# One true finding and one the crawl contradicts, under a score nobody computed.
TRUE, FALSE = _finding("title-missing", "title_missing", PRICING), _finding("h1-missing", "h1_missing", ROOT)
CLAIMED = {"overall_score": 99, "score_band": "healthy", "pages_crawled": 40, "total_sitemap_urls": 400}
SIGNALS = ["One page has no title", "Three pages read", "The home page is in good shape"]


def _category(*findings: dict) -> dict:
    return {"id": "on_page_seo", "label": "On-page", "score": 99, "tooltip": "t", "findings": list(findings)}


BUILD = (
    _call("StartAuditReport", **CLAIMED, headline="One title to add, then this site is ready to grow", key_signals=SIGNALS),
    _call("AddAuditCategory", **_category(TRUE, FALSE)),
    _call("FinalizeAuditReport", top_priorities=[], wins=["A clear home page"], roadmap=[], key_signals=SIGNALS),
)


def _whole(*findings: dict) -> dict:
    """A report sent in one piece, as a revision is."""
    return {**CLAIMED, "url": ROOT, "generated_at": "2031-10-01T00:00:00+00:00", "key_signals": SIGNALS,
            "headline": "Still one title to add", "categories": [_category(*findings)]}


def _stored(world) -> list[Artifact]:
    with Session(world["engine"]) as db:
        return list(db.exec(select(Artifact).order_by(Artifact.created_at, Artifact.version)).all())


def _row(url: str, answer: str) -> dict:
    """The crawl's row in the chat once it returned ``answer``: what
    ``activity_hooks`` emits for it, from the allowlist's own mapper."""
    _start, finish = ACTIVITY_TOOLS[CRAWL_SITE_TOOL]
    return finish({"url": url}, answer, False)


# -- a skill, and nothing before it is loaded ---------------------------------


async def test_the_audit_is_a_skill_whose_tools_wait_for_it(world, emitted, site):
    messages, tools, llm = await _audit(world, _chat(world), emitted, LOAD)

    mine = set(builtin_skills()[SITE_AUDIT].tools)
    assert CRAWL_SITE_TOOL in mine and not mine & tools[0] and mine <= tools[1]
    # Listed for the canvas agent to pick up, by name.
    assert f"`{SITE_AUDIT}`" in str(llm.requests[0]["messages"][0].content)
    [loaded] = _answers(messages, LOAD_TOOLS)
    assert loaded.count(f'<skill name="{SITE_AUDIT}">') == 1
    # Loading it reads nothing: the crawl is a call of its own.
    assert site == [] and _stored(world) == []


async def test_a_skill_brings_no_way_to_ask_and_an_unattended_run_has_none_of_it(world, emitted, site):
    """A scheduled run never blocks on a person, so nothing here may add a question."""
    mine = set(builtin_skills()[SITE_AUDIT].tools)
    assert "AskUserQuestion" not in mine and "RequestConnection" not in mine
    _, tools, _ = await _audit(world, _chat(world), emitted, interactive=False)
    assert not (mine | {LOAD_TOOLS, "AskUserQuestion"}) & tools[0]


def test_the_crawl_has_a_row_and_the_thread_is_heard_before_it_opens_anything():
    assert CRAWL_SITE_TOOL in ACTIVITY_TOOLS and ACTIVITY_TOOLS[CRAWL_SITE_TOOL][0]({})["kind"] == ActivityKind.WEB_FETCH
    assert set(AUDIT_WEB_TOOLS) == {CRAWL_SITE_TOOL, audit_tools.FETCH_PAGES_TOOL} <= set(builtin_skills()[SITE_AUDIT].tools)


# -- the crawl ------------------------------------------------------------------


@pytest.mark.parametrize("address", ["http://127.0.0.1:8002", "http://169.254.169.254/latest/meta-data", "http://localhost"])
async def test_a_private_address_is_refused_in_words_the_agent_can_read(world, emitted, site, address):
    chat = _chat(world)
    messages, _, _ = await _audit(
        world, chat, emitted, LOAD, _call(CRAWL_SITE_TOOL, url=address), said=f"Audit {address} for me.")

    [answer] = _answers(messages, CRAWL_SITE_TOOL)
    assert json.loads(answer)["status"] == "error"
    assert site == [] and not chat.audit.site
    assert _row(address, answer)["status"] == StepStatus.ERROR


async def test_a_site_nobody_named_is_not_crawled(world, emitted, site):
    """The canvas agent holds the person's accounts, so the crawl opens what
    the chat may open and nothing else (agents/core/web_reach.py)."""
    messages, _, _ = await _audit(
        world, _chat(world), emitted, LOAD, _call(CRAWL_SITE_TOOL, url="https://elsewhere.example"),
        said="Audit my site.")
    assert json.loads(_answers(messages, CRAWL_SITE_TOOL)[0]) == {"status": "error", "message": REFUSED}
    assert site == []


async def test_the_crawl_is_the_audits_own_and_reads_the_site(world, emitted, site):
    chat = _chat(world)
    messages, _, _ = await _audit(world, chat, emitted, LOAD, _call(CRAWL_SITE_TOOL, url="kestrel.studio"))

    assert sorted(site) == sorted(PAGES)
    [read] = _answers(messages, CRAWL_SITE_TOOL)
    # The audit's own reading of a crawl: every page, then what Duct measured.
    assert all(f'<page url="{url}"' in read for url in PAGES)
    assert read.index("</crawl_data>") < read.index("<measured>") and f"title_missing (no title): 1 of 3 pages: {PRICING}" in read
    assert {p.url for p in chat.audit.crawl.pages} == set(PAGES)

    done = _row("kestrel.studio", read)
    assert (done["status"], done["kind"], done["title"]) == (StepStatus.SUCCESS, ActivityKind.WEB_FETCH, "kestrel.studio")
    assert done["meta"] == {"urls": list(PAGES), "count": 3, "failed": 0}


async def test_a_page_of_someone_elses_site_opens_only_as_a_plain_address(world, emitted, site):
    """The site is one the person named, not their own: an address the agent
    writes for it may carry nothing out."""
    messages, _, _ = await _audit(
        world, _chat(world), emitted, LOAD, _call(CRAWL_SITE_TOOL, url=ROOT),
        _call(audit_tools.FETCH_PAGES_TOOL, urls=[f"{PRICING}?spend=3883", PRICING]),
    )
    fetched = json.loads(_answers(messages, audit_tools.FETCH_PAGES_TOOL)[0])
    assert fetched["errors"] == [f"{PRICING}?spend=3883: {REFUSED_CARRIES}"]
    assert [p["url"] for p in fetched["pages"]] == [PRICING] and site.count(PRICING) == 2


async def test_no_page_is_fetched_and_nothing_published_before_a_site_is_known(world, emitted, site):
    messages, _, _ = await _audit(
        world, _chat(world), emitted, LOAD, _call(audit_tools.FETCH_PAGES_TOOL, urls=[PRICING]),
        _call("SubmitAuditReport", **_whole(TRUE)),
    )
    assert json.loads(_answers(messages, audit_tools.FETCH_PAGES_TOOL)[0])["pages"] == []
    assert json.loads(_answers(messages, "SubmitAuditReport")[0])["status"] == "error"
    assert site == [] and _stored(world) == []


# -- the report -----------------------------------------------------------------


async def test_a_report_is_held_to_the_crawl_scored_by_duct_and_put_on_the_board(world, emitted, site):
    chat = _chat(world)
    messages, _, _ = await _audit(world, chat, emitted, LOAD, _call(CRAWL_SITE_TOOL, url=ROOT), *BUILD)

    added = json.loads(_answers(messages, "AddAuditCategory")[0])
    assert list(added["taken_out"]) == ["h1-missing"]
    published = json.loads(_answers(messages, "FinalizeAuditReport")[0])

    [row] = _stored(world)
    # The audit's own stored report, on this chat: what the app draws as site health.
    assert (row.kind, row.content_type, row.version) == (store.AUDIT_REPORT_KIND, store.DUCT_REPORT_JSON, 1)
    assert (row.agent_type, row.conversation_id, row.project_id) == (AgentType.INSIGHTS, world["conversation"], world["project"])
    assert row.meta["url"] == ROOT and row.structured_json["report_mode"] == "template"
    report = row.structured_json["structured_data"]
    [category] = report["categories"]
    assert [f["id"] for f in category["findings"]] == ["title-missing"]
    # One FAIL on-page costs 20: Duct's arithmetic and the crawl's counts, never the model's.
    assert (category["score"], category["fail_count"], report["overall_score"], report["score_band"]) == (80, 1, 80, "good")
    assert (report["pages_crawled"], report["total_sitemap_urls"], report["total_issues"]) == (3, 3, 1)
    assert report["crawl_summary"]["pages_missing_title"] == 1

    # The agent is told which frame it became, and the chat hears its card.
    assert published["status"] == "received" and published["stored"]["artifact_id"] == str(row.id)
    assert published["link"] == store.frame_link(row.title, row.group_id)
    cards = [e["artifact"] for e in emitted.events if e.get("event") == AgentEvent.ARTIFACT_UPDATED]
    assert [(c["group_id"], c["kind"], c["version"]) for c in cards] == [(str(row.group_id), store.AUDIT_REPORT_KIND, 1)]
    # Never as a version on the chat's stream: there that is a brief.
    assert not [e for e in emitted.events if e.get("event") == AgentEvent.ARTIFACT_VERSION]

    with Session(world["engine"]) as db:
        board = store.board_block(db, world["conversation"])
    assert f"- [{row.group_id}] report · {row.title} · v1: One title to add" in board


async def test_a_revision_is_held_to_the_same_checks_and_is_the_next_version(world, emitted, site):
    chat = _chat(world)
    messages, _, _ = await _audit(
        world, chat, emitted, LOAD, _call(CRAWL_SITE_TOOL, url=ROOT), *BUILD,
        _call("SubmitAuditReport", **_whole(TRUE, FALSE)),
    )
    revised = json.loads(_answers(messages, "SubmitAuditReport")[0])
    assert list(revised["taken_out"]) == ["h1-missing"] and revised["version_id"] == 2

    first, second = _stored(world)
    assert second.group_id == first.group_id and (first.version, second.version) == (1, 2)
    report = second.structured_json["structured_data"]
    assert report["overall_score"] == 80 and [f["id"] for f in report["categories"][0]["findings"]] == ["title-missing"]
    with Session(world["engine"]) as db:
        board = store.board_block(db, world["conversation"])
    assert board.count(str(first.group_id)) == 1 and "· v2" in board


async def test_a_reopened_chat_changes_the_report_it_holds_and_a_new_crawl_continues_it(world, emitted, site):
    await _audit(world, _chat(world), emitted, LOAD, _call(CRAWL_SITE_TOOL, url=ROOT), *BUILD)
    [first] = _stored(world)

    # Reopened: no crawl, as on the audit's own resume, and the report read back.
    again = _chat(world)
    _, _, _ = await _audit(world, again, emitted)
    await restore_audit(again)
    assert again.audit.site == ROOT and [v.version_id for v in again.audit.report_versions] == [1]
    await _audit(world, again, emitted, LOAD, _call("SubmitAuditReport", **_whole(TRUE)))

    # And a chat that crawls the site again finds the same frame.
    messages, _, _ = await _audit(world, _chat(world), emitted, LOAD, _call(CRAWL_SITE_TOOL, url=ROOT), *BUILD)
    assert "version 2" in _answers(messages, CRAWL_SITE_TOOL)[0]

    rows = _stored(world)
    assert {r.group_id for r in rows} == {first.group_id} and [r.version for r in rows] == [1, 2, 3]


async def test_a_report_that_could_not_be_saved_is_said_and_is_no_version(world, emitted, site, monkeypatch):
    def broken(**_kwargs):
        raise RuntimeError("the database went away")

    monkeypatch.setattr(store, "persist_artifact_version", broken)
    chat = _chat(world)
    messages, _, _ = await _audit(world, chat, emitted, LOAD, _call(CRAWL_SITE_TOOL, url=ROOT), *BUILD)

    assert json.loads(_answers(messages, "FinalizeAuditReport")[0])["status"] == "error"
    assert chat.audit.report_versions == [] and _stored(world) == []
    assert not [e for e in emitted.events if e.get("event") == AgentEvent.ARTIFACT_UPDATED]
