# Agent and editor setup, and the traps behind the rules

**Author:** Shirish Kadam · **Updated:** 2026-12-14

How skills, the plugin, MCP servers and the editor configs are wired, and the
incidents behind the root `AGENTS.md` rules on git and the dev stack. Read it
before adding a skill, changing the plugin, or editing an MCP or editor config.

| You are about to… | Read |
|---|---|
| Add or rename a contributor skill | [One skill, one folder](#one-skill-one-folder-a-symlink-per-harness) |
| Add a skill for Duct's users, or bump the plugin | [User skills ship three ways](#user-skills-ship-from-skills-three-ways) |
| Add or change an MCP server | [MCP configs are copies](#mcp-configs-are-copies-kept-by-hand) |
| Edit `.vscode/`, `.zed/`, Codex or Copilot config | [Codex, Copilot and the editors](#codex-copilot-and-the-editors) |
| Understand a git rule, or a branch switch that half-failed | [Why the git rules exist](#why-the-git-rules-exist) |
| Read a failing dev server without restarting it | [Debugging the local stack](#debugging-the-local-stack) |

## One skill, one folder, a symlink per harness

Contributor skills and scoped rules live once under `.agents/`, following the
cross-client Agent Skills convention. Each harness that scans only its own
directory gets a symlink to that folder or file.

```
.agents/skills/<name>/SKILL.md   # canonical: edit here
.claude/skills/<name>  -> ../../.agents/skills/<name>
.cursor/skills/<name>  -> ../../.agents/skills/<name>

.agents/rules/<name>.md          # canonical: edit here
.claude/rules/<name>.md -> ../../.agents/rules/<name>.md
```

| Harness | Finds skills & rules in |
|---|---|
| Antigravity, Codex, Copilot, OpenCode, Zed | `.agents/skills/` directly (and `.agents/rules/*.md` in Antigravity) |
| Claude Code, Cursor | their own directory only, following a symlinked folder or file |

- **A skill is a directory holding a file named exactly `SKILL.md`.** The old
  flat `.claude/skills/<name>.md` layout was never supported: Claude Code
  found none of those skills.
- **Every contributor skill carries `metadata: internal: "true"`** in its
  frontmatter. The `skills` CLI scans `.agents/skills/` as well as `skills/`,
  so a skill without the line is offered to every user who installs Duct's.
- **Symlink, never copy.** Copies drift.
- **A rule says when it loads.** It opens with frontmatter: `trigger: glob`
  plus `globs:` for Antigravity, which silently drops a rule without a
  trigger, and `paths:` for Claude Code, which otherwise loads it every
  session. A rule is where an area's `AGENTS.md` sends detail only some tasks
  need, with a one-line pointer left behind for the tools that read no rule
  folder (Codex, Cursor).

**Done when:** the folder holds `SKILL.md` with the `internal` line, the
symlinks resolve, and `make check-docs` passes: `scripts/check_agents_md.py`
holds every rule's frontmatter and symlink, and every `AGENTS.md` chain to
the 32 KiB Codex reads.

## User skills ship from `skills/`, three ways

`skills/` holds skills **for Duct's users**, installed into their own
repositories. They must work in any repository, so they name no path, script
or convention of this one. They carry no `internal` line, since with it nobody
is offered them, and get no `.claude/` or `.cursor/` symlink.

The same folder is also a plugin, so it ships three ways:

| Channel | Install | Manifest |
|---|---|---|
| Skills CLI | `npx skills add 5hirish/duct` | none |
| Claude Code | `/plugin marketplace add 5hirish/duct` | `skills/.claude-plugin/plugin.json`, `"skills": "./"` finds every folder |
| Codex | `codex plugin marketplace add 5hirish/duct` | `skills/.codex-plugin/plugin.json`, an explicit array (`["./launch-check"]`) |

- **Add each new user skill to the Codex array.** Codex 0.167 loads nothing
  from `"./"` (tried), so a skill missing from the array never reaches Codex.
- The marketplace catalogues are `.claude-plugin/marketplace.json` and
  `.agents/plugins/marketplace.json` at the root.
- **`skills/README.md` must say everything the plugin runs, fetches and
  sends.** The Claude directory's scan rejects a plugin whose README leaves
  something out.
- The skill pins `getduct@<version>`; `cli/test/catalog.test.js` keeps the pin
  equal to the CLI's version.

**Done when:** `claude plugin validate ./skills` and `claude plugin validate .`
both pass, and `make check-cli` is green.

## MCP configs are copies, kept by hand

No shared MCP file can exist, because every client spells it differently.
`.mcp.json` is the project list (Claude Code asks to trust it on first use);
the others are hand-made copies of the same set.

| File | Client | Key | Credentials |
|---|---|---|---|
| `.mcp.json` | Claude Code | `mcpServers` | `${VAR}` |
| `.cursor/mcp.json` | Cursor | `mcpServers` | `${env:VAR}` |
| `.agents/plugins/duct-mcp/mcp_config.json` | Antigravity | `mcpServers` (no `type`) | `variables` prompt on the `duct-mcp` plugin page |
| `.zed/settings.json` | Zed | `context_servers`, among its other settings | none: Zed expands nothing, so a server needing a token has no `env` block and reads it from the shell Zed was launched from |
| (not kept here) | VS Code, Codex | `servers`; TOML | |

> **Rule:** never write a real token into any of them. This repository is
> public.

**The `github` server carries a header on purpose.** GitHub's OAuth server
publishes no `registration_endpoint`, so dynamic client registration fails:
`Incompatible auth server: does not support dynamic client registration`.
From OpenSEO, Figma or Railway that message is a client-side fault, since they
support it. From GitHub it is real.

The fix is a bearer token: export `GITHUB_MCP_TOKEN` (a fine-grained personal
access token with only the repo scopes you use) in the shell that launches
the editor. Zed's copy has no header, so its GitHub server stays
unauthenticated until Zed gets its own OAuth for it.

## Codex, Copilot and the editors

- **Codex Desktop** worktrees use `.codex/environments/environment.toml`. It
  runs `make setup` once and offers the checks, tests and dev commands as
  actions. It holds no credentials.
- **Copilot's coding agent** prepares with
  `.github/workflows/copilot-setup-steps.yml` (`make setup`) and reads the
  `AGENTS.md` files itself. `.github/copilot-instructions.md` only points
  here, so nothing needs syncing.
- **`.vscode/` and `.zed/` hold the same material in two shapes**, because
  neither format is a superset of the other: the LSP and exclusion settings
  that keep rust-analyzer off 167k files, the dev-server tasks, the debug
  configurations.

Three Zed differences matter before editing either:

1. Zed merges `.vscode/tasks.json` into its own task list, so a task can
   appear twice and both copies must work.
2. Zed has no task dependencies, so both editors' stop tasks call
   `scripts/dev_stop.sh` rather than fanning out over each other.
3. Zed reads `.vscode/launch.json` only when `.zed/debug.json` is absent, and
   supports neither `compounds` nor `node-terminal`. The multi-process
   launches live in `.zed/tasks.json` instead.

## Why the git rules exist

**The behind-`main` warning is a stop-and-fix.** On 2026-09-20 a session read
"47 commit(s) behind origin/main" from the SessionStart hook
(`scripts/sync_main.sh`, wired in `.claude/settings.json` and
`.agents/hooks.json`) and started anyway.
The branch was already merged: two days of shipped UI work was missing from
the tree, and the first theory was a botched merge.

**Sibling directories go stale.** The same day, `duct-splash` and `duct-zed`
sat beside the repo: 1.7G of duplicated code, branches merged the day before,
on a laptop with 8G of RAM and a full swap. Worse, grep one and you get last
week's answer with no sign that it is old.

> **Gotcha: a branch switch that half-fails.** The agent sandbox cannot write
> `.mcp.json`, `.vscode/` or `.claude/skills/`. A switch that touches them moves
> the index and working tree but not `HEAD`, so `git status` shows another
> branch's whole diff as staged. The repository is fine:
> `git symbolic-ref HEAD refs/heads/<branch>` finishes the switch, and those
> paths are restored from outside the sandbox. On 2026-09-20 this looked
> exactly like a broken repository, which is why unexplained changes are a
> stop sign.

## Debugging the local stack

**Restarting a server can cost the person their session.** The desktop dev
window has no bundled frontend. It loads `http://localhost:3003`
(`desktop/src-tauri/tauri.dev.conf.json`, `tauri.local.conf.json`), so
`dev_stop.sh app` blanks it white and WKWebView never retries. On 2026-09-21
that happened twice in one session, for two `next build`s that bind no port.

What the probes tell you:

| Signal | Meaning |
|---|---|
| A response without `X-Request-Id` | It failed in or before middleware (`AccessLogMiddleware` in `backend/server.py`), not in a route |
| A 500 on `/health` | Never about `/health`: it returns a static response |
| A desktop bug reproduced on `:8002` | Proves nothing: the desktop build runs a frozen sidecar on its own port (`backend/AGENTS.md`, "Desktop (local sidecar) mode") |
| A slow or failed agent run | Read it in Jaeger on `:16686`, which holds every turn, model call and tool call, with an MCP server at `/api/ai/mcp/` |

**`ps` and `pgrep` cannot run in the agent sandbox.** `/bin/ps` is setgid
`procmod` and Seatbelt denies the exec (`operation not permitted`, or
`sysmond service not found` from `pgrep`). `lsof` names the process *and*
its port, which is the better answer anyway.

**`backend/dev.log` exists only when `DUCT_LOG_FILE` is set.** The editor
launch configs set it; `server.py` then appends the same lines (app
namespaces, the access log, uvicorn's tracebacks) and rotates at 8 MB. A
server started another way writes no file: export the variable and restart.

**Never install packages under a live dev server.** On 2026-09-20 a
`poetry update` swapped `anyio` 4.13 for 4.15 under a running uvicorn. Hours
later every sync route failed with `cannot import name 'TaskHandle'`.

The old module was still in `sys.modules` and the new one loaded lazily.
Nothing on disk was wrong and the suite passed, so it looked like a code bug.

## Go deeper

- [Root `AGENTS.md`](../../AGENTS.md): the rules these incidents produced
- [`.agents/skills/`](../../.agents/skills/) and [`skills/README.md`](../../skills/README.md)
- [Claude Code on the web](claude-code-on-the-web.md)
