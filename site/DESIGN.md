<!-- The cross-project design principles (hierarchy, type, color, targets,
     copy, psychology) live in the design-sense skill, the maintainer's agent-skill hub at
     ~/.agents/skills/design-sense/ (not in this repository). This file is the site's own visual system
     and voice; a lesson that would apply to any site goes in that skill's
     references/lessons.md. -->
# Duct site — design & voice guide

[`AGENTS.md`](AGENTS.md) holds the mechanical rules CI enforces — head
checklist, canonicals, asset order, the demo contract. This file holds what
the site should **look, sound, and convert like**: the visual system as
actually built, the voice codified from its best lines, and the principles
that keep a new landing page from reading as a template. It is the site-side
companion to [`../app/DESIGN.md`](../app/DESIGN.md); the research citations
(NN/g, WCAG 2.2, Refactoring UI, Kowalski, the anti-generated-UI writing)
are shared between them.

Every page here is an experiment (`AGENTS.md`: landing pages validate
conversion; blog compounds search). Design serves the hypothesis — a page
that looks generic tests nothing, because nothing about it argues Duct made
it.

---

## The system as built

No build step, no framework — the whole brand is 13 custom properties at the
top of `assets/duct.css`, two system font stacks, and a handful of moves
used consistently. That economy is the style; keep it.

**The signature moves** (these make a page recognizably Duct):

- **Georgia display over system sans body.** All display type is the
  `--serif` stack; body/UI is `--sans`. The strongest move on the site is
  the *italicized second beat in the accent color* — `<em>` inside an
  `h1`/`h2` ("Stop checking dashboards. / *Start shipping decisions.*").
  Use it on every major headline; it is the wordmark of the copy.
- **The `.tag` eyebrow** — 11px/600 uppercase with the 20×2.5px accent dash
  — opens nearly every section (~45 uses). Keep it.
- **Section rhythm: white ↔ `--off`, punctuated by full-bleed navy and one
  full-bleed accent band.** The alternation is the page's pacing; a new
  section picks the next background in the rhythm, and navy/accent bands
  stay rare so they keep their weight.
- **Hairline grids**: card groups render 1px gaps over a `--border`
  background instead of per-card borders (`.pain-grid`, `.feat-grid`).
- **Fluid display type**: `clamp()` on `h1`/`h2` only — body sizes are
  fixed, spacing is fixed. Don't extend `clamp()` to spacing.
- **The logo is text**: lowercase Georgia `duct` + the orange dot.
- **The aqueduct is the visual argument.** `.channel` (two lines of channel,
  arches under it, orange water moving through) divides a hero from what
  follows; the Roman threshold mosaics from the app (`assets/art/`) sit where
  someone arrives: download, about, 404. Both come from the name (`/about`,
  "where the name comes from") and nowhere else on the web, which is the
  point. Product shots (`assets/media/`) carry the rest of the weight; the
  site draws no other illustration.
- **Icons are one Lucide sprite** (`assets/icons.svg`, `.ic`, `currentColor`,
  `1em`). No emoji anywhere: they rendered differently per platform and had
  to be forced white on navy with a filter.

**Structure numbers**: container `max-width: 1160px`, side padding 52px →
24px mobile; section padding 96–100px → 64px mobile; primary breakpoint
860px (nav collapse and grid→1col), desktop-first `max-width` queries.
Buttons are one `.btn` pill base + `-orange`/`-dark`/`-ghost` variants and
`-lg`; hover is darken + `translateY(-2px)` + tinted shadow on the primary.

**What the site deliberately does not have**: dark mode, photography,
testimonials (never fake them), invented stats bands, an interactive demo (the
walkthrough was retired in September 2026; a real screenshot beat it), a
`<form>` element or any email capture at all (the download CTA contract in
`AGENTS.md`), or any runtime dependency beyond `marked` on the blog.

---

## Stack guidelines — the framework is its absence

The site's "framework" is a deliberate nothing (`AGENTS.md`: no build
tools, no frameworks), so the library guidelines are mostly prohibitions
with one theme each:

- **Fonts: system stacks only.** Georgia (`--serif`) for display, the
  `-apple-system` stack (`--sans`) for body. Never add a webfont `<link>` —
  the 14 pages currently loading Google Fonts nothing uses are the
  cautionary tale (Known gaps). A new page inherits both stacks from
  `duct.css` and declares no font of its own.
- **`marked` (blog only)** — the one runtime dependency, pinned from
  jsDelivr in `blog/post.html`. It renders trusted repo content
  (`blog/posts/*.md`), which is why there's no sanitizer; never point it
  at anything user-supplied, and don't introduce it on other pages.
- **Vanilla JS, ES5-leaning** — `duct.js` owns the behaviors (reveal, nav,
  drawer, forms); a page adds at most a small inline script in its own
  `<style>`-adjacent block. No Alpine, no jQuery, no module imports.
- **GTM** stays lazy-loaded through `duct.js` and configured via
  `DUCT_CONFIG` — never a synchronous tag, never a hardcoded ID.

**Text readability rules** (the site's thin-grey habit is the risk):

- `font-weight: 300` is legal only at ≥15px; below that, body text runs
  400 — 13px/300 in `--navy-3` is the survey's "technically AA, visually
  faint" finding, and it's the default today.
- Line-height pairs inversely with size: display 1.02–1.1, subheads
  ~1.3, body 1.6–1.8 (`.prose` is 1.8 — the model).
- Negative letter-spacing only on large serif display (it's -2.5px on the
  h1; never on body sizes).
- Every text block capped at 45–75ch; body text never below 13px, and
  13px is meta-only (dates, read times, footnotes).

---

## The small things

The site is hand-written HTML, so nothing enforces consistency except
habit. These are the habits:

- **Radii come from the three tokens** — `--r` 12px, `--r-lg` 20px,
  `--pill` — never a fourth ad-hoc value.
- **Hover motion is a vocabulary, not a per-page choice**: `-2px` lift on
  buttons, `-3px` on cards, `translateX(4px)` on list rows. A new
  hover state picks from those three.
- **Section padding holds the rhythm**: 96–100px desktop / 64px mobile;
  the CTA band's 120px and the strip's 36px are the two sanctioned
  outliers. Don't invent 80px.
- **The proximity inversion applies here too**: an eyebrow sits closer to
  its heading than the heading to the previous section; a `.field-hint`
  closer to its input than to the next field.
- **Alignment does the work of borders**: card groups share edges via the
  hairline-grid trick; inside a card, everything hangs off one left edge.
  Numbers in the stats band and calculators align on tabular-looking
  layouts even though the fonts lack `tabular-nums` — keep figures short
  and rounded instead.
- **Arrows and dashes**: the arrow is ` →` (space + character) at the end
  of a label, never `&rarr;`/`&nbsp;` variants (they wrap differently);
  em dashes are spaced ( — ) matching the copy on the site.
- **One inline `<style>` block per page, at the end of `<head>`** — the
  confirmed convention; a second block or a `style=""` attribute for
  anything reusable is drift. (Inline `style` survives only for the
  per-card reveal delays and blog-card gradients today; don't grow it.)

**Web, tablet, mobile.** Desktop-first `max-width` queries; 860px is the
primary breakpoint, 640/600 for tool internals. The checkable residue:

- Test at 360px (small phone), 768px (tablet portrait — inside the
  forgotten 600–1100 band where grids must have already collapsed
  sensibly), 1024px (tablet landscape), and 1440px+.
- **Tablet landscape gets the desktop nav** (>860px) — the Solutions and
  Free Tools dropdowns are hover-driven, so verify tap opens them on
  touch; hover-only affordances need a touch path.
- Touch targets ≥24×24px everywhere (WCAG 2.5.8) — the nav's inline-styled
  small CTA and footer links are the ones to watch.
- Nothing depends on hover to be discovered: the marquee pauses on hover
  (fine, it's decorative); card links must be obvious without it.
- Test once with JS off: today that blanks the page (Known gaps —
  `.reveal` and fetched partials); a new page must not make that worse.

---

## Accent variants — one override, not a repaint

Landing experiments re-tint the accent (blue on the tools, terracotta on
`/seo-audit`). Three
strategies coexist today; only one is right:

**Redefine `--orange` and `--orange-h` in the page's inline `<style>` —
nothing else.** Everything downstream (buttons, tags, links, demo chrome)
inherits in one line, which is exactly how `for-paid-ads.html` and the
tools pages do it. Never invent a parallel variable and hand-repaint
selectors — `for-organic-growth.html` overrides ~35 selectors by hand,
including one that no longer exists, and that is the maintenance bill this
rule avoids. If the demo is on the page, set `sparkColor` in the variant JS
to match (it defaults to blue — `for-product-intelligence` currently ships
an orange page with a blue sparkline).

Two consequences to resolve at the token level (see Known gaps): split
`--brand` (the fixed orange the logo dot and favicon use) from the
overridable accent, so an experiment can re-tint the page without
repainting the brand mark; and give the accent a **text-safe** dark
variant, because the next section makes plain orange illegal for body text.

---

## Color & contrast — the orange rule

`--orange #FF5C00` on white is ≈3.1:1. WCAG 2.2 AA needs 4.5:1 for normal
text and 3:1 for large text (≥24px, or ≥18.66px bold) and UI components. So:

- **Accent-on-white is for display and accents only**: the `h1 em`, big
  serif stat numbers, the `.tag` dash, borders, icons — large or non-text
  uses that clear 3:1.
- **Body-size accent text, and any fill under a white label, use `--orange-ink`**:
  buttons, badges, the hero pill, `.tag`, `.prose a`. For the orange it is
  `#C24600`, 5.0:1 on white and 4.7:1 on the off-white bands. `duct.css`
  derives it from `--orange`, so a page that sets its own accent gets a
  matching ink from that one line. `axe` on 22 page types holds it (2026-12-09).
- **On a navy band the bright `--orange` is the readable one** (5.8:1); the
  ink drops to 3.5:1 there.
- **Amber badges** (`#c9a84c` on `#fff7e6` ≈2.1:1) need darker ink.
- Status colors keep their meaning: green = good movement, amber = soon/
  waiting, red = negative — always paired with a non-color cue (WCAG 1.4.1).

---

## Voice — the copy is the brand

Every page is written to one of the three personas in
[`docs/personas/`](../docs/personas/README.md) (`solo`, `team`, `marketer`):
the hero names that persona's pain in that persona's words, and the page is
read once through its role-play brief before review.

The site's voice is imperative, contrastive, second-person, and specific.
Its two signature structures, straight from the pages:

1. **"Stop X. Start Y."** — the two-beat hero, second beat italicized in
   accent: "Stop checking dashboards. *Start shipping decisions.*" · "Stop
   reading tools. *Start reading signals.*" Even the 404 runs it: "Your
   tools have the answer. *This page doesn't.*"
2. **Concession → twist** — "You have the data. You just can't read all of
   it *at once.*" · "The signal is in your platforms. But none of them
   *talk to each other.*"

Rules, checkable in review:

- **Numbers beat adjectives.** The strongest copy on the site is numeric:
  "ROAS up 14% but Android 7-day retention down 2.4×… You are paying to
  acquire churners." · "3–5 hours gone before the week starts." Write that,
  not "actionable insights".
- **The founder test**: would you say it out loud? "Join growth
  intelligence beta" fails it; "That's me — download Duct ↓" (the
  site's best CTA — canonical for audience-fit sections) passes.
- **Don't reuse a headline template thrice.** The three `for-*` pages
  (retired in #708) ran "Built for X who *move fast*" with a swapped noun —
  the third copy of a
  headline is a template, and templates read as generated. Each experiment
  earns its own line.
- **First two words carry the meaning** (NN/g): "Google Ads settings",
  "Keyword gap analysis…" — front-load headings, links, and CTAs.
- **FAQ answers are voice, not filler.** Several current answers are
  visibly LLM-flavored ("This gives teams both a strategic weekly view…")
  and get mirrored into JSON-LD verbatim — rewrite in the page's voice
  when touched, since search engines quote them.
- Mechanics: sentence case (Title Case only for proper names and blog post
  titles); American spelling ("synthesizes", per the site's own meta
  description — no "optimising" beside "prioritized"); the arrow is the
  `→` character with a normal space, not `&rarr;`/`&nbsp;` variants.

---

## Landing-page craft

- **One page, one hypothesis, one primary CTA.** The email capture is the
  conversion path; every section either argues for it or gets cut. Halve
  the words — concise text is the most measurable usability win there is
  (NN/g), and visitors read ~28% of them.
- **Break the uniform grid.** The home page runs four consecutive
  equal-cell grids; nothing is ever
  featured, sized up, or pulled out of line. Slop reads as "every element
  the same weight" — give each page one deliberately heavier element (the
  hero brief-card mock is the model) and let one card in a grid be wider
  or deeper when it carries the argument.
- **Earn the center.** Centered text is for short display moments (CTA
  band, stats); working sections read better left-aligned with an
  asymmetric split (the home hero, `.problem`, `.preview` are the good
  examples). A page that centers everything reads as a template.
- **Social proof stays honest.** Real numbers ("9+ tools", "10 minutes to
  connect") over fake logos or invented testimonials — the dead `.quotes`
  CSS stays dead until real quotes exist.
- **The product is the best salesman.** One `.shot` under the hero and three
  `.job` cards (*When / Today / With Duct*) with README screenshots beat both
  the old interactive demo and a static feature grid. If a job has no shot,
  add a scenario to `scripts/shots/scenarios.mjs` rather than drawing a mock.
- **Prose gets a measure everywhere**: caps exist (`700px` prose, `500px`
  hero sub) but a few blocks run ~120 characters; anything textual gets a
  max-width in the 45–75ch band.

---

## Motion

The vocabulary is small and consistent — keep it that way:

- Scroll-reveal (`.reveal`, opacity + 24px rise, .55s) for section
  entrances, staggered ≤.32s; hover lift `-2px` buttons / `-3px` cards;
  the marquee; the logo-dot pulse.
- **A page is there when it opens.** Nothing in its first screen starts
  hidden and fades in: that reads as a flash on every click. Going from page
  to page is one .18s cross-fade with the header held still
  (`@view-transition` in `duct.css`).
- **Mock choreography**: a CSS product mock may play its proof once, when
  its card reveals (the homepage `#ai-marketing-agent` cards: sources join
  into an answer, a cursor presses Apply, the log records it). Each step is
  transform or opacity, under .4s, ease-out; the whole sequence ends inside
  4s and never replays. Keyframes fill backwards and hang off `.in`, so a
  visitor without scripts or with reduced motion gets the finished frame.
  The only loop allowed is the aqueduct's water (`.channel`, or its dashed
  stroke inside a mock), because the water is the brand, not decoration;
  on the homepage, also its townspeople, who are the new customers. Both
  stop with the story's pause button.
- **The homepage story settles, it never locks.** A wheel, key or touch
  scroll that stops between two beats glides on to the one it was heading
  for; any new input takes over. Its pace is a storyboard (`STORY` in
  `design/home-film/runtime.js`): each moment has its scroll and the least
  time it takes to play. Scroll moves the camera and the words; what a click
  causes (the leak closing, the ad pausing, the customers arriving) then
  plays by itself. And a swipe that outruns the film has its extra
  momentum let go. Keys, the scrollbar and links are never held. The rail beside it goes to any beat, skips the story
  and pauses all motion. Zoomed in or with reduced motion, the stills are
  the page.
- **A phone gets its own cut of the story, never the wide film shrunk.**
  One beat a screen: the heading, one close picture, then the line or the
  card, and a dash for each of the seven stops. One swipe is one beat, and
  the browser's own scroll snapping does it; a slow drag goes on to the next
  beat too, never back. The approval waits for a tap
  on Approve (or the next swipe), so its buttons are real there, 44px tall.
  Words are never scaled. Each picture is fitted to the room its words leave
  (`CLOSE` in `runtime.js`), so check 360x560, 390x664 and 820x1080. Under
  540px of height (a phone on its side), the stills are the page; turned
  upright again, the film returns at the same beat, without a reload.
- Nothing else. No parallax, no scroll-jacking, no decorative loops.
  Transitions stay ≤.3s, ease-out, transform/opacity (Kowalski).
- **`prefers-reduced-motion` must cover all of it** — today it covers
  three demo transitions and misses the reveal, the marquee, and the
  infinitely pulsing logo dot (Known gaps).
- **Reveal must not be able to hide the page**: `.reveal { opacity: 0 }`
  with no fallback means a JS failure leaves content invisible. Gate the
  hidden state behind a JS-added class.

---

## Blog

- The measure is the design: 700px `.prose`, 16px/1.8 body, orange links
  (→ text-safe accent per the contrast rule), the 3px reading-progress bar.
  One idea per H2; front-load the H2s — they are what scanners read.
- Post titles are Title Case; everything else sentence case. The index
  cards are generated from each post's front matter, so an excerpt cannot
  drift from its post again (it did once, when they were typed by hand).
- The index groups posts by their one category (`CATEGORIES` in
  `scripts/build_blog.py`) with filter chips above the grid; tags are
  shown under each post. Don't add a category for a single post; that is
  what tags are for.
- Card art is the post's own Open Graph card, drawn by
  `scripts/build_og_images.mjs` from the front matter: kicker, title, author
  and read time, no excerpt (it sits under the cover). One image per post
  serves the share preview and the index, which is why the index box keeps
  the card's 1200:630 ratio rather than 16:9.
- A Growth post teaches the reader to *stop doing manual work*; the shape
  of the first two ("The old way… The new way…") is the house structure for
  that category. An Engineering post shows how Duct solved a problem, with
  the file and the test as evidence and its open gaps named. Either way the
  post carries no pitch: the generator's bridge closer is where Duct appears,
  and it follows the post's category (Download for growth readers, the repo
  for builders).
- Every post has a hero: a 16:9 mosaic scene in the brand's six stones
  (`add-blog-post` skill, Phase 4), kept to the text measure so the
  answer-first opening stays above the fold, and drawn again on the post's
  card. Diagrams are hand-written SVG in the site's colours, legible at
  652px; never an image model's attempt at text.
- Post prose uses no em dashes: readers take them as the mark of generated
  text. (Page chrome and UI copy keep the house dash.)
- The blog speaks in the product's current voice: read, ask, approve,
  download. "Brief in your inbox" and "join the beta" were the previous
  product and were removed on 2026-09-17; do not bring them back.

---

## Not template slop

The site's specific risk is not the app's (no shadcn defaults here) — it's
the *landing-page* tells:

| Tell | This site's corrective |
|---|---|
| Interchangeable hero copy | The two signature structures, numbers in the sub, founder test |
| Same headline, three pages | One earned line per experiment |
| Uniform card grids, nothing featured | One heavier element per page; break a grid when the argument needs it |
| Centered-everything | Asymmetric working sections; center only display moments |
| Fake testimonials/logos | Real numbers or nothing |
| Emoji standing in for an icon system | Gone. One Lucide sprite, `currentColor`, `aria-hidden`; add names to `scripts/build_site_icons.py` |
| Stock three-step "How it works" copy | *Connect / Ask / Approve*, with the tools named and the approval gate stated; the channel runs above the steps |

---

## Review checklist for a new page

1. What's the hypothesis, and does the `<!-- EXPERIMENT: -->` comment state
   it? (From `AGENTS.md` — but design review starts here too.)
2. Hero: signature structure, italic accent beat, a numeric sub, one CTA?
3. Squint: is one element visibly heavier, or is it grids all the way down?
4. Read every string aloud — founder test, first-two-words test, no
   template line reused from a sibling page.
5. Accent: one-line `--orange`/`--orange-h` override only; sparkline color
   matches; no hand-repainted selectors.
6. Contrast: no accent-colored body text; badges and bands pass their AA
   number; status never color-alone.
7. Keyboard: skip link present, focus visible on buttons/nav/FAQ (not just
   the UA default on an orange button), email-capture errors have text +
   `role="alert"`, not a color flash.
8. Motion: reveal-stagger, plus mock choreography as the Motion section allows it, reduced-motion covered, page readable with
   JS off.
9. Measure: every text block capped in the 45–75ch band.
10. Weight: no new fonts, no new dependencies, inline `<style>` stays the
    only page CSS, and the page adds zero rules to `duct.css` that only it
    uses.

---

## Known gaps — close on touch

- **The tools pages load Google Fonts that nothing uses** (`Instrument
  Serif` + `DM Sans`) — render-blocking, zero visual effect. Delete the
  `<link>`s. (`for-paid-ads` is done.)
- **Accent strategy**: `for-organic-growth.html`'s `--green` + ~35 hand
  overrides → the one-line `--orange` override.
- **Token splits to make**: `--brand` (fixed, logo dot/favicon) vs the
  overridable accent; the success green `#1a9e5c` currently invented inline
  in `duct.js`. (The text-safe accent exists: `--orange-ink`.)
- **Contrast fixes left**: `.tag-soon`/amber badges; the `for-*` pages'
  `.marquee` words (1.75:1); `for-organic-growth`'s green under white (3.4:1);
  the audit page's nav badge (4.3:1). 11px is the floor; nothing sits at 10px.
- **Focus-visible styles exist only in `demo.css`** — `.btn`, nav links,
  `.faq-q`, cards all ride the UA default, which is invisible on orange.
- **`.reveal` without JS**: `@media (scripting: none)` now shows every
  section for a no-script visitor; a `duct.js` that fails to *load* still
  leaves them hidden, and nav/footer/CTAs all arrive via `duct-partials.js`
  fetch.
- **`prefers-reduced-motion`** covers 3 demo transitions; extend to
  `.reveal`, the marquee, the logo pulse, smooth scroll.
- **Dead code**: `.quotes`/`.qcard` family; `.prose pre` unexercised (no post has a code block yet).
- **Five shadow recipes, no shadow tokens; no spacing scale** — tokenize
  when a page is touched, don't add a sixth.
- **`.skip-link` re-declared inline on 6+ pages** (it's in `duct.css`);
  four pages have no skip link at all (`about`, `404`, `privacy`, `terms`).
- **Semantic drift**: 20–22px serif "titles" marked up as `<p>`
  (`.feat-title`, `.step-title`) — they read as headings but aren't in the
  outline.
- Mixed root-absolute vs relative asset paths within one head
  (`index.html`); `→` vs `&rarr;` inconsistency; British/American mix on
  `for-organic-growth`.
