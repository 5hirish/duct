"""A finding the crawl contradicts never reaches a report.

The case behind it: an audit of getduct.ai on 2026-12-11 reported four
problems, all false, and told its reader to spend an evening on one of them.
"""

from __future__ import annotations

import json
import re

import pytest

from agents.audit.evidence import (
    PAGE_CHECKS,
    RETIRED,
    SITE_CHECKS,
    checks_block,
    hold_to_crawl,
    llms_txt_answers_questions,
    measured_subject,
)
from agents.audit.schema import (
    AuditCategory,
    AuditFinding,
    Check,
    CrawlPlan,
    CrawlResult,
    PageSignals,
    Severity,
)
from agents.audit.v1.tools import build_audit_tools

ROOT = "https://acme.test"
GOOD, BAD = f"{ROOT}/blog/good", f"{ROOT}/blog/bad"


def _page(url: str, **over) -> PageSignals:
    return PageSignals(**{
        "url": url, "title": "A title of a sensible length " + url[-6:], "meta_description": "d", "h1s": ["h"],
        "word_count_approx": 900, "has_qa_section": True, "author_visible": True, "og_image": "x",
        "has_schema_org": True, "hreflang_langs": ["en"], **over,
    })


def _crawl(total: int = 3, **over) -> CrawlResult:
    return CrawlResult(**{
        "plan": CrawlPlan(root_url=ROOT, sitemap_url=f"{ROOT}/sitemap.xml", total_sitemap_urls=total),
        "llms_txt": "# Acme\n" + "x" * 5_000 + "\n## Frequently asked questions\n",
        "pages": [
            _page(ROOT, page_type="landing_page", internal_links=[f"{GOOD}/"]),
            _page(GOOD, page_type="blog_post"),
            _page(BAD, page_type="blog_post", author_visible=False, images_missing_alt=2),
        ],
        **over,
    })


def _finding(check: Check, *urls: str, fid: str = "f", severity: Severity = Severity.warn, title: str = "t") -> AuditFinding:
    return AuditFinding(
        id=fid, severity=severity, check=check, title=title, description="d", tooltip="t",
        affected_urls=[{"url": u, "issue_value": "missing"} for u in urls],
    )


def _category(*findings: AuditFinding) -> AuditCategory:
    return AuditCategory(id="on_page_seo", label="On-page", score=0, tooltip="t", findings=list(findings))


def _held(finding: AuditFinding, crawl: CrawlResult) -> tuple[dict, list[str]]:
    category = _category(finding)
    out = hold_to_crawl([category], crawl)
    return out, [u.url for f in category.findings for u in f.affected_urls]


def test_every_check_has_an_answer():
    """A check with no entry would raise in the middle of someone's audit."""
    answered = {*PAGE_CHECKS, *SITE_CHECKS, *RETIRED, Check.TITLE_DUPLICATE, Check.PAGE_UNLINKED, Check.OTHER}
    assert answered == set(Check)
    lines = re.findall(r"(?m)^- (\w+)", checks_block(_crawl()))
    assert sorted(lines) == sorted(c for c in Check if c is not Check.OTHER)


def test_a_finding_keeps_only_the_pages_that_have_the_problem():
    out, urls = _held(_finding(Check.AUTHOR_MISSING, GOOD, f"{BAD}/"), _crawl())
    assert out == {}
    assert urls == [f"{BAD}/"], "the same page with a trailing slash is the same page"


@pytest.mark.parametrize("finding", [
    _finding(Check.AUTHOR_MISSING, GOOD),
    _finding(Check.ALT_MISSING, ROOT),
    _finding(Check.LLMS_TXT_NO_QUESTIONS, ROOT, severity=Severity.opportunity),
    _finding(Check.FAQ_MARKUP, BAD, severity=Severity.opportunity),
    _finding(Check.H1_MISSING),
    _finding(Check.NOINDEX, f"{ROOT}/never-read"),
])
def test_what_the_crawl_contradicts_comes_out_with_the_reason(finding):
    out, _ = _held(finding, _crawl())
    assert out["f"]


def test_strengths_and_judgements_are_the_models_own():
    crawl = _crawl()
    assert _held(_finding(Check.AUTHOR_MISSING, GOOD, severity=Severity.pass_), crawl)[0] == {}
    assert _held(_finding(Check.OTHER, GOOD), crawl)[0] == {}


def test_a_page_is_unlinked_only_when_the_whole_site_was_read():
    partly, _ = _held(_finding(Check.PAGE_UNLINKED, BAD), _crawl(total=200))
    assert "not read" in partly["f"]
    wholly, urls = _held(_finding(Check.PAGE_UNLINKED, BAD, GOOD), _crawl(total=3))
    assert (wholly, urls) == ({}, [BAD])


def test_a_resumed_chat_is_held_to_the_pages_it_fetched_and_no_others():
    """It has no crawl: what the stored report says of other pages stands."""
    stub = CrawlResult(plan=CrawlPlan(root_url=ROOT), fetched=[_page(GOOD, page_type="blog_post")])
    assert _held(_finding(Check.AUTHOR_MISSING, GOOD), stub)[0]
    assert _held(_finding(Check.AUTHOR_MISSING, GOOD, BAD), stub) == ({}, [BAD])
    assert _held(_finding(Check.LLMS_TXT_MISSING), stub)[0] == {}


def test_a_page_fetched_again_replaces_what_the_crawl_read():
    crawl = _crawl()
    crawl.fetched.append(_page(BAD, page_type="blog_post"))
    assert _held(_finding(Check.ALT_MISSING, BAD), crawl)[0]


@pytest.mark.parametrize(("text", "found"), [
    ("# A\n## FAQ\n- **Is it free?** Yes", True),
    ("# A\n**What is it?**\nx\n**Who is it for?**\ny", True),
    ("# A\nIt answers questions such as \"why did signups drop?\"\n## Pages", False),
])
def test_questions_in_llms_txt_are_read_off_its_headings(text, found):
    assert llms_txt_answers_questions(text) is found


def test_an_unchecked_finding_about_a_measured_subject_is_noticed():
    assert Check.ALT_MISSING in measured_subject(_finding(Check.OTHER, title="Falta el alt text"))
    assert measured_subject(_finding(Check.OTHER, title="The headline promises two things")) == ""


# -- through the tools ------------------------------------------------------

HEADER = {
    "overall_score": 90, "score_band": "healthy", "pages_crawled": 3, "total_sitemap_urls": 3,
    "headline": "Sign your posts", "key_signals": ["Add bylines"],
}


async def _call(tools, name: str, **kwargs) -> dict:
    return json.loads(await next(t for t in tools if t.name == name).ainvoke(kwargs))


def _priority(fid: str) -> dict:
    return {"rank": 1, "title": "x", "why_it_matters": "y", "severity": "warn", "category_id": "on_page_seo", "finding_id": fid}


async def _report_with_a_false_finding(crawl) -> tuple[list, list[dict], dict]:
    sent: list[dict] = []

    async def submit(payload: dict) -> dict:
        sent.append(payload)
        return {"status": "received"}

    tools = build_audit_tools(crawl, report_mode="template", on_submit_report=submit)
    await _call(tools, "StartAuditReport", **HEADER)
    added = await _call(tools, "AddAuditCategory", **_category(
        _finding(Check.AUTHOR_MISSING, GOOD, fid="bylines"), _finding(Check.ALT_MISSING, BAD, fid="alt"),
    ).model_dump(mode="json"))
    return tools, sent, added


async def test_the_model_hears_what_came_out_and_rewords_the_rest():
    """The header was written before the finding was held to anything."""
    tools, sent, added = await _report_with_a_false_finding(_crawl())
    assert list(added["taken_out"]) == ["bylines"]

    first = await _call(tools, "FinalizeAuditReport", top_priorities=[_priority("bylines")], wins=[], roadmap=[])
    assert first["status"] == "error" and not sent

    await _call(tools, "FinalizeAuditReport", top_priorities=[_priority("alt")], wins=[], roadmap=[],
                headline="Describe two pictures", key_signals=["Two pictures need words"])
    report = sent[0]
    assert report["headline"] == "Describe two pictures"
    assert report["key_signals"] == ["Two pictures need words"]
    assert [f["id"] for c in report["categories"] for f in c["findings"]] == ["alt"]


async def test_a_model_that_will_not_reword_still_cannot_publish_the_priority():
    tools, sent, _ = await _report_with_a_false_finding(_crawl())
    for _ in range(2):
        await _call(tools, "FinalizeAuditReport", top_priorities=[_priority("bylines"), _priority("alt")], wins=[], roadmap=[])
    assert [p["finding_id"] if isinstance(p, dict) else p.finding_id for p in sent[0]["top_priorities"]] == ["alt"]


async def test_a_finding_that_names_no_check_is_sent_back_once():
    tools = build_audit_tools(_crawl(), report_mode="template")
    await _call(tools, "StartAuditReport", **HEADER)
    loose = _category(_finding(Check.OTHER, BAD, fid="alt", title="Alt text is missing")).model_dump(mode="json")
    first = await _call(tools, "AddAuditCategory", **loose)
    assert Check.ALT_MISSING in first["not_added"]["alt"]
    again = await _call(tools, "AddAuditCategory", **loose)
    assert "not_added" not in again
    assert again["categories_so_far"] == 1, "sent again, a category replaces itself"


async def test_a_finding_corrected_and_sent_again_keeps_its_priority():
    tools, sent, _ = await _report_with_a_false_finding(_crawl())
    await _call(tools, "AddAuditCategory", **_category(
        _finding(Check.AUTHOR_MISSING, BAD, fid="bylines"),
    ).model_dump(mode="json"))
    await _call(tools, "FinalizeAuditReport", top_priorities=[_priority("bylines")], wins=[], roadmap=[])
    assert len(sent) == 1 and len(sent[0]["top_priorities"]) == 1


async def test_a_finding_sent_back_and_dropped_cannot_be_a_priority():
    sent: list[dict] = []

    async def submit(payload: dict) -> dict:
        sent.append(payload)
        return {"status": "received"}

    tools = build_audit_tools(_crawl(), report_mode="template", on_submit_report=submit)
    await _call(tools, "StartAuditReport", **HEADER)
    await _call(tools, "AddAuditCategory", **_category(
        _finding(Check.OTHER, GOOD, fid="alt", title="Alt text is missing"),
    ).model_dump(mode="json"))
    for _ in range(2):
        await _call(tools, "FinalizeAuditReport", top_priorities=[_priority("alt")], wins=[], roadmap=[])
    assert sent[0]["top_priorities"] == []
