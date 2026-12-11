"""A figure in a post that nobody gave Duct.

Asked to turn a photo of a shoebox into a post, Duct wrote that a receipt is
"logged in three seconds" and that its author had kept the box "for three
years as a freelancer" (2026-12-10). Nobody had said either, the rule against
it was already in the prompt, and the author liked the post: they would have
published it. A rule the model may forget is a suggestion, so the writer
checks, the way it checks length and banned words (``voice_rules``).

What it can check is a figure: a duration, a percentage, an amount, a count.
Each one in the post has to appear in something the session was told
(``told_text``). A first unsourced one sends the draft back once, with the
phrase quoted; the same one sent again is saved and named in the result, since
"give it ten minutes" is advice and nobody has to have said it. Anything else a
post can make up (a habit, a room, a conversation) is the prompt's to prevent
(``craft.TRUE_CRAFT``).

Digits are read in any language, number words in English only.
"""

from __future__ import annotations

import re
from collections.abc import Iterable, Iterator
from typing import Any, NamedTuple

# What the agent wrote itself, or that quotes the post back: never a source.
OWN_WORDS = frozenset({
    "submit_post_draft", "submit_plan", "revise_plan_days", "submit_assessment", "edit_slide", "restore_slide",
    "render_slide", "fetch_post", "fetch_slide_context", "fetch_content_history", "fetch_panel_posts",
    "generate_image", "edit_image", "generate_video", "see_opening", "write_todos", "LoadTools", "RememberFact",
    "review_post", "draft_post",
    "web_search",  # Claude's own search is heard as addresses alone, and a digit in a link backs nothing
})
# The post or plan as it stands rides in the person's turn (routes/agents.py),
# and the rules a post is written to come with it being opened (prompts.build_post_brief):
# the numbers in either are nobody's facts.
_WORKING = re.compile(r"<(working_post|working_plan|post_rules)\b[\s\S]*?</\1>")

_ONES = dict(zip(
    "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen "
    "eighteen nineteen".split(), range(1, 20)))
_TENS = dict(zip("twenty thirty forty fifty sixty seventy eighty ninety".split(), range(20, 100, 10)))
_SCALES = {"hundred": 100, "thousand": 1000, "million": 1_000_000}
_WORD = "|".join([*_ONES, *_TENS, *_SCALES])
_WORDS = rf"(?:{_WORD})(?:(?:[\s-]+|\s+and\s+)(?:{_WORD}))*"

_TIME = {
    "second": r"seconds?|secs?|sekunden?|segundos?|secondes?|秒",
    "minute": r"minutes?|mins?|minuten?|minutos?|分钟|分",
    "hour": r"hours?|hrs?|stunden?|horas?|heures?|小时|時間",
    "day": r"days?|tagen?|tage?|d[ií]as?|jours?|天|日",
    "week": r"weeks?|wochen?|semanas?|semaines?|周|週間",
    "month": r"months?|monaten?|monate?|mes(?:es)?|m[eê]s|mois|个月|か月",
    "year": r"years?|yrs?|jahren?|jahre?|a[ñn]os?|ans?|ann[ée]es?|年",
}
_FIGURE = re.compile(
    rf"(?P<sign>[$€£]\s?)?(?<![\w:/.,])(?P<n>\d[\d.,]*\d|\d|\b{_WORDS}\b)(?P<k>[kKmM]\b)?"
    rf"(?:(?P<pc>\s?%|\s?percent\b|\s?prozent\b|\s?por ciento\b|\s?por cento\b)|(?P<cur>\s?[€$£])"
    rf"|(?P<gap>[\s-]?)(?:{'|'.join(f'(?P<{unit}>{forms})' for unit, forms in _TIME.items())})(?![a-zà-ÿ])"
    rf"|(?P<after>\s+[^\W\d]+)|(?P<times>\s?[x×]\b)|(?![\w:/]))",
    re.I,
)
_URL = re.compile(r"https?://\S+|\b[\w-]+(?:\.[\w-]+)+/\S*")
# Below this a bare count is usually the post's own structure: "three things".
_COUNT_FROM = 10


class Figure(NamedTuple):
    phrase: str
    value: float
    unit: str  # a time unit, or "" for an amount, a percentage or a count


def told_text(heard: Iterable[tuple[str, str]]) -> str:
    """What counts as a source, out of what a session read: ``(who, words)``,
    ``who`` being "person", a tool's name or a sub-agent's."""
    return "\n".join(_WORKING.sub(" ", words) for who, words in heard if who not in OWN_WORDS)


def post_words(slides: Iterable[Any], caption: str = "", replies: Iterable[str] | None = None, title: str = "") -> str:
    """Every word a post publishes, from typed slides or stored ones."""
    parts = [title, caption, *(replies or [])]
    for slide in slides or []:
        s = slide if isinstance(slide, dict) else slide.model_dump(mode="json")
        parts += [s.get("headline"), s.get("subtext"), re.sub(r"<[^>]*>", " ", s.get("html") or "")]
        parts += [(cell or {}).get("label") for cell in s.get("items") or []]
    return "\n".join(p for p in parts if p)


def sent_back(figures: list[str]) -> str:
    """What the writer answers the first time."""
    quoted = ", ".join(f'"{f}"' for f in figures)
    return (
        f"Nothing saved yet. The post says {quoted}, and nothing you were given says so: not the person, the project, "
        "a file or a page you read. Its author would be asked where it comes from. Say the line without it, and check "
        "the rest for anything else you made up about them. If it is advice or your own arithmetic, not a claim, "
        "submit again as it is and tell the person which figures are yours."
    )


def unsourced(words: str, told: str) -> list[str]:
    """The figures in ``words`` that ``told`` never gives, as the post says them."""
    known = list(_figures(told))
    values = {f.value for f in known}
    durations = {(f.value, f.unit) for f in known if f.unit}
    out: list[str] = []
    for figure in _figures(words, post=True):
        # "3" is in every conversation; "3 seconds" is not.
        found = (figure.value, figure.unit) in durations if figure.unit else figure.value in values
        if not found and figure.phrase not in out:
            out.append(figure.phrase)
    return out


def _figures(text: str, *, post: bool = False) -> Iterator[Figure]:
    for match in _FIGURE.finditer(_URL.sub(" ", text or "")):
        value = _value(match["n"])
        if value is None:
            continue
        value *= {"k": 1000, "m": 1_000_000}.get((match["k"] or "").lower(), 1)
        unit = next((u for u in _TIME if match[u]), "")
        claims = unit or match["pc"] or match["sign"] or match["cur"] or match["k"] or match["times"]
        if post and not claims and (value < _COUNT_FROM or (value == int(value) and 1900 <= value <= 2100)):
            continue
        yield Figure(" ".join(match[0].split()), value, unit)


def _value(text: str) -> float | None:
    if text[0].isdigit():
        # "1,234.50", "1.234,50", "1,234" and "7,99": a group of exactly three
        # digits is a thousand, anything else after a mark is a decimal.
        head, mark, tail = re.fullmatch(r"(.*?)(?:([.,])(\d{1,2}|\d{4,}))?", text).groups()
        try:
            return float(re.sub(r"[.,]", "", head) + (f".{tail}" if mark else ""))
        except ValueError:
            return None
    total = current = 0
    for word in re.split(r"[\s-]+", text.lower()):
        if word in _SCALES:
            current = max(current, 1) * _SCALES[word]
            if _SCALES[word] >= 1000:
                total, current = total + current, 0
        else:
            current += _ONES.get(word) or _TENS.get(word) or 0
    return float(total + current)


__all__ = ["OWN_WORDS", "post_words", "sent_back", "told_text", "unsourced"]
