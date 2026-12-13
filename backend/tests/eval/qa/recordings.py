"""Editor Studio's check: does its cut list make the cuts a person would?

The Editor has no conversation to hold. It reads a transcript and proposes
cuts, so it is scored and not interviewed: ``files/<name>.json`` is a
recording's words, stretch by stretch, with what a careful editor would do to
each. No model judges it.

``do`` is what should happen to a stretch: ``keep``, ``cut``, ``trim`` (some of
it goes, the sense stays) or ``once``, a line said twice in a row, of which
exactly one take survives. The words are spread evenly over each stretch, close
enough for the pauses between them to be real.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from typing import Any

from agents.tools.video.cut_list import CutLevel
from agents.tools.video.words import Word, removed_indices
from tests.eval.qa.files import FOLDER

# A stretch is gone when this much of it is, and kept while no more than the
# other is: an "okay, so" may go from a sentence that stays.
GONE, TOUCHED = 0.8, 0.25


@dataclass(frozen=True)
class Stretch:
    says: str
    do: str
    why: str
    first: int
    last: int

    def removed(self, gone: set[int]) -> float:
        return sum(i in gone for i in range(self.first, self.last + 1)) / (self.last - self.first + 1)


def names() -> list[str]:
    return sorted(p.stem for p in FOLDER.glob("*.json"))


def load(name: str) -> tuple[list[Word], list[Stretch]]:
    if name not in names():
        raise SystemExit(f"no recording {name!r}; there are: {', '.join(names())}")
    words: list[Word] = []
    stretches = []
    for part in json.loads((FOLDER / f"{name}.json").read_text(encoding="utf-8"))["parts"]:
        stretches.append(Stretch(part["says"], part["do"], part["why"], len(words), len(words) + len(part["words"]) - 1))
        words += part["words"]
    return words, stretches


def score(stretches: list[Stretch], cuts: list[dict]) -> list[tuple[bool, Stretch, float]]:
    """Each stretch, whether it went the right way, and how much of it was cut."""
    gone = removed_indices(cuts)
    takes = [s.removed(gone) >= GONE for s in stretches if s.do == "once"]
    right = {
        "keep": lambda share: share <= TOUCHED,
        "cut": lambda share: share >= GONE,
        "trim": lambda share: 0 < share < GONE,
        "once": lambda _share: takes.count(False) == 1,
    }
    return [(right[s.do](share), s, share) for s in stretches for share in (s.removed(gone),)]


async def run(name: str, level: CutLevel, llm: Any) -> tuple[list[tuple[bool, Stretch, float]], dict]:
    from agents.tools.video.cuts import propose

    words, stretches = load(name)
    cut = await propose(llm, words, level)
    return score(stretches, cut["cuts"]), cut
