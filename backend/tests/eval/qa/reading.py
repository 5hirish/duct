"""A stored report as the words its page shows, not the row it is kept in.

A report the agent designed is stored as a run of data and a layout Duct
built (``agents/artifacts/runtime.py``). The reviewers used to read the run:
on 2026-12-11 one flagged the column field ``cr`` and the value ``0.015``,
which the page writes as "Conversion Rate" and "1.5%". Nobody sees a field
name, so nobody should be asked to judge one.

:func:`shown` picks what a reviewer reads for one artifact:

* the page's own words, when the board was photographed
  (``pictures.py`` keeps them on the artifact as ``shown``);
* else :func:`read_report`, which walks the layout the way the app's blocks
  do (``app/src/components/artifacts/blocks/``) and writes each number the
  way its column says;
* else nothing, and the caller keeps the stored text.

``read_report`` is a second copy of the app's formatting, so it can drift.
It is the fallback: with a browser the page's own words are used, and
``tests/test_qa_agent.py`` fails when a block Duct offers has no reader.
A report Duct ships (Search growth and the others) keeps its layout in the
app's build, not on the row, so without a picture it is read as stored.
"""

from __future__ import annotations

from datetime import date
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

RUN_TYPE = "application/vnd.duct.artifact-run+json"

KIND = {"win": "Win", "risk": "Risk", "watch": "Watch"}
STATUS = {"read": "read", "empty": "nothing in the window", "failed": "failed", "skipped": "skipped"}


def is_run(artifact: dict) -> bool:
    return artifact.get("content_type") == RUN_TYPE


def shown(artifact: dict, run: Any) -> str:
    """What a person reads of this artifact, or "" when only the stored text is known."""
    if artifact.get("shown"):
        return str(artifact["shown"])
    layout = (artifact.get("meta") or {}).get("layout")
    if is_run(artifact) and isinstance(run, dict) and isinstance(layout, dict):
        return read_report(layout, run)
    return ""


# -- numbers and dates, as the app writes them in English ------------------------


def _rounded(value: float, places: int) -> str:
    """Half up, as a browser rounds, with thousands separators and no trailing zeros."""
    fixed = Decimal(repr(float(value))).quantize(Decimal(1).scaleb(-places), rounding=ROUND_HALF_UP)
    text = f"{fixed:,f}"
    return text.rstrip("0").rstrip(".") if "." in text else text


def number(value: Any) -> str:
    return _rounded(value, 3) if _is_number(value) else str(value)


def percent(value: float, places: int = 1) -> str:
    return f"{_rounded(value * 100, places)}%"


def day(value: Any, *, year: bool = True) -> str:
    try:
        d = date.fromisoformat(str(value)[:10])
    except ValueError:
        return str(value or "")
    return f"{d:%b} {d.day}" + (f", {d.year}" if year else "")


def _is_number(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def cell(value: Any, form: str | None) -> str:
    """One table cell: ``cell`` in DataTable.jsx."""
    if value is None or value == "":
        return "–"
    if form == "text" or not _is_number(value):
        return str(value)
    if form == "percent":
        return percent(value)
    if form == "decimal":
        return _rounded(value, 1)
    if form == "change":
        return ("+" if value > 0 else "−" if value < 0 else "±") + number(abs(value))
    return number(value)


# -- the layout -------------------------------------------------------------------


def _resolve(value: Any, run: dict) -> Any:
    """A layout value with its ``{"@path": "/a/b"}`` bindings filled in."""
    if isinstance(value, list):
        return [_resolve(v, run) for v in value]
    if isinstance(value, dict):
        if isinstance(value.get("@path"), str):
            at: Any = run
            for key in filter(None, value["@path"].split("/")):
                at = at.get(key) if isinstance(at, dict) else None
            return at
        return {k: _resolve(v, run) for k, v in value.items()}
    return value


def _lines(*parts: Any) -> list[str]:
    return [str(p) for p in parts if p not in (None, "", [])]


def _summary(b: dict) -> list[str]:
    window = b.get("window") or {}
    span = f"{day(window['from'], year=False)} – {day(window['to'])}" if window.get("from") and window.get("to") else ""
    return _lines(b.get("verdict"), b.get("summary"), b.get("takeaway") and f"Takeaway: {b['takeaway']}", span)


def _kpis(b: dict) -> list[str]:
    out = _lines(b.get("title"))
    for kpi in b.get("items") or []:
        now, before = kpi.get("now"), kpi.get("before")
        moved = ""
        if _is_number(now) and _is_number(before) and before > 0:
            share = _rounded((now - before) / before * 100, 0)
            moved = ("" if share.startswith("-") or share == "0" else "+") + f"{share}%"
        beside = " · ".join(_lines(moved, kpi.get("delta")))
        out.append(" ".join(_lines(f"{kpi.get('label')}: {kpi.get('value')}", beside and f"({beside})", kpi.get("source"))))
    return out


def _chart(b: dict) -> list[str]:
    unit = b.get("unit") or ""
    series = [s for s in b.get("series") or [] if isinstance(s, dict) and len(s.get("points") or []) >= 2]
    if series:
        parts = []
        for s in series:
            pts = [p for p in s.get("points") or [] if isinstance(p, dict) and _is_number(p.get("value"))]
            if len(pts) < 2:
                continue
            first, last = pts[0], pts[-1]
            parts.append(
                f"{s.get('label')}: {number(first['value'])} {unit}".rstrip()
                + f" on {day(first.get('date'), year=False)} to {number(last['value'])} on {day(last.get('date'), year=False)}"
            )
        if not parts:
            return []
        return _lines(" · ".join(_lines(b.get("title"), b.get("source"))), "; ".join(parts), b.get("note"))
    points = [p for p in b.get("data") or [] if isinstance(p, dict) and _is_number(p.get("value"))]
    if len(points) < 2:
        return []
    first, last = points[0], points[-1]
    values = [p["value"] for p in points]
    line = (f"A line of {len(points)} points: {number(first['value'])} {unit}".rstrip()
            + f" on {day(first.get('date'), year=False)}, {number(last['value'])} on {day(last.get('date'), year=False)}. "
            f"Lowest {number(min(values))}, highest {number(max(values))}.")
    return _lines(" · ".join(_lines(b.get('title'), b.get('source'))), line, b.get("note"))


def _bars(b: dict) -> list[str]:
    items = [i for i in b.get("items") or [] if isinstance(i, dict) and _is_number(i.get("value"))]
    if not items:
        return []
    base = items[0]["value"] if b.get("compare") == "first" else sum(i["value"] for i in items) if b.get("compare") == "total" else 0
    out = _lines(" · ".join(_lines(b.get("title"), b.get("source"))))
    for item in items:
        share = item["value"] / base if base > 0 else None
        out.append(" ".join(_lines(
            f"{item.get('label')}{f' ({item['sub']})' if item.get('sub') else ''}:", number(item["value"]), b.get("unit"),
            share is not None and percent(share, 1 if share < 0.1 else 0),
        )))
    return out + _lines(b.get("note"))


def _table(b: dict) -> list[str]:
    rows, columns = b.get("rows") or [], b.get("columns") or []
    if not rows or not columns:
        return []

    def value(row: dict, column: dict) -> Any:
        if not column.get("against"):
            return row.get(column["field"])
        now, before = row.get(column["field"]), row.get(column["against"])
        return now - before if _is_number(now) and _is_number(before) else None

    # A column no row has a value for is left out, as the app leaves it out.
    kept = [c for i, c in enumerate(columns) if i == 0 or any(value(r, c) not in (None, "") for r in rows)]
    out = _lines(" · ".join(_lines(b.get("title"), b.get("source"))), " | ".join(c.get("title") or "" for c in kept))
    out += [" | ".join(cell(value(r, c), c.get("format")) for c in kept) for r in rows]
    return out + _lines(b.get("note"))


def _signals(b: dict) -> list[str]:
    items = b.get("items") or []
    out = _lines(b.get("title")) if items else []
    for s in items:
        out += _lines(f"{KIND.get(s.get('kind'), 'Watch')}: {s.get('title')}", s.get("impact"),
                      s.get("action") and f"Do this: {s['action']}", s.get("source"))
    return out


def _actions(b: dict) -> list[str]:
    items = b.get("items") or []
    out = _lines(b.get("title")) if items else []
    for n, a in enumerate(items, 1):
        facts = " ".join(f"{label} {a[key]}" for label, key in (("Worth:", "size"), ("Takes:", "effort"), ("Check:", "check")) if a.get(key))
        out += _lines(f"{n}. {a.get('title')}", a.get("detail"), facts)
    return out


def _media(b: dict) -> list[str]:
    items = b.get("items") or []
    if not items:
        return []
    return _lines(b.get("title"), *(f"(a picture or clip) {i.get('caption') or ''}".rstrip() for i in items), b.get("note"))


def _sources(b: dict) -> list[str]:
    out = []
    if b.get("gaps"):
        out += ["What could not be checked", *(f"- {gap}" for gap in b["gaps"])]
    if b.get("sources"):
        # The id when the run gave no label: that is what the badge says too.
        out.append("Sources: " + ", ".join(
            f"{s.get('label') or s.get('id')} · {STATUS.get(s.get('status'), 'read')}" for s in b["sources"]))
    if b.get("method"):
        out += ["How this was computed", b["method"]]
    return out


def _funnel(b: dict) -> list[str]:
    items = [i for i in b.get("items") or [] if isinstance(i, dict) and _is_number(i.get("value"))]
    if not items:
        return []
    first = items[0]["value"]
    out = _lines(" · ".join(_lines(b.get("title"), b.get("source"))))
    for idx, item in enumerate(items):
        prev = items[idx - 1]["value"] if idx > 0 else None
        of_prev = percent(item["value"] / prev, 0) if prev and prev > 0 else None
        of_first = percent(item["value"] / first, 0) if idx > 0 and first > 0 else None
        out.append(" ".join(_lines(
            f"{idx + 1}. {item.get('label')}:", number(item["value"]), b.get("unit"),
            of_prev and f"({of_prev} from prev)", of_first and f"({of_first} of entry)",
        )))
    return out + _lines(b.get("note"))


def _comparison(b: dict) -> list[str]:
    left, right = b.get("left") or {}, b.get("right") or {}
    rows = b.get("rows") or []
    if not rows and not left.get("label") and not right.get("label"):
        return []
    out = _lines(" · ".join(_lines(b.get("title"), b.get("source"))))
    header = f"{left.get('label', 'Left')} vs {right.get('label', 'Right')}"
    if b.get("winner") in ("left", "right"):
        header += f" (Ahead: {left.get('label') if b['winner'] == 'left' else right.get('label')})"
    out.append(header)
    for row in rows:
        out.append(" ".join(_lines(f"{row.get('label')}: {row.get('left')} vs {row.get('right')}", row.get("delta"))))
    return out + _lines(b.get("note"))


def _category_bar(b: dict) -> list[str]:
    items = [i for i in b.get("items") or [] if isinstance(i, dict) and _is_number(i.get("value"))]
    total = sum(i["value"] for i in items)
    if not items or total <= 0:
        return []
    out = _lines(" · ".join(_lines(b.get("title"), b.get("source"))))
    for item in items:
        share = item["value"] / total
        out.append(" ".join(_lines(f"{item.get('label')}:", number(item["value"]), b.get("unit"), percent(share, 1 if share < 0.1 else 0))))
    return out + _lines(b.get("note"))


def _tracker(b: dict) -> list[str]:
    items = [i for i in b.get("items") or [] if isinstance(i, dict)]
    if not items:
        return []
    counts = {k: sum(1 for i in items if i.get("status") == k) for k in ("ok", "warn", "fail", "off")}
    summary = ", ".join(f"{v} {k}" for k, v in counts.items() if v > 0)
    return _lines(" · ".join(_lines(b.get("title"), b.get("source"))), b.get("summary"), f"{len(items)} slots ({summary})", b.get("note"))


def _tabs(b: dict) -> list[str]:
    tabs = [t.get("label") for t in b.get("tabs") or [] if isinstance(t, dict) and t.get("label")]
    return _lines(b.get("title"), ", ".join(tabs) if tabs else "")


def _diagram(b: dict) -> list[str]:
    chart = b.get("chart") or b.get("source")
    if not isinstance(chart, str) or not chart.strip():
        return []
    return _lines(" · ".join(_lines(b.get("title"), b.get("source"))), b.get("note"), chart.strip())


#: One reader for each block a designed report can hold (``CATALOGUE`` in
#: ``agents/artifacts/runtime.py``), and the two every report has.
READERS = {
    "Summary": _summary, "KpiStrip": _kpis, "Chart": _chart, "BarList": _bars,
    "Funnel": _funnel, "Comparison": _comparison, "CategoryBar": _category_bar, "Tracker": _tracker,
    "Tabs": _tabs, "Table": _table, "SignalList": _signals, "ActionList": _actions, "Media": _media, "Diagram": _diagram, "Sources": _sources,
}


def read_report(layout: dict, run: dict) -> str:
    """The report's words in the order its page shows them, a blank line between parts."""
    blocks = {c.get("id"): c for c in layout.get("components") or [] if isinstance(c, dict)}
    parts: list[str] = []

    def draw(block_id: str) -> None:
        block = blocks.get(block_id)
        if not block:
            return
        if "when" in block and _resolve(block["when"], run) in (None, []):
            return
        if block.get("component") == "Column":
            for child in block.get("children") or []:
                draw(child)
        elif block.get("component") == "Tabs":
            if block.get("title"):
                parts.append(str(block["title"]))
            for tab in block.get("tabs") or []:
                if isinstance(tab, dict) and tab.get("child"):
                    draw(tab["child"])
        elif reader := READERS.get(block.get("component")):
            if lines := reader(_resolve(block, run)):
                parts.append("\n".join(lines))

    draw("root")
    return "\n\n".join(parts)
