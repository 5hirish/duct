---
trigger: glob
globs: app/src/components/artifacts/host/**, app/src/components/canvas/**, app/src/frame-kit/**, app/src/shipped-apps/**, app/src/lib/designedReport.js, app/src/lib/reactApp.js, app/src/lib/frameStyles.js, app/src/lib/frameKit.gen.js, app/src/lib/appHost.js, app/src/lib/shippedApps.js, app/src/lib/shippedApps.gen.js, app/src/lib/artifactHost.js, app/src/lib/framePolicy.js, app/src/lib/reportDraft.js, app/src/lib/filePreview.js, app/scripts/build-frame-kit.mjs, app/scripts/build-shipped-apps.mjs, app/scripts/check-frame.mjs
paths:
  - "app/src/components/artifacts/host/**"
  - "app/src/components/canvas/**"
  - "app/src/frame-kit/**"
  - "app/src/shipped-apps/**"
  - "app/src/lib/designedReport.js"
  - "app/src/lib/reactApp.js"
  - "app/src/lib/frameStyles.js"
  - "app/src/lib/frameKit.gen.js"
  - "app/src/lib/appHost.js"
  - "app/src/lib/shippedApps.js"
  - "app/src/lib/shippedApps.gen.js"
  - "app/src/lib/artifactHost.js"
  - "app/src/lib/framePolicy.js"
  - "app/src/lib/reportDraft.js"
  - "app/src/lib/filePreview.js"
  - "app/scripts/build-frame-kit.mjs"
  - "app/scripts/build-shipped-apps.mjs"
  - "app/scripts/check-frame.mjs"
---

# App frames: what the agent writes, drawn on the canvas

A stored run is drawn by the artifact it names, with this build's layout
(`.agents/rules/app-artifacts.md`), except for these, where the agent made
the document itself. Everything a model wrote is untrusted: it runs in
`host/OwnBlock.jsx`'s sandbox under `withFramePolicy`
(`app/src/lib/framePolicy.js`).

- **A report the agent designed** (`duct/artifacts/runtime`,
  `lib/designedReport.js`): Duct wrote its layout and schema onto the row
  from catalogue blocks, and `lib/__fixtures__/designed-report.json` holds
  the app's and the backend's validators to one verdict.
- **A page**: the row carries a `static` manifest and `meta.page`, checked by
  `validateManifest` and `checkBundle` before `host/PageView.jsx` draws it in
  `OwnBlock`'s sandbox at the height the page reports.
- **An app's own page is a window; everywhere else a frame is as tall as its
  content** (`fill`, from `apps/[appId]/page.jsx` down to `PageView`, and
  `.app-main-fill`): the top bar is that page's header as it is every screen's
  (`PageHeader`, `ui/app-bar.jsx`, with the app's Access button drawn into it
  by `AppView`),
  the frame takes the height under it and
  the app scrolls inside it, which is the only place something in an app can
  stay at the bottom of the screen (`sticky`). An app that pins something
  designs both: on a board or a share link it rests where it is in the
  document. `/preview`: `post-studio-window`.
- **Any uncaught error closes an app** (the glue's `fail` in
  `lib/reactApp.js`), and the browser's "ResizeObserver loop" notice is one:
  an app that changes its page from inside a `ResizeObserver` does it a frame
  later (`watching` in `shipped-apps/post-studio/Lead.jsx`).
- **An app**: a `react` manifest and its source in `meta.app`, which
  `host/AppView.jsx` builds at draw time (`lib/appPage.js`, `lib/reactApp.js`: Sucrase,
  Tailwind for the app's own classes (`lib/frameStyles.js`, which reads a
  class with a square bracket whole: its commas and parentheses are the
  class, not the code around it), then one page
  that links the kit and carries Duct's glue), holds to `checkBundle` with
  the kit's addresses as its only way out, and hands to `PageView`.
- **A designed piece** is a page or an app whose row names an artboard
  (`meta.artboard`, `lib/artboards.js`): `host/Artboard.jsx` draws it edge to
  edge at that width and scales it down whole where there is less, the desk
  sizes its frame by it (`frameWidth`), and a designed page gets Duct's bridge
  because the agent writes none. `/preview`: `canvas-board-pieces`,
  `designed-piece`.
- **The agent is shown a piece it designed by this browser**
  (`lib/pieceCamera.js`, on `piece_look_requested`): the page runs once more in
  a clear frame, hands its document over, and is drawn as an image, so nothing
  a model wrote enters this document. The smoke test takes one. `/preview`:
  `designed-piece-look-*`.
- **The kit** (`app/src/frame-kit/`: `duct/ui`, `duct/charts`, `duct/blocks`,
  icons, on Preact's compat layer) is built by
  `app/scripts/build-frame-kit.mjs` into `public/frame-kit/` (gitignored, on
  `predev` and `prebuild`), served with CORS from `public/_headers` and
  `next.config.mjs`. Its manifest `lib/frameKit.gen.js` and the app skill's
  `kit.md` (`backend/agents/skills/library/app/`) are checked in and held by
  `check:parity`: change the kit or bump a package, run
  `npm run frame-kit:build`, commit both.
- **Every `OwnBlock` frame gets the app's DM Sans face as a data URL**
  (`frameFont` in `lib/artifactHost.js`), never a fetch, and the orange fill
  with its on-colour as `--duct-primary` and `--duct-on-primary`.
- **An app that declares tools** (`manifest.capabilities`) calls them
  through `duct/host` in the kit; `OwnBlock` hands each call to
  `lib/appHost.js`, whose header has the limits. `host/AppAccess.jsx`
  draws, outside the frame, the Access list and the question for what waits for
  a stored yes: a tool on the person's own MCP server, and the three that change
  a post at once (`ACTS`: `skip_draft`, `take_back`, `restore_words`), which are also sent only
  on a press in the app's own frame (`NEEDS_PRESS`, `pressInside`), one at a
  time and two a press at most: a browser keeps a press for seconds and cannot
  say which call it was for. `OwnBlock`'s watchdog closes an app that stops
  answering (`FAILURE.unresponsive`). `/preview`: `designed-report-app-host`.
- **Some tools are the host's own, and Duct never runs them** (`local` on
  `createAppCaller`, supplied by `host/AppView.jsx`): held to the same
  declaration and limits, run in this browser. `ask_duct` types the app's
  request for the person to send: into the chat beside the app on its own
  page (`AppPageContext`, #981), into Canvas elsewhere. `stop_duct` stops that
  chat's turn. The page tells the frame when a turn there ended and what Duct
  has open (`PROJECT_CHANGED`, `DUCT_WORKING`; the kit's `useProjectChange`,
  `useDuctWork`), and nothing of what was said. `open_duct` opens a page of Duct by
  its kind (`DUCT_PAGES`): the host writes the address, and an address in the
  arguments is never read. `publish_post` opens Duct's own `PublishModal`
  and answers only how it closed: **no app can publish**. Each
  is refused `needs_click` without a press. Once one has run, Duct is told its
  name and what `TOLD` keeps, never which post. A slow tool is given longer by
  name (`CALL_LIMITS.timeoutMsByTool`).
- **An app drawn with no host still gets a caller** when it declares tools
  (`createHostlessCaller`): a thumbnail (`RunThumbnail` takes the row's id
  off, so no card ever calls for an app nobody opened) and a public share
  link. Every call is refused with code `no_host` and the app draws a resting
  state; it gets no Access button. An app that calls tools designs its
  `no_host` state: `/preview` `daily-brief-cover`.
- **An app that ships with Duct is ordinary files** in
  `app/src/shipped-apps/<key>/`: its source, flat, and an `app.json` (title,
  icon, manifest, the run it opens on). Nothing imports them.
  `app/scripts/build-shipped-apps.mjs` holds each to the rules an agent's app
  is stored under (`shippedProblems` in `lib/shippedApps.js`; the backend's
  `check_app` is the authority) and writes them to
  `backend/service/app_host/_shipped.py`, which the backend stores as each
  project's copy, and to `lib/shippedApps.gen.js`, which `/preview`, the
  fixtures and the tests draw. Both are checked in and held by
  `check:parity`: change an app, run `npm run shipped-apps:build`, commit
  both. Its words are English and outside the catalogue. No year in its
  source, comments included: the backend refuses a source that repeats a
  figure of its run, and the run's window holds the year. There are four, each
  with a `/preview` scene a state: Daily brief (#910, `daily-brief*`), SEO audit
  (#950, `seo-audit*`), Planner (#962, `planner*`) and Post studio (#963,
  `post-studio*`). An app words a refusal
  from its code and the tool's other fields (`data` on the kit's `HostError`).
  **A request it types into Canvas holds the app's own words, a date, a channel,
  her site's host, a number or an audit's reference, never a word read from a
  page, a report, a plan or a post** (each app's test in `lib/__tests__` feeds
  it hostile ones).
- **`app/scripts/check-frame.mjs` measures a stored page or app as drawn**
  (contrast, text size, names, targets, overflow); the canvas eval runs it.
- **Refresh weekly is offered only when `canRefresh` finds a source to read
  again**: `ONE_OFF_SOURCES` (a file, a web page) mirrors the backend's,
  which refuses the schedule too.
- **A report being written is a frame on the canvas** (`lib/reportDraft.js`,
  `host/DraftView.jsx`): the reducer keeps the latest `tool_activity` of kind
  `draft` as `reportDraft`, never a transcript row. A page streams static
  (`staticPage`, a frame with `sandbox=""`), an app shows its run's figures
  and compiles only once stored, and the stored frame `succeeds` the draft
  and takes its place (`inheritPlaces`). `/preview`: `canvas-board-draft-*`.
- **A frame that builds on another sits beside it, with a line between**
  (`builds_on` on each row of a conversation's list, `familyOrder` and
  `linkBetween` in `lib/canvasLayout.js`, `DeskLinks`): drawn from what the
  agent named, never guessed here. `/preview`: `canvas-board-family`.
- **What a document leaves Duct as is one menu** (`artifacts/ExportMenu.jsx`,
  `lib/artifactExport.js`). A page as a file keeps `withFramePolicy`,
  carries its own stand-in host and sits in a frame of Duct's (`sealedFile`),
  which is what stops it sending itself elsewhere; a page prints itself from a sandboxed frame,
  and what Duct draws is printed as a copy (`styles/print.css`).
- **A report or app leaves Duct by a public link** (#838,
  `components/share/ShareSheet.jsx`, `lib/shareLinks.js`): a frame's Share
  button previews the exact copy, publishes it and turns it off. The page
  behind the link (`app/r/[token]`, `components/share/SharedReport.jsx`) draws
  that copy with `StoredArtifactRun` from a row with no id, so an app in it
  has no host and every call is refused. Whether a sample still holds
  something real is the backend's verdict, never the app's
  (`.agents/rules/backend-reports.md`). `/preview`: `share-sheet*`,
  `shared-report*`.
- **A Markdown document is edited where it is read** (`docs/DocEditor.jsx`),
  the newest version only, and saves itself. `/preview`: `doc-editor`.
- **A frame named in the chat is a link to it** (`lib/frameLinks.js`,
  `workspace/FrameLink.jsx`): it holds the frame's id, never an address. The
  board answers `look` by moving there and ringing it, and `bringRight` opens
  the pane it is on. With no board around it, it is the frame's name.
  `/preview`: `canvas-frame-links`.
- **The SEO audit's report on the canvas is the audit screen's report**
  (`FrameFormat.AUDIT` in `lib/canvasFrames.js`): the site-audit skill stores
  the audit's own row, and the board draws its `structured_json.structured_data`
  with `SiteHealthReport`. It is Duct's artifact drawn from data, so it gets no
  sandbox of its own. `/preview`: `canvas-board-audit`.
- **A file on the canvas is drawn as itself**
  (`components/canvas/FilePreview.jsx`, rules in `lib/filePreview.js`): a
  row of kind `file`, its bytes fetched as a member and capped
  (`PREVIEW_MAX_BYTES`, `TEXT_MAX_CHARS`). The content is untrusted: a cell
  is text, a picture or SVG is an `<img>`, HTML goes in the sealed frame,
  and a PDF is the browser's viewer from a blob typed `application/pdf`, the
  one blob the app frames (`blob:` in `FRAME_SOURCES`, held by
  `check:frame-policy`). `/preview`: `canvas-board-files`.
