# Site health for search

The SEO audit's report, as an artifact. It answers one question for a person
who has ten minutes: what do I do next. Read this before changing any file
here. The format every artifact follows is
[`docs/engineering/artifact-format.md`](../../../../docs/engineering/artifact-format.md).

## What is here

| File | What it is |
|---|---|
| `artifact.json` | The manifest: what this is, where it may be shown, what it may read |
| `report.json` | The layout: a flat list of blocks, each bound to the run by a JSON Pointer |
| `data.schema.json` | The contract: the shape one run of this report must have |
| `blocks/health-wheel.html` | The one block that is this artifact's own: the wheel of areas |
| `sample.json` | A run to show before any real one exists (Solo's audit from the story) |
| `tests/` | Fixture runs, and `checks.json`: what must hold for each |
| `artifact.lock.json` | Generated: a hash of every file here |

## What must not change

- **No number or word lives in a block.** Every one comes from the run. The
  wheel is handed its labels; it has none of its own.
- **The first screen decides what to do, not what was found.** Score, verdict,
  five fixes. A sixth card, or a second chart above the cards, is the old
  report coming back.
- **Each problem appears once on the first screen.** The full list is behind
  the door, grouped by area.
- **The wheel requests nothing.** It runs in a frame with no network. A
  library would have to be pasted into the file, and it does not need one.
- **A field added to `data.schema.json` is optional**, so runs stored before
  the change still draw. Removing or renaming a field is a major version.

## Changing it

1. Change the file. If the run's shape changes, change `data.schema.json`,
   `sample.json` and `app/src/lib/siteHealth.js` (which builds a run from a
   stored audit) together.
2. Add or update a run under `tests/runs/` and say what must hold for it in
   `tests/checks.json`.
3. `npm --prefix app run artifacts:build`, then `npm --prefix app test`.
4. Look at it: `/preview`, scenes `site-health-report` and its neighbours.

A new block of Duct's own (one the app draws) goes in
`app/src/components/artifacts/blocks/`, not here. A block that only this
report needs, and that is a picture, is a page under `blocks/`.
