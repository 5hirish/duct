"""The free SEO score: twelve checks on the homepage, no model.

The SEO Audit page opens with this instead of a form. Someone who has not
connected a model yet still learns something in ten seconds, and the full
audit is offered by what the score could not see ("that was 1 page, your
sitemap lists 48"), not by a promise.

Every check reads what the prefetch already fetched: the root page's signals
first, then robots.txt and the sitemap once the background crawl has planned
(``CrawlPlan``), a few seconds later. A check that needs the plan says
``pending`` until then, and the score is taken over the checks that have
answered, so the number on screen never counts a fact nobody has read yet.

The backend sends codes and facts, never sentences: the page words each check
in the reader's language, the same split the audit's activity rows use.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from enum import StrEnum
from typing import Any

from agents.audit.schema import CrawlPlan, PageSignals
from agents.audit.scoring import band_for


class Status(StrEnum):
    PASS = "pass"
    WARN = "warn"
    FAIL = "fail"
    # Waiting on the crawl plan (robots.txt, the sitemap).
    PENDING = "pending"
    # The crawl failed before it could say; left out of the score.
    UNKNOWN = "unknown"


class Group(StrEnum):
    """The four questions the page asks, in the order it asks them."""

    FOUND = "found"
    UNDERSTOOD = "understood"
    FAST = "fast"
    SHARED = "shared"


# What a pass, a warning and a failure are worth. A warning is half: "worth a
# look" should move the number, but less than "costing you clicks today".
POINTS = {Status.PASS: 1.0, Status.WARN: 0.5, Status.FAIL: 0.0}

# Thresholds, from what search engines show rather than what they rank on:
# Google cuts a title near 60 characters and a snippet near 155. The fix the
# app shows quotes these same ranges ("30 to 60", "120 to 155"), so a length
# the advice would change never passes.
TITLE_MIN, TITLE_MAX = 30, 60
DESCRIPTION_MIN, DESCRIPTION_MAX = 120, 155
# Time to first byte. Under 0.8 s is Google's "good" for TTFB; past 1.8 s it
# calls it poor.
TTFB_GOOD_MS, TTFB_POOR_MS = 800, 1800
# One hop (acme.com → www.acme.com, http → https) is normal; two is a chain.
REDIRECTS_OK = 1
# Past half the images undescribed, it is a habit rather than a slip.
ALT_FAIL_SHARE = 0.5
# Below this many words a page is a shell, whatever framework drew it.
THIN_PAGE_WORDS = 50


@dataclass
class Check:
    id: str
    group: Group
    status: Status
    facts: dict[str, Any] = field(default_factory=dict)

    def as_dict(self) -> dict[str, Any]:
        return {"id": self.id, "group": self.group.value, "status": self.status.value, "facts": self.facts}


# The crawler the score speaks for. A group naming it replaces the ``*`` group
# for it (RFC 9309 §2.2.1), so "everyone out, Google in" is open to Google.
SEARCH_BOT = "googlebot"


def _robots_groups(robots_txt: str) -> list[tuple[set[str], list[tuple[str, str]]]]:
    """robots.txt as (user agents, [(allow|disallow, path)]) groups."""
    groups: list[tuple[set[str], list[tuple[str, str]]]] = []
    agents: set[str] = set()
    rules: list[tuple[str, str]] = []
    for raw in robots_txt.splitlines():
        line = raw.split("#", 1)[0].strip()
        if ":" not in line:
            continue
        key, value = (part.strip() for part in line.split(":", 1))
        key = key.lower()
        if key == "user-agent":
            if rules:
                groups.append((agents, rules))
                agents, rules = set(), []
            agents.add(value.lower())
        elif key in ("disallow", "allow") and agents:
            rules.append((key, value))
    if agents:
        groups.append((agents, rules))
    return groups


def _blocks_everyone(robots_txt: str) -> bool:
    """True when robots.txt shuts Google out of the whole site.

    Only the one rule that matters for a homepage score: the group Google
    obeys (its own if there is one, else ``*``) has ``Disallow: /`` and no
    ``Allow: /``. Anything subtler (one folder, another bot) is the full
    audit's to read.
    """
    groups = _robots_groups(robots_txt)
    own = [rules for agents, rules in groups if SEARCH_BOT in agents]
    applies = own or [rules for agents, rules in groups if "*" in agents]
    rules = [rule for group in applies for rule in group]
    return ("disallow", "/") in rules and ("allow", "/") not in rules


def _indexable(root: PageSignals, plan: CrawlPlan | None, robots_txt: str | None, crawl_failed: bool) -> Check:
    noindex = root.is_noindex or "noindex" in (root.x_robots_tag or "").lower()
    if noindex:
        return Check("indexable", Group.FOUND, Status.FAIL, {"reason": "noindex"})
    if plan is None:
        return Check("indexable", Group.FOUND, Status.UNKNOWN if crawl_failed else Status.PENDING)
    if robots_txt and _blocks_everyone(robots_txt):
        return Check("indexable", Group.FOUND, Status.FAIL, {"reason": "robots"})
    return Check("indexable", Group.FOUND, Status.PASS)


def _https(final_url: str) -> Check:
    secure = final_url.lower().startswith("https://")
    return Check("https", Group.FOUND, Status.PASS if secure else Status.FAIL)


def _sitemap(plan: CrawlPlan | None, crawl_failed: bool) -> Check:
    if plan is None:
        return Check("sitemap", Group.FOUND, Status.UNKNOWN if crawl_failed else Status.PENDING)
    if not plan.sitemap_url:
        return Check("sitemap", Group.FOUND, Status.WARN, {"pages": 0})
    if not plan.total_sitemap_urls:
        # The address answered but listed nothing: an empty file, or a
        # single-page app serving its HTML for every path, /sitemap.xml too.
        return Check("sitemap", Group.FOUND, Status.WARN, {"pages": 0, "empty": True})
    return Check("sitemap", Group.FOUND, Status.PASS, {"pages": plan.total_sitemap_urls})


def _rendered(root: PageSignals) -> Check:
    words = root.word_count_approx
    if root.is_spa_suspected:
        status = Status.FAIL if words < THIN_PAGE_WORDS else Status.WARN
    else:
        status = Status.PASS if words >= THIN_PAGE_WORDS else Status.WARN
    return Check("rendered", Group.FOUND, status, {"words": words, "scripted": root.is_spa_suspected})


def _title(root: PageSignals) -> Check:
    text = (root.title or "").strip()
    if not text:
        return Check("title", Group.UNDERSTOOD, Status.FAIL, {"length": 0})
    return _length_check("title", text, TITLE_MIN, TITLE_MAX)


def _description(root: PageSignals) -> Check:
    text = (root.meta_description or "").strip()
    if not text:
        return Check("description", Group.UNDERSTOOD, Status.FAIL, {"length": 0})
    return _length_check("description", text, DESCRIPTION_MIN, DESCRIPTION_MAX)


def _length_check(check_id: str, text: str, low: int, high: int) -> Check:
    """Pass inside [low, high]; otherwise warn, naming the side it fell off.

    The app words "too short" and "cut off" from ``bound`` rather than from
    its own copy of the thresholds, which drifted from these once already.
    """
    length = len(text)
    facts: dict[str, Any] = {"text": text, "length": length}
    if low <= length <= high:
        return Check(check_id, Group.UNDERSTOOD, Status.PASS, facts)
    facts["bound"] = "short" if length < low else "long"
    return Check(check_id, Group.UNDERSTOOD, Status.WARN, facts)


def _heading(root: PageSignals) -> Check:
    count = len(root.h1s)
    status = Status.PASS if count == 1 else Status.FAIL if count == 0 else Status.WARN
    facts: dict[str, Any] = {"count": count}
    if root.h1s:
        facts["text"] = root.h1s[0].strip()
    return Check("heading", Group.UNDERSTOOD, status, facts)


def _structured(root: PageSignals) -> Check:
    types = list(dict.fromkeys([*root.schema_types, *root.microdata_types]))
    if root.has_schema_org or types:
        return Check("structured", Group.UNDERSTOOD, Status.PASS, {"types": types[:4]})
    return Check("structured", Group.UNDERSTOOD, Status.WARN, {"types": []})


def _speed(root: PageSignals) -> Check:
    ms = round(root.ttfb_ms)
    status = Status.PASS if ms < TTFB_GOOD_MS else Status.WARN if ms < TTFB_POOR_MS else Status.FAIL
    return Check("speed", Group.FAST, status, {"ms": ms})


def _redirects(root: PageSignals) -> Check:
    hops = len(root.redirect_chain)
    return Check("redirects", Group.FAST, Status.PASS if hops <= REDIRECTS_OK else Status.WARN, {"hops": hops})


def _share(root: PageSignals) -> Check:
    if root.og_image or root.twitter_image:
        return Check("share", Group.SHARED, Status.PASS)
    # A title but no picture still makes a card, just a plain one.
    status = Status.WARN if root.og_title else Status.FAIL
    return Check("share", Group.SHARED, status)


def _alt(root: PageSignals) -> Check:
    total, missing = root.image_count, root.images_missing_alt
    facts = {"images": total, "missing": missing}
    if total == 0 or missing == 0:
        return Check("alt", Group.SHARED, Status.PASS, facts)
    status = Status.FAIL if missing / total > ALT_FAIL_SHARE else Status.WARN
    return Check("alt", Group.SHARED, status, facts)


def quick_check(
    root: PageSignals,
    *,
    final_url: str,
    plan: CrawlPlan | None = None,
    robots_txt: str | None = None,
    crawl_failed: bool = False,
) -> dict[str, Any]:
    """The twelve checks, the score over the ones that have answered, its band,
    and whether anything is still waiting on the crawl."""
    checks = [
        _indexable(root, plan, robots_txt, crawl_failed),
        _https(final_url),
        _sitemap(plan, crawl_failed),
        _rendered(root),
        _title(root),
        _description(root),
        _heading(root),
        _structured(root),
        _speed(root),
        _redirects(root),
        _share(root),
        _alt(root),
    ]
    scored = [POINTS[c.status] for c in checks if c.status in POINTS]
    score = round(100 * sum(scored) / len(scored)) if scored else 0
    return {
        "score": score,
        "band": band_for(score).value,
        "complete": not any(c.status == Status.PENDING for c in checks),
        "checks": [c.as_dict() for c in checks],
    }


__all__ = ["Check", "Group", "Status", "quick_check"]
