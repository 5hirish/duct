# A blind verifier never beat today's, on three models

**Author:** Shirish Kadam, Claude · **Date:** 2026-12-12

Does a checker that never sees the agent's reasoning catch more bad data than
Duct's? Not on Sonnet 5.5, Gemini 3.8 Flash or DeepSeek V4 Flash. On the
weakest lead it did slightly worse. Holding the lead to its checker's findings
made it worse still.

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
- **Nothing ships.** Holding the lead to the checker caught 16 of 30 against
  27 of 30 without it. That rerun also shows how noisy 3 trials are.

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

The budget cut cases, not tries: Sonnet ran three, Gemini one.

## How the blind checker gets its figures

Three arms, identical but for the checker: none (the agent checks itself),
today's, and a blind one with the same instructions and data tools.

| | Today's checker | Blind checker |
|---|---|---|
| **The agent sends** | free text: the question, the sources, often its conclusion | one line per figure: number, what it counts, source, window |
| **Code passes on** | everything | the figure lines alone; labels cut to 80 characters |
| **It is asked** | to check what it was told | five fixed questions per figure, answered from rows it reads itself |

## The decision: keep today's checker, drop the blind hand-off

The rule was fixed before the run. **Better** means more catches, with the
95% interval above zero and no more false alarms; **worse** means the
interval is below zero. The blind checker is neither, on any model, so the
shipped hand-off stays.

Blindness cost once. Without the question, the blind checker read €799 per
sign-up as attribution all three times; today's flagged it every time.

**What would change this:**

- **Gemini on the other six cases.** One case says little.
- **Checker off for Heavy models?** Sonnet caught everything alone; skipping
  the checker there saves a minute a job.

## Holding the answer to the checker made it worse

Next, code held the lead to the checker. The checker wrote each error on a
`Wrong:` line; an answer that still stated that figure went back once. DeepSeek
ran it beside today's checker: 7 cases, 5 trials each, $0.70.

| | Without | With the hold |
|---|---|---|
| Planted errors caught | **27/30** | 16/30 |
| Right recommendation | 29/35 | 26/35 |

Worse by the rule: −37 points, interval −55 to −14. Catches fell on six of
seven cases. The likely cost is the checker's wording: asked for `Wrong:`
lines, it wrote less of what the lead used.

Not shipped; the patch is in `.audits/arch/held-verifier-findings.patch`. The
miss is the checker's: it argued the duplicate away and never calls a short
week wrong.

## What was fixed along the way

- **The scorer.** Word lists were widened after reading answers; "the
  duplicate is cosmetic" counts for nothing. Every fix re-scores all arms.
- **A harness crash.** 4 void trials were run again; each model now has its
  own client.
- **Spend.** $8.39 on Sonnet, $2.23 on Gemini and DeepSeek, $0.70 on the hold.

> **Remember:** neither a blind checker nor a hold on the lead helped. What
> misses is the checker itself.

## Go deeper

- The cases and the rule: [`planted.py`](../../backend/tests/eval/arch/planted.py)
- The arms: [`tests/eval/arch/arms.py`](../../backend/tests/eval/arch/arms.py)
  (`VERIFIER_ARMS`); offline tests in
  [`tests/test_planted_eval.py`](../../backend/tests/test_planted_eval.py)
- Run it: `make arch-eval ARGS="run --suite planted -k 3"`, results in
  `.audits/arch/`
- The test before this one: [One agent, or a team of specialists](one-agent-or-specialists.md)
- Chain-of-Verification: [Dhuliawala et al., 2023](https://arxiv.org/abs/2309.11495)
