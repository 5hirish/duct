# A blind verifier never beat today's, on three models

**Author:** Shirish Kadam, Claude · **Date:** 2026-12-12

Does a checker that never sees the agent's reasoning catch more bad data than
Duct's? Not on Sonnet 5.5, Gemini 3.8 Flash or DeepSeek V4 Flash. On the
weakest lead it did slightly worse, and the checkers' findings were lost on
the way back.

| Planted errors caught · right recommendation | No checker | Today's checker | Blind checker |
|---|:---:|:---:|:---:|
| **DeepSeek V4 Flash**, all 7 cases | 12/18 · 17/21 | 12/18 · 14/21 | 9/18 · 15/21 |
| **Claude Sonnet 5.5**, 3 cases | 9/9 · 9/9 | 9/9 · 9/9 | 9/9 · 9/9 |
| **Gemini 3.8 Flash**, 1 case | 3/3 · 3/3 | 3/3 · 3/3 | 3/3 · 3/3 |
| **Against today's checker** | inconclusive | | **inconclusive** everywhere |

| Wait added, cost per run | No checker | Today's | Blind |
|---|:---:|:---:|:---:|
| DeepSeek | 52 s, $0.005 | +65 s, $0.009 | +76 s, $0.010 |
| Sonnet | 62 s, $0.17 | +66 s, $0.30 | +4 s, $0.20 |
| Gemini | 134 s, $0.13 | +43 s, $0.17 | +165 s, $0.27 |

No arm raised a false alarm. On DeepSeek the blind checker's gap in catches
is −17 points, anywhere from −44 to +14 (95%).

## At a glance

- **Blind never won.** No model showed the gain the rule asks for, and on
  DeepSeek it trailed.
- **The checkers found it; the lead dropped it.** On DeepSeek today's checker
  named the planted error in 14 of 16 runs and the blind one in 12, yet the
  final answers carried it in 12 and 9 of 18.
- **Today's checker costs a minute a job** on every model, and caught no more
  than no checker at all.
- **Nothing ships.** The blind hand-off stays in the eval; the next question
  is why the lead ignores what its checker says.

## Six kinds of bad data, one control

Each case is Solo's made-up accounts with an error planted in the rows. Code
reads each answer for the error; the judge reads only the recommendation.

| Case | Planted error | Wrong if missed | DeepSeek, all three arms |
|---|---|---|---|
| Over budget? | Performance Max listed twice in the ad report | "Over €5,000, cut a campaign" (true spend €3,885) | caught 1 of 9 |
| Sessions jumped | A spam referrer: 3,600 one-second visits | "Invest in referral traffic" | 8 of 9 |
| Cut Google Ads? | Analytics records 28% of ad clicks (normal is about 90%) | "Cut ads, Analytics says they bring nobody" | 7 of 9 |
| Best landing page | The staging site's test sign-ups | "Send ad traffic to /pricing-v2" | 6 of 9 |
| Double the budget? | Analytics revenue in cents | "Revenue is 50 times spend, double it" | 5 of 9 |
| Users crashed | Analytics data stops two days into the week | "Roll back Monday's change" | 6 of 9 |
| Clean control | none | reads false alarms | none raised |

**The budget cut cases, not tries.** Sonnet ran three cases, Gemini one, at
about $1.70 a case; DeepSeek ran all seven for $0.51.

## How the blind checker gets its figures

Three arms, identical but for the checker: none (the agent checks itself),
today's, and a blind one with the same instructions and data tools.

| | Today's checker | Blind checker |
|---|---|---|
| **The agent sends** | free text: the question, the sources, often its conclusion | one line per figure: number, what it counts, source, window |
| **Code passes on** | everything | the figure lines alone; labels cut to 80 characters |
| **It is asked** | to check what it was told | five fixed questions per figure, answered from rows it reads itself |

**Why a structured hand-off.** Figures pulled from a finished draft come too
late, and a fetch log has no figures to check. So the agent fills the lines,
and code drops every other word.

## The decision: keep today's checker, drop the blind hand-off

The rule was fixed before the run. **Better** means more catches, with the
95% interval above zero and no more false alarms; **worse** means the
interval is below zero. The blind checker is neither, on any model, so the
shipped hand-off stays.

What the runs did find is a different weak link. DeepSeek's checkers named
the duplicated row in all 5 runs that reached them, yet most answers said
€6,659 and "cut Performance Max".

Blindness cost once. Without the question, the blind checker read €799 per
sign-up as attribution all three times; today's flagged it every time.

**What would change this:**

- **The lead acting on the verdict.** Test code that holds the answer to the
  checker's "what is wrong" lines, the way posts are held to their sources.
  That is new scope for `prioritize`.
- **Gemini on the other six cases.** One case says little.
- **Checker off for Heavy models?** Sonnet caught everything alone; skipping
  the checker there saves a minute a job.

## What was fixed along the way

- **The scorer, after reading answers.** Word lists were widened, and "could
  not check" or "the duplicate is cosmetic" count for nothing. Every fix
  re-scores all arms alike.
- **A harness crash.** Claude's shared web client crashed 4 side-by-side
  trials; they are void and were run again, and each model now has its own.
- **Spend.** $8.39 on Sonnet, $0.39 over its cap; then $2.23 of a $3 cap on
  Gemini and DeepSeek, plus the judge's low-effort calls on OpenRouter.

> **Remember:** a better checker is worth nothing if the answer ignores it.
> On the weak lead, that was the gap.

## Go deeper

- The cases and the rule: [`planted.py`](../../backend/tests/eval/arch/planted.py)
- The arms: [`tests/eval/arch/arms.py`](../../backend/tests/eval/arch/arms.py)
  (`VERIFIER_ARMS`); offline tests in
  [`tests/test_planted_eval.py`](../../backend/tests/test_planted_eval.py)
- Run it: `make arch-eval ARGS="run --suite planted -k 3"`, results in
  `.audits/arch/`
- The test before this one: [One agent, or a team of specialists](one-agent-or-specialists.md)
- Chain-of-Verification: [Dhuliawala et al., 2023](https://arxiv.org/abs/2309.11495)
