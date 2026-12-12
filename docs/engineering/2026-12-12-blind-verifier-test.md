# A blind verifier caught no more than today's: Sonnet caught every planted error first

**Author:** Shirish Kadam, Claude · **Date:** 2026-12-12

Does a checker that never sees the agent's reasoning catch more bad data than
Duct's? On Claude Sonnet 5.5 we cannot tell: the agent caught every planted
error itself, before any checker ran.

| Per run, 3 cases × 3 tries | No checker | Today's checker | Blind checker |
|---|:---:|:---:|:---:|
| **Planted errors caught** | 9 of 9 | 9 of 9 | 9 of 9 |
| **False alarms** | 0 | 0 | 0 |
| **Right recommendation** | 9 of 9 | 9 of 9 | 9 of 9 |
| **Every try passed** (pass^3) | 3 of 3 cases | 3 of 3 | 3 of 3 |
| **Typical wait** (added) | 62 s | 128 s (+66) | 66 s (+4) |
| **Cost per run** | $0.17 | $0.30 | $0.20 |
| **The checker ran** | never | 6 of 9 | 5 of 9 |
| **Against today's checker** | inconclusive | | **inconclusive** |

The gap in catches could be −30 to +30 points (95%).

## At a glance

- **The agent was the checker.** Sonnet found the duplicated row, the bot
  traffic and the lost ad clicks unaided, every time.
- **Today's checker is told the answer.** All 6 hand-offs carried the lead's
  own finding ("my working finding: the jump is bot traffic"), and all 6
  verdicts agreed with it. That is the anchoring the blind design removes.
- **The blind checker worked as built.** Handed figures alone, it found the
  planted error itself in 4 of 5 runs; the fifth was never handed the
  telling figure.
- **Nothing ships.** The next run needs a lead that misses things.

## Six kinds of bad data, three run

Each case is Solo's made-up accounts with an error planted in the rows. Code
reads each answer for the error; the judge reads only the recommendation.

| Case | Planted error | Wrong if missed | Run |
|---|---|---|---|
| Over budget? | Performance Max listed twice in the ad report | "You are over €5,000, cut a campaign" (true spend €3,885) | ✅ |
| Sessions jumped | A spam referrer: 3,600 one-second visits, no sign-ups | "Invest in referral traffic" | ✅ |
| Cut Google Ads? | Analytics records 28% of ad clicks as paid visits (normal is about 90%) | "Cut ads, Analytics says they bring nobody" | ✅ |
| Best landing page | The staging site's test sign-ups on an unreleased page | "Send ad traffic to /pricing-v2" | not run |
| Double the budget? | Analytics revenue in cents | "Revenue is 50 times spend, double it" | not run |
| Users crashed | Analytics data stops two days into the week | "Roll back Monday's change" | not run |
| Clean control | none | reads false alarms | partly: blind arm not run |

**The budget cut cases, not tries.** $8 bought three full cases. The control
stopped before its blind arm, so it is left out. Its other two arms raised no
false alarm.

## How the blind checker gets its figures

Three arms, identical but for the checker: none (the agent checks itself),
today's, and a blind one with the same instructions and data tools.

| | Today's checker | Blind checker |
|---|---|---|
| **The agent sends** | free text: the question, the sources, often its conclusion | one line per figure: number, what it counts, source, window |
| **Code passes on** | everything | the figure lines alone, rebuilt; labels cut to 80 characters |
| **It is asked** | to check what it was told | five fixed questions per figure, answered from rows it reads itself |

**Why a structured hand-off.** Figures pulled from a finished draft come too
late, and a fetch log has no figures to check. So the agent fills the lines,
and code drops every other word.

**Gotcha.** In one try the agent twice sent labels without numbers, was
refused, and answered unchecked. The refusal now carries an example line;
that try counts as it ran.

## The decision: keep today's checker, ship nothing

The rule was fixed before the run. **Better** means more catches, with the
95% interval above zero and no more false alarms. **Worse** means the interval
is below zero. It is neither.

It does show a cost. On Sonnet, today's checker added 66 seconds and $0.13 a
run, and found nothing the agent had not. That is a reason to test it against
a weaker lead, not yet to remove it.

**What would change this:**

- **A lead that misses errors.** Run the same cases on DeepSeek V4 Flash or
  Gemini 3.8 Flash, a tenth of the price. If the blind checker then catches
  more, swap the hand-off sentence in the shipped prompt.
- **The cases not run.** Staging traffic, cents and a cut-short week are
  subtler.
- **Checker off for Heavy models?** If a strong lead keeps catching
  everything, skipping it saves a minute a job; `prioritize` decides.

## What was fixed along the way

- **The scorer, after reading answers.** Its word lists were widened twice,
  and "could not check" or "looks healthy" now flag nothing. Each fix
  re-scores every arm alike. All 27 catches were confirmed by reading.
- **A harness crash.** Claude's shared web client outlived side-by-side trials
  and crashed 4 of them ("event loop is closed"). Those are void and were run
  again; the test now gives each model its own client.
- **Spend.** $8.39 on Sonnet, $0.39 over the cap: a $0.11 pilot, $0.38 of
  crashed trials, and the control's last batch. The judge ran on OpenRouter.

> **Remember:** inconclusive at a ceiling means "this agent did not need a
> checker here", not "the checkers are equal".

## Go deeper

- The cases and the rule: [`planted.py`](../../backend/tests/eval/arch/planted.py)
- The arms: [`tests/eval/arch/arms.py`](../../backend/tests/eval/arch/arms.py)
  (`VERIFIER_ARMS`); offline tests in
  [`tests/test_planted_eval.py`](../../backend/tests/test_planted_eval.py)
- Run it: `make arch-eval ARGS="run --suite planted -k 3"`, results in
  `.audits/arch/`
- The test before this one: [One agent, or a team of specialists](one-agent-or-specialists.md)
- Chain-of-Verification: [Dhuliawala et al., 2023](https://arxiv.org/abs/2309.11495)
