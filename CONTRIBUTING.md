# Contributing to Duct

Thanks for looking. Duct is a monorepo with four independent stacks, so the
first thing to work out is which one your change lives in.

| Path | Stack | Runs on |
|------|-------|---------|
| `backend/` | Python 3.12, FastAPI, SQLModel, Alembic | Railway, or as a local sidecar |
| `app/` | Next.js App Router in JavaScript (shadcn primitives are `.tsx`) | Cloudflare Workers |
| `desktop/` | Tauri v2 (Rust shell) | macOS, Windows, Linux |
| `site/` | Static HTML/CSS/JS, no build step | Static hosting |

Each area has its own `AGENTS.md` with the conventions that actually apply
there (`CLAUDE.md` beside it is a symlink to the same file). **Read the one for
the directory you are editing** — backend conventions do not apply to `site/`,
and vice versa. For how the areas fit together, open
[`docs/architecture.html`](docs/architecture.html) in a browser first.

**Not touching backend/app/desktop code?** This file is written for someone
about to run `poetry install` or `npm install`. If you're filing design
feedback, drafting a blog post or landing page, or proposing something as a
PM, start at [CONTRIBUTOR-PLAYBOOK.md](CONTRIBUTOR-PLAYBOOK.md) instead — it
skips straight to the parts of the stack that need no backend and no auth.

## Before your first commit

Enable the secret-scanning pre-commit hook. This repository is public; a
credential pushed here is public the instant it lands, and a force-push does
not unpublish it.

```bash
git config core.hooksPath .githooks
brew install betterleaks        # or: go install github.com/betterleaks/betterleaks@latest
```

Without `betterleaks` installed the hook warns and passes rather than blocking
you — CI enforces it regardless.

## Setup

**Backend**

```bash
cd backend
poetry install --with dev
cp .env.example .env.local        # fill in only what your change needs
poetry run uvicorn server:app --reload --port 8002
```

Every setting in `config.py` has a default, so a missing variable never fails
loudly — the feature it powers just silently does nothing. That is why
`.env.example` is test-enforced (see below).

**App**

```bash
cd app
npm install
npm run dev                       # http://localhost:3003
```

Dev ports are pinned deliberately: Next on **3003**, FastAPI on **8002**,
static site on **8090**.

**Site**

```bash
python3 -m http.server 8090 --directory site
```

This is also the fastest way to look at a design or copy change — no build
step, no backend, no auth. For a single `app/` component in isolation
(every state, without signing in or loading the real screen), see the
`component-preview` skill and the `/preview` route.

## Checks your PR has to pass

```bash
make check            # everything CI runs, from the repo root
make check-backend    # or just the area you touched
make test             # backend tests alone — the fastest useful signal
```

`make check` runs the same commands as the workflows in `.github/workflows/`.
If the two disagree, CI is right and the `Makefile` is wrong — fix it there.
Run `make help` for the full list.

`-m "not live"` deselects tests that call real vendor APIs. They are already
deselected by `addopts`; the flag keeps it visible.

The security audit fails the build **only** on CRITICAL findings. If you hit a
false positive, prefer changing the code so the pattern no longer matches over
adding a baseline entry — baseline fingerprints are keyed on
`severity|title|filepath`, so suppressing one finding blinds the scanner to
every future finding of that kind in that file.

## Conventions worth knowing before you write code

These are the ones that cost the most to get wrong. The area `AGENTS.md` files
have the rest, and [`STYLE.md`](STYLE.md) covers the separate question of what
good code looks like here once it works — module docstrings, naming, comments
that carry reasoning, and the self-review pass before you open the PR.

- **Backend: authorization is membership, not ownership.** `DUCT_API_KEY` is
  shipped to the browser and is not an authorization boundary. Any endpoint
  touching a project-scoped row needs `get_current_user` *plus* a membership
  check — `get_project_for_user` for a project named in the request,
  `get_project_row_for_user` for a row addressed by its own id. Return 404, not
  403, so the response is not an oracle. `routes/artifacts.py` is the reference.
- **Backend: adding a setting means updating `.env.example`.**
  `tests/test_env_example.py` enforces it for anything credential-shaped and
  catches renames. An undocumented setting is undiscoverable, not broken.
- **Backend: no framework imports in domain code.** Tool bodies, prompts,
  schemas and scoring are plain Python; framework imports live only in runners
  and binders. `tests/test_harness_boundaries.py` enforces this and holds the
  allowlist — adding a file to it is a deliberate act, not a fix for a red test.
- **Backend: use the shared helpers.** `utils/dates.py` (never
  `datetime.now()`/`utcnow()` — every persisted timestamp is UTC-aware),
  `utils/strings.py`, `utils/formatting.py`, `service/rest.py`,
  `service/memory.py`. Each replaced a family of divergent local copies.
- **Backend: JSON columns use `models/columns.py::json_column()`**, never
  `postgresql.JSONB` directly — raw JSONB will not compile on SQLite, which is
  what the desktop sidecar runs on.
- **Migrations are additive and reversible.** Always write a working
  `downgrade`. Nothing runs migrations automatically.
- **Site: follow [`site/AGENTS.md`](site/AGENTS.md).** Canonical links,
  shared CSS, sitemap entries and GTM handling all have hard rules there.

## Pull requests

- Branch from `main`. One concern per PR.
- Open a draft when it is not ready for review, and say why on the template's
  `Draft because:` line: a PR it stacks on, a check that is red on purpose, a
  decision it is waiting for. Mark it ready once that is resolved. A draft
  skips the agent eval unless it carries the `run-evals` label.
- Commit subjects are lowercase, imperative, and scoped:
  `fix(connectors): a saved provider key is not a data source`.
- Explain *why* in the body. The codebase's comments carry reasoning rather
  than description, and commit messages are held to the same bar.
- Review your own diff before you ask anyone else to. Read it back looking for
  the reason to reject it, then read it against the code around it — a set of
  individually reasonable changes that together dissolve a module is the
  failure mode worth spending the extra minute on.
- Update the docs next to the code you changed, including the relevant
  `AGENTS.md` if you changed a convention. A doc a person reads follows the
  writing rules in [`docs/README.md`](docs/README.md#writing-docs).
- Add a line to `CHANGELOG.md` under `## [Unreleased]` if the change is one a
  user would notice. `.github/scripts/release-notes.mjs` puts that section
  straight into the GitHub release, so what you write there is what they read.
- Add yourself to [`CONTRIBUTORS.md`](CONTRIBUTORS.md) — code, design, or
  content, all in the same file.

## How a contribution is reviewed

One maintainer reads every pull request; an agent may post a first-pass
summary ahead of them, which orders the review and does not replace it.
Knowing what the review checks saves a round trip.

- **CI waits for a nod.** GitHub holds a fork's workflow runs until a
  maintainer approves them, on every pull request from outside the
  repository's collaborators. That is the fork policy on a public
  repository, not a verdict on the PR, and it lifts once the diff has been
  read.
- **The diff is read against the issue it closes.** Does it do what the issue
  asked, in the seam the issue named, and nothing else? Scope that grew on
  the way is the most common reason for a change request, because every
  extra surface is maintained forever. If the issue is wrong, say so on the
  issue before widening the PR.
- **The checks are the contract.** `make check` for the areas you touched,
  tests that cover the behaviour that changed, `.env.example` for a new
  setting, the area `AGENTS.md` read. The template's boxes are the review's
  checklist, so an unticked box is a question you will be asked.
- **Agent-written code gets the same read, in different places.** Tick the
  AI-assistance box; nothing is rejected for it. The reviewer then looks
  hardest where agents slip: a test that asserts its own mock, a helper that
  duplicates one in `utils/` or `service/`, a comment that restates the line
  below it, a change outside the seam the issue named.
- **The branch is read, not run.** Review happens on the diff and in CI,
  never by running your branch on the maintainer's machine. If a behaviour
  needs seeing, attach the screenshot or the test that shows it. For a UI
  change, `node design/tools/capture.mjs <screen>` shoots the screen at all
  eight sizes ([`design/README.md`](design/README.md)); attach before and after.
- **Fork PRs are squash-merged.** `main` requires signed commits and a fork's
  commits usually are not. The squash keeps you as the author. If you sign
  your commits (SSH or GPG, verified on GitHub), say so in the PR and a merge
  commit keeps them as they are.
- **Timing.** Expect a first response within a week. Duct is maintained by
  one person; if it has been longer, a nudge on the PR is welcome.

## Reporting security issues

Do not open a public issue. See [SECURITY.md](SECURITY.md).

## Code of conduct

Participation is governed by [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

## Licensing of contributions

Duct is licensed under the GNU Affero General Public License, version 3 only
(AGPL-3.0-only). See [LICENSE](LICENSE), and [NOTICE](NOTICE) for what it does
not cover (third-party documentation and trademarks) and for the earlier
releases, up to desktop v0.8.1 and `getduct` 0.1.1, which stay MIT.

By opening a pull request you agree to two things:

1. **Your contribution is licensed under the AGPL-3.0-only**, like the rest of
   the code.
2. **You also grant Shirish Kadam**, as maintainer and copyright holder of
   Duct, a perpetual, worldwide, non-exclusive, royalty-free, irrevocable
   licence to use, copy, modify, distribute, sublicense and relicense your
   contribution, including under other open-source or commercial terms. This
   is what keeps a commercial licence for Duct possible; without it, every
   contributor would have to be asked again.

You keep the copyright in what you write, and you confirm that you have the
right to grant both licences: the work is yours, or your employer has agreed.
