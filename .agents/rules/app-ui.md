---
trigger: glob
globs: app/src/components/**, app/src/app/**, app/src/hooks/**, app/scripts/check-*.mjs
paths:
  - "app/src/components/**"
  - "app/src/app/**"
  - "app/src/hooks/**"
  - "app/scripts/check-*.mjs"
---

# App UI: the detail behind `app/AGENTS.md`'s UI rules

`app/AGENTS.md` ("UI") holds the rules every screen change keeps;
[`app/DESIGN.md`](../../app/DESIGN.md) holds the look, the canon and the
review checklist. This is the rest, for when a change reaches layout,
loading, platforms or the checks. The full reasoning behind the layout
system is `docs/engineering/2026-09-01-desktop-adaptive-ui-review.html`.

## Sizing and layout

- **The top bar is every screen's header** (#992): `PageHeader` draws the
  name, its state and the screen's buttons there (`ui/app-bar`: `BarButton`,
  `BarMenu`, `BarSwitch`), and the page starts with its work. Never a title
  band in the page, a second title repeating a tab, or a row holding one
  button; a workspace has the same header, with `trail` and the real name of
  what is open. What gives way as the bar narrows is in `app/DESIGN.md`
  ("The page frame"), and `check:layout` holds it.
- **Viewport variants (`sm:`/`md:`/…) only for genuine device concerns**:
  the sign-in page, the sidebar's mobile sheet, and `md:text-sm` on chat
  inputs (it stops iOS zooming a sub-16px field). `SplitWorkspace` splits at
  `@xl/split`, its own width: `md:` said "split" with the sidebar's 16rem
  already gone and clipped the right pane on an iPad in portrait and an
  iPhone in landscape.
- **Safe areas are applied once, at the edge.** The body pads left and right
  only (`app/src/app/styles/theme.css`); the top and bottom insets belong to
  whatever touches that edge (`.app-header`, the composer, the sidebar
  container, sheets, the corner notices). A full-height layout (`h-svh`,
  `h-dvh`) never adds them again, and a `fixed` element pads itself, because
  the body's padding does not reach it. Left and right are separate values
  on purpose: iPhone Duo's are asymmetric.
- **The eight sizes a screen is judged at** are `design/tools/screens.mjs`'s
  `VARIANTS`, the ones `design/tools/capture.mjs` shoots; DESIGN.md's canon
  row "Responsive layout" says what each must do.
- **Before adding `container-type` anywhere new**: it implies
  `contain: layout`, which makes that element the containing block for
  `position: fixed` descendants. Overlays are portalled for this reason, or
  they shrink to it.
- **Platform hooks.** The root layout sets `data-platform` (mac, windows,
  linux, other) and `data-shell="desktop"` on `<html>` before first paint;
  `app/src/app/styles/base.css` holds the rules that read them. Use them for
  platform fit (Linux drops backdrop blur, WebKitGTK's slow path), never for
  features, which gate on `getShellInfo()` capabilities.
- **Heavy code loads when it is on screen**: charts, Mermaid and the syntax
  highlighter are `lazy()` imports behind a same-size placeholder, and a
  package's single file is imported by path (`no-static-heavy-import`).
  Measure a route the way
  `docs/engineering/2026-10-28-performance-review.md` did, before and after.

## Primitives and checks

- **Agent shells**: `hooks/useAgentSession`, `workspace/AgentChat`,
  `workspace/SplitWorkspace`, `PipelineProgress`, `workspace/CodeBlock`
  (`.agents/rules/app-agent-workspaces.md`).
- **Shortcuts**: `lib/shortcuts`' `useShortcut("mod+k", fn)`; an
  Enter-to-send handler checks `isComposing(e)` first, or it sends
  half-written Japanese, Chinese and Korean. Commands: `useRegisterCommands`.
  Navigation: `lib/navigation`'s `NAV_SECTIONS`, the one source for sidebar
  and palette.
- **The design checks**: `check:design`
  (`app/scripts/check-design-system.mjs`, a ratchet whose header explains
  its `allow` maps, and `app/scripts/check-page-frame.mjs`: every routed
  screen under `app/(app)` renders `PageHeader`; a full-bleed workspace in
  the layout's `FULL_BLEED_PREFIXES` renders it from its own component, which
  that check does not read),
  `check:contrast` and `check:layout`. The first three run in
  `check:parity` in the `app-checks` job; `check:layout` is the `app-layout`
  job and needs the dev server. A worktree without `site/node_modules`
  passes `PLAYWRIGHT_FROM=<repo>/site`.

## Reviewing and looking

- **Why the whole screen is reviewed**: a surface that grows one feature per
  PR passes every per-PR check and still fails as a whole. The plan-from-work
  sheet reached five questions under a paragraph, a drawing of invented data
  as its heaviest element, a one-option picker and developer words before
  the 2026-11-23 review. An agent with the maintainer's `design-sense` skill
  runs its pre-ship checklist too; nobody else needs it.
- **The desktop shell is WKWebView**, so a screen judged in the desktop app
  is verified in Playwright's `webkit`, not only `chromium`
  (`site/node_modules` has both).
- **A long-lived Duct Dev window can miss the stylesheet**: it takes
  Turbopack's hot updates, and on 2026-09-21 it showed new copy on an old
  layout because ~/Library/Caches/ai.getduct.desktop.dev/WebKit/NetworkCache
  held a stylesheet from before the edits. After a CSS change, reload the dev
  window before trusting it, and before telling anyone the layout is broken
  or fixed.
- **Full-app visual review is a heavier job**: do it only when asked, or
  when the change is to a whole screen's composition.
- **Which preview entry a new component gets**: a `PRIMITIVES` entry in
  `app/src/app/preview/system.jsx` for a new `components/ui/*` part with a
  variant to choose between (the narrow exception is at the top of that
  file); a canon row in `DESIGN.md` plus its example in
  `app/src/app/preview/catalogue.jsx` for a new canonical pattern; short of
  either, an `app/src/app/preview/scenes.jsx` entry. One scene is also a
  camera: the QA agent photographs every report and brief a run left through
  `qa-artifact` (`scripts/shots/board.mjs`), so a change to the document
  pane changes what its reviewers see. A component that fetches takes an
  injectable loader with a real default (`loadEntities` on
  `ProjectEntitySelect`), so a scene can stub it.
