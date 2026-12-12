"""Are the judges right? Their calls beside a person's, one dimension at a time.

    qa_agent.py calibrate export     write the sheet from the runs in .audits/qa/
    qa_agent.py calibrate score      each judge's agreement with the person

**The sheet** (``.audits/qa/calibration/sheet.csv``, gitignored like the
runs) has a row per run and judge: what the judge said (PASS, FAIL or UNSURE,
from its deciding checks and whether it would ship), its evidence, and two
empty columns for the person: ``human`` (pass, fail or skip) and
``human_reason``. One more row per run grades the run's own verdict. A person
opens ``review.md`` beside it and fills the two columns; exporting again keeps
what they wrote.

**The score** is, per judge, percent agreement with a 95% Wilson interval and
Cohen's kappa over the rows both decided. A judge's UNSURE is counted apart
(it abstained), and so is a person's skip. Thirty graded runs is the floor
the plan set; under that the score says how little it can tell.
"""

from __future__ import annotations

import csv
import json
import math
from pathlib import Path
from typing import Any

from tests.eval.qa.report import HOME

SHEET = HOME / "calibration" / "sheet.csv"
COLUMNS = ("run", "scenario", "verdict", "judge", "judge_title", "judge_says", "would_ship", "evidence", "review",
           "human", "human_reason")
# The plan's floor for believing a judge (docs/engineering/2026-12-12-story-reports-and-qa-agent-plan.md).
ENOUGH = 30
OVERALL = "verdict"


def _main_checkout() -> Path | None:
    """The main checkout's runs, when this is a worktree of it."""
    root = HOME.parents[1]
    return root.parents[1] / ".audits" / "qa" if root.parent.name == ".worktrees" else None


def sources() -> list[Path]:
    return [folder for folder in (HOME, _main_checkout()) if folder and folder.exists()]


def judge_says(rows: list[dict], would_ship: str) -> str:
    """One judge's call on a run: a deciding check failed, or one was not
    settled, or it would stop the work; else a pass."""
    outcomes = {r.get("outcome") for r in rows if r.get("decides")}
    if "FAIL" in outcomes:
        return "FAIL"
    if "UNSURE" in outcomes:
        return "UNSURE"
    return "FAIL" if would_ship == "no" else "PASS"


def rows_for(folder: Path) -> list[dict[str, str]]:
    """The sheet's rows for one run: a row per judge, and one for the verdict."""
    data = json.loads((folder / "review.json").read_text(encoding="utf-8"))
    base = {"run": folder.name, "scenario": data.get("scenario", ""), "verdict": data.get("verdict", ""),
            "review": str(folder / "review.md"), "human": "", "human_reason": ""}
    out = [base | {"judge": OVERALL, "judge_title": "The run's verdict", "judge_says": data.get("verdict", ""),
                   "would_ship": "", "evidence": "; ".join(data.get("broken_rules") or [])[:500]}]
    ships = data.get("would_ship") or {}
    for key, rows in (data.get("results") or {}).items():
        said = judge_says(rows, ships.get(key, ""))
        why = [f"{r['check']}: {r.get('why', '')}" for r in rows if r.get("decides") and r.get("outcome") != "PASS"]
        out.append(base | {
            "judge": key, "judge_title": (data.get("titles") or {}).get(key, key), "judge_says": said,
            "would_ship": ships.get(key, ""), "evidence": " | ".join(why)[:500] or (data.get("summaries") or {}).get(key, "")[:300],
        })
    return out


def read(sheet: Path = SHEET) -> list[dict[str, str]]:
    if not sheet.exists():
        return []
    with sheet.open(encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


def export(folders: list[Path] | None = None, sheet: Path = SHEET) -> dict[str, Any]:
    """Write the sheet from every run with a review, keeping what a person
    already graded. Returns how many runs and rows, and how many are graded."""
    graded = {(r["run"], r["judge"]): r for r in read(sheet) if r.get("human")}
    runs = sorted({p.parent for folder in (folders or sources()) for p in folder.glob("*/review.json")},
                  key=lambda p: p.name)
    rows = []
    for folder in runs:
        try:
            found = rows_for(folder)
        except (ValueError, KeyError) as exc:  # an old review in another shape: say so, go on
            print(f"skipped {folder.name}: {exc}")
            continue
        for row in found:
            kept = graded.get((row["run"], row["judge"]))
            rows.append(row | ({"human": kept["human"], "human_reason": kept["human_reason"]} if kept else {}))
    sheet.parent.mkdir(parents=True, exist_ok=True)
    with sheet.open("w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=COLUMNS)
        writer.writeheader()
        writer.writerows(rows)
    return {"sheet": str(sheet), "runs": len({r["run"] for r in rows}), "rows": len(rows),
            "graded": sum(bool(r["human"]) for r in rows)}


def wilson(agree: int, n: int, z: float = 1.96) -> tuple[float, float]:
    """The 95% interval around a share, honest at small n."""
    if not n:
        return 0.0, 1.0
    p = agree / n
    centre = (p + z * z / (2 * n)) / (1 + z * z / n)
    spread = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / (1 + z * z / n)
    return max(0.0, centre - spread), min(1.0, centre + spread)


def kappa(pairs: list[tuple[str, str]]) -> float | None:
    """Cohen's kappa for two raters over the same items; None when chance
    agreement is total (every call the same), where it says nothing."""
    n = len(pairs)
    if not n:
        return None
    labels = {x for pair in pairs for x in pair}
    observed = sum(a == b for a, b in pairs) / n
    chance = sum((sum(a == k for a, _ in pairs) / n) * (sum(b == k for _, b in pairs) / n) for k in labels)
    return None if chance == 1 else round((observed - chance) / (1 - chance), 2)


def _strength(k: float | None) -> str:
    """Landis and Koch's words for a kappa."""
    if k is None:
        return "not defined: every call was the same"
    return next(word for limit, word in ((0, "worse than chance"), (0.2, "slight"), (0.4, "fair"), (0.6, "moderate"),
                                         (0.8, "substantial"), (1.01, "almost perfect")) if k < limit)


def score(sheet: Path = SHEET) -> dict[str, Any]:
    """Each judge's agreement with the person, on the rows the person graded."""
    by_judge: dict[str, list[dict]] = {}
    for row in read(sheet):
        if row.get("human", "").strip().lower() in ("pass", "fail", "skip"):
            by_judge.setdefault(row["judge"], []).append(row)
    out = {}
    for judge, rows in sorted(by_judge.items()):
        human = [r for r in rows if r["human"].strip().lower() != "skip"]
        decided = [(r["judge_says"].lower(), r["human"].strip().lower()) for r in human if r["judge_says"] in ("PASS", "FAIL")]
        agree = sum(a == b for a, b in decided)
        low, high = wilson(agree, len(decided))
        k = kappa(decided)
        n = len(decided)
        confidence = ("too few to say anything" if n < 10 else
                      f"low: {n} graded, {ENOUGH} is the floor" if n < ENOUGH else "enough to act on")
        out[judge] = {
            "graded": len(human), "abstained": len(human) - n, "compared": n,
            "agreement": round(agree / n, 2) if n else None, "interval_95": [round(low, 2), round(high, 2)],
            "kappa": k, "kappa_reads": _strength(k), "confidence": confidence,
            "judge_passed_human_failed": sum(a == "pass" and b == "fail" for a, b in decided),
            "judge_failed_human_passed": sum(a == "fail" and b == "pass" for a, b in decided),
        }
    return {"sheet": str(sheet), "judges": out,
            "pending": not out, "note": "No row is graded yet: a person fills `human` and `human_reason`." if not out else ""}


def as_table(scored: dict[str, Any]) -> str:
    if scored["pending"]:
        return scored["note"]
    lines = ["| Judge | Compared | Agree | 95% interval | Kappa | Reads | Confidence |", "|---|---|---|---|---|---|---|"]
    for judge, s in scored["judges"].items():
        agree = f"{s['agreement']:.0%}" if s["agreement"] is not None else "-"
        lines.append(f"| {judge} | {s['compared']} (+{s['abstained']} unsure) | {agree} | "
                     f"{s['interval_95'][0]:.0%} to {s['interval_95'][1]:.0%} | {s['kappa']} | {s['kappa_reads']} | {s['confidence']} |")
    return "\n".join(lines)
