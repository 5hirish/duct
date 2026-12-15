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
