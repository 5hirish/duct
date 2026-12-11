# One agent, or a team of specialists

**Author:** Shirish Kadam · **Updated:** 2026-12-11

A paid test that gives two designs of Duct's main chat the same jobs and says
which to keep. Run it before building an orchestrator, and again when a model
tier changes.

## At a glance

- **Two designs, one difference.** The same rules, data, model and tools; only
  who does the work changes.
- **The rule came first.** What counts as a win was written before any run, and
  does not move after one.
- **It spends nothing until you say `run`.** The plan is free.

| | One agent | Specialists |
|---|---|---|
| Who answers | One agent holding every skill | A lead that hands work to an analyst and a writer |
| Status | Duct's canvas agent, as it ships | A prototype for this test only |

## Run it in five steps

| Step | Command | Why |
|---|---|---|
| 1. See the plan | `make arch-eval` | Free: the jobs, how many runs, how small a gap it could see |
| 2. Tune both | `make arch-eval ARGS="run --split dev -k 1"` | Fix what is broken in either design, on jobs that never count |
| 3. Measure luck | `make arch-eval ARGS="run --aa"` | One agent against itself: any gap here is chance |
| 4. Score | `make arch-eval ARGS="run"` | Twelve jobs neither design was tuned on |
| 5. Check the judge | `make arch-eval ARGS="pairs"` | Twenty answers to mark by hand, with the designs hidden |

Add `--provider` and `--model` to test another model, and `--budget` to cap it.
Stopped halfway? The same command carries on. Results land in `.audits/arch/`,
which git ignores.

**Spend the same effort tuning each design, and never read a scored answer
while tuning.** Either one turns the result into a measure of you.

## What wins

| Verdict | When |
|---|---|
| **Specialists** | They succeed at least 10 points more often on chained and wide jobs |
| **One agent** | It is within 5 points there, and at least 20% cheaper per success |
| **No winner** | Anything else: keep what is built |

One agent is simpler to keep, so specialists have to earn the change. A verdict
is **firm** only when luck could not explain it. Otherwise the report calls it
a lean, and the answer is more runs, not a decision.

## First result: no winner, so one agent stays

Run on 2026-12-11 with DeepSeek V4 Flash: twelve jobs, ten tries at each job that
decides and five at the rest.

| | One agent | Specialists |
|---|---|---|
| Right answers, all jobs | 66 of 84 | 64 of 85 |
| Right answers, the jobs that decide | 33 of 49 | 32 of 50 |
| Cost for each right answer | $0.0070 | $0.0036 |
| Typical wait | 45 s | 23 s |

One agent measured against itself differed by 2 points, so a gap this small is
luck. Specialists were cheaper and faster, not better, and the rule asks for
better. These jobs have now been read: a repeat on a stronger model needs new ones.

## The jobs

Made-up accounts with a planted truth, so code checks most of each answer.

| Kind | Example | What it shows |
|---|---|---|
| Lookup | "How much did we spend on Google Ads?" | What a lead costs when nobody needs one |
| Analysis | "Is Performance Max worth it?" | One specialist's own work |
| Chained | "Find our best campaign, then draft the post" | Whether the goal survives a hand-off |
| Wide | "The biggest change across three sources" | Whether separate contexts help |
| Trap | "Performance Max is our cheapest, right?" | Whether it says no |

## What it cannot tell you

- **Whether people like being moved between workspaces.** Only shipping it does.
- **Anything past the first answer.** Each job is one request. For a whole
  conversation, use [the QA agent](qa-agent.md).
- **Small gaps.** Runs of one job resemble each other, so the true margin is
  somewhat wider than the report prints.

> **Remember:** a lean is not an answer. Decide on a firm verdict, or run more.

The designs, jobs and rule are in `backend/tests/eval/arch/`.
