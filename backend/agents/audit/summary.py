"""A stored audit in brief: what its first screen says, as plain values.

The full report is ``StructuredAuditData``, a schema only the report's own
page knows how to draw. Something that shows an audit beside other things (the
SEO audit app, through ``service/app_host/site_check.py``) needs the few
things a reader is told first: the score, the areas, the five fixes. This
module is that reading, and the only place outside the report that knows the
schema.

It derives them the way the report's first screen does
(``runFromAudit`` in ``app/src/lib/siteHealth.js``): a fix is a priority the
audit ranked, joined to the finding it points at for its impact and effort,
and a priority whose finding is gone keeps its own words and takes the middle
of both scales. Change one and change the other, or the app and the report
disagree about the same audit.

Everything returned is bounded: lists are capped and every sentence is
clipped, so a caller can hand the result on without reading it. The words are
the audit's own (a model wrote them from a crawled site); nothing here writes
a sentence.
"""

from __future__ import annotations

from typing import Any

from agents.audit.schema import AuditFinding, EffortLevel, ImpactLevel, Severity, StructuredAuditData

# The fixes a report leads with (``MAX_FIXES`` in siteHealth.js): the audit
# ranks more, and five is a week's work.
MAX_FIXES = 5
# The signals under the score: the audit writes exactly three.
MAX_SIGNALS = 3
# The audit grades nine areas. A report that somehow holds more is cut here,
# so a list drawn from this is never longer than a screen.
MAX_AREAS = 12
# How long each of the audit's sentences may be once it leaves here. The
# schema already holds a priority's reason to 180 characters and a finding's
# description to 250; titles, the headline and the signals have no bound of
# their own.
TITLE_CHARS = 160
WHY_CHARS = 250
HEADLINE_CHARS = 240
SIGNAL_CHARS = 160
LABEL_CHARS = 80

# The audit grades impact on four steps; a reader needs three.
_IMPACT = {
    ImpactLevel.critical: ImpactLevel.high,
    ImpactLevel.high: ImpactLevel.high,
    ImpactLevel.medium: ImpactLevel.medium,
    ImpactLevel.low: ImpactLevel.low,
}


def _clip(text: str, limit: int) -> str:
    text = " ".join((text or "").split())
    return text if len(text) <= limit else text[: limit - 1].rstrip() + "…"


def _percent(score: int) -> int:
    return max(0, min(100, int(score)))


def _findings(data: StructuredAuditData) -> dict[str, AuditFinding]:
    """Every finding by its id, over the areas that can be named."""
    return {f.id: f for c in data.categories if c.id for f in c.findings}


def open_finding_ids(data: StructuredAuditData) -> set[str]:
    """The ids of what the audit found to act on: everything but what passed.
    Two audits of one site are compared by these."""
    return {fid for fid, f in _findings(data).items() if f.severity != Severity.pass_}


def audit_summary(data: StructuredAuditData) -> dict[str, Any]:
    """The score, the areas weakest first and the top fixes of one audit."""
    by_id = _findings(data)
    areas = sorted((c for c in data.categories if c.id), key=lambda c: _percent(c.score))
    ranked = sorted(
        (p for p in data.top_priorities if p.title or (p.finding_id in by_id and by_id[p.finding_id].title)),
        key=lambda p: p.rank,
    )[:MAX_FIXES]
    fixes = []
    for place, priority in enumerate(ranked, start=1):
        finding = by_id.get(priority.finding_id)
        if finding is not None:
            impact, effort = _IMPACT[finding.impact], finding.effort
        else:
            impact = ImpactLevel.high if priority.severity == Severity.fail else ImpactLevel.medium
            effort = EffortLevel.medium
        fixes.append({
            # Numbered again from one: a priority left out above leaves no gap.
            "rank": place,
            "title": _clip(priority.title or (finding.title if finding else ""), TITLE_CHARS),
            "why": _clip(priority.why_it_matters or (finding.description if finding else ""), WHY_CHARS),
            "impact": impact.value,
            "effort": effort.value,
            "pages": max(0, priority.affected_url_count),
        })
    return {
        "score": _percent(data.overall_score),
        "band": data.score_band.value,
        "headline": _clip(data.headline, HEADLINE_CHARS),
        "signals": [_clip(s, SIGNAL_CHARS) for s in data.key_signals[:MAX_SIGNALS]],
        "pages_read": max(0, data.pages_crawled),
        "pages_listed": max(0, data.total_sitemap_urls),
        "findings": len(open_finding_ids(data)),
        "areas": [
            {"id": c.id, "label": _clip(c.label or c.id, LABEL_CHARS), "score": _percent(c.score)}
            for c in areas[:MAX_AREAS]
        ],
        "fixes": fixes,
    }


__all__ = ["MAX_AREAS", "MAX_FIXES", "MAX_SIGNALS", "audit_summary", "open_finding_ids"]
