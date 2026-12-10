"""The vocabulary of a cut list, and the shapes the model answers in.

The reasons and levels cross the wire (``app/src/lib/editorEnums.js`` mirrors
them) and the reasons also cross to the render helper, whose guard holds the
same list (``CUT_REASONS`` in ``engine/lib/guard.mjs``): a reason added here
and not there is a cut the helper refuses.
"""

from __future__ import annotations

from enum import StrEnum
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class CutReason(StrEnum):
    """Why words go. The first is found by rule, the last is the person's own."""

    FILLER = "filler"                # um, uh: found by pattern, never asked of the model
    RETAKE = "retake"                # the abandoned first try before a restart
    CLARITY = "clarity"              # a false start, a redundant setup, a sentence said twice
    TIC = "tic"                      # "essentially", "actually", "right?" as a habit
    AWKWARD = "awkward"              # a stumble or a stray word that reads as a mistake
    EARLY_GOODBYE = "early-goodbye"  # a sign-off said before the real end
    YOURS = "yours"                  # struck by the person in the review


class CutLevel(StrEnum):
    """How hard to cut: what the person picks before the proposal."""

    LIGHT = "light"    # fillers, retakes and long pauses; every sentence survives
    MEDIUM = "medium"  # plus tics, false starts and repeated setup
    HEAVY = "heavy"    # plus asides and anything the viewer would skip


# What the model may say at each level. Enforced after the call, not only asked
# for in the prompt: a light cut that drops a sentence "for clarity" is a model
# overreaching, and the person chose light so that could not happen.
LEVEL_REASONS: dict[CutLevel, frozenset[CutReason]] = {
    CutLevel.LIGHT: frozenset({CutReason.RETAKE, CutReason.EARLY_GOODBYE}),
    CutLevel.MEDIUM: frozenset({CutReason.RETAKE, CutReason.EARLY_GOODBYE, CutReason.CLARITY, CutReason.TIC, CutReason.AWKWARD}),
    CutLevel.HEAVY: frozenset({CutReason.RETAKE, CutReason.EARLY_GOODBYE, CutReason.CLARITY, CutReason.TIC, CutReason.AWKWARD}),
}

# Any silence longer than maxSec becomes leadSec + tailSec (the helper measures
# it on the waveform). Medium is the setting two published episodes were cut at.
LEVEL_GAPS: dict[CutLevel, dict[str, float]] = {
    CutLevel.LIGHT: {"maxSec": 0.8, "leadSec": 0.25, "tailSec": 0.2},
    CutLevel.MEDIUM: {"maxSec": 0.5, "leadSec": 0.2, "tailSec": 0.15},
    CutLevel.HEAVY: {"maxSec": 0.35, "leadSec": 0.15, "tailSec": 0.1},
}


class ProposedCut(BaseModel):
    """One run of words to remove, as the model names it. ``text`` is the
    check: the words it believes are at ``first``..``last``."""

    model_config = ConfigDict(extra="ignore")

    first: int = Field(description="Number of the first word to cut")
    last: int = Field(description="Number of the last word to cut (the same number for one word)")
    text: str = Field(description="The words being cut, copied exactly from the transcript")
    why: Literal["retake", "clarity", "tic", "awkward", "early-goodbye"]


class ProposedChapter(BaseModel):
    model_config = ConfigDict(extra="ignore")

    word: int = Field(description="Number of the word the chapter starts on")
    title: str = Field(description="Two to five words, sentence case, what the viewer learns here")


class CutProposal(BaseModel):
    model_config = ConfigDict(extra="ignore")

    cuts: list[ProposedCut] = Field(default_factory=list)
    chapters: list[ProposedChapter] = Field(default_factory=list)


class Kit(BaseModel):
    """What goes beside the video when it is published."""

    model_config = ConfigDict(extra="ignore")

    titles: list[str] = Field(default_factory=list, description="Three titles, the strongest first")
    description: str = Field(default="", description="Two or three short paragraphs, no chapter list, no hashtags")
    tags: list[str] = Field(default_factory=list, description="Up to eight search phrases")
