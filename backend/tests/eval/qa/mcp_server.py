"""The QA agent as an MCP server, so a coding agent can ask it to review what
it is building. Stdio, one per session, started by the agent's client:

    backend/.venv/bin/python backend/scripts/qa_agent.py mcp

Four tools, each a thin call into the same CLI a person uses
(``scripts/qa_agent.py``), in a process of its own: a run needs a throwaway
database and a review of a stored row needs the real one, and a process
apiece keeps the two apart and this server free of Duct's settings.

==================  ======================================================
run_scenario        play a scenario (by name, or written out) against a
                    target and return the review's findings      paid
review_artifact     look at a stored report, a local page or a picture
                    at chosen widths, and return findings        paid
generate_scenarios  write scenario drafts from a goal, for a person
                    to read before they run                      paid
get_findings        a past run's findings                        free
==================  ======================================================

**A paid tool refuses without a budget.** ``budget_usd`` is required, above
zero and at most ``MAX_BUDGET_USD``; a run stops talking when it nears it and
keeps enough for the judges (``loop.JUDGE_RESERVE_USD``). Nothing here is
hosted: it listens on stdin, for the session that started it.

Setup for Claude Code and Gemini CLI: ``docs/engineering/qa-core.md``.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from datetime import datetime
from pathlib import Path
from typing import Any

from mcp.server.mcpserver.exceptions import ToolError

BACKEND = Path(__file__).resolve().parents[3]
CLI = BACKEND / "scripts" / "qa_agent.py"
HOME = BACKEND.parent / ".audits" / "qa"
MAX_BUDGET_USD = 10.0
RUN_SECONDS = 45 * 60
LOOK_SECONDS = 15 * 60


class Refused(ToolError, ValueError):
    """A call this server will not make, and why. A ``ToolError``, so the
    reason reaches the caller rather than staying in this server's log."""


def budget(value: float | None) -> float:
    if value is None or not isinstance(value, int | float) or value <= 0:
        raise Refused("budget_usd is required for a paid tool: the most this call may spend, in US dollars")
    if value > MAX_BUDGET_USD:
        raise Refused(f"budget_usd is at most {MAX_BUDGET_USD:.0f} for one call")
    return float(value)


def cli(args: list[str], *, timeout: int) -> dict[str, Any]:
    """One command of the QA agent; its last line is JSON."""
    ran = subprocess.run([sys.executable, "-W", "ignore", str(CLI), *args], cwd=BACKEND, capture_output=True,
                         text=True, timeout=timeout, check=False)
    last = (ran.stdout.strip().splitlines() or [""])[-1]
    if not last.startswith("{"):
        raise ToolError(f"the QA agent stopped ({ran.returncode}): {(ran.stderr or ran.stdout)[-600:]}")
    return json.loads(last)


def _scenario_args(scenario: str) -> tuple[list[str], str]:
    """A scenario by name, or written out in full (saved beside the run, so
    the CLI reads it like a file)."""
    if not scenario.strip():
        raise Refused("scenario is a name from `make qa`, or a whole scenario file's text")
    if scenario.lstrip().startswith("---"):
        HOME.mkdir(parents=True, exist_ok=True)
        path = HOME / f"inline-{datetime.now().astimezone():%Y%m%d-%H%M%S}.md"
        path.write_text(scenario, encoding="utf-8")
        return [str(path)], path.stem
    if not re.fullmatch(r"[a-z0-9-]+", scenario):
        raise Refused("a scenario name is lower case words and dashes")
    return [scenario], scenario


def run_scenario(
    scenario: str, budget_usd: float, target: str = "api", agent_model: str = "", behaves: str = "", uses: str = "",
    trials: int = 1, wait: bool = True,
) -> dict[str, Any]:
    """Play one scenario against Duct and judge it. Returns the findings: the
    verdict (PASS, FAIL, UNSURE or INVALID), what failed with its evidence,
    and what to change. Five to ten minutes a trial; pass wait=false to get a
    run name at once and read it later with get_findings."""
    spend = budget(budget_usd)
    if target not in ("api", "web"):
        raise Refused("target is api or web (the desktop window drives the QA agent from its own test)")
    trials = max(1, min(int(trials), 5))
    given, name = _scenario_args(scenario)
    folder = HOME / f"{datetime.now().astimezone():%Y-%m-%d-%H%M%S}-{name}"
    args = ["run", *given, "--target", target, "--budget", f"{spend / trials:.2f}", "--trials", str(trials),
            "--out", str(folder), "--json"]
    args += [f"--{flag}={value}" for flag, value in (("agent-model", agent_model), ("behaves", behaves), ("uses", uses)) if value]
    if not wait:
        folder.mkdir(parents=True, exist_ok=True)
        with (folder / "run.log").open("w") as log:
            subprocess.Popen([sys.executable, "-W", "ignore", str(CLI), *args], cwd=BACKEND, stdout=log,
                             stderr=subprocess.STDOUT, start_new_session=True)
        return {"run": folder.name, "status": "running", "then": f"get_findings(run={folder.name!r}) in about ten minutes"}
    return cli(args, timeout=RUN_SECONDS * trials)


def review_artifact(
    budget_usd: float, artifact_id: str = "", url: str = "", png: list[str] | None = None,
    widths: list[int] | None = None,
) -> dict[str, Any]:
    """Review one piece of work with no conversation: a stored report or
    brief (its id), a page on this machine (http://localhost:...), or
    pictures (paths). Returns findings, each saying what backs it: a browser
    measurement can fail the work, a model's eye alone is a lead."""
    budget(budget_usd)
    sources = [s for s in (artifact_id, url, png) if s]
    if len(sources) != 1:
        raise Refused("give exactly one of artifact_id, url or png")
    widths = [int(w) for w in (widths or [390, 820, 1440])][:4]
    args = ["look", "--widths", ",".join(map(str, widths)), "--budget", str(budget_usd), "--json"]
    args += ["--artifact", artifact_id] if artifact_id else ["--url", url] if url else [x for p in png for x in ("--png", p)]
    return cli(args, timeout=LOOK_SECONDS)


def generate_scenarios(
    goal: str, budget_usd: float, persona: str = "", behaviours: list[str] | None = None, n: int = 6,
) -> dict[str, Any]:
    """Write scenario drafts for a feature or change: understand it, ideate
    situations across personas and behaviours, drop near-duplicates, write
    each file and judge it for fairness. Files go to scenarios/generated/
    for a person to read; none of them runs until moved up a folder."""
    spend = budget(budget_usd)
    if not goal.strip():
        raise Refused("goal says what the feature or change is, in a sentence or two")
    args = ["generate", goal, "--n", str(max(1, min(int(n), 12))), "--budget", f"{spend:.2f}", "--json"]
    args += ["--persona", persona] if persona else []
    args += ["--behaves", ",".join(behaviours)] if behaviours else []
    return cli(args, timeout=LOOK_SECONDS)


def get_findings(run: str = "") -> dict[str, Any]:
    """A past run's findings, by its run name (from run_scenario), a
    scenario's name for its newest run, or nothing for the newest of all.
    Free: it reads what is on disk."""
    if run and not re.fullmatch(r"[A-Za-z0-9._-]+", run):
        raise Refused("run is a run's folder name or a scenario's name")
    return cli(["findings", *([run] if run else []), "--json"], timeout=120)


def server():
    from mcp.server.mcpserver import MCPServer

    app = MCPServer(
        "duct-qa",
        instructions=(
            "Duct's QA agent. It plays a customer with Duct's agents and judges the run, or reviews a page. "
            "Paid tools need budget_usd and refuse without it. A finding only a model saw is a lead; a measured "
            "one is a fact. Read a first FAIL yourself before you act on it."),
    )
    for tool in (run_scenario, review_artifact, generate_scenarios, get_findings):
        app.tool()(tool)
    return app


def main() -> int:
    os.environ.setdefault("PYTHONUNBUFFERED", "1")
    server().run("stdio")
    return 0
