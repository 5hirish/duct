#!/usr/bin/env python3
"""Count derived-figure errors in insights briefs: the measurement gate of #543.

Phase 1 (#238, ``agents/insights/totals.py``) made a pull's totals, weighted
rates and subtotals Duct's own arithmetic. What the model still works out in
its head from rows is everything else: a median, a share, a concentration, a
week-over-week change, a ratio across two pulls, a difference. Issue #543
gates RunPython (design doc ``docs/engineering/2026-09-27-insights-code-execution-design.md``,
Phase 2) on how often those are wrong: "Run the replay set over current main
and count derived-figure errors ... If the count is near zero, close this
issue." Nothing scored that, so the count meant hand-grading every figure of
every brief. This script settles every figure a machine can settle and hands
a person a short sheet of the rest.

    poetry run python scripts/derived_figures.py <dir> [<dir> ...] [--csv sheet.csv] [--audit-ok 20]
    poetry run python scripts/derived_figures.py <dir> [<dir> ...] --score sheet.csv

A ``<dir>`` is a bundle (``session_bundle.py``: the latest version of each
artifact is graded) or a replay output (``session_replay.py``:
``<bundle>/replays/<timestamp>-<model>/``, whose pulls are its bundle's,
because a replay is served from them and nothing else). It reads files and
nothing more: no database, no model, no network.

How a figure is classified
--------------------------

Every figure in a brief (percentages, ``k``/``M`` abbreviations, money and
figures under three significant digits included, which is where shares,
rates of change and medians live) is read with the precision it was printed
at: ``23%`` is anything in [22.5, 23.5], ``10.7k`` is 10,650 to 10,750,
``2,700`` is a rounding to the hundred, and ``about``/``over`` widen it (5%,
10%). Its sentence (a table cell: its header row and row label) names the
metrics it is about, through column names and a synonym table (spend is
cost, CPA names cost and conversions), and the rows or slices (a page, a
campaign, a channel). Only those are tried: that is what keeps a 23% from
matching one of thirty thousand numbers by chance. When the sentence names
no metric or no row, the heading and the sentence before fill that gap
alone ("It rose 23%"). Then the first of:

1. ``quoted``: equals, as printed, a value a pull returned: a cell of a named
   row, a ``totals``/``rates``/``subtotals``/``previous_totals`` field (Phase
   1's arithmetic). A rate (catalog ``unit: percent``) may print times 100.
2. ``derived-ok``: equals a simple derivation, recorded in ``nearest``:
   a column's sum, mean, median, min, max or top-2 to top-5 sum; for one
   metric, ``a + b``, ``a - b``, ``a / b`` within a pull (a slice's or the top
   five's share, a remainder), and ``a - b``, ``a / b``, ``(a - b) / b`` for
   the same figure over two windows of one report (newer over older) or from
   two connectors over one window (GA4 against Ads conversions); for two
   metrics of one row, slice or headline, ``a / b`` (CPA, CTR, Ads cost over
   GA4 conversions). A percentage is a share only within one window and never
   of money; a sentence that says "rose" or "fell" rules out a share and the
   other direction, one that says "of" or "drove" rules out a change; money
   is only ever money.
3. ``quoted`` (weak): nothing named matched, but the figure is not a
   percentage, has three or more significant digits and equals a pull
   number to two places: the eval gate's own provenance test
   (``tests/eval/gate.py``, ``numbers_in``).
4. ``derived-off``: within 10% of one of those quotes or derivations but
   outside its rounding: likely an arithmetic slip. The nearest one (one
   that uses a row the sentence names first) and the gap are recorded.
5. ``unexplained``: none of the above. A person decides: a wrong figure, or
   one that is not derived at all (a date, a target from the business
   context, a remembered figure, a benchmark from a web search). The ``hint``
   column says where else the figure appears when it does.

What it does not try, on purpose (each widens the search until chance
matches drown real ones): three or more operands beyond a column aggregate
(a sum of three named rows, a mean of a filtered subset, a count of rows
meeting a condition); a ratio between two metrics of different rows; rows
the sentence does not name, except through a column aggregate, and with a
row named, any aggregate but the sum; one aggregate against another (mean
over median); a change between two reports of one connector; bounds read
as bounds (``over 2,500`` is scored as within 10% of 2,500); decimal commas
in thousands (``1.234,5``) and space-grouped thousands other than the
non-breaking kinds; bare integers under 10 (list numbers, counts of things),
years, dates, times, window lengths (``28 days``) and numbers inside URLs or
paths; a pull cut mid-structure (``data_truncated``), whose numbers are
lost; and any tool output other than ``FetchData`` as a source (only as a
hint). A metric the brief calls by a name the synonym table lacks falls to
the weak test or to the sheet, which errs toward a person looking.

Nor the base a comparison states in words: "23% below this week" is scored
as the change from last week.

Measured on a synthetic account shaped like a brief's (three reports, this
week and last, five channels, 250 rows each; ``tests/test_derived_figures.py``):
every true share, change and concentration came out ``derived-ok``, and two
random percentages in 33 did, each landing on a real figure of another week
or report the sentence did not name. A chance match there is a hidden error,
which is why the sheet samples ``derived-ok`` rows too (below). A brief of
120 figures over ten 300-row pulls classifies in about a second.

The procedure for #543
----------------------

**The replay set.** The design doc fixes it at Phase 0: "10-20 bundles ...
3 runs per bundle". Neither it nor the issue says which sessions. Proposed:
the 15 most recent insights sessions that published a brief from three or
more ``ok`` pulls, at most three per project, at least five of them across
two or more connectors (joins are a derived figure Phase 1 cannot reach).
Three replays each on the model the owner's settings resolve to, so 45
briefs. Fifteen is the middle of the doc's range; 45 briefs is enough that
zero errors bounds the per-brief rate under about 7% (the rule of three),
next to the threshold below.

**On the Mac**, on a checkout of current ``main`` (``scripts/sync_main.sh``),
from ``backend/``, with ``AUDIT`` the private audit home
(``../../duct-cloud/docs/audits``, see the ``session-audit`` skill). The
bundles and replays need the database and the owners' model settings, and
each replay is a real, paid model run::

    poetry run python scripts/session_bundle.py list --agent insights --limit 60   # v×1+ published
    poetry run python scripts/session_bundle.py <id> --out "$AUDIT/bundles/<short id>"     # x15
    for b in "$AUDIT"/bundles/<the 15>; do
      for i in 1 2 3; do poetry run python scripts/session_replay.py "$b"; done
    done
    poetry run python scripts/derived_figures.py "$AUDIT"/bundles/*/replays/<YYYYMMDD>-* \\
        --csv "$AUDIT/543-derived-figures.csv" --audit-ok 20
    # grade the sheet, then, over the same directories:
    poetry run python scripts/derived_figures.py "$AUDIT"/bundles/*/replays/<YYYYMMDD>-* \\
        --score "$AUDIT/543-derived-figures.csv"

The date glob picks this batch of replays. A bundle's ``transcript.md``
shows its pulls, for the three-pull rule. The sheet must stay in the audit
home: it quotes brief sentences, and the script refuses a path inside this
checkout other than the gitignored ``.audits/``. Standard output carries
counts and short run ids only.

**Grading.** Fill ``verdict`` on every row, with ``note`` for anything worth
saying, from the run's ``tools/`` files (``grep`` the number):

* ``error``: the model derived this figure from returned rows, and it is
  wrong (a ``derived-off`` row whose nearest derivation is what it meant).
* ``ok``: derived from returned rows and right (the script missed how).
* ``not-derived``: not a derived figure (a date, a quote the script missed,
  a target, a memory, a benchmark). Leaves the count.
* ``unclear``: cannot tell. Reported apart, and as a worst case.

``--audit-ok N`` adds N randomly chosen (seeded) ``derived-ok`` rows to the
sheet. Grade them the same way: an ``error`` there is a chance match that
hid a wrong figure, and the score extrapolates that rate over every
unsampled ``derived-ok``.

**The decision**, from ``--score`` over the same directories (it classifies
again, which is deterministic, and joins the sheet on run and figure
number): errors per 100 derived figures (``derived-ok`` plus rows graded
``ok`` or ``error``; errors confirmed plus those the ``derived-ok`` sample
implies), and the share of briefs with a confirmed error. Proposed for the maintainer,
not settled: **near zero** is at most 1 error per 100 derived figures *and*
at most 1 brief in 20 carrying one: close #543 as not needed. At 2 per 100,
or 1 brief in 10, or more, the number is the baseline Phase 2 is measured
against. Between the two, record the number on the issue and measure a
fresh set before building.
"""

from __future__ import annotations

import argparse
import csv
import html
import json
import random
import re
import statistics
import sys
from collections import Counter
from collections.abc import Iterable, Iterator
from dataclasses import dataclass, field
from functools import cached_property
from pathlib import Path
from typing import Any

BACKEND = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND))

from agents.core.events import EventKind  # noqa: E402
from agents.insights.totals import entity_fields  # noqa: E402
from tests.eval.gate import numbers_in  # noqa: E402

REPO_ROOT = BACKEND.parent
#: The one place inside the checkout a sheet may be written: gitignored.
PRIVATE_DIR = REPO_ROOT / ".audits"
FETCH_TOOL = "FetchData"

QUOTED = "quoted"
DERIVED_OK = "derived-ok"
DERIVED_OFF = "derived-off"
UNEXPLAINED = "unexplained"
CLASSES = (QUOTED, DERIVED_OK, DERIVED_OFF, UNEXPLAINED)
#: The classes a person grades.
TO_GRADE = (DERIVED_OFF, UNEXPLAINED)

ERROR = "error"
OK = "ok"
NOT_DERIVED = "not-derived"
UNCLEAR = "unclear"
VERDICTS = (ERROR, OK, NOT_DERIVED, UNCLEAR)

#: A printed figure this close to a quote or derivation, beyond its rounding,
#: is a near miss. Wider and chance near-misses swamp the sheet; narrower and
#: a slip like 2,504 for 2,681 (7%, the replay in the design doc) escapes.
NEAR_MISS = 0.10
#: A derivation done on rounded operands lands a little off; this much
#: relative slack on top of the printed precision is not an error.
DERIVED_SLACK = 0.001
#: Hedged figures ("about 2,700") and bounds ("over 2,500").
HEDGE_TOLERANCE = 0.05
BOUND_TOLERANCE = 0.10
#: Concentration: "the top 3 pages", up to this many.
TOP_K = 5
#: Operands tried per sentence, headline values first. Bounds the pair search.
MAX_OPERANDS = 160
#: A value in at most this many rows of a table names those rows (a page,
#: a campaign, a page listed twice); in more, it names a slice.
ROWS_PER_NAME = 2
#: Bare integers under this are list numbers and counts of things.
SMALL_INTEGER = 10
#: The weak test is the eval gate's: three significant digits.
WEAK_SIGNIFICANT = 3
MIN_LABEL = 3
SENTENCE_CHARS = 400
SAMPLE_SEED = 543

# Proposed decision rule (module docstring).
CLOSE_PER_100 = 1.0
CLOSE_BRIEF_SHARE = 0.05
BUILD_PER_100 = 2.0
BUILD_BRIEF_SHARE = 0.10

CSV_FIELDS = (
    "run", "n", "class", "figure", "value", "sentence", "nearest", "computed", "gap_pct",
    "hint", "verdict", "note",
)

# ---------------------------------------------------------------------------
# Words: which metrics a sentence is about
# ---------------------------------------------------------------------------

#: Words in a metric name that say nothing about which metric it is.
_GENERIC = frozenset({
    "total", "totals", "value", "avg", "average", "previous", "per", "of", "the", "count",
    "num", "number", "amount", "rate", "micros", "data", "metric",
})
#: What a brief calls a metric, keyed by the word in the column name.
SYNONYMS: dict[str, frozenset[str]] = {
    "cost": frozenset({"spend", "spent", "cost", "budget"}),
    "session": frozenset({"session", "visit", "traffic"}),
    "user": frozenset({"user", "visitor", "people", "audience"}),
    "conversion": frozenset({"conversion", "converted", "signup", "lead", "purchase", "order"}),
    "click": frozenset({"click"}),
    "impression": frozenset({"impression", "view"}),
    "revenue": frozenset({"revenue", "sale", "income"}),
    "position": frozenset({"position", "rank", "ranking"}),
    "ctr": frozenset({"ctr", "click-through", "clickthrough"}),
    "bounce": frozenset({"bounce"}),
    "engagement": frozenset({"engagement", "engaged"}),
}
#: A ratio the brief names whose parts are columns: naming it names them.
RATIO_PARTS: dict[str, tuple[str, ...]] = {
    "cpa": ("cost", "conversion"),
    "cpc": ("cost", "click"),
    "cpm": ("cost", "impression"),
    "ctr": ("click", "impression"),
    "roas": ("revenue", "cost", "conversion"),
    "aov": ("revenue", "conversion"),
    "cvr": ("conversion", "click", "session"),
}
#: What a metric's values are, which decides how a figure may print them:
#: a rate as a percentage, money only beside a currency sign.
MONEY_UNIT, RATE_UNIT, MULTIPLE_UNIT, COUNT_UNIT = "money", "rate", "multiple", "count"
#: The catalog's ``unit`` (agents/insights/catalog), where the entity is in it.
_CATALOG_UNITS = {"currency": MONEY_UNIT, "percent": RATE_UNIT, "ratio": MULTIPLE_UNIT}
#: Otherwise, words in the metric's name.
_RATE_WORDS = frozenset({"rate", "ctr", "percent", "pct", "share"})
_MONEY_WORDS = frozenset({"cost", "spend", "revenue", "cpa", "cpc", "cpm", "budget", "price", "aov", "micros"})
_MULTIPLE_WORDS = frozenset({"roas", "multiplier", "ratio"})


#: A percentage in a sentence with these words and none of the other list is a
#: change; with the other list and none of these, a share. With both or
#: neither it may be either. Without this a "rose 25%" matches some row's share.
CHANGE_WORDS = frozenset({
    "rose", "rise", "risen", "grew", "grow", "growth", "fell", "fall", "fallen", "drop", "dropped",
    "decline", "declined", "increase", "increased", "decrease", "decreased", "jump", "jumped", "climb",
    "climbed", "slip", "slipped", "up", "down", "change", "changed", "vs", "versus", "compared", "wow",
    "week-over-week", "month-over-month", "year-over-year", "mom", "yoy", "higher", "lower", "more", "less",
})
#: Which way a change went: a "rose 23%" is never a fall of 23%.
RISE_WORDS = frozenset({
    "rose", "rise", "risen", "grew", "grow", "growth", "increase", "increased", "jump", "jumped",
    "climb", "climbed", "up", "higher", "gained", "gain",
})
FALL_WORDS = frozenset({
    "fell", "fall", "fallen", "drop", "dropped", "decline", "declined", "decrease", "decreased",
    "slip", "slipped", "down", "lower", "lost", "shrank",
})
SHARE_WORDS = frozenset({
    "of", "share", "accounted", "account", "drove", "drive", "took", "made", "make", "represent",
    "represented", "portion", "half", "came", "concentrated", "coverage",
})


def _singular(word: str) -> str:
    return word[:-1] if len(word) > 3 and word.endswith("s") and not word.endswith("ss") else word


def words(text: str) -> set[str]:
    out = {_singular(w) for w in re.findall(r"[a-z][a-z\-]*", text.lower())}
    for name, parts in RATIO_PARTS.items():
        if name in out:
            out.update(parts)
    return out


def metric_words(name: str) -> set[str]:
    """The words that identify a metric column, synonyms included."""
    own = {_singular(w) for w in re.split(r"[_.\s]+", name.lower()) if w} - _GENERIC
    out = set(own)
    for word in own:
        out |= SYNONYMS.get(word, frozenset())
        out |= set(RATIO_PARTS.get(word, ()))
    return out


def unit_of(entity: str, metric: str) -> str:
    unit = (entity_fields(entity).get(metric) or {}).get("unit")
    if unit:
        return _CATALOG_UNITS.get(unit, COUNT_UNIT)
    parts = set(re.split(r"[_.\s]+", metric.lower()))
    if parts & _RATE_WORDS:
        return RATE_UNIT
    if parts & _MONEY_WORDS or (metric.endswith("_value") and "conversion" in metric):
        return MONEY_UNIT
    if parts & _MULTIPLE_WORDS:
        return MULTIPLE_UNIT
    return COUNT_UNIT


# ---------------------------------------------------------------------------
# Pulls
# ---------------------------------------------------------------------------

_ROW_HEADER = re.compile(r"^\[(\d+)\]\{([^}]*)\}\n")


@dataclass(frozen=True)
class Value:
    """One number a pull returned, and where."""

    value: float
    metric: str
    key: str     # the slice it belongs to; "" for a headline figure
    where: str   # its path in the envelope, for the sheet


@dataclass
class Table:
    columns: list[str]
    rows: list[dict[str, Any]]

    def labels(self, row: dict[str, Any]) -> str:
        return " / ".join(str(v) for v in row.values() if isinstance(v, str) and v)

    @cached_property
    def identifying(self) -> frozenset[str]:
        """Values that name a row: a page, a campaign. A value most rows share
        (the channel of a page) names a slice, which ``subtotals`` covers;
        letting it name rows would make every row of that slice an operand."""
        seen = Counter(v for r in self.rows for v in r.values() if isinstance(v, str))
        return frozenset(v for v, n in seen.items() if n <= ROWS_PER_NAME)


@dataclass
class Pull:
    id: str
    entity: str
    connector: str
    envelope: dict[str, Any]
    scalars: list[Value] = field(default_factory=list)
    tables: list[Table] = field(default_factory=list)


def _number(text: str) -> float | int | str | None:
    if text in ("", "null", "None"):
        return None
    try:
        return int(text)
    except ValueError:
        pass
    try:
        return float(text)
    except ValueError:
        return text


def unfold(text: str) -> list[dict[str, Any]] | None:
    """Rows from the compactor's folded table (``[N]{col:type,...}`` and CSV,
    ``agents/core/compaction.py``), or None when ``text`` is not one."""
    match = _ROW_HEADER.match(text)
    if not match:
        return None
    columns = [spec.rsplit(":", 1)[0] for spec in match.group(2).split(",") if spec]
    rows = []
    for cells in csv.reader(text[match.end():].splitlines()):
        if len(cells) == len(columns):
            rows.append({c: _number(v) for c, v in zip(columns, cells)})
    return rows


def _flatten(row: dict[str, Any], prefix: str = "") -> dict[str, Any]:
    out: dict[str, Any] = {}
    for k, v in row.items():
        name = f"{prefix}{k}"
        if isinstance(v, dict):
            out.update(_flatten(v, f"{name}."))
        else:
            out[name] = v
    return out


def _is_number(v: Any) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def read_pull(body: Any) -> Pull | None:
    """A FetchData body as values with provenance, folded rows unfolded.

    None for a pull that returned nothing to quote (an error, a refusal)."""
    if isinstance(body, str):
        try:
            body = json.loads(body)
        except ValueError:
            return None
    if not isinstance(body, dict) or body.get("status") != "ok":
        return None
    entity = str(body.get("entity_id") or "")
    pull = Pull(
        id=f"{entity}:{body.get('date_from', '')}:{body.get('date_to', '')}",
        entity=entity,
        connector=str(body.get("connector_id") or entity.split("_", 1)[0]),
        envelope={},
    )

    def walk(node: Any, path: list[str]) -> Any:
        if isinstance(node, str):
            rows = unfold(node)
            if rows is None:
                return node
            node = rows
        if isinstance(node, list) and node and all(isinstance(r, dict) for r in node):
            rows = [_flatten(r) for r in node]
            columns = list(dict.fromkeys(c for r in rows for c in r))
            pull.tables.append(Table(columns, rows))
            return rows
        if isinstance(node, dict):
            return {k: walk(v, [*path, str(k)]) for k, v in node.items()}
        if _is_number(node) and path:
            pull.scalars.append(_scalar(path, float(node)))
        return node

    pull.envelope = walk(body, [])
    return pull


def _scalar(path: list[str], value: float) -> Value:
    """``totals.sessions``, ``rates.bounce_rate.value``,
    ``subtotals.channel.Organic Search.sessions``: which metric, which slice."""
    parts = [p for p in path if p != "data"]
    if len(parts) > 1 and parts[-1] == "value":
        parts = parts[:-1]
    metric = parts[-1] if parts else ""
    key = parts[2] if parts and parts[0] == "subtotals" and len(parts) >= 4 else ""
    return Value(value, metric, key, ".".join(path))


def pulls_from_events(events: list[dict[str, Any]]) -> list[Pull]:
    """Every ``ok`` FetchData result in a run, once per resolved window."""
    out: dict[str, Pull] = {}
    for ev in events:
        data = ev.get("data") or {}
        if ev.get("kind") == EventKind.TOOL_RESULT and data.get("name") == FETCH_TOOL:
            pull = read_pull(data.get("result"))
            if pull is not None:
                out.setdefault(pull.id, pull)
    return list(out.values())


# ---------------------------------------------------------------------------
# Figures in a brief
# ---------------------------------------------------------------------------

_MONTH = (
    r"(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?"
    r"|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)"
)
# Spans that hold digits and no figure: blanked before the scan, keeping offsets.
_NOT_FIGURES = re.compile(
    r"https?://\S+|www\.\S+"
    r"|(?<![\w])/[\w\-./%?=&#]+"
    r"|\b\d{4}-\d{2}-\d{2}(?:T[\d:.]+Z?)?\b"
    r"|\b\d{1,2}/\d{1,2}(?:/\d{2,4})?\b"
    r"|\b\d{1,2}:\d{2}(?::\d{2})?\b"
    rf"|\b{_MONTH}\.?\s+\d{{1,2}}(?:st|nd|rd|th)?(?:\s*[-–]\s*\d{{1,2}})?(?:,?\s+\d{{4}})?\b"
    rf"|\b\d{{1,2}}(?:st|nd|rd|th)?(?:\s*[-–]\s*\d{{1,2}})?\s+{_MONTH}\b(?:\s+\d{{4}})?"
    r"|\b\d{1,3}[-\s](?:day|week|month|quarter|year)s?\b"
    r"|\btop[-\s]\d{1,3}\b"
    r"|^\s*\d{1,2}[.)]\s",
    re.IGNORECASE | re.MULTILINE,
)
_FIGURE = re.compile(
    r"(?<![\w/:#@.,])(?<!\d[.,])"
    r"(?P<sign>[+\-−–])?"
    r"(?P<cur>[€$£¥]|US\$|USD\s|EUR\s|GBP\s)?"
    r"(?P<num>\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d{1,3}(?:[\u00a0\u202f]\d{3})+(?:\.\d+)?|\d+,\d{1,2}(?!\d)|\d+(?:\.\d+)?)"
    r"(?P<suf>\s?%|\s?(?:pp|p\.p\.)(?![\w])|\s(?:percentage points?|points?|percent)\b"
    r"|[xX×](?![\w])|[kK](?![\w])|(?:m|M|mn|MM)(?![\w])|(?:bn|B)(?![\w])"
    r"|\s(?:million|billion|thousand)\b)?"
    r"(?P<cur2>\s?[€$£])?"
    r"(?![\w%])",
)
_HEDGE = re.compile(r"(?:about|around|roughly|approximately|approx\.?|nearly|almost|close to|some|~|≈)\s*$", re.I)
_BOUND = re.compile(
    r"(?:over|more than|above|at least|exceeding|under|less than|below|fewer than|up to)\s*$", re.I
)

PERCENT = "percent"
POINTS = "points"
MULTIPLE = "multiple"
MONEY = "money"
PLAIN = "plain"


@dataclass(frozen=True)
class Figure:
    text: str
    value: float          # magnitude, in the units printed (23 for 23%)
    tolerance: float      # half the last printed digit, widened for hedges
    kind: str
    significant: int
    sentence: str
    #: What names the figure's metric and row: the sentence, or a table
    #: cell's header and row label; ``wider`` adds the heading and, for
    #: prose, the sentence before ("It rose 23%").
    context: str
    wider: str


def _scale(suffix: str) -> tuple[str, float]:
    s = suffix.strip().lower()
    if s in ("%", "percent"):
        return PERCENT, 1.0
    if s in ("pp", "p.p.", "percentage point", "percentage points", "point", "points"):
        return POINTS, 1.0
    if s in ("x", "×"):
        return MULTIPLE, 1.0
    if s in ("k", "thousand"):
        return PLAIN, 1e3
    if s in ("m", "mn", "mm", "million"):
        return PLAIN, 1e6
    if s in ("bn", "b", "billion"):
        return PLAIN, 1e9
    return PLAIN, 1.0


def parse_figure(match: re.Match[str], line: str) -> tuple[float, float, str, int] | None:
    """``(magnitude, tolerance, kind, significant digits)``, or None to skip."""
    raw = match.group("num")
    decimal_comma = re.fullmatch(r"\d+,\d{1,2}", raw) is not None
    digits = raw.replace(",", ".") if decimal_comma else re.sub(r"[,\u00a0\u202f]", "", raw)
    whole, _, decimals = digits.partition(".")
    kind, scale = _scale(match.group("suf") or "")
    if (match.group("cur") or match.group("cur2")) and kind == PLAIN:
        kind = MONEY
    value = float(digits) * scale
    bare = kind == PLAIN and scale == 1.0 and not decimals
    if bare and int(whole) < SMALL_INTEGER:
        return None
    if bare and 1900 <= int(whole) <= 2100 and "," not in raw:
        return None  # a year
    significant = len((whole + decimals).lstrip("0")) or 1
    tolerance = 0.5 * 10 ** -len(decimals) * scale
    if not decimals and scale == 1.0 and len(whole) >= 4:
        zeros = len(whole) - len(whole.rstrip("0"))
        if zeros >= 2:  # 2,700 is a rounding, 2,681 is not
            tolerance = max(tolerance, 0.5 * 10**zeros)
    before = line[: match.start()]
    if _HEDGE.search(before):
        tolerance = max(tolerance, HEDGE_TOLERANCE * value)
    elif _BOUND.search(before):
        tolerance = max(tolerance, BOUND_TOLERANCE * value)
    return value, tolerance, kind, significant


def brief_text(content: str) -> str:
    """Markdown or HTML as lines of text, tables as ``|``-separated rows."""
    text = content or ""
    if re.search(r"<(?:p|div|h\d|li|table|td|span|section|br)\b", text, re.I):
        text = re.sub(r"(?is)<(script|style)\b.*?</\1>", " ", text)
        text = re.sub(r"(?i)<br\s*/?>|</(?:p|div|h\d|li|tr|section|ul|ol|table|thead|tbody)>", "\n", text)
        text = re.sub(r"(?i)<t[dh]\b[^>]*>", "| ", text)
        text = re.sub(r"(?i)<h(\d)\b[^>]*>", lambda m: "\n" + "#" * int(m.group(1)) + " ", text)
        text = re.sub(r"<[^>]+>", " ", text)
        text = html.unescape(text)
    text = re.sub(r"<!--.*?-->", " ", text, flags=re.S)
    text = re.sub(r"!?\[([^\]]*)\]\([^)]*\)", r"\1", text)
    text = re.sub(r"\*\*|__|`", "", text)
    return text


_SENTENCE = re.compile(r"(?<=[.!?;])\s+(?=[^a-z0-9])")


def _cells(line: str) -> list[str]:
    return [c.strip() for c in line.strip().strip("|").split("|")]


def brief_figures(content: str) -> list[Figure]:
    """Every figure in a brief, with the words that say what it is about."""
    out: list[Figure] = []
    heading = ""
    header: list[str] = []
    previous = ""
    for line in brief_text(content).splitlines():
        stripped = line.strip()
        if not stripped:
            header = []
            continue
        if stripped.startswith("#"):
            heading, header, previous = stripped.lstrip("# "), [], ""
        if stripped.count("|") >= 2 or (stripped.startswith("|") and stripped.endswith("|")):
            cells = _cells(stripped)
            if all(re.fullmatch(r":?-{2,}:?", c) or not c for c in cells):
                continue
            if not header:
                header = cells
                units = [(c, c) for c in cells]
            else:
                # The whole header, not the cell's column alone: a "Share"
                # column is a share of the metric in the column beside it.
                label = " ".join(c for c in cells if not re.search(r"\d", c))
                units = [(c, f"{' '.join(header)} {label} {cells[0]}") for c in cells]
            for cell, context in units:
                out.extend(_scan(cell, stripped, context, f"{heading} {context}"))
            continue
        header = []
        for sentence in _SENTENCE.split(stripped):
            out.extend(_scan(sentence, sentence, sentence, f"{heading} {previous} {sentence}"))
            previous = sentence
    return out


def _scan(text: str, sentence: str, context: str = "", wider: str = "") -> Iterator[Figure]:
    masked = _NOT_FIGURES.sub(lambda m: " " * len(m.group(0)), text)
    for match in _FIGURE.finditer(masked):
        parsed = parse_figure(match, masked)
        if parsed is None:
            continue
        value, tolerance, kind, significant = parsed
        yield Figure(
            text=text[match.start():match.end()].strip(),
            value=value, tolerance=tolerance, kind=kind, significant=significant,
            sentence=sentence[:SENTENCE_CHARS], context=context, wider=wider or context,
        )


# ---------------------------------------------------------------------------
# Candidates: the quotes and derivations a sentence could mean
# ---------------------------------------------------------------------------

QUOTE = "quote"
AGGREGATE = "aggregate"
SUM, DIFF, RATIO, CHANGE = "a + b", "a - b", "a / b", "(a - b) / b"
SCALAR, CELL, AGG = "scalar", "cell", "aggregate"
ALL_OPS = frozenset({SUM, DIFF, RATIO, CHANGE})
COMPARE_OPS = frozenset({DIFF, RATIO, CHANGE})
PART_OPS = frozenset({DIFF, RATIO})
NO_OPS: frozenset[str] = frozenset()


@dataclass(frozen=True)
class Operand:
    """A value a derivation may start from: as returned, or a column aggregate."""

    value: float
    metric: str   # "sessions" for totals.sessions, a sessions cell and previous.sessions alike
    key: str      # the row or slice; "" for the headline
    role: str     # what it is within its pull, the same across windows: "totals.sessions", "median(sessions)"
    pull: str
    entity: str
    window: str
    source: str   # SCALAR, CELL or AGG
    unit: str
    connector: str
    table: int = -1
    fn: str = ""

    @property
    def whole(self) -> bool:
        """A total a part can be a share of: a headline figure or a column sum."""
        return (self.source == SCALAR and not self.key) or self.fn == "sum"

    @property
    def part(self) -> bool:
        return self.source != AGG or self.fn in ("sum", "max") or self.fn.startswith("top")

    @property
    def label(self) -> str:
        if self.source == CELL:
            return f"{self.pull} row '{self.key}' {self.role}"
        return f"{self.pull} {self.role}"


def pair_ops(a: Operand, b: Operand) -> frozenset[str]:
    """Which operators make sense between two operands, so that only figures a
    brief could mean are tried: chance matches grow with every pair allowed.

    One metric: the same figure over two windows of one report (week over
    week), or from two sources over one window (GA4's conversions against
    Ads'); within a pull, anything between returned values (a slice against
    the total, this period against ``previous``, one named row against
    another), and a part of a column over its whole (the top five's share,
    the largest row's), never one aggregate against another (a mean over a
    median matches everything). Two metrics: a ratio within one row, slice
    or headline (CPA, CTR), within a pull or across pulls over one window
    (Ads cost over GA4 conversions), and between two sums of one table."""
    aggregate = AGG in (a.source, b.source)
    if a.metric == b.metric:
        if a.pull != b.pull:
            if a.key != b.key or a.role != b.role:
                return NO_OPS
            if a.entity == b.entity:
                return COMPARE_OPS
            two_sources = a.connector != b.connector and a.window == b.window and not aggregate
            return COMPARE_OPS if two_sources else NO_OPS
        if not aggregate:
            # A slice against its total is a share or the rest, not a change.
            return ALL_OPS if a.whole == b.whole else PART_OPS
        return frozenset({RATIO}) if a.part and b.whole and a.role != b.role else NO_OPS
    if a.key != b.key:
        return NO_OPS
    if aggregate:
        same_sums = a.table == b.table and a.pull == b.pull and a.fn == b.fn == "sum"
        return frozenset({RATIO}) if same_sums else NO_OPS
    return frozenset({RATIO}) if a.pull == b.pull or a.window == b.window else NO_OPS


def _earlier(a: Operand, b: Operand) -> bool:
    """Whether ``a`` is the older of two periods: a change is new against
    old, so ``(a - b) / b`` is only tried with ``b`` the older one. Two rows
    or two sources of one window have no order and are tried both ways."""
    a_prev, b_prev = a.role.startswith("previous"), b.role.startswith("previous")
    if a_prev != b_prev:
        return a_prev
    a_end, b_end = a.window.split(":")[::-1], b.window.split(":")[::-1]
    return a_end < b_end


@dataclass(frozen=True)
class Candidate:
    value: float
    op: str          # QUOTE, AGGREGATE or one of the binary operators
    a: Operand
    b: Operand | None = None

    def describe(self) -> str:
        if self.b is None:
            return self.a.label
        if self.op == CHANGE:
            return f"({self.a.label} - {self.b.label}) / {self.b.label}"
        return f"{self.a.label} {self.op[2]} {self.b.label}"

    def scales(self, kind: str) -> tuple[float, ...]:
        """How a printed figure of ``kind`` may show this value: a share or a
        change as a percentage, a rate as returned or times 100, money only
        from money (a count beside a euro sign is a coincidence)."""
        a, b = self.a, self.b
        if kind in (PERCENT, POINTS):
            if self.op == RATIO and b is not None:
                # A share is over one window; money over anything is a price.
                share = a.window == b.window and MONEY_UNIT not in (a.unit, b.unit)
                return (100.0,) if share else ()
            if self.op == CHANGE:
                return (100.0,)
            return (100.0, 1.0) if a.unit == RATE_UNIT and (b is None or b.unit == RATE_UNIT) else ()
        if kind == MULTIPLE:
            if self.op == RATIO:
                return (1.0,)
            return (1.0,) if b is None and a.unit in (MULTIPLE_UNIT, RATE_UNIT) else ()
        if self.op == CHANGE:
            return ()
        if kind == MONEY:
            if self.op == RATIO:
                return (1.0,) if a.unit == MONEY_UNIT and b is not None and b.unit != MONEY_UNIT else ()
            return (1.0,) if a.unit == MONEY_UNIT else ()
        return (1.0,)


def _aggregates(pull: Pull, index: int, column: str) -> list[Operand]:
    table = pull.tables[index]
    values = [float(r[column]) for r in table.rows if _is_number(r.get(column))]
    if len(values) < 2:
        return []
    top = sorted(values, reverse=True)
    found = [
        ("sum", sum(values)), ("mean", statistics.fmean(values)), ("median", statistics.median(values)),
        ("max", top[0]), ("min", top[-1]),
        *((f"top{k}", sum(top[:k])) for k in range(2, min(TOP_K, len(top) - 1) + 1)),
    ]
    window = pull.id.split(":", 1)[-1]
    metric = column.removeprefix("previous.")
    unit = unit_of(pull.entity, metric)
    return [
        Operand(value, metric, "", f"{fn}({column})", pull.id, pull.entity, window, AGG, unit, pull.connector,
                index, fn)
        for fn, value in found
    ]


class Run:
    """One brief and the pulls it was written from."""

    def __init__(self, run_id: str, brief: str, pulls: list[Pull], context: dict[str, str]):
        self.id = run_id
        self.brief = brief
        self.pulls = pulls
        self.context = context
        self.known = numbers_in([p.envelope for p in pulls])
        self.metrics: dict[str, set[str]] = {}
        for pull in pulls:
            for v in pull.scalars:
                self.metrics.setdefault(v.metric, metric_words(v.metric))
            for t in pull.tables:
                for c in t.columns:
                    self.metrics.setdefault(c, metric_words(c.rsplit(".", 1)[-1]))
        labels = {
            v for pull in pulls for t in pull.tables for r in t.rows for v in r.values()
            if isinstance(v, str) and len(v) >= MIN_LABEL
        } | {v.key for pull in pulls for v in pull.scalars if len(v.key) >= MIN_LABEL}
        # Whole words only: "Other" is not in "another", "Direct" not in
        # "directly". A path also answers to its last segment ("pricing").
        self._labels: list[tuple[str, re.Pattern[str]]] = []
        for label in sorted(labels):
            lowered = label.lower()
            tail = lowered.rstrip("/").rsplit("/", 1)[-1]
            spellings = [lowered] + ([tail] if len(tail) >= 4 and tail != lowered else [])
            pattern = "|".join(re.escape(s) for s in spellings)
            self._labels.append((label, re.compile(rf"(?<!\w)(?:{pattern})(?!\w)")))
        self._cache: dict[tuple[frozenset[str], frozenset[str]], list[Candidate]] = {}
        self._about: dict[str, tuple[frozenset[str], frozenset[str]]] = {}
        self._context_figures: dict[str, list[float]] | None = None

    def context_figures(self) -> dict[str, list[float]]:
        if self._context_figures is None:
            self._context_figures = {
                source: [f.value for f in _scan(text, "", "")] for source, text in self.context.items()
            }
        return self._context_figures

    def about(self, context: str) -> tuple[frozenset[str], frozenset[str]]:
        """The metrics and the row or slice labels a sentence names."""
        if context not in self._about:
            said = words(context)
            metrics = frozenset(m for m, ws in self.metrics.items() if ws and ws & said)
            low = context.lower()
            keys = frozenset(label for label, pattern in self._labels if pattern.search(low))
            self._about[context] = (metrics, keys)
        return self._about[context]

    def candidates(self, metrics: frozenset[str], keys: frozenset[str]) -> list[Candidate]:
        sig = (metrics, keys)
        if sig not in self._cache:
            self._cache[sig] = list(self._enumerate(metrics, keys))
        return self._cache[sig]

    def _enumerate(self, metrics: frozenset[str], keys: frozenset[str]) -> Iterator[Candidate]:
        if not metrics:
            return
        operands: list[Operand] = []
        for pull in self.pulls:
            window = pull.id.split(":", 1)[-1]
            for v in pull.scalars:
                if v.metric in metrics and (not v.key or v.key in keys):
                    operands.append(Operand(
                        v.value, v.metric, v.key, v.where, pull.id, pull.entity, window, SCALAR,
                        unit_of(pull.entity, v.metric), pull.connector,
                    ))
            for index, t in enumerate(pull.tables):
                for r in t.rows:
                    if not any(v in keys and v in t.identifying for v in r.values() if isinstance(v, str)):
                        continue
                    label = t.labels(r)
                    for c in t.columns:
                        metric = c.removeprefix("previous.")
                        if c in metrics and _is_number(r.get(c)):
                            operands.append(Operand(
                                float(r[c]), metric, label, c, pull.id, pull.entity, window, CELL,
                                unit_of(pull.entity, metric), pull.connector, index,
                            ))
        # A sentence that names a row or slice is about it: of the column
        # aggregates only the sum stays, the whole its share is of. A top-two
        # share of another report would otherwise explain its percentage.
        for pull in self.pulls:
            for index, t in enumerate(pull.tables):
                for c in t.columns:
                    if c in metrics:
                        operands += [a for a in _aggregates(pull, index, c) if not keys or a.fn == "sum"]
        operands = operands[:MAX_OPERANDS]
        for op in operands:
            yield Candidate(op.value, AGGREGATE if op.source == AGG else QUOTE, op)
        for i, a in enumerate(operands):
            for j, b in enumerate(operands):
                ops = pair_ops(a, b) if i != j else NO_OPS
                if not ops:
                    continue
                if SUM in ops and i < j:
                    yield Candidate(a.value + b.value, SUM, a, b)
                if DIFF in ops and i < j:
                    yield Candidate(a.value - b.value, DIFF, a, b)
                if b.value and CHANGE in ops and not _earlier(a, b):
                    yield Candidate((a.value - b.value) / b.value, CHANGE, a, b)
                if b.value and RATIO in ops:
                    yield Candidate(a.value / b.value, RATIO, a, b)


# ---------------------------------------------------------------------------
# Classification
# ---------------------------------------------------------------------------


@dataclass
class Graded:
    run: str
    n: int
    figure: Figure
    cls: str
    nearest: str = ""
    computed: float | None = None
    gap: float | None = None
    hint: str = ""


def _gap(figure: Figure, cand: Candidate) -> tuple[float, float] | None:
    """``(absolute gap, shown value)`` at the best scale, or None."""
    best = None
    for s in cand.scales(figure.kind):
        shown = abs(cand.value) * s
        gap = abs(shown - figure.value)
        if best is None or gap < best[0]:
            best = (gap, shown)
    return best


@dataclass
class _Search:
    quote: tuple[Candidate, float] | None = None
    derived: tuple[Candidate, float] | None = None
    nearest: tuple[float, Candidate, float] | None = None  # (gap, candidate, shown)


def _names_a_row(cand: Candidate) -> bool:
    return bool(cand.a.key or (cand.b is not None and cand.b.key))


def reading(figure: Figure) -> tuple[str, int]:
    """What the sentence calls a percentage: (CHANGE, RATIO or "" for both or
    neither; +1 for a rise, -1 for a fall, 0 when it does not say)."""
    if figure.kind not in (PERCENT, POINTS):
        return "", 0
    said = set(re.findall(r"[a-z][a-z\-]*", figure.context.lower()))
    change, share = bool(said & CHANGE_WORDS), bool(said & SHARE_WORDS)
    rise, fall = bool(said & RISE_WORDS), bool(said & FALL_WORDS)
    kind = CHANGE if change and not share else RATIO if share and not change else ""
    return kind, (1 if rise and not fall else -1 if fall and not rise else 0)


def _search(figure: Figure, cands: list[Candidate]) -> _Search:
    """The first quote and first derivation within the figure's rounding,
    and the nearest candidate outside it. When the sentence names a row or
    slice, a near miss that uses it beats a closer one that does not:
    "Paid Search drove 32%" means Paid Search's share, whatever else is near."""
    out = _Search()
    slack = DERIVED_SLACK * figure.value
    rank: tuple[bool, float] | None = None
    kind, direction = reading(figure)
    ruled_out = {CHANGE: RATIO, RATIO: CHANGE}.get(kind)
    for cand in cands:
        if cand.op == ruled_out or (cand.op == CHANGE and direction * cand.value < 0):
            continue
        found = _gap(figure, cand)
        if found is None:
            continue
        gap, shown = found
        if gap <= figure.tolerance + (0 if cand.op == QUOTE else slack) + 1e-9:
            if cand.op == QUOTE:
                out.quote = (cand, shown)
                return out
            out.derived = out.derived or (cand, shown)
            continue
        mine = (not _names_a_row(cand), gap)
        if gap <= NEAR_MISS * max(shown, figure.value) and (rank is None or mine < rank):
            rank, out.nearest = mine, (gap, cand, shown)
    return out


def classify(run: Run, n: int, figure: Figure) -> Graded:
    """The sentence first, then the wider context: the sentence before names
    rows this one does not mean, so it is only read when this one is silent,
    and only for what this one lacks: a metric ("It rose 23%") or a row."""
    nearest = None
    metrics, keys = run.about(figure.context)
    signatures = [(metrics, keys)]
    if figure.wider != figure.context:
        wide_metrics, wide_keys = run.about(figure.wider)
        signatures.append((metrics or wide_metrics, keys or wide_keys))
    for signature in dict.fromkeys(signatures):
        found = _search(figure, run.candidates(*signature))
        if found.quote:
            return Graded(run.id, n, figure, QUOTED, found.quote[0].describe(), found.quote[1], 0.0)
        if found.derived:
            return Graded(run.id, n, figure, DERIVED_OK, found.derived[0].describe(), found.derived[1], 0.0)
        nearest = nearest or found.nearest
    weak = figure.kind not in (PERCENT, POINTS) and figure.significant >= WEAK_SIGNIFICANT
    if weak and round(figure.value, 2) in run.known:
        return Graded(run.id, n, figure, QUOTED, "a pull number (unnamed metric)", figure.value, 0.0)
    if nearest is not None:
        _, cand, shown = nearest
        return Graded(
            run.id, n, figure, DERIVED_OFF, cand.describe(), shown,
            (figure.value - shown) / shown if shown else None, hint(run, figure),
        )
    return Graded(run.id, n, figure, UNEXPLAINED, hint=hint(run, figure))


def hint(run: Run, figure: Figure) -> str:
    """Where else the figure appears: the business context, memory, the
    question, another tool's output. A pointer for the grader, not a verdict."""
    found = [
        source for source, values in run.context_figures().items()
        if any(abs(v - figure.value) <= figure.tolerance + 1e-9 for v in values)
    ]
    return "also in: " + ", ".join(found) if found else ""


def grade(run: Run) -> list[Graded]:
    return [classify(run, n, f) for n, f in enumerate(brief_figures(run.brief), 1)]


# ---------------------------------------------------------------------------
# Runs on disk
# ---------------------------------------------------------------------------


def _short(conversation_id: str) -> str:
    return str(conversation_id).replace("-", "")[:8]


def _context(bundle: dict[str, Any]) -> dict[str, str]:
    """Text the model read that is not a pull, by source name, for hints."""
    out: dict[str, str] = {}
    for ev in bundle.get("events", []):
        kind, data = ev.get("kind"), ev.get("data") or {}
        if kind == EventKind.CONTEXT:
            for name, text in (data.get("blocks") or {}).items():
                if isinstance(text, str) and text:
                    out[name] = text
        elif kind == EventKind.USER:
            content = data.get("content")
            out["question"] = out.get("question", "") + " " + (
                content if isinstance(content, str) else json.dumps(content, default=str)
            )
        elif kind == EventKind.TOOL_RESULT and data.get("name") != FETCH_TOOL:
            result = data.get("result")
            text = result if isinstance(result, str) else json.dumps(result, default=str)
            name = f"tool {data.get('name', '')}"
            out[name] = out.get(name, "") + " " + text
    return out


def _latest_artifacts(bundle: dict[str, Any]) -> list[dict[str, Any]]:
    latest: dict[str, dict[str, Any]] = {}
    for a in bundle.get("artifacts", []):
        group = str(a.get("group_id") or a.get("id"))
        if a.get("content") and (group not in latest or a.get("version", 0) > latest[group].get("version", 0)):
            latest[group] = a
    return list(latest.values())


def _replay_brief(replay_dir: Path) -> str:
    events_file = replay_dir / "events.json"
    if events_file.is_file():
        events = json.loads(events_file.read_text(encoding="utf-8"))
        versions = [e for e in events if e.get("event") == "artifact_version"]
        if versions:
            return str((versions[-1].get("payload") or {}).get("content") or "")
    files = sorted(replay_dir.glob("brief-v*.*"), key=lambda p: p.stat().st_mtime)
    return files[-1].read_text(encoding="utf-8") if files else ""


def load_runs(path: Path) -> list[Run]:
    """The runs in a bundle or replay directory (empty for anything else)."""
    if (path / "replay.json").is_file():
        bundle_file = path.parent.parent / "bundle.json"
        if not bundle_file.is_file():
            print(f"skip {path.name}: no bundle.json two levels up", file=sys.stderr)
            return []
        bundle = json.loads(bundle_file.read_text(encoding="utf-8"))
        meta = json.loads((path / "replay.json").read_text(encoding="utf-8"))
        context = _context(bundle)
        if meta.get("prompt"):
            context["question"] = str(meta["prompt"])
        brief = _replay_brief(path)
        if not brief:
            # A replay that wrote no brief is a run with nothing to count,
            # not a run with no errors: say so, so the brief count is honest.
            print(f"skip {path.name}: the replay published no brief", file=sys.stderr)
            return []
        short = _short(bundle["conversation"]["id"])
        return [Run(f"{short}/replay/{path.name}", brief, pulls_from_events(bundle["events"]), context)]
    if (path / "bundle.json").is_file():
        bundle = json.loads((path / "bundle.json").read_text(encoding="utf-8"))
        pulls = pulls_from_events(bundle["events"])
        context = _context(bundle)
        short = _short(bundle["conversation"]["id"])
        return [
            Run(f"{short}/v{a.get('version', 1)}-{_short(a.get('group_id') or a.get('id'))[:4]}",
                a["content"], pulls, context)
            for a in _latest_artifacts(bundle)
        ]
    print(f"skip {path}: neither a bundle nor a replay directory", file=sys.stderr)
    return []


# ---------------------------------------------------------------------------
# Output
# ---------------------------------------------------------------------------


def counts(graded: Iterable[Graded]) -> dict[str, int]:
    out = dict.fromkeys(CLASSES, 0)
    for g in graded:
        out[g.cls] += 1
    return out


def summary_line(label: str, graded: list[Graded]) -> str:
    c = counts(graded)
    return (
        f"{label:<44} figures {len(graded):>4}  quoted {c[QUOTED]:>4}  derived-ok {c[DERIVED_OK]:>4}  "
        f"derived-off {c[DERIVED_OFF]:>3}  unexplained {c[UNEXPLAINED]:>3}"
    )


def sheet_rows(graded: list[Graded], audit_ok: int) -> list[Graded]:
    rows = [g for g in graded if g.cls in TO_GRADE]
    ok = [g for g in graded if g.cls == DERIVED_OK]
    rows += random.Random(SAMPLE_SEED).sample(ok, min(audit_ok, len(ok)))
    return sorted(rows, key=lambda g: (g.run, g.n))


def check_private(path: Path) -> None:
    """Refuse a sheet inside this checkout, outside the gitignored audit dir.

    The sheet quotes customer briefs; this repository is public."""
    resolved = path.resolve()
    if resolved.is_relative_to(REPO_ROOT) and not resolved.is_relative_to(PRIVATE_DIR):
        raise SystemExit(f"refusing to write the sheet inside the repository: {path} (use the audit home)")


def write_sheet(path: Path, rows: list[Graded]) -> None:
    check_private(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=CSV_FIELDS)
        writer.writeheader()
        for g in rows:
            writer.writerow({
                "run": g.run, "n": g.n, "class": g.cls, "figure": g.figure.text,
                "value": f"{g.figure.value:g}", "sentence": g.figure.sentence, "nearest": g.nearest,
                "computed": "" if g.computed is None else f"{g.computed:.6g}",
                "gap_pct": "" if g.gap is None else f"{g.gap * 100:+.1f}",
                "hint": g.hint, "verdict": "", "note": "",
            })


def score(graded: list[Graded], sheet: Path) -> tuple[list[str], str]:
    """The #543 numbers from a graded sheet, and the proposed decision."""
    by_key = {(g.run, g.n): g for g in graded}
    verdicts: dict[tuple[str, int], str] = {}
    problems: list[str] = [] if graded else ["no figures in these directories: nothing to score"]
    with sheet.open(encoding="utf-8", newline="") as handle:
        for row in csv.DictReader(handle):
            key = (row["run"], int(row["n"]))
            g = by_key.get(key)
            if g is None or g.figure.text != row["figure"]:
                problems.append(f"row {key} does not match this classification; re-run on the same directories")
                continue
            verdict = (row.get("verdict") or "").strip().lower()
            if verdict not in VERDICTS:
                problems.append(f"row {key}: verdict {verdict!r} is not one of {', '.join(VERDICTS)}")
                continue
            verdicts[key] = verdict
    if problems:
        return problems, ""

    sampled = [k for k in verdicts if by_key[k].cls == DERIVED_OK]
    sampled_errors = sum(1 for k in sampled if verdicts[k] == ERROR)
    derived_ok = sum(1 for g in graded if g.cls == DERIVED_OK)
    errors = sum(1 for v in verdicts.values() if v == ERROR)
    unclear = sum(1 for v in verdicts.values() if v == UNCLEAR)
    graded_derived = sum(1 for k, v in verdicts.items() if v in (OK, ERROR) and by_key[k].cls != DERIVED_OK)
    derived = derived_ok + graded_derived
    hidden = sampled_errors / len(sampled) * (derived_ok - len(sampled)) if sampled else 0.0
    briefs = sorted({g.run for g in graded})
    with_error = {k[0] for k, v in verdicts.items() if v == ERROR}

    def per_100(n: float, d: int) -> float:
        return 100.0 * n / d if d else 0.0

    estimated = errors + hidden
    rate = per_100(estimated, derived)
    share = len(with_error) / len(briefs) if briefs else 0.0
    lines = [
        f"briefs {len(briefs)}  derived figures {derived} (derived-ok {derived_ok} + graded {graded_derived})",
        f"confirmed errors {errors} ({per_100(errors, derived):.2f} per 100 derived figures), "
        f"in {len(with_error)} of {len(briefs)} briefs ({share:.0%})",
        f"derived-ok sample: {sampled_errors} errors in {len(sampled)} checked; "
        f"about {hidden:.1f} more hidden among the rest",
        f"estimated {rate:.2f} errors per 100 derived figures; "
        f"worst case with every unclear an error: {per_100(estimated + unclear, derived):.2f}",
    ]
    if rate <= CLOSE_PER_100 and share <= CLOSE_BRIEF_SHARE:
        decision = "near zero by the proposed rule: close #543 as not needed, with these numbers"
    elif rate >= BUILD_PER_100 or share >= BUILD_BRIEF_SHARE:
        decision = "not near zero: these numbers are the baseline Phase 2 is measured against"
    else:
        decision = "between the two thresholds: record these on #543 and measure a fresh set before building"
    return lines, decision


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("dirs", nargs="+", help="bundle or replay output directories")
    parser.add_argument("--csv", default="", help="write the grading sheet here (in the audit home)")
    parser.add_argument("--audit-ok", type=int, default=0, help="add this many derived-ok rows to the sheet")
    parser.add_argument("--score", default="", help="read a graded sheet and print the #543 numbers")
    args = parser.parse_args(argv)

    graded: list[Graded] = []
    for d in args.dirs:
        for run in load_runs(Path(d)):
            mine = grade(run)
            graded += mine
            print(summary_line(run.id, mine))
    print(summary_line("total", graded))

    if args.csv:
        rows = sheet_rows(graded, args.audit_ok)
        write_sheet(Path(args.csv), rows)
        print(f"sheet: {len(rows)} rows to grade -> {args.csv}")
    if args.score:
        lines, decision = score(graded, Path(args.score))
        for line in lines:
            print(line)
        if not decision:
            return 1
        print(f"decision: {decision}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
