# Duct app — design & UX guide

[`AGENTS.md`](AGENTS.md) holds the mechanical UI rules — container sizing,
units, CSS file layout. This file holds what the app
should **look, feel, and sound like**: the design system as actually built,
one canonical pattern per job, and the principles that keep new screens from
reading as generated defaults. The deep reasoning behind the layout system
lives in `docs/engineering/2026-09-01-desktop-adaptive-ui-review.html`; this file does
not repeat it.

Screens are designed before they are built, starting from the screen as it
ships at all eight sizes: `node design/tools/capture.mjs <screen>` shoots it
from this app with only Playwright and the dev server. The maintainer also
keeps those captures as the Duct Prototype canvas (an editable board per
screen) and the Duct Design System (these tokens and this file's canon), both
hosted on Claude, so they are an aid, never a step a contributor needs. This
file stays the source all of them are judged by; the loop is in
[`design/README.md`](../design/README.md).

Rules cite their source where they came from research (NN/g, Apple HIG,
Material, Refactoring UI, WCAG 2.2, Emil Kowalski, Rauno Freiberg, Linear,
Slack/Mailchimp/Microsoft voice guides). Rules without a citation come from
this codebase's own measured conventions.

---

## North star

**Duct should feel like a sharp colleague who has already done the homework:
warm, brief, and glad when you win.** Every rule below serves that sentence.
The doc used to open with prohibitions only (two type sizes, quiet shadows,
no motion, no icons), and an app built faithfully to them came out correct,
quiet and grey: the 2026-11-02 audit
([`docs/design/2026-11-02-ui-ux-audit.md`](../docs/design/2026-11-02-ui-ux-audit.md))
called it soulless, and it was. These six say what to do.

1. **Answer first, act second.** A screen opens on what changed and the one
   thing to do about it, in the title itself ("1 thing needs you."), with the
   primary action beside it. Totals are context, never the headline
   (ChatGPT Pulse and Linear Pulse open on what changed).
2. **Teach at the moment of need, never in a header.** A page has a title and
   one line of state, not a paragraph about how it works. The explanation
   lives in a "?" (`help`), in an empty state's one line, or in the agent's
   answer when someone asks. NN/g: people read about a fifth of the words on
   a page; Krug: instructions must die.
3. **One hero per screen; whitespace before boxes.** One element gets the
   brand tint and the weight, everything else recedes. Group with space
   first, a border only when space cannot do it, and never a box in a box
   (NN/g common region). Lists of one kind of thing are rows, not cards.
4. **Warmth is a material.** The brand orange is the one accent, the
   neutrals are warm in both themes, the home screen greets you in the
   wordmark's serif, and the mosaic art marks arrivals. Speak like a person:
   contractions, the user's words ("Changes", not "Executions").
5. **Delight where use is rare; speed everywhere else.** Celebrate the first
   connection, a clean desk, a change that worked (the peak-end rule); keep
   the daily path instant and still, with nothing animating on it. Celebrate
   outcomes, never usage streaks.
6. **Duct overlays, it doesn't interject.** An agent suggestion is a layer
   over the work, like a comment, never a panel that pushes the work aside.
   Before anything exists, or when the question is not about one part of
   it, Duct asks in the chat with the questions card. When it is about one
   part (a spot on the video, a clip, a word, a row), the card sits on that
   part, floats on the side away from it, collapses to a tab, and the work
   keeps its size. See "Agent suggestion on the work" in the canon.

---

## The page frame

Every screen in the app shell is built from the same five parts in
`components/ui/`, so that moving between screens never moves the title, the
gutter or the grid. They exist because their absence was measured: page
titles at six left edges, three sizes and three weights; 139 bordered boxes
beside a Card component nothing imported; twelve hand-made textareas at four
radii.

| Part | What it decides | Use it for |
|---|---|---|
| `Page` (`ui/page`) | the vertical rhythm (40px between groups) and, for `width="narrow"` forms, a 42rem cap that stays left-aligned; `width="focus"` is the one centred column, for a page that opens on a single action (the SEO Audit's free check), and only there may `PageHeader align="center"` centre a hero title, which check:layout holds | the root of every routed screen |
| `PageHeader` | the one `<h1>`, drawn in the top bar: the way back (`back`, or a workspace's `trail`), the name in 14px semibold, `help` behind a "?", one line of `status`, then `actions` (`BarButton`, `BarMenu`, `BarSwitch` from `ui/app-bar`, one `primary` at most) and `more` under three dots. `size="hero"` keeps a 36px display-serif headline in the page, for Home and the first site check only | every screen's header, a workspace's included. There is no description slot, on purpose |
| `Section` | an `<h2>` at body size in semibold, a muted count, actions on the right, 16px to its content | each titled group on a page |
| `Card` (`ui/card`) | radius, border, 24px padding (16 at `sm`), and a `CardFooter` pinned to the bottom so a row of cards shares a baseline. Variants carry weight: `default`, `interactive` (stretch the title with `cardLinkClass`), `hero` (the one brand-tinted card a screen may have), `quiet` | every bordered group; a list is rows inside one Card (`p-0`, `divide`) |
| `TileGrid` | columns from the container (`size` sm/md/lg = 13/17/22rem minimum) or a fixed `cols` for a known set, so four starters land 2×2, never three plus an orphan | every grid of cards |

**The top bar is every screen's header, and under it is the screen's work**
(#992). `PageHeader` draws into the bar (`ui/app-bar`): where you are, the
real name of what is open (a post's hook, a site, a plan's week; never "New"
or an id), its "?", one line of state, then the screen's buttons before
Search. The name is said once. Every screen used to spend a band under a
nearly empty bar on naming itself: 180px before a plain page's content, 300
and more where tabs and a toolbar followed, and more again on a phone. Now a
plain page's content starts at 72px (68 on a phone).

| As the bar narrows | What gives way |
|---|---|
| The line of state would be cut | it is not drawn: it is the first line behind the "?" (a small "i" on a page with no help). Never half a number |
| Under 64rem of bar | Search's words |
| Under 48rem | the buttons' words; each keeps its name for a screen reader. A trail's earlier parents |
| Under 28rem (a phone) | every control but the main one folds under three dots, with what the "?" says; the way back is one chevron |
| Last | the name, which truncates |

**What stays in the page, as its first rows:** tabs, filters, search fields
and a switch that belongs to a list (the calendar's Month and Week). **What
has no place any more:** a title band, a second title repeating a tab's name
(its sentence goes behind the "?", its buttons to the bar, so the bar's
buttons change with the tab), a workspace's own header row, and a row holding
one button. **Two screens keep a headline in the page**, because it is their
content and not their name: Home's greeting and the first site check
(`size="hero"`); on those the bar holds no name.

One header draws at a time. Something opened over a screen (a frame in focus
over its Canvas board) takes the bar with `PageHeader over` and gives it back
when it closes; a conversation Canvas keeps mounted behind the one on screen
draws nothing (`BarScreen`). `check:layout` fails a screen that names itself
again in the page, starts lower than the bar plus its padding, or whose bar
is not one row. When you show a screen, say how many px it spends before its
own content.

Forms use `Input`, `Textarea` (auto-growing, the field radius) and `Select`.
A field is a rectangle; capsules are for badges and chips only. All three are
the page's colour (`bg-background`, white in light) inside the `--control`
edge, never a grey fill: three grey dropdowns on a white card read as slabs (2026-12-24). Radii are
concentric: controls `rounded-lg` (8px), cards `rounded-xl`, dialogs
`rounded-2xl`.

**Spacing is an 8px grid with one meaning per step** (Apple's published 12/24
control clearances and 16pt card margins; Material's 4dp grid; NN/g's rule
that space between groups must exceed space within):

| Relationship | Gap |
|---|---|
| Icon to label, label to its field, button to button | 8px (`gap-2`) |
| Inside a card, between its own groups | 16px (`gap-4`); 12px at `sm` |
| Card to card in a grid | 12px (`gap-3`) |
| Section heading to its content | 16px |
| Section to section, header to content | 40px (`Page`) |
| Page gutter | 16px on a phone growing to 32px; top 20px under the bar, 16px on a phone (`.app-main`) |

**Three type sizes a screen** (NN/g): the title, body 14px with headings in
its semibold (Apple's Headline is Body's size, heavier), and 12px for
metadata. Prose is capped at the measure (65–68ch). Left-aligned, always.

**Four checks hold all of this, and none is advisory.**
`check:design` refuses a hand-made `<h1>`, `.page-toolbar`, a raw
`<textarea>`, a capsule field, and new hand-rolled cards (a burn-down budget
that only goes down). `check-page-frame` fails a routed screen without
`PageHeader`. `check:contrast` holds every token pair. `check:layout` renders
every screen at 390, 1100 and 1440px and fails on a screen that names itself
twice or starts under a band, a top bar that is not one row, a page wider
than the window, or a grid row whose card footers disagree; CI runs it as its
own job. A screen that needs to break a rule
changes the primitive, with a sentence saying why, not the screen.

---

## Content awareness — design for text nobody has written yet

**Duct is an agent product: most of what a screen shows is written at run
time, by a model, by the person or by a vendor's API, not by whoever drew the
screen.** A layout built around one good screenshot breaks on the next run.
Design the structure for the whole range, and let content fill slots the
structure owns. The Home desk taught this (2026-11-03): three bucket cards
built around a tidy sample showed a user seven six-week-old items, two of
them the same finding in different words, one titled with their own typo.

**What fills Duct's screens**

| Source | Examples | What varies | Treat it as |
|---|---|---|---|
| Model-written | findings and incidents (`project_memories` titles and bodies), change-set titles and diffs, briefs and reports, chat replies, content drafts and captions | 3 to 60 words; near-duplicates of one fact; with or without a number; confidence; language | untrusted for length and uniqueness: clamp it, merge it, rank it in code |
| Person-written | chat messages (a thread's title *is* its first message, verbatim, `routes/agents.py`), project and company names, brand context, voice rules, writing samples, uploaded files | typos and "pls"; one word to pages; any language; emoji | the person's words: shown as theirs (`<q>`), never restyled as Duct's voice |
| Data and vendor | connector, property, campaign and page names; URLs; metric values, units and currencies; timestamps; a provider's error sentence | identifiers with no spaces; 0 to 10⁹; missing values; data that stopped refreshing | data: tabular figures, `lib/format.js` (`formatMeasure`, `formatDelta`), say when it is old |
| Duct's own copy | titles, labels, state sentences, empty states | six languages, German ~30% longer, Chinese and Japanese far shorter | fixed and translated: the only text a layout may be sized around |

**The axes.** Before building an agent surface, write down its range on each
and design every extreme, not the middle:

- **Count**: 0, 1, a few, more than fit. The desk sees 0 and 300.
- **Mix**: all one kind; every kind at once.
- **Length**: shortest plausible, longest plausible, German, Japanese.
- **Shape**: with and without a number, a date, an owner, a source.
- **Age**: minutes old, months old; data that has not refreshed.
- **Repetition**: the same fact twice in other words.
- **State**: never run, running, failed, stale, disconnected, empty because all clear.

**The rules that follow** (`lib/desk.js`'s `arrangeDesk` is the worked example
of all of them):

1. **The structure owns the slots.** An item is a fixed anatomy: mark, verb,
   headline, optional number, age, action. A missing part leaves the row the
   same shape. Content never changes a layout's shape: not the number of
   columns, not which box is the hero.
2. **Duct's copy sets the size of large type, never generated text.** A page
   headline comes from the page's state, one translated sentence per state.
   Model text goes in a clamped slot below it.
3. **Rank and bound; don't bucket.** Code ranks the items, the screen shows a
   fixed number and says "N more". Buckets hand the layout to the
   distribution of content: seven beside one beside an empty box.
4. **Code decides weight, not the model.** What leads, what is urgent, what
   is filed away is a deterministic, tested function, never a model's wording.
5. **What needs the person, what Duct will do, what Duct did** are three
   tenses and get three lists, each decided by who holds the item: Needs you
   (a ranked queue led by one card, five at most), Up next (running now, then
   scheduled runs, then what Duct watches) and What's done (applied changes,
   documents, measured results, newest first), three at most each. Orange is
   only for Needs you. An empty list goes (Needs you, What's done) or says
   the one useful thing (Up next offers a scheduled brief), never an empty
   box. What Duct merely knows is not on Home: the memory page holds it.
6. **Age and repetition are rules.** Old waiting items file themselves away
   and the page says how many. Restatements merge and show ×N: the same
   stored subject, or the same words *with the same numbers*, because
   "sessions fell 12%" and "sessions fell 8%" are two facts. A page whose
   data is stale says so before it says anything else.
7. **Contract at the source, clamp as the net.** A model-written field gets a
   length contract where it is produced (the tool rejects, the model rewrites)
   and a clamp in the UI for whatever predates the contract. An ellipsis in
   the middle of a model's sentence is a failure, not a style.
8. **The person's words stay theirs.** A thread title copied from a message
   is quoted wherever it sits among Duct's own words (the desk's queue), so
   "Analyse the webperformance pls." reads as a quote, not as a typo in
   Duct's copy. A list that is only the person's threads needs no quotes.
9. **Test against generated content, not a screenshot.** Every agent surface
   gets scenario fixtures across the axes (`lib/__fixtures__/deskScenarios.mjs`
   is the model: named situations plus a seeded `randomDesk`). They render as
   `/preview` scenes, and the arrangement's invariants (at most one lead,
   bounded rows, nothing shown twice, the headline count equal to the queue)
   are asserted over a thousand random desks in `check:desk`. The content
   plan board is the second worked example: a plan is read on a day it was
   not written for, so `agendaGroups` and `planState` in
   `lib/contentSchedule.js` decide what is missed, this week, later or done,
   held to `lib/__fixtures__/planScenarios.mjs` over 500 random plans. The
   Toolbox catalogue is the third: how many sources there are is the
   server's and the user's business, so `arrangeCatalog` in
   `lib/connectorCatalog.js` turns any set into one grid below 24 and bounded
   category sections above, with search and facet counts, held to
   `lib/__fixtures__/connectorCatalogs.mjs` (today, first day, 200 servers,
   40 connected, long and foreign names) over 300 random catalogues.

**Personality is visual, not verbal.** When the words are generated, the
character has to come from what Duct draws. Three layers, each with a job:

- **A mark per kind of thing.** Every item has a tile: a tinted square whose
  lucide glyph says what it is (a question waiting on you, changes to
  approve, a problem, a metric, a goal), or the connector's own logo when the
  item came from one, recognised before it is read. Tints stay in their
  families (primary, info, warning, success, muted), so a busy desk reads in
  a few colours, not eleven. This is meaning, not decoration: NN/g's warning
  about pictograms beside KPIs is about icons that repeat the label.
- **Numbers as numbers.** A finding that carries a value shows it as a
  figure with an arrow for direction, never as a sentence about it.
- **A mosaic where someone arrives.** The panels mark the page's rare
  states: `salve` for coming back after weeks,
  `fractum` for a source that broke. One per screen, never on the daily
  path, and a new state that needs one is drawn with the
  [`mosaic-panel`](../.agents/skills/mosaic-panel/SKILL.md) skill, never
  borrowed from stock.

---

## The system as built

**This file has a rendered half.** `/preview` in **Design system** mode (dev
only, `npm run dev` in `app/`) shows it running, in three sections that mirror
how a system is read:

| Section | What it shows |
|---|---|
| **Foundations** | Colour, type, shape, spacing, icons — read from the running app, so it is the value *after* the cascade, not what a stylesheet claims |
| **Primitives** | Every `components/ui/` part, with all the variants a call site can pick between |
| **Patterns** | The canon table below, one entry per row: the rule **parsed from this file**, beside a live example |

Rules are parsed, never retyped, so the screen cannot disagree with the prose.
Every entry gets the device, theme and lens axes, which makes "does this hold at
150% text, in dark, under deuteranopia" a dropdown rather than a project.

Two things follow. **Check a token or a variant there before shipping it** —
that is what caught `--destructive-foreground` missing from the `.dark` block.
And **do not add a canon row here without an example**: a row with none is
listed as a gap and counted in the header, which is the point, but it is your
gap.

Framework: Next.js 16 App Router, React 19, Tailwind CSS 4, shadcn/ui +
Radix primitives, lucide-react icons, next-themes. Also runs inside the Tauri
desktop shell — desktop is a first-class surface, not a port.

**Type.** DM Sans (`--font-sans`, also `--font-heading`) + JetBrains Mono
(`--font-mono`) via `next/font`, `display: swap`. Georgia (`--serif`, as
`font-display`) is the wordmark's and the signed-out hero's, and inside the
app it is a headline in the page, on Home and the first site check only
(`PageHeader size="hero"`). The ramp is **three sizes a screen**: the one
headline where a screen has one (`text-4xl` display, the hero; every other
screen's name is `text-sm font-semibold` in the top bar),
`text-sm` body with section and card headings in its `font-semibold`, and
`text-xs` for metadata. Do not invent intermediate sizes, and do not write
`text-[11px]` arbitraries. Hierarchy comes from weight and color, not a
parade of sizes (Refactoring UI: 2–3 weights, 2–3 text colors; de-emphasize
the secondary rather than enlarging the primary).

**Figures.** DM Sans ships **no tabular-figure feature**, and its digits run
from 312 units for `1` to 684 for `0` — so `tabular-nums` on its own does
nothing, however much it looks like it should. Anything that must line up (a
numeric table column) or must not jump as it changes (a live counter) takes
**`.numeric`**, which switches the digits to `--font-numeric` — JetBrains
Mono, already loaded for code, so it costs nothing. A number inside a sentence
("12 linked") does *not*: proportional figures are right in running text, and
mono digits there read as code.

**Color.** Two systems in `src/app/styles/tokens.css`: raw brand hexes
(`--orange #ff5c00`, the navys) and the shadcn oklch semantic set. Dark mode
is next-themes class-attribute with **pure token substitution** — no
component writes its own `.dark` rules, and new code must not start.
Surfaces are dark grey, not black; elevation lightens; accents desaturate in
dark (Material dark-theme guidance — the tokens already follow it).

**Surfaces and depth: a layer that comes forward is lighter, by enough to
see.** Two surfaces redefine the tokens for what sits on them
(`styles/surfaces.css`), so every component inside keeps its own classes:

- **The chat pane** (`.chat-surface`, on `AgentChat`) sits on the card grey
  in dark, not near black, and everything in it moves up one step, so a card
  in the transcript still stands off the pane. Its sentences are 11.7:1, not
  a glaring 17:1.
- **The board**: the desk is `--desk` (the page colour in dark, a warm grey
  in light) and a frame is a `.desk-sheet` (`--sheet`: lighter in dark, white
  in light), with an edge each theme can show, a dark outer line in dark and
  a soft shadow in light. A frame and the desk were 0.9 points of lightness
  apart in dark and 1.2 in light (2026-12-18), under the ~2.3 most people
  notice: only a 9% hairline said where a frame ended. Now 8.4 and 5.2.
  A page drawn in a frame reads its host colours at the frame
  (`readHost(theme, at)`), or it paints the root's card inside the sheet.

A brief or document uses `duct-prose` (`styles/typography.css`), never the
typography plugin's own greys (`dark:prose-invert` drew a cool #d1d5dc body
and pure-white headings, the brightest text in the app).

**Lifting a colour for dark means darkening its partner.** `--brand`,
`--success` and `--warning` each pair a lifted dark-mode colour with a
darkened `-foreground`; a `-foreground` left out of the `.dark` block does not
fail loudly, it silently inherits the light-mode value written for a *dark*
surface. `--destructive` was missing exactly that, so white sat on a lifted
coral at 2.89:1 while its three neighbours ran 7.8–9.9. Verify a new or
changed token at `/preview/frame?scene=tokens&theme=dark`, which renders every
pair with its live ratio — the whole reason it is a screen and not a comment.

The accent rule: **one accent, used semantically.** The brand orange marks
the one primary action and the one hero card on a screen, through two tokens
with two jobs. `--primary` is the **fill** (buttons, checks, tints, borders):
the same orange in both themes with a white label, because the lighter orange
with dark text that dark mode used to carry scored 7.3:1 in WCAG 2 and read
muddy anyway (APCA Lc 53 against 76; 2026-11-03). `--brand` is the **text**
(`text-brand`): equal to `--primary` in light, lifted in dark, where the fill
is too dark to read as words. No single orange can be both in dark, so
`check:contrast` holds the fill to 3:1 against the page and `--brand` to 4.5. Status colors are reserved for status — green means good
movement, amber means waiting, red means destructive/failed, blue means
moving — and every status color needs a non-color channel beside it (WCAG
1.4.1 — the ▲/▼/sign on a delta is not optional). Use `bg-primary`; never
spread `bg-[var(--orange)]` ad hoc. The neutrals are warm in both themes
(hue 55–75, low chroma); dark is warm charcoal, elevation lighter.

**Shape.** `--radius` is 8px: controls `rounded-lg`, cards `rounded-xl`,
dialogs `rounded-2xl`, `rounded-full` only for badges, chips and round icon
buttons. The card is `ui/card`. Shadows are quiet: `shadow-xs` on the primary
button and nothing on cards; depth comes from borders and background shifts,
not glow.

**Spacing.** Tailwind's scale only, on the 8px grid in "The page frame"
above: `Page`'s 40px between groups, 16px inside a section or a card, 12px
between cards, `p-6`/`p-4` card padding.
Proximity is grouping: space *between* groups must exceed space *within*
them — a label sits closer to its field than to the previous field
(Gestalt; the most-violated spacing rule in form layouts). No arbitrary
values (`p-[13px]`); if the scale doesn't fit, the layout is wrong.

**Motion.** Sparse and purposeful, and the bar for adding more is high:

- UI motion stays **under 300ms**, ease-out, `transform`/`opacity` only,
  and interruptible (Kowalski). Popovers scale from their trigger
  (`0.95→1`), never from zero.
- **Nothing animates on keyboard-driven or high-frequency paths.** The
  command palette does not animate, ever (Kowalski, Rauno: after ~100
  repetitions animation is cognitive burden — no motion reads as speed).
- Delight scales inversely with frequency (Family: "the potential for
  delight increases as the frequency of feature usage decreases"). A
  one-time flourish on the first connector linked or first insight
  generated: yes. Anything on the daily path: no.
- State changes prefer opacity to movement — `PipelineProgress` dims done
  steps rather than moving them; keep that temperament.
- `prefers-reduced-motion` strips every one-shot `animate-in`/`animate-out`
  (`base.css`) — every Radix overlay's open/close and `ui/reveal`'s
  content-load fade go through this, so nothing new needs its own gate.
  What's still ungated is anything that **loops** — `animate-pulse`/`ping`/
  `bounce` sites, today only the logo is handled (Known gaps) — because a
  loop left running is the more serious failure (HIG *Motion*: make it
  optional) and needs its own audit, not a duration override.

**Icons.** lucide only, one set, default stroke. `size-4` default (the
Button auto-sizes), `size-3.5`/`size-3` in dense rows, `size-5` for
banner-leading icons, `size-8`–`12` only as empty-state art. Decorative
icons take `aria-hidden`; icon-only buttons need `aria-label` + tooltip and
are allowed only for repeated row-level actions — primary actions carry
visible text labels (NN/g: almost no icons are universal; hover-revealed
labels raise interaction cost). Never put a themed pictogram next to a KPI —
superfluous icons measurably slow visual search (NN/g dashboards research).
Never use emoji as icons.

**Illustration.** One system: square Roman mosaic threshold panels, in
`app/public/art/mosaic/`. A threshold mosaic greets whoever arrives, so panels
go **where someone arrives** — first run, a break, a dead end — and never
mid-flow. That is the delight-scales-inversely-with-frequency rule above,
applied to art: the rarer the surface, the more it can afford.

Three rules decide whether a surface gets one. **Below 240px, don't** — the
tesserae stop reading as tesserae and you have a smudge, so small inline empty
states take a `size-8`–`12` lucide icon instead. **One per screen**, never a
panel and a large icon in the same surface. And **the panel is always
`aria-hidden`** — its Latin inscription is decoration, so the real heading is
real HTML text beside it (`CDIV` in the tiles, "That page doesn't exist" in the
markup).

A small drawing is not a second system when it keeps the panels' stones and
their rule that blue is water. The aqueduct strip on `/start` is one, and
`BringAnyTool`'s channel map on Toolbox is the other: real logos set as tiles,
water running from each into Duct. Both show how something works, so they can
stay on a surface a panel would be too large for. Neither loops: a screen left
open all day has nothing moving on it, and the map lights one channel, by
opacity, only while someone points at its tile.

The strongest empty state in the app has no art at all: `DeskDayOne` replaced
"No insights yet" with what Duct already knows, and information beat a picture.
Reach for a panel when there is genuinely nothing useful to say, not to decorate
a screen that has something.

How to make one — palette, the three-zone construction, the letterform rules and
the generation pipeline — is the [`mosaic-panel`](../.agents/skills/mosaic-panel/SKILL.md)
skill. Never hand-edit a file in `app/public/art/mosaic/`; it is generated from
the 1024px masters in `app/art-src/mosaic/` by `scripts/build_mosaic_assets.py`.

---

## The libraries, and how we hold them

Each library is used under one theme — the guideline is how it plugs into
the token system, not how the library works. Never add a parallel library
for a job one of these already does.

- **Tailwind CSS 4** — utilities read the tokens (`bg-card`,
  `text-muted-foreground`, `border-border` via the global reset), which is
  what makes dark mode free. The two banned moves: arbitrary values
  (`text-[11px]`, `bg-[#...]` — if the scale doesn't fit, the design is
  off-system) and viewport variants where a container variant belongs
  (`AGENTS.md` owns that rule). Conditional classes go through `cn()` from
  `lib/utils.ts` (clsx + tailwind-merge) — never string concatenation,
  which silently loses conflict resolution.
- **shadcn/ui + Radix** — `components/ui/` is the vendored layer:
  kebab-case `.tsx` files are generated, the two `.jsx` ones (`lightbox`,
  `spinner`) are ours. Restyle a primitive **at its source** through its
  CVA variants (`button.tsx` is the model — variants and sizes declared
  once, call sites pick by name); a call site that pastes a class string to
  override a primitive is a fork in disguise. The destructive `AlertDialog`
  styling was the standing example and is now closed, but it is worth keeping
  for what the fix found: two of the four call sites had pasted the exact
  string `buttonVariants({ variant: "destructive" })` returns, and the paste
  had gone stale — both were missing `dark:focus-visible:ring-destructive/40`,
  a rule the variant gained and no copy ever received. A fork does not
  announce itself; it just stops receiving fixes. Radix supplies the
  behavior — portal, focus trap, Escape, scroll lock — so never hand-roll
  an overlay, switch, or menu it already ships. New primitive: generate via
  the shadcn CLI, then re-theme it to the tokens before first use.
- **lucide-react** — the only icon set; conventions live in the Icons
  paragraph above. No heroicons, no emoji, no inline one-off SVGs where a
  lucide glyph exists.
- **next-themes** — class-attribute switching; components never branch on
  the theme in JS. If a color needs a dark variant, that belongs in a
  token, not a `resolvedTheme === "dark" ?` ternary (the old audit report's
  score ramp was the anti-pattern in the tree, and went with it in #630).
  Anything reading the theme
  for rendering (like `ThemeToggle`) uses the mounted-guard so SSR doesn't
  mismatch.
- **Recharts + Nivo** — both intentionally present: Recharts for general
  charts (six consumers), Nivo for heatmaps only. Chart series colors come
  from `--chart-1..5`, axes and gridlines from `border`/`muted` tokens,
  tick labels in `text-xs` with `tabular-nums` — a chart with hardcoded
  hexes (the `ArtifactRenderer` palette) is light-only by accident and on
  the gaps list. Follow the dataviz basics: no bare numbers without
  context, delta direction never by color alone.
- **The markdown chain** (react-markdown + remark-gfm/breaks +
  `workspace/CodeBlock` + DOMPurify + mermaid) — agent output renders
  through the existing components (`AuditChat`/`ContentChat`/
  `ArtifactRenderer` are the consumers); never fork a renderer or regex
  markdown by hand. Anything that touches `dangerouslySetInnerHTML` goes
  through DOMPurify, no exceptions.
- **tw-animate-css** — powers the primitives' enter/exit
  (fade/zoom/slide, already tuned to the motion budget). Overlay motion
  comes from it; custom `@keyframes` are for the rare bespoke moment
  (`PipelineProgress`), not for another dialog.
- **Fonts** — DM Sans and JetBrains Mono via `next/font` only. Never a
  Google Fonts `<link>`, never a new family; the serif stays the
  wordmark's.

---

## Go and look — the reference implementations

We vendor shadcn/ui, so shadcn's own site is the reference build of the
components in `components/ui/`. When a screen feels off and the words for
*why* are not coming, open the page below and compare — the answer is
usually spacing, density or type, and it is faster to see the difference
than to reason it out from a stylesheet.

**Browse them visually, not as HTML.** These pages are made to be looked at;
the markdown a fetcher returns drops exactly the part that matters. Open them
in a real browser, screenshot, and put the screenshot next to your `/preview`
frame of the same component. The same discipline as the rest of this file:
measure, do not squint.

| Reference | Open it when |
|---|---|
| [Components](https://ui.shadcn.com/docs/components) | Reaching for a primitive — 80+ of them, each with a live preview, the anatomy, props, and its keyboard/ARIA contract. Check here **before building** anything bespoke; the answer is often a primitive we already vendor and forgot. |
| [Blocks](https://ui.shadcn.com/blocks) | Composing a whole screen — dashboards, sidebars, sign-in, calendars, as full compositions rather than parts. Read them for **how pieces are arranged and spaced at page scale**, which is the judgement a component page cannot teach. Source is viewable and on GitHub. |
| [Charts](https://ui.shadcn.com/charts/area) | Any Recharts work. Same library we use, so this is the closest thing to a reference implementation: axis/gridline treatment, legends, tooltips, and where colour stops carrying meaning. Swap `area` for `bar`/`line`/`pie`/`radar`/`radial`/`tooltip` in the path. |
| [Typeset](https://ui.shadcn.com/typeset) | Prose and long-form: reports, briefs, artifact bodies. An interactive specimen for **measure, size, leading and flow** — the four knobs that decide whether a wall of text reads. It exports a `typeset.css`; read it as a second opinion on `--measure` and our leading, do not paste it in. |
| [Directory](https://ui.shadcn.com/docs/directory) | Before writing a component from scratch. Community registries installable as `npx shadcn add @<registry>/<component>`. **Treat installed code as untrusted** — read every line, and re-theme it to our tokens before first use, the same as a CLI-generated primitive. |

Two standing cautions. shadcn ships **defaults**, not our decisions: their
palette, radii and fonts are not ours, so copy structure, spacing and
behaviour, never the tokens — a pasted `bg-zinc-*`/`text-[13px]` is exactly
the off-system move the Tailwind entry above bans. And a block is a starting
composition, not a finished screen; it arrives without our empty, loading,
partial and error states, and this file's canon still governs each of those.

---

## The small things

Craft is mostly sweating alignment, spacing, and padding until nothing
snags the eye. These are the checkable habits:

**Spacing & padding.**

- The proximity inversion is the rule that makes layouts feel "off" when
  broken: space *within* a group stays smaller than space *between*
  groups. A label sits nearer its field than the previous field; a card
  title nearer its body than the card above.
- Padding is symmetric unless there's a stated reason; card interiors pick
  one value (`p-4`/`p-5`) and hold it on all sides. Controls that sit in
  one row share a height (`h-9` inputs beside `h-9` buttons) — mixed
  heights in a toolbar are the most common small snag.
- One `gap` per row type: `gap-2` for icon+label, `gap-1.5` in dense meta
  rows, `gap-3`/`gap-4` between siblings. Don't mix `gap` and per-child
  margins in the same container.

**Alignment.**

- Align to edges, not centers: labels, numbers, and icons in a list share
  a left (or right) edge down the column. Numeric columns right-align with
  `tabular-nums`.
- Mixed type sizes on one line align to the **baseline**, not vertical
  center (Refactoring UI) — `items-baseline`, not `items-center`, for a
  value + unit pair.
- Icons get optically centered next to text; a 1px `px` nudge is legal
  and expected (`AGENTS.md` units rule) — trust your eye over the flexbox.
  Chevrons and carets are the usual offenders.
- Hover and selection never move things: no font-weight change on hover,
  no border appearing that shifts layout (swap border color from
  transparent instead).

**Containment.**

- Every flex child that can carry a long name gets `min-w-0` and
  `truncate` (+ `title` for the full value) — an unbounded project name
  must never break a row.
- Hairlines come from the token (`border-border` is the global default);
  use `divide-y` over per-item borders; per component, pick border *or*
  ring, not both.

**Web, desktop, tablet.** The container-query system covers most of this
(a pane is a pane whatever the device — `AGENTS.md`), so the per-surface
checks are the residue containers can't express:

- **Web**: test at 200% browser zoom and a 360px-wide window — rem-based
  type and spacing must hold both.
- **Desktop (Tauri)**: the window can be any size. Enforce a minimum
  window size and persist bounds (gaps list); nothing critical lives at
  the window's bottom edge (HIG — users hide it); density can run higher
  than web defaults but targets never drop below 24×24px.
- **Tablet / touch**: gate hover-only affordances with
  `@media (hover: hover)` so touch never sticks in a hover state; the
  600–1100px band is where the split workspace must collapse gracefully;
  chat inputs keep ≥16px on iOS (`AGENTS.md` already pins this).

---

## Canon — one pattern per job

**Reuse first, change second, add last.** Every new or changed screen, in
the code or on the canvas, climbs this ladder and stops at the first rung
that holds:

1. **Reuse** the component in the table below, or in `components/ui`, as it is.
2. **Change that component** when it almost fits: a variant, a prop, a slot,
   a refreshed look, in its one file, so every screen using it moves
   together. Only if every existing use still passes this guide, Apple's HIG
   and the laws of UX: render them all (its `/preview` scene and the screens
   that import it) and look.
3. **Add a new one** only for a job nothing here does, or when the change in
   2 would break a rule for the screens already using it (variants nobody can
   tell apart, a target under 44pt, one component doing two jobs). The PR
   names which, and the new component gets its `/preview` entry and its row
   here in the same change.

Never a copy beside the original. The design canvas grew four sidebars and a
second Button that way (2026-12-05), and each new board copied whichever it
saw last.

The survey found several jobs with two or more coexisting patterns. These
are the canonical choices; migrate the others when a change touches them.

| Job | Canonical | Retire on touch |
|---|---|---|
| Responsive layout | One layout that answers its container, judged at eight sizes: 390 (phone), 820 and 1180 (iPad either way up), 1100 (the desktop app), 1440 light and dark, 2560 (4K at 150%) and 3840 (4K at 100%). Below 48rem of window the sidebar is a drawer behind the top bar. Inside a page every grid and row switches at its own container's `@`-size, never the window's, so a list in a half-width column lays out as a phone list. An agent workspace splits chat and document at 36rem of its own width. Past the 81rem cap a framed page centres its column and a full-width tool surface (the plan board) keeps the window's edge. Past 3000px the root font grows ×1.25, past 3600px ×1.5, so a 4K screen at 100% reads as at 150% (`styles/base.css`). `check:layout` measures the widths, the first four in WebKit; the canvas shows every screen at all eight | viewport prefixes (`md:`, `lg:`) inside a page; hand-picked pixel breakpoints; a row that asks the page how wide it is (the desk's conversation rows crushed every title to two letters on an iPad, 2026-11-23); `zoom` on the root, which pushes `100dvh` layouts past the window |
| Label in a narrow space | The shared primitives answer it: `ui/button`, `ui/badge`, `ui/tabs` and `ui/select` keep one line, and under 18rem of container (`@max-2xs:`; a small card, or a phone at 150% text) wrap, grow and never pass their container's edge | `white-space: normal` or `height: auto` on a button in one screen's stylesheet (three had it, 2026-12-23); a fixed `h-*` around text that can wrap |
| One of a few, applied at once (a view, a period, a level) | `ui/segmented`'s `Segmented`: `value`, `onChange`, `options` and a name (`aria-label`). `size="sm"` inside a dense tool. It wraps by itself, answers the arrow keys and takes a finger. Two to five short choices; more is a `Select`, a choice that needs a sentence is a card, and moving between panels is `ui/tabs` | a hand-made track of buttons (there were twelve, in five looks, seven with no radio role and none with arrow keys, 2026-12-23), held by `check:design`'s `no-hand-rolled-segmented` |
| Page frame | `ui/page`'s `Page` + `PageHeader` (the name, one line of `status`, `actions`, `help` behind a "?", all drawn in the top bar) + `Section`. The explanation goes in `help` | a title band under the bar, a second title repeating a tab, a row holding one button, `.page-toolbar` rows, a `<p className="app-subtle">` under an `<h1>`, a back arrow on a top-level page |
| Card | `ui/card`'s `Card`: `rounded-xl border bg-card p-6`, `CardFooter` pinned with `mt-auto`, variants `default` / `interactive` (+ `cardLinkClass` on the title) / `hero` (one a screen) / `quiet`. Items of one kind are rows in one `Card className="gap-0 p-0"`, not a card each | hand-rolled `rounded-xl border bg-card` boxes (a burn-down budget in `check:design`); `.connection-card` CSS; `.conn-tile` |
| Grid of cards | `ui/page`'s `TileGrid`: `size` sm/md/lg for open sets, `cols` 2/3/4 for a set of known size | per-page `grid-cols-*` ladders and `minmax()` widths (there were eight) |
| A vendor's mark (a provider, a connector, an agent) | `LOGOS` and the `*Mark` components in `connections/logos.jsx`: the owner's own file in `public/icons/`, or its one-colour mark inline in the page's ink. Each is recorded in `brand-marks.json` with its owner and where it was fetched, and `check:brand` fails a mark with no record or one changed without it. A proposed board on the canvas takes its marks from the same files | a mark drawn by hand, recoloured, or copied from memory (fifteen were stand-ins on 2026-09-29; by 2026-12-24 Gemini's was a shape Google had replaced and Anthropic's wore Claude's orange); a one-colour mark left to inherit a tile's grey |
| Multi-line field | `ui/textarea`'s `Textarea`: field radius, auto-grows to `max-h-80` then scrolls | raw `<textarea>` with a pasted class string; `.app-textarea`; any capsule radius on a field |
| Busy indicator | `ui/spinner` (currentColor, `label` prop for `role="status"`) | `<Loader2 className="animate-spin">` — the fork that grew back after twelve were consolidated |
| Long-running agent work | `PipelineProgress` (ladder + rotating subtitle) | bare spinners on multi-second waits |
| Status badge | `ui/badge` with a semantic variant — `success`, `warning`, `info`, `destructive`, which tint the ground and colour the text (4.2–5.5:1 in both themes, no `dark:` for the caller). Solid status colour + its `-foreground` partner ONLY where a tint cannot work, meaning a chip over a photograph (`contentStatus.js`'s `solidClass`); `bg-green-500/90 text-white` measured 2.22:1 | `.status-pill` (lives in `ads-report.css`, hardcodes hexes, used far outside the report) |
| Destructive confirm | `ui/confirm-dialog` — `useConfirm()` gives `{ confirm, dialog }` and awaits a boolean, so a call site reads like the `window.confirm` it replaces; `<ConfirmDialog>` directly when the caller already tracks what is being confirmed. Title quotes the object ("Delete \"Acme\"?"), body states scope + irreversibility, action is verb + noun ("Delete project") in the *tinted* destructive style | `window.confirm` (an OS modal cannot say what will happen, cannot be destructive, and is invisible to `/preview` — which is how four survived a design pass); a fifth hand-written `AlertDialog` block; the filled-red `bg-red-600` variant |
| Destructive action (the button that opens that confirm) | `Button variant="destructive"` — the tinted style above, already shipped: `bg-destructive/10 text-destructive`. Red **at rest**, not on hover: an action worth confirming is worth seeing before the pointer arrives. Pass `buttonVariants({ variant: "destructive" })` to `AlertDialogAction`, which defaults to the primary variant | hand-rolled danger links; pasting the class string inline; raw palette (`bg-red-600 text-white`) instead of the tokens, which cannot follow the theme; anything that is only red on `:hover` |
| Dialog actions | `DialogFooter` — bottom of the dialog, below the content they act on, destructive/secondary left and primary rightmost (it reverses to primary-first when the row stacks). Never mid-body | a hand-rolled right-aligned row anywhere above the content |
| Empty state (whole surface) | `ui/empty-state`'s `EmptyState` — the dashed panel (`rounded-xl border-dashed p-10 text-center`, `size-12` icon tile, `text-sm font-medium` title, `text-xs text-muted-foreground` body, verb-first `Button size="sm"` CTA) as a component, because four hand-rolled copies of that anatomy had already disagreed about the icon size, the radius and whether there was a CTA at all. Its `example` prop frames a sample of the *filled* surface below the panel — pass the real component over invented props (`UsagePanel`'s `UsageEmpty` is the model), never a mock-up of it, and never for a state the reader has already seen filled | ad-hoc variants; an empty state with nothing to click |
| Empty state (inside a stable layout) | one muted line in place (`DeskCards`) so the layout doesn't jump | — |
| First-run | the `DeskDayOne` pattern: labelled example data + a short checklist — "an empty board teaches nothing". `PlanDayOne` is the second: what Duct already knows about the brand, read back as a checklist, beside the real `PlanList` over a sample week in `ui/empty-state`'s `ExampleFrame` (the `example` slot's frame, exported for a sample laid out beside other content). A surface that needs a connector the person brings (Accounts, Analytics, Discover) is `content/ConnectorGate`: what the surface does, three benefits, at most three connectors with a verb-first "Connect X", and the filled surface as an example | "No X yet" on a first-run surface |
| Inline error | `text-sm text-destructive` line with `role="alert"`, or the boxed `border-destructive/30 bg-destructive/5` variant for section-level failures | unlabelled error text (only 4 of 31 sites set `role="alert"` today) |
| Something failed where a piece of work would be (a frame, a pane) | `ui/error-card`'s `ErrorCard`: what happened, why in plain words, and one thing to do. `lib/loadError.js` turns a failed request into those words, and says when the copy kept on this device is what is missing | a status code, an exception's own text, a grey box with "Failed to load" |
| Comment on the work | `artifacts/PinCard`, one card everywhere a comment can be (a report, the desk, a document): a line and a send button; opened again, who said what, Reply, a tick to resolve and an X. `PinMark` is its numbered mark | a second comment box; a title or a hint above the line; a Cancel button |
| Asking before a tool runs | `workspace/AskCard`: the tool's own mark, the question, the reason in one line, two buttons, on the waiting tint. `insights/ToolApproval` asks for the agent in the thread; `artifacts/host/AppAccess` asks for an app, over its frame, the first time it needs the tool, and lists what it may use under Access | a paragraph about access before the question; a list of permissions asked for up front; a question the app wrote about itself |
| A document (Markdown) | `docs/DocEditor`: the page that is read is the page that is typed in. One bar at its foot for what to add, a small one over picked words, and it saves itself | an Edit button and a Save button; a toolbar across the top; a second, plainer rendering while editing |
| Corner notification | the `UpdateToast` anatomy (fixed corner card, `role="status"`, renders null until it has something to say) — there is deliberately **no toast library**; don't add one. A notice that asks for something (`StarAsk`) passes `yields` and gives way to every notice that tells, so two never share the corner | — |
| Loading a page or a pane | `ui/skeleton` — one look, defined once in `styles/skeleton.css`: a sheen sweeping over the muted ground (not `animate-pulse`'s flicker), every block on the page on one clock, blocks kept and sweep dropped under reduced motion. `Skeleton` is a block; `SkeletonText`, `SkeletonList` and `SkeletonDocument` are the three shapes that kept being retyped. Draw the loaded layout's shape (the Desk pattern) so the swap changes texture, not geometry, and wrap the loaded branch in `Reveal`. `(app)/loading.jsx` draws the common page shape for any route Next suspends on that has no fallback of its own. `ui/spinner` stays for a *request in flight from an action* (a button, a poll), never for content that has a shape | `Loading…` lines (thirteen of them, none of which said what shape was coming); hand-rolled `animate-pulse bg-muted` boxes, held by `check:design`'s `no-hand-rolled-skeleton` |
| Content reveal after a load | `ui/reveal`'s `Reveal` — fade + slight rise (`animate-in fade-in slide-in-from-bottom-1 duration-200`), the motion budget's enter treatment applied to a plain mount instead of a Radix `data-state` open. Wrap the swap from a loading/skeleton branch to the loaded one (Desk pattern) | a skeleton or fetch result popping straight in; a bespoke fade hand-rolled per screen |
| Truncated text (2+ lines) | `ui/clamp-text`'s `ClampText` — `line-clamp-N` (2 by default) with a Radix tooltip on hover/focus carrying the full string, itself capped (`line-clamp-4`) rather than left to grow forever. `line-clamp` alone is a safe crop — it's paint-only, so screen readers already read the full, untruncated string (CSS Overflow spec) — but gives a sighted mouse or keyboard user no way to read past it; the tooltip is what WCAG SC 1.4.13 (Content on Hover or Focus) is asking for, and it's why this reaches for Radix's tooltip rather than a native `title` (not dismissible, not hoverable, invisible to touch). Where the clamped text already sits inside a `<Link>`/`<button>`, attach `Tooltip`/`TooltipTrigger asChild` to that element instead of nesting a second focusable span in it — one tab stop per row (see `DeskCards.jsx`'s `Item`) | an unbounded block that can push the rest of a fixed-height card or rail off-screen (the failure mode: one long agent-written finding title turning a 3-card row into a 9-line one); a bare `line-clamp-2` with no way to read the rest |
| Chat transcript (any agent's chat) | The transcript kit, `workspace/Transcript.jsx`: one text edge (icons in a 1rem gutter, every word 1.5rem in), 1rem between blocks, sentences and cards at a 28rem measure, 14px for what is said and 12px for what was done. A row is a `TranscriptLine`, a card a `TranscriptCard`, each in a `TranscriptBlock`. A burst of tool calls is its rows while the agent works and one line once the answer is in (`workspace/WorkBurst`: the logos, "Read 4 sources", the dates once, what the check found), opening to the rows and the reply's reasoning. Inside a reply (`workspace/ChatMarkdown`) space groups and colour ranks: 0.75rem between paragraphs, 1.5rem above a section and 0.375rem under its label (a paragraph that is only bold is a label), lines 1.7 apart, the sentences one step under the foreground (`READING_TONE`, 11.7:1 on the chat's lifted surface in dark) and bold and labels at the foreground itself. Headings step 18 and 16px with a rule between sections; key names (inline code) are amber mono on a faint chip (`--code`, 9.2:1 dark, 5.5:1 light); a table is one rounded box with a header band, figures right in the numeric face. The scenes to judge are `chat-reply` and `chat-long-reply` | a row that sets its own indent, margin or size (one reply had five left edges and four sizes on 2026-12-08); `text-2xs` anywhere in a transcript; an inline code chip in the brand orange (4.0:1 on its own tint) or in body grey (a name then reads as the sentence around it); a sparkle for anything an agent did; one gap for every block inside a reply, or its sentences at full foreground (17:1 in dark, every word equally loud; 2026-12-18) |
| Change to approve (staged execution) | `execution/ChangeSetCard`, two shapes. Waiting: title, where, why in one sentence, only the changes a click will make, "always asks you" on a change no setting auto-applies, and a button that says what it does ("Approve 2 changes"); a change that cannot go ahead is one "Left out: …" strip under the buttons with its reason in full. Decided: a mark, the title and what happened in one line, with the changes behind "Show changes" and Roll back beside it; a set that only partly applied opens its changes itself | a status pill on the card; "destructive" as a label; a held change struck out among the others and counted again in a footer line; a decided card left at full height |
| Agent suggestion on the work | A card floating over the surface it is about, pinned to the spot (a pin, a selected clip or word), opening on the side away from the subject and collapsing to a tab on that edge; several stack as tabs with one open; dashed until kept, then the card goes. The surface keeps its full size underneath. Not built yet: drawn on the Editor Studio boards of the design canvas (#599, #701), so the first screen that ships it adds the component, its `/preview` entry and this row's name | a docked inspector or side panel that narrows the work to make room; a suggestion about one part of the work posted only as a chat message |
| Agent question (pick from options) | `workspace/QuestionsCard`, drawn through `PauseCard`: the question is the heavy line, each option a full-width row with the label on its own line, one clause under it and a radio or tick mark carrying the picked state, and an Other row that opens its field in place. Chips only when every option is a word or three with no description (the yes/no case). The options are the agent's words, so their shape is written into the tool it calls (`agents/core/lc.py`: a label of two to five words, one clause under twelve). Answered, the card stays in the transcript as a record: the pick keeps its mark, the rest dim and stop answering, the tint and the buttons go, and a strip says the answer was theirs (`workspace/DecisionLine`); every pause card does the same | centred pills carrying a label and its description on one line (the 2026-11-08 plan review put four twenty-word options in them and the card was unreadable); a hint paragraph under the card title explaining that skipping is allowed, when the skip button already says so |

Empty states are onboarding surfaces (NN/g): show what the filled state will
look like or say exactly what to do, CTA verb-first ("Connect GA4", never
"Get started").

And **one zero can mean two things.** A count of nothing is ambiguous wherever
a window or a filter is involved — a first run and a quiet fortnight are the
same zero and want opposite actions, and telling somebody who spent $6 last
quarter to go and run something reads as though their data was lost. Where the
surface can afford one extra read to tell the two apart, do it and say the true
one (`UsagePanel` probes the widest window); where it cannot, write copy that is
true of both.

Loading states inform: for anything over ~1s, say what is happening
("Reading last 28 days of GSC…") — skeletons read faster than spinners, but
a sentence beats both when an agent is genuinely working (NN/g skeleton
research; Slack's "Hold tight, we're fetching your channels…").

---

## Layout & density

The container-query system, unit rules and the `@`-scale are in
[`AGENTS.md`](AGENTS.md) — enforced, not repeated here. On top of that:

- **Overview first, zoom and filter, details on demand** (Shneiderman).
  Every report surface names its three layers: the headline findings, the
  filter/scope affordance, and the drill-in. If one is missing the surface
  is either shallow or overwhelming. Prefer drill-in layers over cramming
  one screen (NN/g over Few on this contested point).
- **Progressive disclosure, two levels maximum** (NN/g). If a flow needs a
  third level of "advanced", restructure it.
- **Tables compare, cards browse** (NN/g data tables). A card grid where
  every card shows the same four metrics is a table wearing cards. Tables
  get sticky headers *inside their own scroll container*, tabular figures,
  and hover row-highlighting; one vertical scroll container per pane.
- **Horizontal scroll is for genuinely two-dimensional content only** —
  a data table, a code block, a wide diagram — each in its own
  `overflow-x-auto` wrapper so the scrollbar sits under the thing that
  needs it, not the page (`ChatMarkdown`'s table wrapper, `ArtifactRenderer`'s
  `<pre>`s). It is never a substitute for a layout that doesn't fit: ordinary
  content (cards, lists, a row of stats) drops columns or stacks via
  `@container` instead. WCAG 1.4.10 (Reflow) is the reason — content must
  work at a 320px-equivalent width without needing scroll in *both*
  directions, and the exemption is explicitly for content whose meaning
  depends on a fixed 2-D layout, not for content someone chose not to reflow.
- **Every number carries a comparison.** A bare total is meaningless
  without a delta, benchmark, or trend beside it (Tufte: "a number is
  meaningless without a trend line"; Few's context mistake). Word-sized
  sparklines over big lonely tiles. Summarize by default — `$3.8M`, not
  `$3,848,305.93` — raw precision on demand.
- **Prose gets a measure.** 45–75ch (Bringhurst); the tokens exist
  (`--measure` 68ch / `--measure-tight` 56ch) but are almost never applied
  from JSX — chat transcripts and brief bodies in wide panes are the classic
  violation. Cap them.
- **The forgotten middle (~600–1100px)** is where split layouts break —
  Material puts two size-class boundaries inside that band. A
  `SplitWorkspace` pane at medium width drops to the single-pane toggle;
  test the band, not just phone-and-desktop.
- **The desktop shell remembers itself** (Apple HIG): minimum window size
  so nothing overlaps, persisted window bounds and pane-split ratios across
  launches. Tauri does none of this for free.
- **A conditional wrapper is not free in a `gap` layout.** `{cond && <div>{
  inner && <p/>}</div>}` renders an empty `div` whenever `inner` is false — and
  a flex/grid parent still gives that empty box a row and a full `gap` on each
  side. It reads as "mystery whitespace" and cannot be found by looking at the
  CSS, because the CSS is correct. Put the condition on the element that has
  the content, not on a wrapper around it, and measure the gap rather than
  adding margin until it looks right.
- **Spacing that arrives from two places is a bug even when each place is
  right.** A section with its own `padding-top` inside a body with its own
  `margin-top` sums silently; the first child of a container usually wants
  neither, because the container's edge already separates it.
- **Density is a desktop feature with a floor**: interactive targets never
  below 24×24 CSS px (WCAG 2.5.8). Denser than Material's touch defaults is
  fine here — Linear-dense, made tolerable by consistent spacing and muted
  color — but the floor is the floor.

---

## Apple platforms — web, desktop (Tauri), Safari

We reach people through Safari (the web app, iOS/iPadOS included) and a
Tauri shell — a native window with a WebKit-family webview on Mac. Apple's
own guidance targets AppKit/UIKit, not CSS, so this translates the
principles rather than pointing at APIs nothing here calls.

- **Adapt to the window a person is actually looking at, not the device
  class** (HIG, *Layout* — "different device screen sizes... orientations...
  multitasking modes... external display support"). That's the same claim
  AGENTS.md's `@container` rule makes about the sidebar and the resizable
  panes; Apple's list is longer only because they also ship the device.
- **`svh`/`dvh` track Safari's collapsing toolbar; they don't know about the
  notch.** Dynamic viewport units resize as the address bar hides on scroll,
  but they carry no safe-area information — on a non-rectangular screen
  (Dynamic Island, a rounded corner, an iPad in a case) they still have to be
  paired with `env(safe-area-inset-*)` wherever content can reach an edge.
  Most of the app already does this (`ChatInput`, `project.css`, the skip
  link). `.app-shell`'s `min-height: 100vh` in `base.css` is the one shell
  dimension that isn't tracking Safari's real visible viewport at all —
  `signin.css`'s two-line `min-height: 100vh; min-height: 100dvh;` fallback
  (old browsers get the first, everything else overrides it) is the pattern
  to copy (Known gaps).
- **Hover is a bonus channel, and this app has never tested that it is.**
  iOS Safari fires a synthetic hover-then-click on tap, so an untested
  hover-only affordance doesn't fail loudly on a touchscreen — it just costs
  a dead first tap nobody notices in a demo. The `@media (hover: hover)`
  rule under "Tablet / touch" above is exactly this, and the codebase has
  zero occurrences of that media query today: every `group-hover`-revealed
  action (the pin buttons in `DeskLists`, row actions app-wide) is unverified
  on touch (Known gaps).
- **Removing the tap flash is opt-out, not off.**
  `-webkit-tap-highlight-color: transparent` — the standard fix for iOS
  Safari's blue tap rectangle — removes *all* touch feedback if nothing
  replaces it. Pair it with a real `:active` style; never ship it alone.
- **Apple's own touch-target floor is 44×44pt, stricter than the WCAG
  24×24 CSS px floor a few lines up.** Keep 24px as the desktop-density
  floor — that's a deliberate call already made here — but a touch-primary
  surface (the phone-width onboarding flow, anything effectively under
  `@media (hover: none)`) should reach for 44px on its primary actions, not
  the desktop minimum.
- **Dynamic Type has a web analogue we already built.** HIG's Dynamic Type —
  the OS-level text-size preference every well-behaved view has to honor —
  is what the `rem` unit rule and `/preview`'s `text=125|150|200` lens exist
  to simulate for a page that has no OS setting to read. A layout that
  breaks under that lens is a layout that would reject Dynamic Type.
- **The large-display idiom.** Mac guidance expects people to see more at
  once on a big display, not the same phone layout stretched wide — it's why
  `.app-main` caps at 1440px and grows into multi-column at `@4xl` rather
  than staying a single centered column at every width.
- **Motion, Apple's three rules.** HIG *Motion*: make it optional (Reduce
  Motion — the macOS/iOS setting `prefers-reduced-motion` exists to read,
  which is why it's a system accessibility preference and not a per-app
  toggle), strive for realism (fake physics reads worse than no motion — a
  slide that overshoots and settles is doing more work than a linear one to
  say less), and prefer quick, precise animations over showy ones. That
  last one is already this file's motion budget (below, "Motion" —
  `<300ms`, ease-out) arrived at independently.
- **Materials — we already have one, undocumented as such.** HIG
  *Materials*: translucency + blur to show there's real content behind an
  overlay without letting it compete for attention; thicker material (more
  opaque, more blur) where fine text sits on it, thinner where it's mostly
  decorative. `corner-notice` and `ConnectionBanner` already do exactly this
  (`bg-background/95 backdrop-blur-xl`) — name it when adding a new
  overlay-over-content surface rather than re-deriving the opacity/blur pair
  from scratch.
- **Vector for anything that scales, raster only for what can't be.**
  HIG *Images*: prefer a vector format for interface graphics — the system
  scales it for free at any resolution — and reserve raster for imagery with
  photographic detail or baked-in effects, at 2x/3x source so it isn't soft
  on a Retina/ProMotion display. lucide's SVGs already get this right for
  free. `MosaicPanel` doesn't: it serves one `.webp` resolution (`width`/
  `height` from the `size` prop, no `srcset`) scaled up on any 2x+ display —
  the mosaic art is the one raster asset in the app and the one place this
  isn't followed (Known gaps).
- **Page-to-page transitions: investigated, deliberately not wired up yet.**
  React's `<ViewTransition>` (the zero-dependency way to do HIG-style
  navigation — crossfades, shared-element morphs, directional slides that
  match the platform's own push/pop convention) only exists in React's
  *experimental* release channel. Checked directly against this repo's
  installed packages: `node_modules/next/dist/compiled/react/` (the stable
  channel this app builds with) has no `ViewTransition` export; only
  `react-experimental` does, and Next only switches the whole app onto that
  channel via one of four `next.config` flags (`blockingSSR`, `taint`,
  `transitionIndicator`, `gestureTransition` — `needs-experimental-react.js`
  in the Next source is the ground truth). None are set. That's a
  production-stability call for the whole app, not a styling one, so it's
  parked rather than silently flipped — see the vendored
  `node_modules/next/dist/docs/01-app/02-guides/view-transitions.md` for the
  full pattern set (morph/reveal/directional-slide/crossfade) whenever it's
  worth revisiting. Until then: content-level reveals (`ui/reveal`, Canon
  table) and `(app)/loading.jsx` are the delight budget for loading and
  navigation, both on the stable channel.

---

## Not too texty

Users scan; they don't read — 79% scan any new page, and at most ~28% of
the words get read (NN/g eyetracking). So:

- **No paragraph under a title, ever.** `PageHeader` has no slot for one:
  one line of `status` (what is true now), in the top bar beside the name,
  and a `help` "?" for how the page works. Before 2026-11-02, eight of sixteen screens opened on an
  explanation, and Connections made you read 53 words before its first tile.
- **Never explain the UI to the user.** "Each item shows up in one card only,
  sorted by who's holding it" is a code comment that escaped. If a layout
  needs a sentence to be understood, change the layout.
- **Halve the words.** Concise text measurably improves usability more than
  any other content change (Nielsen: "Be Succinct!"). One idea per surface;
  a brief that leads with three findings beats one that leads with twelve.
- **Front-load.** Headings, buttons and list items are judged by their
  first two words (NN/g) — "Google Ads settings", never "Settings for
  Google Ads".
- **Structure over prose.** Combine labels and values ("12 left in stock",
  not "In stock: 12" — Refactoring UI). "Sessions increased by 14% compared
  to last week" should be a value + delta chip + sparkline; prose is
  reserved for the *why*.
- Bold the keywords, chunk with headings, bullet the parallel things — the
  cure for the F-pattern is formatting, not more sentences.

---

## Density budget

The rules above say what to aim for; these are the counts that hold a screen
to them. Each one can be checked by counting, so a review does not depend on
taste. They hold for a `/preview` scene, a proposed board on the design
canvas and a built screen alike.

Why counts: on 2026-12-03 a proposed "models on this computer" board put the
machine's specs, a fit meter per model, licences, downloads and a fallback
setting on one tab: six sections, up to five pills on a row, four option
cards of six facts each. Every one of those had a reason, and the screen was
unreadable. The second pass, to these counts, moved the detail one level
down and fits on one screen.

| Count | Budget | Where the rest goes |
|---|---|---|
| Filled (primary) buttons in a view | **1** | Outline or ghost buttons; the accent rule above |
| Lines in a list row | **2**: a name and one line under it | One trailing value or control, and a chevron to the row's own view |
| Pills on a row | **1**, and only for a state that differs from the default ("Not for paid work", never "Free for any use") | The row's own view |
| Levels | **2**: the overview, then one item | A third level means restructure ("Progressive disclosure" above). Option cards opened inside a list row are a level, not part of the row |
| Sentences under a section heading | **0**, as under a page title; `Section` has no slot for one either | The heading says it; the `help` "?" explains it |
| Numbers on a row | Only those that change a decision there (a size by its Download button, a price by its Buy) | The item's own view |
| Alert | A title, one sentence, at most 3 buttons, nothing drawn (HIG *Alerts*: title, optional text, up to three buttons) | The screen it interrupts |

**Prevent, then warn.** An option that cannot work is not offered, or is
offered greyed with its reason in two words ("Too big for this Mac"). An
alert is for what could not be prevented (NN/g, heuristic 5: error
prevention beats a good error message). A warning shown on every choice is a
row of pills, and the budget above already caps those.

---

## Voice & microcopy

Copy is written for a named person. The three in
[`docs/personas/`](../docs/personas/README.md) (`solo`, `team`, `marketer`)
each list the words they use and the words that lose them; a new string uses
the first list, and a new screen is walked once with each persona's role-play
brief before review. A screen only the `marketer` uses can say "CPA"; one the
`solo` founder meets on day one cannot.

The voice already exists in the app; this codifies it so new strings match.
It is **sentence case, second person, contractions, plain and declarative,
and it explains the consequence rather than naming the state**:

> "Nothing is waiting on you." · "No artifacts yet. Run an audit with your
> project selected and its report lands here." · "You're offline. Duct
> needs a connection. Your work is saved and will still be here." · "Duct
> checks a number before it trusts it."

Rules, checkable in review:

- **Sentence case everywhere.** Title Case only for product-name surfaces
  (Content Studio, SEO Audit).
- **Own the failure and give the next step.** "We couldn't reach GA4 —
  retrying in 30s", never "An error occurred" / "Request failed (500)"
  (Microsoft's style guide bans the passive phrasing outright). The
  existing `ConnectionBanner` copy is the model.
- **Tone maps to the user's state** (Mailchimp): playfulness is welcome in
  empty states, onboarding, and success moments; **errors, billing,
  data-loss and permissions copy stay straight-faced.** "If you're unsure,
  keep a straight face."
- **Buttons are terse verb(+noun)**: `Retry`, `Later`, `Delete project`,
  `Restart to update`. In-progress labels use the ellipsis character:
  `Saving…`, `Checking…`, `Working…`.
- **One line per option.** A picker row gets one clause, roughly a dozen
  words, carrying the fact that tells it apart from the row above it — never
  the argument for why the choice exists. That argument belongs in the code
  comment beside the strings; a menu read mid-task is not where a design gets
  defended. `AUTONOMY_OPTIONS` in `src/lib/projectsApi.js` is the model: the
  three-sentence version of it filled a dropdown taller than the composer.
- **No setup sentences, no forced jokes** (Slack: "Get to the point";
  "write like you're having a conversation with one person").
- Apologize only for serious failures, once.

---

## Not AI slop

"Slop is design with no author" — the generated look comes from never
making a decision. The tells, and what this app does instead:

| Tell | Duct's corrective |
|---|---|
| Untouched shadcn violet primary | One brand accent used semantically (Known gaps: retire the violet at the token level) |
| Purple→indigo gradients, gradient text, glow orbs | Flat token colors; depth from borders and background shifts |
| Uniform `rounded-2xl shadow-lg p-6` card on everything, every element the same weight | One primary element per screen gets deliberate extra weight; whitespace and background shifts before borders; borders before shadows |
| ✨ sparkles on every AI feature, emoji as icons | AI-ness shown by behavior (the pipeline ladder, the phase line); lucide only, and never its sparkle or wand: an icon says what the control does (`no-sparkle-icon` in `check:design` holds it, and the site's sprite has no sparkle) |
| Badge/pill confetti | Pills only where they encode state |
| Centered-everything layouts | Left-aligned working layouts; asymmetric section rhythm |
| Generic copy ("Supercharge your workflow") | The founder-voice test: would you say it out loud? |
| Missing edge states | Every surface designs empty, loading, and error deliberately — these are the states scaffolds skip |
| Everything fades in uniformly | The motion budget above; delete anything that moves purely for decoration |

The meta-rule: the bottleneck is the judgment between generating a thing
and shipping it. That judgment is this file — run the checklist below
before calling a screen done.

---

## Screen review checklist

0. Is it built from the page frame (`Page`, `PageHeader`, `Section`,
   `TileGrid`, `Card`)? Run `npm run check:layout` with the dev server up:
   it renders the screen at 390, 1100 and 1440px and fails on what eyes
   miss.
0a. Does it show generated or typed content? Then it has scenario fixtures
   across the axes in "Content awareness" (0, 1 and 300 items; a 40-word
   title; German; six-week-old data; the same fact twice), and you have
   looked at every one of them in `/preview`.
1. Squint (or blur): is the most important thing visibly heavier than the
   rest, or is everything the same weight?
1a. Count it against the "Density budget": primary buttons, lines and pills
   per row, levels, sentences under headings. Over budget is a fail, not a
   judgment call.
2. Does every number carry a comparison (delta/sparkline/benchmark), with
   tabular figures, and a non-color channel on every up/down?
3. Read every string aloud: sentence case, contractions, would a smart
   coworker say it? Errors own the failure and give the next step?
4. Empty state teaches; loading state says what it's doing; error state has
   `role="alert"`.
5. Anything animating on a keyboard or high-frequency path? Cut it.
   Everything else ≤300ms, ease-out, transform/opacity, interruptible?
6. Tab through it: designed focus states, a keyboard path to every action,
   Enter submits the form.
7. Prose capped at a measure; tables scroll in their own container; no
   target under 24px.
8. Measure the whitespace you did not intend: any gap you cannot name the
   source of is two rules stacking or an empty conditional wrapper. Dialog
   actions in a `DialogFooter`, primary rightmost?
9. Drag the pane/window through the 600–1100px band: does the layout adapt
   or break?
10. Any raw hex, arbitrary `text-[Npx]`, or off-scale spacing? Token it.
11. Which canonical pattern (table above) does each element use — and if
    none, why does this job need a new one?

---

## Known gaps — close on touch

The tree, measured against this file. Fix each when a change touches it.

- ~~**The violet `--primary` vs brand orange.**~~ **Closed 2026-11-02.**
  `--primary` is the brand orange in both themes, and the neutrals moved from
  navy to warm in the same change. Logged here on 2026-09-04 and open for two
  months because "close on touch" never touches a token: no screen change is
  ever the change that owns the palette.
- ~~**Semantic success/warning tokens exist now; most sites still don't use
  them.**~~ **Closed 2026-09-15.** All 247 raw palette classes are on tokens,
  `contentStatus.js` is the one status map, and `scripts/check-design-system.mjs`
  fails the build on a new one. Four more tokens arrived with that sweep:
  `--info` (a state that is neither a win nor a problem), `--brand` (the brand
  orange at a lightness that can carry a 12px label — `--orange` stays the
  literal `#ff5c00` for marks), `--control` (the edge that says "this is a
  field", split out of `--border`, which was doing both jobs at 1.27:1 and
  therefore neither; 3:1 at first, eased to about 2:1 on 2026-11-03 because
  at 3:1 every field's outline out-shouted its text, with the label, the fill
  and a 3:1 focus ring carrying the rest; the fill went on 2026-12-24, when
  fields became white), and `--text-2xs` (11px, decoration only).
- ~~**`ui/card` has zero importers**~~ **Closed 2026-11-02** with the page
  frame: `Card`, `PageHeader`, `Section`, `TileGrid` and `Textarea` exist and
  every routed screen uses them. Forty hand-rolled boxes remain inside
  components; `check:design`'s `no-hand-rolled-card` budget counts them down
  and cannot go up.
- ~~**`Loader2` spinners (7 files)**~~ **Closed 2026-09-15** — and held by
  `check:design`, which is the only reason it will stay closed; it had already
  been consolidated once.
- **`.status-pill`** → `ui/badge`; move its colors to tokens. The
  `components/connections/` surfaces are migrated (they now use `ui/badge` or
  a glyph); the rest of the 8 files are not.
- ~~**`window.confirm` (3 sites)**~~ **Closed 2026-09-15.** `ui/confirm-dialog`
  is the shared ask now — `useConfirm()` returns `{ confirm, dialog }` and
  reads like the native call it replaces, so moving a site is one line.
- **Off-scale type.** `npm run check:type` enforces the type ramp above:
  font sizes must land on Tailwind's scale, and files on its clean list can
  never regress. It runs inside `check:parity`, so CI has it. Currently clean:
  `base`, `connector-tiles`, `forms`, `layout-grids`, `mode-selector`,
  `project`, `signin`, `theme`, `tokens`, `typography`, `usage`. Still owing,
  and reported on every run: `ads-report` (15), `generate` (14),
  `model-tiers` (7), `chat` (5), `onboarding` (2), `app-shell` (1),
  `connections` (1). Clean a file, add it to `CLEAN` in the script.
  The ~300 arbitrary px type values in JSX are **gone as of 2026-09-15**:
  everything at or below 11px became `text-2xs` and everything above landed on
  the scale, `check:design` fails on a new one, and `execute/page.jsx`'s inline
  `fontSize` numbers now read `var(--text-xs)` and friends. Its inline
  `style={{}}` *layout* is still outside the system and still owing.

  The rule needed a guard because prose could not hold it: `connector-tiles.css`
  grew **six** sizes between 10px and 16px while this file said "do not invent
  intermediate sizes", and the result was a section heading rendering *smaller*
  than the field label nested inside it — hierarchy inverted, which reads as
  visual noise long before anyone can name the cause.
- **Hardcoded hexes**: JSX is clean and held by `check:design`;
  `ads-report.css` is not. `ArtifactRenderer` and the insight blocks now use
  `--chart-1..5`. The audit report kept sixty hexes on purpose, as a light
  document, until #630 redrew it in tokens; it follows the theme now and has
  no exception left in the check. `ads-report.css` is the remaining half-way: 34 literals
  and hard `#fff` table rows inside a themed app. Give it `color-scheme: light`
  and own it, or move it to tokens; half-way is what produces a white table on
  a dark page.
- **Documents declare themselves.** A generated report is a printed thing, not
  app chrome. One that paints fixed colours says so at its root — `color-scheme:
  light` plus a redefinition of `--background`/`--foreground`/`--card`/
  `--muted-foreground`/`--border` for its own subtree — so every `text-foreground`
  inside it resolves to document ink in **both** themes instead of inverting
  away from the fixed hexes beside it. `.rpt-sheet` (`ads-report.css`)
  does this. It is the pattern for a surface that
  cannot be drawn in tokens, not a reason to avoid them: the audit report was
  the first to declare itself, and stopped needing to when it was redrawn as
  an artifact (#630), which is drawn in tokens and reads in both themes.
- **`.measure` never reaches JSX** — prose in React components is uncapped.
- **Forms never set `aria-invalid`/`aria-describedby`** even though the
  primitives style for them; only 4 of 31 inline-error sites have
  `role="alert"`.
- ~~**`prefers-reduced-motion` gates only the logo**~~ **Closed 2026-09-15.**
  `base.css` now stops `animate-pulse`/`ping`/`bounce` globally, slows
  `animate-spin` rather than freezing it (a stopped busy ring reads as a hung
  app, and WCAG 2.3.3 is about animation from interaction), and collapses
  transition durations. One rule, so the next component is covered by default
  — per-site `motion-reduce:` variants were never going to hold.
- **The desktop shell does not persist window bounds** or enforce a
  minimum size (HIG expectation; pane ratios are already persisted).
- **`.app-subtle` (~55 uses)** → `text-sm text-muted-foreground` as files
  are touched; note it silently applies a measure.
- **`@media (hover: hover)` has zero occurrences in the tree** despite being
  prescribed twice in this file (above, and "Apple platforms"). Every
  `group-hover`/`:hover`-revealed action — the pin buttons in `DeskLists`,
  row actions app-wide — is unverified on a touchscreen; iOS Safari's
  synthetic hover-then-click on tap means this fails quietly, not loudly.
- **`MosaicPanel` ships one image resolution.** The mosaic art
  (`public/art/mosaic/*.webp`) is the only raster interface graphic in the
  app — everything else is lucide SVG — and it has no 2x/3x source or
  `srcset`, so it's soft on any Retina/ProMotion display. Regenerate at 2x
  and add `srcset` when next touched; see "Apple platforms" above.

---

## Sources

The principles behind this file (hierarchy, grid, type, targets, motion,
copy, the psychology line) live once, for every project, in the
`design-sense` skill, the maintainer's agent-skill hub at
`~/.agents/skills/design-sense/` (not in this repository): Apple HIG, NN/g,
Laws of UX and growth.design distilled into rules with numbers, plus the
pre-ship checklist. This file holds what is Duct's alone: tokens, primitives,
canon, checks and known gaps. A general lesson learned here goes into that
skill's `references/lessons.md`; a Duct-specific one stays here.

- NN/g on visual hierarchy, layer-cake scanning, Gestalt proximity and common
  region, cards vs lists, progressive disclosure and empty states:
  nngroup.com/articles/visual-hierarchy-ux-definition,
  /layer-cake-pattern-scanning, /gestalt-proximity, /common-region,
  /cards-component, /progressive-disclosure, /empty-state-interface-design
- Apple Human Interface Guidelines: layout, typography (Headline is Body's
  size, heavier), accessibility (12/24pt control clearance), widgets (16pt
  margins), dark mode (follow the system appearance):
  developer.apple.com/design/human-interface-guidelines
- Linear, "Behind the latest design refresh" (2026): warmer, less saturated
  neutrals; "don't compete for attention you haven't earned"

NN/g (delight theory, empty states, skeletons, progressive disclosure,
complex apps, dashboards & preattentive processing, data tables, sticky
headers, icon usability, F-pattern & succinct writing) · Apple HIG (windows,
layout, adaptivity, Dynamic Type, 44×44pt touch targets, motion, materials,
images/SF Symbols —
developer.apple.com/design/human-interface-guidelines/{layout,windows,alerts,
foundations/motion,foundations/materials,foundations/images}) ·
WebKit blog & bugs.webkit.org on dynamic viewport units and why `vh` pins to
the large viewport · Apple Developer docs on the safe-area layout guide ·
Material 3 (window size classes, dark theme) · WCAG 2.2
(1.4.1, 1.4.3, 1.4.10, 1.4.11, 1.4.13, 2.4.11, 2.5.8) · Refactoring UI ·
Emil Kowalski, "Great Animations" · Rauno Freiberg, interfaces.rauno.me ·
Linear Method · Family values (benji.org) · Slack, Mailchimp, Microsoft
voice guides · Dan Saffer, *Microinteractions* · Tufte on sparklines ·
Shneiderman, "The Eyes Have It" · Every Layout · Josh Comeau on pixels &
accessibility · Ahmad Shadeed on container queries · mania.design "Spot the
Slop" and related 2025–26 writing on generated-looking UI.
