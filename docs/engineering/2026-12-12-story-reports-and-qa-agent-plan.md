# Reports that tell a story, and a QA agent that can tell

**Author:** Shirish Kadam, Claude · **Date:** 2026-12-12 · **Status:** in progress

Our reports state the right findings in a form nobody reads past the first
line, and our QA agent passed them. This plan fixes both, measuring before it
builds: the QA agent learns to fail a bland report first, then the report
changes until it passes.

## At a glance

- **The report has data and no story.** Every block gets the same weight, the
  headline runs three lines, and 14 rows of text follow one chart.
- **The QA agent had no rule a bland report breaks.** Its design checks are
  notes that never fail a run, and nothing checks story, chart form or length.
- **Measure first.** Story and chart checks that fail in code come before any
  new block, so the redesign has a number to move.
- **One QA agent, many entry points.** One core drives the API, the web app or
  the desktop window, through a CLI, pytest or an MCP server.

## Why the report reads as a list

| What a reader needs | What our report does |
|---|---|
| The answer in 12 words or fewer, in two lines on a phone | A 46-word, three-line headline |
| One big visual that proves it | Six equal KPI cards, each with its source repeated |
| Three findings, each with its picture | Seven text-only findings and seven text-only actions |
| Each number beside a comparison ("1 in 3 visits") | Bare numbers in prose ("418.7 conversions") |
| A chart whose title states the point, one mark highlighted, a note on it | One area chart, no highlight, the point in a caption below |

Behind each row: Knaflic, Minto, NN/g on how little people read, and
Datawrapper and the FT on chart titles and form.

## Reports: a page the agent designs, on data that refreshes

Changed the same day, after a side-by-side test: the same model wrote a far
better report as a free page than through our blocks. The blocks, not the
model, were the ceiling.

1. **The agent writes the page**, as a `static` artifact: a kind the format
   already has. One sandboxed page draws its numbers from a run; a refresh
   writes new data. It reverses piece B of the canvas plan, "blocks only".
2. **One-off or living is the agent's call** from the objective. A page may
   be interactive: hover, toggles, tabs.
3. **A skill per type** (`report`, `dashboard`, `document`, later `app`), and
   a shared `ui-ux` skill for the story and chart rules and Duct's look.
4. **Blocks stay as the floor** for models that cannot write a good page.

## The QA agent: why it passed, and what changes

It passed for three reasons. The designer's faults are notes. Its rubric
has no story or chart rules. The cold reader was asked what the page says,
not whether they would read it.

| Layer | Today | Proposed |
|---|---|---|
| The customer | One persona prompt, too polite, never leaves | Persona skills plus behaviour skills: vague, uncooperative, impatient, adversarial. Walking away is an outcome we score |
| What it hides | The persona says everything up front | Facts kept back until the agent asks |
| Judges | One panel, notes never fail | One judge per dimension, each a skill, from another model family, each finding citing evidence, "unknown" allowed |
| Measurements | Contrast, tap size, sideways scroll | Plus headline words and lines, findings on show, visuals per finding, words above the fold, chart highlight matches title |
| Verdict | Pass or fail | Pass, fail, or invalid when the simulated customer broke character; pass^3 for the gate |
| Entry points | `make qa` only | One core behind a CLI, a pytest marker and an MCP server; targets: API, web (Playwright), desktop (WebdriverIO) |

**Built on deepagents.** The orchestrator stays a fixed loop we control, so
turns and budget are code. The customer and each judge are sub-agents with
their own context. Personas, behaviours and rubrics are `SKILL.md` files that
Claude Code and Gemini CLI read as they are.

**Weaknesses we design around.** Simulated customers are too cooperative
and drift. Judges favour long answers and their own family. Vision models
flag clean screens, so a visual finding must cite a measurement.

## In four steps

| Step | Delivers | Proves it worked |
|---|---|---|
| 1. QA fails a bland report | Story and chart checks in code, a dataviz and story judge, the impatient customer | Today's report fails, with the reasons above |
| 2. Reports tell a story | The agent writes its page on refreshable data, per-type skills and `ui-ux`, blocks as the floor | The same scenario passes on Claude and Gemini |
| 3. One QA core | Target interface, skills as files, sub-agent customer and judges, pytest marker, CLI | Desktop e2e and a web test call it unchanged |
| 4. QA for our coding agents | MCP server, a scenario generator, 30 runs graded by a person to calibrate the judges | Claude Code runs a review from a session |

> **Rule:** step 1 lands before step 2. A redesign without a check that
> fails today has nothing to prove it helped.

## Go deeper

- Research notes: agentic QA and user simulation; report design and data
  storytelling (both 2026-12-12, in the session that wrote this plan).
- Today's QA agent: [qa-agent.md](qa-agent.md),
  [qa-agent-review.md](qa-agent-review.md)
- How a designed report is built: [artifact-format.md](artifact-format.md)
- What we measure the agent by: [agent-scorecard.md](agent-scorecard.md)
