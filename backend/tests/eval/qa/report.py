"""The review as a page a person reads, and a line kept to compare runs by."""

from __future__ import annotations

import json
from datetime import datetime
from pathlib import Path
from typing import Any

from tests.eval.qa.review import FAIL, PASS, UNSURE, Report

# Gitignored: a review of a real chat is customer data.
HOME = Path(__file__).resolve().parents[4] / ".audits" / "qa"
HISTORY = HOME / "history.jsonl"
MARK = {PASS: "✅", FAIL: "❌", UNSURE: "❔"}

def folder_for(name: str) -> Path:
    return HOME / f"{datetime.now().astimezone():%Y-%m-%d-%H%M%S}-{name}"


def record(report: Report, folder: Path) -> dict[str, Any] | None:
    """Write the review beside its evidence and return the run before it."""
    folder.mkdir(parents=True, exist_ok=True)
    before = previous(report.scenario)
    (folder / "review.json").write_text(json.dumps(report.as_dict(), indent=2, default=str), encoding="utf-8")
    (folder / "review.md").write_text(markdown(report, before), encoding="utf-8")
    HOME.mkdir(parents=True, exist_ok=True)
    with HISTORY.open("a", encoding="utf-8") as out:
        out.write(json.dumps(summary_line(report, folder)) + "\n")
    return before


def summary_line(report: Report, folder: Path) -> dict[str, Any]:
    m = report.measures
    return {
        "at": datetime.now().astimezone().isoformat(timespec="seconds"), "scenario": report.scenario, "verdict": report.verdict,
        "cost_usd": m["cost_usd"], "seconds": round(sum(m["seconds_per_turn"]), 1),
        "input_tokens": m["input_tokens"], "output_tokens": m["output_tokens"], "model_calls": m["model_calls"],
        "tool_calls": sum(m["tool_calls"].values()), "models": m["models"], "folder": folder.name,
        "goal": report.person[-1]["goal"] if report.person else "",
        "learnings": [item["title"] for item in report.learnings],
    }


def previous(scenario: str) -> dict[str, Any] | None:
    if not scenario or not HISTORY.exists():
        return None
    runs = [json.loads(line) for line in HISTORY.read_text(encoding="utf-8").splitlines() if line.strip()]
    return next((run for run in reversed(runs) if run["scenario"] == scenario), None)


def markdown(report: Report, before: dict[str, Any] | None = None) -> str:
    m = report.measures
    lines = [f"# {MARK[report.verdict]} {report.verdict}: {report.scenario or 'review of ' + report.conversation}", ""]
    failed = [r for rows in report.results.values() for r in rows if r.decides and r.outcome == FAIL]
    unsure = [r for rows in report.results.values() for r in rows if r.decides and r.outcome == UNSURE]
    lines += [f"- **Rule broken:** {rule}" for rule in report.broken_rules]
    lines += [f"- **{r.check}:** {r.why}{_cite(r.quotes)}" for r in failed]
    lines += [f"- **{r.check}, for a person to settle:** {r.why}{_cite(r.quotes)}" for r in unsure]
    if not (report.broken_rules or failed or unsure):
        lines.append("Every check that decides came out right.")

    if report.person:
        last = report.person[-1]
        lines += ["", f"**The person:** what they came for is {last['goal']}. “{last['reaction']}”"]

    lines += ["", "## Would each of them ship it?", "", "| | | |", "|---|---|---|"]
    lines += [
        f"| **{title}** | {report.would_ship[key]} | {_cell(report.summaries[key])} |" for key, title in report.titles.items()
    ]
    lines += ["", "## What to change", ""]
    if report.learnings:
        lines += ["| | Change | What happened | Cause | Effect | Says |", "|---|---|---|---|---|---|"]
        lines += [
            f"| {item['severity']} | **{_cell(item['title'])}** {_cell(item['change'])} | {_cell(item['happened'])} "
            f"| {item['cause']} | {_cell(item['effect'])} | {report.titles[item['area']]} |"
            for item in report.learnings
        ]
    else:
        lines.append("Nothing worth a change.")

    now = summary_line(report, Path())
    rows = (
        ("Cost", "cost_usd", "${:.3f}"), ("Seconds", "seconds", "{:.0f}"), ("Tokens in", "input_tokens", "{:,}"),
        ("Tokens out", "output_tokens", "{:,}"), ("Model calls", "model_calls", "{}"),
        ("Tool calls", "tool_calls", "{}"),
    )
    lines += ["", "## Cost and speed", "", f"| | This run | {'Run before' if before else ''} |", "|---|---|---|"]
    lines += [
        f"| {title} | {form.format(now[key])} | {form.format(before[key]) if before else ''} |" for title, key, form in rows
    ]
    share = m["cache_read_share"]
    lines += [
        "",
        f"- Seconds per turn: {', '.join(f'{s:.0f}' for s in m['seconds_per_turn'])}",
        f"- Input read from cache: {f'{share:.0%}' if share is not None else 'unknown'}",
        f"- Tools: {', '.join(f'{name} ×{n}' for name, n in m['tool_calls'].items()) or 'none'}",
    ]
    if m["repeated_calls"]:
        lines.append(f"- Same call made again: {', '.join(f'''{r['tool']} ×{r['times']}''' for r in m['repeated_calls'])}")
    if m["failed_calls"]:
        lines.append(f"- Failed calls: {', '.join(f'''{c['tool']} ({c['where']})''' for c in m['failed_calls'])}")
    if m["changes_proposed"]:
        lines.append(f"- Changes proposed: {', '.join(m['changes_proposed'])}")
    lines.append(f"- Ran on {', '.join(m['models'])}. Reviewed by {report.qa_model} for ${report.qa_cost_usd:.3f}.")

    if report.person:
        lines += ["", "## What the person thought", "", "| They thought | Goal | So they |", "|---|---|---|"]
        lines += [f"| {_cell(n['reaction'])} | {n['goal']} | {n['kind']}: {_cell(n['did'])} |" for n in report.person]

    if report.cold_read:
        lines += ["", "## Someone like them, opening it cold", ""]
        lines += [f"- {line}" for line in report.cold_read.splitlines()]

    for key, rows_ in report.results.items():
        lines += ["", f"## {report.titles[key]}", ""]
        lines += [
            f"- {MARK[r.outcome]} {r.check}{'' if r.decides else ' (note)'}: {r.why}{_cite(r.quotes)}" for r in rows_
        ]
    return "\n".join(lines) + "\n"


def _cell(text: str) -> str:
    return " ".join(str(text).split()).replace("|", "\\|")


def _cite(quotes: list[dict]) -> str:
    return "".join(f" [{q['where']}: “{' '.join(q['quote'].split())[:160]}”]" for q in quotes[:2])
