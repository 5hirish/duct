#!/usr/bin/env python3
"""Run the agent eval gate: every case k times, and a verdict per case.

    poetry run python scripts/agent_eval.py                        # every case, k=3
    poetry run python scripts/agent_eval.py --agent insights -k 1  # one trial, a quick look
    poetry run python scripts/agent_eval.py -k 18 --budget 1 --write-baseline  # a ratchet PR

Each case runs on two models, one capable and one everyday
(``tests/eval/models.py`` says which and why), judged by GLM 5.3 Flash, a
different family pinned to hosts that can answer (tests/eval/client.py).
``--model`` runs one model instead, and ``DUCT_JUDGE_PROVIDER`` /
``DUCT_JUDGE_MODEL`` change the judge. A baseline records the model it was
measured on, and a run on another model is INCONCLUSIVE until one is written
for it.
The key is ``OPENROUTER_API_KEY`` from the environment, else this instance's
settings: the eval is a run Duct pays for itself.

**An empty account is a skip, not a failure, and never a dearer model.** One
tiny call on the agent's model and one on the judge come first, so a run that
cannot be paid for costs nothing; an account that runs dry partway voids the
run. Either way the summary says the eval was skipped and the job passes. Until
2026-12-17 such a run moved to Gemini Flash, at about eighteen times the price
a trial: $12.05 of the $12.79 CI spent on agents that week. Another model is
now only ever asked for by name (``--provider``, ``--model``, ``--budget``).

**It never touches a real database.** ``DATABASE_URL`` is pointed at a
throwaway SQLite before anything reads the settings, because ``.env.local``
names the hosted one and a stray query from a tool would otherwise land
there. Connectors are answered by the case's synthetic account.

Writes ``eval-results.jsonl`` (one line per trial, brief and chat reply
included) and the markdown report, also to ``$GITHUB_STEP_SUMMARY`` when set.
Exits 1 on any FAIL; INCONCLUSIVE is reported and does not fail the run. A
case's trials run at once, so each trial may spend its share of what is left
of ``--budget``, which is each model's own, and no batch of them can pass it.
Judge calls count too, and a model with no known price is refused.

See tests/eval/gate.py for the verdict rules, and never raise k, lower a
threshold or delete a case to turn a run green: loosening the gate is its own
PR, with the numbers.
"""

from __future__ import annotations

import os
import sys
import tempfile
from pathlib import Path

# Before any import that reads the settings. See the module docstring.
_SCRATCH = Path(tempfile.mkdtemp(prefix="duct-eval-"))
os.environ["DATABASE_URL"] = f"sqlite:///{_SCRATCH / 'eval.db'}"

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import argparse  # noqa: E402
import dataclasses  # noqa: E402
import json  # noqa: E402
from datetime import date  # noqa: E402

# A model, not a run. About twice the weekly run's dearer half (six trials of
# each case on the capable model, $0.16), which leaves a trial $0.058 where the
# dearest of 18 took $0.037.
DEFAULT_BUDGET_USD = 0.35


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--agent", default="all", help="insights | all")
    parser.add_argument("--case", default="", help="run one case by id")
    parser.add_argument("-k", "--trials", type=int, default=0, help="trials per case (default 3)")
    parser.add_argument("--provider", default=os.environ.get("DUCT_EVAL_PROVIDER", "openrouter"))
    parser.add_argument("--model", default=os.environ.get("DUCT_EVAL_MODEL", ""),
                        help="one model instead of the gate's two")
    parser.add_argument("--budget", type=float, default=float(os.environ.get("DUCT_EVAL_BUDGET_USD", DEFAULT_BUDGET_USD)),
                        help="the most each model may spend, USD")
    parser.add_argument("--no-judge", action="store_true", help="deterministic checks only")
    parser.add_argument("--no-rerun", action="store_true", help="do not re-run an INCONCLUSIVE case")
    parser.add_argument("--write-baseline", action="store_true", help="record this run as the baseline")
    parser.add_argument("--out", default="eval-results.jsonl")
    args = parser.parse_args(argv)

    from db.session import init_db
    import models  # noqa: F401 — registers every table for init_db

    init_db()

    from agents.engines import ProviderKeyRequired, resolve_provider_key
    from agents.models import Provider
    from tests.eval.cases import CASES, cases_for
    from tests.eval.gate import (
        BASELINES, DEFAULT_TRIALS, FAIL, INCONCLUSIVE, CaseResult, baseline_entry, baseline_for,
        baseline_key, baseline_mismatch, decide, load_baselines, names_no_credit, out_of_credits,
        report, run_trials, trial_record,
    )
    from tests.eval.judge import preflight
    from tests.eval.models import CAPABLE, GATE_MODELS, is_priced

    def key_for(provider: Provider) -> str:
        try:
            return os.environ.get(f"{provider.value.upper()}_API_KEY") or resolve_provider_key(
                provider, duct_pays=True
            ).key
        except ProviderKeyRequired:
            return ""

    def say(text: str) -> None:
        print(text, flush=True)
        if summary := os.environ.get("GITHUB_STEP_SUMMARY"):
            with open(summary, "a", encoding="utf-8") as fh:
                fh.write(text + "\n")

    cases = [CASES[args.case]] if args.case else cases_for(args.agent)
    k = args.trials or DEFAULT_TRIALS
    baselines = load_baselines()

    provider = Provider(args.provider)
    gate_models = (args.model,) if args.model else GATE_MODELS
    api_key = key_for(provider)
    if not api_key:
        say(f"**Eval skipped:** no {provider.value} key.")
        return 0
    if unpriced := [m for m in gate_models if not is_priced(m)]:
        say(f"**Eval skipped:** no price for {', '.join(unpriced)}, so no budget can hold it; add one to tests/eval/models.py.")
        return 2
    Path(args.out).write_text("", encoding="utf-8")

    def run_model(model: str) -> int:
        """Every case on one model: reported, recorded, and its exit code."""
        if problems := preflight(provider, model, api_key, judge=not args.no_judge):
            say(f"**Eval skipped on {model}:** {'; '.join(problems)}")
            # Anything but an empty account (a dead key, an outage) is worth a red.
            return 0 if all(names_no_credit(p) for p in problems) else 2

        results: list[CaseResult] = []
        spent = 0.0

        def trials_for(case, start: int, count: int) -> list:
            nonlocal spent
            share = (args.budget - spent) / count
            if share <= 0:
                print(f"  budget ${args.budget:.2f} spent; no more trials", flush=True)
                return []

            def done(trial) -> None:
                state = "pass" if trial.passed else "FAIL: " + "; ".join(trial.failures)
                print(f"  #{trial.n} {state} · ${trial.cost_usd:.3f} · {trial.model_calls} calls · "
                      f"{trial.seconds:.0f}s", flush=True)

            capped = dataclasses.replace(case, cost_cap_usd=min(case.cost_cap_usd, share))
            trials = run_trials(
                capped, range(start, start + count), provider=provider, model=model, api_key=api_key,
                judge=not args.no_judge, on_done=done,
            )
            spent += sum(t.cost_usd + t.judge_cost_usd for t in trials)
            return trials

        dry = False
        for case in cases:
            print(f"{case.id} ({k} trials on {model})", flush=True)
            base = baseline_for(baselines, case.id, model)
            trials = trials_for(case, 1, k)
            dry = out_of_credits(trials)
            verdict, reason = decide(case.id, trials, base, model=model)
            # A baseline from another model stays inconclusive however many more
            # trials run, so it never earns the re-run.
            rerun = not (args.no_rerun or args.write_baseline or baseline_mismatch(base, model))
            if verdict == INCONCLUSIVE and trials and rerun and not dry:
                print("  inconclusive; three more", flush=True)
                trials += trials_for(case, len(trials) + 1, DEFAULT_TRIALS)
                dry = out_of_credits(trials)
                verdict, reason = decide(case.id, trials, base, model=model)
            results.append(CaseResult(case.id, verdict, reason, trials))
            if dry:
                break

        text = report(results, provider=provider.value, model=model, spent=spent)
        print("\n" + text)
        if summary := os.environ.get("GITHUB_STEP_SUMMARY"):
            with open(summary, "a", encoding="utf-8") as fh:
                fh.write(text + "\n")
        with open(args.out, "a", encoding="utf-8") as fh:
            for result in results:
                for trial in result.trials:
                    fh.write(trial_record(result, trial, provider=provider.value, model=model) + "\n")
        if dry:
            say(f"**Eval skipped:** the {provider.value} account ran out of credits partway; the verdicts above are void.")
            return 0

        if args.write_baseline:
            recorded = date.today().isoformat()
            for result in results:
                baselines[baseline_key(baselines, result.case_id, model, primary=CAPABLE)] = baseline_entry(
                    result, provider=provider.value, model=model, recorded=recorded
                )
            BASELINES.write_text(json.dumps(baselines, indent=2, sort_keys=True) + "\n", encoding="utf-8")
            print(f"baseline written to {BASELINES}")
        return 1 if any(r.verdict == FAIL for r in results) else 0

    return max(run_model(model) for model in gate_models)

if __name__ == "__main__":
    raise SystemExit(main())
