"""The SEO page's free score: twelve checks off what the prefetch read.

Pure function, no network. Each test names the rule a reader would notice
broken: a check graded on facts it has not seen, a score that counts a
check still waiting, a robots.txt rule misread.
"""

from __future__ import annotations

from agents.audit.quick_check import DESCRIPTION_MAX, TITLE_MAX, Status, _blocks_everyone, quick_check
from agents.audit.schema import CrawlPlan, PageSignals

URL = "https://acme.example/"


def healthy(**overrides) -> PageSignals:
    page = PageSignals(
        url=URL,
        title="Meal plans for busy weeknights | Acme",
        meta_description=(
            "Weeknight dinners planned in five minutes, with a shopping list that sorts "
            "itself by aisle and recipes your kids will actually eat."
        ),
        h1s=["Dinner, planned"],
        has_schema_org=True,
        schema_types=["Organization"],
        og_image="https://acme.example/og.png",
        image_count=4,
        word_count_approx=900,
        ttfb_ms=240.0,
    )
    return page.model_copy(update=overrides)


PLAN = CrawlPlan(root_url=URL, sitemap_url=URL + "sitemap.xml", total_sitemap_urls=48)


def statuses(result) -> dict[str, str]:
    return {c["id"]: c["status"] for c in result["checks"]}


def test_a_healthy_homepage_scores_full_marks():
    result = quick_check(healthy(), final_url=URL, plan=PLAN, robots_txt="")
    assert set(statuses(result).values()) == {"pass"}
    assert len(result["checks"]) == 12
    assert result["score"] == 100 and result["band"] == "healthy" and result["complete"]


def test_checks_come_in_the_order_the_page_asks_its_four_questions():
    groups = [c["group"] for c in quick_check(healthy(), final_url=URL, plan=PLAN)["checks"]]
    assert groups == ["found"] * 4 + ["understood"] * 4 + ["fast"] * 2 + ["shared"] * 2


def test_a_check_still_waiting_on_the_crawl_is_left_out_of_the_score():
    result = quick_check(healthy(meta_description=""), final_url=URL)
    assert statuses(result)["sitemap"] == "pending" and statuses(result)["indexable"] == "pending"
    assert result["complete"] is False
    # Nine of ten answered checks pass; the missing snippet fails.
    assert result["score"] == 90


def test_a_crawl_that_failed_turns_waiting_into_unknown_not_into_a_pass():
    result = quick_check(healthy(), final_url=URL, crawl_failed=True)
    assert statuses(result)["sitemap"] == "unknown"
    assert result["complete"] is True and result["score"] == 100


def test_noindex_fails_without_waiting_for_robots_txt():
    result = quick_check(healthy(is_noindex=True), final_url=URL)
    indexable = next(c for c in result["checks"] if c["id"] == "indexable")
    assert indexable["status"] == "fail" and indexable["facts"] == {"reason": "noindex"}


def test_the_score_counts_a_warning_as_half():
    # Twelve checks: two warnings, one failure.
    page = healthy(h1s=["One", "Two"], has_schema_org=False, schema_types=[], og_image="", og_title="")
    result = quick_check(page, final_url=URL, plan=PLAN)
    assert statuses(result)["heading"] == "warn"
    assert statuses(result)["structured"] == "warn"
    assert statuses(result)["share"] == "fail"
    assert result["score"] == round(100 * 10 / 12)


def test_facts_carry_what_the_page_words():
    page = healthy(title="Acme", images_missing_alt=3, ttfb_ms=2100.0)
    checks = {c["id"]: c for c in quick_check(page, final_url="http://acme.example/", plan=PLAN)["checks"]}
    assert checks["title"] == {"id": "title", "group": "understood", "status": "warn", "facts": {"text": "Acme", "length": 4, "bound": "short"}}
    assert checks["alt"]["status"] == "fail" and checks["alt"]["facts"] == {"images": 4, "missing": 3}
    assert checks["speed"]["status"] == Status.FAIL and checks["speed"]["facts"] == {"ms": 2100}
    assert checks["https"]["status"] == "fail"


def test_no_sitemap_is_a_warning_with_no_pages():
    result = quick_check(healthy(), final_url=URL, plan=CrawlPlan(root_url=URL))
    sitemap = next(c for c in result["checks"] if c["id"] == "sitemap")
    assert sitemap["status"] == "warn" and sitemap["facts"] == {"pages": 0}


def test_a_title_or_snippet_past_the_advice_warns_as_long():
    # The fix the app shows says 30 to 60 and 120 to 155: a length it would
    # change must not pass.
    page = healthy(title="t" * (TITLE_MAX + 1), meta_description="d" * (DESCRIPTION_MAX + 1))
    checks = {c["id"]: c for c in quick_check(page, final_url=URL, plan=PLAN)["checks"]}
    assert checks["title"]["status"] == "warn" and checks["title"]["facts"]["bound"] == "long"
    assert checks["description"]["status"] == "warn" and checks["description"]["facts"]["bound"] == "long"


def test_a_sitemap_that_lists_nothing_warns_instead_of_passing():
    # A single-page app answers /sitemap.xml with its HTML: found, zero entries.
    empty = CrawlPlan(root_url=URL, sitemap_url=URL + "sitemap.xml", total_sitemap_urls=0)
    sitemap = next(c for c in quick_check(healthy(), final_url=URL, plan=empty)["checks"] if c["id"] == "sitemap")
    assert sitemap["status"] == "warn" and sitemap["facts"] == {"pages": 0, "empty": True}


def test_robots_txt_that_lets_google_in_is_not_blocking_everyone():
    # Google obeys its own group over the * one (RFC 9309).
    assert not _blocks_everyone("User-agent: Googlebot\nAllow: /\n\nUser-agent: *\nDisallow: /\n")
    assert not _blocks_everyone("User-agent: Googlebot\nDisallow: /private\n\nUser-agent: *\nDisallow: /\n")
    assert _blocks_everyone("User-agent: Googlebot\nDisallow: /\n\nUser-agent: *\nAllow: /\n")


def test_robots_txt_blocks_everyone_only_on_a_star_group_disallowing_root():
    assert _blocks_everyone("User-agent: *\nDisallow: /\n")
    assert _blocks_everyone("User-agent: Googlebot\nUser-agent: *\nDisallow: / # closed\n")
    assert not _blocks_everyone("User-agent: *\nDisallow: /admin\n")
    assert not _blocks_everyone("User-agent: BadBot\nDisallow: /\n\nUser-agent: *\nAllow: /\n")
    assert not _blocks_everyone("")


def test_robots_txt_that_blocks_everyone_fails_indexable():
    result = quick_check(healthy(), final_url=URL, plan=PLAN, robots_txt="User-agent: *\nDisallow: /")
    indexable = next(c for c in result["checks"] if c["id"] == "indexable")
    assert indexable["facts"] == {"reason": "robots"} and indexable["status"] == "fail"
