# Growth overview

How growth went over a period against the one before, across search, traffic, social posts and signups, with what moved and what to do. The insights agent
fills it: this folder is the report's shape, and a run is the numbers and
sentences that go in. It follows the same rules as
[`../search-growth/AGENTS.md`](../search-growth/AGENTS.md); read that first.
The format every artifact follows is
[`docs/engineering/artifact-format.md`](../../../../docs/engineering/artifact-format.md).

## What is here

| File | What it is |
|---|---|
| `artifact.json` | The manifest: what this is, what it reads, how it refreshes |
| `report.json` | The layout: the blocks, in order, each bound to the run |
| `data.schema.json` | The contract: what the agent must return |
| `sample.json` | A run to show before any real one exists |
| `tests/` | Fixture runs, and `checks.json`: what must hold for each |
| `skills/fill-growth-overview/` | How the agent fills a run: which pull fills which part |
| `artifact.lock.json` | Generated: a hash of every file here |

## What must not change

- **The agent writes data, never layout.**
- **The run quotes; the app works out.** A count carries both periods'
  figures and the app writes the change; a ranking carries values and the app
  writes any share.
- **Its parts match the Search growth report's.** `headline`, `signals`,
  `actions`, `sources`, `could_not_check` and a series have the same shape in
  all four growth reports, so a run of one can be compared with the next and
  the Home tile reads any of them.
- **A block with nothing in it is left out, not drawn empty.**

## Changing it

1. Change `report.json` and `data.schema.json` together, then `sample.json`,
   the runs under `tests/runs/` and the fill skill.
2. `npm --prefix app run artifacts:build`, then `npm --prefix app test` and
   the backend's tests.
3. Look at it: `/preview`, scene `growth-overview-report`.
