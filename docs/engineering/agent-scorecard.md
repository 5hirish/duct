# The agent scorecard

**Author:** Shirish Kadam, Claude · **Updated:** 2026-12-12

What we hold Duct's agent to, in speed, cost, reliability and intelligence,
and the public benchmarks we aim at. A change is judged on these numbers, not
on how a run felt.

## At a glance

- **One headline number: cost per correct, finished job.** Dollars spent
  divided by jobs that passed. A cheap model that passes half as often costs
  more, and a fast wrong answer scores badly.
- **Reliability is passing every time.** A job counts as reliable when it
  passes all three tries, not one lucky one.
- **Our own cases are the gate.** A synthetic business with a problem planted
  in its data; the agent has to find it unaided.
- **Public benchmarks are an outside check.** AD-Bench first: our domain, and
  not maxed out.

## Thirteen numbers, four areas

First targets, set before a full baseline. They move only with the numbers
behind the move.

| Area | Measure | First target | Recorded today? |
|---|---|---|---|
| **Speed** | Time to first words | Half of runs under 5 s | Yes |
| | Time to the verdict, the first line that answers | Lookup under 30 s, job under 3 min | No: only time to the end |
| | Slowest runs: the 95th percentile | Job under 6 min | No: medians only |
| | The same data pulled twice | Close to none | Yes |
| **Cost** | Cost per correct, finished job, by size | Lookup under $0.05, job under $0.50 | Cost per run, not per pass |
| | Share of input read from the cache | Over 60% | Yes |
| | Grader and helpers, as a share of the job's cost | Under 20% | No |
| **Reliability** | Passes all 3 tries of the same job | Over 80% | No: most runs are one try |
| | Runs that crash or end on an error | Under 2% | Yes |
| **Intelligence** | Figures traced to what a tool returned | All of them | Yes |
| | Facts made up: a product feature, a source, a page | None | Partly |
| | Finds the planted problem | Over 80% | Per case; planted bad data as one score ([blind verifier test](2026-12-12-blind-verifier-test.md)) |
| | Names it when two tools disagree, such as Ads clicks against GA4 visits | Over 80% | One case: Sonnet 5.5 9 of 9, DeepSeek V4 Flash 7 of 9 |

**Why three tries.** At 75% a try, all three pass only 42% of the time. One
published retail test fell from 61% on a single try to 25% when all eight had
to pass. One try hides a flaky agent.

**Why cost per pass.** A failed run still costs money, so the agent that is
cheaper per run can cost more per answer.

**Grade the route, not only the answer.** Did it check a second source, or
set aside data full of bots? Most failures on real tool tasks are reasoning,
not tool mechanics.

**Does the person get the point?** The QA agent photographs each report, and
a fresh reader says what it tells them in five seconds.

## Where we stand on 12 December 2026

| Model | Runs | Passed | A lookup | A job |
|---|---|---|---|---|
| Gemini 3.8 Flash | 39, rewritten instructions | 37 | about $0.02 | about $0.08, 2.5 min |
| Claude Sonnet 5.5 | 14, grader on and off | 13 | $0.03, 8 s | $0.36 to $0.59, 2.5 to 4 min |

One try each: a first read, not a baseline.

## Benchmarks to aim for

Public benchmarks catch a change that made the agent worse at reasoning.
Only our cases show it got better at marketing.

| Benchmark | What it tests | Why for Duct | Use |
|---|---|---|---|
| **AD-Bench** | Advertising analysis from real requests on an ad platform; grades the answer and the steps | Our domain. The best score is about 77%, and 61% on the hardest tasks (June 2026 revision) | **Aim**, run every quarter |
| **MCP-Atlas** | Tool use over 36 real MCP servers | Duct is an MCP client and server. The best agent still fails about 1 task in 5 | **Aim** |
| **DeepResearch Bench** | Long research reports: coverage, insight, readability, citations | Our reports cite their sources | **Aim**, and borrow its report scoring |
| **GDPval-AA**, **AA-Briefcase** | Professional deliverables: memos, spreadsheets, business work | Run by Artificial Analysis on models, not on our harness | **Pick models** for each tier |
| WideSearch | Fill a table of many things from the web | Like a keyword list | Borrow tasks |
| τ²-bench | Tool use with a simulated customer | Top scores near 99% | Skip; keep its pass-every-time measure |
| BrowseComp | Find one hard fact on the web | Top scores over 90%; one fact is not our job | Skip |
| DABstep | Data analysis | No official board kept current | Skip |
| HAL | Harnesses compared on accuracy and cost | Reported paused; about $800 to run all | Skip for now |

> **Rule:** our own cases gate a change; a public ranking never does. Read
> any ranking on its official page: aggregator sites disagree, and papers show
> hidden setup errors reorder leaderboards.

**The open space.** AD-Bench covers one ad platform and vendor marketing
benchmarks are closed. Nobody publishes a cross-tool test with a problem
planted across analytics, search and ads. Ours could become one, after the
prioritize bar.

## Not built yet

1. Three tries per job, and pass-all-three in the eval output.
2. Cost per pass, time to the verdict and the 95th percentile.
3. Finds-the-planted-problem and names-the-disagreement as two scores
   across all cases. The planted-data suite scores both for its own cases
   (`arch_eval.py --suite planted`); the canvas cases do not yet.
4. A score for the route: which checks the agent made, not only what it said.

## Go deeper

- How a run is judged and gated: [Agent output QA](agent-evaluation.md)
- A whole conversation played and reviewed: [The QA agent](qa-agent.md)
- The canvas jobs and their checks: [`tests/eval/cases/canvas.py`](../../backend/tests/eval/cases/canvas.py),
  run with [`scripts/canvas_eval.py`](../../backend/scripts/canvas_eval.py)
- Benchmarks: [AD-Bench](https://arxiv.org/abs/2602.14257) ·
  [MCP-Atlas](https://scale.com/leaderboard/mcp_atlas) ·
  [DeepResearch Bench](https://arxiv.org/pdf/2506.11763) ·
  [GDPval-AA](https://artificialanalysis.ai/evaluations/gdpval-aa) ·
  [WideSearch](https://arxiv.org/html/2508.07999v2)
- Why rankings mislead: [Silent instrument errors](https://arxiv.org/pdf/2611.04399) ·
  [More tasks won't always fix a leaderboard](https://arxiv.org/pdf/2610.00651) ·
  [Beyond pass@1](https://arxiv.org/pdf/2603.29231)
