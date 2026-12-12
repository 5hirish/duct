#!/usr/bin/env python3
"""Does the canvas agent know what a request is for, use the web honestly, put an
analysis in a report, and load a skill for the jobs it covers and no others?

    poetry run python scripts/canvas_eval.py                  # the jobs; spends nothing
    poetry run python scripts/canvas_eval.py run --split dev -k 1
    poetry run python scripts/canvas_eval.py run -k 3 --budget 3

Paid, by hand: run it after a change to the canvas agent's instructions
(``agents/insights/prompts/canvas.py``), a
skill or the list of them (``agents/skills``), or what ends in a report;
``--kind skill`` or ``--kind report`` runs those alone. A report and a project
run twice, with the answer check (``agents/core/answer_check.py``) and without,
so its effect on pass rate, time and cost is two rows of the same table.
Web jobs run on an invented web (``tests/eval/cases/solo_web.py``), so no page or search is
real. Results land in ``.audits/canvas/``, which git ignores, and a run
started again with the same options carries on.
"""

from __future__ import annotations

import os
import sys
import tempfile
from pathlib import Path

# Before any import that reads the settings, as scripts/arch_eval.py does.
os.environ["DATABASE_URL"] = f"sqlite:///{Path(tempfile.mkdtemp(prefix='duct-canvas-eval-')) / 'eval.db'}"
BACKEND = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND))

import argparse  # noqa: E402
import json  # noqa: E402
import statistics  # noqa: E402

OUT_DIR = BACKEND.parent / ".audits" / "canvas"


def _report(rows: list[dict]) -> str:
    lines = ["| Job | Arm | Passed | First words | Median time | Cost |", "| --- | --- | :---: | ---: | ---: | ---: |"]
    for task, arm in dict.fromkeys((r["task"], r["arm"]) for r in rows):
        mine = [r for r in rows if (r["task"], r["arm"]) == (task, arm) and not r["void"]]
        if mine:
            lines.append(
                f"| {task} | {arm} | {sum(r['passed'] for r in mine)}/{len(mine)} | "
                f"{statistics.median(r['first_words_s'] for r in mine):.0f}s | "
                f"{statistics.median(r['seconds'] for r in mine):.0f}s | ${statistics.mean(r['cost_usd'] for r in mine):.3f} |"
            )
    failed = [f"- {r['arm']} · `{r['task']}` #{r['n']}: " + "; ".join(r["failures"]) for r in rows if not r["passed"]]
    return "\n".join([*lines, "", f"${sum(r['cost_usd'] for r in rows):.2f} in all", *(["", "Failures:"] if failed else []), *failed])


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("command", nargs="?", default="plan", choices=("plan", "run", "report"))
    parser.add_argument("--provider", default="google_genai")
    parser.add_argument("--model", default="gemini-3.8-flash")
    parser.add_argument("--split", default="held", choices=("dev", "held"))
    parser.add_argument("--task", default="", help="one job by id")
    parser.add_argument("--kind", default="", choices=("", "goal", "web", "report", "project", "skill", "revision"))
    parser.add_argument("-k", "--trials", type=int, default=3)
    parser.add_argument("--budget", type=float, default=3.0)
    parser.add_argument("--out", default="")
    args = parser.parse_args()

    from tests.eval.arch.score import is_void, load, record
    from tests.eval.cases import canvas

    tasks = [canvas.BY_ID[args.task]] if args.task else [
        t for t in canvas.TASKS if t.held_out == (args.split == "held") and args.kind in ("", t.kind)
    ]
    slug = "".join(c if c.isalnum() else "-" for c in args.model)
    out = Path(args.out) if args.out else OUT_DIR / f"{args.split}-{slug}.jsonl"
    if args.command == "plan":
        for task in tasks:
            print(f"{args.trials} x {len(canvas.arms_for(task))}  {task.id}: {task.question}")
        print(f"New batches stop at ${args.budget:.2f}. Results: {out}")
        return 0
    if args.command == "report":
        print(_report(load([str(out)])))
        return 0

    from db.session import init_db
    import models  # noqa: F401 — registers every table for init_db

    init_db()

    from agents.engines import ProviderKeyRequired, resolve_provider_key
    from agents.models import Provider, price_for
    from tests.eval.gate import run_trials

    if price_for(args.model) is None:
        print(f"{args.model} has no price in agents/models.py, so a budget could not hold it", file=sys.stderr)
        return 2
    provider = Provider(args.provider)
    try:
        api_key = resolve_provider_key(provider, duct_pays=True).key
    except ProviderKeyRequired:
        print(f"no {provider.value} key", file=sys.stderr)
        return 2
    out.parent.mkdir(parents=True, exist_ok=True)
    done = {(r["arm"], r["task"], r["n"]) for r in load([str(out)]) if not r["void"]} if out.exists() else set()
    spent = 0.0
    with canvas.sealed(), open(out, "a", encoding="utf-8") as fh:
        for task in tasks:
            for arm in canvas.arms_for(task):
                todo = [n for n in range(1, args.trials + 1) if (arm, task.id, n) not in done]
                if not todo or spent >= args.budget:
                    continue

                def on_done(trial, arm=arm, task=task) -> None:
                    fh.write(json.dumps(record(task, trial, arm=arm, provider=provider.value, model=args.model),
                                        default=str) + "\n")
                    fh.flush()
                    print(f"{arm} {task.id} #{trial.n} {'pass' if trial.passed else 'FAIL'} · "
                          f"${trial.cost_usd:.3f} · {trial.seconds:.0f}s", flush=True)
                    if trial.report_calls:
                        print("  BuildReport sent: " + ", ".join(
                            f"{c['chars']:,} chars{' (edits)' if c['edits'] else ''}" for c in trial.report_calls), flush=True)
                    for k, lines in enumerate(trial.refusals, 1):
                        print(f"  BuildReport refused #{k}: " + "; ".join(lines)[:400], flush=True)

                trials = run_trials(
                    task, todo, provider=provider, model=args.model, api_key=api_key, on_done=on_done,
                    make_runner=canvas.ARMS[arm], check=canvas.check, meter_all=True,
                )
                spent += sum(t.cost_usd for t in trials)
                if all(is_void(t) for t in trials):
                    print(f"every trial of a batch was void: {trials[0].failures}", file=sys.stderr)
                    return 1
    print("\n" + _report(load([str(out)])))
    print(f"\n{out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
