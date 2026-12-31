---
trigger: glob
globs: backend/agents/artifacts/**, backend/agents/insights/artifact_run.py, backend/agents/insights/scratch_pages.py, backend/agents/core/lc.py, backend/service/artifact_store.py, backend/service/app_host/**, backend/routes/app_host.py, backend/routes/artifacts.py, backend/routes/schedules.py, backend/routes/agents.py
paths:
  - "backend/agents/artifacts/**"
  - "backend/agents/insights/artifact_run.py"
  - "backend/agents/insights/scratch_pages.py"
  - "backend/agents/core/lc.py"
  - "backend/service/artifact_store.py"
  - "backend/service/app_host/**"
  - "backend/routes/app_host.py"
  - "backend/routes/artifacts.py"
  - "backend/routes/schedules.py"
  - "backend/routes/agents.py"
---

# Backend: reports, apps and files the agent puts on the board

Moved from `backend/AGENTS.md`. Code paths are relative to `backend/`. What
the format is: `docs/engineering/artifact-format.md`.

## A run is held to its artifact

- **A run of an artifact is held to the artifact's own schema**
  (`agents/artifacts`, `agents/insights/artifact_run.py`): what the layout
  cannot draw is taken out and noted, anything wrong gets one repair turn with
  the exact errors, and a run that still fails is not stored.
  `agents/artifacts/_bundle.py` is generated from `app/src/artifacts/` by
  `npm --prefix app run artifacts:build`; never edit it, and
  `tests/test_artifact_runs.py` fails when it is stale.
- **A report is sections of Duct's blocks; a page only when the person wants
  something creative or a better design overall**, and a change to part of a
  report stays in blocks. The agent never writes a layout
  (`agents/artifacts/runtime.py`, `agents/artifacts/page.py`, the insights
  chat's `BuildReport`). A page is a `static` artifact: Duct derives
  the schema from its run, refuses a page that loads anything or types in a
  figure the run lacks, and a refresh writes a new run for the same page.
  Sections name catalogue blocks; Duct builds the layout and derives the
  schema, and a new block in its `CATALOGUE` is one the app's `BLOCKS` draws.
- **A new design is held to the story shape** (a verdict of 12 words, short
  titles, verbs first), and a new page to the reading budgets of the
  `readability` skill (`check_reading`: 250 words of prose, 25 a line, each
  figure under three times); a refresh is held to neither
  (`tests/test_designed_reports.py`).
- **A piece somebody designed names its artboard, and none of the above
  holds it** (`agents/artifacts/artboard.py`, the `design` skill): a landing
  page, a deck or an app's screens has no verdict, window or reading budget. It
  still loads nothing, sizes nothing by `vh`, and has the figures no source
  gave named to the agent, not refused. `meta.artboard` keeps it through every
  edit, and the names match `ARTBOARDS` in `app/src/lib/artboards.js`
  (`tests/test_designed_reports.py`).
- **The canvas agent sees a piece it designed once, before it is done**
  (`agents/artifacts/look.py`): BuildReport's own result carries pictures the
  person's open app took, on a model that reads images. One look a piece for
  each message, so the fix is a round and not a loop. With no app to ask, it is
  told the piece went unseen. Never in an unattended run, the insights chat or a
  helper (`tests/test_piece_look.py`).
- **A revision or a repair of a page or app is `edits`** against the last
  refused attempt or the stored report, never a resend, and every check runs on
  the result (`agents/artifacts/patch.py`).
- **One built only from an attached file or a web page cannot go on a weekly
  refresh**: `can_refresh`, checked by `routes/schedules.py` (a 422) and
  mirrored by the app (`tests/test_report_refresh.py`).
- **What fills again is one answer** (`fills_again`, for the schedule route and
  the job it starts): sections, a page or an app, never a designed piece.
- **A person edits a Markdown document into its next version**
  (`POST /api/user/artifacts/{id}/revise`, 409 when a newer one exists), and
  the agent is told what changed, once, ahead of the next message
  (`person_edits`, `_refresh_edits` in `routes/agents.py`): it holds only the
  text it wrote. A version the agent writes takes the group's next number, not
  its session's (`ArtifactPersister._next_version`), or it is lost
  (`tests/test_artifact_store.py`).
- **A report forms on the canvas while it is written.** The canvas chat passes
  `ReportDrafts` to `stream_agent`, which hands it BuildReport's arguments
  parsed so far (`ToolArgStream` in `agents/core/lc.py`), sent as
  `tool_activity` of kind `draft`. Nothing else passes `drafts`, so an
  unattended run and the insights chat emit nothing new; the schema's field
  order is what puts the verdict first, and `eager_input_streaming` on the
  canvas's BuildReport is what makes Anthropic send it before the whole run is
  written (`tests/test_report_drafts.py`).

## Apps: BuildReport's third form, reaching out only through the host

- **An app the agent builds is BuildReport's third form, never a second
  tool** (`agents/artifacts/app.py`, `build_app_report`): React source and a
  run, stored as a `react` artifact with the page report's envelope, derived
  schema, version chain and refresh. The backend runs no JavaScript: it refuses
  what it can read off the source (an outside load, an import that is not React
  or one of the app's files, storage, a run figure copied in, rows rendered
  with no `.slice(0, …)` or more than 10 on open, a symbol-only button with no
  `aria-label`), and the app compiles and draws it. A refresh writes a run and
  never the source (`tests/test_react_apps.py`).
- **An app reaches anything only through its host, as tools it declared**
  (`service/app_host`, `POST /api/user/apps/{id}/call`): Duct's read tools on
  the app's own project (the host's project id, never the app's), its storage
  (key-value and SQLite in `app_store_entries`, capped here), the web by
  `WebReach`, `propose_change` (a change set with `source="app"`, never
  applied) and a viewer's own read-only MCP tools only after that viewer's
  per-app grant, with that app's storage kept per viewer and no tool that
  reaches others (`NOT_WITH_PERSONAL`). `manifest.capabilities` is checked at build
  (`check_capabilities`) and on every call; a new tool is a catalogue entry
  (`service/app_host/catalogue.py`), and one that writes or opens the network
  is a security decision (`tests/test_app_host.py`).
- **One tool calls a model, and three never reach the server.** `post_ideas`
  (`service/app_host/ideas.py`, #910) answers what is worth posting today: the
  week's work read by `agents/content/work.read_work`, the plan's gate in code,
  then one structured call on the Light tier on the calling member's own key,
  held to the week's items (`agents/content/post_ideas.py`). A day's answer is
  kept in the app's store (kind `ideas`); a quiet week and an empty project
  make no call, nor does a week the model passed on until something new is
  read (`tests/test_post_ideas.py`). `ask_duct`, `stop_duct`, `open_duct` and
  `publish_post` are `host_side`, run by the page holding the frame
  (`.agents/rules/app-frames.md`). The server reads only `open_duct`'s kind.
- **`read_plans` says what the plan board says** (`service/app_host/plans.py`,
  #962), by the board's rules in `agents/content/plan_board.py`: a copy of
  `app/src/lib/contentSchedule.js`, so change both (`tests/test_read_plans.py`).
- **No app publishes** (`service/app_host/posts.py`, #963). `read_posts`
  reads, and asks the scheduler about posts past their time. `skip_draft`,
  `take_back` (`agents/content/drafts.py`) and `restore_words`
  (`service/post_words.py`) act at once, each after the member's yes (`ACTS`;
  `tests/test_read_posts.py`).
- **One tool opens a site, and it calls no model.** `site_check`
  (`service/app_host/site_check.py`, #950) answers the twelve free homepage
  checks for the project's own website or a site it names, by the audit's own
  code (`agents/audit/prefetch.score_once`): a check or a threshold changes
  there, never here. A site is fetched once a day and kept by host and day
  (kind `check`, thirty days), its facts cut to size first. Of another site
  the app names the host alone, held to `WebReach`; no address is opened that
  is not public. `audit_summary` is the stored audit in brief
  (`agents/audit/summary.py` reads as `runFromAudit` does: change both;
  `tests/test_site_check.py`).
- **What an app did is counted in two places, with no word of it.** A day's
  ideas written and a page's word that it ran its own tool are `activity_logs`
  rows (`app.ideas_written`, `app.asked_duct`); each, and every answer, is a
  product event naming the app by its shipped key, or `member`. The strings are
  read back: add one, never change one (`tests/test_app_host.py`).
- **An app that ships with Duct is in every project and updates with Duct**
  (`service/app_host/shipped.py`). Its source is `app/src/shipped-apps/`,
  generated into `service/app_host/_shipped.py` (never edit it); listing a
  project's apps adds a missing one under an id worked out from the project
  and writes the next version when the shipped source changed, so the listing,
  pins and kept data stay. A newest version without Duct's mark
  (`SHIPPED_META`) is a member's own change: it is theirs, and no release
  is written over it. It passes the build an agent's app passes, has no
  author, and is left out of project memory and of the week's work. A failure
  there never fails the list. A listing names its shipped app by key
  (`shipped`), never by title (`tests/test_shipped_apps.py`).

## What the agent writes reaches the board

- **A page the insights agent files is published.** A brief written with
  `write_file` sits in scratch space nobody can open, while the reply says it
  is on the board; the runner publishes it when the turn ends, in a chat and in
  a scheduled brief (`agents/insights/scratch_pages.py`,
  `tests/test_scratch_pages.py`).
- **A file on the canvas is a frame as itself.** One the person attaches to a
  canvas message is kept before the message is answered
  (`routes/agents._files_to_board`), and a CSV, TSV, JSON or SVG the agent
  writes is kept when the turn ends (`FILE_TYPES` in
  `agents/insights/scratch_pages.py`), both as an artifact of kind `file`
  (`service/artifact_store.store_file`: the same name is the next version, the
  same bytes nothing). Its bytes are served only through the
  membership-checked artifact routes, under a sandbox CSP
  (`tests/test_board_files.py`). Off the canvas nothing is kept.

## A report shared by a public link

- **A link is a copy, published by a person's click** (#838,
  `service/shares.py`, `routes/shares.py`, `models/share.py`). No agent tool
  shares. The public routes (`/api/public/shares/{token}`) read
  `artifact_shares` and no other table, the token is the only secret, and a
  link that is off, taken down or never existed is one 404. A new field on a
  designed report reaches a stranger only when it is added to `PUBLIC_META`,
  on purpose.
- **A sample is written by a model and checked by code**
  (`agents/artifacts/sample.py`): one structured call on the sharer's own
  model writes a run of the same schema, and `find_leaks` searches every part
  the link shows (the run, the page's words and scripts, an app's source, the
  layout, the title) for the real run's figures and for the names the project
  owns or the model swapped. `publish` refuses while anything is left, and
  checks again at that moment. A stand-in is written into a page's source,
  so it is plain words (`plain_name`), and the sharer's "change it" replaces
  only a name the check flagged: it is no way to write into a public page.
  A new part of a report that becomes public joins that search
  (`tests/test_shares.py`).
- **No link on a desktop or self-hosted backend** (`shares.available`), and a
  deleted report takes its links with it (`delete_artifact_group`).
