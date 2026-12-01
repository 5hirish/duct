# The artifact format: a folder that Duct can show, keep and refresh

**Author:** Shirish Kadam · **Updated:** 2026-12-01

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

## One folder, so it can travel

The folder is whole: the manifest, the layout, the schema, the blocks, an
icon, a sample run and its tests. That is what makes three later things
cheap.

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
- How to add a block or change an artifact:
  [`app/AGENTS.md`](../../app/AGENTS.md), "Artifacts".
- The standards: [Agent Skills](https://agentskills.io/specification),
  [MCP Apps](https://modelcontextprotocol.io/extensions/apps/overview),
  [A2UI](https://a2ui.org/), [AGENTS.md](https://agents.md/).
