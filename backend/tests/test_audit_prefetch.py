"""The crawl that runs while the user connects a provider.

``start_prefetch`` must answer fast with the root page and keep crawling in
the background; ``take_crawl`` must hand the finished crawl to the pipeline
and nothing else — not another user's, not an expired one, not one that
failed. The HTTP layer is replaced at the module's own seams; the crawl
itself is a stub that records it was asked.

No network.
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass, field

import pytest

import agents.audit.crawl as audit_crawl
import agents.audit.prefetch as prefetch
from agents.audit.schema import CrawlPlan, CrawlResult, PageSignals
from service.crawl.fetcher import SiteUnreachableError

ROOT = "https://acme.example/"
HTML = """<html><head><title>Meal plans | Acme</title>
<meta name="description" content="Weeknight dinners, planned.">
<link rel="icon" href="/favicon.ico"></head><body><h1>Acme</h1></body></html>"""


@dataclass
class _Fetched:
    """The shape of ``service.crawl.fetcher.FetchResult``: status, not
    status_code; the hops that redirected in the chain, and the page that
    answered in ``final_url``."""

    status: int = 200
    text: str = HTML
    headers: dict = field(default_factory=dict)
    redirect_chain: list = field(default_factory=list)
    ttfb_ms: float = 120.0
    final_url: str = ROOT


class _Client:
    async def __aenter__(self):
        return self

    async def __aexit__(self, *_):
        return False


@pytest.fixture
def offline(monkeypatch):
    """Root fetch and background crawl replaced; the crawl records its calls."""
    calls: list[str] = []
    fetched = {"result": _Fetched()}

    async def public(_url):
        return None

    async def fetch(_client, url):
        return fetched["result"]

    async def crawl(url, **_kwargs):
        calls.append(url)
        await asyncio.sleep(0)  # yield once, so "still running" is observable
        return CrawlResult(
            plan=CrawlPlan(root_url=url, landing_pages=[url, url + "pricing"]),
            pages=[PageSignals(url=url, title="Meal plans | Acme"), PageSignals(url=url + "pricing", title="Pricing")],
        )

    monkeypatch.setattr(prefetch, "assert_public_url", public)
    monkeypatch.setattr(prefetch, "make_client", lambda: _Client())
    monkeypatch.setattr(prefetch, "fetch", fetch)
    monkeypatch.setattr(audit_crawl, "run_crawl", crawl)
    prefetch._entries.clear()
    return {"calls": calls, "fetched": fetched}


async def test_the_root_page_answers_immediately_and_the_crawl_continues(offline):
    entry = await prefetch.start_prefetch(ROOT, owner_id="guest-1")
    status = entry.status()

    assert status["state"] == prefetch.STATE_RUNNING
    assert status["site"]["title"] == "Meal plans | Acme"
    assert status["site"]["favicon"] == "https://acme.example/favicon.ico"
    assert status["site"]["blocked"] is False
    assert status["draft"]["fields"]["name"]["value"] == "Acme", "layer one, from the root alone"

    crawl = await prefetch.take_crawl(entry.crawl_id, owner_id="guest-1")
    assert crawl is not None and len(crawl.pages) == 2
    assert offline["calls"] == [ROOT], "the background crawl ran exactly once"
    assert entry.status()["state"] == prefetch.STATE_DONE
    assert entry.status()["pages"] == 2


async def test_a_crawl_is_only_handed_to_its_owner(offline):
    entry = await prefetch.start_prefetch(ROOT, owner_id="guest-1")
    await entry.task
    assert await prefetch.take_crawl(entry.crawl_id, owner_id="someone-else") is None
    assert prefetch.get_prefetch(entry.crawl_id, owner_id="someone-else") is None
    assert prefetch.get_prefetch(entry.crawl_id) is not None, "no owner asked → any live entry"


async def test_an_expired_crawl_is_gone(offline, monkeypatch):
    entry = await prefetch.start_prefetch(ROOT, owner_id="guest-1")
    await entry.task
    monkeypatch.setattr(prefetch, "TTL_SECONDS", 0)
    assert await prefetch.take_crawl(entry.crawl_id) is None


async def test_a_failed_crawl_is_reported_not_raised(offline, monkeypatch):
    async def broken(url, **_kwargs):
        raise RuntimeError("sitemap exploded")

    monkeypatch.setattr(audit_crawl, "run_crawl", broken)
    entry = await prefetch.start_prefetch(ROOT, owner_id="guest-1")
    await entry.task
    assert entry.status()["state"] == prefetch.STATE_FAILED
    assert "exploded" in entry.status()["error"]
    assert await prefetch.take_crawl(entry.crawl_id) is None, "the pipeline crawls for itself instead"


async def test_a_bot_wall_is_a_result_the_user_can_see(offline):
    offline["fetched"]["result"] = _Fetched(status=403, text="<html><title>Just a moment...</title></html>")
    entry = await prefetch.start_prefetch(ROOT, owner_id="guest-1")
    assert entry.status()["site"]["blocked"] is True


async def test_no_response_at_all_is_unreachable(offline):
    offline["fetched"]["result"] = _Fetched(status=0, text="", redirect_chain=[])
    with pytest.raises(SiteUnreachableError):
        await prefetch.start_prefetch(ROOT, owner_id="guest-1")


async def test_a_prefetch_the_pipeline_stopped_waiting_for_is_cancelled(offline, monkeypatch):
    """Past the wait the pipeline crawls the site itself. Left running, the
    prefetch kept fetching the same pages beside it: two crawls of one host
    at once, for a result nobody would read."""
    started = asyncio.Event()

    async def slow_crawl(url, **_kwargs):
        offline["calls"].append(url)
        started.set()
        await asyncio.sleep(60)
        raise AssertionError("the prefetch should have been cancelled")

    monkeypatch.setattr(audit_crawl, "run_crawl", slow_crawl)
    entry = await prefetch.start_prefetch(ROOT, owner_id="guest-1")
    await started.wait()

    assert await prefetch.take_crawl(entry.crawl_id, owner_id="guest-1", wait=0.01) is None
    await asyncio.sleep(0)  # let the cancellation land

    assert entry.task.cancelled() or entry.task.done()
    assert entry.status()["state"] == prefetch.STATE_FAILED
    assert await prefetch.take_crawl(entry.crawl_id, owner_id="guest-1", wait=0.01) is None


async def test_the_address_that_answered_is_the_sites_not_the_last_hop(offline):
    # http://acme.example → https://acme.example/: history holds the http hop,
    # and reading it as the site's address made a secure site look insecure.
    offline["fetched"]["result"] = _Fetched(
        redirect_chain=[{"url": "http://acme.example", "status": 301}], final_url=ROOT,
    )
    entry = await prefetch.start_prefetch("http://acme.example", owner_id="guest-1")
    assert entry.url == ROOT
    checks = {c["id"]: c for c in entry.status()["quick_check"]["checks"]}
    assert checks["https"]["status"] == "pass"
    assert checks["redirects"]["facts"] == {"hops": 1}


async def test_the_free_score_waits_for_the_plan_and_then_finishes(offline, monkeypatch):
    planned = asyncio.Event()
    release = asyncio.Event()

    async def crawl(url, on_plan=None, **_kwargs):
        plan = CrawlPlan(root_url=url, sitemap_url=url + "sitemap.xml", total_sitemap_urls=48)
        on_plan(plan, "User-agent: *\nDisallow: /admin\n")
        planned.set()
        await release.wait()
        return CrawlResult(plan=plan, pages=[PageSignals(url=url)])

    monkeypatch.setattr(audit_crawl, "run_crawl", crawl)
    entry = await prefetch.start_prefetch(ROOT, owner_id="guest-1")

    first = entry.status()["quick_check"]
    assert first["complete"] is False, "robots.txt and the sitemap are still being read"
    assert {c["id"] for c in first["checks"] if c["status"] == "pending"} == {"indexable", "sitemap"}

    await planned.wait()
    second = entry.status()["quick_check"]
    assert second["complete"] is True, "the plan is enough; the pages are not needed"
    sitemap = next(c for c in second["checks"] if c["id"] == "sitemap")
    assert sitemap == {"id": "sitemap", "group": "found", "status": "pass", "facts": {"pages": 48}}
    release.set()
    await entry.task


async def test_a_site_that_turned_the_crawler_away_gets_no_score(offline):
    offline["fetched"]["result"] = _Fetched(status=403, text="<html><title>Just a moment...</title></html>")
    entry = await prefetch.start_prefetch(ROOT, owner_id="guest-1")
    assert entry.status()["quick_check"] is None


# -- the free score in one answer, for a caller nobody polls ------------------------


async def test_the_score_in_one_answer_reads_the_root_and_the_plan_and_no_other_page(offline, monkeypatch):
    planned: list[tuple[str, bool]] = []

    async def plan(_client, root_url, *, light=False, **_kwargs):
        planned.append((root_url, light))
        return CrawlPlan(root_url=root_url, sitemap_url=root_url + "sitemap.xml", total_sitemap_urls=48), "User-agent: *\nDisallow: /\n", ""

    monkeypatch.setattr(audit_crawl, "read_plan", plan)
    root, score = await prefetch.score_once(ROOT, plan_wait=1.0)
    assert root.title == "Meal plans | Acme" and score["complete"] is True
    found = {c["id"]: c for c in score["checks"]}
    assert found["sitemap"]["facts"] == {"pages": 48}
    assert (found["indexable"]["status"], found["indexable"]["facts"]) == ("fail", {"reason": "robots"}), "robots.txt is read too"
    assert planned == [(ROOT, True)] and offline["calls"] == [], "no crawl is started"
    assert prefetch._entries == {}, "and no entry is kept for a poll that will never come"


async def test_the_score_in_one_answer_stops_waiting_for_a_slow_plan_and_says_what_is_pending(offline, monkeypatch):
    async def slow(_client, _root_url, **_kwargs):
        await asyncio.sleep(1.0)

    monkeypatch.setattr(audit_crawl, "read_plan", slow)
    _root, score = await prefetch.score_once(ROOT, plan_wait=0.01)
    assert score["complete"] is False
    assert {c["id"] for c in score["checks"] if c["status"] == "pending"} == {"indexable", "sitemap"}

    async def broken(_client, _root_url, **_kwargs):
        raise RuntimeError("sitemap exploded")

    monkeypatch.setattr(audit_crawl, "read_plan", broken)
    _root, score = await prefetch.score_once(ROOT, plan_wait=1.0)
    assert {c["id"] for c in score["checks"] if c["status"] == "unknown"} == {"indexable", "sitemap"}
    assert score["complete"] is True, "nothing is waiting: the plan failed, and the page says so"


async def test_the_score_in_one_answer_is_none_for_a_site_that_turned_us_away_and_reads_no_plan(offline, monkeypatch):
    async def never(*_args, **_kwargs):
        raise AssertionError("a bot wall's sitemap is nobody's question")

    monkeypatch.setattr(audit_crawl, "read_plan", never)
    offline["fetched"]["result"] = _Fetched(status=403, text="<html><title>Just a moment...</title></html>")
    root, score = await prefetch.score_once(ROOT, plan_wait=1.0)
    assert (root.http_status, score) == (403, None)
    offline["fetched"]["result"] = _Fetched(status=0, text="")
    with pytest.raises(SiteUnreachableError):
        await prefetch.score_once(ROOT, plan_wait=1.0)
