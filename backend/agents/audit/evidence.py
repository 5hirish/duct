"""What the crawl measured, and the check that holds every finding to it.

An audit says what is missing, and a model cannot see absence in a summary. On
2026-12-11 an audit of getduct.ai reported four problems and all four were
false: questions markup the pages carry, an author line every post shows, a
questions section past the 3,000 characters of llms.txt the model was given,
and icons correctly marked as decoration. Nothing compared a finding with the
crawl before it was published, so the report told its reader to spend an
evening adding what was already there.

So Duct measures and the model writes. Each ``Check`` is one thing the crawl
can settle, read off the whole page or file rather than the shortened signals
in the turn. The same table does two jobs:

* ``checks_block`` puts the answers in the turn, last, where they are read.
* ``hold_to_crawl`` takes out of a report whatever the crawl contradicts.
  ``AddAuditCategory`` uses it as each category arrives, so the model hears
  why, and the publisher uses it again on every version, so nothing gets past.

A finding nothing here can settle carries ``Check.OTHER`` and is the model's
own judgement; one that names a measured subject anyway is sent back once.

A resumed chat has no crawl. Only the pages it has fetched since are held to
anything, and a stored finding about another page is left as it was.
"""

from __future__ import annotations

import re
import urllib.robotparser
from collections.abc import Callable
from dataclasses import dataclass
from urllib.parse import urlparse

from agents.audit.schema import AuditFinding, Check, CrawlResult, PageSignals, Severity
from service.crawl.extractor import has_questions

TITLE_MIN, TITLE_MAX = 30, 70
THIN_POST_WORDS = 400
LLMS_TXT_MIN_CHARS = 200
SLOW_TTFB_MS = 2_000
AI_CRAWLERS = (
    "OAI-SearchBot", "GPTBot", "ChatGPT-User", "Claude-SearchBot", "ClaudeBot", "anthropic-ai", "PerplexityBot",
    "Google-Extended", "cohere-ai", "CCBot", "FacebookBot",
)
_EMPTY_ANCHORS = frozenset({"click here", "here", "read more", "learn more"})

# URLs named per check in the turn; the count says how many there are.
_URLS_SHOWN = 8


def page_key(url: str) -> str:
    """One page, however its address is written."""
    parsed = urlparse(url.strip())
    return parsed.netloc.lower().removeprefix("www.") + (parsed.path.rstrip("/") or "")


def pages_read(crawl: CrawlResult) -> dict[str, PageSignals]:
    """Every page Duct has answers for. One fetched again in chat replaces the
    crawl's reading: the person may have fixed it since."""
    return {page_key(p.url): p for p in [*crawl.pages, *crawl.fetched] if p.http_status > 0}


def _is_post(page: PageSignals) -> bool:
    return page.page_type == "blog_post"


def _site_key(netloc: str) -> str:
    return netloc.lower().removeprefix("www.")


def _canonical_elsewhere(page: PageSignals) -> bool:
    host = urlparse(page.canonical).netloc
    return bool(host) and _site_key(host) != _site_key(urlparse(page.url).netloc)


@dataclass(frozen=True)
class PageCheck:
    """One question asked of a page. ``problem`` is true when the answer is bad."""

    problem: Callable[[PageSignals], bool]
    says: str                        # the problem, as the table words it
    fine: str                        # what the crawl shows instead
    applies: Callable[[PageSignals], bool] = lambda page: True
    of: str = "pages"


PAGE_CHECKS: dict[Check, PageCheck] = {
    Check.NOINDEX: PageCheck(lambda p: p.is_noindex, "told search engines not to list it", "can be listed"),
    Check.TITLE_MISSING: PageCheck(lambda p: not p.title, "no title", "has a title"),
    Check.TITLE_LENGTH: PageCheck(
        lambda p: bool(p.title) and not TITLE_MIN <= len(p.title) <= TITLE_MAX,
        f"title outside {TITLE_MIN} to {TITLE_MAX} characters", "has a title of a good length",
    ),
    Check.DESCRIPTION_MISSING: PageCheck(lambda p: not p.meta_description, "no meta description", "has a meta description"),
    Check.H1_MISSING: PageCheck(lambda p: not p.h1s, "no main heading (H1)", "has a main heading"),
    Check.CANONICAL_ELSEWHERE: PageCheck(
        _canonical_elsewhere, "canonical points to another domain", "has a canonical on this site, or none",
    ),
    Check.ALT_MISSING: PageCheck(
        lambda p: p.images_missing_alt > 0, "images with no alt text (decoration marked alt=\"\" is correct and not counted)",
        "has alt text on every image that needs it",
    ),
    Check.THIN_POST: PageCheck(
        lambda p: p.word_count_approx < THIN_POST_WORDS, f"under {THIN_POST_WORDS} words", f"has {THIN_POST_WORDS} words or more",
        applies=_is_post, of="posts",
    ),
    Check.AUTHOR_MISSING: PageCheck(
        lambda p: not p.author_visible, "no author a reader can see", "shows its author",
        applies=_is_post, of="posts",
    ),
    Check.QA_SECTION_MISSING: PageCheck(
        lambda p: not p.has_qa_section, "no questions section", "has a questions section",
        applies=_is_post, of="posts",
    ),
    Check.SCHEMA_MISSING: PageCheck(
        lambda p: not p.has_schema_org, "no structured data at all", "has structured data",
    ),
    Check.HREFLANG_MISSING: PageCheck(lambda p: not p.hreflang_langs, "no hreflang tags, which only a page with a translation needs", "has hreflang tags"),
    Check.SHARE_IMAGE_MISSING: PageCheck(lambda p: not p.og_image, "no picture when shared (og:image)", "has a sharing picture"),
    Check.SLOW_RESPONSE: PageCheck(
        lambda p: p.ttfb_ms > SLOW_TTFB_MS, f"first byte after {SLOW_TTFB_MS / 1000:.0f} seconds", "answers in time",
    ),
    Check.REDIRECT_CHAIN: PageCheck(lambda p: len(p.redirect_chain) > 1, "more than one redirect", "has one redirect at most"),
    Check.NEEDS_SCRIPT: PageCheck(
        lambda p: p.spa_framework in ("next_csr", "react_csr"), "empty until its script runs", "arrives with its text",
    ),
    Check.EMPTY_ANCHOR: PageCheck(
        lambda p: any(a.strip().casefold() in _EMPTY_ANCHORS for a in p.internal_link_anchors),
        "links that only say \"here\" or \"read more\"", "has links that say where they go",
    ),
}


#: Advice that stopped being true, and why. Never a finding, whatever the page has.
RETIRED: dict[Check, str] = {
    # https://developers.google.com/search/updates (May and June 2026)
    Check.FAQ_MARKUP: "Google stopped showing FAQ results on 7 May 2026, so adding FAQPage markup brings no search traffic",
}


def _blocked_crawlers(crawl: CrawlResult) -> list[str]:
    robots = urllib.robotparser.RobotFileParser()
    robots.parse(crawl.robots_txt.splitlines())
    return [bot for bot in AI_CRAWLERS if not robots.can_fetch(bot, crawl.plan.root_url)] if crawl.robots_txt else []


def _unnamed_crawlers(crawl: CrawlResult) -> list[str]:
    named = {m.strip().lower() for m in re.findall(r"(?im)^\s*user-agent:\s*([^#\n]+)", crawl.robots_txt)}
    return [bot for bot in AI_CRAWLERS if bot.lower() not in named]


def llms_txt_answers_questions(text: str) -> bool:
    """Whether the file has a questions section, anywhere in it."""
    return has_questions([m.strip() for m in re.findall(r"(?m)^\s*(?:#{1,6}\s+|\*\*|[-*]\s+\*\*)(.+?)(?:\*\*)?\s*$", text)])


#: The same for the site as a whole: the problem in words, or "" when there is none.
SITE_CHECKS: dict[Check, tuple[Callable[[CrawlResult], str], str]] = {
    Check.SITEMAP_MISSING: (lambda c: "" if c.plan.sitemap_url else "no sitemap found", "the site has a sitemap"),
    Check.LLMS_TXT_MISSING: (lambda c: "" if c.llms_txt else "no llms.txt", "the site has an llms.txt"),
    Check.LLMS_TXT_SHORT: (
        lambda c: f"only {len(c.llms_txt)} characters" if 0 < len(c.llms_txt) < LLMS_TXT_MIN_CHARS else "",
        "llms.txt is not short",
    ),
    Check.LLMS_TXT_NO_QUESTIONS: (
        lambda c: "no questions section in llms.txt" if c.llms_txt and not llms_txt_answers_questions(c.llms_txt) else "",
        "llms.txt already has a questions section, or there is no llms.txt",
    ),
    Check.AI_CRAWLERS_BLOCKED: (
        lambda c: ", ".join(_blocked_crawlers(c)), "robots.txt blocks no AI crawler",
    ),
    Check.AI_CRAWLERS_UNNAMED: (
        lambda c: ", ".join(_unnamed_crawlers(c)), "robots.txt names every AI crawler",
    ),
}


def _duplicate_titles(pages: dict[str, PageSignals]) -> set[str]:
    seen: dict[str, list[str]] = {}
    for key, page in pages.items():
        if page.title:
            seen.setdefault(page.title.strip().casefold(), []).append(key)
    return {key for keys in seen.values() if len(keys) > 1 for key in keys}


def _unlinked(crawl: CrawlResult, pages: dict[str, PageSignals]) -> set[str]:
    """Pages no other page links to. Empty unless the whole site was read: a
    page the other 35 do not link to may be linked from the 230 not read."""
    if len(pages) < crawl.plan.total_sitemap_urls:
        return set()
    linked = {page_key(link) for key, page in pages.items() for link in page.internal_links if page_key(link) != key}
    return set(pages) - linked - {page_key(crawl.plan.root_url)}


def _problem_pages(check: Check, crawl: CrawlResult, pages: dict[str, PageSignals]) -> set[str]:
    """The pages read that have this problem."""
    if check is Check.TITLE_DUPLICATE:
        return _duplicate_titles(pages)
    if check is Check.PAGE_UNLINKED:
        return _unlinked(crawl, pages)
    asked = PAGE_CHECKS[check]
    return {key for key, page in pages.items() if asked.applies(page) and asked.problem(page)}


def checks_block(crawl: CrawlResult) -> str:
    """The answers, for the end of the audit's turn."""
    pages = pages_read(crawl)
    posts = sum(1 for p in pages.values() if _is_post(p))
    lines = [
        "<measured>",
        "Duct measured these over each whole page and file. The signals above are shortened, so when "
        "the two seem to differ, this is right. A problem finding names its `check` from this list, "
        "and only for the pages listed under it. \"none\" means there is nothing to report: Duct "
        "takes such a finding out.",
    ]
    for check, asked in PAGE_CHECKS.items():
        total = posts if asked.of == "posts" else len(pages)
        lines.append(_page_line(check, asked.says, asked.of, total, _problem_pages(check, crawl, pages), pages))
    lines.append(_page_line(
        Check.TITLE_DUPLICATE, "same title as another page", "pages", len(pages),
        _duplicate_titles(pages), pages,
    ))
    if len(pages) < crawl.plan.total_sitemap_urls:
        lines.append(
            f"- {Check.PAGE_UNLINKED}: cannot be told. {len(pages)} of {crawl.plan.total_sitemap_urls} "
            "pages were read, and a link may be on one that was not."
        )
    else:
        lines.append(_page_line(
            Check.PAGE_UNLINKED, "no other page links to it", "pages", len(pages), _unlinked(crawl, pages), pages,
        ))
    for check, (problem, _) in SITE_CHECKS.items():
        lines.append(f"- {check}: {problem(crawl) or 'none'}")
    lines += [f"- {check}: never report it. {why}." for check, why in RETIRED.items()]
    lines.append("</measured>")
    return "\n".join(lines)


def _page_line(check: Check, says: str, of: str, total: int, found: set[str], pages: dict[str, PageSignals]) -> str:
    if not found:
        return f"- {check} ({says}): none of {total} {of}"
    urls = [pages[key].url for key in pages if key in found]
    more = f" and {len(urls) - _URLS_SHOWN} more" if len(urls) > _URLS_SHOWN else ""
    return f"- {check} ({says}): {len(urls)} of {total} {of}: {' '.join(urls[:_URLS_SHOWN])}{more}"


# ---------------------------------------------------------------------------
# Holding a finding to the answers
# ---------------------------------------------------------------------------

#: Words that mean a finding is about something measured, whatever language
#: the report is in: the term, and the checks that settle it.
_MEASURED_TERMS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"\bFAQ", re.I), f"{Check.FAQ_MARKUP} or {Check.QA_SECTION_MISSING}"),
    (re.compile(r"\balt[- ]?(text|tag|attribut)", re.I), Check.ALT_MISSING),
    (re.compile(r"\bllms\.txt", re.I), f"{Check.LLMS_TXT_MISSING}, {Check.LLMS_TXT_SHORT} or {Check.LLMS_TXT_NO_QUESTIONS}"),
    (re.compile(r"\bbyline|\bauthor (name|bio|line)", re.I), Check.AUTHOR_MISSING),
    (re.compile(r"\bhreflang\b", re.I), Check.HREFLANG_MISSING),
    (re.compile(r"\borphan", re.I), Check.PAGE_UNLINKED),
    (re.compile(r"\bog:image\b", re.I), Check.SHARE_IMAGE_MISSING),
    (re.compile(r"\bnoindex\b", re.I), Check.NOINDEX),
)


def measured_subject(finding: AuditFinding) -> str:
    """The check or checks an unchecked problem finding seems to be about."""
    if finding.severity == Severity.pass_ or finding.check is not Check.OTHER:
        return ""
    text = " ".join([finding.id.replace("-", " "), finding.title, *(u.issue_value for u in finding.affected_urls)])
    return next((checks for term, checks in _MEASURED_TERMS if term.search(text)), "")


def hold_finding(finding: AuditFinding, crawl: CrawlResult) -> str:
    """Hold one finding to the crawl. Returns why it must come out, or "".

    Takes out of ``affected_urls`` the pages the crawl clears or never read; a
    finding left with none comes out whole.
    """
    check = finding.check
    if finding.severity == Severity.pass_ or check is Check.OTHER:
        return ""
    if check in RETIRED:
        return RETIRED[check]
    if check in SITE_CHECKS:
        problem, fine = SITE_CHECKS[check]
        return "" if not crawl.pages or problem(crawl) else f"the crawl shows {fine}"

    pages = pages_read(crawl)
    found = _problem_pages(check, crawl, pages)
    if check is Check.PAGE_UNLINKED and crawl.pages and len(pages) < crawl.plan.total_sitemap_urls:
        return "most of the site was not read, so nobody can say a page has no links to it"

    def stands(url: str) -> bool:
        key = page_key(url)
        return key in found or (key not in pages and not crawl.pages)

    named = list(finding.affected_urls)
    finding.affected_urls = [u for u in named if stands(u.url)]
    if finding.affected_urls or (not named and (found or not crawl.pages)):
        return ""
    fine = PAGE_CHECKS[check].fine if check in PAGE_CHECKS else "has a title of its own"
    where = "every page it names" if named else "every page read"
    return f"the crawl shows {where} {fine}"


def hold_to_crawl(categories: list, crawl: CrawlResult) -> dict[str, str]:
    """Take every contradicted finding out of ``categories``. Returns what
    came out: finding id to reason."""
    out: dict[str, str] = {}
    for category in categories:
        kept = []
        for finding in category.findings:
            why = hold_finding(finding, crawl)
            if why:
                out[finding.id] = why
            else:
                kept.append(finding)
        category.findings = kept
    return out


__all__ = [
    "AI_CRAWLERS",
    "PAGE_CHECKS",
    "RETIRED",
    "SITE_CHECKS",
    "checks_block",
    "hold_finding",
    "hold_to_crawl",
    "llms_txt_answers_questions",
    "measured_subject",
    "page_key",
    "pages_read",
]
