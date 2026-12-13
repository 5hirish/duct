# The QA core: one loop, three places, four ways in

**Author:** Shirish Kadam, Claude · **Updated:** 2026-12-12

The QA agent is one library. The API, the web app and the desktop window are
places it can play a customer; the CLI, pytest, an MCP server and the desktop
test are ways to start it. Read this to wire it into something new.

```mermaid
flowchart LR
  CLI["make qa / qa_agent.py"] --> Core
  Pytest["@pytest.mark.qa"] --> Core
  MCP["MCP server: Claude Code, Gemini CLI"] --> CLI
  Desk["desktop e2e test (WebdriverIO)"] -->|next, review| CLI
  subgraph Core["The core"]
    Loop["Fixed loop: turns, budget, stop"] --> Customer["Customer (own context)"]
    Loop --> Target
    Loop --> Judges["One judge per dimension (own context)"]
    Judges --> Checks["Counted rules, story, readability"]
  end
  Target --> API["API target"]
  Target --> Web["Web target (Playwright)"]
```

## At a glance

- **The loop is code.** Turns, budget and stop conditions are a loop we read,
  never a model's plan.
- **Three roles, three contexts.** The customer never sees the judges; each
  judge sees only its own rubric and evidence.
- **Words are skills.** Personas, behaviours and rubrics are skill files that
  Claude Code and Gemini CLI read as they are.
- **Four verdicts.** PASS, FAIL, UNSURE (a person looks) and INVALID (the run
  proves nothing). Gate on pass^3.

## What is a skill, a tool, a sub-agent and a target

| Piece | What it is here |
|---|---|
| **Skill** | Words a person edits: a persona with the facts it keeps back, a behaviour, a judge's rubric ([the shelf](../../backend/tests/eval/qa/skills/)) |
| **Sub-agent** | The customer (one structured call a turn) and each judge (a small loop that searches the run), each with its own messages |
| **Tool** | What a judge may do with the run: search it and open a piece. The customer has none |
| **Target** | Where the conversation happens: say something, answer a card, list what waits and what was made, take a picture, measure |

**Why not deepagents.** It would add planning, scratch files and sub-agent
plumbing. None helps: the scenario already names the skills, and a separate
message list isolates a sub-agent. The rung is a fixed workflow around
structured calls, through the QA agent's own model wrapper on Duct's
model adapter.

## Three places to play

| Target | How it acts | What the customer and judges see |
|---|---|---|
| API | Calls Duct's API in this process, as `make qa` always has | The camera draws each report at four widths after the run |
| Web | Types in the real web app's composer and presses its cards, in Chromium | A picture of the window each turn, plus the camera's pictures |
| Desktop | The JavaScript test drives the window and calls the core for each move | The window's own pictures and measurements |

- **The web target needs the app.** Point `DUCT_QA_APP` at the app's running
  dev server. Its calls to the API go to the run's own server, so nothing
  reaches yours.
- **The desktop is inverted.** WebdriverIO lives in Node, so the test owns the
  window and asks the core for each move and for the verdict. It gets the
  same customer, stop rules and panel.

## Four ways in

| Way in | Call |
|---|---|
| CLI | `make qa SCENARIO=<name>`, with flags for the target, trials and budget ([qa-agent.md](qa-agent.md)) |
| pytest | Mark a test with the scenario, take the `qa_target` fixture, call its `play()`. Run with `pytest -m qa` |
| MCP | The server below |
| Desktop | `SCENARIO=<name> npm --prefix desktop run e2e:qa` ([desktop-e2e.md](desktop-e2e.md)) |

A `qa` test implies `live`, so the offline suite never collects one.

## The MCP server, for our coding agents

| Tool | Does | Costs |
|---|---|---|
| `run_scenario` | Plays a scenario (a name, or the whole file as text) on the API or the web app, returns the findings | Paid |
| `review_artifact` | Reviews a stored report, a page on this machine or a picture, at chosen widths | Paid |
| `generate_scenarios` | Writes scenario drafts from a goal into `scenarios/generated/` | Paid |
| `get_findings` | Reads a past run's findings | Free |

**A paid tool refuses without `budget_usd`.** A run stops talking near it and
keeps enough for the judges. A caller can also start a run and read its
findings later.

**Claude Code:** add it to `.mcp.json`, or your user settings. A run takes
minutes, so give Claude Code a long tool timeout (`MCP_TOOL_TIMEOUT=1800000`
in its own environment), or call with `wait: false`.

```json
{
  "mcpServers": {
    "duct-qa": {
      "command": "<path to duct>/backend/.venv/bin/python",
      "args": ["<path to duct>/backend/scripts/qa_agent.py", "mcp"],
      "env": { "DUCT_ENV_FILE": "<path to duct>/backend/.env.local" }
    }
  }
}
```

**Gemini CLI:** the same in `.gemini/settings.json`, where `timeout` is in
milliseconds.

```json
{
  "mcpServers": {
    "duct-qa": {
      "command": "<path to duct>/backend/.venv/bin/python",
      "args": ["<path to duct>/backend/scripts/qa_agent.py", "mcp"],
      "env": { "DUCT_ENV_FILE": "<path to duct>/backend/.env.local" },
      "timeout": 1800000
    }
  }
}
```

Model keys come from the env file named there, or from the environment the
client starts the server in.

## Scenarios written from a goal

The generator understands the feature, ideates situations across personas
and behaviours, drops near-duplicates, writes each file and judges it for
fairness. Nothing generated runs until a person reads it and moves it up a
folder.

## Checking the judges against a person

1. Export the sheet: one row per run and judge, plus the run's verdict, in
   the gitignored audit folder.
2. A person grades each row pass, fail or skip, with a reason, the run's
   review open beside it. Exporting again keeps what they wrote.
3. Score it: each judge's agreement, its 95% interval and Cohen's kappa.
   Under 30 graded runs it says how little it knows.

The commands are in [qa-agent.md](qa-agent.md).

> **Rule:** a judge is trusted once a person has graded 30 of its runs and it
> agrees. Until then its FAIL is a lead.

## Go deeper

- Running it: [qa-agent.md](qa-agent.md). How it judges: [qa-agent-review.md](qa-agent-review.md).
- The plan, step 3 and 4: [2026-12-12-story-reports-and-qa-agent-plan.md](2026-12-12-story-reports-and-qa-agent-plan.md).
- Code: [`loop.py`](../../backend/tests/eval/qa/loop.py), [`target.py`](../../backend/tests/eval/qa/target.py), [`mcp_server.py`](../../backend/tests/eval/qa/mcp_server.py).
