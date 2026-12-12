# One agent, or a team of specialists

**Author:** Shirish Kadam · **Updated:** 2026-12-12

A paid test that gives two designs of Duct's main chat the same jobs and says
which to keep. Run it before building an orchestrator, and again when a model
tier changes.

## At a glance

- **Two designs, same jobs.** The same rules, data and model; who does the work
  changes.
- **A third design keeps it fair.** One agent has a separate checker and the
  team cannot, so `--self-check` adds one agent without it.
- **The rule came first.** What counts as a win was written before any run, and
  does not move after one.
- **It spends nothing until you say `run`.** The plan is free.

| | One agent | One agent, no checker | Specialists |
|---|---|---|---|
| Who answers | One agent holding every skill | The same agent | A lead that hands work to an analyst and a writer |
| Who checks the numbers | A separate checker | The agent itself | The analyst itself |
| Status | Duct's canvas agent, as it ships | For this test only | A prototype for this test only |

## Run it in five steps

| Step | Command | Why |
|---|---|---|
| 1. See the plan | `make arch-eval` | Free: the jobs, how many runs, how small a gap it could see |
| 2. Tune both | `make arch-eval ARGS="run --split dev -k 1"` | Fix what is broken in either design, on jobs that never count |
| 3. Measure luck | `make arch-eval ARGS="run --aa"` | One agent against itself: any gap here is chance |
| 4. Score | `make arch-eval ARGS="run --self-check"` | Twelve jobs no design was tuned on, all three designs |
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

## The result: no winner twice, so one agent stays

Both runs were on 2026-12-11, on the same twelve jobs.

| | One agent | One agent, no checker | Specialists |
|---|---|---|---|
| **DeepSeek V4 Flash**, right answers | 66 of 84 | not run | 66 of 85 |
| On the jobs that decide | 33 of 49 | not run | 34 of 50 |
| **Gemini 3.8 Flash**, right answers | 34 of 34 | 34 of 34 | 34 of 34 |
| Cost for each right answer | $0.059 | $0.038 | $0.046 |
| Typical wait | 47 s | 47 s | 49 s |

- **Gemini finds these jobs too easy** to tell the designs apart, and they have
  now been read. A firm answer needs new, harder ones.
- **DeepSeek's cost and wait are left out on purpose.** Only one agent had the
  checker there, so they compared two things at once.
- **Marks were corrected after both runs.** The script had refused 12 right
  answers whose figures came from a second report holding the same data.
- **The rule for winning did not move.** Before the fix, Gemini read as a lean
  to specialists.
- **Both runs predate the canvas agent's own instructions.** It then read the
  insights chat's, with a section for the board; a run now tests the new ones,
  so these numbers are not their baseline.

## The checker is what costs

On the four Gemini jobs where one agent always used its checker:

| | With it | Without it |
|---|---|---|
| Typical wait | 166 s | 76 s |
| Cost of a job | $0.118 | $0.052 |
| Right answers | 8 of 8 | 8 of 8 |

**This is not a reason to remove it.** It exists to catch bad data, and no job
here has any. The next test planted some: on Sonnet 5.5 the agent caught every
error with or without a verifier, a blind one included
([the blind verifier test](2026-12-12-blind-verifier-test.md)).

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
