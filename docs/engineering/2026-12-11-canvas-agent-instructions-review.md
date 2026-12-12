# The canvas agent needs its own instructions: a small core, playbooks on demand

**Author:** Shirish Kadam, Claude · **Date:** 2026-12-11

The canvas agent is now Duct's one agent, but it still reads an analyst's
instructions with patches on top. This is what a review found, and the shape
proposed to replace them.

| Layer | Holds | Size |
|---|---|---|
| **Core**, always read | Who it is, one working loop, choosing the form of an answer, what counts as evidence, when helpers pay, the list of skills | Target 2,500 tokens. Built so far: 6,600, from 8,400 |
| **Playbooks**, read when the job needs one | Analysing data, researching the web, writing a page, planning content, writing a post, pictures, video | Under 1,200 tokens each |
| **Code**, never read | How a page looks, where the plan is shown, what pauses a run, who may publish | None |

**At a glance**

- **Three fifths of today's instructions are about one job**: analysing
  connected data and writing it up.
- **It knows two sizes of job**, a lookup and an analysis. A broad objective
  has no route.
- **Helpers were never used**: 0 of 142 runs.
- **Every vendor now advises shorter instructions.**
- **It ships in four phases**, each compared with the one before.

## Today's instructions are an analyst's, patched

Counted over the instructions as rendered and 142 saved test runs.

| Finding | Evidence |
|---|---|
| One job dominates | Fetching, checking, analysing and writing a brief take about 4,700 of 7,800 tokens |
| The same rule is said two or three times | Reading the goal, when to ask and what the last message says |
| Two rules contradict | One says to remember conclusions; another says Duct files those |
| Some lines are stale, and most are prohibitions | One names a plan tool that was removed; 38 "never" and 15 "do not" |
| A job with several parts has no plan | Planning was switched off when it cost 36 of 198 seconds; nothing lighter replaced it |
| Helpers are hidden | They load on request, and the agent never asked |
| Pages are plain, not gaudy | 33 of 33: no chart, no dark mode, no phone layout, and no instruction on how a page looks |

## Builders of agents now agree on a short list

Read on 2026-12-11: five open agents (OpenCode, pi, Hermes, Codex, Gemini
CLI) and the guides of Anthropic, OpenAI and Google.
Where three or more agree:

| Rule | What it replaces in ours |
|---|---|
| Plan only work with three or more steps, as two to five outcomes, and keep one in progress | No plan at all |
| Look up what can be looked up; ask only what the person alone knows | Two overlapping rules |
| Never end a turn on a plan or an offer when the next step is allowed | Not said |
| "Done" needs evidence the reader can see | A checker for data only |
| A helper starts blank, so its brief carries the goal, what to return and where to look; its report is its own account, to be checked | "The question, the window and what to return" |
| Research goes broad, then narrow, and stops when another search would change nothing | Honesty rules, no method |
| Give the look as fixed values, not adjectives | Nothing |

They disagree on planning before every action and on a standing second
checker. Both stay questions for our own test, on the small models Duct runs.

## One loop serves a narrow job and a broad one

1. **Size it**: an answer, one thing made, or a project with several outcomes.
2. **Say the goal and what done means**, with the first actions, as today.
3. **For a project, lay out two to five outcomes** in that same message.
4. **Do the work**: independent steps together, helpers for wide reading, a
   playbook when the job has one.
5. **Check before claiming.** A claim is measured, published, told,
   remembered or reasoned, and what a decision rests on gets a second source.
6. **Choose the form**: a line, a table, a report, a page, or what a skill makes.
7. **Finish** with the answer, what is checked, what is not and what is left.

## Four phases, each measured before the next

| Phase | What changes | Measured by |
|---|---|---|
| 1, built | Instructions written for the canvas alone: 8,400 tokens to 6,600, with the route, the check and helpers added | The existing canvas jobs, before and after: pass rate, time, cost |
| 2, half built | The route rides in the goal message and helpers are on from the start. Still to do: helpers that can write a draft | The broad job above, and a planted wrong claim |
| 3 | A web research playbook, and the data analysis method moved into one | The web jobs and the goal jobs |
| 4 | Pages styled by Duct, not by the model: one stylesheet with a dark and a phone layout | Screenshots at three widths |

> **Rule:** the insights chat and every unattended run keep their
> instructions to the byte. A scheduled brief fell from about 73% to 1 in 6
> when a chat's wording reached it.

## The test is one broad job, never written into the instructions

"Help me improve my site" is the job to pass, with a simulated customer as
the person.

1. Read the analytics and set aside data that cannot be trusted.
2. Find the pages and search terms worth the effort.
3. Show it as a report and propose steps.
4. On a yes, write the posts in parallel for review.

The agent is told how to work, never this job.

## Go deeper

- [The agent rulebook](agent-engineering.md) and
  [the harnesses we learn from](agent-harness-references.md).
- [The instructions as rendered](agent-prompts.md), and the
  [canvas plan](2026-12-05-canvas-plan.md).
- Anthropic's [prompting best practices](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices)
  and [multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system);
  OpenAI's [prompt guidance](https://developers.openai.com/api/docs/guides/prompt-guidance);
  Google's [prompting strategies](https://ai.google.dev/gemini-api/docs/prompting-strategies).
