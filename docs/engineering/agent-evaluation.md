# Agent output QA

**Author:** Shirish Kadam, Claude · **Updated:** 2026-12-22

Duct's agents write briefs, audits and posts, so no test can assert the one right answer. This is how we learn whether a change made an agent worse, before it merges.

## At a glance

- **A judge grades, our code decides.** A second model reads each deliverable against a rubric; we turn its answers into pass or fail.
- **Only yes/no checks gate.** Quoted totals, entities read, binary rubric markers; the judge's 1 to 5 scores are logged, never gated.
- **Pass means as often as before.** Each case is held to a recorded baseline on the same model.
- **The judge is another family, blind to who made the work.** Order and length moved our judge no more than asking twice; the family moved a grader 32 points.
- **Every case is synthetic.** A fictional business with a planted story; customer sessions never enter a public repository.

## Three tiers, two built

| Tier | Runs | Checks | Lives in |
|---|---|---|---|
| 0 | Every PR, offline, free | The request sent: system prompt and tool schemas byte-stable across calls, history append-only; the gate's own arithmetic; model, tier, effort and run limits in the prompt dump | `tests/test_request_invariants.py`, `tests/test_eval_gate.py`, `make dump-prompts` |
| 1 | PRs that change what a case sends a model, and main once a week. Shadow (reports, never blocks) until an A/A window on main shows no false FAIL | Each case on a synthetic account: three trials on a PR, six on main, a verdict against its baseline | `make agent-eval`, `agent-eval.yml` |
| 2 | Nightly and weekly | Provider matrix, harder capability cases, private replays | Not built; see the [design record](2026-09-27-agent-eval-gating-design.md#design) |

To judge a whole conversation by hand, or find what to improve, use the
[QA agent](qa-agent.md); it is never a gate. The KPIs and public benchmarks
we aim for: [the agent scorecard](agent-scorecard.md).

## A case plants a story; a trial must find it

A case is a question, a fictional business and a simulated account that answers any date window from daily series, installed under the real data fetch. Solo's world plants one story: the freelance tax guide slipped in Search Console.

> **Rule:** no customer session becomes a case; this repository is public. A real bug becomes a case once it reproduces on a synthetic account, else it stays a private replay ([the registry](../../backend/tests/eval/cases/__init__.py)).

A trial is one real agent session on the case. It passes when every deterministic check holds (a brief, no error event, the named entities read, a total quoted exactly as Duct computed it) and every binary judge marker does.

The judge's 1 to 5 scores are logged, never gated: a blended score once hid a failure a yes/no rubric exposed. Yes/no answers do not stop a judge favouring its own kind, so the judge comes from another family.

## Verdicts are relative to a baseline

A baseline is a recorded run of the unchanged agent: pass rate, median cost and calls, on a named model.

| Verdict | Means | Then |
|---|---|---|
| PASS | Passed as often as the baseline | Merge |
| INCONCLUSIVE | One trial short; or median cost or model calls moved over 30% either way (an effort downgrade shows first as a cost drop); or the baseline is from another model | Three more trials once, locally; on a PR, one line saying why it is acceptable |
| FAIL | Two or more trials short | The change broke the case |

> **Rule:** never raise the trial count, lower a threshold or drop a case to turn a run green. Loosening the gate is its own PR, with the numbers.

## Judges: order and length barely move ours; family does

Text goes to GLM 5.3 Flash on OpenRouter through Duct's own model transport; images (the post's slides) to one Gemini call that reads the pixels. The judge answers; we compute the overall, floors and marker gates.

The text judge also learns which sources the project had connected; "cites a source it never had" cannot be judged otherwise.

On 2026-12-12 we re-judged stored runs with one thing changed at a time ([the record](2026-12-12-judge-hygiene.md)):

| Changed | Eval text judge (60 answers) | Answer check (27 jobs) |
|---|---|---|
| Nothing, asked again | 1.8% of markers flip | 6.9% of criteria |
| Marker order reversed | 1.8% | Not tested |
| Answer 1.4 times longer, or 0.7 times as long | 2.4%, 7.5% | 7.1%, 9.8% |
| Judge from the other family | GLM is already another family | 32% differ; Gemini passes its own work 32 points more |

> **Rule:** a judge never shares the agent's family when another key exists and never sees which model or arm made the work; a record that breaks either says so.

| Bias | Our answer |
|---|---|
| Self-preference: a model favours its own family | A judge of the agent's family moves to another with a key; the scorecard records who judged, and says when it could not move |
| Sycophancy: a judge told who made it, or what is hoped for | No prompt names the arm, the model or whether yes passes |
| Verbosity: long, fluent answers win | Meeting the bar scores, not length; measured within noise |
| Position: order sways a pairwise verdict | Nothing is judged side by side; an A/B judge would run both orders and need both to agree |
| Noise: same input, different verdict | Low temperature, structured output, binary markers, our own threshold math |
| Miscalibration: scores drift from human judgment | Thresholds and weights stay provisional until judge scores correlate with human ratings on a sample |

> **Gotcha:** a persona (the judge "masking as the user", say a sound-off scroller judging a hook) is a cheap proxy: simulated users over-ask, are over-polite and diverge systematically. Catch regressions with it; trust absolute numbers only against real retention, saves and shares.

## The canvas eval reads as the customer

The canvas agent's eval judges each job as the persona who asked, pictures what it drew, compares arms paired by job and runs in suites chosen per experiment: [the canvas eval](canvas-eval.md).

## Add a case

1. **Write or reuse a rubric** under `tests/eval/rubrics/`: dimensions, binary markers, pass threshold, persona. Its renderer must show the judge the whole deliverable.
2. **Build the world.** Extend Solo's accounts or add a synthetic business; plant the story a good answer must find.
3. **Define the case** in `tests/eval/cases/`: question, context, world, entities to read, totals to quote, markers, caps; register it in `CASES`, a new agent also in `AGENT_PATHS`.
4. **Check the check.** The case fails on the commit that produced the bad session and passes on the fix.
5. **Record a baseline**; a content or audit case also lifts its exclusion in `agent-eval.yml`.

## Re-record a baseline

Only in its own ratchet PR, after a change you mean to keep.

1. **Run enough trials.** Three six-trial runs of one agent spread from 3 to 5 passes, so the current baseline pools 18.
2. **Write it.** `make agent-eval ARGS="-k 18 --budget 1 --write-baseline"` records pass rate, medians, model and date in `tests/eval/baselines.json`.
3. **Put the numbers in the PR body,** and nothing else in the diff.

> **Remember:** yes/no checks gate, scores inform, and a case passes when it passes as often as before.

## We pay only when a model would see a difference

| Step | Costs | Stops the run when |
|---|---|---|
| 1. Path filter | Nothing | No agent, memory, profile, lock or eval file changed |
| 2. Fingerprint | Nothing, offline | Every case would send the model the same requests as the base commit |
| 3. Preflight | Two tiny calls | The agent's or the judge's account cannot pay |
| 4. Budget | $0.35 a model at most; a PR's run is about $0.10 | A trial passes its share of what is left |

The fingerprint runs each case through the real runner with a scripted model and hashes the prompts, tool schemas, model settings, graders and transport packages. Over the last 45 commits that passed the path filter, 28 sent exactly what their base did.

> **Gotcha:** the hash cannot see what only a live model sets off, such as a retry or a refusal from a tool the script never calls. The weekly run on main covers that; add the `run-evals` label to force one on a PR.

**An empty account is a skip, never a dearer model.** The summary says "Eval skipped" and the job passes. Until 2026-12-17 an empty OpenRouter account moved the run to Gemini 3.8 Flash at about eighteen times the price: $12.05 of the $12.79 CI spent on agent trials in a week.

## Two models, one at each end

| | Model | Why |
|---|---|---|
| Capable | DeepSeek V4.1 Flash, build 1214 | 40.6 on Artificial Analysis's Intelligence Index, above DeepSeek V4 Pro (23) at about a tenth of its list price |
| Everyday | GPT-6 Luna | 18 to 28 by effort, and Duct's Light rung on an OpenAI key, so what it fails at somebody meets |

A clear instruction can help a small model and hold a capable one back; one model shows only its own side. Each is held to its own baseline, and a FAIL on either is a FAIL. Change the pair in [`tests/eval/models.py`](../../backend/tests/eval/models.py).

## Reference

Files in `backend/`:

| File | Holds |
|---|---|
| [`tests/eval/gate.py`](../../backend/tests/eval/gate.py) | `Case`, `Trial`, the verdict rules, caps, figure tracing, the report |
| [`tests/eval/cases/`](../../backend/tests/eval/cases/__init__.py) | The registry (`CASES`, `AGENT_PATHS`), Solo's accounts (`solo_world.py`), the insights cases. The account is installed under the real `fetch_entity`, so envelopes, totals and the payload cut are production code |
| [`tests/eval/rubric.py`](../../backend/tests/eval/rubric.py) | `Rubric`, `Dimension` (weighted 1 to 5, with a `min_score` floor), `Marker` (required or forbidden), `pass_threshold`, `persona` |
| [`tests/eval/verdict.py`](../../backend/tests/eval/verdict.py) | `JudgeVerdict`, the judge's structured output; `Scorecard`, what we compute from it |
| [`tests/eval/judge.py`](../../backend/tests/eval/judge.py) | `evaluate()`: the text judge (Duct's own `resolve_chat_model`, structured output, cheap enough for every agent PR) and the Gemini vision judge (one call: rubric, text and images in, typed JSON out, so legibility and composition are graded on the pixels) |
| [`tests/eval/prompts.py`](../../backend/tests/eval/prompts.py) | The judge's system prompt and persona framing, in one place |
| [`tests/eval/client.py`](../../backend/tests/eval/client.py) | Judge credentials, `TEXT_JUDGE_ROUTING`, `TEXT_JUDGE_REASONING`, `family` and `choose_text_judge` (a judge of another family than the agent) |
| [`tests/eval/assertions.py`](../../backend/tests/eval/assertions.py) | `assert_scorecard` for pytest |
| [`tests/eval/rubrics/`](../../backend/tests/eval/rubrics/) | `insights_brief.py` (binary markers gate), `content_post.py`, `audit_report.py`. A renderer shows the judge the whole deliverable: the audit judge once failed two reports for an empty-looking roadmap because the renderer printed the phase labels without their tasks |
| [`tests/eval/baselines.json`](../../backend/tests/eval/baselines.json) | One entry per case and model: pass rate, medians, trials, provider, model, date. The first model's sits under the case id, another's under `case@model` |
| [`tests/eval/memory_recall.py`](../../backend/tests/eval/memory_recall.py) | The judge-free memory retrieval eval (50 questions, five axes), run by `tests/test_memory_retrieval.py` |
| [`tests/eval/meter.py`](../../backend/tests/eval/meter.py) | Bills a run for every model call at any depth (`meter`), and counts what each call was sent by part (`watch`) |
| [`tests/eval/fingerprint.py`](../../backend/tests/eval/fingerprint.py) | What the cases would send a model, as one hash; printed by `scripts/eval_fingerprint.py` |
| [`scripts/agent_eval.py`](../../backend/scripts/agent_eval.py) | The CLI behind `make agent-eval`; points `DATABASE_URL` at a throwaway SQLite, never a real database |

Consumers of the harness:

| Consumer | Runs | Judge | Trigger |
|---|---|---|---|
| The eval gate (`agent-eval.yml`, `make agent-eval`) | The insights cases on Solo's accounts | Text judge | Agent PRs and main weekly; triggers below |
| [`tests/test_content_post_e2e.py`](../../backend/tests/test_content_post_e2e.py) | The real content agent drafts a post, generates a slide image and is judged. A second test drives plan mode (enrichment, research sub-agents, WebSearch) with no rubric: one real plan must land | Gemini vision judge | `content-eval.yml`, manual, a Claude leg and a Gemini leg (`DUCT_EVAL_PROVIDER`, Claude by default) |
| [`tests/test_audit_eval.py`](../../backend/tests/test_audit_eval.py) | A real audit of a site you own, per candidate model | Text judge, or Gemini without an OpenRouter key | By hand, `-m live` |
| [`scripts/canvas_eval.py`](../../backend/scripts/canvas_eval.py) | The canvas agent's jobs on Solo's accounts and an invented web, by kind (`--kind goal`, `web`, `report`, `project`, `skill`). A report and a project run twice, with the answer check and without (the `in-a-project-unchecked` arm), compared paired by job. `rejudge`, `label` and `calibrate` judge a stored run again and hold the judge to a person. Gemini 3.8 Flash by default; `--provider anthropic --model claude-sonnet-5-5` runs it on Claude | Text judge, picture judge, and code checks | By hand, paid, after a change to the canvas agent's instructions, a skill or what ends in a report |
| [`scripts/arch_eval.py`](../../backend/scripts/arch_eval.py) (`make arch-eval`) | One agent against a lead with specialists, on the same jobs | Text judge, and code checks | By hand, paid: [One agent, or a team of specialists](one-agent-or-specialists.md) |
| `scripts/arch_eval.py --suite planted` | Verifier off, today's verifier and a blind one, on Solo's accounts with bad data planted (a duplicated row, bot traffic, lost ad clicks, a staging site, revenue in cents, a week cut short). Code reads each answer for the planted error and for false alarms; the judge reads only the recommendation | Code checks, and the text judge for the recommendation | By hand, paid: [the blind verifier test](2026-12-12-blind-verifier-test.md) (no verifier beat another on Sonnet 5.5, Gemini 3.8 Flash or DeepSeek V4 Flash; on DeepSeek the verifiers found errors the answer then dropped) |
| [`tests/test_eval_framework.py`](../../backend/tests/test_eval_framework.py) | Scoring logic, rubric rendering, credential resolution | None | Every PR |

Tier 1 triggers (`.github/workflows/agent-eval.yml`):

| Setting | Value |
|---|---|
| Paths | `backend/agents/**` minus `content/` and `audit/` (no case covers them yet); `service/memory.py`; `service/profile.py`; `poetry.lock`; `tests/eval/**`; `scripts/agent_eval.py`; the workflow itself |
| Same requests as the base | Skipped (`scripts/eval_fingerprint.py`) |
| `run-evals` label | Runs a draft, and a PR whose requests did not change; no other label starts a run |
| Main | Mondays 05:23 UTC, and by hand. It ran on every merge until 2026-12-17, repeating what the PR had just measured |
| Depth | PR: `--no-rerun` (on 2026-09-30 an unchanged agent came back INCONCLUSIVE at 3/6 and 4/6, so a re-run doubled the price of a noisy read); main: `-k 6` |
| Secret | `OPENROUTER_API_KEY`; without it, or with its account empty, the job says so and passes |
| Shadow | `continue-on-error` until an A/A window on unchanged main shows no false FAIL; making the check required is the owner's decision, in its own PR |

Where a failed trial's evidence is:

| Evidence | Where |
|---|---|
| Each failing trial's reasons | The step summary |
| A trial that wrote no brief | The step summary adds the last thing the agent said in chat and any file it wrote to its scratch filesystem instead |
| Every trial's brief, chat reply, tool calls, scratch files, pulls and judge card | `eval-results.jsonl`, the run's artifact |
| Provenance: the share of figures with three or more significant digits that trace to a pull | The report's Figures traced column; a metric, never a gate |
| What a good brief costs, and how sure the pass rate is (#532) | The report's Pass rate, 95% (a Wilson interval: 3/3 is 44% to 100%), Cost per pass (everything spent, failed trials included, over the passes), median tokens in and out, and Cache read (cached share of input) columns; token counts per trial in `eval-results.jsonl`. Metrics, never gates |
| What a brief's requests are made of (#532) | The report's Sent column: the system prompt, the tool definitions, what the tools returned and what was said in the thread, each as a share of the characters every model call was sent, sub-agents included (`tests/eval/meter.py`). Characters, so a pull's share of tokens is somewhat higher than shown. Solo's pulls are small (the largest is 12,000 characters, all 13 together 47,000, about one request's prompt and tool definitions), so this account cannot show what a large account's pulls cost |
| A judge verdict that leaves markers out | Asked for again, then counted as a judge outage: the trial is judged on its deterministic checks alone, never failed for it |

CLI flags and settings (`scripts/agent_eval.py`):

| Flag or setting | Default | Does |
|---|---|---|
| `--provider`, `--model` (`DUCT_EVAL_PROVIDER`, `DUCT_EVAL_MODEL`) | `openrouter`, both gate models | The agent under test; a model with no known price is refused |
| `DUCT_JUDGE_PROVIDER`, `DUCT_JUDGE_MODEL` | `openrouter`, `z-ai/glm-5.3-flash` | The text judge |
| `TEXT_JUDGE_ROUTING` | fp8 or better, hosts that take every parameter | Of 33 OpenRouter hosts, seven cannot make the verdict's tool call and five run fp4 |
| `TEXT_JUDGE_REASONING` | low | At default depth GLM thought 11 to 20k tokens per brief, ran past five minutes, and sometimes answered in prose with no verdict |
| `-k` | 3 | Trials per case |
| `--no-rerun` | off | No three more trials after INCONCLUSIVE |
| `--write-baseline` | off | Record this run in `baselines.json`, under `case@model` when the case already has another model's |
| `--no-judge` | off | Deterministic checks only |
| `--budget` (`DUCT_EVAL_BUDGET_USD`) | $0.35 | Each model's own, shared out between a batch's trials before they start, judge calls included. Another model needs more: about $1 for a Gemini 3.8 Flash run |
| `--out` | `eval-results.jsonl` | One JSON line per trial |
| `--agent`, `--case` | all | Which cases run |
| Per-case caps | $1, 40 model calls, 15 minutes (the Solo case: $0.60) | Stop a runaway trial. A case's trials run at once, each on its own thread, so a run takes about as long as its slowest trial; one that will not stop is abandoned (a stalled OpenRouter stream once held a run for three hours). The judge gets 5 minutes |

Model history:

| Date | Agent | Judge | Why |
|---|---|---|---|
| 2026-09-28 | DeepSeek V4 Pro | DeepSeek V4 Pro | First gate. A trial cost $0.03 to 0.11, a PR run of 3 to 6 trials about $0.25 |
| 2026-09-29 | | | Every push to a busy PR ran it; the CI key's credits emptied in two days |
| 2026-09-30 | DeepSeek V4 Flash, about a sixth of the cost per trial | GLM 5.3 Flash: a different family, above V4 Pro on Artificial Analysis's Intelligence Index (42 against 36) at a fifth of the price | Cost, and no judge grading its own kind. Re-grading 43 stored briefs, GLM agreed with Pro on 96% of checks; every difference was GLM failing a brief Pro had passed, and on the briefs read by hand GLM was right: Pro passed briefs that never said the tax guide fell |
| 2026-12-17 | DeepSeek V4.1 Flash (1214) and GPT-6 Luna, in place of V4 Flash | GLM 5.3 Flash | One model at each end. V4 Flash had left the index and passed the brief 78% of the time; Qwen4 35B, cheaper still, passed it 4 times in 6 |

The baseline today:

| Case | Model | Trials | Passed | Median cost | Median calls | Recorded |
|---|---|---|---|---|---|---|
| `insights/solo-organic-slip` | `deepseek/deepseek-v4.1-flash-1214` | 18 | 18 (1.0) | $0.0221 | 3.5 | 2026-12-17 |
| `insights/solo-organic-slip` | `openai/gpt-6-luna` | 18 | 17 (0.944) | $0.0062 | 5 | 2026-12-17 |
| `insights/solo-sessions-lookup` | `deepseek/deepseek-v4.1-flash-1214` | 18 | 18 (1.0) | $0.0022 | 2 | 2026-12-17 |
| `insights/solo-sessions-lookup` | `openai/gpt-6-luna` | 18 | 18 (1.0) | $0.0011 | 2 | 2026-12-17 |

Directions not yet built:

| Direction | What it adds |
|---|---|
| Tier 2 | A nightly regression set, a weekly provider matrix (the model admission list), harder capability cases, private replays |
| Trajectory checks | Grade the process from emitted events, not only the outcome: right tools called, banned ones avoided, turn and budget limits kept |
| A/B regression | Pairwise-judge old against new on a fixed topic set, order randomised, to catch drift between prompt or model changes |
| Human calibration | Hand-score a sample periodically; adjust thresholds and weights from the judge-to-human correlation |
| Multi-judge | Average independent judges on high-stakes dimensions. Naive panels amplify shared biases, so keep them independent |
| Scorecard trends | Keep scorecards where trends and regressions show, in an open-source tool chosen once there are enough to trend |

Landscape, 2025 to 2026:

| Tier | Tools | Where we sit |
|---|---|---|
| CI gating, lightweight, code-defined | Promptfoo (now part of OpenAI; strong red-teaming), DeepEval, RAGAS | Our harness |
| Platforms: tracing, human annotation, regression, dashboards | Braintrust, LangSmith, Arize Phoenix, Helicone | The recommended pairing: a light framework for CI plus a platform for annotation and trends |

Sources:

| Source | Supports |
|---|---|
| [LLM-as-a-Judge overview](https://www.emergentmind.com/topics/llm-as-a-judge-evaluations) | The pattern |
| [Justice or Prejudice? Quantifying Biases in LLM-as-a-Judge](https://llm-judge-bias.github.io/) | The bias table |
| [Position Bias in LLM-as-a-Judge (ACL 2025)](https://aclanthology.org/2025.ijcnlp-long.18/) | Position bias |
| [Self-Preference Bias in LLM-as-a-Judge](https://arxiv.org/pdf/2410.21819) | Self-preference |
| [Lost in Simulation: LLM-Simulated Users are Unreliable Proxies](https://arxiv.org/html/2601.17087) | The persona gotcha |
| [Persona-driven user simulation for evaluating conversational agents (EMNLP 2025)](https://aclanthology.org/2025.emnlp-industry.16/) | Persona judging |
| [Evaluating AI agents: lessons from Amazon](https://aws.amazon.com/blogs/machine-learning/evaluating-ai-agents-real-world-lessons-from-building-agentic-systems-at-amazon/) | Trajectory checks |
| [LLM evaluation platforms comparison (Arize)](https://arize.com/llm-evaluation-platforms-top-frameworks/) | The landscape |
