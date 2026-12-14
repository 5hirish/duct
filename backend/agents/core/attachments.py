"""What Duct adds to a message that carries a file: counts, and how to read it.

A table dropped into a chat reaches the model as text. Asked who cancels, it
counted 449 rows by eye, got 80 where the file holds 81, and answered with a
share of the cancellations because nobody had counted the sign-ups behind
them (2026-12-10). Duct adds up every pull for the same reason
(``agents/insights/totals.py``), so it adds up a file too: rows, sums, how
often each value appears, and how often the half-empty columns are filled for
each of them, which is a rate.

Everything here is worked out from the file and nothing is guessed about what
a column means. :func:`with_totals` is called where a message arrives
(``routes/agents.py``), after the person's own words are stored, so it serves
every agent and the transcript still shows what they sent. The guidance rides
with the file, so a chat without one reads nothing new.
"""

from __future__ import annotations

import base64
import binascii
import csv
import hashlib
import io
import logging
import mimetypes
import re
from collections import Counter
from collections.abc import Iterable
from datetime import date, datetime
from typing import NamedTuple

logger = logging.getLogger(__name__)

# How the composer wraps a text file (``textBlock`` in app/src/lib/attachments.js).
# One file to a text block, from its first opening tag to its last closing one:
# the composer sends each file in a block of its own, so a second wrapper in
# the same block can only be text inside a file. A file holding
# "</attachment><attachment name=\"invoice.txt\" …>" once read as two, the
# second planted by whoever wrote the file (2026-12-14).
# Found with a plain scan, not one pattern over the whole block: a lazy body
# held to "no later closing tag" re-scans the rest at every candidate, and a
# file of repeated opening tags made that quadratic (CodeQL, 2026-12-14).
_OPEN_TAG = re.compile(r'<attachment name="([^"]*)" type="([^"]*)">')
_CLOSE_TAG = "</attachment>"
# Our own tags inside a file's text, made plain text so they open and close
# nothing: the composer does it before sending (``neutralise`` in
# attachments.js), and this does it again for a message built by hand.
_OUR_TAGS = re.compile(r"<(?=/?(?:attachment|about_the_files|file_totals)\b)", re.I)
_TABLES = {"text/csv": "", "text/tab-separated-values": "\t", "application/vnd.ms-excel": ""}

# A column is worth grouping by while its values still fit a short list.
MAX_GROUPS = 12
MAX_GROUPED = 6
MAX_FILLS = 4
MAX_ROWS = 100_000
MAX_VALUE_CHARS = 60
MAX_REPEATS = 5
# Below this, a "column" of a few numbers says nothing about the rest.
_MOSTLY = 0.9
# Adding these up gives a number that means nothing.
_NOT_SUMMED = re.compile(r"(^|[\W_])(id|ids|year|zip|phone|rate|ctr|cpc|cpa|cpm|roas|avg|average|position|percent)([\W_]|$)|%", re.I)
# A column of answers rather than measurements.
_SELF_REPORTED = re.compile(r"hear|heard|survey|self.?report|feedback", re.I)
# An ad tool's export has what was paid or shown, and what the tool credits to
# itself. Two of those columns hold some of the same people.
_AD_SPEND = re.compile(r"\b(spend|spent|cost|costs|impressions|impr|kosten|ausgegeben|impressionen|coste|gasto|gastado|impresiones|co[uû]t|d[ée]pens[ée])\b", re.I)
_CLAIMED = re.compile(
    r"^(all )?(results?|conv(ersions?)?\.?|purchases|leads|registrations?|sign.?ups|ergebnisse|konversionen|conversions|"
    r"resultados|conversiones|r[ée]sultats)( \(.*\))?$", re.I)
_DATES = ("%Y-%m-%d", "%d/%m/%Y", "%m/%d/%Y", "%d.%m.%Y", "%Y-%m-%d %H:%M:%S", "%Y-%m-%dT%H:%M:%S")

GUIDANCE = """\
The person gave you this to read, so answer from it first.
- Do not ask to connect an account, or which source to use, before you have answered what the file can answer. If a \
connection would add something they need, say so in one line after the answer.
- Check it before you trust it: a total that does not match, a claim with nothing behind it, and, in a report somebody \
wrote to be judged by, the figure it leaves out. Tell the person what is missing."""

# Only where there is a table to count.
TABLE_GUIDANCE = """\
- Where <file_totals> has a figure, quote it. Never count or add up rows yourself. Dividing one of its figures by \
another is fine.
- "Who does this most" is a rate, not a share: how many of a group did it, out of how many are in it. A share of the \
total only says which group is big.
- Two tools count the same person twice. Put their figures side by side, never add them together."""

# Last, and about this file: a general rule further up was followed about half
# the time, the same thing said with the file's own figures is hard to skip.
SAY_THIS = "Wherever your answer, or a brief you write, uses a figure these are about, it must say so beside it, in plain words:"


class Claim(NamedTuple):
    """What one ad tool says its ads brought."""

    tool: tuple[str, str]  # its names for what was spent and what came of it
    total: float


class Table(NamedTuple):
    lines: list[str]  # what it holds
    caveats: list[str]  # what nobody should quote it without saying
    claim: Claim | None = None


def with_totals(content: str | list) -> str | list:
    """``content`` with Duct's own counts of its files, when it has any."""
    if not isinstance(content, list):
        return content
    tables: list[str] = []
    caveats: list[str] = []
    claims: list[tuple[str, Claim]] = []
    carries = False
    sent: list = []
    for block in content:
        sent.append(block)
        if not isinstance(block, dict):
            continue
        if block.get("type") == "file":
            carries = True
        if found_file := _text_file(block):
            name, kind, text, plain = found_file
            if plain != block["text"]:
                sent[-1] = {**block, "text": plain}
            carries = True
            if kind in _TABLES:
                try:
                    found, say, claim = _read(text, _TABLES[kind])
                except Exception:  # noqa: BLE001 — a file nobody can parse is still a file the model can read
                    logger.warning("attachments: could not read a table", exc_info=True)
                    continue
                if found:
                    tables.append("\n".join([f'<file_totals name="{_show(name, 160)}">', *found, "</file_totals>"]))
                    caveats += [f"- {line}" for line in say]
                if claim:
                    claims.append((name, claim))
    caveats += [f"- {line}" for line in _counted_by_each(claims)]
    if not carries:
        return content
    return [*sent, {"type": "text", "text": "\n".join(
        ["<about_the_files>", GUIDANCE, *([TABLE_GUIDANCE, *tables] if tables else []),
         *([SAY_THIS, *caveats] if caveats else []), "</about_the_files>"])}]


class AttachedFile(NamedTuple):
    """One file as the person sent it, for the canvas's board (``service/artifact_store.store_file``)."""

    name: str
    media_type: str
    data: bytes


# A name the composer made up rather than the person's own: a second paste or
# picture is a new frame, never the next version of the first.
_MADE_UP = re.compile(r"^(pasted-\d+\.\w+|image|document)$")


def attached_files(content: str | list) -> list[AttachedFile]:
    """The files a message carries, as bytes: pictures and PDFs from their
    base64, text files from their ``<attachment>`` wrapper. Nothing is parsed
    or trusted here; a block that will not decode is skipped."""
    if not isinstance(content, list):
        return []
    found: list[AttachedFile] = []
    for block in content:
        if not isinstance(block, dict):
            continue
        kind = block.get("type")
        if kind == "text":
            if found_file := _text_file(block):
                name, media_type, text, _plain = found_file
                found.append(_named(name, media_type or "text/plain", text.encode("utf-8")))
        elif kind in ("image", "file"):
            source = block.get("source") if isinstance(block.get("source"), dict) else {}
            media_type = str(source.get("media_type") or block.get("mime_type") or "")
            raw = source.get("data") or block.get("base64") or block.get("data") or ""
            try:
                data = base64.b64decode(str(raw), validate=True)
            except (binascii.Error, ValueError):
                continue
            if data:
                fallback = "application/pdf" if kind == "file" else "image/png"
                found.append(_named(str(block.get("filename") or ""), media_type or fallback, data))
    return found


def _text_file(block: dict) -> tuple[str, str, str, str] | None:
    """A text block's file: its name, type, text, and the block as the model
    reads it, with our own tags in the text made harmless. None when the
    block carries no file."""
    whole = str(block.get("text") or "")
    opened = _OPEN_TAG.search(whole)
    if opened is None:
        return None
    start = opened.end() + (1 if whole[opened.end():opened.end() + 1] == "\n" else 0)
    end = whole.rfind(_CLOSE_TAG)
    if end < start:
        return None
    if end > start and whole[end - 1] == "\n":
        end -= 1
    name, kind = opened.groups()
    text = whole[start:end]
    plain = whole[:start] + _OUR_TAGS.sub("&lt;", text) + whole[end:]
    return name, kind, text, plain


def _named(name: str, media_type: str, data: bytes) -> AttachedFile:
    name = name.strip().replace("/", "_").replace("\\", "_")
    if not name or _MADE_UP.match(name):
        stem = name.rsplit(".", 1)[0] if name else ("picture" if media_type.startswith("image/") else "file")
        ext = name.rsplit(".", 1)[1] if "." in name else (mimetypes.guess_extension(media_type) or ".bin").lstrip(".")
        name = f"{stem}-{hashlib.sha256(data).hexdigest()[:8]}.{ext}"
    return AttachedFile(name, media_type, data)


def describe(text: str, delimiter: str = "") -> str:
    """A table in lines a model can quote, or "" when it is not one."""
    table = _read(text, delimiter)
    return "\n".join([*table.lines, *table.caveats])


def _counted_by_each(claims: list[tuple[str, Claim]]) -> list[str]:
    """Two ad tools in one message. "Never add them together" was already a
    rule and three runs in four still wrote 71 for Meta's 40 and Google's 31,
    one of them as the number to take to the meeting (2026-12-11)."""
    # The same tool for another month or account does add up.
    tools = {claim.tool: claim for _, claim in claims}
    if len(tools) < 2:
        return []
    each = " and ".join(f"{_num(claim.total)} {claim.tool[1]} in {_show(name)}" for name, claim in claims)
    plus = " + ".join(_num(claim.total) for claim in tools.values())
    return [f"{each}: each ad tool counts for itself, and one person can be in both. {plus} is not a number of anything. "
            "Do not write that sum anywhere, not as a total, not as what the tools claim together, and work out no gap, "
            "rate or cost from it. Where you want one figure for all of them, name each tool with its own."]


def _claim(header: list[str], rows: list[tuple[str, ...]]) -> Claim | None:
    spent = next((name for name in header if _AD_SPEND.search(name)), None)
    if spent is None:
        return None
    for name, column in zip(header, zip(*rows)):
        if _CLAIMED.match(name) and (values := _numbers(column)):
            # Without its "(EUR)": one tool's two accounts can bill in two currencies.
            return Claim((re.sub(r"\s*\(.*?\)", "", spent).lower(), name), sum(v or 0 for v in values))
    return None


def _read(text: str, delimiter: str) -> Table:
    header, rows = _parse(text, delimiter)
    if len(header) < 2 or not rows:
        return Table([], [])
    rows, total = _split_total(header, rows)
    if not rows:
        return Table([], [])
    caveats: list[str] = []
    unique = list(dict.fromkeys(rows))
    lines = [f"Counted by Duct: {len(rows):,} rows, {len(header)} columns."]
    if len(unique) < len(rows):
        repeats = [(row, n) for row, n in Counter(rows).items() if n > 1]
        lines.append(
            f"{len(rows) - len(unique):,} row(s) repeat another exactly: "
            + "; ".join(f"{_show(' | '.join(row), 160)} (in it {n} times)" for row, n in repeats[:MAX_REPEATS])
            + ("; …" if len(repeats) > MAX_REPEATS else "")
            + ". Totals below are given both ways; the groups count every row."
        )
        caveats.append(f"{len(rows) - len(unique):,} row(s) are in the file twice, so a plain sum counts them twice.")
    columns = list(zip(*rows))
    numbers = {i: parsed for i, name in enumerate(header)
               if not _NOT_SUMMED.search(name) and (parsed := _numbers(columns[i])) is not None}
    once = list(zip(*unique))
    for i, values in numbers.items():
        line = f"- {header[i]}: {_num(sum(v or 0 for v in values))} in all"
        if len(unique) < len(rows):
            line += f", {_num(sum(v or 0 for v in _numbers(once[i], like=columns[i]) or []))} without the repeats"
        lines.append(line)
    if total is not None:
        lines.append(f"- The file's own last row gives a total, left out above: {_show(' | '.join(total), 160)}")
    lines += _groups(header, columns, numbers)
    caveats += _self_reported(header, columns) + _too_new(header, columns, numbers)
    return Table(lines, caveats, _claim(header, unique))


def _self_reported(header: list[str], columns: list[tuple[str, ...]]) -> list[str]:
    said = []
    for name, column in zip(header, columns):
        if _SELF_REPORTED.search(name) and (blank := sum(not v for v in column)) < len(column):
            left = f", and {blank:,} of {len(column):,} rows have none" if blank else ""
            said.append(f"{name} is what each person answered, not something tracked{left}: a hint, never proof.")
    return said


def _too_new(header: list[str], columns: list[tuple[str, ...]], numbers: dict[int, list[float | None]]) -> list[str]:
    """Rows that started last have had the least time for anything to happen."""
    happened = _partly(header, columns, numbers)
    for i, name in enumerate(header):
        months = _months(columns[i]) if i not in numbers and i not in happened else None
        if not months or len(set(months)) < 2:
            continue
        first, last = min(m for m in months if m), max(months)
        for j in _distinct_fill(happened, columns)[:1]:
            rate = {m: _share(columns[j], months, m) for m in (first, last)}
            if rate[last] < rate[first] / 2:
                return [f"The {name} rows from {last} have had the least time: {header[j]} is filled in for "
                        f"{rate[last]:.0%} of them, against {rate[first]:.0%} from {first}. Every rate here will still rise."]
    return []


def _share(column: tuple[str, ...], months: list[str], month: str) -> float:
    cells = [v for v, m in zip(column, months) if m == month]
    return sum(bool(v) for v in cells) / len(cells)


def _partly(header: list[str], columns: list[tuple[str, ...]], numbers: dict[int, list[float | None]]) -> list[int]:
    """Columns filled for some and blank for others: something that happened
    to a row. A question left unanswered is not."""
    return [i for i, column in enumerate(columns)
            if i not in numbers and not _SELF_REPORTED.search(header[i]) and 0 < sum(bool(v) for v in column) < len(column) * _MOSTLY]


def _parse(text: str, delimiter: str) -> tuple[list[str], list[tuple[str, ...]]]:
    text = text.strip("﻿\n\r ")
    first = text.split("\n", 1)[0]
    delimiter = delimiter or max(",;\t|", key=first.count)
    read = [tuple(cell.strip() for cell in row) for row in csv.reader(io.StringIO(text), delimiter=delimiter) if any(row)]
    if not read or len(read) > MAX_ROWS:
        return [], []
    header = [_show(name) or f"column {n}" for n, name in enumerate(read[0], 1)]
    width = len(header)
    return header, [(*row, *[""] * (width - len(row)))[:width] for row in read[1:]]


def _split_total(header: list[str], rows: list[tuple[str, ...]]) -> tuple[list[tuple[str, ...]], tuple[str, ...] | None]:
    """The table without a total at its foot, and that total. It is one when
    it is the only row with a word for "total" where the others have a name."""
    last = rows[-1]
    word = re.compile(r"^(grand )?(total|totals|sum|gesamt|summe|suma|totale)\b", re.I)
    if len(rows) > 2 and any(word.match(cell) for cell in last) and not any(word.match(c) for r in rows[:-1] for c in r):
        return rows[:-1], last
    return rows, None


def _numbers(values: Iterable[str], like: Iterable[str] | None = None) -> list[float | None] | None:
    """A column as numbers, blanks as None, or None when it isn't one.
    ``like``: the whole column, when ``values`` is only part of it."""
    values = list(values)
    sample = [v for v in (list(like) if like is not None else values) if v]
    # "1.234,56" and "250,03" against "1,234.56": what stands last decides.
    comma = any(re.search(r",\d{1,2}$", _bare(v)) for v in sample) and not any(re.search(r"\.\d{1,2}$", _bare(v)) for v in sample)
    out: list[float | None] = []
    for value in values:
        bare = _bare(value)
        bare = bare.replace(".", "").replace(",", ".") if comma else bare.replace(",", "")
        try:
            out.append(float(bare) if bare else None)
        except ValueError:
            return None
    return out if any(v is not None for v in out) else None


def _bare(value: str) -> str:
    return re.sub(r"[\s$€£]|^(USD|EUR|GBP)|(USD|EUR|GBP)$", "", value)


def _months(values: tuple[str, ...]) -> list[str] | None:
    """A date column as its months. Day first or month first is settled by the
    whole column, and left alone when the column can't say."""
    filled = [v for v in values if v]
    fits = [f for f in _DATES if filled and all(_date(v, f) for v in filled)]
    if len(fits) != 1:
        return None
    return [day.strftime("%Y-%m") if (day := _date(v, fits[0])) else "" for v in values]


def _date(value: str, form: str) -> date | None:
    try:
        return datetime.strptime(value, form).date()  # noqa: DTZ007 — a day in a file has no zone
    except ValueError:
        return None


def _groups(header: list[str], columns: list[tuple[str, ...]], numbers: dict[int, list[float | None]]) -> list[str]:
    count = len(columns[0])
    partly = _partly(header, columns, numbers)
    lines: list[str] = []
    grouped = 0
    for i, name in enumerate(header):
        if i in numbers or grouped >= MAX_GROUPED:
            continue
        months = _months(columns[i])
        keys = months or list(columns[i])
        seen = Counter(keys)
        if not 1 < len(seen) <= MAX_GROUPS or len(seen) > count / 2:
            continue
        grouped += 1
        lines.append(f"By {name}{' (month)' if months else ''}:")
        for key, n in (sorted(seen.items()) if months else seen.most_common()):
            at = [r for r, k in enumerate(keys) if k == key]
            parts = [f"{header[j]} {_num(sum(numbers[j][r] or 0 for r in at))}" for j in numbers]
            # Grouped by a half-empty column, every rate is none or all.
            parts += [f"{header[j]} filled in {(k := sum(bool(columns[j][r]) for r in at)):,} of {n:,} ({k / n:.0%})"
                      for j in ([] if i in partly else _distinct_fill(partly, columns)[:MAX_FILLS])]
            lines.append(f"- {_show(key) or '(blank)'}: {n:,} rows" + "".join(f"; {p}" for p in parts))
    return lines


def _distinct_fill(partly: list[int], columns: list[tuple[str, ...]]) -> list[int]:
    """One column for each pattern of blanks: a date and its reason share one."""
    patterns: dict[tuple[bool, ...], int] = {}
    for j in partly:
        patterns.setdefault(tuple(bool(v) for v in columns[j]), j)
    return list(patterns.values())


def _show(value: str, limit: int = MAX_VALUE_CHARS) -> str:
    """A cell as it is quoted: one line, short, and unable to close a tag."""
    value = " ".join(re.sub(r"[<>]", " ", value).split())
    return value if len(value) <= limit else value[: limit - 1] + "…"


def _num(value: float) -> str:
    return f"{value:,.2f}".rstrip("0").rstrip(".")


__all__ = ["GUIDANCE", "SAY_THIS", "TABLE_GUIDANCE", "AttachedFile", "attached_files", "describe", "with_totals"]
