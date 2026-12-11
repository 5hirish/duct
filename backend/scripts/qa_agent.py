#!/usr/bin/env python3
"""The QA agent: hold a conversation with one of Duct's agents, then judge it.

    make qa                                     # the scenarios there are
    make qa SCENARIO=insights-fewer-visitors         # talk to the agent, review it
    make qa REVIEW=<conversation id>            # review a chat you already had
    make qa RECORDING=talking-to-camera         # score the Editor's cuts on a recording
    make qa DRAFT="an owner asks if ..."        # write a scenario, for you to read first

Costs real money on the provider keys in ``backend/.env.local``, a few cents
to about a dollar a scenario, so nothing runs it for you: pull it out when a
change touches reasoning, orchestration or what an agent makes. Exits 0 on
PASS, 1 on FAIL, 2 when a person has to settle it.

``run`` uses a throwaway database and a made-up business. ``review`` only
reads, from the database the server uses. ``serve``, ``describe`` and ``next``
are for the desktop suite (``desktop/e2e/qa.test.mjs``), which holds the same
conversation in the real window. Guide: ``docs/engineering/qa-agent.md``.
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import shutil
import subprocess
import sys
import tempfile
from dataclasses import replace
from pathlib import Path
from uuid import UUID

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

EXIT = {"PASS": 0, "FAIL": 1, "UNSURE": 2}


def throwaway() -> None:
    """Point this process at a new, empty database, and shut the doors out of
    it. Before any import that reads the settings: ``.env.local`` names a real
    database, and holds the developer's own scheduler keys, which a made-up
    customer's "publish" would post through. The model keys stay."""
    scratch = Path(tempfile.mkdtemp(prefix="duct-qa-"))
    os.environ |= json.loads((ROOT / "tests/eval/sealed_env.json").read_text(encoding="utf-8")) | {
        "DATABASE_URL": f"sqlite:///{scratch / 'qa.db'}", "DUCT_DATA_DIR": str(scratch), "UPLOADS_DIR": str(scratch / "uploads"),
    }
    # Only a local install builds its own tables, and the server should run as
    # it does for anyone else, so they are built by a process of their own.
    subprocess.run(
        [sys.executable, "-c", "from db.migrate import ensure_schema; ensure_schema()"],
        cwd=ROOT, env={**os.environ, "DUCT_LOCAL": "1"}, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )


def run(args: argparse.Namespace) -> int:
    throwaway()
    # The server logs every request, and a person is reading the conversation.
    logging.disable(logging.INFO)
    from tests.eval.qa.host import Chat, Stuck, serve, spent_usd
    from tests.eval.qa.model import Model
    from tests.eval.qa.scenario import load
    from tests.eval.qa.tester import next_turn

    scenario, model = load(args.scenario), Model(args.model)
    if args.uses:
        scenario = replace(scenario, uses=args.uses)
    print(f"{scenario.title}\n\nPERSON: {scenario.began}", flush=True)
    with serve(scenario.world) as base:
        chat = Chat(base, scenario, tier=args.tier)
        notes: list[dict] = []
        try:
            for n in range(scenario.max_turns + 1):
                last = n == scenario.max_turns or spent_usd(chat.conversation) > scenario.budget_usd
                turn = next_turn(model, scenario, chat.conversation, chat.cards(), notes, last=last)
                print(f"PERSON thinks ({turn.goal}): {turn.reaction}\nPERSON {turn.kind}: {notes[-1]['did']}", flush=True)
                if turn.kind == "stop":
                    break
                if turn.kind == "answer":
                    chat.decide(turn.picks)
                else:
                    chat.say(turn.text)
        except Stuck as exc:
            print(f"STUCK: {exc}", file=sys.stderr)
        finally:
            chat.close()
        return judge(model, chat.conversation, scenario, shots=[], notes=notes, out=args.out)


def judge(
    model, conversation: UUID, scenario, *, shots: list[Path], notes: list[dict], out: str, quiet: bool = False,
) -> int:
    from tests.eval.qa.evidence import Evidence, bundle
    from tests.eval.qa.report import folder_for, record
    from tests.eval.qa.review import review

    measured = shots[0].parent / "measured.json" if shots else None
    screen = json.loads(measured.read_text(encoding="utf-8")) if measured and measured.exists() else {}
    evidence = Evidence(bundle(conversation) | {
        "person": notes, "screen": screen, "files": list(scenario.files) if scenario else []})
    folder = Path(out) if out else folder_for(scenario.name if scenario else str(conversation)[:8])
    evidence.save(folder)
    for shot in shots:
        (folder / "shots").mkdir(exist_ok=True)
        shutil.copy(shot, folder / "shots")
    if screen:
        (folder / "shots" / "measured.json").write_text(json.dumps(screen, indent=1, ensure_ascii=False), encoding="utf-8")
    report = review(model, evidence, scenario, shots)
    record(report, folder)
    page = (folder / "review.md").read_text(encoding="utf-8")
    if quiet:
        print(json.dumps({"verdict": report.verdict, "page": str(folder / "review.md"),
                          "headline": page.split("\n## ")[0]}))
    else:
        print(f"\n{page}\n{folder}")
    return EXIT[report.verdict]


def review_chat(args: argparse.Namespace) -> int:
    from tests.eval.qa.model import Model
    from tests.eval.qa.scenario import load

    shots = sorted(Path(args.shots).glob("*.png")) if args.shots else []
    return judge(Model(args.model), UUID(args.conversation), load(args.scenario) if args.scenario else None,
                 shots=shots, notes=read_notes(args.notes), out=args.out, quiet=args.json)


def read_notes(file: str) -> list[dict]:
    return json.loads(Path(file).read_text(encoding="utf-8")) if file and Path(file).exists() else []


def next_(args: argparse.Namespace) -> int:
    """One move of the person, for a driver that has no Python: the cards come
    from its server, and the person's thoughts are kept in a file between calls."""
    import httpx

    from tests.eval.qa.cards import waiting
    from tests.eval.qa.host import PAUSES
    from tests.eval.qa.model import Model
    from tests.eval.qa.scenario import load
    from tests.eval.qa.tester import next_turn

    conversation, notes = UUID(args.conversation), read_notes(args.notes)
    cards = waiting(httpx.get(f"{args.api}{PAUSES}{conversation}").raise_for_status().json(), conversation)
    turn = next_turn(Model(args.model), load(args.scenario), conversation, cards, notes, last=args.last,
                     window=Path(args.window) if args.window else None)
    Path(args.notes).write_text(json.dumps(notes), encoding="utf-8")
    print(json.dumps(turn.as_dict()))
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
    sub.add_argument("--uses", default="", help="zoomed | keyboard | dyslexic | interrupted, over the persona")
    sub.add_argument("--out", default="")
    sub = command("review", review_chat, "conversation")
    sub.add_argument("--scenario", default="")
    sub.add_argument("--shots", default="", help="a folder of pictures: work-*.png, turn-*.png, measured.json")
    sub.add_argument("--out", default="")
    sub.add_argument("--json", action="store_true")
    sub.add_argument("--notes", default="", help="what the person thought, as `next` kept it")
    sub = command("next", next_, "scenario", "conversation")
    sub.add_argument("--api", required=True)
    sub.add_argument("--notes", required=True)
    sub.add_argument("--last", action="store_true")
    sub.add_argument("--window", default="", help="a picture of the app as they see it")
    sub = command("cuts", cuts, "recording")
    sub.add_argument("--level", default="medium", help="light | medium | heavy")
    command("draft", draft_, "idea")
    command("describe", describe, "scenario")
    sub = command("serve", serve_)
    sub.add_argument("--world", default="solo")
    sub.add_argument("--port", type=int, default=0)

    args = parser.parse_args(argv)
    return args.does(args)


if __name__ == "__main__":
    raise SystemExit(main())
