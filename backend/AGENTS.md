# Duct Backend — agent instructions

Python 3.12, FastAPI, SQLModel, Alembic. The backend reads client-owned
sources, runs the agents, and serves JSON and SSE; the app renders every page.
An agent's artifact (a brief in HTML or Markdown) is content the model writes,
stored and served as data, never a page this API renders.

This file holds the rules every backend task needs. Each module's docstring
describes that module, material spanning modules is in `docs/engineering/`,
and a topic only some tasks touch is a path-scoped rule (listed under
"Agents").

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

## Rules that span modules

Each is one rule; the module named carries the detail.

- **No approve or apply tool**, in any harness or on the MCP server. Autonomy
  changes how often an agent interrupts, never what may auto-apply:
  `service/execution/policy.py` decides and does not consult the model.
- **The scheduled brief is the product, and an unattended run never blocks on
  a person.** `AutonomousInsightsRunner.run_once` (and every scheduled run)
  mounts no question or pause tool, and the prompt says nobody is there to ask:
  a question that cannot be asked becomes a stated assumption.
- **Memory:** `remember()` is the only write, `search()` the only read, and
  every project read goes through `shared_rows()`, never `project_id ==`
  alone. Everything else about memory: `service/memory.py`.
- **Turn order:** per-user and per-project text (memory included) goes in the
  USER turn, never the system prompt, and `BLOCK_ORDER` is stable-first on
  purpose (a cache decision; don't tidy it). An agent declares a `ContextSpec`
  in `agents/registry.py`. Before adding a block: `agents/core/turn.py`
  (`tests/test_turn.py`).
- **Project fields:** every writer goes through
  `service/project_draft.merge_draft`, never a direct column write; the one
  exception is the person's own edit through MCP `update_project`
  (`edit_fields`).
- **Run status** has one writer, the recorder (`agents/core/persistence.py`);
  never set it from a runner.
- **Artifacts:** a new agent writes an adapter for `service/artifact_store.py`,
  never a second persistence path.
- **Models only through `agents/core/lc.py`**: a runner never calls
  `init_chat_model` or drives `astream` itself, and a one-shot typed answer
  goes through `structured_output`. **Every model call is billed once**: one
  outside a turn runs inside `billed(emit)`, or `recorded(...)` where there is
  no session (`tests/test_billing.py`).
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
- **Connectors:** a new reporting connector is an `Endpoint` plus an
  `ApiError` subclass over `service/rest.py`, registered in
  `service/connectors.py`; no Google token reaches a client.
- **Vendors:** a new user-facing vendor key is one `VendorKey`
  (`service/vendor_keys.py`); a request spends the project owner's key, and
  the instance's only where `allow_server_provider_keys()` holds.
- **Schedulers:** a new one is an adapter, a `PublisherSpec`, a `VendorKey` and
  a transport fake (`service/publishers/__init__.py`). Nothing goes live
  without the person's click.
- **Configuration names are shared across processes.** `POSTHOG_API_KEY` is
  read here and by the desktop sidecar; `GOOGLE_DESKTOP_OAUTH_CLIENT_SECRET`
  here and in the Tauri shell (`option_env!`). One value in `.env.local` serves
  all of them: never a `DUCT_`-prefixed variant for the desktop half.

## Tests

- **`make test` stays offline and under two minutes.** It is the gate on every
  merge and what an agent runs after every change.
- **A test that needs a provider key, a network or a binary on `PATH` is marked
  `live`.** A `skipif` on the key is not a gate: `get_configs()` reads
  `backend/.env.local`, so a developer with a key there fires a paid call.
- **The offline suite needs no env file**, and `make test` runs it without one
  (`DUCT_ENV_FILE=/dev/null`), as CI does; a plain `pytest` loads `.env.local`
  and hides a test that leans on a key there. A test that needs a key makes
  its own: `Configs(credentials_encryption_key=...)`.
- **The offline suite cannot open a socket** (`no_network` in
  `tests/conftest.py`, loopback included); a test that forgets to fake its
  transport fails naming the seam.
- **Drive the real V1 loop with the fakes in `tests/fakes.py`** and the
  `emitted` fixture; assert on events, tool names and payloads, never on
  prompt prose. A new fake goes there, at the seam the vendor gives you, and a
  new fetcher ships with a request-shape test one layer down (the transport,
  not the client); which fake for which connector is that file's docstring.

## Before adding a table, an event kind or a log

Name which existing store already records it, and propose new storage only
when none does. Four overlap on purpose and each answers one question:

| Question | Store |
|---|---|
| what was said, what did each tool return | `agent_events` |
| who did what to a project, when | `activity_logs` |
| what state is a change in right now | `execution_change_sets` |
| what the agent knows and cannot re-derive | `project_memories` |

The full list is [`docs/engineering/data-model.md`](../docs/engineering/data-model.md)
(`tests/test_data_model_doc.py` fails when a new table is missing). On
2026-09-24 a "decision event" was designed while `activity_logs` already
recorded every one: the gap was the reader, not the record.

## Migrations

- **Create a revision with autogenerate**, never by hand: `alembic revision
  --autogenerate -m "..."` or `python scripts/migrations.py revision ...`, and
  review its output, especially renames and server defaults. **Import a new
  model in `models/__init__.py`**, or autogenerate cannot see it.
- **Additive and reversible**, with a working `downgrade`, and SQLite-safe
  (below): `sa.JSON().with_variant(...)`, `alter_column` inside
  `op.batch_alter_table`.
- **Railway applies them on deploy** (`preDeploy` in `.railway/railway.ts`).
  CI's `migrations` job applies the chain to an empty Postgres 16, runs
  `alembic check` and undoes the newest once; `make check-migrations` is the
  same locally. The offline suite runs on SQLite and sees none of it.
- **Against the managed database**, from `backend/`: `alembic upgrade head`,
  `current`, `heads`. The URL in `.env.local` is the Railway TCP proxy, whose
  host does not resolve inside the command sandbox: run these unsandboxed.

## Desktop (local sidecar) mode

The same app runs on the user's machine as a sidecar of the Tauri shell. The
shell's half is in `desktop/AGENTS.md`; the contract is the `local_server.py`
docstring. The backend's half:

- **Entrypoint:** `local_server.py` sets `DUCT_LOCAL=1`, binds 127.0.0.1 on an
  OS-assigned port, and resolves the data dir (`utils/appdirs.py`, `0700`;
  `--data-dir` or `DUCT_DATA_DIR`). `Configs._apply_local_mode_defaults` fills
  SQLite at `<data_dir>/duct.db`, uploads and `init_db_on_startup=False`, each
  only when unset.
- **The sidecar runs the same Alembic migrations as the deployment**
  (`ensure_schema()` in `db/migrate.py`, over a SQLite database it owns), so
  **every new revision must be SQLite-safe**
  (`tests/test_desktop_migrations.py`).
- **The local API key** comes from the shell's keychain as
  `DUCT_LOCAL_API_KEY` (headless: a `0600` `<data_dir>/local-api-key`) and is
  exported as `DUCT_API_KEY`, so `validate_api_key` applies unchanged; it only
  stops other local processes driving the sidecar
  (`docs/engineering/credential-storage.md`).
- **Read secrets through `get_configs()`, never `os.environ` at request
  time.** Once `Configs` is cached, `scrub_secrets_from_environment()` removes
  every `SECRET_ENV_NAMES` entry from the process environment.
- **JSON columns use `models/columns.py`'s `json_column()`** and timestamps
  `utc_datetime()`: raw JSONB fails to compile on SQLite, and SQLite drops the
  timezone. Ruff's TID251 bans the raw type. **Never name a module
  `models/types.py`**: it shadows the stdlib `types`.
- **A file read from beside a module** (`agents/knowledge/`,
  `agents/skills/library/`) reaches the freeze only through `datas` in
  `duct_sidecar.spec`; the hosted image holds the whole folder and never shows
  the gap (`tests/test_sidecar_spec.py`). A new `datas` folder also joins
  `DATA_DIRS` in `desktop/scripts/ensure-sidecar-fresh.mjs`, or an edit to it
  never refreezes.

## Stack and shared helpers

- **Agents:** one harness, LangChain 1.x / `deepagents` (V1); `resolve_engine`
  folds any stored engine string back to `v1`. Why V2 and V3 went, and which
  resolver picks the model and the key: `agents/engines.py`.
- **A capability the running model may not have is a Duct tool**, never a
  provider feature: web search and fetch (`agents/core/web_tools.py`), images
  and video (`service/images/`, `service/videos/`), document text
  (`service/documents.py`), MCP servers (`service/mcp/`). The one exception is
  Anthropic's web search, bound only there (`tests/test_web_search.py`).
- **Whether a model reads images is per model, never per provider**
  (`MODEL_SEES_IMAGES` in `agents/models.py`; an unknown id is blind), because
  a gateway fronts both kinds; how images reach the model: `agents/core/lc.py`.
- **A ChatGPT plan is a live OpenAI credential** (`agents/core/codex.py`); a
  Claude subscription is not, so Claude needs an API key everywhere.
- **Ingestion:** direct vendor clients (`google-ads`, `google-analytics-data`,
  `google-api-python-client`) and `service/rest.py` for the REST connectors.
- **Data and auth:** PostgreSQL on Railway, SQLite in the sidecar; JWT for
  users, Google OAuth for connector linking, a GitHub App (or a pasted
  fine-grained token) for GitHub. Email is one seam, `service/email/`
  (`send_email`); only `service/email/providers/` names a vendor.
- **Observability:** PostHog only through `service/analytics.py` (privacy
  mode), OpenTelemetry spans per turn, model call and tool call
  (`agents/core/telemetry.py`, off unless `OTEL_EXPORTER_OTLP_ENDPOINT` is set;
  locally `scripts/jaeger.sh`). Every log line carries a request id (from
  `X-Request-Id` or minted, echoed back; `AccessLogMiddleware` in `server.py`),
  an agent run logs under the id of the request that created its session, and
  each turn ends with a `turn 198.0s: 4 tool calls …` line naming the slowest
  three.
- **Response headers:** `utils/security_headers.py` locks every response down;
  a route that needs a different value sets the header itself
  (`tests/test_security_headers.py`).
- **Hosting and CI:** Railway, auto-deploying from `main`;
  `.railway/railway.ts` configures Railway (applied by hand, see its README),
  `railpack.json` the builder. Before editing either, read
  `tests/test_railway_config.py`: the two lines it holds took production down
  for three months. `backend.yml` runs Ruff, pytest and the migrations job on
  every PR and push to `main`.
- **Shared helpers, before writing a local copy** (each replaced a family of
  duplicates; extend them when they don't fit): `utils/dates.py` (`utcnow()`,
  `now_iso()`, `parse_iso()`, `last_n_days()`; Ruff refuses a naive
  `datetime.now()`), `utils/strings.py` (`slugify()`, `titleize()`),
  `utils/formatting.py` (`money()`, `number()`, `percent()`, `multiplier()`,
  `safe_divide()`), and `service/rest.py` for retry, backoff and pacing.

## Agents

```
agents/
├── engines.py, models.py, tiers.py — which model, on whose key, at what price
├── registry.py — each agent's ContextSpec
├── core/      — the ports: sessions, events, lc.py, deep_session.py, turns,
│                errors, the memory/artifact/connector/web/MCP tool binders
├── insights/  — paid ads and organic growth briefs, the canvas agent; v1/
├── audit/     — the SEO audit; v1/ is the create_agent-rung runner
├── content/   — Content Studio: plans, posts, slides, scoring, publishing; v1/
├── editor/    — Editor Studio: a recording's cut list and publishing kit, one
│                structured call each, no loop, every cut held to its words
├── skills/    — the jobs the canvas agent loads: library/<name>/SKILL.md
├── brand/     — how a project shows up: channels, guides, voice
└── tools/     — any agent may mount: pictures and clips, TikTok search,
                 staged execution
```

`core/`, `brand/` and `tools/` never import an agent
(`tests/test_harness_boundaries.py`); a shared tool that has to know where its
result goes takes a small port the agent fills in (`MediaHome` in
`tools/media.py`). Every module in `content/` and `insights/` opens with a
docstring saying what it owns: read it first.

Sessions run through `routes/agents.py` (`POST /api/agents/{type}/sessions` →
stream → messages); beside it, `POST /api/insights/generate` (the unattended
brief), `POST /api/audit/run/stream` and `/api/content/*` (CRUD, brand, the
slide-render bridge; `plan/stream` and `post/stream` drive the same runner).
Agent types do not call each other; a hand-off is the app's. Three binders
cross over: content mounts insights' `FetchData`
(`agents/insights/data_tools.py`), and the canvas mounts content's planner and
writer (`agents/content/v1/skills.py`) and the audit's crawl and report tools
(`agents/audit/v1/canvas.py`).

**Read the rule for the area before changing it** (Claude Code and
Antigravity load them by path; everyone else, open them):

- Prompts, tools or turns of any agent: `.agents/rules/backend-agents.md`
- The canvas agent, its skills or Spawn: `.agents/rules/backend-canvas.md`
- Reports, apps, the app host, board files: `.agents/rules/backend-reports.md`
- Content, Editor Studio, video, media, attached folders:
  `.agents/rules/backend-content.md`
- The MCP server or client: `.agents/rules/backend-mcp.md`

## Agent ports: the harness boundary

We rent a harness; we do not marry one. The port table is in
`agents/core/ports/__init__.py`; read it before touching a framework.

- **Never write an `AgentHarness` interface.** Harnesses differ in capability,
  not just API shape; only the boundary is standardized.
- **Write the adapter on the second implementation, not the first**
  (`PauseFn`, in the ports docstring). `agents/core/memory_tools.py` is the
  reference binder shape.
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
  `create_agent`, then `deepagents` only for what it adds; each runner's
  docstring says which it spends. Build every graph through
  `agents/core/deep_session.py` (`tests/test_agent_assembly.py`).
- **`deepagents` is pinned exactly** in `pyproject.toml`;
  `tests/test_deepagents_harness.py` is the upgrade gate.

**Before adding or changing an agent (a prompt, a tool, a model default, a
middleware, a LangChain bump), read
[`agent-engineering.md`](../docs/engineering/agent-engineering.md)**: each rule
with its primitive and test, the checklists, the eval gate. Before designing a
lifecycle feature (pauses, errors, steering, compaction), read
[`agent-harness-references.md`](../docs/engineering/agent-harness-references.md).

## Reviewing a session and a prompt

- **After any prompt change, `make dump-prompts`** (to
  `docs/engineering/agent-prompts.md`). Its output stays deterministic (no
  timestamps, no run ids), or `--check` fails on every unrelated PR.
- **After a change to how an agent reasons, plans or lays out its work**, offer
  a QA run (`make qa SCENARIO=<name>`, five to ten minutes and real money; an
  agent plays a customer and judges the result): ask before spending, and
  read a first FAIL yourself before acting on it
  ([`qa-agent.md`](../docs/engineering/qa-agent.md); its personas and rubrics
  are `SKILL.md` files in `tests/eval/qa/skills/`, so a rule changes there,
  not in Python: [`qa-core.md`](../docs/engineering/qa-core.md)).
- **To review a real run**, `make session-bundle ID=<id>` pulls it, the
  `session-audit` skill is the procedure, and `make session-replay
  BUNDLE=<dir>` re-runs it on its own data with today's prompt (a real model
  call). The bundle is customer data: the private audit home, never here. To
  count wrong figures over a replay set, `scripts/derived_figures.py` (its
  docstring is the procedure; the grading sheet goes in the audit home too).
