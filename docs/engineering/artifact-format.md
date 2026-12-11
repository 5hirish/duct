# The artifact format: a folder that Duct can show, keep and refresh

**Author:** Shirish Kadam · **Updated:** 2026-12-11

An artifact is a small thing Duct shows a person and keeps for them: a report
today, a widget or a small app later. It is one folder in an open shape, so
the same thing can be saved, refreshed, shared and later installed without
being rebuilt. The SEO audit's report is the first one.

| Part of the folder | What it is | The standard it follows |
|---|---|---|
| The manifest | What the artifact is, where it may be shown, what it may read | JSON Schema, with the web app manifest's field names |
| The layout | A flat list of blocks, each pointing at the data it shows | A2UI's shape; JSON Pointer for the bindings |
| The data schema | The shape one run of the artifact must have | JSON Schema |
| Its own blocks | Pictures the artifact brings, each a small HTML page | MCP Apps for talking to the host |
| Editing notes | What must not change, and how to test a change | `AGENTS.md` |
| Tests | Example runs, and what must hold for each | Plain JSON |
| The lock | A hash of every file in the folder | sha256 |

## At a glance

- **The data is the contract and the view is free.** A run is plain data held
  to a schema. The layout only arranges it.
- **A refresh writes data and nothing else**, so two runs can be compared
  without a model.
- **A run that breaks the contract is never shown.** The person keeps the last
  good one and is told why.
- **A folder reaches nothing outside itself.** No file in it may load or call
  anything.
- **Blocks come in two kinds**: Duct's, drawn by the app, and the artifact's
  own, which run in a sandbox.
- **A carousel or a video is an artifact with a stage**: a fixed frame along
  pages or time. See [artifact-stage.md](artifact-stage.md).
- **An agent fills an artifact; it does not write one.** It returns a run,
  and the backend holds that run to the same schema the app does.

## The data is the contract

The report the audit used to draw showed each problem three times, because it
was drawn from the lists the audit happened to store. An artifact is drawn
from a run shaped for the reader instead, and that shape is written down as a
schema in the folder.

Everything else follows from this. A refresh can only write what the layout
can draw. "What changed since last time" is two runs compared in code. A
saved report records the recipe (which artifact, which version), not a
picture of it.

> **Rule:** no number and no word lives in a block. Every one comes from the
> run, so nothing has to be rewritten to refresh it.

## Two kinds of block

| | Duct's blocks | The artifact's own |
|---|---|---|
| Who draws it | The app | A page in the folder |
| What it can do | Whatever the app's components do | Draw. It has no network and no access to the app |
| Translated, checked at every width | Yes | The author's job |
| Use it for | Lists, cards, tables, anything with words | A picture the app has no block for |

An own block is handed its slice of the run and the theme's colours, and can
tell the host one thing back: what the pointer is on. If it fails or never
loads, the block that holds it shows the same data as plain text.

A layout names Duct's blocks; it cannot bring one. That is the line between
content anyone can supply and code only Duct ships.

## An agent fills it

The audit's report is filled by code: an adapter turns a stored audit into a
run. The four growth reports are filled by an agent: Search growth (#645),
then Growth overview, Social posts and Product (#646), under
`app/src/artifacts/`. The insights agent used to write a growth report as
blocks and their rows together, so the layout was invented again on every
run and the app kept a second renderer for it. Now the layout is the
artifact's, the agent returns the numbers and the sentences, and one
renderer draws all four. Their shared parts (the headline numbers, signals,
actions, sources, a series) have the same shape in all four, so Home reads
any of them and two runs can be compared field for field.

A growth report stored before this, in the block shape, still opens: the app
reads it into a run of its template's artifact (`lib/legacyGrowthReport.js`).
It reads and does not repair. A part that does not fit is left out, and a
report whose headline numbers cannot be read shows its verdict and asks to
be refreshed rather than being drawn wrong.

What a run goes through before it is stored:

1. **What the layout cannot draw is taken out, on the record.** A field the
   schema does not name, and the items of a list past its limit. Each is
   noted and the notes are stored with the run (`meta.adjusted`).
2. **What is wrong goes back once.** A required field missing, or a word
   where a number goes, is sent back to the agent as the exact place and the
   exact problem, for one more try.
3. **A run that still fails is not stored.** The person keeps the report
   they had, and is told this run failed.

> **Rule:** a run quotes what a source returned. Where the report shows a
> change, the run carries both numbers and the app subtracts.

### The skill travels with the artifact

How to fill an artifact is written once, as a skill in its folder
(`skills/<name>/SKILL.md`, the [Agent Skills](https://agentskills.io/specification)
shape): which pull fills which part, what each field must hold, what to leave
out. The agent gets one line about it in its prompt and reads the body with
one tool when it needs it.

A skill is words only. A folder whose skill carries anything but markdown
does not build: a script would be code the agent's host runs.

### One schema, two validators

The app checks a run with a small validator of its own and the backend with
a full JSON Schema validator. Two things keep them in agreement:

- A data schema may only use the keywords the app's validator enforces. The
  build refuses any other.
- Each folder's fixture runs say which are valid, and both sides are tested
  against the same files.

The backend cannot read the folders where it runs (its image is `backend/`
alone), so the build writes it a copy: `backend/agents/artifacts/_bundle.py`,
a generated Python module that a test holds to the folders it came from.

## A report the agent designs

When no shipped report answers a question, the insights agent can build one
in a chat. It names sections, each one of Duct's own blocks, and writes the
data. Duct builds the layout and derives the schema from those blocks, so the
model never writes either.

| The agent writes | Duct builds |
|---|---|
| Sections: an id, a block, a title (a table's columns) | The layout |
| The data, one key per section | The data schema, from each block's shape |

A Media section holds pictures and clips by id, never by address: Duct checks
each belongs to the project, and a weekly refresh keeps the ones it had.

The data goes through the same two validators as a shipped report's run.
Wrong data comes back as the tool's answer, and the agent calls again; a
report that never fits is not stored. Because no build carries its layout,
the row does (`meta.layout`, `meta.schema`). Only catalogue blocks, so
nothing in it runs as code. The code is `backend/agents/artifacts/runtime.py`
and `app/src/lib/designedReport.js`.

**Refresh weekly** keeps it. One press on the report makes a schedule
(`insights.refresh_report`). Each Monday the agent fills the same sections
(kept in `meta.sections`) for a window as long as the last one. The result is
stored as the report's next version. A run that does not fit stores nothing,
and the Scheduled page says so. The job is in `backend/routes/schedule_jobs.py`.

## One folder, so it can travel

The folder is whole: the manifest, the layout, the schema, the blocks, an
icon, a sample run, its tests and the skills that say how to fill it. That is
what makes three later things cheap.

1. **Saving** stores the folder's lock and the run.
2. **Sharing** sends a folder that needs nothing fetched.
3. **Installing** turns the manifest into a web app manifest. The manifest
   already has a `window` place to be shown, unused today, so nothing is
   re-published when a host can open one.

## Tests live with the artifact

Each folder carries example runs and a list of what must hold for each: this
run is valid, this block is shown, this one is hidden, this value is 5. They
run with the app's unit tests.

So a change to one of Duct's blocks that breaks an artifact fails the build,
and so does a change to the artifact that breaks its own promise.

## What is not built yet

- Artifacts made by anyone but Duct, and anywhere to publish one.
- An agent writing a layout freely, or bringing blocks of its own. It
  designs a report from catalogue blocks only (above).
- Refreshing a report on a schedule with what moved since last time (#631).
- Skills from anyone but Duct, and skills that carry scripts.
- Apps: a folder whose entry is a page of its own, static or built from React.
  The manifest already describes them; nothing runs one.
- A journal of runs and failures per artifact.
- Installing to a window or a home screen.

## Go deeper

- Carousels and videos: [a stage](artifact-stage.md).

- The rules as code, and the tests that hold them:
  [`app/src/lib/artifactFormat.js`](../../app/src/lib/artifactFormat.js).
- The first artifact, with its own editing notes:
  [`app/src/artifacts/site-health/`](../../app/src/artifacts/site-health/AGENTS.md).
- The first one an agent fills:
  [`app/src/artifacts/search-growth/`](../../app/src/artifacts/search-growth/AGENTS.md).
  The backend's half is
  [`backend/agents/artifacts/`](../../backend/agents/artifacts/__init__.py) and
  [`backend/agents/insights/artifact_run.py`](../../backend/agents/insights/artifact_run.py).
- How to add a block or change an artifact:
  [`app/AGENTS.md`](../../app/AGENTS.md), "Artifacts".
- The standards: [Agent Skills](https://agentskills.io/specification),
  [MCP Apps](https://modelcontextprotocol.io/extensions/apps/overview),
  [A2UI](https://a2ui.org/), [AGENTS.md](https://agents.md/).
