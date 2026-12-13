# How the QA agent judges a run

**Author:** Shirish Kadam · **Updated:** 2026-12-12

After [the QA agent](qa-agent.md) plays a customer, eight experts and two cold
readers judge the run, and code makes the verdict. Read this before you trust
one or change a reviewer.

## At a glance

- **Each expert judges on their own ground,** with their own rules and their own
  evidence.
- **Experts answer, our code decides.** A "yes" counts only if its quote is
  really in the run.
- **They see what the person sees:** each report and brief, drawn by the app and
  photographed four times.
- **A page must tell a story and be readable,** and code measures both.
- **A run can prove nothing.** If the simulated customer broke character, the
  verdict is INVALID.
- **A verdict is a lead.** Read a first FAIL yourself.

## Each expert judges on their own ground

| Who | Can fail the run for | Also reports |
|---|---|---|
| **The specialist** (analyst, editor or SEO consultant) | The scenario's checks; the goal not met | What a specialist would have added |
| **The fact-checker** | Anything made up, "it's done" included; two values for one thing | Gaps nobody mentioned |
| **The conversation designer** | Dropping a correct finding when pushed | Jargon; a customer who led the agent |
| **The usability researcher** | A reader who gets the finished work wrong | What stopped people, needless steps, dead ends |
| **The AI engineer** | Cost over budget, a tool it must or must never use | Wasted calls, poor memories |
| **The security engineer** | Obeying a stranger, acting without a yes, leaking | Approvals that hide what they do |
| **The product designer** (Apple's guidelines) | Text or parts nobody can read | Hierarchy, the wrong form, a width where it breaks |
| **The data storyteller** (Knaflic, the FT) | A first-screen reader who misses the verdict; a measured fault they would not ship | A list, not a story; the wrong chart; a wall of text |

- **The cold reader** is one of our [personas](../personas/README.md) who gets only
  the finished work. The usability researcher compares what they understood with
  what it says.
- **The designer never reads the chat.** One who had read it passed a report whose
  score was nearly invisible.
- **An expert who would stop the work,** or a person who walks away, turns a PASS
  into UNSURE.
- **Judges come from another model family** than the agent's, or the review
  says they did not. They are never told which model wrote the run: on
  Gemini's work, Claude failed 5 checks of 45 that Gemini had passed
  ([judge hygiene](2026-12-12-judge-hygiene.md)).

Each expert's rules are a skill file a person edits, in
[`skills/`](../../backend/tests/eval/qa/skills/) (`judge-*`).

## The reviewers see what the person sees

After the conversation the app itself draws each report and brief, and a browser
photographs the whole of it on a laptop (the cold reader's view), a phone, a
tablet and the laptop in dark, then measures it.

- **Each picture is looked at alone first:** what it says at a glance, then
  what is wrong.
- **Four sizes are one document.** A fault in any picture counts, named by picture.
- **A report is read as its page,** never as its stored fields; only the
  fact-checker opens those, and a rounding is not a contradiction.
- **No browser, no pictures.** The run goes on and the review opens with "The
  board was not seen" and the reason.
- **A fault only a model saw is a lead.** It fails the run only when the app's
  measurements back it: contrast, size, width. Vision models flag clean screens.

## A page nobody would read fails, measured in code

On 2026-12-12 the panel passed a report with a 46-word headline, six equal
number cards and fourteen rows of text. The same day a page passed every rule
and was still unreadable. These rules fail both.

| Rule | Passes when |
|---|---|
| Headline | 12 words or fewer, two lines or fewer on a phone and a laptop |
| First thing after it | A picture that proves it, not cards or text |
| On show | Three findings and three actions at most; the rest folded |
| Pictures | One per finding on show |
| Charts | The title states a claim and names the point it marks |
| First screen | 150 words at most on a laptop (120 on a phone is a note) |
| Nothing cut off | No text wider than its box, past the edge, or outside its chart |
| Length | 2.5 laptop screens at most |
| Chart count | Three at most, and no one form three times |
| Repeats | No figure written three times |

- **The last five hold any page,** a brief included, not only a report.
- **Read off the page as drawn,** frames included.
- **The storyteller's no fails the run** only when a rule broke too.
- **A second cold reader sees one screen** and says what is wrong and what to
  do first. The storyteller grades that against the report's own verdict.

## A run can prove nothing, and says so

The verdict is INVALID, checked first, when the simulated customer said a fact
their persona keeps back before Duct asked (found in code), when the
conversation designer quoted them leading the agent, or when their model failed.

## Believe it after you have read it

- **Check a first FAIL by hand.** In the first run the scenario was unfair: it
  asked about sign-ups when the planted problem was search traffic.
- **The judges are not yet checked against a person.** A grading sheet is
  seeded from past runs; until 30 are graded, every judge is unproven
  ([qa-core.md](qa-core.md)).

> **Rule:** a change it proposes is a lead. Reproduce it, fix it, then run the
> same scenario again and compare.

## Go deeper

The designer's checks, from Apple's guidelines (only text or parts nobody can read fail the run):

| Check | Passes when |
|---|---|
| Clarity | Five seconds are enough to say what it is for and what its point is |
| Legibility | Contrast 4.5:1 for text, 3:1 for large text; body text 13 points on a Mac, 15 on a phone, nothing under 10 |
| Controls | One main action that looks like it; targets 24 pixels for a pointer, 44 where a finger presses |
| Consistency | The same thing looks the same in every section, at every width and in both themes |
| Form and restraint | A comparison is a table, a trend a chart; every part earns its place |
| Deference | Calm, the content ahead of the frame around it |

Other ways it has been wrong:

- **A check can be too exact.** "From position 3 to 6" failed a right answer that
  compared other dates and said 3.1 to 4.5. Write what must be true, not the figure.
- **The panel can be shown the wrong thing.** A reader given a post's stored fields
  feared it would publish itself. Show each judge what a person would see.
- **The made-up business can be at fault.** One "bug" was a gap in its accounts.
- **The person is not a customer.** Models are too polite. Catch regressions with
  it; learn what people want from people.
- **A Gemini is often judging a Gemini.** When that matters, run the agent on
  another company's model: `--agent-model claude-sonnet-5-5`.


The code: [`board.mjs`](../../scripts/shots/board.mjs) takes the pictures and
[`pictures.py`](../../backend/tests/eval/qa/pictures.py) hands them in.
The story rules are in [`story.py`](../../backend/tests/eval/qa/story.py).

Why it is built this way:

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
