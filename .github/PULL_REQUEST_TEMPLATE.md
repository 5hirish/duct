<!--
Keep this short. The commit messages carry the detail; this is the summary a
reviewer reads first. Delete any section that does not apply.
-->

<!-- A draft only: what has to happen before it is ready for review, e.g.
     "stacked on #612", "release notes wait for PR C", "a prototype to judge,
     not to merge". Delete the line when the PR is ready, or if it never was a
     draft. A draft with no reason looks exactly like a finished one. -->
Draft because:

## What and why

<!-- What changes, and the reason it is worth changing. The "why" matters more
     than the "what" — a diff already shows the what. -->

<!-- Keep the keyword: GitHub only closes an issue on merge for `Closes`,
     `Fixes` or `Resolves`. `Refs #N` leaves it open on the board — #127 sat
     open a week after it shipped that way. Delete the line if no issue ends. -->
Closes #

## Area

<!-- Tick every stack this touches. -->

- [ ] `backend/` — FastAPI / Python
- [ ] `app/` — Next.js
- [ ] `desktop/` — Tauri shell / sidecar
- [ ] `site/` — static marketing site
- [ ] CI / tooling / docs

## Launch

<!-- User-facing features only; delete for fixes, refactors and tooling. The
     working-backwards skill (.agents/skills/working-backwards/) decides the
     outlet: most features get the changelog line alone, and "because" is
     what stops the question being re-asked. -->
Launch: changelog only | post #<n> | integration page | for-<page> section, because …

## Verification

<!-- What you ran, and what it said. "CI will tell us" is not verification. -->

```
# e.g. make check-backend
```

- [ ] I ran the checks for the areas I touched (see [CONTRIBUTING.md](../CONTRIBUTING.md))
- [ ] I added or updated tests covering the behaviour that changed
- [ ] I read the `AGENTS.md` for each directory I edited
- [ ] I read my own diff back looking for the reason to reject it, and read it
      against the code around it ([STYLE.md](../STYLE.md))
- [ ] UI: ran the [screen review checklist](../app/DESIGN.md#screen-review-checklist)
      on the **whole** screen (not just the part I touched), and attached
      before and after shots at 390, 1100 and 1440
      (`node design/tools/capture.mjs <screen>` shoots every size;
      `npm run check:layout` measures them in Chromium and WebKit)

## Things that need a second look

<!-- Delete the ones that do not apply. These are the changes that have bitten
     us before, so calling them out explicitly speeds up review rather than
     slowing it down. -->

- [ ] Touches an endpoint that reads or writes project-scoped data — it has
      `get_current_user` **plus** a membership check, and returns 404 (not 403)
      for a non-member
- [ ] Adds a setting to `config.py` — `.env.example` updated to match
- [ ] Adds a database migration — `downgrade` written and tested
- [ ] Adds a dependency — noted below why an existing one would not do
- [ ] Adds a UI component — noted below why changing an existing one would
      not do ([DESIGN.md](../app/DESIGN.md#canon--one-pattern-per-job): reuse,
      change, add last)
- [ ] Changes a convention documented in a `CLAUDE.md` — that file updated too

## AI assistance

<!-- Agent-written contributions are welcome. This is not a disclosure tax and
     nothing is rejected for ticking it; it just tells the reviewer where to
     look hardest, because agents and humans make different mistakes. -->

- [ ] An AI coding agent wrote or substantially shaped this change
- [ ] I have read every line of this diff and can explain why each part is there
