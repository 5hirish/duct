#!/usr/bin/env python3
"""One agent with skills, or a lead with specialists: run both and compare.

    poetry run python scripts/arch_eval.py plan                 # what a run would do; spends nothing
    poetry run python scripts/arch_eval.py run --split dev -k 1 # the tuning tasks, once each
    poetry run python scripts/arch_eval.py run --aa             # one agent against itself: the noise
    poetry run python scripts/arch_eval.py run                  # the scored tasks, both arms
    poetry run python scripts/arch_eval.py report               # the verdict from what is on disk
    poetry run python scripts/arch_eval.py pairs                # a blind sheet to check the judge by hand
    poetry run python scripts/arch_eval.py run --suite planted -k 3   # verifiers against planted bad data

Paid: ``run`` spends on the model under test (``--provider`` / ``--model``)
and about a cent per judged answer. ``--budget`` stops new batches once the
model's spend passes it; judge calls are not counted against it. A model with
no price in ``agents/models.py`` is refused, because its budget would never bite.

Both arms do a task before the next task starts, in alternating order, so a
provider having a slow hour slows both. Every trial is written the moment it
ends, and a run started again with the same ``--out`` skips what is there and
tries again what the provider or the judge let down.

Chained and wide tasks, which decide the verdict, get twice the trials.

It never touches a real database: ``DATABASE_URL`` points at a throwaway
SQLite before anything reads the settings, as ``agent_eval.py`` does, and the
connectors are answered by a synthetic account. Results hold only synthetic
data and land in ``.audits/arch/``, which git ignores.

The two arms, the tasks and the rule are in ``tests/eval/arch/``; how to read
the result is ``docs/engineering/one-agent-or-specialists.md``.

``--suite planted`` is a second test on the same machinery: no verifier,
today's verifier and a blind one, on accounts with errors planted in the data
(``tests/eval/arch/planted.py``, read in
``docs/engineering/2026-12-12-blind-verifier-test.md``). Every case gets ``-k``
trials per arm, and ``--arm`` runs one arm alone.
"""

from __future__ import annotations

import os
import sys
import tempfile
from pathlib import Path

# Before any import that reads the settings. See the module docstring.
_SCRATCH = Path(tempfile.mkdtemp(prefix="duct-arch-eval-"))
os.environ["DATABASE_URL"] = f"sqlite:///{_SCRATCH / 'eval.db'}"

BACKEND = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND))

import argparse  # noqa: E402
import json  # noqa: E402
import random  # noqa: E402

OUT_DIR = BACKEND.parent / ".audits" / "arch"
DEFAULT_PROVIDER = "openrouter"
DEFAULT_MODEL = "deepseek/deepseek-v4-flash"
DEFAULT_BUDGET_USD = 5.0
DEFAULT_TRIALS = 5
DECIDING_TRIALS = 2          # times the trials, for the kinds the verdict is read from
ASSUMED_PASS_RATE = 0.75     # only to say, before a run, how small a gap it could see
Z_95 = 1.96


def _trials(task, k: int) -> int:
    from tests.eval.arch.tasks import DECIDING_KINDS

    return k * DECIDING_TRIALS if task.held_out and task.kind in DECIDING_KINDS else k


def _planted(args) -> bool:
    return args.suite == "planted"


def _arms(args) -> list[str]:
    """The arms of a planted run, in the order they take turns."""
    from tests.eval.arch.arms import VERIFIER_ARMS

    return [args.arm] if args.arm else list(VERIFIER_ARMS)


def _slug(text: str) -> str:
    return "".join(c if c.isalnum() else "-" for c in text).strip("-").lower()


def _out_path(args) -> Path:
    if args.out:
        return Path(args.out)
    if _planted(args):
        return OUT_DIR / f"planted-{_slug(args.provider)}-{_slug(args.model)}.jsonl"
    return OUT_DIR / f"{'aa-' if args.aa else ''}{args.split}-{_slug(args.provider)}-{_slug(args.model)}.jsonl"


def _selected(args) -> list:
    from tests.eval.arch.tasks import BY_ID, tasks_for

    if _planted(args):
        from tests.eval.arch import planted

        cases = list(planted.CASES)
        if args.task:
            return [planted.BY_ID[args.task]]
        return cases[:args.cases] if args.cases else cases
    return [BY_ID[args.task]] if args.task else tasks_for(args.split)


def plan(args) -> int:
    from tests.eval.arch.tasks import DECIDING_KINDS

    tasks = _selected(args)
    per_arm = sum(_trials(t, args.trials) for t in tasks)
    deciding = sum(_trials(t, args.trials) for t in tasks if t.kind in DECIDING_KINDS)
    print(f"{args.provider} · {args.model} · {len(tasks)} {args.split} tasks")
    for task in tasks:
        print(f"  {_trials(task, args.trials):>2} x  {task.id}")
    arms = len(_arms(args)) if _planted(args) else 3 if args.self_check and not args.aa else 2
    print(f"{per_arm} trials per arm, {per_arm * arms} in all; {deciding} per arm on the deciding kinds.")
    if deciding:
        gap = Z_95 * (2 * ASSUMED_PASS_RATE * (1 - ASSUMED_PASS_RATE) / deciding) ** 0.5
        print(f"A gap under about {gap * 100:.0f} points could not be told from chance "
              f"(if both arms pass about {ASSUMED_PASS_RATE:.0%}).")
    ceiling = arms * sum(_trials(t, args.trials) * t.cost_cap_usd for t in tasks)
    print(f"New batches stop at ${args.budget:.2f}; every trial at its own cap would be ${ceiling:.2f}.")
    print(f"Results: {_out_path(args)}")
    return 0


def run(args) -> int:
    from db.session import init_db
    import models  # noqa: F401 — registers every table for init_db

    init_db()

    from agents.engines import ProviderKeyRequired, resolve_provider_key
    from agents.models import Provider, price_for
    from tests.eval.arch import arms as arms_module
    from tests.eval.arch.score import check, is_void, load, record, report
    from tests.eval.client import judge_available, text_judge_available
    from tests.eval.gate import run_trials

    if price_for(args.model) is None:
        print(f"{args.model} has no price in agents/models.py, so a budget could not hold it", file=sys.stderr)
        return 2
    provider = Provider(args.provider)
    try:
        api_key = os.environ.get(f"{provider.value.upper()}_API_KEY") or resolve_provider_key(
            provider, duct_pays=True
        ).key
    except ProviderKeyRequired:
        print(f"no {provider.value} key: set {provider.value.upper()}_API_KEY", file=sys.stderr)
        return 2
    if not args.no_judge and not (text_judge_available() or judge_available()):
        print("no judge key: set OPENROUTER_API_KEY or GEMINI_API_KEY, or --no-judge for the code checks alone", file=sys.stderr)
        return 2
    if not args.no_judge:
        from tests.eval.judge import preflight

        if problems := preflight(provider, args.model, api_key):
            print("not started, nothing spent: " + "; ".join(problems), file=sys.stderr)
            return 2

    one, team = arms_module.ONE_AGENT, arms_module.SPECIALISTS
    # Against itself, the second arm is one agent under the specialists' name,
    # so the report reads the same and its gap is what chance alone makes.
    makers = {one: arms_module.ARMS[one], team: arms_module.ARMS[one if args.aa else team]}
    if args.self_check and not args.aa:
        makers[arms_module.ONE_AGENT_SELF_CHECK] = arms_module.ARMS[arms_module.ONE_AGENT_SELF_CHECK]
    if _planted(args):
        from tests.eval.arch import planted

        makers = {arm: arms_module.VERIFIER_ARMS[arm] for arm in _arms(args)}
        check, record, report = planted.check, planted.record, _planted_report
    order = list(makers)
    out = _out_path(args)
    out.parent.mkdir(parents=True, exist_ok=True)
    done = {(r["arm"], r["task"], r["n"]) for r in load([str(out)]) if not r["void"]} if out.exists() else set()
    spent = 0.0
    stopped = ""

    with arms_module.sealed(), open(out, "a", encoding="utf-8") as fh:
        for index, task in enumerate(_selected(args)):
            print(task.id, flush=True)
            turn = index % len(order)
            for arm in order[turn:] + order[:turn]:
                todo = [n for n in range(1, _trials(task, args.trials) + 1) if (arm, task.id, n) not in done]
                for start in range(0, len(todo), args.at_once):
                    if not stopped and spent >= args.budget:
                        stopped = f"budget ${args.budget:.2f} spent"
                    if stopped:
                        break

                    def on_done(trial, arm=arm, task=task) -> None:
                        fh.write(json.dumps(record(task, trial, arm=arm, provider=provider.value,
                                                   model=args.model), default=str) + "\n")
                        fh.flush()
                        state = "pass" if trial.passed else "FAIL: " + "; ".join(trial.failures)
                        print(f"  {arm} #{trial.n} {state} · ${trial.cost_usd:.3f} · "
                              f"{trial.model_calls} calls · {trial.seconds:.0f}s", flush=True)

                    trials = run_trials(
                        task, todo[start:start + args.at_once], provider=provider, model=args.model,
                        api_key=api_key, judge=not args.no_judge, on_done=on_done,
                        make_runner=makers[arm], check=check, meter_all=True,
                    )
                    spent += sum(t.cost_usd for t in trials)
                    # A whole batch void is a dead key or an outage, and the
                    # next batch would be the same one again.
                    if all(is_void(t) for t in trials):
                        stopped = f"every trial of a batch was void ({'; '.join(trials[0].failures)})"
    if stopped:
        print(f"\n{stopped}; run again with the same options to carry on")
    rows = load([str(out)])
    print("\n" + (report(rows) if _planted(args) else report(rows, split=args.split)))
    print(f"\n{out}")
    return 0


def _planted_report(rows: list[dict]) -> str:
    from tests.eval.arch import planted
    from tests.eval.arch.arms import ONE_AGENT_SELF_CHECK, VERIFIER, VERIFIER_ARMS

    return planted.report(rows, arms=list(VERIFIER_ARMS), today=VERIFIER, baseline=ONE_AGENT_SELF_CHECK)


def show(args) -> int:
    from tests.eval.arch.score import load, report

    if _planted(args):
        paths = args.files or sorted(str(p) for p in OUT_DIR.glob("planted-*.jsonl"))
    else:
        paths = args.files or sorted(str(p) for p in OUT_DIR.glob("held-*.jsonl"))
    if not paths:
        print(f"nothing in {OUT_DIR}; run something first", file=sys.stderr)
        return 2
    rows = load(paths)
    print(_planted_report(rows) if _planted(args) else report(rows, split=args.split))
    return 0


def pairs(args) -> int:
    """A sheet of answers with the arm and the verdict left out, and its key in
    a second file: a person marks pass or fail, then compares with the judge."""
    from tests.eval.arch.score import load
    from tests.eval.arch.tasks import BY_ID

    paths = args.files or sorted(str(p) for p in OUT_DIR.glob("held-*.jsonl"))
    rows = [r for r in load(paths) if r.get("judge") and not r.get("void")]
    if not rows:
        print("no judged answers to read yet", file=sys.stderr)
        return 2
    rng = random.Random(args.seed)
    picked = rng.sample(rows, min(args.count, len(rows)))
    sheet, key = [f"# Read blind: {len(picked)} answers", "",
                  "Mark each marker yes or no before opening the key.", ""], []
    for number, row in enumerate(picked, 1):
        task = BY_ID[row["task"]]
        sheet += [f"## {number}. {task.question}", "", "**On the board**", "", row["brief"] or "(nothing)", "",
                  "**In chat**", "", row["reply"] or "(nothing)", ""]
        sheet += [f"- [ ] {m.description}" for m in task.markers] + [""]
        key.append({"number": number, "arm": row["arm"], "task": row["task"], "n": row["n"],
                    "passed": row["passed"], "failures": row["failures"], "judge": row["judge"]})
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    (OUT_DIR / "blind-sheet.md").write_text("\n".join(sheet), encoding="utf-8")
    (OUT_DIR / "blind-key.json").write_text(json.dumps(key, indent=2), encoding="utf-8")
    print(f"{OUT_DIR / 'blind-sheet.md'}\n{OUT_DIR / 'blind-key.json'}")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("command", nargs="?", default="plan", choices=("plan", "run", "report", "pairs"))
    parser.add_argument("files", nargs="*", help="result files for report and pairs (default: every scored run)")
    parser.add_argument("--provider", default=DEFAULT_PROVIDER)
    parser.add_argument("--model", default=DEFAULT_MODEL)
    parser.add_argument("--split", default="held", choices=("dev", "held"), help="dev tunes, held is scored")
    parser.add_argument("--task", default="", help="one task by id")
    parser.add_argument("-k", "--trials", type=int, default=DEFAULT_TRIALS)
    parser.add_argument("--at-once", type=int, default=5, help="trials running at the same time")
    parser.add_argument("--budget", type=float, default=DEFAULT_BUDGET_USD)
    parser.add_argument("--aa", action="store_true", help="one agent against itself, to see the noise")
    parser.add_argument("--self-check", action="store_true",
                        help="a third arm: one agent with no verifier, as the specialists have none")
    parser.add_argument("--no-judge", action="store_true", help="code checks only")
    parser.add_argument("--count", type=int, default=20, help="answers on the blind sheet")
    parser.add_argument("--seed", type=int, default=7)
    parser.add_argument("--out", default="")
    parser.add_argument("--suite", default="arch", choices=("arch", "planted"),
                        help="arch: one agent or specialists; planted: verifiers against planted bad data")
    parser.add_argument("--arm", default="", help="planted suite: run one arm alone")
    parser.add_argument("--cases", type=int, default=0, help="planted suite: the first N cases only")
    args = parser.parse_args(argv)
    return {"plan": plan, "run": run, "report": show, "pairs": pairs}[args.command](args)


if __name__ == "__main__":
    raise SystemExit(main())
