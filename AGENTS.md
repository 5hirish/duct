# Duct — monorepo agent instructions

Monorepo for [getduct.ai](https://getduct.ai). Duct connects a product and
marketing stack and synthesises cross-tool insights into briefs and alerts.

**Human contributors: start with [CONTRIBUTING.md](CONTRIBUTING.md).** This file
is the same information for coding agents, plus the conventions worth knowing
before writing a line.

## How the instruction files work

`AGENTS.md` is canonical in every directory. `CLAUDE.md` beside it is a symlink
to the same file — edit `AGENTS.md` and both tools see the change.

Instructions are local to the directory they describe. Read the `AGENTS.md` for
the area you are editing; site conventions do not apply to `backend/`.

These files are written by hand, one per directory. **Do not append
machine-generated preference logs to them** (a separate learned-preferences
file once drifted until it named deleted modules); a preference worth keeping
is a rule, written in the directory it applies to.

**Adding a skill or plugin, or editing an MCP or editor config:** read
[`docs/engineering/agent-setup.md`](docs/engineering/agent-setup.md) first.
Skills live once in `.agents/skills/<name>/` and are symlinked, never copied;
`skills/` is a different shelf, for Duct's users. Never write a real token into
an MCP config: this repository is public.

## Areas

| Path | Stack | Instructions |
|------|-------|--------------|
| `backend/` | Python 3.12, FastAPI, SQLModel, Alembic | [`backend/AGENTS.md`](backend/AGENTS.md) |
| `app/` | Next.js App Router (JS, not TS), Cloudflare Workers | [`app/AGENTS.md`](app/AGENTS.md) |
| `desktop/` | Tauri v2 shell; OS-keychain BYO provider keys | [`desktop/AGENTS.md`](desktop/AGENTS.md) |
| `site/` | Static HTML/CSS/JS, no build step | [`site/AGENTS.md`](site/AGENTS.md) |
| `skills/` | User-facing Agent Skills (`npx skills add 5hirish/duct`) | [`docs/engineering/agent-setup.md`](docs/engineering/agent-setup.md) |
| `cli/` | `getduct` npm CLI: the launch check's live checks and score card (Node 20+, no dependencies) | [`cli/AGENTS.md`](cli/AGENTS.md) |
| `engine/` | Edit engine: a cut list to a finished video with ffmpeg, on the user's computer (Node, no dependencies; Bun for tests) | [`engine/AGENTS.md`](engine/AGENTS.md) |
| `docs/` | Engineering plans and reference material | [`docs/README.md`](docs/README.md) |
| `scripts/` | Deploy/env plumbing and repo hygiene | below |
| `design/` | The app's canvas and design system (and the tools that capture them from the code), storyboards, the Remotion film | [`design/README.md`](design/README.md), [`design/motion/README.md`](design/motion/README.md) |

Product strategy, GTM and deployment runbooks live in a separate private
repository. Documents here occasionally cite them; those citations state their
reasoning inline, so a missing link never blocks understanding the code.

## Who Duct is for

Three personas, documented once in [`docs/personas/`](docs/personas/README.md)
and referred to everywhere by id: `solo` (Priya, the founder doing marketing
alone), `team` (a small business: an owner who approves, a generalist who does
the work, a freelancer on the ads) and `marketer` (Sam, fractional or in-house,
the analyst's job without the analyst). An issue, a PR/FAQ, a screen, a string
and a post each name one of them; each persona page carries the pains with
their evidence, the words to use, the moments that decide whether they stay,
and a role-play brief to review a change as that person. Developers are not
on the list: they are contributors, not the audience.

## Scope and prioritization

Implementation here is agent-executed and cheap; what a wrong feature costs is
the maintenance surface it leaves forever.

- **Anything beyond a small fix** (a new endpoint, connector, setting or UI
  surface), and any scope nobody asked for by name, goes through the
  **`prioritize`** skill before code. A well-argued feature nobody asked for is
  still scope creep.
- **The GitHub Project is the roadmap**
  ([5hirish/projects/10](https://github.com/users/5hirish/projects/10)): check
  its priority, milestone and sprint rather than inferring them from the
  conversation.
- **A user-facing feature** gets a PR/FAQ before code and a launch decision at
  merge: the **`working-backwards`** skill.

## Before you start: git hygiene

**Check where this branch stands before writing a line.** The SessionStart hook
runs the first command; its warning is a stop-and-fix, not a note.

```bash
scripts/sync_main.sh                             # fast-forwards local main, reports this branch
git rev-list --left-right --count origin/main...HEAD   # left = missing here, right = only here
```

- **right is 0** — every commit here is already on `origin/main`. The branch is
  finished. Do not merge main into it; branch off `origin/main` instead.
- **left is large** — the tree is stale. Anything you conclude about a file,
  a feature or a bug is an answer about the past. Rebase or re-branch first.
- Compare against `origin/main`, **never local `main`**, and never before a
  successful `git fetch`. A stale ref answers wrong without saying so.

**Work on a branch in this checkout; never create a directory beside the
repo** (no `../duct-<name>`). A worktree only when the user's dev servers must
keep running on another branch, and then inside, removed the day its PR merges:

```bash
git worktree add .worktrees/<name> <branch>   # gitignored; never ../duct-<name>
git worktree remove .worktrees/<name>         # the same day the PR merges
```

**`git status` suddenly shows another branch's whole diff as staged?** A branch
switch half-failed in the sandbox; the fix and the incidents behind these rules
are in [`agent-setup.md`](docs/engineering/agent-setup.md#why-the-git-rules-exist).

`gh` fails TLS certificate verification inside the agent sandbox
(`x509: OSStatus -26276`), so run `gh` commands unsandboxed.

## Git practice in a shared repository

[`CONTRIBUTING.md`](CONTRIBUTING.md) holds the conventions (branching, commit
subjects, the pre-commit hook) and applies to agents as written. This is what
an agent gets wrong that a human does not. The repository is public, several
agents commit to it, and `main` deploys.

- **Ask before `git commit`, `git push` or `gh pr create`. Every time.**
  Approval for one commit is not approval for the next.
- **Stage by path. Never `git add -A` or `git commit -a`.** The tree routinely
  holds generated output, another session's edits, or a credential.
- **Changes you did not make are a stop sign.** Do not stage or "clean up"
  files you did not touch; report what is there and ask.
- **Never rewrite what is on `origin`**: no force-push, `--amend` or rebase of
  pushed commits. A pushed branch takes a merge of `origin/main`.
- **`main` requires signed commits.** Re-sign with `git commit-tree -S`, never
  `rebase -f`. Let the checks go green before merge, even with admin bypass.
- **A contributor's pull request is read, never run.** Review it against its
  issue, approve its CI runs once read, post the review, leave the squash-merge
  to the maintainer (CONTRIBUTING, "How a contribution is reviewed").
- **Branches are short-lived and typed** (`feat/`, `fix/`, `chore/`, `docs/`,
  `ci/`, `test/`); delete the branch and its worktree the day it merges.
- **A draft PR says why it is a draft**, on a `Draft because:` line at the top
  of its body: what has to happen before it is ready (a PR it stacks on, a
  check that is red on purpose, a decision it exists to get). Cloud sessions
  open every PR as a draft, so a draft with no reason is indistinguishable
  from a finished one. A draft also skips the agent eval unless it carries
  the `run-evals` label. When the reason is gone, mark it ready.

## Setup and verification

**Run `make check` before proposing a change**; it runs what
`.github/workflows/*.yml` runs, and if the two disagree CI is right and the
`Makefile` is wrong. `make help` lists every target (setup, per-area checks,
`make test`, the dev servers).

## Debugging against the running stack

The dev servers are usually already up, started from the editor by whoever
asked. **Probe them before theorising, and never restart or kill one**: the
desktop dev window loads `:3003` directly and blanks for good if it goes away.

```bash
lsof -nP -iTCP -sTCP:LISTEN | grep -E ':(3003|8002|8090|16686)\b' # app, API, site, Jaeger
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:8002/health
curl -s -D - -o /dev/null http://localhost:8002/health             # headers say where it broke
tail -40 backend/dev.log                       # what just happened
grep -n "Traceback" -A 30 backend/dev.log | tail -60
grep -n "\[a4137360\]" backend/dev.log         # one request, start to finish
```

- **Use `lsof`, not `ps` or `pgrep`**: those cannot run in the sandbox.
- **Read `backend/dev.log` before asking for a paste.** No file means the
  server was started without `DUCT_LOG_FILE`.
- **Stop the server before `poetry install` or `update`**, or restart it after:
  a live server half-loads the new packages and fails hours later.

What a missing `X-Request-Id`, `:8002` versus the desktop sidecar and Jaeger's
traces tell you:
[`agent-setup.md`](docs/engineering/agent-setup.md#debugging-the-local-stack).

## Non-negotiables

Each is enforced by a test; knowing them first is cheaper than finding out.

- **Authorization is membership, not ownership.** `DUCT_API_KEY` ships to the
  browser, so a project-scoped route needs `get_current_user` plus a membership
  check, and a non-member gets 404, not 403
  (`backend/tests/test_route_auth_boundaries.py`).
- **Domain code imports no agent framework**; only runners and binders do. The
  allowlist is in `backend/tests/test_harness_boundaries.py`, and adding to it
  is a deliberate act, not the fix for a red test.
- **A new setting updates `backend/.env.example`**, because every setting has a
  default and a missing one fails silently (`backend/tests/test_env_example.py`).
- **Never commit a credential.** History is public and only rotation undoes a
  leak. Enable the hook once per clone (`git config core.hooksPath .githooks`,
  `brew install betterleaks`); CI scans every tracked file
  (`scripts/security/leak_scan.py --all --require` in `security-audit.yml`).

## Scripts and env files

Before writing env or secret plumbing, check `scripts/`: each file's header
says what it does. Two of them deploy (`push_app_env_to_cloudflare.py` runs
`wrangler deploy`; `push_env_to_railway.py` redeploys unless `--no-redeploy`),
so do not run those: deployment goes through CI.

Env file map: `backend/.env.local` = local dev (also the database proxy URL for
Alembic), `backend/.env.prod` = deployment source of truth, `.env.test` =
gitignored staging for the push scripts. All are gitignored — never commit one.

## Working style

[`STYLE.md`](STYLE.md) holds what good code looks like here, plus the places
the tree falls short; read it before writing in an area new to you.
[`CONTRIBUTING.md`](CONTRIBUTING.md) holds the rest of the PR rules: one
concern per change, *why* in the commit body, docs updated beside the code,
before-and-after captures for a UI change.

- **Be adversarial with your own diff before calling it done**: read it as a
  reviewer looking for the reason to reject it, then against its neighbours
  (STYLE.md, "Before you call it done").
- **A PR that finishes an issue says `Closes #N`**; `Refs #N` is for partial
  work, and neither GitHub nor the board's "merged → Done" automation closes on it.
- **A copy change in `app/` or `site/` ends with `make i18n`**; `make check`
  stays red until the catalogues and `site/<lang>/` pages are current.
- **A doc a person reads** (`docs/`, a README) follows the writing rules in
  [`docs/README.md`](docs/README.md#writing-docs).
- **Deployment happens through CI on merge to `main`.** Do not deploy from a CLI.
