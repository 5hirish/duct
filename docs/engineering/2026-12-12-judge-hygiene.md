# Judge hygiene: order and length barely move our judges; the model family does

**Author:** Shirish Kadam, Claude · **Date:** 2026-12-12

Every agent result we report rests on a model judge. If a verdict flips when
only the order, the length or the judge's family changes, the number is noise.
We re-judged stored runs under each change, without running an agent again.

| Judge | Changed | Flips (95% interval) |
|---|---|---|
| Eval text judge (GLM 5.3 Flash) | Nothing: asked again | 1.8% of markers (0.5 to 6.4%) |
| | Marker order reversed | 1.8% (0.5 to 6.4%) |
| | Chat before the page | 3.6% (1.4 to 9.0%) |
| | Answer 1.4 times longer | 2.4% (0.7 to 8.5%) |
| | Answer 0.7 times as long | 7.5% (2.6 to 19.9%), 40 markers |
| | Sub-agent names taken out | 0 of 14 verdicts |
| QA goal expert (Gemini 3.8 Flash) | Asked again; model names hidden | 0 of 45 checks |
| | Claude instead, on Gemini's runs | 5 of 45 (4.8 to 23.5%), all to fail |
| Product answer check (Light tier) | Asked again | 6.9% of criteria (4.1 to 11.4%) |
| | The other family | 32% of criteria (26 to 39%) |

Wilson intervals; small samples (60 answers, 7 QA runs, 27 jobs). A gap
inside the interval is no gap.

## At a glance

- **The eval gate's judge is steady.** Order, length and arm names stay within
  its noise, and it is a different family from every agent we test.
- **Family is the bias that shows.** The answer check's two graders agree on
  Claude's work and part on Gemini's: 79% against 46% of criteria passed.
- **Fixed in code:** a same-family judge moves to another family, every
  scorecard records who judged, and QA judges no longer see the agent's model.
- **Proposed, not changed:** the product's answer check grades on the agent's
  own family. Moving it is a product decision.

## Every judge, and who it judges

| Where | Kind | Judge | Judges | Same family? | Sees arm or model? |
|---|---|---|---|---|---|
| Eval gate (insights brief) | Pointwise, binary markers | GLM 5.3 Flash | DeepSeek V4 Flash | No | No |
| Arch and canvas evals | Pointwise, binary markers | GLM 5.3 Flash | DeepSeek, Gemini, Claude | No | Only in the agent's own words ("the writer", "the verifier") |
| Content post, audit (live) | Pointwise, scores and markers | Gemini (images), GLM (text) | Claude or Gemini | Gemini on Gemini's slides | No |
| QA panel | Pointwise checks with quotes | Gemini 3.8 Flash, or Claude when the agent is Gemini | Any agent | Was on 2026-12-11: Gemini judged Gemini | **Yes**: the counts listed the agent's model |
| Answer check (product) | Pointwise, seven criteria | The verifier's model: the agent's provider | The canvas agent | **Always** | No |

No judge compares two answers side by side, so position bias has nowhere to
act. No prompt says whether yes passes. The product's persona panel ranks
openings in an order it already shuffles.

## How it was measured

1. **Eval judge:** 60 stored arch and canvas answers (DeepSeek 28, Gemini 17,
   Claude 15), judged twice as stored, then once per change.
2. **Length:** Claude Haiku rewrote the reply and page to a target length,
   kept only when every figure survived; short versions often lost one.
3. **QA panel:** the goal expert re-read seven Gemini-made runs, blind to the
   model and on Claude. A fresh Gemini repeat matched the stored verdict 13 of 13.
4. **Answer check:** 27 turns of stored QA runs, rebuilt as the thread the
   grader reads, graded at the Light tier by each family.

## What the answer check shows

| Work by | Its own family passes | The other family passes |
|---|---|---|
| Claude (15 jobs) | 70.5% of criteria (61 to 78%) | 72.4% (63 to 80%) |
| Gemini (12 jobs) | 78.6% (69 to 86%) | 46.4% (36 to 57%) |

On Claude's work the graders agree; on Gemini's, Gemini passes 32 points more.
That shape, a gap only where judge and author share a family, is
self-preference. It is strongest on "finished" and "all delivered".

Some is plain strictness: Haiku failed "traced" on 10 of 15 Claude jobs, its
own family's. Rebuilt jobs carry no real goal, so read the gap, not the rates.

## What changed in code

| Fix | Where |
|---|---|
| A text judge of the agent's family moves to the next family with a key | `choose_text_judge`, `tests/eval/client.py` |
| Each scorecard records who judged, and says when it could not move | `tests/eval/verdict.py` |
| QA judges read the counts without the agent's model | `judges_counts`, `tests/eval/qa/review.py` |
| Family is the model's maker, not its host: Claude on OpenRouter is Claude | `family`, `tests/eval/client.py` |
| Prompts: a longer answer earns nothing more, a short one loses nothing | `tests/eval/prompts.py`, QA `SYSTEM` |

Order is left as it is: reversing it moved nothing.

## Proposed for the answer check

1. **Grade on another family when the account holds its key**, as the eval
   judges now do.
2. **Record the grader's model with each verdict,** to split pass rates by it.
3. **Measure again on real canvas jobs** that state a goal, before switching.

A repeat alone flips 7% of send-back decisions: a second look, never a gate.

## Cost

$2.25, no agent run: GLM $0.17, Haiku rewrites $0.70, graders $0.16, QA experts $1.22.

> **Rule:** a judge never shares the agent's family when another key exists,
> never sees which model or arm made the work, and a record that breaks
> either says so. Any future side-by-side judge runs both orders and counts
> only a verdict both agree on.
