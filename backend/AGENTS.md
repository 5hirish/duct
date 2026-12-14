# Duct Backend — agent instructions

Python 3.12, FastAPI, SQLModel, Alembic. The backend reads client-owned
sources, runs the agents, and serves JSON and SSE; the app renders every page.
An agent's artifact (a brief in HTML or Markdown) is content the model writes,
stored and served as data, never a page this API renders.

Where the detail lives: each module's docstring describes that module, and
material spanning modules is in `docs/engineering/`. This file holds the rules
every backend task needs, and a pointer for the rest.

## Stack

- **Agents:** one harness, LangChain 1.x / `deepagents` (V1). Engine selection
  still exists because stored preferences carry the string; `resolve_engine`
  folds any other value back to `v1`. Why V2 and V3 went, and which resolver
  picks the model and the key: `agents/engines.py`.
- **A capability the running model may not have is a Duct tool**, never a
  provider feature every model must support: web search and fetch
  (`agents/core/web_tools.py`), image and video generation (`service/images/`,
  `service/videos/`), document text (`service/documents.py`), MCP servers
  (`service/mcp/`). The one exception is a built-in that survives a real
  tool-calling loop: Anthropic's web search, bound only there.
  `tests/test_web_search.py` holds the provider matrix as `live` tests.
- **Whether a model reads images is per model, never per provider**
  (`MODEL_SEES_IMAGES` in `agents/models.py`; an unknown id is blind), because
  a gateway fronts both kinds. How images reach the model and leave the
  checkpoint: `agents/core/lc.py`.
- **A ChatGPT plan and a Claude key.** A ChatGPT plan is a live OpenAI
  credential (`agents/core/codex.py`); a Claude subscription is not, so Claude
  needs an API key everywhere.
- **Ingestion:** direct vendor clients (`google-ads`, `google-analytics-data`,
  `google-api-python-client`) and `service/rest.py` for the REST connectors.
- **Database:** PostgreSQL on Railway, SQLite in the desktop sidecar. SQLModel,
  Alembic, `psycopg`.
- **Auth:** JWT for users; Google OAuth for connector linking; a GitHub App for
  GitHub, with a pasted fine-grained token where no App is configured.
- **Email:** `service/email/`, one seam (`send_email`) over swappable providers;
  only `providers/` names a vendor.
- **Observability:** PostHog behind one seam (`service/analytics.py`, the only
  file that imports PostHog; the AI callback runs in privacy mode), and
  OpenTelemetry spans for every turn, model call and tool call
  (`agents/core/telemetry.py`, off unless `OTEL_EXPORTER_OTLP_ENDPOINT` is
  set; locally Jaeger via `scripts/jaeger.sh`). Every log line carries a
  request id (`[a1b2c3d4]`, from `X-Request-Id` or minted, echoed in the
  response; `AccessLogMiddleware` in `server.py`), and an agent run logs under
  the id of the request that created its session. Each turn ends with a
  `turn 198.0s: 4 tool calls …` line naming the slowest three.
- **Response headers:** `utils/security_headers.py` locks every response down;
  a route that needs a different value sets the header itself.
  `tests/test_security_headers.py` holds it.
- **Hosting:** Railway, auto-deploying from `main`. `railway.json` configures
  Railway, `railpack.json` the builder. Before editing either, read
  `tests/test_railway_config.py`: the two lines it holds took production down
  for three months.
- **CI:** `backend.yml` runs Ruff and pytest on every PR and push to `main`,
  plus the migrations job.

## Authorization: three helpers

`validate_api_key` is not a boundary (root `AGENTS.md`). An endpoint that
reads or writes a project-scoped row takes `get_current_user` plus one of:

- a project named in the request → `get_project_for_user`
- a row addressed by its own id → `get_project_row_for_user`, which reads the
  project off the **row**. An endpoint that takes a row id and trusts a
  `project_id` from the request lets the caller vouch for themselves.
- a listing → scope it to the caller (`accessible_projects`), never to an
  unfiltered query parameter.

All three are in `service/membership.py`; project access is by membership
(`project_members`), never `projects.user_id`. `routes/artifacts.py` is the
reference; `routes/content.py` declares `get_current_user` on the router, and
`tests/test_content_access.py` asserts it.

## Tests

- **`make test` stays offline and under two minutes.** It is the gate on every
  merge and what an agent runs after every change.
- **A test that needs a provider key, a network or a binary on `PATH` is marked
  `live`.** A `skipif` on the key is not a gate: `get_configs()` reads
  `backend/.env.local`, so a developer with a key there fires a paid call from
  a plain `pytest`.
- **The offline suite needs no env file, and `make test` runs it without
  one** (`DUCT_ENV_FILE=/dev/null`), as CI does. A plain `pytest` loads
  `backend/.env.local`, so a test that leans on a key there (encrypting a
  credential, say) passes on your machine and fails in CI. A test that needs
  a key makes its own: `Configs(credentials_encryption_key=...)`.
- **The offline suite cannot open a socket** (`no_network` in `conftest.py`,
  loopback included). A test that forgets to fake its transport fails naming
  the seam.
- **Drive the real V1 loop with the fakes in `tests/fakes.py`** and the
  `emitted` fixture; assert on events, tool names and payloads, never on
  prompt prose.
- **Fakes go in `tests/fakes.py`, at the seam the vendor gives you.** A new
  fetcher ships with a request-shape test one layer down (the transport, not
  the client). Which fake for which connector, and why: the `tests/fakes.py`
  docstring.

## Desktop (local sidecar) mode

The same FastAPI app runs on the user's machine as a sidecar of the Tauri
shell. The shell's half (the handshake line, secrets on stdin, the watchdog
pipe) is in `desktop/AGENTS.md`; the contract itself is the
`local_server.py` docstring. The backend's half:

- **Entrypoint:** `local_server.py` sets `DUCT_LOCAL=1`, binds 127.0.0.1 on an
  OS-assigned port, and resolves the data dir (`utils/appdirs.py`: macOS
  `~/Library/Application Support/ai.getduct.desktop`, Windows `%APPDATA%\Duct`,
  Linux `$XDG_DATA_HOME/duct`; `0700`; `--data-dir` or `DUCT_DATA_DIR`).
- **Local defaults** (`Configs._apply_local_mode_defaults`), each filled only
  when unset: SQLite at `<data_dir>/duct.db`, uploads at `<data_dir>/uploads`,
  and `init_db_on_startup=False`. **The sidecar runs the same Alembic
  migrations as the deployment**: the lifespan calls `ensure_schema()`
  (`db/migrate.py`) when `duct_local` is set, over a database it owns. So
  **every new revision must be SQLite-safe** (`tests/test_desktop_migrations.py`).
- **The local API key** comes from the shell's keychain as
  `DUCT_LOCAL_API_KEY` (a headless sidecar falls back to a `0600`
  `<data_dir>/local-api-key`) and is exported as `DUCT_API_KEY`, so
  `validate_api_key` applies unchanged. It only stops other local processes
  driving the sidecar (`docs/engineering/credential-storage.md`).
- **Read secrets through `get_configs()`, never `os.environ` at request
  time.** Once `Configs` is cached, `scrub_secrets_from_environment()` removes
  every `SECRET_ENV_NAMES` entry from the process environment.
- **JSON columns use `models/columns.json_column()`** and timestamps
  `utc_datetime()`: raw JSONB fails to compile on SQLite, and SQLite drops the
  timezone. Ruff's TID251 bans the raw type in the linted paths.
- **Never name a module `models/types.py`**: it shadows the stdlib `types`.
- **A file read from beside a module** (`agents/knowledge/*.md`) reaches the
  freeze only through `datas` in `duct_sidecar.spec`, which otherwise carries
  modules alone; the hosted image holds the whole folder and never shows the
  gap (`tests/test_sidecar_spec.py`). `agents/skills/library` is carried the
  same way. A new `datas` folder also joins
  `DATA_DIRS` in `desktop/scripts/ensure-sidecar-fresh.mjs`, or an edit to it
  never refreezes.

## Before adding a table, an event kind or a log

Name which existing store already records it, and propose new storage only
when none does. Four overlap on purpose and each answers one question:

| Question | Store |
|---|---|
| what was said, what did each tool return | `agent_events` |
| who did what to a project, when | `activity_logs` |
| what state is a change in right now | `execution_change_sets` |
| what the agent knows and cannot re-derive | `project_memories` |

The full list, one line per table, is
[`docs/engineering/data-model.md`](../docs/engineering/data-model.md);
`tests/test_data_model_doc.py` fails when a new table is missing from it. On
2026-09-24 a "decision event" was designed while `activity_logs` already
recorded every one: the gap was the reader, not the record.

## Migrations

- **Create a revision with autogenerate**, never by hand: `alembic revision
  --autogenerate -m "..."` or `python scripts/migrations.py revision ...`.
  Autogenerate is what notices the column you forgot; review its output,
  especially renames and server defaults.
- **Import a new model in `models/__init__.py`**, or autogenerate cannot see it.
- **Additive and reversible**, with a working `downgrade`, and SQLite-safe
  (above): `sa.JSON().with_variant(...)`, `alter_column` inside
  `op.batch_alter_table`.
- **Railway applies them on deploy** (`preDeployCommand` in `railway.json`
  runs `scripts/migrations.py upgrade head`). CI's `migrations` job applies the
  chain to an empty Postgres 16, runs `alembic check` and undoes the newest
  once; `make check-migrations` is the same against a throwaway Postgres in
  `DATABASE_URL`. The offline suite runs on SQLite and sees none of it.
- **Against the managed database**, from `backend/`: `alembic upgrade head`,
  `alembic current`, `alembic heads`. The URL resolves from `.env.local` (the
  Railway TCP proxy), whose host is not resolvable inside the command sandbox:
  run these with the sandbox disabled.

## Shared helpers: check here before writing a local copy

Each replaced a family of divergent duplicates (23 private `_utcnow()`, five
hand-rolled retry loops). Extend them when they don't fit.

- `utils/dates.py`: `utcnow()`, `now_iso()`, `parse_iso()`, `last_n_days()`.
  Ruff (DTZ003/DTZ005) refuses a naive `datetime.now()` or `utcnow()`.
- `utils/strings.py`: `slugify()`, `titleize()`.
- `utils/formatting.py`: `money()`, `number()`, `percent()`, `multiplier()`,
  `safe_divide()`.
- `service/rest.py`: retry, backoff and pacing for the sync REST connectors.
- `service/memory.py`: below.

## Rules that span modules

Each is a one-line rule; the module named carries the detail.

- **The scheduled brief is the product, and an unattended run never blocks on
  a person.** `AutonomousInsightsRunner.run_once` (and every scheduled run)
  mounts no question or pause tool, and the prompt says nobody is there to ask:
  a question that cannot be asked becomes a stated assumption.
- **Memory:** `remember()` is the only write, `search()` the only read, and
  every project read goes through `shared_rows()`, never `project_id ==`
  alone. Per-project memory goes in the USER turn. Anything else about memory
  (kinds, privacy, recall, consolidation, freshness): `service/memory.py`.
- **Turn order:** per-user and per-project text goes in the USER turn, never
  the system prompt, and `BLOCK_ORDER` is stable-first on purpose (a cache
  decision; don't tidy it). An agent declares a `ContextSpec` in
  `agents/registry.py`. Before adding a block: `agents/core/turn.py`;
  `tests/test_turn.py` holds both rules.
- **Project fields:** every writer goes through
  `service/project_draft.merge_draft`, never a direct column write; the one
  exception is the person's own edit through MCP `update_project`
  (`edit_fields`). Before adding a writer: that module's docstring.
- **A request holds one database connection at a time.** A dependency that
  reads on a session of its own closes it before it returns
  (`service/auth._user_by_email`): held to the end of the request, it makes
  every route need a second connection, and enough requests at once stop the
  API until the pool times out (`tests/test_auth_releases_connection.py`).
- **Rate limits:** key an address with `client_address(request)`, never
  `request.client.host`, which on the hosted API is the proxy. A guest is a
  user anyone can mint, so a per-user limit carries a per-address one beside
  it (`service/ratelimit.py`).
- **User-aimed fetches** (a pasted URL, a feed, a model endpoint, a media URL)
  go through the resolved-address check: public https, each redirect
  re-checked, a size cap (`service/url_safety.py`, `service/mcp/http.py`,
  `service/compatible._PinnedTransport`).
- **An insights chat sizes the work to the question**: a lookup is a pull and
  the figure in chat, with no verifier, brief or memory write; the rare tools
  (changes, the designed report, helpers) load through `LoadTools`, and the
  data and account tools stay mounted. An unattended run keeps every tool and
  is always a brief. Before changing either: `SIZE_PROTOCOL` in
  `agents/insights/prompts/autonomous.py` and `agents/core/deferred_tools.py`
  (`tests/test_insights_lookup_lane.py`, `tests/test_deferred_tools.py`).
  A Content chat does the same (`agents/content/chat.py`,
  `tests/test_content_chat.py`): a change is one call, and pictures, video,
  publishing and the other mode's writers load on request.
- **An audit finding is held to the crawl.** The model names the `Check` a
  problem rests on; code reads the answer off the whole page or file, gives it
  in the turn, and takes out what it contradicts before publishing. A new rule
  about something a crawl can settle is a `Check`, not a prompt line
  (`agents/audit/evidence.py`, `tests/test_audit_evidence.py`).
- **A connection card waits for the answer**, in every agent. The first
  `RequestConnection` for a connector after each message comes back
  `not_shown`, unless the message named that source, asked to connect, or
  answers an offer made in words. An audit offers in words: its report is
  the answer, and the card waits for a yes. A message typed while a card
  waits passes on it (`_skip_connection_cards`), and is read next. The route
  records what was asked; the binder decides
  (`agents/core/connector_tools.py`, `tests/test_connection_card.py`).
- **A post nobody named is asked about, not drafted.** "New post" carries a
  channel only, so the opening turn is one question with angles, and the
  recovery nudge stays out of it; an unattended draft still writes
  (`ContentRunner.run_draft`, `tests/test_content_v1_runner.py`).
- **The canvas agent is the insights chat's runner with instructions of its
  own, not an agent type.** A session created with `screen: "canvas"` reads
  `agents/insights/prompts/canvas.py` and none of the chat's sections: one way
  of working for an answer, a job or a project, each rule once with its
  reason, and a section only for a tool that is mounted. `BuildReport` and
  `Spawn` are mounted from the start. In a project an analysis is a report,
  and a brief is for a document the person asked for; the format preference
  says so each turn, because alone it read as "write a page". It says what a
  job is for, and the route of a job with several parts, with `SayGoal`
  (`agents/core/goal_tool.py`). **Those instructions say how to work, never
  how to do one job**: a job with steps of its own is a skill, and a job the
  agent should manage unaided is a case in `tests/eval/cases/canvas.py`. Its
  events, storage and thread are the insights chat's, and the flag does
  nothing to an unattended run (`tests/test_canvas_agent.py`). A new agent
  type is for a different authority (tools that spend or publish, a gate held
  in code), and delegation is offered, never required
  (`docs/engineering/agent-engineering.md`, "Shape").
- **A kind of job is a skill on the canvas agent** (`agents/skills`): one
  folder with its steps, whose tools are built by the runner and hidden until
  the agent loads it. A skill carries words, never authority: Accept, spending
  and publishing stay in the tools. The content planner, the post writer and
  visuals are Content's own planner and writer in another chat
  (`agents/content/v1/planner.py`, `writer.py`, put together in `skills.py`),
  never second ones: each keeps a `ContentSession` on the chat, the agent opens
  the dates or the post first, the accept route writes the plan and the post's
  own button publishes it. A type of artifact (`report`, `dashboard`, `app`,
  `document`) brings the craft skills in the same load (`loads` in its file);
  those are never listed as jobs. Before writing one, read "Skills" in `docs/engineering/agent-engineering.md`
  (`tests/test_skills.py`, `tests/test_canvas_posts.py`; `scripts/canvas_eval.py --kind skill`, paid).
- **Video is edited before it is generated.** The canvas's `video-editor` skill
  cuts real footage with the render helper on the person's computer: free, and
  always a new file beside the old one, so no card. `visuals` makes a shot nobody
  filmed and is paid by the second; the skill says which job is which. An agent
  may start five of the helper's jobs (`DeviceJob`), never the two that take a key
  or send a file out, and a cut list it proposes waits for the person's Apply in
  Editor Studio (`agents/tools/video`, `agents/content/v1/video.py`,
  `tests/test_video_tools.py`, whose `live` tests render for real).
- **A picture or clip belongs to whatever names its id**: a slide, a frame on
  the board, a report's Media section, a Markdown brief
  (`duct://assets/<id>`). The tools make them on the person's own key, whatever
  model the chat runs on, and a run or a brief never holds an address: the app
  asks `GET /api/content/assets/{id}`, as a member
  (`app/src/lib/mediaAssets.js`, `tests/test_canvas_media.py`).
- **An agent that holds private numbers opens only addresses that can carry
  none out**: one a search returned or the person pasted, any page of their own
  site, and a plain page of a site they named. Code decides, helpers included;
  a new web tool goes through the same `WebReach` (`agents/core/web_reach.py`,
  `tests/test_web_reach.py`).
- **A chat asks when the answer turns on it.** The ASK posture's first line
  is reworded for a chat (`autonomy_posture(level, chat=True)`); an
  unattended run reads the posture as it was.
- **A content tool's failure reaches the model scrubbed, and a locked
  database is tried again in code.** `_failed` is every tool's last exit;
  only a read or a one-row upsert reruns (`_RUNS_AGAIN`), never a tool that
  spends or posts (`agents/content/tools.py`).
- **An improvement to one agent is owed to every agent**: the date, the
  composer's effort, the person's connected tools and folders. The list, and
  what a new agent wires for it, is "What every live agent gets" in
  `docs/engineering/agent-engineering.md` (`tests/test_agent_defaults.py`).
- **What a chat changes stays in the chat.** An unattended insights run (a
  scheduled brief, a report, a replay) is built as it was before the chat
  learned to size its work: its prompt, its turn, its verifier and its tool
  descriptions, to the byte. The brief eval fell from about 73% to 1 in 6
  with the chat's wording in every prompt (2026-12-09), so a sentence
  reworded for a chat goes in `_CHAT_WORDING`, never into the shared
  constant, and anything else hangs off the runner's `chat` flag. One rule is
  in every prompt on purpose, `THIRD_PARTY_RULE` (`agents/core/third_party.py`):
  an unattended run reads the same strangers' words with nobody watching. Content
  keeps one base prompt and cuts the chat's out of it by its headings, so
  renaming a heading there raises.
- **What a chat's project can reach rides in its turn**: the entity catalog
  of its connected sources is inside `<data_sources>`, not in the chat's
  system prompt, and the verifier's per-project facts are appended to its
  task by code (`task_brief_middleware`).
- **The composer's tier and effort answer the message they are sent with**, in
  every agent and mid-chat: the route calls `redial`, and the runner builds its
  agent again on the same thread. A new agent calls `arm` where it resolves its
  model (`agents/core/dials.py`, `tests/test_dials.py`).
- **Models only through `agents/core/lc.py`**: a runner never calls
  `init_chat_model` or drives `astream` itself, and a one-shot typed answer
  goes through `structured_output`.
- **A job the canvas agent finished is read once more before its turn ends.**
  A turn that stated a goal (`SayGoal`) is graded by one call on the
  verifier's model against seven fixed criteria, and a failure sends the agent
  back once with Duct's note: never the person's message, and never shown,
  stored or read as their words. A lookup, an unattended run, the insights
  chat, a helper and the verifier are never graded. A grader that fails
  leaves the answer, and its call is billed once under `check`. The runner's
  `answer_check=False` is for the eval arm that measures it
  (`agents/core/answer_check.py`, `tests/test_answer_check.py`).
- **A model that declines fails the turn, as a code.** A refusal is a 200
  with a stop reason, so a turn used to end on an empty bubble. Every loop
  built through `deep_session.py` raises `ModelRefused` (`ErrorCode.REFUSED`),
  outside the retry and the fallback, so neither sends the request again. A
  sub-agent's comes back to its parent as the `task` result, a helper's
  through Spawn (`agents/core/refusal.py`, `tests/test_refusals.py`).
- **Every model call is billed once.** A call outside a turn runs inside
  `billed(emit)`, or `recorded(...)` where there is no session
  (`tests/test_billing.py`).
- **Duct adds up a pull; the model quotes the sum.** A new averaged catalog
  field declares `ratio` or `weight`, or `tests/test_insights_totals.py`
  fails (`agents/insights/totals.py`). The same for a table a person attaches to
  any chat (`agents/core/attachments.py`): the counts and how to read them ride
  with the message, never in a system prompt. What two ad tools each claim is
  named there as two figures, because a general rule was not enough.
- **No approve or apply tool**, in any harness or on the MCP server. Autonomy
  changes how often an agent interrupts, never what may auto-apply:
  `service/execution/policy.py` decides and does not consult the model.
- **MCP server tools** declare `scope`, `read_only` and `open_world`, a write
  leaves `common.record_write`'s activity row, and none approves, applies,
  publishes, connects or touches credentials, whatever is granted
  (`service/mcp_server/__init__.py`).
- **The MCP playbook is the insights chat's prompt, never the scheduled
  brief's**: a person is waiting behind the calling agent, so a number is one
  fetch and an answer, and a brief is told before it is saved. It fits one
  tool reply: memory is cut first, then the catalog, never the request
  (`service/mcp_server/playbook.py`, `tests/test_mcp_reports_tools.py`).
- **MCP client:** two fixed agent tools, never one per server tool, and only a
  trusted preset's `readOnlyHint` is believed (`service/mcp/__init__.py`).
- **Folders on the person's computer:** the cloud never holds a path on the
  disk, only a mount name and the shell's grant id; each file operation is one
  `device_call` on an in-process Future, never an interrupt; there is no shell
  and no delete for good, and a failure reaches the model as a code. Moving a
  file to the Trash and editing one Duct did not make wait for the person's
  yes on the approval card (a pause, `agents/core/device_backend.py`). A chat's folders
  are kept in its conversation's `meta`, so a reopened chat has them again
  (`agents/core/device.py`, `tests/test_device_bridge.py`). The insights and
  Content chats have them. A picture or clip comes out only through Content's
  `import_from_folder`, which saves it beside what Duct generates; a picture is
  redrawn first, which drops where it was taken
  (`agents/content/folder_import.py`).
- **Editor Studio:** the recording stays on the person's computer, so a video
  row is text: never the file, never a path outside the attached folder. A
  cut list is a proposal until a member's `POST .../apply`, which names the
  list their computer compiled and is refused when the list on record is
  another (`service/editor.py`, `tests/test_editor.py`). A finished video
  goes to a scheduler from that computer: Duct asks where the file goes
  (`Publisher.upload_ticket`), keeps the scheduler's name for it on the row
  and never takes it back from the page, and posts on a member's click.
  Which scheduler carries which video is `PublisherSpec.video`; the editor
  names none (`service/editor_publish.py`, `tests/test_editor_publish.py`).
- **Connectors:** a new reporting connector is an `Endpoint` plus an
  `ApiError` subclass over `service/rest.py`, registered in
  `service/connectors.py`; no Google token reaches a client.
- **Vendors:** a new user-facing vendor key is one `VendorKey`
  (`service/vendor_keys.py`); a request spends the project owner's key, and
  the instance's only where `allow_server_provider_keys()` holds.
- **A figure in a post has a source**, or the writer sends the draft back once
  and then names it (`agents/content/claims.py`). What a session was told comes
  off its thread through `tool_sources_middleware`, and the agent's own words
  are never in it: a tool that quotes the post back joins `OWN_WORDS`.
- **Schedulers:** a new one is an adapter, a `PublisherSpec`, a `VendorKey` and
  a transport fake (`service/publishers/__init__.py`). Nothing goes live
  without the person's click.
- **Artifacts:** a new agent writes an adapter for `service/artifact_store.py`,
  never a second persistence path.
- **A page the insights agent files is published.** A brief written with
  `write_file` sits in scratch space nobody can open, while the reply says it
  is on the board; the runner publishes it when the turn ends, in a chat and
  in a scheduled brief (`agents/insights/scratch_pages.py`,
  `tests/test_scratch_pages.py`).
- **A file on the canvas is a frame as itself.** One the person attaches to a
  canvas message is kept before the message is answered
  (`routes/agents._files_to_board`), and a CSV, TSV, JSON or SVG the agent
  writes is kept when the turn ends (`FILE_TYPES` in `scratch_pages.py`), both
  as an artifact of kind `file` (`service/artifact_store.store_file`: the same
  name is the next version, the same bytes nothing). Its bytes are served only
  through the membership-checked artifact routes, under a sandbox CSP
  (`tests/test_board_files.py`). Off the canvas nothing is kept.
- **FetchData names the year when a window is an old version of a recent one**
  (`year_check` in `agents/insights/fetchers.py`): a model told today's date
  still types last year's, and the figures look right.
- **A run of an artifact is held to the artifact's own schema**
  (`agents/artifacts`, `agents/insights/artifact_run.py`): what the layout
  cannot draw is taken out and noted, anything wrong gets one repair turn
  with the exact errors, and a run that still fails is not stored.
  `agents/artifacts/_bundle.py` is generated from `app/src/artifacts/` by
  `npm --prefix app run artifacts:build`; never edit it, and
  `tests/test_artifact_runs.py` fails when it is stale. What the format is:
  [`docs/engineering/artifact-format.md`](../docs/engineering/artifact-format.md).
- **A report the agent designs is a page it writes, or sections, never a
  layout** (`agents/artifacts/runtime.py`, `agents/artifacts/page.py`, the
  insights chat's `BuildReport`). A page is a `static` artifact: Duct derives
  the schema from its run, refuses a page that loads anything or types in a
  figure the run lacks, and a refresh writes a new run for the same page.
  Sections name catalogue blocks; Duct builds the layout and derives the
  schema, and a new block in its `CATALOGUE` is one the app's `BLOCKS` draws.
  A new design is held to the story shape (a verdict of 12 words, short
  titles, verbs first), and a new page to the reading budgets of the
  `readability` skill (`check_reading`: 250 words of prose, 25 a line, each
  figure under three times); a refresh is held to neither (`tests/test_designed_reports.py`). A revision or a
  repair of a page or app is `edits` against the last refused attempt or the
  stored report, never a resend, and every check runs on the result
  (`agents/artifacts/patch.py`). One built only from an
  attached file or a web page cannot go on a weekly refresh: `can_refresh`,
  checked by `routes/schedules.py` (a 422) and mirrored by the app
  (`tests/test_report_refresh.py`).
- **A report forms on the canvas while it is written.** The canvas chat
  passes `ReportDrafts` to `stream_agent`, which hands it BuildReport's
  arguments parsed so far (`ToolArgStream` in `agents/core/lc.py`), sent as
  `tool_activity` of kind `draft`. Nothing else passes `drafts`, so an
  unattended run and the insights chat emit nothing new; the schema's field
  order is what puts the verdict first, and `eager_input_streaming` on the
  canvas's BuildReport is what makes Anthropic send it before the whole run
  is written (`tests/test_report_drafts.py`).
- **An app the agent builds is BuildReport's third form, never a second
  tool** (`agents/artifacts/app.py`, `build_app_report`): React source and a
  run, stored as a `react` artifact with the page report's envelope, derived
  schema, version chain and refresh. The backend runs no JavaScript: it
  refuses what it can read off the source (an outside load, an import that is
  not React or one of the app's files, storage, a run figure copied in, rows
  rendered with no `.slice(0, …)` or more than 10 on open, a symbol-only button
  with no `aria-label`), and
  the app compiles and draws it. A refresh writes a run and never the source
  (`tests/test_react_apps.py`).
- **An app reaches anything only through its host, as tools it declared**
  (`service/app_host`, `POST /api/user/apps/{id}/call`): Duct's read tools on
  the app's own project (the host's project id, never the app's), its storage
  (key-value and SQLite in `app_store_entries`, capped here), the web by
  `WebReach`, `propose_change` (a change set with `source="app"`, never
  applied) and a viewer's own read-only MCP tools only after that viewer's
  per-app grant, with that app's storage kept per viewer and no web or
  proposals beside it. `manifest.capabilities` is checked at build
  (`check_capabilities`) and on every call; a new tool is a catalogue entry
  (`service/app_host/catalogue.py`), and one that writes or opens the network
  is a security decision (`tests/test_app_host.py`).
- **A helper the agent brings in (Spawn) reaches tools by capability name**,
  never by tool name, and only the chat's own tools: nothing on
  `CAPABILITY_TOOLS` asks, pauses, proposes, publishes or remembers, and a
  helper cannot spawn (`agents/insights/spawn.py`, `tests/test_spawn.py`).
- **A helper in the background is still the lead's, and never outlives it.**
  On the canvas `Spawn` takes `background`, and `WaitForHelpers`,
  `SteerHelper` and `StopHelper` look at one, redirect it and end it. The
  session's `Roster` holds them: whatever is still running when the turn ends
  or the chat closes is stopped by code, never by a prompt line. A report
  nobody collected (a turn parked on a question never ends, so its helpers
  finish) reaches the lead's next model call once, as Duct's note; a helper
  never starts a turn or answers for the person. A helper's
  own calls are stored with the Spawn call they belong to (`parent_id`), so a
  reopened thread draws them under it, and a helper whose model declines says
  so to the lead as its result (`agents/core/refusal.py`).
- **Run status** has one writer, the recorder (`agents/core/persistence.py`);
  never set it from a runner.
- **Configuration names are shared across processes.** `POSTHOG_API_KEY` is
  read here and by the desktop sidecar; `GOOGLE_DESKTOP_OAUTH_CLIENT_SECRET`
  here and in the Tauri shell (`option_env!`). One value in `.env.local` serves
  all of them: never a `DUCT_`-prefixed variant for the desktop half.

## Agents

```
agents/
├── engines.py, models.py, tiers.py — which model, on whose key, at what price
├── registry.py                     — each agent's ContextSpec
├── core/      — the ports: sessions and events, the LangChain adapter (lc.py),
│                the shared assembly and loop (deep_session.py), turn building,
│                errors, and the memory/artifact/connector/web/MCP tool binders
├── insights/  — paid ads and organic growth briefs; v1/ is the deepagents runner
├── audit/     — the SEO audit; v1/ is the create_agent-rung runner
├── content/   — Content Studio: plans, posts, slides, scoring, publishing; v1/ runner
├── editor/    — Editor Studio: the cut list for a recording and its publishing kit;
│                one structured call each, no loop, every cut held to its words
├── skills/    — the jobs the canvas agent loads: library/<name>/SKILL.md
├── brand/     — what a project says about how it shows up: channels, guides, voice
└── tools/     — tools any agent may mount: pictures and clips, TikTok search,
                 staged execution
```

`core/`, `brand/` and `tools/` never import an agent
(`tests/test_harness_boundaries.py`). A shared tool that has to know where its
result goes takes a small port the agent fills in, as `tools/media.py` does
with `MediaHome`.

Every module in `content/` and `insights/` opens with a docstring saying what
it owns; read it before changing that module.

Every agent's session lifecycle runs through `routes/agents.py`
(`POST /api/agents/{type}/sessions` → stream → messages). Beside it:
`POST /api/insights/generate` (the unattended brief), `POST
/api/audit/run/stream`, and `/api/content/*` (CRUD, brand, the slide-render
bridge; `plan/stream` and `post/stream` drive the same runner). Agent types do
not call each other; a cross-agent hand-off is the app's. Two binders cross over:
content mounts insights' `FetchData` (`agents/insights/data_tools.py`), and the
canvas agent mounts content's planner and writer as skills (`agents/content/v1/skills.py`).

## Agent ports: the harness boundary

We rent a harness; we do not marry one. The port table is in
`agents/core/ports/__init__.py`; read it before touching a framework. The
import rule and its test are in the root `AGENTS.md`. The boundary rules:

- **Never write an `AgentHarness` interface.** Harnesses differ in capability,
  not just API shape; only the boundary is standardized.
- **Write the adapter on the second implementation, not the first**
  (`PauseFn` is the worked example, in the ports docstring).
  `agents/core/memory_tools.py` is the reference binder shape.
- **What the user may watch is one allowlist** (`ACTIVITY_TOOLS` in
  `agents/core/activity.py`): structured fields, no prose, and every runner
  wires `activity_hooks` (`tests/test_tool_activity.py`). A new tool goes on
  it unless it has a better row of its own.
- **A durable thread is the conversation.** Key a LangGraph thread on the
  conversation id, never a session id, so a resume continues the thread and a
  parked pause comes back flagged `replay`.
- **A failure is a code before it is a message** (`classify_error` in
  `agents/core/errors.py`). Never `str(exc)` to a client.
- **Pick the lowest rung that works**: one structured call, a fixed workflow,
  `create_agent`, then `deepagents` only for what it adds. Each runner's
  docstring says which features it spends. Build every graph through
  `agents/core/deep_session.py` (`tests/test_agent_assembly.py`).
- **`deepagents` is pinned exactly** in `pyproject.toml` (the reason is beside
  the pin); `tests/test_deepagents_harness.py` is the upgrade gate.

**Before adding an agent or changing one (a prompt, a tool, a model default, a
middleware, a LangChain bump), read
[`docs/engineering/agent-engineering.md`](../docs/engineering/agent-engineering.md).**
It holds each rule with the primitive behind it and the test that enforces
it, the add and change checklists, the eval gate, and the open gaps. Before
designing a lifecycle feature (pauses, errors, steering, compaction), read
[`agent-harness-references.md`](../docs/engineering/agent-harness-references.md).

## Reviewing a session and a prompt

- **After any prompt change, `make dump-prompts`.** It renders every system
  prompt and a sample turn to `docs/engineering/agent-prompts.md`; its output
  stays deterministic (no timestamps, no run ids), or `--check` fails on every
  unrelated PR.
- **After a change to how an agent reasons, plans or lays out its work**, offer a
  QA run (`make qa SCENARIO=<name>`, five to ten minutes and real money): an
  agent plays a customer and judges the result
  ([`qa-agent.md`](../docs/engineering/qa-agent.md)). Ask before spending; read
  a first FAIL yourself before acting on it.
- **The QA agent is one core with thin ways in** (`tests/eval/qa/loop.py`,
  `target.py`): the CLI, `@pytest.mark.qa` (implies `live`), the MCP server
  (`qa_agent.py mcp`) and the desktop test all reach it. Personas, behaviours
  and judges' rubrics are `SKILL.md` files in `tests/eval/qa/skills/`, so a
  rule changes there, not in Python; a paid call takes a budget, and INVALID
  means the simulated customer broke character, not that Duct failed
  ([`qa-core.md`](../docs/engineering/qa-core.md)).
- **To review a real run**, `make session-bundle ID=<id>` pulls it, the
  `session-audit` skill is the procedure, and `make session-replay
  BUNDLE=<dir>` re-runs it on its own data with today's prompt (a real model
  call). The bundle is customer data: it goes in the private audit home, never
  here.
- **To count wrong figures over a replay set**, `scripts/derived_figures.py`
  sorts every figure of each brief into quoted, derived, near-miss and
  unexplained, and writes the last two to a grading sheet in the audit home;
  its docstring is #543's measurement procedure.
