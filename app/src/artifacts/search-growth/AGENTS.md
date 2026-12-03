# Search growth

How organic search did over a period, against the one before, and what to
fix first. The insights agent fills it: this folder is the report's shape,
and a run is the numbers and sentences that go in. Read this before changing
any file here. The format every artifact follows is
[`docs/engineering/artifact-format.md`](../../../../docs/engineering/artifact-format.md).

## What is here

| File | What it is |
|---|---|
| `artifact.json` | The manifest: what this is, what it reads, how it refreshes |
| `report.json` | The layout: the blocks, in order, each bound to the run |
| `data.schema.json` | The contract: what the agent must return, and what a refresh may write |
| `sample.json` | A run to show before any real one exists |
| `tests/` | Fixture runs, and `checks.json`: what must hold for each |
| `skills/fill-search-growth/` | How the agent fills a run: which pull fills which part. Read by the agent on demand |
| `artifact.lock.json` | Generated: a hash of every file here |

## What must not change

- **The agent writes data, never layout.** A block that is not in
  `report.json` cannot appear because a run asked for it.
- **Numbers are numbers.** Clicks, change, impressions and position are
  numbers in the run, so two runs can be compared. Click-through rate is a
  fraction between 0 and 1; the app writes the percent sign.
- **The run quotes; the app works out.** A row carries this period's clicks
  and the earlier period's (`previous`), and the table subtracts. A headline
  count carries `now` and `before`, and the strip writes the percentage. The
  agent never writes a change it calculated.
- **A table has fixed columns.** The agent fills rows; it does not choose
  what the columns are. A column added here is optional in the schema.
- **Nothing is estimated silently.** A number the sources did not give is
  left out, and the reason goes in `could_not_check`.
- **A block with nothing in it is left out, not drawn empty.** Every block
  that depends on a source has a `when`.

## Changing it

1. Change `report.json` and `data.schema.json` together, then `sample.json`
   and the runs under `tests/runs/`.
2. Say what must hold for each run in `tests/checks.json`.
3. `npm --prefix app run artifacts:build`, then `npm --prefix app test` and
   the backend's tests: the backend validates runs against the same schema.
4. Look at it: `/preview`, scene `search-growth-report`.

The schema uses only the keywords the app's validator knows
(`app/src/lib/artifactFormat.js`, `validate`). The backend checks runs with a
full JSON Schema validator, so a keyword the app does not know would be
enforced on one side only.
