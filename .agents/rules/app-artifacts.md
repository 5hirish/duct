---
trigger: glob
globs: app/src/artifacts/**, app/src/components/artifacts/**, app/src/lib/artifact*.js, app/src/lib/*Copy.js, app/src/lib/legacyGrowthReport.js, app/scripts/build-artifacts.mjs, backend/agents/artifacts/**
paths:
  - "app/src/artifacts/**"
  - "app/src/components/artifacts/**"
  - "app/src/lib/artifact*.js"
  - "app/src/lib/*Copy.js"
  - "app/src/lib/legacyGrowthReport.js"
  - "app/scripts/build-artifacts.mjs"
  - "backend/agents/artifacts/**"
---

# App artifacts: the format

An artifact is one self-contained folder the app draws from a run of data;
the audit's report is the first (`app/src/artifacts/site-health/`, #630).
What the format is and why:
[`docs/engineering/artifact-format.md`](../../docs/engineering/artifact-format.md).
The rules as code are `app/src/lib/artifactFormat.js`, and **each artifact's
own `AGENTS.md` says what must not change in it**: read it before editing
the folder. (No `CLAUDE.md` sits beside it, because every file in the folder
ships in the bundle; this rule is the pointer instead.) Carousels and videos are `.agents/rules/app-stages.md`; pages
and apps the agent writes are `.agents/rules/app-frames.md`.

- **An artifact is real files, and three generated ones follow them.** Edit
  the folder, then `npm run artifacts:build`: it rewrites the folder's
  `artifact.lock.json` (a hash of every file), `src/artifacts/index.gen.js`
  (what the app imports) and `backend/agents/artifacts/_bundle.py` (what the
  agent that fills it reads: the schema, the sample and the skills).
  `check:artifacts`, in `check:parity`, fails when any is stale.
- **The data is the contract.** A run is held to the folder's
  `data.schema.json` before anything is drawn, and `ArtifactView` draws
  nothing from one that fails. Change the run's shape in the schema, the
  sample, the fixture runs and whatever builds the run (`lib/siteHealth.js`
  for the audit) together. A field added later is optional. The backend
  holds an agent's run to the same schema with a full validator, so the
  schema may only use keywords `validate` enforces (`SCHEMA_KEYWORDS`); the
  build refuses any other.
- **A run quotes; the app works out.** A table column that shows a change
  names two fields (`field` and `against`) and `DataTable` subtracts. A
  number the model derived is not something a run carries.
- **How to fill an artifact is a skill in its folder**
  (`skills/<name>/SKILL.md`, named by the manifest's `skills`). Markdown
  only; the build refuses anything else. Change it with the schema, in the
  same commit.
- **A block the app draws goes in `components/artifacts/blocks/`** and in
  `BLOCKS` in `host/ArtifactView.jsx`. It takes `{ block, ctx }`, is written
  in tokens and `@`-variants like any component, and gets a `/preview`
  scene. A layout can name these blocks and cannot bring one.
- **A block the artifact brings is a page under its `blocks/`**, drawn by
  `host/OwnBlock.jsx` in a sandboxed frame under `withFramePolicy`. It talks
  to the host in MCP Apps messages (`UI` in `lib/artifactFormat.js`), holds
  no words of its own and requests nothing. The block that holds it shows
  the same data as text when it fails. What a page writes back is clipped
  data, never an instruction (`clipLog`).
- **A built-in artifact's words are translated here**: its layout is
  English, and a table beside `lib/artifactCopy.js` (`siteHealthCopy.js`,
  `searchGrowthCopy.js`, `growthReportCopy.js`) maps each string to its
  `msg`. A test fails on a layout string with no entry, and on an entry the
  layout no longer uses.
- **A stored run is drawn by the artifact it names**
  (`components/artifacts/StoredArtifactRun.jsx`): the row's content type is
  `application/vnd.duct.artifact-run+json` and `meta.artifact_id` says
  which. The layout comes from this build, never from the row, except for
  what the agent made itself (`.agents/rules/app-frames.md`).
- **Every growth report is an artifact** (Search growth, Growth overview,
  Social posts, Product), drawn by `ArtifactView` and nothing else. A report
  stored in the old block shape is read into its template's artifact by
  `lib/legacyGrowthReport.js` (`StoredArtifactRun`'s `legacy`); there is no
  second renderer to add a block to. Their shared parts (`headline`,
  `signals`, `actions`, `sources`, a series) stay the same shape in all
  four: Home's tile reads any of them (`coverFrom`), and the backend's
  `test_artifact_runs.py` fails when they drift.
- **Its tests travel with it**: `tests/checks.json` says what must hold for
  each fixture run, and `artifactFormat.test.js` runs every folder's, so a
  change to a block that breaks an artifact fails `npm test`.
