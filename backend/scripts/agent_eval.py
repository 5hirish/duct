#!/usr/bin/env python3
"""Run the agent eval gate: every case k times, and a verdict per case.

    poetry run python scripts/agent_eval.py                        # every case, k=3
    poetry run python scripts/agent_eval.py --agent insights -k 1  # one trial, a quick look
    poetry run python scripts/agent_eval.py --write-baseline       # a ratchet PR, nothing else

Defaults to DeepSeek V4 Flash on OpenRouter for the agent, about a sixth of
V4 Pro's cost per trial, and GLM 5.3 Flash for the judge, a different family
pinned to hosts that can answer (tests/eval/client.py). Override with
``--provider`` / ``--model`` and ``DUCT_JUDGE_PROVIDER`` / ``DUCT_JUDGE_MODEL``.
A baseline records the model it was measured on, and a run on another model
is INCONCLUSIVE until one is written for it.
The key is ``OPENROUTER_API_KEY`` from the environment, else this instance's
settings: the eval is a run Duct pays for itself.

**An empty account is a skip, not a failure.** When every trial of the first
case crashes on OpenRouter's 402 ("requires more credits"), the run moves to
``FALLBACK``, Gemini Flash on Google's own key (``GEMINI_API_KEY``), judged
against its own baseline (``case@model`` in baselines.json). With no fallback
key, or that account empty too, the summary says the eval was skipped and the
job passes. ``--no-fallback`` keeps a run on the model it was given, and
``--write-baseline`` never moves.

**It never touches a real database.** ``DATABASE_URL`` is pointed at a
throwaway SQLite before anything reads the settings, because ``.env.local``
names the hosted one and a stray query from a tool would otherwise land
there. Connectors are answered by the case's synthetic account.

Writes ``eval-results.jsonl`` (one line per trial, brief and chat reply
included) and the markdown report, also to ``$GITHUB_STEP_SUMMARY`` when set.
Exits 1 on any FAIL; INCONCLUSIVE is reported and does not fail the run. A
case's trials run at once, so ``--budget`` is checked before each batch, and
judge calls are not counted against it (a verdict is about a cent).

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
import json  # noqa: E402
from datetime import date  # noqa: E402

DEFAULT_PROVIDER = "openrouter"
DEFAULT_MODEL = "deepseek/deepseek-v4-flash"
DEFAULT_BUDGET_USD = 3.0
# Where a run goes when the default account cannot pay: (provider, model,
# judge provider, judge model). The text judge leaves OpenRouter too, since the
# same empty account pays for it, and with only these two keys in CI it is
# Gemini's Lite rung: the agent's own family, which the record notes. Its
# baseline is recorded with the same judge (see --write-baseline below).
FALLBACK = ("google_genai", "gemini-3.8-flash", "google_genai", "gemini-3.5-flash-lite")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--agent", default="all", help="insights | all")
    parser.add_argument("--case", default="", help="run one case by id")
    parser.add_argument("-k", "--trials", type=int, default=0, help="trials per case (default 3)")
    parser.add_argument("--provider", default=os.environ.get("DUCT_EVAL_PROVIDER", DEFAULT_PROVIDER))
    parser.add_argument("--model", default=os.environ.get("DUCT_EVAL_MODEL", DEFAULT_MODEL))
    parser.add_argument("--budget", type=float, default=float(os.environ.get("DUCT_EVAL_BUDGET_USD", DEFAULT_BUDGET_USD)))
    parser.add_argument("--no-judge", action="store_true", help="deterministic checks only")
    parser.add_argument("--no-rerun", action="store_true", help="do not re-run an INCONCLUSIVE case")
    parser.add_argument("--write-baseline", action="store_true", help="record this run as the baseline")
    parser.add_argument("--out", default="eval-results.jsonl")
    parser.add_argument("--no-fallback", action="store_true", help="never move to FALLBACK on an empty account")
    args = parser.parse_args(argv)

    from db.session import init_db
    import models  # noqa: F401 — registers every table for init_db

    init_db()

    from agents.engines import ProviderKeyRequired, resolve_provider_key
    from agents.models import Provider
    from tests.eval.cases import CASES, cases_for
    from tests.eval.gate import (
        BASELINES, DEFAULT_TRIALS, FAIL, INCONCLUSIVE, CaseResult, baseline_entry, baseline_for,
        baseline_key, baseline_mismatch, decide, load_baselines, out_of_credits, report,
        run_trials, trial_record,
    )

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

    def run_suite(provider: Provider, model: str, api_key: str) -> tuple[list[CaseResult], float] | None:
        """Every case on one model, or None when the account turned out empty."""
        results: list[CaseResult] = []
        spent = 0.0

        def trials_for(case, start: int, count: int) -> list:
            nonlocal spent
            if spent >= args.budget:
                print(f"  budget ${args.budget:.2f} spent; no more trials", flush=True)
                return []

            def done(trial) -> None:
                state = "pass" if trial.passed else "FAIL: " + "; ".join(trial.failures)
                print(f"  #{trial.n} {state} · ${trial.cost_usd:.3f} · {trial.model_calls} calls · "
                      f"{trial.seconds:.0f}s", flush=True)

            trials = run_trials(
                case, range(start, start + count), provider=provider, model=model, api_key=api_key,
                judge=not args.no_judge, on_done=done,
            )
            spent += sum(t.cost_usd for t in trials)
            return trials

        for case in cases:
            print(f"{case.id} ({k} trials on {model})", flush=True)
            base = baseline_for(baselines, case.id, model)
            trials = trials_for(case, 1, k)
            if not results and out_of_credits(trials):
                return None
            verdict, reason = decide(case.id, trials, base, model=model)
            # A baseline from another model stays inconclusive however many more
            # trials run, so it never earns the re-run.
            rerun = not (args.no_rerun or args.write_baseline or baseline_mismatch(base, model))
            if verdict == INCONCLUSIVE and trials and rerun:
                print("  inconclusive; three more", flush=True)
                trials += trials_for(case, len(trials) + 1, DEFAULT_TRIALS)
                verdict, reason = decide(case.id, trials, base, model=model)
            results.append(CaseResult(case.id, verdict, reason, trials))
        return results, spent

    tries = [(args.provider, args.model)]
    if not (args.no_fallback or args.write_baseline) and (args.provider, args.model) != FALLBACK[:2]:
        tries.append(FALLBACK[:2])
    skipped: list[str] = []
    for provider_name, model in tries:
        provider = Provider(provider_name)
        api_key = key_for(provider)
        if not api_key:
            skipped.append(f"no {provider.value} key")
            continue
        if (provider_name, model) == FALLBACK[:2] and not os.environ.get("DUCT_JUDGE_MODEL"):
            os.environ["DUCT_JUDGE_PROVIDER"], os.environ["DUCT_JUDGE_MODEL"] = FALLBACK[2:]
        ran = run_suite(provider, model, api_key)
        if ran is None:
            skipped.append(f"the {provider.value} account is out of credits")
            say(f"{provider.value} cannot pay for {model}: out of credits.")
            continue
        results, spent = ran
        break
    else:
        say(f"**Eval skipped:** {'; '.join(skipped)}. Top the account up to run it.")
        return 0 if skipped and all("credits" in why or "key" in why for why in skipped) else 2

    if skipped:
        say(f"Ran on the fallback, {model}: {'; '.join(skipped)}.")
    text = report(results, provider=provider.value, model=model, spent=spent)
    print("\n" + text)
    if summary := os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(summary, "a", encoding="utf-8") as fh:
            fh.write(text + "\n")
    with open(args.out, "w", encoding="utf-8") as fh:
        for result in results:
            for trial in result.trials:
                fh.write(trial_record(result, trial, provider=provider.value, model=model) + "\n")

    if args.write_baseline:
        recorded = date.today().isoformat()
        for result in results:
            baselines[baseline_key(baselines, result.case_id, model, primary=DEFAULT_MODEL)] = baseline_entry(
                result, provider=provider.value, model=model, recorded=recorded
            )
        BASELINES.write_text(json.dumps(baselines, indent=2, sort_keys=True) + "\n", encoding="utf-8")
        print(f"baseline written to {BASELINES}")
    return 1 if any(r.verdict == FAIL for r in results) else 0


if __name__ == "__main__":
    raise SystemExit(main())
