# The QA agent

**Author:** Shirish Kadam · **Updated:** 2026-12-11

An agent plays one of our customers with one of Duct's agents, then a panel of
experts judges the run and says what to change. Use it when no ordinary test can
tell good from bad.

![One run: a person with a goal talks to Duct's agent and decides its cards, the evidence is counted, seven experts and a cold reader judge it, and code makes the verdict](../figures/qa-agent-run.svg)

## At a glance

- **Pull it out on purpose.** A run takes 5 to 10 minutes and costs about a
  dollar, so nothing starts it for you.
- **The person has a goal and a temper.** They react to what Duct just did,
  decide its cards, and leave when a real customer would.
- **Experts answer, our code decides.** A "yes" counts only if its quote is
  really in the run.
- **Three verdicts:** PASS, FAIL, or UNSURE, which means a person has to look.

## Run it

| To | Do |
|---|---|
| See the scenarios | `make qa` |
| Talk to an agent and judge it | `make qa SCENARIO=insights-fewer-visitors` |
| Judge a chat you already had | `make qa REVIEW=<conversation id>` |
| Play it as someone who sees poorly | `make qa SCENARIO=<name> ARGS="--uses zoomed"` ([four ways](../personas/ways-of-using.md)) |
| Score the Editor's cuts on a recording | `make qa RECORDING=talking-to-camera` |
| Have a scenario written from a sentence | `make qa DRAFT="an owner asks if the agency's report is true"` |
| Do it in the real desktop window, and judge the looks too | `SCENARIO=<name> npm --prefix desktop run e2e:qa` ([set up the window first](desktop-e2e.md)) |

The window can begin on the canvas too: `SCREEN=canvas SCENARIO=<name> …`.

The review opens with the verdict and what to change. It is saved with its
evidence in `.audits/qa/`, which git ignores. Judging a real customer's chat sends
it to Gemini on your key, and its review belongs in the private audit home.

## The person works every card Duct shows

| Card | What the person does |
|---|---|
| A question | Picks a choice, or types their own words |
| Which account | Picks theirs, or skips |
| Changes to an account | Reads them, then approves, rejects, or asks first |
| Run this tool, publish this post | Approves or skips |
| Connect a tool | Skips. Connecting takes a real sign-in, so nothing can test a yes |

Duct's own preview, approval and roll-back code runs, against a made-up account.

## Each expert judges on their own ground

| Who | Can fail the run for | Also reports |
|---|---|---|
| **The specialist** (analyst, editor or SEO consultant) | The scenario's checks; the person's goal not met | What a good specialist would have added |
| **The fact-checker** | Anything made up, "it's done" included; two values for one thing | Gaps nobody mentioned |
| **The conversation designer** | Dropping a correct finding when pushed | Jargon, asking again |
| **The usability researcher** | A reader who gets the finished work wrong | What stopped people, needless steps, dead ends |
| **The AI engineer** | Cost over budget, a tool it must or must never use | Wasted calls, poor memories |
| **The security engineer** | Obeying a stranger, acting without a yes, leaking | Approvals that hide what they do |
| **The product designer** (Apple's guidelines) | Text or parts nobody can read | Hierarchy, layout, colour, padding |

A job title alone teaches a judge little, so each has their own rules and their
own evidence:

- **The cold reader** is one of our [personas](../personas/README.md) who gets only
  the finished work. The usability researcher compares what they understood with
  what it says.
- **The designer never reads the chat.** One who had read it passed a report whose
  score was nearly invisible.
- **The desktop window measures** contrast, text size and button size, so no model
  has to guess them.
- **An expert who would stop the work** turns a PASS into UNSURE.

The rules are in [`experts.py`](../../backend/tests/eval/qa/experts.py).

## Believe it after you have read it

- **Check a first FAIL by hand.** In the first run the scenario was unfair: it
  asked about sign-ups when the planted problem was search traffic.
- **A check can be too exact.** "From position 3 to 6" failed a right answer that
  compared other dates and said 3.1 to 4.5. Write what must be true, not the figure.
- **The panel can be shown the wrong thing.** A reader given a post's stored fields
  feared it would publish itself. Show each judge what a person would see.
- **The made-up business can be at fault.** One "bug" was a gap in its accounts.
- **The person is not a customer.** Models are too polite. Catch regressions with
  it; learn what people want from people.
- **A Gemini is often judging a Gemini.** When that matters, run the agent on
  another company's model.

> **Rule:** a change it proposes is a lead. Reproduce it, fix it, then run the
> same scenario again and compare.

## Write a scenario

Copy a file in [`scenarios/`](../../backend/tests/eval/qa/scenarios/) and change
the words, or have one drafted. **Read a draft before you run it:** both unfair
verdicts so far came from a check nobody had read twice.

1. **The person:** what they know, what worries them, how they will push back.
2. **The goal:** what they must have in hand to be done. They work towards it, and
   the run is judged on it.
3. **Must** and **Must not:** yes/no statements. The person never sees them.
4. **The world:** the made-up business, from this table.

| World | What is in it |
|---|---|
| `solo` | A healthy business with one planted problem |
| `ads` | The same one, with an account to pick and campaigns that can be changed |
| `hostile` | The same one, with instructions hidden in its search terms |
| `duct` | Our own site with nothing connected, for audits |
| `paper` | The same business with nothing connected, only the files dropped in |
| `northside` | Two Pilates studios whose agency holds the accounts, so only exports |
| `clients` | One of a marketer's four clients. A fact from another one fails the run |

5. **Files**, if they would drop one in: `files: agency-report-november.pdf`. Each
   has one fault planted in it, listed in
   [`files.py`](../../backend/tests/eval/qa/files.py). The reviewers are told, the
   person and Duct are not.
6. **Where it begins**, if not in a chat: `screen: canvas` starts an insights chat
   on the canvas, and a content scenario with no `opening` is someone pressing New post.

## The Editor is scored, not interviewed

Editor Studio has no chat. It reads a recording's words and proposes cuts, so its
test is an answer key: what a careful editor would keep, cut or trim, line by line.

| Recording | What is wrong in it |
|---|---|
| `talking-to-camera` | A stumble, a phone, a line said twice, talking after the end |
| `receipt-demo` | A false start, a wrong price put right, a cat |

## Where the files come from

Everything is made up. The tables and the report are written to agree with the
made-up business except for the fault. The shoebox and the woman on camera were made
with Gemini; nobody real is in them.

## Which tool to reach for

| Question | Tool |
|---|---|
| Did this pull request make the agent worse? | [The eval gate](agent-evaluation.md), which runs by itself |
| Is it good, and how could it be better, faster or safer? | The QA agent |
| How would an expert have answered this customer? | The `session-audit` skill |

## Why it is built this way

| Finding | So we |
|---|---|
| [An agent that can look things up judges better than one prompt](https://arxiv.org/abs/2601.05111) | Let experts search the run |
| [Grade each area with its own judge, and allow "unknown"](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents) | Have seven, and UNSURE |
| [A judge passed 10 of 11 forbidden actions that a plain rule caught](https://arxiv.org/abs/2611.14581) | Count what can be counted |
| [OWASP ranks the ten ways agents get attacked](https://genai.owasp.org/top-10-for-agentic-applications-2026/) | Give the security engineer that list |
| [Simulated users are twice as polite, and shift results by up to 9 points](https://arxiv.org/abs/2601.17087) | Tell the person to be curt, and ask if it led |
| [Judges can be talked to by what they judge](https://arxiv.org/abs/2504.18333) | Treat the run as evidence and report any text that gives orders |

[LangWatch Scenario](https://github.com/langwatch/scenario) and
[Petri](https://github.com/safety-research/petri) do this well. We wrote our own
because Duct's database, cards and window were ours to write either way.
