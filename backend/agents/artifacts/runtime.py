"""A report the agent designs: sections of Duct's own blocks, and their data.

The shipped artifacts (``agents/artifacts/_bundle.py``) answer the questions
someone asked often enough to build a report for. A person's own question
("Google Ads costs me $1,500 a month: when do I stop?") is usually none of
them, and until now its answer was chat prose that cannot be refreshed,
compared week to week or kept. This module lets the agent build the report
for that question at runtime, under the same rules a shipped one follows.

What the agent writes, and what it does not
-------------------------------------------
The agent writes two things: a list of **sections** (each one block from the
catalogue below, a title, and for a table its columns) and the **run** that
fills them. It never writes a layout or a schema. Duct builds the layout from
the sections and derives the data schema from the blocks they name, so the
only thing a model can get wrong is the data, and the data is checked by the
same validators a shipped artifact's run goes through
(``agents.artifacts.fit_run`` / ``check_run`` here, ``validate`` in the app).

Why so narrow:

* **Catalogue blocks only.** No artifact-supplied pages (the sandboxed kind):
  a layout the agent made can name a block, never bring one, so nothing it
  writes ever runs as code in the person's browser.
* **One section, one top-level field.** Every block binds under ``/<id>``,
  so the schema is a fixed shape per block and the derivation is a table
  lookup, not inference. The shared shapes (a KPI, a signal, an action, a
  source) are the shipped growth reports' own ``$defs``, read from the
  bundle, so they cannot drift from what the app's blocks draw.
* **Stored with its layout and schema.** A shipped artifact's layout comes
  from the app's build; this one has no build, so the row carries both
  (``meta.layout``, ``meta.schema``). The app still validates the run against
  the schema before drawing it, and still drops any block it does not know.

Framework-free. The tool that calls it is ``agents/insights/report_tools.py``.
"""

from __future__ import annotations

import re
from typing import Any

from agents.artifacts import artifact, check_run, fit_run

#: ``meta.artifact_id`` of a report the agent designed. Not a folder in
#: ``app/src/artifacts/``: the app draws it from the layout on the row.
RUNTIME_ARTIFACT_ID = "duct/artifacts/runtime"
#: Bumped when the shape this module builds changes, so a stored row says
#: which rules made it.
RUNTIME_VERSION = "1.1.0"
#: ``models.artifact.Artifact.kind`` for one. Its own kind so the growth
#: reports' route (which lists by template) never picks one up.
RUNTIME_KIND = "custom-report"

#: The shipped artifact whose ``$defs`` (kpi, signal, action, source) a
#: runtime report shares: one definition of each, so Home's tile and every
#: block read them the same way.
_SHARED_FROM = "duct/artifacts/growth-overview"

MAX_SECTIONS = 10
MAX_COLUMNS = 7
MIN_TABS = 2
MAX_TABS = 4
TAB_LABEL_MAX = 32
TABS_BLOCK = "Tabs"
_ID = re.compile(r"^[a-z][a-z0-9_]{0,31}$")
#: Fields every runtime report has, which a section may not take as its id.
RESERVED = frozenset(
    {"root", "summary", "title", "window", "verdict", "takeaway", "sources", "could_not_check", "method_note"}
)
COLUMN_FORMATS = ("number", "percent", "decimal", "change", "text")

#: Source ids a refresh has nothing to read again for: a file somebody
#: attached once, a page on the web. The app keeps the same two
#: (``ONE_OFF_SOURCES`` in ``app/src/lib/designedReport.js``).
ONE_OFF_SOURCES = frozenset({"file", "web"})

MEDIA_BLOCK = "Media"
DIAGRAM_BLOCK = "Diagram"
MAX_MEDIA = 6
_ASSET = r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"

_DATE = {"type": "string", "pattern": r"^\d{4}-\d{2}-\d{2}$"}
_NOTE = {"type": "string", "maxLength": 640}
_SOURCE = {"type": "string", "maxLength": 160}


def _section(required: list[str], properties: dict) -> dict:
    # Nullable: a section whose data could not be read is null, and its block
    # is not drawn (the layout's `when`), rather than the run failing.
    return {"type": ["object", "null"], "required": required, "additionalProperties": False, "properties": properties}


def _list(item: dict, *, most: int, least: int = 0) -> dict:
    out: dict = {"type": "array", "maxItems": most, "items": item}
    if least:
        out["minItems"] = least
    return out


def _kpis(_: dict) -> dict:
    return _section(["items"], {"items": _list({"$ref": "#/$defs/kpi"}, least=1, most=8)})


#: One point of a line. Not below zero: the Chart block draws one line whose
#: floor stops at zero, so a negative point would fall out of its box.
_POINT = {
    "type": "object",
    "required": ["date", "value"],
    "additionalProperties": False,
    "properties": {"date": _DATE, "value": {"type": "number", "minimum": 0}},
}
_UNIT = {"type": "string", "maxLength": 48}
MAX_MARKS = 3


def _chart(_: dict) -> dict:
    mark = {
        "type": "object",
        "required": ["date", "label"],
        "additionalProperties": False,
        "properties": {"date": _DATE, "label": {"type": "string", "minLength": 1, "maxLength": 60}},
    }
    series_entry = {
        "type": "object",
        "required": ["label", "points"],
        "additionalProperties": False,
        "properties": {
            "label": {"type": "string", "minLength": 1, "maxLength": 80},
            "points": _list(_POINT, least=2, most=120),
        },
    }
    return _section(
        ["unit"],
        {
            "unit": _UNIT,
            "points": _list(_POINT, least=2, most=120),
            "series": _list(series_entry, least=2, most=5),
            # The one point the title names: "last", or one of the dates.
            "highlight": {"type": "string", "pattern": r"^(last|\d{4}-\d{2}-\d{2})$"},
            "marks": _list(mark, most=MAX_MARKS),
            "note": _NOTE,
            "source": _SOURCE,
        },
    )


def _bars(_: dict) -> dict:
    bar = {
        "type": "object",
        "required": ["label", "value"],
        "additionalProperties": False,
        "properties": {
            "label": {"type": "string", "minLength": 1, "maxLength": 240},
            "value": {"type": "number", "minimum": 0},
            "sub": {"type": "string", "maxLength": 80},
        },
    }
    return _section(
        ["items"],
        {"unit": _UNIT, "items": _list(bar, most=12), "highlight": {"type": "string", "maxLength": 240}, "note": _NOTE, "source": _SOURCE},
    )


def _funnel(_: dict) -> dict:
    stage = {
        "type": "object",
        "required": ["label", "value"],
        "additionalProperties": False,
        "properties": {
            "label": {"type": "string", "minLength": 1, "maxLength": 240},
            "value": {"type": "number", "minimum": 0},
            "sub": {"type": "string", "maxLength": 80},
        },
    }
    return _section(
        ["items"],
        {"unit": _UNIT, "items": _list(stage, least=2, most=8), "highlight": {"type": "string", "maxLength": 240}, "note": _NOTE, "source": _SOURCE},
    )


def _comparison(_: dict) -> dict:
    side = {
        "type": "object",
        "required": ["label"],
        "additionalProperties": False,
        "properties": {
            "label": {"type": "string", "minLength": 1, "maxLength": 120},
            "badge": {"type": "string", "maxLength": 40},
            "summary": {"type": "string", "maxLength": 240},
        },
    }
    row = {
        "type": "object",
        "required": ["label", "left", "right"],
        "additionalProperties": False,
        "properties": {
            "label": {"type": "string", "minLength": 1, "maxLength": 120},
            "left": {"type": ["string", "number", "null"], "maxLength": 160},
            "right": {"type": ["string", "number", "null"], "maxLength": 160},
            "delta": {"type": "string", "maxLength": 60},
            "tone": {"type": "string", "enum": ["good", "bad", "neutral"]},
        },
    }
    return _section(
        ["left", "right", "rows"],
        {
            "left": side,
            "right": side,
            "winner": {"type": "string", "enum": ["left", "right", "tie"]},
            "rows": _list(row, least=1, most=12),
            "note": _NOTE,
            "source": _SOURCE,
        },
    )


def _category_bar(_: dict) -> dict:
    item = {
        "type": "object",
        "required": ["label", "value"],
        "additionalProperties": False,
        "properties": {
            "label": {"type": "string", "minLength": 1, "maxLength": 120},
            "value": {"type": "number", "minimum": 0},
            "tone": {"type": "string", "enum": ["good", "warning", "bad", "neutral"]},
        },
    }
    return _section(
        ["items"],
        {"unit": _UNIT, "items": _list(item, least=2, most=8), "highlight": {"type": "string", "maxLength": 120}, "note": _NOTE, "source": _SOURCE},
    )


def _tracker(_: dict) -> dict:
    tick = {
        "type": "object",
        "required": ["label", "status"],
        "additionalProperties": False,
        "properties": {
            "label": {"type": "string", "minLength": 1, "maxLength": 80},
            "status": {"type": "string", "enum": ["ok", "warn", "fail", "off"]},
            "detail": {"type": "string", "maxLength": 160},
        },
    }
    return _section(
        ["items"],
        {"items": _list(tick, least=3, most=45), "summary": {"type": "string", "maxLength": 160}, "note": _NOTE, "source": _SOURCE},
    )


def _table(section: dict) -> dict:
    fields: list[str] = []
    for column in section.get("columns") or []:
        for name in (column.get("field"), column.get("against")):
            if name and name not in fields:
                fields.append(name)
    cell = {"type": ["string", "number", "null"], "maxLength": 240}
    row = {
        "type": "object",
        "required": fields[:1],
        "additionalProperties": False,
        "properties": {name: cell for name in fields},
    }
    return _section(["rows"], {"rows": _list(row, most=25), "note": _NOTE, "source": _SOURCE})


def _signals(_: dict) -> dict:
    return _section(["items"], {"items": _list({"$ref": "#/$defs/signal"}, most=8)})


def _actions(_: dict) -> dict:
    return _section(["items"], {"items": _list({"$ref": "#/$defs/action"}, most=8)})


def _media(_: dict) -> dict:
    item = {
        "type": "object",
        "required": ["asset"],
        "additionalProperties": False,
        # The id and never an address: the app asks Duct for the file, as a
        # member, so a report cannot point a person's browser anywhere else.
        "properties": {"asset": {"type": "string", "pattern": _ASSET}, "caption": {"type": "string", "maxLength": 240}},
    }
    return _section(["items"], {"items": _list(item, least=1, most=MAX_MEDIA), "note": _NOTE})


def _diagram(_: dict) -> dict:
    return _section(
        ["chart"],
        {"chart": {"type": "string", "minLength": 4, "maxLength": 12000}, "note": _NOTE, "source": _SOURCE},
    )


def _at(section_id: str, field: str) -> dict:
    return {"@path": f"/{section_id}/{field}"}


def _kpi_block(s: dict, prefix: str | None = None) -> dict:
    sid = prefix or s["id"]
    return {"component": "KpiStrip", "items": _at(sid, "items"), "when": _at(sid, "items")}


def _fields(sid: str, *names: str) -> dict:
    return {name: _at(sid, name) for name in names}


def _chart_block(s: dict, prefix: str | None = None) -> dict:
    sid = prefix or s["id"]
    return {
        "component": "Chart",
        "data": _at(sid, "points"),
        "series": _at(sid, "series"),
        **_fields(sid, "unit", "highlight", "marks", "note", "source"),
        "spec": {
            "mark": "line",
            "encoding": {"x": {"field": "date", "type": "temporal"}, "y": {"field": "value", "type": "quantitative"}},
        },
        "when": _at(sid, "unit"),
    }


def _bar_block(s: dict, prefix: str | None = None) -> dict:
    sid = prefix or s["id"]
    return {
        "component": "BarList",
        **_fields(sid, "items", "unit", "highlight", "note", "source"),
        "when": _at(sid, "items"),
        "compare": "total",
    }


def _funnel_block(s: dict, prefix: str | None = None) -> dict:
    sid = prefix or s["id"]
    return {"component": "Funnel", **_fields(sid, "items", "unit", "highlight", "note", "source"), "when": _at(sid, "items")}


def _comparison_block(s: dict, prefix: str | None = None) -> dict:
    sid = prefix or s["id"]
    return {"component": "Comparison", **_fields(sid, "left", "right", "winner", "rows", "note", "source"), "when": _at(sid, "rows")}


def _category_bar_block(s: dict, prefix: str | None = None) -> dict:
    sid = prefix or s["id"]
    return {"component": "CategoryBar", **_fields(sid, "items", "unit", "highlight", "note", "source"), "when": _at(sid, "items")}


def _tracker_block(s: dict, prefix: str | None = None) -> dict:
    sid = prefix or s["id"]
    return {"component": "Tracker", **_fields(sid, "items", "summary", "note", "source"), "when": _at(sid, "items")}


def _table_block(s: dict, prefix: str | None = None) -> dict:
    sid = prefix or s["id"]
    columns = [
        {k: c[k] for k in ("field", "title", "format", "against", "filter") if c.get(k)}
        for c in s.get("columns") or []
    ]
    return {
        "component": "Table",
        "rows": _at(sid, "rows"),
        "note": _at(sid, "note"),
        "source": _at(sid, "source"),
        "columns": columns,
        **({"searchable": True} if s.get("searchable") else {}),
        "when": _at(sid, "rows"),
    }


def _media_block(s: dict, prefix: str | None = None) -> dict:
    sid = prefix or s["id"]
    return {"component": MEDIA_BLOCK, "items": _at(sid, "items"), "note": _at(sid, "note"), "when": _at(sid, "items")}


def _diagram_block(s: dict, prefix: str | None = None) -> dict:
    sid = prefix or s["id"]
    return {
        "component": DIAGRAM_BLOCK,
        "chart": _at(sid, "chart"),
        "note": _at(sid, "note"),
        "source": _at(sid, "source"),
        "when": _at(sid, "chart"),
    }


#: How many findings or actions a designed report shows before "See N more":
#: people read about a fifth of the words on a page, so the first three carry it.
FOLD_AFTER = 3


def _signal_block(s: dict, prefix: str | None = None) -> dict:
    sid = prefix or s["id"]
    return {"component": "SignalList", "items": _at(sid, "items"), "when": _at(sid, "items"), "fold": FOLD_AFTER}


def _action_block(s: dict, prefix: str | None = None) -> dict:
    sid = prefix or s["id"]
    return {"component": "ActionList", "items": _at(sid, "items"), "when": _at(sid, "items"), "fold": FOLD_AFTER}


def _tabs_schema(section: dict) -> dict:
    tabs = section.get("tabs") or []
    return _section(
        [t["id"] for t in tabs],
        {t["id"]: CATALOGUE[t["block"]]["schema"](t) for t in tabs},
    )


def _tabs_block(s: dict, prefix: str | None = None) -> dict:
    sid = prefix or s["id"]
    tabs = s.get("tabs") or []
    return {
        "component": TABS_BLOCK,
        "children": [f"{sid}__{t['id']}" for t in tabs],
        "tabs": [{"id": t["id"], "label": t["label"].strip(), "child": f"{sid}__{t['id']}"} for t in tabs],
        "when": {"@path": f"/{sid}"},
    }


#: The catalogue: what a section may be, what its data looks like, and the
#: block that draws it. A block name here is a key of ``BLOCKS`` in the app's
#: ``components/artifacts/host/ArtifactView.jsx``; the audit's three blocks
#: (Overview, ActionCards, Details) are not offered, being shaped for one
#: report. ``shape`` is the line the tool description shows the model.
CATALOGUE: dict[str, dict[str, Any]] = {
    "KpiStrip": {
        "use": "a row of headline numbers",
        "shape": '{"items": [{"label", "value", "delta"?, "tone"?: "good"|"bad"|"neutral", "source"?}]} (1 to 8 items; value and delta are display strings)',
        "schema": _kpis,
        "block": _kpi_block,
    },
    "Chart": {
        "use": "one or more numbers over time, as lines",
        "shape": '{"unit", "points": [{"date": "YYYY-MM-DD", "value": number >= 0}] (2 to 120) OR "series": [{"label", "points": [{"date", "value"}]}] (2 to 5 series), "highlight"?: "last" or a date (single series), "marks"?: [{"date", "label"}] (events drawn on the line, up to 3), "note"?, "source"?}',
        "schema": _chart,
        "block": _chart_block,
    },
    "BarList": {
        "use": "a ranking or the parts of a whole, largest first",
        "shape": '{"unit"?, "items": [{"label", "value": number >= 0, "sub"?}] (up to 12), "highlight"?: one label, "note"?, "source"?}',
        "schema": _bars,
        "block": _bar_block,
    },
    "Funnel": {
        "use": "sequential stages of a funnel, showing entry share and step-to-step conversion",
        "shape": '{"unit"?, "items": [{"label", "value": number >= 0, "sub"?}] (2 to 8 in stage order), "highlight"?: one label, "note"?, "source"?}',
        "schema": _funnel,
        "block": _funnel_block,
    },
    "Comparison": {
        "use": "two options, periods, or creatives compared side by side",
        "shape": '{"left": {"label", "badge"?, "summary"?}, "right": {"label", "badge"?, "summary"?}, "winner"?: "left"|"right"|"tie", "rows": [{"label", "left", "right", "delta"?, "tone"?: "good"|"bad"|"neutral"}] (1 to 12), "note"?, "source"?}',
        "schema": _comparison,
        "block": _comparison_block,
    },
    "CategoryBar": {
        "use": "parts of a whole as one segmented horizontal bar with percentages",
        "shape": '{"unit"?, "items": [{"label", "value": number >= 0, "tone"?: "good"|"warning"|"bad"|"neutral"}] (2 to 8), "highlight"?: one label, "note"?, "source"?}',
        "schema": _category_bar,
        "block": _category_bar_block,
    },
    "Tracker": {
        "use": "sequential status ticks across days, checks, or slots",
        "shape": '{"items": [{"label", "status": "ok"|"warn"|"fail"|"off", "detail"?}] (3 to 45), "summary"?, "note"?, "source"?}',
        "schema": _tracker,
        "block": _tracker_block,
    },
    "Table": {
        "use": "rows compared on the columns you declare",
        "shape": '{"rows": [{<each column field>: string|number|null}], "note"?, "source"?} (up to 25 rows)',
        "schema": _table,
        "block": _table_block,
    },
    "SignalList": {
        "use": "what moved: wins, risks, things to watch",
        "shape": '{"items": [{"kind": "win"|"risk"|"watch", "title", "impact"?, "action"?, "source"?}]} (up to 8)',
        "schema": _signals,
        "block": _signal_block,
    },
    "ActionList": {
        "use": "what to do next, in order",
        "shape": '{"items": [{"title", "detail"?, "size"?, "effort"?, "check"?}]} (up to 8)',
        "schema": _actions,
        "block": _action_block,
    },
    MEDIA_BLOCK: {
        "use": "pictures, GIFs, audio and clips this project already has, side by side",
        "shape": '{"items": [{"asset": the id an image, audio, or video tool gave back, "caption"?}], "note"?} (1 to 6; only ids you were given)',
        "schema": _media,
        "block": _media_block,
    },
    DIAGRAM_BLOCK: {
        "use": "a Mermaid flowchart, sequence or architecture diagram rendered safely on host",
        "shape": '{"chart": "flowchart LR\\nA-->B", "note"?, "source"?}',
        "schema": _diagram,
        "block": _diagram_block,
    },
    TABS_BLOCK: {
        "use": "2 to 4 views a reader switches between (e.g. by channel vs by page), keeping the page compact",
        "shape": '{<tab id>: <that tab block\'s data>} — declare "tabs": [{"id", "label", "block", "title", "columns"?}] on the section',
        "schema": _tabs_schema,
        "block": _tabs_block,
    },
}


def catalogue_lines() -> str:
    """The catalogue as the tool description shows it: one line a block."""
    return "\n".join(f"- {name}: {spec['use']}. Data: {spec['shape']}" for name, spec in CATALOGUE.items())


def _check_section_entry(s: Any, at: str, seen: set[str], *, allow_tabs: bool) -> list[str]:
    problems: list[str] = []
    if not isinstance(s, dict):
        return [f"{at}: must be an object"]
    sid = s.get("id")
    if not isinstance(sid, str) or not _ID.match(sid):
        problems.append(f"{at}/id: lowercase letters, digits and _, starting with a letter, up to 32")
    elif allow_tabs and sid in RESERVED:
        problems.append(f"{at}/id: {sid!r} is a field every report has; pick another")
    elif sid in seen:
        problems.append(f"{at}/id: {sid!r} is used twice")
    else:
        seen.add(sid)
    block = s.get("block")
    allowed = tuple(CATALOGUE) if allow_tabs else tuple(b for b in CATALOGUE if b != TABS_BLOCK)
    if block not in allowed:
        problems.append(f"{at}/block: one of {', '.join(allowed)}")
    if not allow_tabs:
        label = s.get("label")
        if not isinstance(label, str) or not label.strip() or len(label) > TAB_LABEL_MAX:
            problems.append(f"{at}/label: a short tab label of 1 to {TAB_LABEL_MAX} characters")
    title = s.get("title")
    if not isinstance(title, str) or not title.strip() or len(title) > 120:
        problems.append(f"{at}/title: a heading of 1 to 120 characters")
    if block == "Table":
        problems += _check_columns(s.get("columns"), at)
        if "searchable" in s and not isinstance(s["searchable"], bool):
            problems.append(f"{at}/searchable: true or false")
    elif allow_tabs and block == TABS_BLOCK:
        problems += _check_tabs(s.get("tabs"), at)
    return problems


def _check_tabs(tabs: Any, at: str) -> list[str]:
    if not isinstance(tabs, list) or len(tabs) < MIN_TABS or len(tabs) > MAX_TABS:
        return [f"{at}/tabs: give {MIN_TABS} to {MAX_TABS} tabs"]
    out: list[str] = []
    seen: set[str] = set()
    for j, tab in enumerate(tabs[:MAX_TABS]):
        out += _check_section_entry(tab, f"{at}/tabs/{j}", seen, allow_tabs=False)
    return out


def check_sections(sections: Any) -> list[str]:
    """Every way a section list cannot be built, as lines a model can act on."""
    if not isinstance(sections, list) or not sections:
        return ["sections: give at least one section"]
    problems: list[str] = []
    if len(sections) > MAX_SECTIONS:
        problems.append(f"sections: {len(sections)} given, at most {MAX_SECTIONS}")
    seen: set[str] = set()
    for i, s in enumerate(sections[:MAX_SECTIONS]):
        problems += _check_section_entry(s, f"sections/{i}", seen, allow_tabs=True)
    return problems[:12]


def _check_columns(columns: Any, at: str) -> list[str]:
    if not isinstance(columns, list) or not columns:
        return [f"{at}/columns: a table needs its columns"]
    out: list[str] = []
    if len(columns) > MAX_COLUMNS:
        out.append(f"{at}/columns: {len(columns)} given, at most {MAX_COLUMNS}")
    for j, c in enumerate(columns[:MAX_COLUMNS]):
        where = f"{at}/columns/{j}"
        if not isinstance(c, dict):
            out.append(f"{where}: must be an object")
            continue
        if not isinstance(c.get("field"), str) or not _ID.match(c["field"]):
            out.append(f"{where}/field: lowercase letters, digits and _")
        if not isinstance(c.get("title"), str) or not c["title"].strip() or len(c["title"]) > 40:
            out.append(f"{where}/title: 1 to 40 characters")
        if c.get("format") not in (None, *COLUMN_FORMATS):
            out.append(f"{where}/format: one of {', '.join(COLUMN_FORMATS)}")
        if c.get("against") is not None and (not isinstance(c["against"], str) or not _ID.match(c["against"])):
            out.append(f"{where}/against: the field this column is subtracted from")
        if "filter" in c and not isinstance(c["filter"], bool):
            out.append(f"{where}/filter: true or false")
    return out


def build_schema(sections: list[dict]) -> dict:
    """The data schema a run of these sections must fit. Call after
    ``check_sections`` came back empty."""
    shared = artifact(_SHARED_FROM)
    if shared is None:  # pragma: no cover — the bundle ships it
        raise RuntimeError(f"{_SHARED_FROM} is missing from the bundle")
    base = shared["schema"]["properties"]
    props: dict[str, Any] = {
        "title": {"type": "string", "minLength": 1, "maxLength": 240},
        "window": base["window"],
        "verdict": base["verdict"],
        "summary": base["summary"],
        "takeaway": base["takeaway"],
        "sources": {"type": "array", "items": {"$ref": "#/$defs/source"}},
        "could_not_check": base["could_not_check"],
        "method_note": base["method_note"],
    }
    for s in sections:
        props[s["id"]] = CATALOGUE[s["block"]]["schema"](s)
    return {
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "title": "A report Duct designed for one question",
        "type": "object",
        "required": ["title", "window", "verdict"],
        "additionalProperties": False,
        "properties": props,
        "$defs": dict(shared["schema"]["$defs"]),
    }


def build_layout(sections: list[dict]) -> dict:
    """The layout that draws these sections: the verdict first, the sections
    in the order given, where the numbers came from last."""
    components: list[dict] = [
        {"id": "root", "component": "Column", "children": ["summary", *[s["id"] for s in sections], "sources"]},
        {
            "id": "summary",
            "component": "Summary",
            "verdict": {"@path": "/verdict"},
            "summary": {"@path": "/summary"},
            "takeaway": {"@path": "/takeaway"},
            "window": {"@path": "/window"},
        },
    ]
    for s in sections:
        components.append({"id": s["id"], "title": s["title"].strip(), **CATALOGUE[s["block"]]["block"](s)})
        if s["block"] == TABS_BLOCK:
            for tab in s.get("tabs") or []:
                components.append({
                    "id": f"{s['id']}__{tab['id']}",
                    "title": tab["title"].strip(),
                    **CATALOGUE[tab["block"]]["block"](tab, prefix=f"{s['id']}/{tab['id']}"),
                })
    components.append(
        {
            "id": "sources",
            "component": "Sources",
            "sources": {"@path": "/sources"},
            "gaps": {"@path": "/could_not_check"},
            "method": {"@path": "/method_note"},
            # Folded behind its count: the gaps matter to whoever checks a
            # figure, and push the sources off the page for everyone else.
            "fold": True,
        }
    )
    return {"version": "1.0", "catalogId": "https://getduct.ai/catalogs/report/v1/catalog.json", "components": components}


def _iter_leaves(sections: Any, run: Any):
    """Yield ``(section, pointer_path, held_value)`` for every non-Tabs leaf."""
    if not isinstance(sections, list):
        return
    root = run if isinstance(run, dict) else {}
    for s in sections:
        if not isinstance(s, dict):
            continue
        sid = s.get("id")
        if s.get("block") == TABS_BLOCK:
            group = root.get(sid) if isinstance(root.get(sid), dict) else {}
            for tab in s.get("tabs") or []:
                if isinstance(tab, dict) and tab.get("id"):
                    yield tab, f"run/{sid}/{tab['id']}", group.get(tab["id"])
        else:
            yield s, f"run/{sid}", root.get(sid)


def media_assets(sections: Any, run: Any) -> list[str]:
    """Every picture and clip a run names, for the caller to check against the
    project: this module reads no database."""
    if not isinstance(sections, list) or not isinstance(run, dict):
        return []
    out: list[str] = []
    for s, _, held in _iter_leaves(sections, run):
        if s.get("block") != MEDIA_BLOCK:
            continue
        for item in (held.get("items") or []) if isinstance(held, dict) else []:
            if isinstance(item, dict) and isinstance(item.get("asset"), str):
                out.append(item["asset"])
    return out


def keep_media(sections: list[dict], previous: Any, run: dict) -> dict:
    """A refresh reads new numbers and no new pictures: each Media section
    stays what the last run had, whatever this one wrote there."""
    before = previous if isinstance(previous, dict) else {}
    out = dict(run)
    for s in sections:
        sid = s.get("id")
        if s.get("block") == MEDIA_BLOCK:
            out[sid] = before.get(sid)
        elif s.get("block") == TABS_BLOCK and isinstance(out.get(sid), dict):
            prev_group = before.get(sid) if isinstance(before.get(sid), dict) else {}
            tabs = {
                t["id"]: prev_group.get(t["id"])
                for t in s.get("tabs") or []
                if t.get("block") == MEDIA_BLOCK
            }
            if tabs:
                out[sid] = {**out[sid], **tabs}
    return out


def can_refresh(run: Any) -> bool:
    """Whether a weekly refresh could find new numbers for this report. One
    built from an attached file alone would run, find nothing and fail every
    Monday. A run that names no source is given the benefit of the doubt."""
    sources = run.get("sources") if isinstance(run, dict) else None
    read = {s.get("id") for s in sources or [] if isinstance(s, dict) and s.get("status") == "read"}
    return not read or bool(read - ONE_OFF_SOURCES)


def named_sources(run: Any, names: dict[str, str]) -> Any:
    """The run with each connector id a person would read ("ga4", "gsc") given
    as the tool's name ("Google Analytics 4"). A report is for the person, and
    an id is ours: the QA camera found "gsc" under every chart. A ``source``
    string that is exactly an id is replaced, and an entry in ``sources`` with
    no label gets one; anything the run wrote in words stays as it is."""

    def name(value: Any) -> Any:
        return names.get(value.strip().lower(), value) if isinstance(value, str) else value

    def walk(node: Any) -> Any:
        if isinstance(node, list):
            return [walk(item) for item in node]
        if not isinstance(node, dict):
            return node
        return {key: (name(value) if key == "source" else walk(value)) for key, value in node.items()}

    if not isinstance(run, dict):
        return run
    named = walk(run)
    for entry in named.get("sources") or []:
        if isinstance(entry, dict) and not entry.get("label") and isinstance(entry.get("id"), str):
            label = names.get(entry["id"].strip().lower())
            if label:
                entry["label"] = label
    return named


# ---------------------------------------------------------------------------
# The story shape: what a new report must look like to be read
# ---------------------------------------------------------------------------
#
# People read about a fifth of the words on a page and decide in the first
# line whether to read on (NN/g). The report the QA camera photographed on
# 2026-12-12 had a 46-word headline, six equal number cards and fourteen rows
# of text, and was skimmed and dropped. So a report the agent designs is held
# to a shape, and a report that breaks it comes back like a schema error.
# Only a new design is: a weekly refresh fills sections chosen weeks ago with
# nobody there to repair them, so it is held to the schema alone.

#: The verdict: the answer, its number and what to do, in two lines.
VERDICT_MAX_WORDS = 12
#: A finding or an action is read in one glance: its title, and "Do this".
LINE_MAX_WORDS = 12
#: The answer's picture, three findings, what to do, what else moved: six.
STORY_MAX_SECTIONS = 6
#: First words that say a line is not an instruction. A short list on
#: purpose: it catches "The blog…" and "Your ads…", and never refuses a verb
#: it has not heard of.
_NOT_A_VERB = frozenset(
    "a an the this that these those it its there we you your our my i they their he she "
    "blog paid organic google traffic sessions conversions maybe perhaps consider".split()
)
_WORD = re.compile(r"\S+")


def _words(text: Any) -> int:
    return len(_WORD.findall(text)) if isinstance(text, str) else 0


def _starts_with_verb(text: str) -> bool:
    first = text.strip().split(maxsplit=1)[0].strip("\"'“‘(").lower() if text.strip() else ""
    return bool(first) and first[0].isalpha() and first not in _NOT_A_VERB


def _verdict_problems(run: dict) -> list[str]:
    words = _words(run.get("verdict"))
    if words > VERDICT_MAX_WORDS:
        return [f"run/verdict: {words} words, at most {VERDICT_MAX_WORDS}: the answer, its number and what to do; the reason goes in summary"]
    return []


def check_story(sections: list[dict], run: dict) -> list[str]:
    """Every way a new report breaks the story shape, as lines a model can act
    on. Tolerates a run that also breaks its schema, so both lists come back
    in one reply."""
    problems: list[str] = []
    if len(sections) > STORY_MAX_SECTIONS:
        problems.append(
            f"sections: {len(sections)} given, at most {STORY_MAX_SECTIONS}: keep the three findings that matter most, fold the rest into a SignalList"
        )
    problems += _verdict_problems(run)
    for s, prefix, held in _iter_leaves(sections, run):
        block = s.get("block")
        items = held.get("items") if isinstance(held, dict) else None
        if block not in ("SignalList", "ActionList") or not isinstance(items, list):
            continue
        for j, item in enumerate(items):
            if not isinstance(item, dict):
                continue
            at = f"{prefix}/items/{j}"
            if _words(item.get("title")) > LINE_MAX_WORDS:
                problems.append(f"{at}/title: {_words(item['title'])} words, at most {LINE_MAX_WORDS}; the numbers go in {'detail' if block == 'ActionList' else 'impact'}")
            todo = item.get("title") if block == "ActionList" else item.get("action")
            field = "title" if block == "ActionList" else "action"
            if not isinstance(todo, str) or not todo.strip():
                continue
            if block == "SignalList" and _words(todo) > LINE_MAX_WORDS:
                problems.append(f"{at}/action: {_words(todo)} words, at most {LINE_MAX_WORDS}")
            if not _starts_with_verb(todo):
                problems.append(f"{at}/{field}: start with what to do (\"Point the ads at pricing\"), not {todo.split()[0]!r}")
    return problems[:12]


def build_report(title: str, sections: Any, run: Any, *, story: bool = False) -> tuple[dict | None, list[str]]:
    """The stored shape of a designed report, or the problems that stop it.

    Returns ``({"layout", "schema", "run", "adjusted", "sections"}, [])``
    or ``(None, problems)``. What the layout could never draw is taken out of
    the run and noted (``fit_run``), as a shipped report's run is. The
    sections are kept with it so a scheduled refresh can fill the same ones
    again (``routes/schedule_jobs.insights_refresh_report``).

    ``story`` holds a new design to the story shape (``check_story``) as well
    as its schema: BuildReport sets it, a refresh does not.
    """
    problems = check_sections(sections)
    if problems:
        return None, problems
    if not isinstance(run, dict):
        return None, ["run: must be a JSON object"]
    data = dict(run)
    if title and not data.get("title"):
        data["title"] = title.strip()
    schema = build_schema(sections)
    fitted, adjusted = fit_run(schema, data)
    # "/: msg" is the root; anything else is a pointer into the run.
    problems = [f"run{p[1:]}" if p.startswith("/:") else f"run{p}" for p in check_run(schema, fitted)]
    for s, prefix, held in _iter_leaves(sections, fitted):
        if s.get("block") == "Chart" and isinstance(held, dict) and not held.get("points") and not held.get("series"):
            problems.append(f"{prefix}: give points (single line) or series (multiple lines)")
    if story:
        problems += check_story(sections, fitted)
    if problems:
        return None, problems
    return {
        "layout": build_layout(sections),
        "schema": schema,
        "run": fitted,
        "adjusted": adjusted,
        "sections": [dict(s) for s in sections],
    }, []


def build_page_report(
    title: str, page: Any, run: Any, *, manifest: Any = None, schema: dict | None = None, story: bool = False,
    artboard: str = "",
) -> tuple[dict | None, list[str]]:
    """The stored shape of a report the agent wrote as a page
    (``agents/artifacts/page.py``), or the problems that stop it.

    A new page has its schema read off its run. A refresh passes the stored
    ``schema`` and the stored page: the run is held to the schema, and the
    page, already checked once, is kept as it was. ``story`` holds a new
    report's verdict to the story shape, as ``build_report`` does.
    ``artboard`` makes it a designed piece (``agents/artifacts/artboard.py``),
    held to that module's checks and to none made for an analysis.
    """
    from agents.artifacts.artboard import check_artboard, check_piece, unsourced_figures
    from agents.artifacts.page import build_manifest, check_manifest, check_page, check_reading, report_schema

    if artboard:
        if problems := check_artboard(artboard):
            return None, problems
        run, story = run or {}, False
    if not isinstance(run, dict):
        return None, ["run: must be a JSON object"]
    data = dict(run)
    if title and not data.get("title"):
        data["title"] = title.strip()
    fresh = schema is None
    problems = check_manifest(manifest) if fresh else []
    if fresh:
        problems += check_piece(page, artboard) if artboard else check_page(page, data)
        bad_ids = [k for k in data if k not in RESERVED and not _ID.match(k)]
        if bad_ids:
            problems.append(f"run: keys are lowercase letters, digits and _, starting with a letter: {', '.join(map(repr, bad_ids[:4]))}")
    held = schema if schema is not None else report_schema(data, build_schema([]), **({"required": ("title",)} if artboard else {}))
    fitted, adjusted = fit_run(held, data)
    problems += [f"run{p[1:]}" if p.startswith("/:") else f"run{p}" for p in check_run(held, fitted)]
    if story:
        problems += _verdict_problems(fitted)
        if fresh:
            problems += check_reading(fitted)
    if problems:
        return None, problems[:12]
    return {
        "layout": None,
        "schema": held,
        "run": fitted,
        "adjusted": adjusted,
        "sections": [],
        "page": page,
        **({"artboard": artboard, "unsourced": unsourced_figures(page, fitted)} if artboard else {}),
        "manifest": build_manifest(RUNTIME_ARTIFACT_ID, RUNTIME_VERSION, data.get("title") or title, manifest),
    }, []


def build_app_report(
    title: str, app: Any, run: Any, *, manifest: Any = None, schema: dict | None = None, story: bool = False,
    mcp_tools: frozenset[str] = frozenset(), artboard: str = "", room: int = 0,
) -> tuple[dict | None, list[str]]:
    """The stored shape of an app the agent built (``agents/artifacts/app.py``),
    or the problems that stop it. ``room`` is what its source may hold above
    the budget: a member's own version of an app under Apps has some.

    The same envelope and schema as a page report (``build_page_report``): a
    new app has its schema read off its run; a refresh passes the stored
    ``schema`` and the stored app, and only the run is checked and new.
    ``mcp_tools`` is what the builder may declare from their MCP servers.
    ``artboard`` makes it a prototype, as it makes a page a designed piece.
    """
    from agents.artifacts.artboard import SLIDES, check_artboard, check_height
    from agents.artifacts.app import build_manifest, check_app, check_capabilities, check_manifest, normalize_app
    from agents.artifacts.page import check_reading, report_schema

    if artboard:
        problems = check_artboard(artboard)
        if artboard == SLIDES:
            problems = ["artboard: a deck is a page, not an app"]
        if problems:
            return None, problems
        run, story = run or {}, False
    if not isinstance(run, dict):
        return None, ["run: must be a JSON object"]
    data = dict(run)
    if title and not data.get("title"):
        data["title"] = title.strip()
    fresh = schema is None
    if fresh:
        app = normalize_app(app)
        if artboard and isinstance(app, dict) and isinstance(app.get("files"), dict):
            heights = [p for name, text in app["files"].items() if isinstance(text, str) for p in check_height(text, f"app/files/{name}")]
            if heights:
                return None, heights[:12]
    problems = (check_manifest(manifest) + check_app(app, data, room=room)) if fresh else []
    if fresh:
        problems += check_capabilities(manifest, (app or {}).get("files") if isinstance(app, dict) else None, mcp_tools=mcp_tools)
        bad_ids = [k for k in data if k not in RESERVED and not _ID.match(k)]
        if bad_ids:
            problems.append(f"run: keys are lowercase letters, digits and _, starting with a letter: {', '.join(map(repr, bad_ids[:4]))}")
    held = schema if schema is not None else report_schema(data, build_schema([]), **({"required": ("title",)} if artboard else {}))
    fitted, adjusted = fit_run(held, data)
    problems += [f"run{p[1:]}" if p.startswith("/:") else f"run{p}" for p in check_run(held, fitted)]
    if story:
        # The words around an app are held to the page's reading budget.
        problems += _verdict_problems(fitted) + check_reading(fitted)
    if problems:
        return None, problems[:12]
    kept = {"entry": app["entry"], "files": dict(app["files"])} if isinstance(app, dict) else app
    return {
        "layout": None,
        "schema": held,
        "run": fitted,
        "adjusted": adjusted,
        "sections": [],
        "app": kept,
        **({"artboard": artboard} if artboard else {}),
        "manifest": build_manifest(RUNTIME_ARTIFACT_ID, RUNTIME_VERSION, data.get("title") or title, manifest, kept["entry"]),
    }, []


def is_app_report(meta: Any) -> bool:
    """Whether a stored report is an app the agent built."""
    return isinstance(meta, dict) and isinstance(meta.get("app"), dict) and bool((meta["app"] or {}).get("files"))


def is_page_report(meta: Any) -> bool:
    """Whether a stored report is a page the agent wrote, not sections."""
    return isinstance(meta, dict) and isinstance(meta.get("page"), str) and bool(meta["page"])


def fills_again(meta: Any) -> bool:
    """Whether a stored report has something a refresh can fill with a new
    run: its sections, or the page or app it keeps. Never a designed piece,
    which has no numbers to read again. One answer for the schedule and for
    the run it starts: the route asked for sections alone, and refused a page
    the app had offered to refresh."""
    return isinstance(meta, dict) and not meta.get("artboard") and (bool(meta.get("sections")) or is_page_report(meta) or is_app_report(meta))


__all__ = [
    "CATALOGUE",
    "DIAGRAM_BLOCK",
    "LINE_MAX_WORDS",
    "MAX_SECTIONS",
    "MEDIA_BLOCK",
    "ONE_OFF_SOURCES",
    "RUNTIME_ARTIFACT_ID",
    "RUNTIME_KIND",
    "RUNTIME_VERSION",
    "STORY_MAX_SECTIONS",
    "VERDICT_MAX_WORDS",
    "build_layout",
    "build_app_report",
    "build_page_report",
    "build_report",
    "build_schema",
    "can_refresh",
    "fills_again",
    "catalogue_lines",
    "check_sections",
    "check_story",
    "is_app_report",
    "is_page_report",
    "keep_media",
    "media_assets",
    "named_sources",
]
