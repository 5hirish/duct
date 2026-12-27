# design/

**Every UI change starts from the screen as it ships, at all eight sizes.** Anyone can capture that with this folder's tools. The maintainer also keeps the captures as an editable canvas on Claude, which helps but is never a step a contributor needs.

```
 capture the screen ──► design the change ──► build it ──► capture again ──► PR shows both
 (all eight sizes,      (in code, /preview,    (the app)    (same sizes)      (before, after)
  Playwright only)       or any tool you like)
```

## At a glance

- **The screen list** ([`tools/screens.mjs`](tools/screens.mjs)) names every screen, dialog and sheet and how to open it. CI fails when a page or dialog is missing from it.
- **The capture** (`tools/capture.mjs`) shoots any of them at eight sizes, from a phone to a 4K screen. It needs Playwright and the app's dev server, nothing else: no account, no backend, no keys.
- **The canvas and design system** are the maintainer's Claude-hosted view of the same captures: an editable board per screen, tokens and components. Built from the code, never redrawn by hand.
- `storyboard/` and `motion/` are the launch film, unrelated to the above.

## Show a change at every size

1. Start the app: `npm --prefix app run dev`.
2. Capture the screen before you change it: `node design/tools/capture.mjs <id>` (the id is in `screens.mjs`). Pictures land in `$TMPDIR/duct-design/asbuilt/<id>@<size>.webp`.
3. Design and build the change. The [`/preview`](../app/AGENTS.md) route shows one component in every state.
4. Capture again, and run `npm --prefix app run check:layout`.
5. Attach before and after at 390, 1100 and 1440 to the PR, plus any size the change affects.

The eight sizes: a phone (390), an iPad either way up (820, 1180), the desktop app's window (1100), a laptop (1440, light and dark), a 4K screen at 150% (2560) and at 100% (3840). `SIZES=390,1440 node design/tools/capture.mjs <id>` shoots only the ones named.

A design is never one frame: the extra width has to show something the phone couldn't. Every size is judged against the page frame and the screen review checklist in [`app/DESIGN.md`](../app/DESIGN.md), not against "nothing broke".

## Every screen is in the list

`npm --prefix app run check:parity` fails when a page or a dialog has no entry in [`tools/screens.mjs`](tools/screens.mjs) (`app/scripts/check-screen-coverage.mjs`, with the reason for each deliberate exception). Fixing it needs only code: add the entry (its route, and how to open it) and run the capture on it to see it opens.

The screens show the README's story: Solo, a budgeting app, in the week of 8–14 Sep 2026. Every backend answer lives in `scripts/shots/routes/`, one file per area, each shape named after the handler it copies. A screen that comes out empty is a route missing there.

## The maintainer's canvas

| What | Link | What it holds |
| --- | --- | --- |
| Canvas | [Duct Prototype](https://claude.ai/artifact/BBDispmr2B1UYoNR3E9aCK) | a cover, one page per workspace, one per open ticket, the site |
| Design system | [Duct Design System](https://claude.ai/artifact/Y4DKNzQU96Go4kRx7r9JNt) | tokens, components, assets, the brand book |

Both are private Claude artifacts: they need a Claude account and the maintainer's invite. Agents read and publish them with the Artifact tool.

The canvas is organised like a Figma file, and its cover lists every page by status:

| Page | Status | What is on it |
| --- | --- | --- |
| 📌 Cover | | every page, with how many boards it holds |
| 🟢 a workspace (Front door, Home & Insights, SEO Audit, Content Studio…) | matches the app | numbered rows of editable boards, then the same screens at every size |
| 🟢 #NNN · a shipped ticket | merged | the designs it was built from, its comments, and a note naming the pull requests |
| 🔵 #NNN · a ticket | designed, not built | that ticket's boards |
| 🟡 a design | in review | a proposal no ticket has accepted yet |
| 📚 Personas, 🎨 Foundations, 🧩 Components | reference | who a design is for, the theme, the parts |
| 🌐 Site | reference | getduct.ai's pages |

`layout.mjs` owns the cover and the 🟢 pages; a refresh rebuilds them. Every other page is a person's and is kept. A person's board left on a 🟢 page goes in its last row.

With access, the loop is the one above with a board in the middle:

1. Find the screen on its workspace's page.
2. Design on a copy beside it, or on the ticket's 🔵 page when the change has a ticket. A refresh replaces the originals, never a copy.
3. Build from the approved board, link it in the PR. **The day it merges, update the canvas**: capture its screens onto the 🟢 page, turn the ticket's page 🟢, and say in its note which pull requests shipped it and what did not. The page stays, with its comments, as the record of the design. A ticket that shipped in part stays 🔵 for what is left.

## Every design is for one person

The canvas's **📚 Personas** page holds the three people Duct is for (`solo`, `team`, `marketer`), rendered from [`docs/personas/`](../docs/personas/README.md): who they are, what hurts, their words, the moments that decide whether they stay, and a role-play brief. A board names its person in its title, and a design is walked as that person before it is called done.

The page is generated, never retyped: edit the doc, then `node design/tools/personas.mjs --from <live canvas.json>` and publish what it writes to `$TMPDIR/duct-design/personas/project/`. `layout.mjs` keeps the page as it is.

## The look is one file, and the components are the app's

Two canvas pages hold what a design is built from, both drawn from the code by `node design/tools/library.mjs --from <live canvas.json> --runtime <its dc-runtime.js> --css <its duct-app.css>`:

| Page | What it holds | How it is used |
| --- | --- | --- |
| **🎨 Foundations** | every colour token in light and dark, the type scale, space, radius, elevation | read it; every swatch is painted from `duct-theme.css` |
| **🧩 Components** | all 31 system components; 22 mounted live from the design system's bundle, the rest (dialogs, app patterns) as the app's own markup | `<x-import component-from-global-scope="Duct.Button" variant="outline">Cancel</x-import>` in any board; copy from the rest |

Every app board links `duct-theme.css` after the app's stylesheet. Change a colour or the radius there and every board follows: one edit tries a new look. The mounted component boards are the exception: they load the design system's own `tokens.css`, as any board that mounts its components does.

To ship it, change `tokens.css` and `theme.css` in `app/src/app/styles/`; the next refresh rewrites the file from the code. Type sizes and spacing live only in the code.

## A row names its ticket, a board has a number

A design nobody can point at, or trace to a ticket, gets rebuilt from memory. Two rules for every page a person owns (🔵 and 🟡):

| What | Rule | Example |
| --- | --- | --- |
| A row's title | starts with its number and ends with where the work is tracked: the issue, then the branch or pull request once there is one. A row with no ticket says so, and why | `4 · Choosing a model · #938` |
| A board's title | starts with the row's number and a letter, left to right | `6.b · Proposed · The same in the browser` |
| A board tracked somewhere else than its row | carries that number after its own | `2.e · #935 · Proposed · One job opened` |

So a comment, a chat message and an issue can all say "6.b" and mean one board. Renumber a row when a board is added in the middle: the number is the board's place, not its name.

**Design before code.** A proposal goes on the canvas and waits for the maintainer's review before the first line is written; a comment on a built screen is answered with a redrawn board first. On 2026-12-24 a dialog and a page were rebuilt in code twice in one afternoon, each from a guess at what a comment meant.

## A part two boards share is one file

A row of boards that show one screen in several states is one file with a `state` prop, and the other boards import it (`<dc-import name="your-ai-connect" state="anthropic">`). The same goes for a part several screens use: a dialog's head, an account card. Draw it once, as the app builds it once, and say in the row's note which file it is.

The test is one edit: change the part, and every board that shows it changes. A row where each board carries its own copy fails it, and the copies drift the way the sidebars did (next section). Styles follow the same rule: one sheet per page, and a new class is checked against it first (two class names collided on 2026-12-24 and recoloured boards that had not been touched).

## The app's frame is imported, never pasted

Every app board imports one sidebar and one top bar instead of carrying a copy. Copies drift: on 5 Dec 2026 the canvas held four sidebars. A design drawn on a stale copy designs an app that no longer exists.

```
 capture ──► shell.mjs cuts the frame out ──► app-sidebar.dc.html ─┐
                                              app-header.dc.html  ─┼─► every board: <dc-import name="app-sidebar" active="Home">
                                                                   │
 a refresh rebuilds both from the app, so every board follows ─────┘
```

| Part | What a board sets |
| --- | --- |
| `app-sidebar` | `active`: the lit item. `proposed`: nav items a ticket's design adds before the app has them (`proposed="Editor Studio"`), shown only on the boards that name them |
| `app-header` | the breadcrumb: `section`, `subsection` (each with a `-href` board) and `page` |

Both sit on the **🧩 Components** page. A top bar the part can't redraw whole (a back link, two pages in a row) stays the board's own, and `shell.mjs` names it. Never paste a frame into a board: copy a board, and its imports come with it.

## A board is the app, not a drawing of it

Each board is the screen's own rendered markup, with the app's own stylesheet and fonts. So it matches the app to within font smoothing, and it reflows the way the app does. Resize one to 390 and it becomes the phone layout; add `dark` to its root and it turns dark. The board check proves both at every size.

Three things are adapted, because a canvas cannot hold them:

- A document in a frame (a brief, a slide) becomes a picture of itself, fixed at its captured size.
- Links go to the matching board, so Play moves through the app.
- A pane scrolled to an answer stays there, pinned to its end, so a narrower board still shows the latest turn.

**A vendor's mark on a proposed board is the app's own file, never a drawing.** Take it from `app/public/icons/` or `connections/logos.jsx` (the app's `check:brand` records where each came from). On 2026-12-24 a row of proposed boards carried a drawn X for xAI and a Gemini mark Google had replaced. One trap: the canvas's asset store strips a picture embedded inside an SVG, which is how Google's Gemini mark carries its colours, so upload that one as a PNG made from the app's file.

## Refresh the canvas after a release

With the app's dev server running (`npm --prefix app run dev`):

1. `node design/tools/capture.mjs`: shoots every screen at every size and writes the boards. About ten minutes.
2. `node design/tools/shell.mjs <OUT>/boards --proposed-from <live app-sidebar.dc.html>`: cuts the frame out of every board into its two parts. The live sidebar carries the nav items designs propose. `layout.mjs` refuses a board that still holds a copy.
3. `node design/tools/board-check.mjs --size <id>`, once per size in `VARIANTS` (1440, 1440-dark, 1100, 390, 820, 1180, 2560, 3840): renders each board at that size and theme beside the app's picture there (an imported part drawn in place), and fails on a mean difference over 3.
4. `node design/tools/layout.mjs --from <live canvas.json> --ds <system link>`: lays out the cover and the workspace pages, and keeps what people added. Give a new screen a row in its `PAGES`; until then it lands last on its group's page.
5. `node design/tools/assets.mjs plan --map <live project/assets.json>`, upload each batch it stages to the canvas's asset store, then `record` and `apply`. The canvas serves only stylesheets, scripts and JSON, so every picture and font has to live in that store.
6. `node design/tools/design-system.mjs`: rebuilds the tokens, the stylesheet and the component previews.
   Then `node design/tools/ds-bundle.mjs --readme <the system's live README.md>` and `node design/tools/ds-check.mjs --runtime <the canvas's dc-runtime.js>` (again with `--theme dark`): the components as code, their cards, and the proof they mount.
7. `node design/tools/library.mjs --from <live canvas.json> --runtime <the canvas's dc-runtime.js> --images <map>`: redraws Foundations and Components from them, each mounted board measured in the canvas's own runtime. `--images` maps a preview's picture to its canvas upload.
8. Publish both with the Artifact tool. That step is Claude's, not a script's.

**Check it worked:** board-check passes at all eight sizes, `assets.mjs apply` finds nothing the canvas cannot load, and the cover and each workspace page's blue note carry the new date and commit.

## The site on the canvas

The canvas's **Site** page holds getduct.ai's landing pages as boards, built the same way as the app's: each is the page's own markup at 1440, linking the site's own stylesheet, so a board reads as the page and Play moves through the nav. Both captures share [`tools/board.mjs`](tools/board.mjs).

1. Serve the site: `python3 site/dev_server.py --port 8090`.
2. `node design/tools/capture-site.mjs`: every page in its `PAGES` list (or the ids named) to `$TMPDIR/duct-design-site/boards/`. Scroll reveals are shown finished, a video becomes a picture of itself, the icon sprite is inlined, and a page's state attribute on `<body>` (the SEO audit's `data-lm-state`) moves to the board's root.
3. `node design/tools/capture-site.mjs --check`: each board beside its page with a difference image in `check/`, marking ✗ a page over a mean difference of 3. A page whose photos load lazily reads a little high, because the live page has not loaded them yet; read the picture.
4. Upload `boards/img/` to the canvas's asset store, point the boards and `duct-site.css` at the returned `/_blob/` urls, and publish the boards with a merged `project/canvas.json` (boards on the `site` page, a frame at most 8,000px tall).

To compare another branch's copy of a page, serve a worktree of it (inside the repo, under `.worktrees/`) on another port and set `COMPARE=http://localhost:<port>`: its `/connect-agent` is captured as `site-connect-agent-main`, with its own stylesheet. `CHROMIUM=<path>` points Playwright at a browser binary when the site's pinned version is not installed.

## The design system follows the code

Tokens are read from the app's stylesheets, previews are captured from the app's preview route, and each component's guideline is its row of the canon table in the app's design guide, word for word. The brand book is the one part written by hand, condensed from that guide, which wins wherever the two disagree.

**Its components are the app's own code.** `ds-bundle.mjs` bundles `app/src/components/ui` as `window.Duct`, so a design mounts the real Button instead of drawing a lookalike:

```mermaid
flowchart LR
  ui["app/src/components/ui"] --> b["ds-bundle.mjs"]
  b --> js["components/duct.js<br/>window.Duct"]
  b --> cards["api/components/*.md<br/>props read from the code"]
  js --> board["a board:<br/>x-import Duct.Button"]
  cards --> board
```

- **Each card is read from the code**: a component's parts, each prop's values (from its `cva` variants, its types or its lookup table), and an example.
- **`ds-check.mjs` mounts every example** with the canvas's own runtime, light and dark, and fails on a missing part or a page error. Its contact sheet is the other half of the check: look at it.
- **The book's "Consuming this system" section is generated**: `--readme <live README.md>` replaces that section and keeps the rest as written.

So a token is changed in the code and re-synced, never on the system's page: an edit there changes the canvas's Theme menu, not the app.

## Go deeper

- [`app/DESIGN.md`](../app/DESIGN.md): the rules, with their reasons. [`app/AGENTS.md`](../app/AGENTS.md): sizing, units, `/preview`.
- [`tools/screens.mjs`](tools/screens.mjs): every screen and how each is reached. [`tools/components.mjs`](tools/components.mjs): the system's components.
- [`../scripts/shots/`](../scripts/shots/): the story the screens show, shared with the README's pictures and `check:layout`.
- The board format: `artifact-type/reference/format.md` on the canvas itself.

**The one rule, again: start from the screen as it ships, at every size, and show the change at every size.**
