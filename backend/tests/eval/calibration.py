"""Is the judge right? Its verdicts held against a person's, marker by marker.

Our judges are cheap models that were never checked against people, and a
judge's accuracy is not something to assume: on hard cases strong judges come
close to chance, and they lean lenient (Thakur et al., 2024; Tan et al., 2024).
So a person labels stored runs, pass or fail per marker, without seeing the
judge's verdict, and this module says how often the judge agrees:

* **TPR**: of the runs the person passed, how many the judge passed.
* **TNR**: of the runs the person failed, how many the judge failed.
* **Cohen's kappa**: agreement beyond chance, which raw agreement hides when
  nearly everything passes.

A marker is **trusted** when both rates reach :data:`TRUSTED` over at least
:data:`ENOUGH` labelled runs of each kind. Until then it stays ``advisory``
(``tests/eval/rubric.py``): asked, recorded, never gating. Where TPR and TNR
are known, a judged pass rate is corrected for the judge's error
(Rogan–Gladen): ``(observed + TNR − 1) / (TPR + TNR − 1)``.

The labels live in the private audit home beside the runs (``label_sheet``
writes the sheet, ``read_labels`` reads it back), never in the repository:
the runs are invented data, but what a person writes about them is theirs.
"""

from __future__ import annotations

import csv
import hashlib
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from pathlib import Path

#: Both rates a judge must reach on a marker before it may gate.
TRUSTED = 0.9
#: Labelled runs of each verdict (pass and fail) a rate needs before it means anything.
ENOUGH = 10
SHEET_FIELDS = ("key", "task", "marker", "kind", "looks_for", "transcript", "human", "note")


def trial_key(row: dict) -> str:
    """A run's name on a sheet that does not say which arm or model made it:
    a person labels blind, as the judge does."""
    raw = f"{row.get('model')}|{row.get('arm')}|{row['task']}|{row['n']}"
    return hashlib.sha256(raw.encode()).hexdigest()[:10]


def judged(row: dict, forbidden: Iterable[str] = ()) -> dict[str, bool]:
    """The judge's pass or fail on each marker of a recorded run, the words
    judge and the pictures judge both: pass means the marker gates clean, so
    a ``forbidden`` marker passes when the judge did not see it."""
    forbidden = set(forbidden)
    out: dict[str, bool] = {}
    card = row.get("judge") or {}
    for each in (card, card.get("seen") or {}):
        for marker in each.get("markers") or []:
            if isinstance(marker, dict) and marker.get("key"):
                satisfied = bool(marker.get("satisfied"))
                out[marker["key"]] = (not satisfied) if marker["key"] in forbidden else satisfied
    return out


def label_sheet(rows: Sequence[dict], markers, render, out: Path) -> int:
    """A CSV for a person to label, one line per run and marker, and one
    transcript file per run (what the judge read). ``markers(row)`` gives the
    markers that run was judged on, ``render(row)`` its transcript. The
    judge's verdict is not on it. Returns the lines written."""
    out.parent.mkdir(parents=True, exist_ok=True)
    transcripts = out.with_suffix("")
    transcripts.mkdir(parents=True, exist_ok=True)
    lines = 0
    with open(out, "w", newline="", encoding="utf-8") as fh:
        writer = csv.DictWriter(fh, fieldnames=SHEET_FIELDS)
        writer.writeheader()
        for row in rows:
            key = trial_key(row)
            path = transcripts / f"{key}.md"
            path.write_text(render(row), encoding="utf-8")
            for marker in markers(row):
                writer.writerow({
                    "key": key, "task": row["task"], "marker": marker.key, "kind": marker.kind,
                    "looks_for": marker.description, "transcript": str(path), "human": "", "note": "",
                })
                lines += 1
    return lines


def read_labels(path: Path) -> dict[tuple[str, str], bool]:
    """A filled sheet: (run key, marker) to the person's pass (True) or fail.
    ``pass``/``fail`` mean the run is good or bad on that marker, whatever its
    kind; a blank line is not labelled."""
    out: dict[tuple[str, str], bool] = {}
    with open(path, newline="", encoding="utf-8") as fh:
        for line in csv.DictReader(fh):
            said = (line.get("human") or "").strip().lower()
            if said in ("pass", "p", "yes", "y", "1", "fail", "f", "no", "n", "0"):
                out[(line["key"], line["marker"])] = said in ("pass", "p", "yes", "y", "1")
    return out


@dataclass(frozen=True)
class Agreement:
    marker: str
    n: int
    human_pass: int
    human_fail: int
    tpr: float | None
    tnr: float | None
    kappa: float | None

    @property
    def trusted(self) -> bool:
        return (
            self.human_pass >= ENOUGH and self.human_fail >= ENOUGH
            and (self.tpr or 0) >= TRUSTED and (self.tnr or 0) >= TRUSTED
        )

    def corrected(self, observed: float) -> float | None:
        """A pass rate the judge reported, corrected for its error (Rogan–Gladen)."""
        if self.tpr is None or self.tnr is None or self.tpr + self.tnr <= 1:
            return None
        return min(1.0, max(0.0, (observed + self.tnr - 1) / (self.tpr + self.tnr - 1)))


def agreement(pairs: Iterable[tuple[bool, bool]], marker: str = "") -> Agreement:
    """How often the judge's verdict (second) matches the person's (first)."""
    pairs = list(pairs)
    tp = sum(h and j for h, j in pairs)
    tn = sum((not h) and (not j) for h, j in pairs)
    hp = sum(h for h, _ in pairs)
    hf = len(pairs) - hp
    n = len(pairs)
    kappa = None
    if n:
        seen = (tp + tn) / n
        jp = sum(j for _, j in pairs)
        chance = (hp * jp + hf * (n - jp)) / (n * n)
        kappa = None if chance >= 1 else (seen - chance) / (1 - chance)
    return Agreement(marker, n, hp, hf, tp / hp if hp else None, tn / hf if hf else None, kappa)


def calibrate(rows: Sequence[dict], labels: dict[tuple[str, str], bool], forbidden: Iterable[str] = ()) -> list[Agreement]:
    """Each labelled marker's agreement, the judge against the person."""
    forbidden = set(forbidden)
    by_marker: dict[str, list[tuple[bool, bool]]] = {}
    for row in rows:
        key, verdicts = trial_key(row), judged(row, forbidden)
        for marker, judge_says in verdicts.items():
            if (key, marker) in labels:
                by_marker.setdefault(marker, []).append((labels[(key, marker)], judge_says))
    return [agreement(pairs, marker) for marker, pairs in sorted(by_marker.items())]


def report(found: Sequence[Agreement]) -> str:
    def rate(value: float | None) -> str:
        return "n/a" if value is None else f"{value:.0%}"

    lines = ["| Marker | Labelled | Person pass / fail | TPR | TNR | Kappa | Trust it to gate? |",
             "| --- | ---: | ---: | ---: | ---: | ---: | --- |"]
    for a in found:
        why = "yes" if a.trusted else (
            f"not yet: {ENOUGH} of each needed" if min(a.human_pass, a.human_fail) < ENOUGH else "no: it disagrees with people")
        lines.append(f"| {a.marker} | {a.n} | {a.human_pass} / {a.human_fail} | {rate(a.tpr)} | {rate(a.tnr)} | "
                     f"{'n/a' if a.kappa is None else f'{a.kappa:.2f}'} | {why} |")
    return "\n".join(lines)


__all__ = ["ENOUGH", "TRUSTED", "Agreement", "agreement", "calibrate", "judged", "label_sheet", "read_labels",
           "report", "trial_key"]
