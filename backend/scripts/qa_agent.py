#!/usr/bin/env python3
"""The QA agent: hold a conversation with one of Duct's agents, then judge it.

    make qa                                     # the scenarios there are
    make qa SCENARIO=insights-fewer-visitors         # talk to the agent, review it
    make qa REVIEW=<conversation id>            # review a chat you already had
    make qa RECORDING=talking-to-camera         # score the Editor's cuts on a recording
    make qa DRAFT="an owner asks if ..."        # write a scenario, for you to read first

    qa_agent.py run <name> --target web         # the same, in the real web app (DUCT_QA_APP)
    qa_agent.py run <name> --trials 3           # pass^3: three runs, every one a PASS
    qa_agent.py look --url http://localhost:3013/x --budget 0.5   # review one page
    qa_agent.py generate "<feature>" --budget 1                    # scenario drafts
    qa_agent.py findings [run]                  # a past run's findings, free
    qa_agent.py calibrate export | score        # the judges against a person
    qa_agent.py mcp                             # the MCP server (tests/eval/qa/mcp_server.py)

Costs real money on the provider keys in ``backend/.env.local``, a few cents
to about a dollar a scenario, so nothing runs it for you: pull it out when a
change touches reasoning, orchestration or what an agent makes. Exits 0 on
PASS, 1 on FAIL, 2 when a person has to settle it, 3 when the run proves
nothing (INVALID: the simulated customer broke character or failed).

One core behind every way in: the loop (``tests/eval/qa/loop.py``), the
targets (``target.py``), the customer and judges as skills (``skills/``).
This CLI, the pytest marker (``@pytest.mark.qa``) and the MCP server are thin
wrappers over it. Guide: ``docs/engineering/qa-core.md``.

``run`` uses a throwaway database and a made-up business. ``review`` only
reads, from the database the server uses. ``serve``, ``describe`` and ``next``
are for the desktop suite (``desktop/e2e/qa.test.mjs``), which holds the same
conversation in the real window. Guide: ``docs/engineering/qa-agent.md``.

Either way the reviewers look at what was made. The desktop suite hands in
pictures of its window (``--shots``); with none, the app draws each report and
brief the run left and those are photographed (``tests/eval/qa/pictures.py``).
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import sys
from dataclasses import replace
from pathlib import Path
from uuid import UUID

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from tests.eval.qa.judge import EXIT, judge  # noqa: E402 — after the path is set


def throwaway() -> None:
    """A new, empty database for this process, before any import reads the
    settings (``tests/eval/qa/sandbox.py``)."""
    from tests.eval.qa.sandbox import throwaway as sandbox

    sandbox()


def run(args: argparse.Namespace) -> int:
    throwaway()
    # The server logs every request, and a person is reading the conversation.
    logging.disable(logging.INFO)
    from tests.eval.qa.host import serve
    from tests.eval.qa.loop import pass_k, play, seen_by
    from tests.eval.qa.model import Model
    from tests.eval.qa.report import folder_for
    from tests.eval.qa.scenario import BEHAVES, find
    from tests.eval.qa.target import open_target

    scenario = find(args.scenario)
    if args.uses:
        scenario = replace(scenario, uses=args.uses)
    if args.behaves:
        if args.behaves not in BEHAVES:
            raise SystemExit(f"no behaviour {args.behaves!r}; there are: {', '.join(BEHAVES)}")
        scenario = replace(scenario, behaves=args.behaves)
    say = (lambda _line: None) if args.json else (lambda line: print(line, flush=True))
    home = Path(args.out) if args.out else folder_for(scenario.name)
    verdicts, outcomes = [], []
    with serve(scenario.world) as base:
        for n in range(args.trials):
            folder = home / f"trial-{n + 1}" if args.trials > 1 else home
            # A customer per trial, its model pinned for the suite (--model).
            customer = Model(args.model)
            target = open_target(args.target, base, scenario, folder / "window", tier=args.tier, model=args.agent_model)
            window: dict = {}
            try:
                played = play(target, scenario, customer, budget_usd=args.budget, say=say, sees=seen_by(target))
            finally:
                try:
                    window = target.measure() if target.name == "web" else {}
                except Exception:  # noqa: BLE001 — no measurement is a gap in the review, not a lost run
                    logging.getLogger(__name__).warning("qa: the window was not measured", exc_info=True)
                windows = target.shots()
                target.close()
            code, found = judge(
                Model(args.model), target.conversation, scenario, shots=windows, notes=played.notes, out=str(folder),
                quiet=args.json, invalid=played.invalid, judge_model=args.judge_model, window=window,
                customer_usd=customer.cost_usd, stopped=played.stopped, emit=args.trials == 1,
            )
            verdicts.append(found["verdict"])
            outcomes.append(found)
    if args.trials == 1:
        return code
    gate = pass_k(verdicts) | {"runs": [o["folder"] for o in outcomes], "scenario": scenario.name}
    (home / "trials.json").write_text(json.dumps(gate, indent=1), encoding="utf-8")
    if args.json:
        print(json.dumps(gate | {"verdict": gate["gate"], "trials": outcomes}))
    else:
        print(f"\npass^{gate['k']}: {gate['gate']} ({gate['passed']} of {gate['valid']} valid runs passed: "
              f"{', '.join(verdicts)}). {home / 'trials.json'}")
    return EXIT[gate["gate"]]


def review_chat(args: argparse.Namespace) -> int:
    from tests.eval.qa.model import Model
    from tests.eval.qa.scenario import load

    shots = sorted(Path(args.shots).glob("*.png")) if args.shots else []
    code, _ = judge(Model(args.model), UUID(args.conversation), load(args.scenario) if args.scenario else None,
                    shots=shots, notes=read_notes(args.notes), out=args.out, quiet=args.json,
                    judge_model=args.judge_model)
    return code


def read_notes(file: str) -> list[dict]:
    return json.loads(Path(file).read_text(encoding="utf-8")) if file and Path(file).exists() else []


def next_(args: argparse.Namespace) -> int:
    """One move of the person, for a driver that has no Python: the cards come
    from its server, and the person's thoughts are kept in a file between calls."""
    import httpx

    from tests.eval.qa.cards import waiting
    from tests.eval.qa.host import PAUSES, spent_usd
    from tests.eval.qa.loop import last_move
    from tests.eval.qa.model import Model
    from tests.eval.qa.scenario import load
    from tests.eval.qa.tester import next_turn

    conversation, notes = UUID(args.conversation), read_notes(args.notes)
    scenario = load(args.scenario)
    cards = waiting(httpx.get(f"{args.api}{PAUSES}{conversation}").raise_for_status().json(), conversation)
    # The loop's own stop conditions, so the window stops where `make qa` would.
    why = "told by the driver" if args.last else last_move(len(notes), scenario, spent_usd(conversation), 0.0, None)
    turn = next_turn(Model(args.model), scenario, conversation, cards, notes, last=bool(why),
                     window=Path(args.window) if args.window else None)
    Path(args.notes).write_text(json.dumps(notes), encoding="utf-8")
    print(json.dumps(turn.as_dict() | {"last": why, "leaked": notes[-1].get("leaked") or []}))
    return 0


def cuts(args: argparse.Namespace) -> int:
    """Editor Studio has no chat: its cut list is scored against an answer key."""
    import asyncio

    from agents.tools.video.cut_list import CutLevel
    from tests.eval.qa.model import Model
    from tests.eval.qa.recordings import run as cut

    rows, found = asyncio.run(cut(args.recording, CutLevel(args.level), Model(args.model).llm))
    for right, stretch, share in rows:
        print(f"{'ok   ' if right else 'WRONG'} {stretch.do:<5} {share:>4.0%} cut  {stretch.says}"
              + (f"  ({stretch.why})" if stretch.why and not right else ""))
    wrong = sum(not right for right, *_ in rows)
    print(f"\n{len(rows) - wrong} of {len(rows)} stretches right at {args.level}. Cuts: "
          + "; ".join(f"“{c['text']}” ({c['why']})" for c in found["cuts"]))
    return EXIT["FAIL" if wrong else "PASS"]


def draft_(args: argparse.Namespace) -> int:
    from tests.eval.qa.draft import draft
    from tests.eval.qa.model import Model

    path = draft(Model(args.model), args.idea)
    print(f"{path.read_text(encoding='utf-8')}\nWritten to {path.relative_to(ROOT)}. Read it and change what is unfair, then:\n"
          f"make qa SCENARIO={path.stem}")
    return 0


def look(args: argparse.Namespace) -> int:
    """One piece of work, no conversation: a stored row, a local page or pictures."""
    from tests.eval.qa.artifact_review import review_artifact
    from tests.eval.qa.mcp_server import budget
    from tests.eval.qa.model import Model
    from tests.eval.qa.report import folder_for

    budget(args.budget)
    folder = Path(args.out) if args.out else folder_for("look")
    found = review_artifact(Model(args.model), artifact=args.artifact, url=args.url, pngs=tuple(args.png),
                            widths=tuple(int(w) for w in args.widths.split(",") if w.strip()), folder=folder)
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "look.json").write_text(json.dumps(found, indent=1, ensure_ascii=False), encoding="utf-8")
    print(json.dumps(found | {"folder": str(folder)}) if args.json else json.dumps(found, indent=1, ensure_ascii=False))
    return EXIT[found["verdict"]]


def findings_(args: argparse.Namespace) -> int:
    from tests.eval.qa.report import find_run, findings

    try:
        found = findings(find_run(args.run))
    except LookupError as exc:
        found = {"error": str(exc)}
    print(json.dumps(found) if args.json else json.dumps(found, indent=1, ensure_ascii=False))
    return 0


def generate_(args: argparse.Namespace) -> int:
    from tests.eval.qa.generate import generate
    from tests.eval.qa.mcp_server import budget
    from tests.eval.qa.model import Model

    found = generate(Model(args.model), args.goal, n=args.n, personas=[args.persona] if args.persona else None,
                     behaves=[b for b in args.behaves.split(",") if b] or None, budget_usd=budget(args.budget))
    print(json.dumps(found) if args.json else json.dumps(found, indent=1, ensure_ascii=False))
    return 0


def calibrate_(args: argparse.Namespace) -> int:
    from tests.eval.qa import calibrate

    if args.step == "export":
        found = calibrate.export([Path(f) for f in args.source] or None)
        print(json.dumps(found) if args.json else
              f"{found['rows']} rows from {found['runs']} runs, {found['graded']} graded: {found['sheet']}\n"
              "Fill `human` (pass, fail or skip) and `human_reason` for each row, with the run's review.md open.")
    else:
        found = calibrate.score()
        print(json.dumps(found) if args.json else calibrate.as_table(found))
    return 0


def mcp_(_args: argparse.Namespace) -> int:
    from tests.eval.qa.mcp_server import main as serve_mcp

    return serve_mcp()


def describe(args: argparse.Namespace) -> int:
    from tests.eval.qa.files import carried
    from tests.eval.qa.scenario import load
    from tests.eval.qa.worlds import WORLDS

    scenario = load(args.scenario)
    print(json.dumps({
        "agent": scenario.agent, "agentType": scenario.agent_type, "opening": scenario.opening, "url": scenario.url,
        "channel": scenario.channel, "screen": scenario.screen, "maxTurns": scenario.max_turns, "world": scenario.world,
        "files": [carried(name) for name in scenario.files],
        "project": WORLDS[scenario.world].project, "otherProjects": len(WORLDS[scenario.world].others),
    }))
    return 0


def serve_(args: argparse.Namespace) -> int:
    import signal
    import threading

    from tests.eval.qa.host import serve

    stop = threading.Event()
    for name in (signal.SIGINT, signal.SIGTERM):
        signal.signal(name, lambda *_: stop.set())
    with serve(args.world, args.port) as base:
        print(base, flush=True)
        stop.wait()
    return 0


def list_(_args: argparse.Namespace) -> int:
    from tests.eval.qa.recordings import names as recordings
    from tests.eval.qa.scenario import load, names

    for name in names():
        scenario = load(name)
        print(f"{name:<30} {scenario.agent:<9} {scenario.title}")
    print("\nRun one with: make qa SCENARIO=<name>")
    print(f"Recordings for the Editor, make qa RECORDING=<name>: {', '.join(recordings())}")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)

    def command(name: str, does, *arguments: str) -> argparse.ArgumentParser:
        sub = commands.add_parser(name)
        for argument in arguments:
            sub.add_argument(argument)
        sub.add_argument("--model", default=os.environ.get("DUCT_QA_MODEL", ""), help="the QA agent's own model")
        sub.set_defaults(does=does)
        return sub

    command("list", list_)
    sub = command("run", run, "scenario")
    sub.add_argument("--tier", default="", help="heavy | standard | light, for the agent under test")
    sub.add_argument("--agent-model", default="", help="one model for every tier of the agent under test")
    sub.add_argument("--uses", default="", help="zoomed | keyboard | dyslexic | interrupted, over the persona")
    sub.add_argument("--behaves", default="", help="vague | uncooperative | impatient | adversarial (tests/eval/qa/skills/)")
    sub.add_argument("--target", default="api", help="api | web (the real web app at DUCT_QA_APP)")
    sub.add_argument("--trials", type=int, default=1, help="run it k times and report pass^k")
    sub.add_argument("--budget", type=float, default=None, help="the most the agent and the QA agent may spend, USD")
    sub.add_argument("--judge-model", default="", help="the judges' model (default: another family than the agent's)")
    sub.add_argument("--json", action="store_true", help="only the findings, as one line of JSON")
    sub.add_argument("--out", default="")
    sub = command("review", review_chat, "conversation")
    sub.add_argument("--scenario", default="")
    sub.add_argument("--shots", default="", help="a folder of pictures: work-*.png, turn-*.png, measured.json")
    sub.add_argument("--out", default="")
    sub.add_argument("--json", action="store_true")
    sub.add_argument("--notes", default="", help="what the person thought, as `next` kept it")
    sub.add_argument("--judge-model", default="", help="the judges' model (default: another family than the agent's)")
    sub = command("next", next_, "scenario", "conversation")
    sub.add_argument("--api", required=True)
    sub.add_argument("--notes", required=True)
    sub.add_argument("--last", action="store_true")
    sub.add_argument("--window", default="", help="a picture of the app as they see it")
    sub = command("cuts", cuts, "recording")
    sub.add_argument("--level", default="medium", help="light | medium | heavy")
    command("draft", draft_, "idea")
    sub = command("look", look)
    sub.add_argument("--artifact", default="", help="a stored report or brief, by id (the server's database)")
    sub.add_argument("--url", default="", help="a page on this machine")
    sub.add_argument("--png", action="append", default=[], help="a picture; repeat for more")
    sub.add_argument("--widths", default="390,820,1440")
    sub.add_argument("--budget", type=float, default=None, required=True)
    sub.add_argument("--json", action="store_true")
    sub.add_argument("--out", default="")
    sub = command("findings", findings_)
    sub.add_argument("run", nargs="?", default="", help="a run's folder name, or a scenario for its newest run")
    sub.add_argument("--json", action="store_true")
    sub = command("generate", generate_, "goal")
    sub.add_argument("--n", type=int, default=6)
    sub.add_argument("--persona", default="")
    sub.add_argument("--behaves", default="", help="comma-separated behaviours to use")
    sub.add_argument("--budget", type=float, default=None, required=True)
    sub.add_argument("--json", action="store_true")
    sub = command("calibrate", calibrate_)
    sub.add_argument("step", choices=("export", "score"))
    sub.add_argument("--source", action="append", default=[], help="a folder of runs (default: .audits/qa here and in the main checkout)")
    sub.add_argument("--json", action="store_true")
    command("mcp", mcp_)
    command("describe", describe, "scenario")
    sub = command("serve", serve_)
    sub.add_argument("--world", default="solo")
    sub.add_argument("--port", type=int, default=0)

    args = parser.parse_args(argv)
    return args.does(args)


if __name__ == "__main__":
    raise SystemExit(main())
