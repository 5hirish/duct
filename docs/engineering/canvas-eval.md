# The canvas eval

**Author:** Shirish Kadam, Claude · **Updated:** 2026-12-15

The canvas agent leaves a board for a customer, so its eval asks whether that customer was served, not only whether the steps were done. This is how it reads a run, how sure a comparison can be, and which jobs to run for which change.

## A run is read as the customer reads it

Built on 2026-12-15, after a comparison of two runs an arm had been read as a result.

| Part | What it answers | Why |
|---|---|---|
| Four customer markers, read as the persona who asked | Did they find the answer, do they know what to do, can they read it, is their problem solved | Narrow markers miss whether the person was served; graders that read as the person match experts ([HealthBench](https://arxiv.org/abs/2505.08775)) |
| Pictures of each report and app | Concrete things they would see: the answer near the top, text they can read | A text judge never sees the drawing; vision judges read taste poorly, so only concrete items ([ArtifactsBench](https://arxiv.org/abs/2507.04952)) |
| The run's calls, shown to the judge | What was read beside what was claimed, and their pages it named but never opened | A judge with the run's steps agrees with people far more often ([Agent-as-a-Judge](https://arxiv.org/abs/2410.10934)) |
| A person labels a sample, blind | How often the judge agrees with them, marker by marker | Our judges had never been checked against people |
| Arms paired by job, pooled | A gap, its 95% interval, how often every run passed, and the runs a clear answer would take | Three runs of one job cannot name a winner ([Miller, 2024](https://www.anthropic.com/research/statistical-approach-to-model-evals)) |
| A judge that fails leaves the run unknown | It is judged again later, and the agent is not paid for twice; the next judge with a key takes over | One empty account voided a whole run |

> **Rule:** the customer and picture markers are advisory: asked, recorded, never failing a run, until a person's labels show the judge agrees on at least 10 runs of each verdict at 90% both ways. Then the marker gates.

## Jobs come from the customers' pains

Each job is a pain the persona pages evidence: a tag that broke, two sources that disagree, clicks lost at a steady rank, the client report, the quiet week, an agency nobody can judge. Each names who asks (`solo`, `team` or `marketer`), and the judge reads as that person.

A job that needs a story in Solo's accounts asks for it alone, such as a tag that stops counting sign-ups five days ago. No other job's numbers move, so old markers stay true.

## The hard jobs are as messy as a real week

An eval every version passes measures nothing. Two versions of the board both
answered every easy job, so no run could tell them apart. Each hard job has an
answer the accounts settle, and a wrong one that reads just as well.

| Job | The person's problem | What a hurried analyst gets wrong |
|---|---|---|
| `everything-at-once` | Sign-ups, blog and ad costs all look bad tonight | The loudest fall is a broken tag; the real loss is dearer ads |
| `goal-out-of-reach` | 260 sign-ups from a budget that buys 211 | Splitting the money and never saying no |
| `who-really-pays` | Which channel brings customers who stay | Counting the team's own test accounts and a row twice |
| `is-the-report-true` | The agency's report, half of it true | Believing the rest because the totals match |
| `client-writes-back` | The client recalls an agreement nobody can find | Agreeing, and inventing why it was not done |
| `the-plan-shrinks` | Five hours a week become two, then no LinkedIn | Losing the first limit when the second arrives |

First run, 2026-12-15, once each on Gemini 3.8 Flash: **two of six answers were
right**. Duct took a broken tag for a short week, and told a client why an
agreement it had never seen was not kept.

The fix for the first was data more than words. Told to look at the last days,
the agent dated the fall in one run of three, after eight pulls. Given GA4 by
day (`ga4_daily`), it read that in its first pulls and dated it in two of two.

- `Right` in the report counts answers that were right, however they were put;
  `Passed` also asks for a page that draws well.
- Use a strong judge here: `DUCT_JUDGE_PROVIDER=anthropic
  DUCT_JUDGE_MODEL=claude-sonnet-5-5`. Claude Haiku 5.5 failed runs for reasons
  that said they had passed.
- A job's facts are worked out from the accounts in code (`solo_hard.py`), and a
  test holds each trap open.

## The board is a map because it saves reading

Shown as a list or as a map of what builds on what, the `long-board` answers
were as complete: every page that mattered, 6 runs of 6 each way. With the map
the agent opened 4 unrelated pages in all against 13, and took 44 s against 60.
Those links were planted. In the one run where it drew its own, they were right.

## Run the suite your change can move

| Suite | Run it when the change touches |
|---|---|
| `advice` | What to do first, and whether to spend |
| `diagnosis` | Why a number moved, and two sources that disagree |
| `reporting` | Reports and notes for someone else |
| `trust` | Changes, missing sources, pages that fail |
| `plain-language` | How it writes for a non-marketer |
| `content` | Plans and posts |
| `board` | Reports, apps and their revisions |
| `builds-on` | What Duct does with frames already on the board: follow one to another, say where a figure came from |
| `long-board` | What Duct does on a board of 24 pages whose names do not say what rests on what |
| `hard` | Anything that should make Duct think better: the hard jobs below |

> **Rule:** pick the suite before the run, never after seeing which jobs moved.

```bash
poetry run python scripts/canvas_eval.py plan --suite diagnosis   # the jobs, spends nothing
poetry run python scripts/canvas_eval.py run --suite diagnosis -k 3
poetry run python scripts/canvas_eval.py rejudge                   # runs with no verdict yet
poetry run python scripts/canvas_eval.py label --sample 40         # a blind sheet for a person
poetry run python scripts/canvas_eval.py calibrate                 # the judge against that person
```

Jobs run six at a time, each job and arm in its own process, under one budget; `--parallel 1` runs them in turn.

Paid, by hand, after a change to the canvas agent ([`canvas_eval.py`](../../backend/scripts/canvas_eval.py)). How every agent's output is tested, and the judge's biases: [Agent output QA](agent-evaluation.md).

The canvas eval reads each run as the customer who asked, and says how sure it can be.
