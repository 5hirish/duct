"""A transcript's words: how they are compared, counted and shown to the model.

A word is ``{"text", "startMs", "endMs"}`` and its index in the list is its
name everywhere: in a cut, in a chapter, in what the render helper is sent.
One a computer listened for also has ``"soundEndMs"`` (#966), which nothing
here reads: it is for the helper, which places a cut's edge by it.
The list keeps its length and its times once stored, so an index never goes
stale; only a word's spelling can change, when the person corrects it.
"""

from __future__ import annotations

import re
import unicodedata
from bisect import bisect_right
from collections.abc import Sequence
from typing import Any

Word = dict[str, Any]

# The same pattern as FILLER in engine/lib/cut.mjs. These are found by rule
# because a model asked for them misses about one in four (Ep 0003 shipped
# with 22) and the pattern misses none the transcript has.
FILLER = re.compile(r"^(u+m+|u+h+|uhm+|e+r+m+|h+m+|m+h*m+|a+h+)[.,?!…]*$", re.IGNORECASE)

# A silence this long reads as a pause to the model: where a thought ended, or
# where a tic can go without clipping the word beside it.
PAUSE_MS = 700
_LINE_WORDS = 24
# Left around a word a piece starts or ends on, so it is not clipped. A
# transcript's times are a little tight at the start of a word.
_BREATH_MS = 80
_SENTENCE_END = re.compile(r"[.?!]$")


def norm(text: str) -> str:
    """``text`` as the helper compares it (``removedWords`` in the engine):
    lower case, no punctuation but the apostrophe, single spaces. A cut's text
    has to equal its words after this, here and again on the computer."""
    folded = unicodedata.normalize("NFKD", text).lower().replace("‘", "'").replace("’", "'")
    kept = "".join(c for c in folded if c.isalnum() or c in "' ")
    return " ".join(kept.split())


def is_filler(word: Word) -> bool:
    return bool(FILLER.match(str(word["text"]).strip()))


def text_of(words: list[Word], first: int, last: int) -> str:
    return " ".join(str(w["text"]) for w in words[first : last + 1])


def pause_before(words: list[Word], index: int) -> int:
    """Milliseconds of silence before a word, by the transcript's timings."""
    if index <= 0:
        return int(words[0]["startMs"])
    return max(0, int(words[index]["startMs"]) - int(words[index - 1]["endMs"]))


def _clock(ms: int) -> str:
    return f"{ms // 60000}:{ms % 60000 // 1000:02d}"


# How a marked moment is written in front of its word, and the most a recording
# carries (the recorder's own cap, ``MAX_MARKS`` in the desktop shell).
FLAG = "(flag)"
MAX_MARKS = 200
# A word still counts as being said for this long after it ends: ``WORD_TAIL``
# in the page's recordingPlayer.js, so a flag is on the same word in both.
_WORD_TAIL_MS = 250


def marked_words(words: list[Word], marks_ms: Sequence[int]) -> set[int]:
    """The word each marked moment sits on: the one being said then, or the
    next one when the moment fell in a silence. A moment after the last word
    has no word. The same rule the page draws its flags by (``momentWords``
    in ``app/src/lib/recordingPlayer.js``), so the model reads a flag where
    the person sees one."""
    starts = [int(w["startMs"]) for w in words]
    found: set[int] = set()
    for mark in marks_ms:
        # The last word that has started by then, if it is still being said; else the next to start.
        at = bisect_right(starts, mark) - 1
        if at < 0 or mark >= int(words[at]["endMs"]) + _WORD_TAIL_MS:
            at += 1
        if at < len(words):
            found.add(at)
    return found


def numbered(words: list[Word], start: int = 0, end: int | None = None, marks_ms: Sequence[int] = ()) -> str:
    """The words from ``start`` to ``end`` as the model reads them: every word
    with its number, a new line at each sentence or pause, the pause written
    out. Numbering every word costs tokens and saves the model from counting,
    which is where a cut lands one word off. A moment the person marked while
    recording is a ``FLAG`` in front of its word."""
    end = len(words) if end is None else end
    flagged = marked_words(words, marks_ms) if marks_ms else set()
    lines: list[str] = []
    line: list[str] = []
    line_start = start
    for i in range(start, end):
        if not line:
            line_start = i
        line.append(f"{FLAG} {i}:{words[i]['text']}" if i in flagged else f"{i}:{words[i]['text']}")
        gap = pause_before(words, i + 1) if i + 1 < len(words) else 0
        if gap >= PAUSE_MS or len(line) >= _LINE_WORDS or _SENTENCE_END.search(str(words[i]["text"])):
            pause = f"  (pause {gap / 1000:.1f}s)" if gap >= PAUSE_MS else ""
            lines.append(f"[{_clock(int(words[line_start]['startMs']))}] {' '.join(line)}{pause}")
            line = []
    if line:
        lines.append(f"[{_clock(int(words[line_start]['startMs']))}] {' '.join(line)}")
    return "\n".join(lines)


def removed_indices(cuts: list[dict]) -> set[int]:
    """Every word index a cut list takes out, leaving aside the cuts switched off."""
    gone: set[int] = set()
    for cut in cuts:
        if not cut.get("off"):
            gone.update(range(cut["words"][0], cut["words"][1] + 1))
    return gone


def kept_text(words: list[Word], cuts: list[dict]) -> str:
    """What is still said once the cuts are made."""
    gone = removed_indices(cuts)
    return " ".join(str(w["text"]) for i, w in enumerate(words) if i not in gone)


def timed(words: list[Word], start: float = 0, limit: int | None = None) -> tuple[str, float | None]:
    """What is said from ``start`` seconds on, a line to a sentence or a pause,
    each with the seconds it runs: ``[12.4-17.9] So this is the part``. For a
    model choosing pieces by time, where ``numbered`` is for one choosing words.
    Stops after ``limit`` words; the second value is where to read on from."""
    first = next((i for i, w in enumerate(words) if int(w["endMs"]) > start * 1000), len(words))
    end = len(words) if limit is None else min(len(words), first + limit)
    lines: list[str] = []
    line = first
    for i in range(first, end):
        last = i + 1 == end
        gap = 0 if last else pause_before(words, i + 1)
        if last or gap >= PAUSE_MS or i - line + 1 >= _LINE_WORDS or _SENTENCE_END.search(str(words[i]["text"])):
            lines.append(f"[{int(words[line]['startMs']) / 1000:.1f}-{int(words[i]['endMs']) / 1000:.1f}] {text_of(words, line, i)}")
            line = i + 1
    return "\n".join(lines), (int(words[end]["startMs"]) / 1000 if end < len(words) else None)


def off_a_word(words: list[Word], seconds: float, *, ending: bool) -> float:
    """``seconds`` moved off a word it would cut in half: back to just before
    the word for where a piece starts, on to just after it for where one ends."""
    at = seconds * 1000
    for word in words:
        start, end = int(word["startMs"]), int(word["endMs"])
        if start < at < end:
            return (end + _BREATH_MS) / 1000 if ending else max(0, start - _BREATH_MS) / 1000
        if start >= at:
            break
    return seconds
