"""A report the agent writes as a page of its own: HTML, its data, its schema.

The catalogue (``runtime.py``) lets the agent pick blocks Duct draws. That
floor keeps every report legible and every report alike: the QA camera
photographed one on 2026-12-12 that stated the right findings in a form
nobody read past its headline. A model that can write a good page is held
back by it. So a designed report may also be an artifact of the format's
``static`` kind, the kind ``captioned-short`` and ``carousel`` already are:
a manifest, one page, a data schema and a run, drawn by the app's own host
(``OwnBlock``) in a sandbox with scripts and no network.

What stays true, page or blocks
-------------------------------
* **The data is the contract.** The page draws whatever run it is sent over
  the MCP Apps bridge; it holds no figure of its own. A weekly refresh writes
  a new run to the same schema and the same page redraws it: nothing about
  the page is written again.
* **Nothing loads from outside.** The page is one document with its CSS and
  JS inline. The app's frame policy blocks every request anyway; this module
  refuses a page that tries, with the same patterns the app's
  ``checkBundle`` uses, so the agent hears it while it can still fix it.
* **One envelope.** The run keeps a report's own fields (title, window,
  verdict, sources), so a card, a schedule and ``can_refresh`` read a page
  report as they read any other.

What is checked, and how far to trust it
----------------------------------------
* External loads: the app's own patterns (reliable for what they name; the
  frame policy is the real guard).
* That the page listens for its data (it names the tool-result message) and
  marks its headline (``data-role="verdict"``), the markup the QA camera
  reads a page by.
* Figures written into the page's visible text that the run does not hold:
  every number of two or more digits outside ``<script>`` and ``<style>``
  must be one of the run's (or a fraction of it as a percentage). Reliable
  for static text. Text a script builds is not read, so a figure typed into
  a script slips past; the one script check is a run figure of four or more
  significant digits that is not a round hundred, written out in the code,
  which a page that reads its data has no reason to hold.

Framework-free. The tool that calls it is ``agents/insights/report_tools.py``.
"""

from __future__ import annotations

import re
from html.parser import HTMLParser
from typing import Any

#: Where a page's file sits in the artifact, and its schema's: the shipped
#: static artifacts' names.
ENTRY = "page.html"
DATA = "data.schema.json"
#: The one place a page report is drawn for now: in the app, as a page. A
#: tile on Home is a later decision (``DISPLAY`` in app/src/lib/artifactFormat.js).
DISPLAYS = ("page",)
#: A page loads with the screen it is on and is written into the document.
MAX_PAGE_CHARS = 120_000
MAX_DESCRIPTION = 1024
MAX_TITLE = 60
#: The message a page that reads its data must listen for (MCP Apps).
TOOL_RESULT = "ui/notifications/tool-result"

#: ``OUTSIDE`` in app/src/lib/artifactFormat.js, the same six patterns.
_OUTSIDE = (
    re.compile(r"""\b(?:src|href|action|poster|data)\s*=\s*["']?\s*(?:https?:)?//""", re.I),
    re.compile(r"""url\(\s*["']?\s*(?:https?:)?//""", re.I),
    re.compile(r"""@import\s+["']?\s*(?:https?:)?//""", re.I),
    re.compile(r"""\bimport\s*(?:\(|[^;]*?from)\s*["']\s*(?:https?:)?//"""),
    re.compile(r"\b(?:fetch|importScripts|EventSource|WebSocket|sendBeacon)\s*\("),
    re.compile(r"\bXMLHttpRequest\b"),
)
_NUMBER = re.compile(r"(?<![\w.])\d{1,3}(?:,\d{3})+(?:\.\d+)?(?![\w])|(?<![\w.,])\d+(?:\.\d+)?(?![\w])")


class _Text(HTMLParser):
    """The visible text of a page and the text of its scripts, apart."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.text: list[str] = []
        self.script: list[str] = []
        self._in: list[str] = []

    def handle_starttag(self, tag: str, attrs: list) -> None:
        if tag in ("script", "style", "template"):
            self._in.append(tag)

    def handle_endtag(self, tag: str) -> None:
        if self._in and self._in[-1] == tag:
            self._in.pop()

    def handle_data(self, data: str) -> None:
        if not self._in:
            self.text.append(data)
        elif self._in[-1] == "script":
            self.script.append(data)


def _value(token: str) -> float | None:
    try:
        return float(token.replace(",", ""))
    except ValueError:
        return None


def run_figures(run: Any) -> set[float]:
    """Every number the run holds, as numbers and as written in its strings."""
    out: set[float] = set()

    def walk(node: Any) -> None:
        if isinstance(node, bool):
            return
        if isinstance(node, (int, float)):
            out.add(round(float(node), 6))
        elif isinstance(node, str):
            for token in _NUMBER.findall(node):
                if (v := _value(token)) is not None:
                    out.add(round(v, 6))
        elif isinstance(node, dict):
            for value in node.values():
                walk(value)
        elif isinstance(node, list):
            for value in node:
                walk(value)

    walk(run)
    return out


def _known(value: float, figures: set[float]) -> bool:
    """Whether a figure on the page is one of the run's, as written or as a
    fraction shown as a percentage (0.55 on the page as 55)."""
    return any(abs(value - f) < 1e-6 or abs(value - f * 100) < 0.05 for f in figures)


def _specific(token: str, value: float) -> bool:
    """Whether a number in a script is too particular to be a layout constant:
    four or more significant digits and not a round hundred (4,626, 8849.25),
    where a width, a padding factor or a step (600, 0.25, 12) is not."""
    digits = token.replace(",", "").replace(".", "").lstrip("0")
    return len(digits) >= 4 and not (value == int(value) and value % 100 == 0)


def check_page(page: Any, run: Any) -> list[str]:
    """Every way a page cannot be stored, as lines a model can act on."""
    if not isinstance(page, str) or not page.strip():
        return ["page: one HTML document, with its CSS and JS inline"]
    problems: list[str] = []
    if len(page) > MAX_PAGE_CHARS:
        problems.append(f"page: {len(page)} characters, at most {MAX_PAGE_CHARS}")
    if "<html" not in page.lower():
        problems.append("page: a whole document, from <!doctype html> to </html>")
    for pattern in _OUTSIDE:
        if found := pattern.search(page):
            problems.append(f"page: loads or calls something outside the page ({found.group(0).strip()!r}); inline it, or leave it out")
            break
    if not re.search(r"""data-role\s*=\s*["']?verdict""", page):
        problems.append('page: mark the headline with data-role="verdict" (and each finding, action and highlighted mark), as the report skill shows')
    if TOOL_RESULT not in page:
        problems.append(f"page: never listens for its data; read the run from the {TOOL_RESULT!r} message, as the report skill shows")
    parsed = _Text()
    try:
        parsed.feed(page)
    except Exception:  # noqa: BLE001 — html.parser is lenient; a crash is a page we cannot read
        return [*problems, "page: not HTML Duct can read"]
    figures = run_figures(run)
    typed = sorted({
        token for token in _NUMBER.findall(" ".join(parsed.text))
        if (v := _value(token)) is not None and v >= 10 and not _known(v, figures)
    })
    if typed:
        problems.append(
            f"page: figures written into the page that the run does not hold: {', '.join(typed[:6])}. "
            "Every figure comes from the run, so a refresh can change it"
        )
    copied = sorted({
        token for token in _NUMBER.findall(" ".join(parsed.script))
        if (v := _value(token)) is not None and _known(v, figures) and _specific(token, v)
    })
    if copied:
        problems.append(
            f"page: the script holds the run's figures ({', '.join(copied[:6])}); read them from the data instead, or a refresh will not change them"
        )
    return problems


# ---------------------------------------------------------------------------
# How much a page says
# ---------------------------------------------------------------------------
#
# A page's words live in its run, so the run is where length is measured. The
# Performance Max page Sonnet wrote on 2026-12-12 passed every other check and
# was thrown away on sight: about 650 words, paragraphs of seven lines, €19.55
# written four times. These are the budgets of the readability skill, held in
# code so a page that breaks them comes back while the agent can still cut.

#: A string of this many words or more is prose; shorter is a label or a name.
PROSE_MIN_WORDS = 4
#: Every sentence of prose on the page, together: one screen of reading.
PAGE_MAX_WORDS = 250
#: One string is at most two lines in a half-width column.
PROSE_MAX_WORDS = 25
#: A figure said this many times is said too often.
REPEATS = 3
#: Not read on the page, or folded by nature.
_UNREAD = frozenset({"sources", "method_note"})


def _prose(run: Any) -> list[tuple[str, str]]:
    """Every prose string in the run, with where it sits."""
    out: list[tuple[str, str]] = []

    def walk(node: Any, at: str) -> None:
        if isinstance(node, str):
            if len(node.split()) >= PROSE_MIN_WORDS:
                out.append((at, node))
        elif isinstance(node, dict):
            for key, value in node.items():
                if not (at == "run" and key in _UNREAD):
                    walk(value, f"{at}/{key}")
        elif isinstance(node, list):
            for i, value in enumerate(node):
                walk(value, f"{at}/{i}")

    walk(run, "run")
    return out


def check_reading(run: Any) -> list[str]:
    """Every way a page says too much, as lines a model can act on."""
    if not isinstance(run, dict):
        return []
    prose = _prose(run)
    problems: list[str] = []
    total = sum(len(text.split()) for _, text in prose)
    if total > PAGE_MAX_WORDS:
        # Name what to cut: a bare total sent Sonnet round three times at 260
        # words without converging (2026-12-12). Longest first, the biggest
        # saving the first thing it reads.
        over = total - PAGE_MAX_WORDS
        longest = sorted(prose, key=lambda p: -len(p[1].split()))[:4]
        where = "; ".join(f"{at} ({len(text.split())})" for at, text in longest)
        # A model cannot count words the way this does, so trimming a few
        # never converged: Sonnet sent 257 words back twice (2026-12-12).
        # Name one whole line whose removal is enough, the shortest that is.
        enough = sorted((p for p in prose if len(p[1].split()) >= over and p[0] != "run/verdict"), key=lambda p: len(p[1].split()))
        drop = (
            f" Dropping {enough[0][0]} ({len(enough[0][1].split())} words) alone brings it to {total - len(enough[0][1].split())}."
            if enough else ""
        )
        problems.append(
            f"run: {total} words of prose, at most {PAGE_MAX_WORDS}: cut at least {over}.{drop} "
            f"Longest: {where}. Drop whole lines rather than trimming words, which rarely gets under: what restates "
            "the headline, explains the method or hedges goes first, and a repeated comparison becomes one sentence"
        )
    for at, text in prose:
        if (n := len(text.split())) > PROSE_MAX_WORDS:
            problems.append(f"{at}: {n} words, at most {PROSE_MAX_WORDS}; one point, two lines")
    seen: dict[str, int] = {}
    for _, text in prose:
        for token in set(_NUMBER.findall(text)):
            if (v := _value(token)) is not None and (v >= 100 or "." in token):
                seen[token] = seen.get(token, 0) + 1
    repeated = sorted(t for t, n in seen.items() if n >= REPEATS)
    if repeated:
        problems.append(
            f"run: {', '.join(repeated[:4])} written {REPEATS} times or more; say each figure once, where it proves something"
        )
    return problems[:8]


def check_manifest(manifest: Any) -> list[str]:
    """What the agent fills of the manifest: what the report is and where it shows."""
    if manifest is None:
        return []
    if not isinstance(manifest, dict):
        return ["manifest: an object with description and display"]
    problems: list[str] = []
    extra = set(manifest) - {"description", "display"}
    if extra:
        problems.append(f"manifest: only description and display are yours; Duct fills {', '.join(sorted(extra))}")
    description = manifest.get("description", "")
    if not isinstance(description, str) or len(description) > MAX_DESCRIPTION:
        problems.append(f"manifest/description: what the report answers and for whom, up to {MAX_DESCRIPTION} characters")
    display = manifest.get("display", list(DISPLAYS))
    if not isinstance(display, list) or not display or any(d not in DISPLAYS for d in display):
        problems.append(f"manifest/display: one of {', '.join(DISPLAYS)}; a page report is drawn as a page for now")
    return problems


def build_manifest(artifact_id: str, version: str, title: str, manifest: dict | None) -> dict:
    """The manifest of a page report, in the artifact format's own shape
    (``ARTIFACT_SCHEMA``): Duct's id and version, the agent's words."""
    given = manifest or {}
    clipped = (title or "Report").strip()[:MAX_TITLE] or "Report"
    return {
        "$schema": "https://getduct.ai/schemas/artifact/v1.json",
        "id": artifact_id,
        "version": version,
        "title": clipped,
        "description": (str(given.get("description") or "").strip() or clipped)[:MAX_DESCRIPTION],
        "display": list(given.get("display") or DISPLAYS),
        "app": {"kind": "static", "entry": ENTRY, "data": DATA},
    }


# ---------------------------------------------------------------------------
# The schema, derived from the run
# ---------------------------------------------------------------------------
#
# The run the agent wrote is the example the schema is read from: each object
# keeps the keys it has (a key every item of a list has is required), each
# value its type. Every value may also be null, which is how a refresh says
# a source could not be read without failing the week. Only keywords both
# validators enforce (SCHEMA_KEYWORDS in app/src/lib/artifactFormat.js).

_SCALAR = {bool: "boolean", int: "number", float: "number", str: "string"}


def _merge(schemas: list[dict]) -> dict:
    """One schema for the items of a list, from each item's."""
    # Unconstrained `{}` comes from a `null` placeholder on day 1; merge concrete
    # shapes so one null item does not erase an object or array schema.
    concrete = [s for s in schemas if s]
    if not concrete:
        return {}
    objects = [s for s in concrete if s.get("type") == ["object", "null"]]
    if objects and len(objects) == len(concrete):
        keys: dict[str, list[dict]] = {}
        for s in objects:
            for key, sub in s["properties"].items():
                keys.setdefault(key, []).append(sub)
        required = [k for k in keys if all(k in s["properties"] for s in objects)]
        return {
            "type": ["object", "null"],
            "required": required,
            "additionalProperties": False,
            "properties": {k: _merge(v) for k, v in keys.items()},
        }
    types = sorted(
        {
            t
            for s in concrete
            for t in (s["type"] if isinstance(s.get("type"), list) else ([s["type"]] if s.get("type") else []))
        }
        | {"null"}
    )
    if "array" in types and len(types) == 2:
        items = [s["items"] for s in concrete if "items" in s]
        return {"type": ["array", "null"], **({"items": _merge(items)} if items else {})}
    # Mixed shapes under one key (e.g. a string and an object): leave unconstrained
    # rather than stripping object/array and failing valid items.
    if "object" in types or "array" in types:
        return {}
    return {"type": types}


def derive_schema(value: Any) -> dict:
    """A JSON Schema the run fits and a refresh of the same shape fits too."""
    if isinstance(value, dict):
        return {
            "type": ["object", "null"],
            "required": list(value),
            "additionalProperties": False,
            "properties": {k: derive_schema(v) for k, v in value.items()},
        }
    if isinstance(value, list):
        return {"type": ["array", "null"], **({"items": _merge([derive_schema(v) for v in value])} if value else {})}
    kind = _SCALAR.get(type(value))
    # A field that is null on run #1 stays open so a later refresh can fill it.
    return {"type": [kind, "null"]} if kind else {}


def report_schema(run: dict, envelope: dict, *, required: tuple[str, ...] = ("title", "window", "verdict")) -> dict:
    """The schema of a page report's run: the report's own fields as every
    designed report has them (``envelope``, the shared definitions), the
    rest read off the run. ``required`` is which of its own fields it must
    have: a designed piece (``artboard.py``) has a title and no verdict."""
    props = dict(envelope["properties"])
    for key, value in run.items():
        if key not in props:
            props[key] = derive_schema(value)
    return {
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "title": "A report Duct's agent wrote as a page",
        "type": "object",
        "required": [*required, *[k for k in run if k not in envelope["properties"]]],
        "additionalProperties": False,
        "properties": props,
        "$defs": envelope["$defs"],
    }


__all__ = [
    "DATA",
    "DISPLAYS",
    "ENTRY",
    "MAX_PAGE_CHARS",
    "TOOL_RESULT",
    "build_manifest",
    "check_manifest",
    "check_page",
    "check_reading",
    "derive_schema",
    "report_schema",
    "run_figures",
]
