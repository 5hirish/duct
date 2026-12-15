#!/usr/bin/env python3
"""Does the canvas agent know what a request is for, use the web honestly, put an
analysis in a report, load a skill for the jobs it covers and no others, and
leave the customer something they can read and act on?

    poetry run python scripts/canvas_eval.py                  # the jobs; spends nothing
    poetry run python scripts/canvas_eval.py run --split dev -k 1
    poetry run python scripts/canvas_eval.py run -k 3 --budget 3
    poetry run python scripts/canvas_eval.py run --suite diagnosis -k 3  # the jobs an experiment can move
    poetry run python scripts/canvas_eval.py run -k 3 --parallel 1      # batches in turn (default: 6 at once)
    poetry run python scripts/canvas_eval.py run -k 3 --no-judge  # judge later
    poetry run python scripts/canvas_eval.py rejudge             # what has no verdict yet
    poetry run python scripts/canvas_eval.py report
    poetry run python scripts/canvas_eval.py label --sample 40   # a sheet for a person
    poetry run python scripts/canvas_eval.py calibrate           # the judge against that person

Paid, by hand: run it after a change to the canvas agent's instructions
(``agents/insights/prompts/canvas.py``), a
skill or the list of them (``agents/skills``), or what ends in a report;
``--kind skill`` or ``--kind report`` runs those alone. A report and a project
run twice, with the answer check (``agents/core/answer_check.py``) and without,
so its effect on pass rate, time, chat length and cost is two rows of the same table.
Web jobs run on an invented web (``tests/eval/cases/solo_web.py``), so no page or search is
real. Results land in ``.audits/canvas/``, which git ignores, and a run
started again with the same options carries on.

How a run is judged, and why each part is there (2026-12-15):

* **Code first.** What code can settle (figures quoted from the data, tools
  called, an app that builds, a page drawn readable, an address cited that
  nothing read) is never the judge's.
* **The judge reads what the run did,** its calls in order and the person's
  pages it named without opening, beside what it left: a judge shown only
  the words cannot tell what was read from what was claimed.
* **The customer's verdict.** Every job is read as Priya (``docs/personas``)
  on four questions (did she find the answer, does she know what to do, can
  she read it, is her problem solved), and each report or app is pictured as
  drawn and judged on what she would see. Both are ``advisory`` until
  ``calibrate`` shows the judge agrees with a person on them.
* **A judge that fails leaves the run unknown, not void:** the run is not
  paid for twice, and ``rejudge`` finishes it. Before the first paid run every
  account it calls is tried once (``preflight``), and the first judge that
  answers is used, with the rest as its fallbacks.
* **Arms are compared by job, pooled,** with intervals honest at three runs
  (``tests/eval/stats.py``); a single job never names a winner.
"""

from __future__ import annotations

import os
import sys
import tempfile
from pathlib import Path

# Before any import that reads the settings, as scripts/arch_eval.py does.
os.environ["DATABASE_URL"] = f"sqlite:///{Path(tempfile.mkdtemp(prefix='duct-canvas-eval-')) / 'eval.db'}"
# A file a run puts on its board is stored: here, never in the bucket .env.local names.
os.environ["STORAGE_BACKEND"] = "local"
os.environ["UPLOADS_DIR"] = str(Path(tempfile.mkdtemp(prefix="duct-canvas-eval-files-")))
BACKEND = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND))

import argparse  # noqa: E402
import json  # noqa: E402
import random  # noqa: E402
import re  # noqa: E402
import statistics  # noqa: E402

OUT_DIR = BACKEND.parent / ".audits" / "canvas"
#: The lift a comparison is sized for: what is worth changing the product for.
LIFT = 0.2


def _advisory(rows: list[dict], keys: set[str]) -> str:
    """The share of runs whose advisory markers in ``keys`` all passed."""
    from tests.eval.calibration import judged

    seen = [v for r in rows if (v := judged(r)) and keys & set(v)]
    return f"{sum(all(v[k] for k in keys & set(v)) for v in seen)}/{len(seen)}" if seen else "-"


#: Failures of how an answer was put, not of what it says: a page that fails as
#: drawn, figures left in the chat.
_HOW_PUT = ("fails as drawn", "the chat holds ")


def _right(row: dict) -> bool:
    """Whether the answer itself was right, however it was put. A wrong answer
    and a pale label both fail a run, and only one of them misleads anybody."""
    return not any(not any(how in f for how in _HOW_PUT) for f in row["failures"])


def _report(rows: list[dict]) -> str:
    from tests.eval.arch.score import judge_pending
    from tests.eval.cases import canvas
    from tests.eval.personas import customer_markers
    from tests.eval.stats import paired_gap, pass_hat_k, runs_to_show

    customer = {m.key for m in customer_markers("")}
    pictured = {m.key for m in (*canvas.SEEN_BY_ALL, *(m for ms in canvas.SEEN.values() for m in ms))}
    judged_rows = [r for r in rows if not r["void"]]
    lines = [
        "| Job | Arm | Passed | Right | pass^k | Unknown | Customer | Seen | First words | Median time | Chat words | Cost |",
        "| --- | --- | :---: | :---: | :---: | :---: | :---: | :---: | ---: | ---: | ---: | ---: |",
    ]
    for task, arm in dict.fromkeys((r["task"], r["arm"]) for r in rows):
        every = [r for r in rows if (r["task"], r["arm"]) == (task, arm)]
        mine = [r for r in every if not r["void"]]
        unknown = sum(judge_pending(r) for r in every)
        if not (mine or unknown):
            continue
        passes, n = sum(r["passed"] for r in mine), len(mine)
        k = pass_hat_k(passes, n, n) if n else None
        lines.append(
            f"| {task} | {arm} | {passes}/{n} | {sum(_right(r) for r in mine)}/{n} | {'-' if k is None else f'{k:.0%}'} | {unknown or ''} | "
            f"{_advisory(mine, customer)} | {_advisory(mine, pictured)} | "
            f"{statistics.median(r['first_words_s'] for r in mine) if mine else 0:.0f}s | "
            f"{statistics.median(r['seconds'] for r in mine) if mine else 0:.0f}s | "
            # How much the person reads in chat: the board is where they read.
            f"{statistics.median(len((r.get('reply') or '').split()) for r in mine) if mine else 0:.0f} | "
            f"${statistics.mean(r['cost_usd'] for r in every):.3f} |"
        )
    # In the order the arms are defined, not the order batches finished in: the
    # first is what the others are measured against.
    ran = {r["arm"] for r in judged_rows}
    arms = [a for a in canvas.ARMS if a in ran] + sorted(ran - set(canvas.ARMS))
    base = canvas.IN_A_PROJECT if canvas.IN_A_PROJECT in arms else (arms[0] if arms else "")
    compared = [f"- {paired_gap(judged_rows, base, other).says()}" for other in arms if other != base]
    if compared:
        rate = statistics.mean(r["passed"] for r in judged_rows if r["arm"] == base)
        lines += ["", f"Against {base}, paired by job:", *compared,
                  f"- To show a {LIFT:.0%} lift from {rate:.0%}, plan on about {runs_to_show(rate, LIFT)} runs an arm "
                  "unpaired, fewer over several jobs paired."]
    failed = [f"- {r['arm']} · `{r['task']}` #{r['n']}: " + "; ".join(r["failures"]) for r in judged_rows if not r["passed"]]
    pending = sum(judge_pending(r) for r in rows)
    return "\n".join([
        *lines, "", f"${sum(r['cost_usd'] for r in rows):.2f} in all"
        + (f"; {pending} run(s) wait for a verdict: run `rejudge`" if pending else ""),
        *(["", "Failures:"] if failed else []), *failed,
    ])


def _trial(row: dict):
    from dataclasses import fields

    from tests.eval.gate import Trial

    return Trial(**{k: v for k, v in row.items() if k in {f.name for f in fields(Trial)}})


def _markers(row: dict) -> tuple:
    """The markers a recorded run was judged on: its words, and its pictures if it has any."""
    from tests.eval.arch.score import markers_for
    from tests.eval.cases import canvas

    task = canvas.BY_ID[row["task"]]
    seen = (*canvas.SEEN.get(task.id, ()), *canvas.SEEN_BY_ALL) if row.get("shots") else ()
    return (*markers_for(task, _trial(row)), *seen)


def _transcript(row: dict) -> str:
    """What the judge read of a run, and its pictures, for a person to label."""
    from tests.eval.arch.score import render_answer
    from tests.eval.cases import canvas

    task = canvas.BY_ID[row["task"]]
    body = render_answer(task, _trial(row), task.world().data_sources(), trajectory=True).body
    shots = "\n".join(f"- {p}" for p in row.get("shots") or []) or "(none)"
    return f"# {task.question}\n\n{body}\n\n## Pictures of what it drew\n\n{shots}\n"


def _in_parallel(args, batches: list, out: Path) -> int:
    """Each batch (a job and an arm) in a process of its own, ``--parallel`` at
    a time under the run's budget (``tests/eval/parallel.py``). Each writes its
    own file, folded into ``out`` as it finishes; the processes inherit the
    judge this one's preflight pinned."""
    import subprocess

    from tests.eval.arch.score import load
    from tests.eval.parallel import run_batches

    parts = out.parent / f".{out.stem}-parts"
    parts.mkdir(parents=True, exist_ok=True)
    base = [sys.executable, str(Path(__file__).resolve()), "run", "--child", "--resume", str(out),
            "--provider", args.provider, "--model", args.model, "-k", str(args.trials), "--budget", "1e9"]
    if args.no_judge:
        base.append("--no-judge")

    def launch(batch) -> tuple[Path, int]:
        task, arm = batch
        part = parts / f"{task.id.replace('/', '-')}--{arm}.jsonl"
        part.unlink(missing_ok=True)
        ran = subprocess.run([*base, "--task", task.id, "--arm", arm, "--out", str(part)], check=False)
        return part, ran.returncode

    def cost(_batch, result: tuple[Path, int]) -> float:
        part, _ = result
        return sum(float(r.get("cost_usd") or 0) for r in load([str(part)])) if part.exists() else 0.0

    failed: list[str] = []

    def fold(batch, result: tuple[Path, int]) -> bool:
        part, code = result
        if part.exists():
            with open(out, "a", encoding="utf-8") as fh:
                fh.write(part.read_text(encoding="utf-8"))
            part.unlink()
        if code:  # every trial ended by the provider, or the process died: the next would too
            failed.append(f"{batch[0].id} ({batch[1]})")
        return bool(code)

    print(f"{len(batches)} batches, {args.parallel} at a time, new ones stop at ${args.budget:.2f}", flush=True)
    spent = run_batches(batches, launch, parallel=args.parallel, budget=args.budget, cost=cost, done=fold)
    if not any(parts.iterdir()):
        parts.rmdir()
    print("\n" + _report(load([str(out)])))
    print(f"\n{out}\n${spent:.2f} spent")
    if failed:
        print("stopped early, these did not finish: " + ", ".join(failed), file=sys.stderr)
    return 1 if failed else 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("command", nargs="?", default="plan",
                        choices=("plan", "run", "rejudge", "report", "label", "calibrate"))
    parser.add_argument("--provider", default="google_genai")
    parser.add_argument("--model", default="gemini-3.8-flash")
    parser.add_argument("--split", default="held", choices=("dev", "held"))
    parser.add_argument("--task", default="", help="one job by id")
    parser.add_argument("--kind", default="", choices=("", "goal", "web", "report", "project", "skill", "revision", "change", "board", "hard"))
    parser.add_argument("--suite", default="", help="the jobs an experiment can move, held-out and tuning alike "
                        "(tests/eval/cases/canvas.py SUITES)")
    parser.add_argument("-k", "--trials", type=int, default=3)
    parser.add_argument("--budget", type=float, default=3.0)
    parser.add_argument("--out", default="")
    parser.add_argument("--no-judge", action="store_true", help="run the agent only; `rejudge` judges later")
    parser.add_argument("--all", action="store_true", help="rejudge every run, not only those with no verdict")
    parser.add_argument("--sample", type=int, default=40, help="runs on a labelling sheet")
    parser.add_argument("--sheet", default="", help="the labelling sheet (default: beside the results)")
    parser.add_argument("--parallel", type=int, default=6,
                        help="batches (a job and an arm) at once, each in its own process; 1 runs them in turn")
    # For the processes --parallel starts: one arm, the results to resume from, no second preflight.
    parser.add_argument("--arm", default="", help=argparse.SUPPRESS)
    parser.add_argument("--resume", default="", help=argparse.SUPPRESS)
    parser.add_argument("--child", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()

    from tests.eval.arch.score import is_void, judge_pending, load, record
    from tests.eval.cases import canvas

    if args.suite and args.suite not in canvas.SUITES:
        print(f"no suite {args.suite!r}; one of {', '.join(canvas.SUITES)}", file=sys.stderr)
        return 2
    if args.task:
        tasks = [canvas.BY_ID[args.task]]
    elif args.suite:
        # A suite is what one experiment can move; its jobs run whatever their split.
        tasks = [canvas.BY_ID[f"canvas/{job}"] for job in canvas.SUITES[args.suite]
                 if args.kind in ("", canvas.BY_ID[f"canvas/{job}"].kind)]
    else:
        tasks = [t for t in canvas.TASKS if t.held_out == (args.split == "held") and args.kind in ("", t.kind)]
    slug = "".join(c if c.isalnum() else "-" for c in args.model)
    out = Path(args.out) if args.out else OUT_DIR / f"{args.split}-{slug}.jsonl"
    sheet = Path(args.sheet) if args.sheet else out.parent / "labels" / f"{out.stem}.csv"
    rows = load([str(out)]) if out.exists() else []
    if args.command == "plan":
        for task in tasks:
            story = getattr(task.world, "keywords", {}).get("story", "")
            asked = re.sub(r"<(attachment|about_the_files)\b.*?</\1>", "", task.question, flags=re.DOTALL).strip()
            print(f"{args.trials} x {len(canvas.arms_for(task))}  {task.id} [{task.persona}"
                  f"{', ' + story if story else ''}]: {' → '.join([asked, *task.follow_ups])}")
        print(f"New batches stop at ${args.budget:.2f}. Results: {out}")
        return 0
    if args.command == "report":
        print(_report(rows))
        return 0
    if args.command == "label":
        from tests.eval.calibration import label_sheet

        ready = [r for r in rows if not r["void"] and r["task"] in canvas.BY_ID]
        picked = random.Random(len(ready)).sample(ready, min(args.sample, len(ready)))
        lines = label_sheet(picked, _markers, _transcript, sheet)
        print(f"{lines} lines to label in {sheet}: write pass or fail in `human`, from the transcript beside each.")
        return 0
    if args.command == "calibrate":
        from tests.eval.calibration import calibrate, read_labels, report

        from tests.eval.arch.score import EMPTY_BOARD

        forbidden = {m.key for t in canvas.TASKS for m in (*t.markers, EMPTY_BOARD) if m.kind == "forbidden"}
        print(report(calibrate(rows, read_labels(sheet), forbidden)))
        return 0

    from agents.models import Provider
    from tests.eval.judge import preflight

    provider = Provider(args.provider)
    if args.command == "rejudge":
        todo = [r for r in rows if r["task"] in canvas.BY_ID and (args.all or judge_pending(r))]
        if problems := preflight(provider, args.model, "", images=True, agent=False):
            print("not started, nothing spent: " + "; ".join(problems), file=sys.stderr)
            return 2
        with open(out, "a", encoding="utf-8") as fh:
            for row in todo:
                trial = canvas.rejudge(row)
                fh.write(json.dumps(record(canvas.BY_ID[row["task"]], trial, arm=row["arm"], provider=row["provider"],
                                           model=row["model"]), default=str) + "\n")
                fh.flush()
                print(f"{row['arm']} {row['task']} #{row['n']} {'pass' if trial.passed else 'FAIL'}"
                      f"{' (still no verdict)' if is_void(trial) else ''}", flush=True)
        print("\n" + _report(load([str(out)])))
        return 0

    from db.session import init_db
    import models  # noqa: F401 — registers every table for init_db

    init_db()

    from agents.engines import ProviderKeyRequired, resolve_provider_key
    from agents.models import price_for
    from tests.eval.gate import run_trials

    if price_for(args.model) is None:
        print(f"{args.model} has no price in agents/models.py, so a budget could not hold it", file=sys.stderr)
        return 2
    try:
        api_key = resolve_provider_key(provider, duct_pays=True).key
    except ProviderKeyRequired:
        print(f"no {provider.value} key", file=sys.stderr)
        return 2
    # A child of --parallel runs after its parent's preflight, with the judge it pinned.
    if not args.child and (problems := preflight(provider, args.model, api_key, images=True, agent=True,
                                                 judge=not args.no_judge)):
        print("not started, nothing spent: " + "; ".join(problems), file=sys.stderr)
        return 2
    out.parent.mkdir(parents=True, exist_ok=True)
    main_out = Path(args.resume) if args.resume else out
    canvas.SHOTS_ROOT = main_out.parent / "shots" / main_out.stem
    canvas.DEFER_JUDGE = args.no_judge
    # A run with no verdict yet is done and paid for: `rejudge` finishes it.
    known = rows + (load([str(main_out)]) if args.resume and main_out.exists() else [])
    done = {(r["arm"], r["task"], r["n"]) for r in known if not r["void"] or judge_pending(r)}
    batches = [(task, arm) for task in tasks for arm in canvas.arms_for(task)
               if (not args.arm or arm == args.arm)
               and any((arm, task.id, n) not in done for n in range(1, args.trials + 1))]
    if args.parallel > 1 and not args.child and len(batches) > 1:
        return _in_parallel(args, batches, out)
    spent = 0.0
    with canvas.sealed(), open(out, "a", encoding="utf-8") as fh:
        for task, arm in batches:
            todo = [n for n in range(1, args.trials + 1) if (arm, task.id, n) not in done]
            if not todo or spent >= args.budget:
                continue

            def on_done(trial, arm=arm, task=task) -> None:
                fh.write(json.dumps(record(task, trial, arm=arm, provider=provider.value, model=args.model),
                                    default=str) + "\n")
                fh.flush()
                verdict = "unknown" if judge_pending(record(task, trial, arm=arm, provider="", model="")) else (
                    "pass" if trial.passed else "FAIL")
                print(f"{arm} {task.id} #{trial.n} {verdict} · ${trial.cost_usd:.3f} · {trial.seconds:.0f}s", flush=True)
                if trial.report_calls:
                    print("  BuildReport sent: " + ", ".join(
                        f"{c['chars']:,} chars{' (edits)' if c['edits'] else ''}" for c in trial.report_calls), flush=True)
                for k, lines in enumerate(trial.refusals, 1):
                    print(f"  BuildReport refused #{k}: " + "; ".join(lines)[:400], flush=True)

            trials = run_trials(
                task, todo, provider=provider, model=args.model, api_key=api_key, on_done=on_done,
                make_runner=canvas.ARMS[arm], check=canvas.check, meter_all=True, judge=not args.no_judge,
            )
            spent += sum(t.cost_usd for t in trials)
            # Ended by the provider (an outage, a key out of credit), not by a judge.
            ended = [t for t in trials if (r := record(task, t, arm=arm, provider="", model=""))["void"]
                     and not judge_pending(r)]
            if ended and len(ended) == len(trials):
                print(f"every trial of a batch was ended by the provider: {trials[0].failures}", file=sys.stderr)
                return 1
    if args.child:
        return 0  # its parent folds the file in and reports the whole run
    print("\n" + _report(load([str(out)])))
    print(f"\n{out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
