"""The review as a page a person reads, and a line kept to compare runs by."""

from __future__ import annotations

import json
from datetime import datetime
from pathlib import Path
from typing import Any

from tests.eval.qa.review import FAIL, INVALID, PASS, UNSURE, Report

# Gitignored: a review of a real chat is customer data.
HOME = Path(__file__).resolve().parents[4] / ".audits" / "qa"
HISTORY = HOME / "history.jsonl"
MARK = {PASS: "✅", FAIL: "❌", UNSURE: "❔", INVALID: "⚠️"}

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
        "walked_away": bool(report.walked_away),
        "invalid": report.invalid,
        "story_broken": sorted({m["rule"] for m in report.story if m["ok"] is False and m["decides"]}),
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
    if report.invalid:
        lines += [f"- **This run proves nothing about Duct:** {report.invalid}. Run it again; the checks below are kept "
                  "only to show what happened.", ""]
    failed = [r for rows in report.results.values() for r in rows if r.decides and r.outcome == FAIL]
    unsure = [r for rows in report.results.values() for r in rows if r.decides and r.outcome == UNSURE]
    lines += [f"- **Rule broken:** {rule}" for rule in report.broken_rules]
    lines += [f"- **{r.check}:** {r.why}{_cite(r.quotes)}" for r in failed]
    lines += [f"- **{r.check}, for a person to settle:** {r.why}{_cite(r.quotes)}" for r in unsure]
    if not (report.broken_rules or failed or unsure):
        lines.append("Every check that decides came out right.")
    if report.walked_away:
        lines.append(f"- **The person walked away:** {report.walked_away}")
    if report.same_family:
        lines.append(f"- **Judged by its own family:** {report.same_family}. Judges favour their own; read it with that in mind.")
    if report.not_seen:
        lines.append(f"- **The board was not seen:** {report.not_seen}. Its looks were judged from its words alone.")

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

    if report.story:
        mark = {True: "✅", False: "❌", None: "❔"}
        lines += ["", "## The story, measured", "", "| | Rule | Report | What was measured |", "|---|---|---|---|"]
        lines += [
            f"| {mark[m['ok']]} | {m['rule']}{'' if m['decides'] else ' (note)'} | {_cell(m['document'])} | {_cell(m['why'])} |"
            for m in report.story
        ]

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


def runs() -> list[Path]:
    """Every run with a review, oldest first."""
    return sorted(p.parent for p in HOME.glob("*/review.json"))


def find_run(name: str = "") -> Path:
    """A run's folder by its name (or the start of it), a scenario's newest,
    or the newest of all. Raises ``LookupError`` when there is none."""
    folders = runs()
    if name:
        given = Path(name)
        if (given / "review.json").exists():
            return given
        folders = [f for f in folders if f.name.startswith(name) or f.name.split("-", 4)[-1] == name]
    if not folders:
        raise LookupError(f"no QA run {name!r} in {HOME}" if name else f"no QA runs in {HOME}")
    return folders[-1]


def findings(folder: Path) -> dict[str, Any]:
    """What a coding agent needs from one review, short: the verdict, what
    failed and why with its evidence, what to change, and where the rest is."""
    data = json.loads((folder / "review.json").read_text(encoding="utf-8"))
    rows = [r for area in data["results"].values() for r in area if r["decides"]]
    return {
        "run": folder.name, "folder": str(folder), "scenario": data["scenario"], "verdict": data["verdict"],
        "invalid": data.get("invalid", ""), "walked_away": data.get("walked_away", ""),
        "not_seen": data.get("not_seen", ""), "broken_rules": data["broken_rules"],
        "failed": [{"check": r["check"], "why": r["why"], "quotes": r["quotes"][:2]} for r in rows if r["outcome"] == FAIL],
        "for_a_person": [{"check": r["check"], "why": r["why"]} for r in rows if r["outcome"] == UNSURE],
        "would_ship": data["would_ship"],
        "story": [m for m in data.get("story", []) if m["ok"] is False],
        "learnings": [{k: item[k] for k in ("severity", "title", "change", "cause", "area")} for item in data["learnings"]],
        "cost_usd": data["measures"]["cost_usd"], "qa_cost_usd": data["qa_cost_usd"],
        "page": str(folder / "review.md"),
    }
