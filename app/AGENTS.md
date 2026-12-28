# Duct App — agent instructions

Next.js App Router report viewer and agent interface. How it should look,
feel and sound is [`DESIGN.md`](DESIGN.md); this file holds the mechanical
rules every app task needs. Topics only some tasks touch are path-scoped
rules in `.agents/rules/app-*.md`, named below where they apply; Claude Code
and Antigravity load them by path, every other agent opens them by hand.

## Stack

- **Framework:** Next.js 16 App Router, React 19, JavaScript, Node 22
  (pinned in `app/.nvmrc`: the OpenNext/wrangler toolchain needs ≥22, and
  Node 23 breaks Lingui, see "Interface language"). The shadcn primitives in
  `components/ui` are `.tsx`, type-checked by TypeScript (`npm run
  typecheck`). Dev runs on port 3003. Versions are `package.json`'s.
- **UI:** shadcn/ui + Radix, Tailwind CSS 4, lucide-react, next-themes.
  Charts: Recharts for general charts, Nivo for heatmaps; both on purpose.
- **State:** React Context (`InsightContext.js`) plus component state.
- **HTTP:** native `fetch` through `lib/api.js` and `lib/authFetch.js`; no
  generated client.
- **Auth:** the `NEXT_PUBLIC_DUCT_API_KEY` sent to the backend plus Google
  sign-in (`GoogleSignInButton.jsx`); onboarding mints a guest first.

## Routes

Per-route behaviour and the decisions behind each screen are in
[`docs/engineering/app-routes.md`](../docs/engineering/app-routes.md). Read it
before changing a route's flow, layout or copy.

| Route | Purpose |
|---|---|
| `(start)/start` | Onboarding: the audit is the onboarding. Mints a guest; shows the free answer first; writes nothing until the site card is confirmed |
| `(auth)/` | The front door: the free check first, the sign-in card under it; `desktop-auth/` relays OAuth codes to the shell |
| `(app)/insights/…` | The Desk, stored insights, generate entry; `session/` is the insights workspace |
| `(app)/canvas` | The canvas: the insights session as the canvas agent, its documents as frames on a desk you pan, zoom and arrange |
| `(app)/apps`, `apps/[appId]` | Apps: listed apps as cards, up to five pinned to the sidebar; one app's own page |
| `(app)/audit/seo/[sessionId]` | SEO audit hub (sends on to its app) and workspace |
| `(app)/content/…` | Content Studio: hub tabs, the `plan/` board, the content workspace under `posts/` and `sessions/` |
| `(app)/execute`, `scheduled` | Change-set review; runs nobody starts by hand |
| `(app)/editor/[videoId]` | Editor Studio: a recording on this computer, a cut list a person approves, the render and its publishing kit |
| `(app)/connections` | The Toolbox (the old name stays: OAuth callbacks and the shell's deep link land there) |
| `(app)/artifacts`, `activity`, `usage`, `memory` | Library, cross-agent feed, usage, memory |
| `(app)/settings/models`, `profile`, `agents` | Your AI (models, accounts, usage); profile; connect your AI agent |
| `(app)/projects`, `project/[projectId]` (+ `members`, `memory`) | Projects; Project context; members; project memory |
| `invite/[token]`, `authorize`, `open/audit/[conversationId]`, `r/[token]` | Signed-out entry points outside every group: invitation, agent consent, a member's link to an audit, a public share link |

**Every routable segment renders `LocalBackendGate`** (`check:gate`, in
`check:parity`). An ungated page in the desktop shell calls the hosted API
before it knows the local port, and the 401 signs the user out. Below the
gate the first render must match the server's, so read browser state
(`localStorage`, `isLocalBackendActive()`, `isMac()`) in an effect. The
check's `ALLOWED` list claims a subtree reaches no backend; it is not a way
to quiet the check.

## UI

**[`DESIGN.md`](DESIGN.md) comes first**: tokens as built, the page frame,
one canonical pattern per job, content awareness, voice, and the screen
review checklist. Read it before building or restyling any screen; when a
screen is off and the reason will not come, its "Go and look" section lists
the reference builds. Detail on sizing, safe areas, platforms, loading and
the checks: `.agents/rules/app-ui.md`.

**Every screen is built from the page frame**:
`<Page><PageHeader title=… status=… actions=… help=… />…</Page>` from
`components/ui/page`. If a screen needs something the frame does not do,
change the primitive and its `/preview` entry, never the one screen.
**Generated content fills slots; it never shapes the layout** (`arrangeDesk`
in `lib/desk.js` with `lib/__fixtures__/deskScenarios.mjs` is the worked
example). Orange words are `text-brand`, never `text-primary`
(`no-primary-text`).

**Sizing: ask the container, not the window.** The sidebar takes 16rem out
of the viewport and the agent panes are user-resizable, so `lg:` can be true
while the box you are in is 300px. Each layout region declares a container
(`.app-main`, `.app-main-wide`, the full-bleed wrapper, both
`SplitWorkspace` panes), so components use `@`-variants (`@md` 28rem, `@lg`
32rem, `@xl` 36rem, `@2xl` 42rem, `@4xl` 56rem; roughly 224px per grid
column). Viewport variants only for device concerns, such as `md:text-sm`
on chat inputs (iOS zooms a sub-16px field). No hand-picked pixel
breakpoints.

**A component fits its space by itself, or it is not finished.** A label may
wrap, a height that holds text is a minimum (`min-h-9`), and a grid column is
`minmax(0, 1fr)` (`grid-cols-1`; a bare `grid` takes its widest child's
width). `ui/button` is the example: its narrow form is `@max-2xs:`, so it also
answers large text. Never repair one screen's overflow in that screen's CSS.
`check:layout` and `smoke:start` measure a phone at 150% text.

**Units.** Type, spacing and sticky offsets in `rem`, so they follow the
reader's text size. Device units stay `px`: borders, outlines, shadows,
radii, 1px optical nudges. Prose gets `max-width: var(--measure)` (68ch) or
the `.measure` utility, never tables, code or column layouts.

**CSS lives in `src/app/styles/`**, imported by `src/app/globals.css`, a
manifest of imports whose order is load-bearing (see its header). Add a
partial for a new concern rather than growing one, and put page-specific
styling with the page.

**Shared primitives: use them, don't re-fork.** Each one's header says how.
Page frame: `ui/page`, `ui/card`, `ui/textarea`. Overlays: `ui/dialog`,
`ui/lightbox` (`no-hand-rolled-backdrop`). Waiting: `ui/spinner`, `ui/skeleton`. Asking:
`ui/confirm-dialog` (`useConfirm()`). Long text: `ui/clamp-text`. Corner
notices: `ui/corner-notice` (one that asks passes `yields`, like `StarAsk`).
Shortcuts, commands and navigation: `lib/shortcuts`, `lib/navigation`.

**The design checks are not advisory.** `check:design` is a ratchet: adding
a file to a rule's `allow` map is a decision you write a sentence for, not
how you quiet the check, any more than adding a file to
`test_harness_boundaries.py`'s allowlist fixes a red test. Every finding in
`docs/engineering/2026-09-06-design-system-contrast-review.md` had been
fixed once before and had come back. **Run `npm run check:layout` before
calling any UI change done** (it needs the dev server).

**Review the whole screen, not the part you touched.** Run DESIGN.md's
"Screen review checklist" on all of it, and name its reader: one of the
personas in [`docs/personas/`](../docs/personas/README.md) (`solo`, `team`,
`marketer`), never developers, walked once with that persona's role-play
brief. Fix what the checklist finds in the same change.

**Look at it before you call it done.** CSS written and never rendered is a
guess, and guesses compound. If a change touches layout, spacing, alignment
or colour, render it and measure; the PR's reviewer is not your renderer. A
screen judged in the desktop app is checked in Playwright's `webkit` too.
**Use `/preview`**, the dev-only route that mounts one component at a time
in the real app's CSS; how to drive it is the `component-preview` skill
(`.agents/skills/component-preview/SKILL.md`).

**A new component gets a preview entry in the same change, not a
follow-up.** `/preview` is the component library's documentation, the one
place anyone sees what exists; a component without an entry is
undocumented, whatever comment describes it. Which entry:
`.agents/rules/app-ui.md`.

## Shared modules

Each `lib/` module's header says what it owns and why; read it before
changing one. Reach for these instead of writing your own (the name in
brackets is the `check:design` rule that holds it):

- `lib/format.js` for dates, numbers and labels (`no-local-formatter`).
- `lib/authFetch.js` for anything user-scoped: `authedRequest` /
  `authedFetch`, or `throwForStatus` when you parse errors yourself. It owns
  the token key (`no-hardcoded-token-key`) and what a 401 means.
- `lib/visibility.js`'s `pollWhileVisible(tick, ms)` for every poller.
- `lib/contentMetrics.js`'s `metricValue` / `metricsOf` for a post's numbers
  (`no-raw-post-metric`).
- `lib/sse.js` for every streaming endpoint.

## Agent workspaces and artifacts

**Every agent workspace shares one session protocol** (`lib/agentSession.js`,
`hooks/useAgentSession.js`) and one chat pane (`workspace/AgentChat`,
`workspace/SplitWorkspace`). Never fork either: a new agent is a workspace
file of ~150 lines. The rest (transcript kit, pauses, events, failures,
notifications, the smoke test): `.agents/rules/app-agent-workspaces.md`.

**An artifact is a folder of real files** under `src/artifacts/`, drawn from
a run held to its `data.schema.json`; after editing one, run
`npm run artifacts:build` and read the folder's own `AGENTS.md`. The format:
`.agents/rules/app-artifacts.md`. Carousels and videos (stages):
`.agents/rules/app-stages.md`. Pages, apps and files the agent puts on the
canvas, and the frame kit: `.agents/rules/app-frames.md`.

## Analytics and consent

PostHog behind the seam in `lib/analytics/`, gated on consent:
`lib/consent.js` is the rule, `ProductAnalytics` the flow, and each file's
header says why. Nothing outside `lib/analytics/` names a vendor. Three rules
a change here keeps:

1. **The `no-external` build only, and no tag manager from this code**: the
   desktop shell's IPC trusts every script on this origin, and it keeps
   `script-src` at `'self'`. Cloudflare's Google tag gateway adds GTM and GA4
   at the edge, outside this seam and outside consent ([`site/AGENTS.md`](../site/AGENTS.md)).
2. **`lib/analytics/scrub.js` on every event**: query strings and the
   `/invite/`, `/open/audit/` and `/r/` path tokens go.
3. **Replay masks all text and blocks images, embeds and canvases**, plus
   `mask_all_text` on clicks: a human watching a replay of a customer's GA4
   numbers breaks Google's Limited Use rule.

Errors mode starts for every session from `instrumentation-client.ts` and
stores nothing; full mode starts on consent. In the desktop shell the
Preferences switch (`lib/telemetry.js`) replaces the banner. Server render
errors go through `instrumentation.ts` → `lib/analytics/server.js`. Events
reach PostHog through the same-origin `/ingest` rewrite in `next.config.mjs`.

## Deployment and CI

- Cloudflare Workers via `@opennextjs/cloudflare`. Every deploy goes through
  CI: the `deploy` job in `.github/workflows/app.yml` on merge to main.
  `npm run deploy:cf` exists for the toolchain; never run it by hand.
- PRs run `app-checks` (typecheck, `check:i18n`, the glossary check, vitest,
  `check:parity`, build) and `app-layout` (`check:layout`,
  `check:frame-policy`, `check:stills`, the agent smoke test and the
  first-run journeys).
- **Security headers and the CSP** are `SECURITY_HEADERS` and
  `SCRIPT_SOURCES` in `next.config.mjs`, whose comments carry the why. A
  script from a new host means adding the host there. Every `srcDoc` iframe
  inherits the policy, so a directive added there also governs model-written
  HTML. A frame that holds a page a model wrote also passes it through
  `withFramePolicy` (`lib/framePolicy.js`), which blocks every request the
  page could make; a new frame like that does the same. A frame from a new
  host means adding it to `FRAME_SOURCES`. `npm run check:frame-policy`
  holds both in Chromium and WebKit. Static assets get their headers from
  `public/_headers`.

## Interface language

The interface is translated (English, Spanish, Brazilian Portuguese, German,
Japanese, Simplified Chinese) mechanically. Copy is written in English
inline; Lingui derives each message's id from that English, and
`check:i18n` fails on an untranslated string, a stale catalogue, or a
literal the catalogue cannot see. **Any change that touches copy ends with
`make i18n`** at the repo root (extract, fill, compile, for app and site).
Brand and product names stay English through the glossary's `keep` list:
[`scripts/i18n/README.md`](../scripts/i18n/README.md).

- **Run it on Node 22**, the version in `.nvmrc` and CI. Lingui starts every
  subcommand behind `import.meta.main`, which Node 23 does not have, so there
  `extract`, `compile` and `check` all exit 0 having done nothing.
- **Staleness is `lingui check sync`**, a byte-for-byte compare with what
  extract would write. If it fails straight after a fill run with nothing
  else changed, `scripts/i18n/po.py`'s writer has drifted from Lingui's
  layout: fix it rather than re-running extract to paper over it.

**How to write copy so the catalogue sees it.** One import per file:
`import { Trans, useLingui } from "@lingui/react/macro";`

| Copy | Write |
|---|---|
| JSX text | `<Trans>Restart to update</Trans>` |
| Text with markup or values | `<Trans>You’re on {version}. <b>Restart</b> to update.</Trans>` — keep the element and the value inside one `<Trans>`; a sentence split across three Trans cannot be reordered by a translator |
| Attribute, prop, or any string in code | `const { t } = useLingui();` then `` t`Dismiss update notification` `` |
| Values in a string | `` t`Duct ${version} is available` `` — a plain identifier. Assign `update.version` to `const version` first; a member expression becomes `{0}` in the catalogue |
| Plurals in JSX | `<Plural value={count} one="# message" other="# messages" />` from `@lingui/react/macro` |
| Plurals in a string | `plural(count, { one: "# message", other: "# messages" })` from `@lingui/core/macro`, client components only |
| A label in a module-level list (`lib/*.js` option tables) | `` label: msg`Executive` `` from `@lingui/core/macro`, rendered with `const { i18n } = useLingui(); i18n._(option.label)` — `t` at module level returns one fixed string forever |
| A message the same word means two things | `` t({ message: "Post", context: "verb" }) `` |
| Dates and numbers | `formatDate(d, { locale: i18n.locale })` from `lib/format.js`; never pin `"en"` next to translated copy |

**Do not translate** enum values, keys, kinds, API fields, class names,
routes, log lines, anything a test asserts on by string, and the `/preview`
scenes and `__fixtures__` (fictional data, English by design). The check
exempts those paths; everything else it flags is copy.

**Passing `t` into a plain helper is silently NOT transformed**: nothing is
extracted and the helper receives a raw template. A helper that needs words
takes `i18n` and a `msg` descriptor, or returns a code the component maps to
a `msg` table (`lib/desk.js`, whose header says why).

- **Server components:** the root layout calls `activateRequestI18n()` from
  `src/i18n/server.js`, and so must any server page or layout that renders
  translatable text, because a client-side navigation renders the page
  without its parents.
- **Three language fields, kept apart:** `interface_language` is this one;
  `communication_language` is what Duct writes *to you* in; a project's
  output language is the deliverable's. Where a request's language comes
  from, and how to add one: `src/i18n/locales.js`'s header.
  `components/LanguageMenu.jsx` is the one switcher.
- To see a screen in another language, `/preview` has a locale switch and a
  `pseudo` locale (the `component-preview` skill).

## Tests

`npm test` (vitest) covers the pure-logic layer only:
`src/lib/__tests__/*.test.js`, in `environment: "node"` on purpose. A module
that touches `window` or `document` through plain functions is still
testable: stub what it reads (`localStorage`, `document.cookie`, `fetch`) on
`globalThis` in a `beforeEach`, as `authFetch.test.js` and `consent.test.js`
do. vitest has no macro pass, so `vitest.config.mjs` aliases the Lingui
macros to `src/lib/__tests__/stubs/lingui-macro.js`, which returns the
English: assert on the English string. Component tests need
`@testing-library/react` and `jsdom`, which are not set up; adding them is
its own change. E2E tests live in `site/`. None of this rules out driving a
browser to look at what you built.

**The first run is walked in a browser**: `npm run smoke:start`
(`scripts/smoke-start-journey.mjs`) takes a newcomer from the front door
through `/start`, sign-in and an invitation, against the fixture backend. A
change to any of those screens, or to a call they make, runs it and adds a
step for what it changed; its header holds the rules a step keeps, and how
to walk a real deployment by hand (`LIVE=<origin>`).

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
