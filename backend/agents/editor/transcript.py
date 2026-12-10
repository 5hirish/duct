"""A transcript's words: how they are compared, counted and shown to the model.

A word is ``{"text", "startMs", "endMs"}`` and its index in the list is its
name everywhere: in a cut, in a chapter, in what the render helper is sent.
The list keeps its length and its times once stored, so an index never goes
stale; only a word's spelling can change, when the person corrects it.
"""

from __future__ import annotations

import re
import unicodedata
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


def numbered(words: list[Word], start: int = 0, end: int | None = None) -> str:
    """The words from ``start`` to ``end`` as the model reads them: every word
    with its number, a new line at each sentence or pause, the pause written
    out. Numbering every word costs tokens and saves the model from counting,
    which is where a cut lands one word off."""
    end = len(words) if end is None else end
    lines: list[str] = []
    line: list[str] = []
    line_start = start
    for i in range(start, end):
        if not line:
            line_start = i
        line.append(f"{i}:{words[i]['text']}")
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
