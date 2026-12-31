"""The values `tests.rs` holds the Rust aligner to, printed by the Python one.

`engine/align/align.py` is the reference. Its own functions are run here on
inputs both sides can build exactly, and what they answer is written to
`golden.json` beside this file. Run it again when align.py changes, with the
Python that runs align.py (`engine/align/requirements.txt`):

    python desktop/src-tauri/src/local_models/align/golden.py > desktop/src-tauri/src/local_models/align/golden.json

What the model "heard" is a formula, in quarters (`heard` below, `formula` in
tests.rs). No sum of quarters is ever rounded, so the two sides add up to the
same numbers, and the many paths that come out exactly equal are settled the
same way on both or the test fails.
"""
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[5] / "engine" / "align"))
import align

INDEX = {label: i for i, label in enumerate(align.LABELS)}
SPOKEN = ["Alright,", "um", "it's", "(Duct).", "3rd", "10th", "7", "42", "2026", "day-to-day", "well--known", "café", "MCPs",
          "…", "$5", "東京", " Hello! ", "'tis", "a.b", "11th", "0"]
# name, the words, frames, shift
PATHS = [("plain", ["so", "hello", "all"], 40, 0), ("tight", ["hello", "all"], 12, 5),
         ("numbers", ["take", "42", "$5", "day-to-day"], 60, 11), ("one", ["a"], 3, 2)]
# Words with times, not all in order, one with no letters.
CAPS = [{"text": "so", "startMs": 400, "endMs": 700}, {"text": "$5", "startMs": 700, "endMs": 900},
        {"text": "hello", "startMs": 2600, "endMs": 3000}, {"text": "all", "startMs": 2500, "endMs": 2900},
        {"text": "day-to-day", "startMs": 5200, "endMs": 6000}]
# frames, seconds a frame, the band in seconds, the margin in frames, shift
BANDS = [(400, 0.02, 0.5, 6, 3), (400, 0.0200125, 1.0, 12, 7), (400, 0.02, 0.06, 1, 3)]
LOUDNESS = [-60, -60, -20, -22, -60, -60, -18, -60, -60, -60, -60, -60, -60, -15, -15, -60, -19, -60]


def heard(frames, shift):
    """Log-probabilities for `frames` frames of 29 classes: minus a number of quarters."""
    t = np.arange(frames)[:, None]
    c = np.arange(29)[None, :]
    return -((t * 31 + c * 17 + t * c + shift) % 23).astype(np.float32) / 4.0


def targets(words):
    """The letters to look for and the word each belongs to, built as align.py's main() builds them."""
    tokens, owner = [], []
    for i, word in enumerate(words):
        letters = align.spoken(word)
        if not letters:
            continue
        if tokens:
            tokens.append(INDEX["|"])
            owner.append(-1)
        for letter in letters:
            tokens.append(INDEX["|"] if letter == " " else INDEX[letter])
            owner.append(-1 if letter == " " else i)
    return tokens, owner


def paths():
    out = []
    for name, words, frames, shift in PATHS:
        tokens, owner = targets(words)
        labels, scores, _ = align.forced_align(heard(frames, shift), np.array(tokens, dtype=np.int64))
        spans = align.merge_tokens(labels, np.exp(scores))
        out.append({"name": name, "words": words, "frames": frames, "shift": shift, "targets": tokens, "owner": owner,
                    "labels": labels.tolist(), "spans": [[s.start, s.end, round(s.score, 6)] for s in spans]})
    return out


def band():
    tokens, owner = targets([c["text"] for c in CAPS])
    cases = []
    for frames, spf, seconds, margin, shift in BANDS:
        first, last = align.band_limits(owner, CAPS, frames, spf, seconds)
        labels, _, edge = align.forced_align(heard(frames, shift), np.array(tokens, dtype=np.int64), limits=(first, last), margin=margin)
        cases.append({"frames": frames, "spf": spf, "band": seconds, "margin": margin, "shift": shift,
                      "first": first.tolist(), "last": last.tolist(), "labels": labels.tolist(), "edge": bool(edge)})
    return {"caps": CAPS, "targets": tokens, "owner": owner, "cases": cases}


def loudness():
    """A tone that grows over two seconds."""
    n = align.RATE * 2
    wave = (np.sin(np.arange(n) / 7.0) * np.linspace(0.0, 0.5, n)).astype(np.float32)
    db = align.loudness_db(wave)
    return {"first": [round(v, 6) for v in db[:3]], "last": round(db[-1], 6), "count": len(db)}


print(json.dumps({
    "spoken": {word: align.spoken(word) for word in SPOKEN},
    "paths": paths(),
    "band": band(),
    "voiced": {"db": LOUDNESS, "th": -30, "blobs": align.voiced_blobs(LOUDNESS, -30)},
    "loudness": loudness(),
}, ensure_ascii=False))
