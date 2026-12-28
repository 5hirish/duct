"""``site_check``: a site's twelve free homepage checks, once a day, kept (#950).

The SEO audit app opens on the project's own website already checked. This
tool is that answer. It calls no model and bills nobody: the checks are the
SEO Audit page's free score (``agents/audit/quick_check.py``), read by the
audit's own one-shot reader (``agents/audit/prefetch.score_once``), so the app
and the page grade a site by one set of rules and thresholds. One call does,
in order, only as much as the day needs:

1. **The site is settled before anything is opened.** No ``url`` is the
   project's own website, fetched at the address the project holds. A ``url``
   names a site, never a page: its homepage is what is checked, and only when
   it is a public address (``validate_public_url``) that the host's rule on
   addresses allows (``WebReach``: the project's own site, or one it names as
   a competitor). Both read the address and resolve nothing. Every request
   after that goes through the crawler's guarded client, which resolves the
   name and checks where it points, redirects included.
2. **A site already checked today is read back** from the app's store
   (``store.checks_*``), for every member of the project: no fetch. ``again``
   skips this and replaces the day.
3. **Otherwise the homepage is read**, then robots.txt and the sitemap for at
   most ``PLAN_WAIT_SECONDS``. A check still waiting on those is reported
   ``pending``, as the page shows it, and left out of the score.
4. **The day is kept** under the site's host, apart from every other site's,
   for ``CHECKS_KEPT_DAYS`` days. A site that turned the reader away answers
   ``blocked`` and nothing is kept.

Worked out on every answer, and never kept with the day: ``previous`` (the
newest kept earlier day of the same site, and which checks moved).

The answer holds codes, numbers and the site's own facts as ``quick_check``
produces them, each string cut to ``FACT_TEXT_MAX_CHARS`` before it is kept:
a page can hold a title a megabyte long, and a kept day is a small row. A
site's title and headings are a stranger's words: shown, never obeyed.

``audit_summary`` is a second tool, in this module because it reads for the
same app: the newest full audit report stored in the project for its own
site, whichever agent stored it, in brief (``agents/audit/summary.py``). It
is a tool of its own because it reads a different thing. ``site_check`` opens
a public page and is "the web" to the member who allows it; a stored report
is the project's, so it sits under "your project's details" and a member
says yes or no to each. It takes no address: a competitor never has a report.
The only sentences in its answer are the stored audit's own, clipped.

What is recorded: one product event per answer (``app_site_checked``: which
app, the status, how many checks passed, whether it was read back, whether it
was the project's own site). No address and no word of the site is in it. No
``activity_logs`` row: a check changes nothing in the project.

Refusals are codes the app shows a line for: ``bad_arguments``,
``not_allowed`` (with a ``reason``: the site is not one the project names, the
address is not a plain one, or it is not on the public internet),
``fetch_failed`` (the site gave no answer), ``timeout`` and ``rate_limited``.
The limits are in ``tools.py``'s table.

The database connection is given back before the site is read and taken again
only to keep the answer (``tools._release``): everything the read needs is
taken off the rows first, into ``_Site``.
"""

from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass
from datetime import date, timedelta
from typing import Any
from urllib.parse import urlsplit
from uuid import UUID

from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlmodel import Session

from agents.audit.prefetch import score_once
from agents.audit.quick_check import POINTS, Status
from agents.audit.schema import StructuredAuditData
from agents.audit.summary import audit_summary, open_finding_ids
from agents.core.web_reach import REFUSED_CARRIES
from models.artifact import Artifact
from service.analytics import capture_event
from service.app_host.store import CHECK_HOST_MAX_CHARS, CHECKS_KEPT_DAYS, store_for
from service.app_host.tools import (
    EVENT_SITE_CHECKED, AppCall, _limited, _reach, _Refused, _release, app_name, local_day, ok, refused,
)
from service.artifact_store import AUDIT_REPORT_KIND, DUCT_REPORT_JSON, load_report_as_versioned
from service.crawl.fetcher import SiteUnreachableError, SSRFError, validate_public_url
from service.memory import ARTIFACT_REF_PREFIX
from service.ratelimit import RateLimit
from utils.dates import now_iso, parse_iso

logger = logging.getLogger(__name__)

# What the answer's ``status`` says. The strings cross the wire and the app
# chooses its screen by them: add one, never change one.
STATUS_CHECKED = "checked"
STATUS_NO_SITE = "no_site"
STATUS_BLOCKED = "blocked"

# Why an address was ``not_allowed``, for the line the app shows. On the wire too.
REASON_NOT_NAMED = "not_named"
REASON_NOT_PLAIN = "not_plain"
REASON_NOT_PUBLIC = "not_public"

# How long the answer waits for robots.txt and the sitemap once the homepage
# is in. They arrive in two or three seconds on most sites; past eight the
# person is watching a spinner for two checks out of twelve, and those two
# say ``pending`` instead.
PLAN_WAIT_SECONDS = 8.0
# How long the whole read may take, the homepage included. Under the 30
# seconds the app's host gives any call (``CALL_LIMITS`` in
# ``app/src/lib/appHost.js``), so a slow site is a code here and never a call
# the host gave up on.
CHECK_DEADLINE_SECONDS = 25.0

# Two limits, per member (``tools.py``'s table). Every answer reads what the
# app kept, and one open of the app asks once per site it shows (the project's
# own and a few competitors), so this allows several opens in a row. A fetch
# is a request to someone else's server, and "Check again" is the only reason
# to make a second one in a day.
_READS = RateLimit(limit=30, window_seconds=600.0)
_FETCHES = RateLimit(limit=6, window_seconds=3600.0)

# The longest string of a site's own kept from one check (a title, a
# description, a headline, a schema type), and the most entries of a list.
# The app quotes a title or a line in a card; ``length`` beside it is the
# real count, so a cut string never changes what a check found.
FACT_TEXT_MAX_CHARS = 300
FACT_LIST_MAX = 8
_CUT = "…"

# How many stored audits of the site are listed after the newest.
AUDIT_HISTORY = 5
# How many of the project's audit reports are looked through for this site's,
# newest first: every version is a row, and only its small ``meta`` is read.
_AUDIT_ROWS_READ = 200

# What a kept day holds: when it was read, the address that answered, and the
# checks as ``quick_check`` returned them.
_KEPT_AT = "at"
_KEPT_URL = "url"
_KEPT_CHECKS = "quick_check"
# The longest address kept as the one that answered: a redirect can end anywhere.
_KEPT_URL_MAX_CHARS = 500


@dataclass(frozen=True)
class _Site:
    """The site one call is about, as plain values: nothing here touches the
    request's database session once the connection is given back."""

    # What its days are kept under: the host, lower case, without "www.".
    host: str
    # What is fetched.
    address: str
    # The project's own website, which is the only one a stored audit is read for.
    own: bool


def _address(url: str) -> str:
    """An address as typed, with a scheme: "acme.com" is https, as the SEO
    Audit page reads one (``routes/audit_prefetch.py``)."""
    url = url.strip()
    return url if "://" in url else f"https://{url}"


def _host(url: str) -> str:
    """The site an address is on, as the rule on addresses names one
    (``agents/core/web_reach.py``): lower case, without "www."."""
    try:
        return (urlsplit(url).hostname or "").lower().removeprefix("www.")
    except ValueError:
        return ""


def _site_of(ctx: AppCall, given: str) -> _Site | None:
    """The site to check, or None when the project has no website and none
    was named. Raises ``_Refused`` for one this app may not open. Reads the
    address only: no name is resolved here."""
    own_address = _address(ctx.project.url) if (ctx.project.url or "").strip() else ""
    own_host = _host(own_address)
    asked = _address(given) if given.strip() else ""
    host = _host(asked) if asked else own_host
    if not asked and not own_host:
        return None
    if not host or len(host) > CHECK_HOST_MAX_CHARS:
        raise _Refused(refused("bad_arguments", "site_check takes url as a website's address, or none for the project's own."))
    if host == own_host:
        # The project's own address, whichever page of the site the app named.
        site = _Site(host=host, address=own_address, own=True)
    else:
        # Another site is named by its host and checked at its homepage: the
        # app chooses which site, and writes nothing else of the address.
        parts = urlsplit(asked)
        site = _Site(host=host, address=f"{parts.scheme.lower()}://{parts.hostname}/", own=False)
    try:
        # First, so an address on a private network is told as that and never
        # as "name it in the project". It reads the address and resolves nothing.
        validate_public_url(site.address)
    except SSRFError:
        raise _Refused(_not_public()) from None
    if not site.own and (why := _reach(ctx).refuse(site.address)) is not None:
        raise _Refused(refused(
            "not_allowed",
            "Duct checks the project's own site and the sites it names as competitors. Add this one to the project to check it.",
            reason=REASON_NOT_PLAIN if why == REFUSED_CARRIES else REASON_NOT_NAMED,
        ))
    return site


def _not_public() -> dict:
    return refused("not_allowed", "That is not a public website address.", reason=REASON_NOT_PUBLIC)


async def _read(address: str) -> tuple[Any, dict[str, Any] | None]:
    """The homepage and its free score, by the audit's own reader, inside the
    deadline. A function of its own so the deadline wraps the whole read."""
    return await asyncio.wait_for(score_once(address, plan_wait=PLAN_WAIT_SECONDS), CHECK_DEADLINE_SECONDS)


def _statuses(kept: dict) -> dict[str, str]:
    """``{check id: status}`` of a kept day, whatever shape an older Duct kept."""
    checks = (kept.get(_KEPT_CHECKS) or {}).get("checks") or []
    return {str(c.get("id")): str(c.get("status")) for c in checks if isinstance(c, dict)}


def _cut(value: Any) -> Any:
    """One fact, small enough to keep: a string cut, a list shortened and
    its strings cut. Numbers, flags and anything else pass as they are."""
    if isinstance(value, str):
        return value if len(value) <= FACT_TEXT_MAX_CHARS else value[: FACT_TEXT_MAX_CHARS - len(_CUT)] + _CUT
    if isinstance(value, list):
        return [_cut(item) for item in value[:FACT_LIST_MAX]]
    return value


def _small(score: dict[str, Any]) -> dict[str, Any]:
    """``quick_check``'s answer with every fact of the site's own cut to
    size, so what is kept and sent back is bounded whatever the page held."""
    checks = [
        {**check, "facts": {name: _cut(fact) for name, fact in (check.get("facts") or {}).items()}}
        for check in score.get("checks") or [] if isinstance(check, dict)
    ]
    return {**score, "checks": checks}


def _previous(days: dict[str, dict], day: date, today: dict) -> dict[str, Any] | None:
    """The newest kept day before ``day``, and which checks moved since.

    Only a check that answered on both days is compared: one that was still
    waiting on the sitemap then, or is now, neither got better nor worse. The
    order of the three answers is ``quick_check``'s own (``POINTS``)."""
    oldest = (day - timedelta(days=CHECKS_KEPT_DAYS)).isoformat()
    earlier = max((d for d in days if oldest <= d < day.isoformat()), default=None)
    if earlier is None:
        return None
    was, now = _statuses(days[earlier]), _statuses(today)
    worth = {status.value: points for status, points in POINTS.items()}
    both = [check for check in now if now[check] in worth and was.get(check) in worth]
    before = (days[earlier].get(_KEPT_CHECKS) or {}).get("score")
    score = (today.get(_KEPT_CHECKS) or {}).get("score")
    return {
        "day": earlier,
        "score": before,
        "passed": sum(1 for status in was.values() if status == Status.PASS),
        "score_change": score - before if isinstance(score, int) and isinstance(before, int) else None,
        "now_passing": [c for c in both if now[c] == Status.PASS and was[c] != Status.PASS],
        "new_problems": [c for c in both if worth[now[c]] < worth[was[c]]],
    }


def _report_data(session: Session, artifact_id: UUID) -> StructuredAuditData | None:
    """One stored report's data, or None for one this Duct cannot read (an
    older shape) or that holds none (a freehand report)."""
    row = session.get(Artifact, artifact_id)
    if row is None:
        return None
    try:
        return load_report_as_versioned(row).report.structured_data
    except ValidationError:
        logger.info("site check: stored audit %s is in a shape this version cannot read", artifact_id)
        return None


def _stored_audit(session: Session, project_id: UUID, host: str) -> dict[str, Any] | None:
    """The newest full audit of ``host`` stored in the project, in brief, with
    what changed since the one before and the scores of up to
    ``AUDIT_HISTORY`` earlier ones. None when there is none.

    Whichever agent stored it: the SEO Audit screen and the canvas both write
    ``AUDIT_REPORT_KIND`` through the audit's own adapter, which puts the
    audited address and the score in ``meta``. Every version is a row, so a
    report revised in its chat is its own entry, newest first. The project is
    the host's, and the caller was checked as its member.
    """
    rows = session.execute(
        select(Artifact.id, Artifact.group_id, Artifact.slug, Artifact.meta, Artifact.created_at)
        .where(
            Artifact.project_id == project_id, Artifact.kind == AUDIT_REPORT_KIND,
            # A report the app draws from data; a freehand one is a page with no score to read.
            Artifact.content_type == DUCT_REPORT_JSON,
        )
        .order_by(Artifact.created_at.desc(), Artifact.version.desc())
        .limit(_AUDIT_ROWS_READ)
    ).all()
    mine = [row for row in rows if _host(_address(str((row.meta or {}).get("url") or ""))) == host]

    def ran(row: Any) -> str:
        return parse_iso((row.meta or {}).get("generated_at"), default=row.created_at).isoformat()

    for at, row in enumerate(mine):
        if (data := _report_data(session, row.id)) is None:
            continue
        earlier = mine[at + 1: at + 1 + AUDIT_HISTORY]
        history = [
            {"at": ran(past), "score": score}
            for past in earlier if isinstance(score := (past.meta or {}).get("overall_score"), int)
        ]
        since = None
        for past in earlier:
            if (before := _report_data(session, past.id)) is not None:
                found, found_before = open_finding_ids(data), open_finding_ids(before)
                since = {
                    "at": ran(past),
                    "score_change": data.overall_score - before.overall_score,
                    "gone": len(found_before - found),
                    "new": len(found - found_before),
                }
                break
        return {
            # What the canvas agent's GetArtifact opens from any chat of this
            # project: the reference a memory shows (``art:<slug>``), or the
            # report's own id when it was stored with no slug.
            "ref": f"{ARTIFACT_REF_PREFIX}{row.slug}" if row.slug else str(row.group_id),
            "at": ran(row),
            **audit_summary(data),
            "since": since,
            "history": history,
        }
    return None


def site_check(ctx: AppCall, arguments: dict) -> dict:
    """One ``site_check`` call, answered as a ``CallToolResult``."""
    day = local_day(arguments.get("today"))
    again = arguments.get("again") is True
    given = arguments.get("url")
    if given is not None and not isinstance(given, str):
        return refused("bad_arguments", "site_check takes url as a website's address, or none for the project's own.")
    try:
        site = _site_of(ctx, given or "")
    except _Refused as stopped:
        return stopped.result
    if site is None:
        return _answered(ctx, {"status": STATUS_NO_SITE, "day": day.isoformat()}, own=True)
    project_id, user_id, app_id = ctx.project.id, ctx.user.id, ctx.app_id
    if (limit := _limited(_READS, str(user_id))) is not None:
        return limit
    # The project's store, never one member's: a day's checks are everyone's.
    days = store_for(ctx.session, project_id, app_id).checks_get(site.host)
    today = None if again else days.get(day.isoformat())
    read_back = today is not None
    if today is None:
        if (limit := _limited(_FETCHES, str(user_id))) is not None:
            return limit
        _release(ctx)
        try:
            root, score = asyncio.run(_read(site.address))
        except SiteUnreachableError:
            return refused("fetch_failed", "That site did not answer. Check the address and try again.")
        except TimeoutError:
            return refused("timeout", "That site took too long to answer. Try again in a moment.")
        except SSRFError:
            # The guard's refusal once the name was resolved: a public-looking
            # name that points at a private address.
            return _not_public()
        if score is None:
            return _answered(ctx, {
                "status": STATUS_BLOCKED, "day": day.isoformat(),
                "site": {"host": site.host, "url": (root.url or site.address)[:_KEPT_URL_MAX_CHARS], "own": site.own},
                "http_status": root.http_status,
            }, own=site.own)
        today = {_KEPT_AT: now_iso(), _KEPT_URL: (root.url or site.address)[:_KEPT_URL_MAX_CHARS], _KEPT_CHECKS: _small(score)}
        store = store_for(ctx.session, project_id, app_id)
        try:
            store.checks_set(site.host, day.isoformat(), today, replace=again)
            ctx.session.commit()
        except IntegrityError:
            # Another member's check of this site was kept first: theirs is
            # the day's answer for everyone, this call included.
            ctx.session.rollback()
            if (theirs := store.checks_get(site.host).get(day.isoformat())) is not None:
                today, read_back = theirs, True
    checks = today.get(_KEPT_CHECKS) or {}
    passed = sum(1 for status in _statuses(today).values() if status == Status.PASS)
    return _answered(ctx, {
        "status": STATUS_CHECKED,
        "day": day.isoformat(),
        "site": {"host": site.host, "url": today.get(_KEPT_URL) or site.address, "own": site.own},
        "checked_at": today.get(_KEPT_AT),
        "read_back": read_back,
        "passed": passed,
        "total": len(_statuses(today)),
        _KEPT_CHECKS: checks,
        "previous": _previous(days, day, today),
    }, own=site.own)


def stored_audit(ctx: AppCall, arguments: dict) -> dict:
    """One ``audit_summary`` call: ``{"audit": ...}``, the newest stored full
    audit of the project's own site in brief, or None when there is none or
    the project has no website. Reads the project's rows and opens nothing."""
    if (limit := _limited(_READS, str(ctx.user.id))) is not None:
        return limit
    own = _host(_address(ctx.project.url)) if (ctx.project.url or "").strip() else ""
    return ok({"audit": _stored_audit(ctx.session, ctx.project.id, own) if own else None})


def _answered(ctx: AppCall, answer: dict, *, own: bool) -> dict:
    """Answer, and say so as a product event: which app, how the check came
    out, and whether it was read back. No address, no word of the site and no
    project in it."""
    capture_event(EVENT_SITE_CHECKED, {
        "app": app_name(ctx), "status": answer["status"], "passed": answer.get("passed", 0),
        "total": answer.get("total", 0), "read_back": answer.get("read_back", False), "own": own,
    })
    return ok(answer)


__all__ = [
    "AUDIT_HISTORY", "CHECK_DEADLINE_SECONDS", "FACT_LIST_MAX", "FACT_TEXT_MAX_CHARS", "PLAN_WAIT_SECONDS", "REASON_NOT_NAMED", "REASON_NOT_PLAIN",
    "REASON_NOT_PUBLIC", "STATUS_BLOCKED", "STATUS_CHECKED", "STATUS_NO_SITE", "site_check", "stored_audit",
]
