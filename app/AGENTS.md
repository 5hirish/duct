# Duct App — agent instructions

Next.js App Router report viewer and agent interface. How it should look,
feel and sound is [`DESIGN.md`](DESIGN.md); this file holds the mechanical
rules.

## Stack

- **Framework:** Next.js 16 App Router, React 19, TypeScript 7, Node 22
  (pinned in `app/.nvmrc`: the OpenNext/wrangler toolchain needs ≥22, and
  Node 23 breaks Lingui, see "Interface language"). Dev runs on port 3003.
  Versions are `package.json`'s.
- **UI:** shadcn/ui + Radix, Tailwind CSS 4, lucide-react, next-themes.
  Charts: Recharts for general charts, Nivo for heatmaps; both on purpose.
- **State:** React Context (`InsightContext.js`) plus component state.
- **HTTP:** native `fetch` through `lib/api.js` and `lib/authFetch.js`; no
  generated client.
- **Auth:** the `NEXT_PUBLIC_DUCT_API_KEY` sent to the backend plus Google
  sign-in (`GoogleSignInButton.jsx`); onboarding mints a guest first.
- **Overrides:** `package.json` forces `lodash-es` to ^4.18.1 because
  mermaid's chevrotain 11 pinned 4.17.23 (a code-injection and a
  prototype-pollution advisory). The condition for deleting it is met:
  chevrotain is now 13, with no lodash, and the remaining consumer
  (`dagre-d3-es`) asks for ^4.17.21. Remove it in its own change.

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
   `/invite/` and `/open/audit/` path tokens go.
3. **Replay masks all text and blocks images, embeds and canvases**, plus
   `mask_all_text` on clicks: a human watching a replay of a customer's GA4
   numbers breaks Google's Limited Use rule.

Errors mode starts for every session from `instrumentation-client.ts` and
stores nothing; full mode starts on consent. In the desktop shell the
Preferences switch (`lib/telemetry.js`) replaces the banner. Server render
errors go through `instrumentation.ts` → `lib/analytics/server.js`. Events
reach PostHog through the same-origin `/ingest` rewrite in `next.config.mjs`,
which the marketing site uses too.

## Deployment

- Cloudflare Workers via `@opennextjs/cloudflare`. Every deploy goes through
  CI: the `deploy` job in `.github/workflows/app.yml` on merge to main.
  `npm run deploy:cf` exists for the toolchain; never run it by hand.
- PRs run `app-checks` (typecheck, `check:i18n`, the glossary check, vitest,
  `check:parity`, build) and `app-layout` (`check:layout`,
  `check:frame-policy`, `check:stills` and the agent smoke test).
- **Security headers and the CSP** are `SECURITY_HEADERS` and
  `SCRIPT_SOURCES` in `next.config.mjs`, whose comments carry the why. A
  script from a new host means adding the host there. Every `srcDoc` iframe
  (briefs, the audit report, slides) inherits the policy, so a directive
  added there also governs model-authored HTML. A frame that holds a page a
  model wrote also passes it through `withFramePolicy` (`lib/framePolicy.js`),
  which blocks every request the page could make; a new frame like that does
  the same. The header's `frame-src` stops such a page navigating itself to
  another site, so a frame from a new host means adding it to
  `FRAME_SOURCES`. `npm run check:frame-policy` (in the `app-layout` job)
  holds both in Chromium and WebKit. Static assets get theirs from
  `public/_headers`.

## Routes

Per-route behaviour and the decisions behind each screen are in
[`docs/engineering/app-routes.md`](../docs/engineering/app-routes.md). Read it
before changing a route's flow, layout or copy.

| Route | Purpose |
|---|---|
| `(start)/start` | Onboarding: the audit is the onboarding. Mints a guest; shows the free answer first; writes nothing until the site card is confirmed |
| `(auth)/` | The front door, on `/start`'s two columns: the free check first on the stage, the sign-in card under it; `desktop-auth/` relays OAuth codes to the shell |
| `(app)/insights/…` | The Desk, stored insights, generate entry; `session/` is the insights workspace |
| `(app)/canvas` | The canvas: the insights session, as the canvas agent, with its documents as frames on a desk you pan, zoom and arrange (a column on a phone), sessions in tabs and frame layouts kept by the browser |
| `(app)/audit/seo/[sessionId]` | SEO audit hub and live workspace |
| `(app)/content/…` | Content Studio: hub tabs, the `plan/` board, the content workspace under `posts/` and `sessions/` |
| `(app)/execute`, `scheduled` | Change-set review; runs nobody starts by hand |
| `(app)/editor/[videoId]` | Editor Studio: a recording on this computer, a cut list a person approves, the render and its publishing kit |
| `(app)/connections` | The Toolbox (the old name stays: OAuth callbacks and the shell's deep link land there) |
| `(app)/artifacts`, `activity`, `usage`, `memory` | Library, cross-agent feed, usage, memory |
| `(app)/settings/models`, `profile`, `agents` | Tiers and providers; profile; connect your AI agent |
| `(app)/projects`, `project/[projectId]` (+ `members`, `memory`) | Projects; Project context; members; project memory |
| `invite/[token]`, `authorize`, `open/audit/[conversationId]` | Signed-out entry points outside every group: invitation, agent consent, report share link |

**Every routable segment renders `LocalBackendGate`** (`check:gate`, in
`check:parity`). The desktop shell learns its backend's port at runtime, and
the gate holds hydration until `lib/localBackend.js` has it; an ungated page
calls the hosted API, the 401 reads as a dead session, and the user is signed
out. Below the gate the first render must match the server's, so read browser
state (`localStorage`, `isLocalBackendActive()`, `isMac()`) in an effect. The
check's `ALLOWED` list claims a subtree reaches no backend; it is not a way to
quiet the check.

## Artifacts

An artifact is one self-contained folder the app draws from a run of data;
the audit's report is the first (`src/artifacts/site-health/`, #630). What
the format is and why: [`docs/engineering/artifact-format.md`](../docs/engineering/artifact-format.md).
The rules as code are `lib/artifactFormat.js`, and each artifact's own
`AGENTS.md` says what must not change in it.

- **An artifact is real files, and three generated ones follow them.** Edit
  the folder, then `npm run artifacts:build`: it rewrites the folder's
  `artifact.lock.json` (a hash of every file), `src/artifacts/index.gen.js`
  (what the app imports) and `backend/agents/artifacts/_bundle.py` (what the
  agent that fills it reads: the schema, the sample and the skills).
  `check:artifacts`, in `check:parity`, fails when any is stale, the way
  `check:i18n` holds the catalogues.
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
  only; the build refuses a skill with anything else in it. Change it with
  the schema, in the same commit.
- **A carousel or a video is a `stage` on the manifest, never a new kind.**
  `stageOf`, `stagePositions`, `SEEK` and `fromTemplate` in
  `lib/artifactFormat.js` are the rules (#657,
  [`artifact-stage.md`](../docs/engineering/artifact-stage.md)). The template
  is one page (`app.kind: "static"`), framed by `host/StageView.jsx` at its
  true size and moved by `lib/stageHost.js`. The first is
  `src/artifacts/carousel/`. This app turns pages (`DRIVES`); time is not
  played yet.
- **A carousel post made since templates is drawn by one.** The post's
  `carousel_template` names it; `lib/carouselRun.js` maps the agent's stored
  slides onto the template's run, once, for the preview
  (`components/content/TemplateSlides.jsx`) and for the agent's
  `render_slide` (`ContentWorkspace`'s `renderWithTemplate`, which draws
  every frame the template has and sends the rest as `sizes`). A post with
  no template, or a slide the agent laid out itself (`kind: "design"`),
  stays on the old engine (`SlidesCarousel`, `lib/slideDoc.js`);
  `drawnByTemplate` decides, and the backend's `drawn_by_template` says the
  same. The template's page loads nothing, so its pictures come as data:
  URLs from `GET /content/posts/{id}/pictures`, one slide at a time.
- **A stage along time is words over a clip.** The manifest's
  `stage.under` names the run's clips (`stageUnder`); `host/TimeStage.jsx`
  plays the first in its own `<video>` and lays the template's page over it
  with a clear ground, sending the page the clip's time on every frame (one
  seek in flight at a time). The page keeps no clock. The second template
  is `src/artifacts/captioned-short/`. `lib/stageExport.js` saves one as an
  MP4 by recording a canvas in real time: the clip must be a blob: url or on
  this origin to be read back, so the app fetches it through
  `GET /content/posts/{id}/clip`. A video post's own words map onto the
  template in `lib/shortRun.js` (its hook, its save line); the saved file
  goes back as a new take (`POST /content/posts/{id}/video/takes`).
- **A brand's version of a template sets values, never code.** A project
  keeps its carousel look in `content_brand.carousel` (the template by
  range, the values), and each post a copy from the day it was made
  (`carousel_look`): a post is always drawn with its own copy, so a later
  change never redraws half of it. `lib/carouselBrand.js` works the values out from the
  brand's two colours and holds a saved version to the template's own
  `values.schema.json` through `fromTemplate`. One that fails is not used
  and the template's own look is drawn. A colour ends up in a stylesheet,
  so it is six hex digits at every step: the schema, the backend
  (`agents/content/carousel_brand.py`) and the template's page.
- **A picture of a stage comes from a still, and a still is refused whole.**
  `lib/stageCapture.js` asks the page for each frame as markup and draws it in
  the app's own document, where no frame policy applies. So `stillElement`,
  `stillAttribute` and `stillCss` are an allowlist: add to them deliberately,
  never strip and draw anyway. `npm run check:stills` (in the `app-layout`
  job) runs the walk in Chromium and WebKit on stills that each try one way
  out; add a case there with any rule you add. To see the pictures:
  `/preview`, scene `stage-carousel-stills`.
- **A block the app draws goes in `components/artifacts/blocks/`** and in
  `BLOCKS` in `host/ArtifactView.jsx`. It takes `{ block, ctx }`, is written
  in tokens and `@`-variants like any component, and gets a `/preview` scene.
  A layout can name these blocks and cannot bring one.
- **A block the artifact brings is a page under its `blocks/`**, drawn by
  `host/OwnBlock.jsx` in a sandboxed frame under `withFramePolicy`. It talks
  to the host in MCP Apps messages (`UI` in `lib/artifactFormat.js`), holds no
  words of its own and requests nothing. The block that holds it shows the
  same data as text when it fails. What a page writes back is clipped data,
  never an instruction (`clipLog`).
- **A built-in artifact's words are translated here**: its layout is English,
  and a table beside `lib/artifactCopy.js` (`siteHealthCopy.js`,
  `searchGrowthCopy.js`, `growthReportCopy.js`) maps each string to its `msg`. A test fails on a
  layout string with no entry, and on an entry the layout no longer uses.
- **A stored run is drawn by the artifact it names**
  (`components/artifacts/StoredArtifactRun.jsx`): the row's content type is
  `application/vnd.duct.artifact-run+json` and `meta.artifact_id` says which.
  The layout comes from this build, never from the row, except for a report
  the agent designed (`duct/artifacts/runtime`, `lib/designedReport.js`):
  Duct wrote its layout and schema onto the row from catalogue blocks, and
  `lib/__fixtures__/designed-report.json` holds the two validators to one
  verdict. Or the agent wrote it as a page: the row carries a `static`
  manifest and `meta.page`, checked by `validateManifest` and `checkBundle`
  before `host/PageView.jsx` draws it in `OwnBlock`'s sandbox at the height
  the page reports. Or the agent built an app: a `react` manifest and its
  source in `meta.app`, which `host/AppView.jsx` builds at draw time
  (`lib/reactApp.js`: Sucrase, Tailwind for the app's own classes
  (`lib/frameStyles.js`), then one page that links the kit and carries Duct's
  glue), holds to `checkBundle` with the kit's addresses as its only way out,
  and hands to `PageView`. The kit (`src/frame-kit/`: `duct/ui`,
  `duct/charts`, `duct/blocks`, icons, on Preact's compat layer) is built by
  `scripts/build-frame-kit.mjs` into `public/frame-kit/` (gitignored, on
  `predev` and `prebuild`), served with CORS from `public/_headers` and
  `next.config.mjs`. Its manifest `lib/frameKit.gen.js` and the app skill's
  `kit.md` are checked in and held by `check:parity`: change the kit or bump
  a package, run `npm run frame-kit:build`, commit both. Every `OwnBlock` frame gets the app's DM Sans face as a
  data URL (`frameFont` in `lib/artifactHost.js`), never a fetch, and the
  orange fill with its on-colour as `--duct-primary` and `--duct-on-primary`.
  An app that declares tools (`manifest.capabilities`) calls them through
  `duct/host` in the kit, MCP Apps' `tools/call` over postMessage; OwnBlock
  hands each to `lib/appHost.js`, which refuses an undeclared name, holds the
  frame's rate and sizes, and forwards to `POST /api/user/apps/{id}/call`.
  AppView draws "Uses: …" and, outside the frame, the prompt for the
  person's own MCP server; the frame can raise neither. Its watchdog pings
  an app and closes one that stops answering (`FAILURE.unresponsive`).
  `/preview`: `designed-report-app-host`.
  `scripts/check-frame.mjs` measures a stored page or app as drawn
  (contrast, text size, names, targets, overflow); the canvas eval runs it.
  Refresh weekly is offered only when `canRefresh` finds a source to
  read again: `ONE_OFF_SOURCES` (a file, a web page) mirrors the backend's,
  which refuses the schedule too.
- **A report being written is a frame on the canvas** (`lib/reportDraft.js`,
  `host/DraftView.jsx`): the reducer keeps the latest `tool_activity` of
  kind `draft` as `reportDraft`, never a transcript row. A page streams
  static (`staticPage`, a frame with `sandbox=""`), an app shows its run's
  figures and compiles only once stored, and the stored frame `succeeds` the
  draft and takes its place (`inheritPlaces`). `/preview`:
  `canvas-board-draft-*`.
- **A file on the canvas is drawn as itself** (`components/canvas/FilePreview.jsx`,
  rules in `lib/filePreview.js`): a row of kind `file`, its bytes fetched as a
  member and capped (`PREVIEW_MAX_BYTES`, `TEXT_MAX_CHARS`). The content is
  untrusted: a cell is text, a picture or SVG is an `<img>`, HTML goes in the
  sealed frame, and a PDF is the browser's viewer from a blob typed
  `application/pdf`, the one blob the app frames (`blob:` in `FRAME_SOURCES`,
  held by `check:frame-policy`). `/preview`: `canvas-board-files`.
- **Every growth report is an artifact** (Search growth, Growth overview,
  Social posts, Product), drawn by `ArtifactView` and nothing else. A report
  stored in the old block shape is read into its template's artifact by
  `lib/legacyGrowthReport.js` (`StoredArtifactRun`'s `legacy`); there is no
  second renderer to add a block to. Their shared parts (`headline`,
  `signals`, `actions`, `sources`, a series) stay the same shape in all four:
  Home's tile reads any of them (`coverFrom`), and the backend's
  `test_artifact_runs.py` fails when they drift.
- **Its tests travel with it**: `tests/checks.json` says what must hold for
  each fixture run, and `artifactFormat.test.js` runs every folder's, so a
  change to a block that breaks an artifact fails `npm test`.

## Shared modules

Each `lib/` module's header says what it owns and why; read it before
changing one. Reach for these instead of writing your own:

- `lib/format.js` for dates, numbers and labels (`no-local-formatter`).
- `lib/authFetch.js` for anything user-scoped: `authedRequest` /
  `authedFetch`, or `throwForStatus` when you parse errors yourself. It owns
  the token key (`no-hardcoded-token-key`) and what a 401 means.
- `lib/visibility.js`'s `pollWhileVisible(tick, ms)` for every poller.
- `lib/contentMetrics.js`'s `metricValue` / `metricsOf` for a post's numbers
  (`no-raw-post-metric`).
- `lib/sse.js` for every streaming endpoint.

## UI conventions

**[`DESIGN.md`](DESIGN.md) is the design and UX companion**: tokens as built,
the page frame, one canonical pattern per job, content awareness, voice, and
the screen review checklist. Read it before building or restyling any screen.
When a screen is off and the reason will not come, its "Go and look" section
lists the reference builds to compare against your `/preview` frame. The full
reasoning behind the layout system is
`docs/engineering/2026-09-01-desktop-adaptive-ui-review.html`.

**Sizing: ask the container, not the window.** The sidebar takes 16rem out of
the viewport and the agent panes are user-resizable, so `lg:` can be true
while the box you are in is 300px. Each layout region declares a container
(`.app-main`, `.app-main-wide`, the full-bleed wrapper, both `SplitWorkspace`
panes), so components use `@`-variants and are correct wherever they sit.

- Content: `@container` variants on Tailwind's `@`-scale: `@md` 28rem, `@lg`
  32rem, `@xl` 36rem, `@2xl` 42rem, `@4xl` 56rem. Roughly 224px per grid
  column.
- Viewport (`sm:`/`md:`/…) only for genuine device concerns: the sign-in
  page, the sidebar's mobile sheet, and `md:text-sm` on chat inputs (it stops
  iOS zooming a sub-16px field). `SplitWorkspace` splits at `@xl/split`, its
  own width: `md:` said "split" with the sidebar's 16rem already gone and
  clipped the right pane on an iPad in portrait and an iPhone in landscape.
- **Safe areas are applied once, at the edge.** The body pads left and right
  only (`styles/theme.css`); the top and bottom insets belong to whatever
  touches that edge (`.app-header`, the composer, the sidebar container,
  sheets, the corner notices). A full-height layout (`h-svh`, `h-dvh`) never
  adds them again, and a `fixed` element pads itself, because the body's
  padding does not reach it. Left and right are separate values on purpose:
  iPhone Duo's are asymmetric.
- No hand-picked pixel breakpoints for layout. The one breakpoint by number
  is about the device: `styles/base.css` grows the root font size by 1.25
  past 187.5rem (3000px) and 1.5 past 225rem (3600px), so a 4K screen at 100%
  reads like one at 150%. Everything in rem follows.
- **A screen is judged at eight sizes**, the ones `design/tools/capture.mjs`
  shoots (`design/tools/screens.mjs` `VARIANTS`): phone 390, iPad 820 and
  1180, the desktop app's 1100, laptop 1440 light and dark, 2560 (4K at 150%)
  and 3840 (4K at 100%). `check:layout` measures the seven widths, the first
  four in WebKit too. Past the 81rem cap a framed page centres its column and
  a full-width tool surface keeps the window's edge.
- Before adding `container-type` anywhere new: it implies `contain: layout`,
  which makes that element the containing block for `position: fixed`
  descendants. Overlays are portalled for this reason, or they shrink to it.

**Heavy code loads when it is on screen**: charts, Mermaid and the syntax
highlighter are `lazy()` imports behind a same-size placeholder, and a
package's single file is imported by path (`no-static-heavy-import`). Measure
a route the way `docs/engineering/2026-10-28-performance-review.md` did,
before and after.

**Long transcripts stay flat.** The chat pane re-renders on every token and
every clock tick, so anything it draws per row is `memo`ised and takes props
that keep their identity (the reducer preserves unchanged rows). A stream that
re-parses everything so far (a brief, a report) is throttled, never debounced:
a debounce never fires while chunks keep coming.

**Platform hooks.** The root layout sets `data-platform` (mac, windows,
linux, other) and `data-shell="desktop"` on `<html>` before first paint;
`styles/base.css` holds the rules that read them. Use them for platform fit
(Linux drops backdrop blur, WebKitGTK's slow path), never for features, which
gate on `getShellInfo()` capabilities.

**Units.** Type, spacing and sticky offsets in `rem`, so they follow the
reader's text size. Device units stay `px`: borders, outlines, shadows, radii,
1px optical nudges. Prose gets `max-width: var(--measure)` (68ch) or the
`.measure` utility, never tables, code or column layouts.

**Every screen is built from the page frame**:
`<Page><PageHeader title=… status=… actions=… help=… />…</Page>` from
`components/ui/page` (DESIGN.md "The page frame"). If a screen needs something
the frame does not do, change the primitive and its `/preview` entry, never
the one screen. **Generated content fills slots; it never shapes the layout**
(DESIGN.md "Content awareness"; `arrangeDesk` in `lib/desk.js` with
`lib/__fixtures__/deskScenarios.mjs` is the worked example). Orange words are
`text-brand`, never `text-primary` (`no-primary-text`).

**Four checks hold the design system, and none is advisory.** Each script's
header says what it catches.

- `scripts/check-design-system.mjs` (`npm run check:design`) is a
  **ratchet**: each rule carries an `allow` map of genuine exceptions, each
  with its reason. Removing a name is permanent. Adding one is a decision you
  write a sentence for, not how you quiet the check, any more than adding a
  file to `test_harness_boundaries.py`'s allowlist fixes a red test.
- `scripts/check-page-frame.mjs` (also in `check:design`): every routed screen
  under `app/(app)` renders `PageHeader`, except the full-bleed workspaces in
  the layout's `FULL_BLEED_PREFIXES`.
- `scripts/check-contrast.mjs` (`check:contrast`): WCAG maths on the real
  oklch tokens, and every `--color-*` utility the app writes is mapped in
  `@theme inline`.
- `scripts/check-layout.mjs` (`check:layout`, needs the dev server): every
  framed screen at the seven widths against the fixture backend. **Run it
  before calling any UI change done**; a worktree without
  `site/node_modules` passes `PLAYWRIGHT_FROM=<repo>/site`.

The first three run in `npm run check:parity` (eleven scripts) in the
`app-checks` job; `check:layout` is the `app-layout` job. Why checks and not
prose: every finding in
`docs/engineering/2026-09-06-design-system-contrast-review.md` had been fixed
once before and had come back.

**CSS lives in `src/app/styles/`.** `globals.css` is a manifest of imports and
nothing else; order is load-bearing (see its header). Add a partial for a new
concern rather than growing an existing one, and put page-specific styling
with the page.

**Shared primitives: use them, don't re-fork.** Each one's header says how.

- Page frame: `ui/page`, `ui/card`, `ui/textarea`. Overlays: `ui/dialog`,
  `ui/lightbox` (`no-hand-rolled-backdrop`).
- Waiting: `ui/spinner`, `ui/skeleton`. Asking: `ui/confirm-dialog`
  (`useConfirm()`). Long text: `ui/clamp-text`.
- Corner notices: `ui/corner-notice`. A notice that tells outranks one that
  asks: an asker (`StarAsk`, rules in `lib/starAsk.js`) passes `yields` and
  steps aside; a new notice that asks for something yields too.
- Agent shells: `hooks/useAgentSession`, `workspace/AgentChat`,
  `workspace/SplitWorkspace`, `PipelineProgress`, `workspace/CodeBlock` (see
  "Agent workspaces" below).
- Shortcuts: `lib/shortcuts`' `useShortcut("mod+k", fn)`; an Enter-to-send
  handler checks `isComposing(e)` first, or it sends half-written Japanese,
  Chinese and Korean. Commands: `useRegisterCommands`. Navigation:
  `lib/navigation`'s `NAV_SECTIONS`, the one source for sidebar and palette.

**Review the whole screen, not the part you touched.** Before changing any
part of a screen, run DESIGN.md's "Screen review checklist" on all of it (an
agent with the maintainer's `design-sense` skill runs its pre-ship checklist
too; nobody else needs it), and name its reader: one of the three personas in
[`docs/personas/`](../docs/personas/README.md) (`solo`, `team`, `marketer`),
never developers, walked once with that persona's role-play brief. A surface
that grows one feature per PR passes every per-PR check and still fails as a
whole: the plan-from-work sheet reached five questions under a paragraph, a
drawing of invented data as its heaviest element, a one-option picker and
developer words before the 2026-11-23 review. Fix what the checklist finds in
the same change.

**Look at it before you call it done.** CSS written and never rendered is a
guess, and guesses compound. If a change touches layout, spacing, alignment or
colour, render it and measure; the person reviewing the PR is not your
renderer. Two things about where to look:

- The desktop shell is WKWebView, so a screen judged in the desktop app is
  verified in Playwright's `webkit`, not only `chromium` (`site/node_modules`
  has both).
- A long-lived Duct Dev window takes Turbopack's hot updates and can miss the
  stylesheet: on 2026-09-21 it showed new copy on an old layout, because
  `~/Library/Caches/ai.getduct.desktop.dev/WebKit/NetworkCache` held a
  stylesheet from before the edits. After a CSS change, reload the dev window
  before trusting it, and before telling anyone the layout is broken or fixed.

**Use `/preview`**, the dev-only route that mounts one component at a time in
the real app's CSS. Surfaces, lenses, the `window.__preview` measurement API,
and how to drive it are the `component-preview` skill
(`.agents/skills/component-preview/SKILL.md`). Full-app visual review is a
heavier job: do it only when asked, or when the change is to a whole screen's
composition.

**A new component gets a preview entry in the same change, not a follow-up.**
`/preview` is the component library's documentation, the one place a
contributor or a future agent sees what exists. Ship one of:

1. a `PRIMITIVES` entry in `preview/system.jsx` for a new `components/ui/*`
   part with a variant to choose between (the narrow exception is explained
   at the top of that file);
2. a canon row in `DESIGN.md` plus its example in `preview/catalogue.jsx` for
   a new canonical pattern;
3. short of either, a `preview/scenes.jsx` entry, so it can at least be seen
   in isolation.

A component with none of these is undocumented, whatever comment describes
it. One scene is also a camera: the QA agent photographs every report and
brief a run left through `qa-artifact` (`scripts/shots/board.mjs`), so a change
to the document pane changes what its reviewers see. A component that fetches takes an injectable loader with a real default
(`loadEntities` on `ProjectEntitySelect`), so a scene can stub it.

## Agent workspaces

Three agents (content, audit, insights) share one session protocol, in
`lib/agentSession.js` (the pure reducer) and `hooks/useAgentSession.js` (the
effects). A workspace composes that hook with `workspace/AgentChat` and
`workspace/SplitWorkspace` and keeps only its right pane, its own events in
`onEvent`, and its copy; `components/content/ContentWorkspace.jsx` is the
reference. How the transcript, composer, working line and document pane work,
and why: [`docs/engineering/app-agent-workspace.md`](../docs/engineering/app-agent-workspace.md).
Read it before changing any of them.

- **Never fork the chat pane or the lifecycle.** A new agent gets a new
  workspace file of ~150 lines, not a new `*Chat.jsx`. Two forks of the chat
  had drifted 600 lines apart while rendering the same thing; a third had
  none of the fixes.
- **A row or a card in the transcript is built from the kit**
  (`workspace/Transcript.jsx`): `TranscriptLine` for what the agent did,
  `TranscriptCard` for what asks or records a decision, each in a
  `TranscriptBlock`. The kit owns the text edge, the gap, the 28rem measure
  and the two sizes (14 and 12); a row never sets its own. A burst of calls
  folds to one line once settled (`lib/transcript.js`, `workspace/WorkBurst`),
  so a new activity kind needs words for its row, not a layout. `/preview`
  scene `chat-reply` is the whole thing to judge; the rules are in
  [`app-chat-transcript.md`](../docs/engineering/app-chat-transcript.md).
- **A new pause is one entry in `workspace/PauseCard.jsx`, drawn in both
  states**: waiting, and answered (`answer`), which the transcript keeps as a
  row where it was asked, live and on a reopened thread. The reducer, the
  hook and the backend route already carry any pause event that arrives with
  an `interrupt_id`.
- **A new protocol event goes in the reducer, with a fixture.**
  Agent-specific payloads stay in the workspace's `onEvent`.
  `backend/tests/test_app_event_contract.py` parses `lib/agentEvents.js`,
  `lib/insightsEvents.js` and every fixture and fails when an event name,
  error code, step id or memory kind exists on one side only (`LEGACY_*`
  excepted, since the app deploys first). Add the member to both enums in the
  same change, and record only kinds the backend stores.
- **Phases are the protocol, not a UI mood.** Only the reducer moves `phase`;
  a workspace passes `inputDisabled` rather than inventing a state.
- **Failures are typed; copy comes from the code.** A new failure kind is a
  new `ErrorCode` (mirrored from the backend) with a row in `ERROR_COPY`,
  rendered with `errorText(i18n, value)`, never a regex on the message.
- **Notifications come from phase transitions, never from a workspace.** A
  workspace sets `notifyAs`; `hooks/useAgentNotifications.js` and
  `lib/notify.js` do the rest (`no-direct-notification`).
- **A new visible tool is a mapper in `backend/agents/core/activity.py`, an
  entry in `ACTIVITY_TOOLS`, and a `/preview` scene**, never a per-agent pane
  or a second card component.
- **Run the smoke test after touching the shell**: `npm run mock:agents`, then
  `node scripts/smoke-agent-workspaces.mjs` (CI runs it in `app-layout`). A
  new path where the page waits on the backend gets a step in it.

## Interface language

The interface is translated (English, Spanish, Brazilian Portuguese, German,
Japanese, Simplified Chinese) mechanically. Copy is written in English inline;
Lingui derives each message's id from that English, and `check:i18n` fails
on an untranslated string, a stale catalogue, or a literal the catalogue
cannot see. **Any change that touches copy ends with `make i18n`** at the
repo root (extract, fill, compile, for app and site); the Makefile target is
the loop. Brand and product names stay English through the glossary's `keep`
list: [`scripts/i18n/README.md`](../scripts/i18n/README.md).

Two traps in the loop:

- **Run it on Node 22**, the version in `.nvmrc` and CI. Lingui starts every
  subcommand behind `import.meta.main`, which Node 23 does not have, so there
  `extract`, `compile` and `check` all exit 0 having done nothing.
- **Staleness is `lingui check sync`**, a byte-for-byte compare with what
  extract would write. `scripts/i18n/po.py` writes catalogues back in
  Lingui's layout; if the check fails straight after a fill run with nothing
  else changed, that writer has drifted. Fix it rather than re-running
  extract to paper over it.

**How to write copy so the catalogue sees it.** One import per file:
`import { Trans, useLingui } from "@lingui/react/macro";`

| Copy | Write |
|---|---|
| JSX text | `<Trans>Restart to update</Trans>` |
| Text with markup or values | `<Trans>You’re on {version}. <b>Restart</b> to update.</Trans>` — keep the element and the value inside one `<Trans>`; a sentence split across three Trans cannot be reordered by a translator |
| Attribute, prop, or any string in code | `const { t } = useLingui();` then `` t`Dismiss update notification` `` |
| Values in a string | `` t`Duct ${version} is available` `` — a plain identifier. Assign `update.version` to `const version` first; a member expression becomes `{0}` in the catalogue and the translator cannot tell what it is |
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
takes `i18n` and a `msg` descriptor, or returns a code. `lib/desk.js` returns
codes and facts (`{ code: "waiting" }`) that the desk components map to `msg`
tables, because `scripts/check-desk.mjs` runs it under plain Node where no
macro exists.

- **Tests:** vitest has no macro pass, so `vitest.config.mjs` aliases the
  macro entry points to `src/lib/__tests__/stubs/lingui-macro.js`, which
  returns the English. Assert on the English string.
- **Server components:** the root layout calls `activateRequestI18n()` from
  `src/i18n/server.js`, and so must any server page or layout that renders
  translatable text, because a client-side navigation renders the page
  without its parents.
- **Where the language comes from:** the `duct_lang` cookie, else
  `Accept-Language`, else English, resolved once per request in the root
  layout. The cookie shadows `interface_language` on the profile
  (`lib/userProfile.js` writes it on every load and save) so a second device
  follows the first; the signed-out selector on `/start` and sign-in writes
  only the cookie. `components/LanguageMenu.jsx` is the one switcher, and
  `router.refresh()` applies a switch without a reload.
- **Three language fields, kept apart** (#125, #126, #127):
  `interface_language` is this one, a catalogue tag; `communication_language`
  is what Duct writes *to you* in, any language a model speaks; a project's
  output language is the deliverable's. Adding an interface language is one
  entry each in `lingui.config.mjs`, `src/i18n/locales.js` and
  `service/profile.py`'s `INTERFACE_LANGUAGES`, and a fill run.
- **`@lingui/swc-plugin` is pinned exact and moves with Next as a pair**: a
  Next bump re-tests it, and the gate is `npm --prefix app run build`
  completing. The history is beside `swcPlugins` in `next.config.mjs`.
- To see a screen in another language, `/preview` has a locale switch and a
  `pseudo` locale (the `component-preview` skill).

## Tests

`npm test` (vitest) covers the pure-logic layer only:
`src/lib/__tests__/*.test.js`, in `environment: "node"` on purpose. A module
that touches `window` or `document` through plain functions is still testable:
stub what it reads (`localStorage`, `document.cookie`, `fetch`) on
`globalThis` in a `beforeEach`, as `authFetch.test.js` and `consent.test.js`
do. Component tests need `@testing-library/react` and `jsdom`, which are not
set up; adding them is its own change. E2E tests live in `site/`. None of this
rules out driving a browser to look at what you built: see "Look at it before
you call it done".

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
