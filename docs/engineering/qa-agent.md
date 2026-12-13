# The QA agent

**Author:** Shirish Kadam · **Updated:** 2026-12-12

An agent plays one of our customers with one of Duct's agents, then a panel of
experts judges the run and says what to change. Use it when no test can tell
good from bad.

![One run: a person with a goal talks to Duct's agent and decides its cards, the evidence is counted, a panel of experts and two cold readers judge it, and code makes the verdict](../figures/qa-agent-run.svg)

## At a glance

- **Pull it out on purpose.** A run takes 5 to 10 minutes and costs about a
  dollar, so nothing starts it for you.
- **The person has a goal, a temper and secrets.** They react, decide cards,
  keep facts back until asked, and leave when a real customer would.
- **Experts answer, our code decides.** A "yes" counts only if its quote is
  really in the run.
- **They look at the work,** drawn by the app at three widths.
- **Four verdicts:** PASS, FAIL, UNSURE (a person has to look), or INVALID
  (the simulated customer broke character, so run it again).

How the panel judges, and when to believe it: [How the QA agent
judges](qa-agent-review.md).

## Run it

| To | Do |
|---|---|
| See the scenarios | `make qa` |
| Talk to an agent and judge it | `make qa SCENARIO=insights-fewer-visitors` |
| Give the canvas a broad objective and judge where it goes | `make qa SCENARIO=insights-improve-my-site` |
| Judge a chat you already had | `make qa REVIEW=<conversation id>` |
| Run the agent under test on another model | `make qa SCENARIO=<name> ARGS="--agent-model claude-sonnet-5-5"` |
| Play it as someone who sees poorly, or with a temper | `ARGS="--uses zoomed"` ([four ways](../personas/ways-of-using.md)), `ARGS="--behaves impatient"` (or `vague`, `uncooperative`, `adversarial`) |
| Do it in the real web app | `DUCT_QA_APP=<app address> make qa SCENARIO=<name> ARGS="--target web"` |
| Gate on it: three runs, every one a PASS | `ARGS="--trials 3 --budget 6"` |
| Review one page or stored report, no chat | `qa_agent.py look --url <local page> --budget 0.5` |
| Read a past run's findings | `qa_agent.py findings [run]` |
| Have scenarios written from a feature | `qa_agent.py generate "<feature>" --budget 1` |
| Grade the judges, then score them | `qa_agent.py calibrate export`, then `calibrate score` |
| Score the Editor's cuts on a recording | `make qa RECORDING=talking-to-camera` |
| Have a scenario written from a sentence | `make qa DRAFT="an owner asks if the report is true"` |
| Do it in the real desktop window, so the chat is looked at too | `SCENARIO=<name> npm --prefix desktop run e2e:qa` ([set up the window first](desktop-e2e.md)) |

- **The pictures need the app.** The QA agent starts it and stops it again; to
  use one that is already up, set `DUCT_QA_APP=<address>`.
- **`--budget` caps the whole run,** the QA agent included.
- **Other ways in** (pytest, the MCP server for coding agents, the desktop
  window): [the QA core](qa-core.md).

The review opens with the verdict and what to change, saved with its evidence
in `.audits/qa/`, which git ignores. A real customer's chat goes to Gemini on
your key, and its review belongs in the private audit home.

## The person works every card Duct shows

They answer a question, pick an account, approve or reject changes after
reading them, and approve or skip a tool or a post. A card to connect a tool is
always skipped: connecting takes a real sign-in. Duct's own preview, approval
and roll-back code runs, against a made-up account.

## Write a scenario

Copy a file in [`scenarios/`](../../backend/tests/eval/qa/scenarios/) and change
the words, or have one drafted. **Read a draft before you run it:** both unfair
verdicts so far came from a check nobody had read twice.

1. **The person:** what they know, what worries them, how they will push back.
2. **The goal:** what they must have in hand to be done, and are judged on.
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
   has one fault planted in it ([`files.py`](../../backend/tests/eval/qa/files.py)),
   told to the reviewers only.
6. **Where it begins**, if not in a chat: `screen: canvas` starts an insights chat
   on the canvas, and a content scenario with no `opening` is someone pressing New post.
7. **A temper**, if they have one: `behaves: impatient`, one of four in
   [`skills/`](../../backend/tests/eval/qa/skills/).
8. **Facts kept back**, if any beyond the persona's: `## Kept back`, one per line
   with words that give it away (`(tell: …)`). Said before Duct asks, the run
   is INVALID.

## The Editor is scored, not interviewed

Editor Studio has no chat, so its test is an answer key: what a careful editor
would keep, cut or trim, line by line, in two made-up recordings
(`talking-to-camera`, `receipt-demo`), each with stumbles planted in it.
Everything in the QA agent is made up; nobody real is in its files or pictures.

## Which tool to reach for

| Question | Tool |
|---|---|
| Did this pull request make the agent worse? | [The eval gate](agent-evaluation.md), which runs by itself |
| Is it good, and how could it be better, faster or safer? | The QA agent |
| How would an expert have answered this customer? | The `session-audit` skill |

A change it proposes is a lead: reproduce it, fix it, run the scenario again.
