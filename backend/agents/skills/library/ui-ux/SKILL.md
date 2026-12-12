---
name: ui-ux
description: The craft of every page you write: hierarchy, type, colour, charts, phone layout, light and dark. Comes with report, dashboard, document and app. Not for what a page says.
metadata:
  title: Design craft
  publisher: Duct
  include_tools: BuildReport
  loads: accessibility
  listed: no
---

## Making a page people can read at a glance

A page is judged by measurement, not by whether it looks fine. Decide the one thing it is for, make that the heaviest thing on it, and measure the rest against it. Contrast, names, focus and target sizes are in **accessibility**, which comes with this one.

**Hierarchy** (NN/g)
- One element reads first, 30–50% larger or clearly heavier than the rest. Blur the page in your head: the intended thing still wins.
- At most 3 type sizes, 3 contrast levels and 2 large elements on a screen. Weight and colour make hierarchy, not a parade of sizes.
- Tighter inside a group than between groups; a heading sits closer to its content than to the group above.
- Most important top and leading. Prose 45–75 characters a line, line height 1.4 or more.

**Duct's look**
- `font-family: "DM Sans", ui-sans-serif, system-ui, sans-serif`; weights 400, 500, 700. Body 16px, the smallest text 12px.
- The headline: `font-size: clamp(1.25rem, 0.5rem + 3.2vw, 2.75rem)`, line height 1.2: 20px on a phone, where 12 words take two lines, growing to 44px on a laptop. Larger on a phone is a headline people scroll past. The line under it stays smaller: 16px on a phone.
- Warm neutrals, one accent: orange. Orange marks the one thing that matters on each picture and the one primary action; everything else is ink, grey or the ground. Status colours (green good, amber watch, red risk) only for status, each with a word and a shape (dot, diamond, square), never colour alone.
- Colours come from the host, so the page reads in light and dark without a `dark:` of its own: `styles.variables` in the host context (`--color-text-primary`, `--color-text-secondary`, `--color-background-primary`, `--color-background-secondary`, `--color-border-primary`, `--color-text-success`, `--color-text-warning`, `--color-text-danger`) and the result's `_meta["ai.getduct/theme"]` (`primary` for fills, `onPrimary` for any word on an orange fill, `brand` for orange words, which is lifted in dark). `theme` says which. No #000 and no #FFF of your own.
- Follow the host's theme, light and dark: set `document.documentElement.style.colorScheme` to `theme` and give `body` an explicit background, `var(--color-background-primary)` from the host, with text in `--color-text-primary`. Never a colour of your own for the ground or the text. Cards a tint of the ground with a 12px radius, no shadows.

**Charts** (data-viz)
- The job picks the form: magnitude or ranking, sorted bars; change over time, a line; part against part, paired bars; one or two numbers, written large with no chart; lookup, a table.
- Length and position, never area or angle. Bars start at zero; a line may not. One axis, never two scales.
- Highlight, do not paint: the one series or mark the title names in orange, the rest grey. One message per chart, a label on the highlighted mark, at least one note on the chart itself (an event line, the end value).
- Thin marks: 2px lines, bars with 4px rounded ends, markers 8px or more, a 2px gap between adjacent bars. Grid and axes recessive. Labels in text colours, never the series colour. A legend only for two series or more; direct labels where they fit.
- **A label never leaves its box.** A value written at the end of a bar is clipped by the frame's edge once the bar is long: reserve its room, or put it inside the bar. In a grid row, `grid-template-columns: minmax(0, 14rem) minmax(4rem, 1fr) 4.5rem` (label, track, value) keeps all three from 480px, the label with `text-overflow: ellipsis`; in SVG, the value inside a bar wide enough for it (`text-anchor="end"`, the bar's ink), outside only when the scale leaves 4.5rem past the longest bar. Check the longest bar at 390px.
- A target or reference line never crosses text: put the values outside the bar end, or nudge them clear of the line.
- Below about 480px, put each bar's label above its bar, full width, so the bar keeps the row; a side label column there leaves bars of 110px.
- Hover is welcome on a line or bar (the value under the pointer), never the only way to read a number: the key values are written on the page.
- Every number beside a comparison (the goal, last period, the normal, "1 in 3"). Draw charts as inline SVG from the run's numbers; size them to their box with `viewBox`.

**Motion, for delight** (Apple HIG, Material motion): a page or app feels alive when it moves with purpose.
- Things arrive: the headline and sections fade and rise 8px in order, 40–60ms apart; bars grow from zero and a line draws left to right on first view; a big number counts up to its value in under 600ms.
- Things respond: a pressed control answers within 100ms; a filter or tab change crossfades or slides 150–250ms; a row that leaves or joins a list animates its height; a fold opens with its content, not after it.
- `ease-out` to enter, `ease-in` to leave, 150–300ms for most moves, 400–600ms at most for a first draw. Animate `transform` and `opacity`, never width, height or top on a large block, and never move what someone is reading.
- The answer never waits on an animation: it is readable at the first frame, and motion only adds to it.
- Every animation stops under `prefers-reduced-motion: reduce` (accessibility holds the rule); the end state shows at once.

**Touch and phone first**
- Lay out for 390px first, then widen: two columns at 760px and up, content capped near 1080px. Nothing scrolls sideways; a wide table scrolls inside its own box.
- Below about 480px a table of more than three columns becomes compact cards, one a row, about 100px tall: the label and its action on the first line, the value the list is sorted by large on the right, and at most two other values on one line under it ("Position 5.8 · 1.84% click rate"). Never a "Label: value" line per field; the other columns hide.
- Below about 480px a sentence never shares a flex row with a control: it takes the full width, on its own row.
- Sizes in `rem`; never `vh` (the frame takes the page's height).

**Copy**: sentence case; front-load the first two words; no paragraph explaining the page; numbers in the reader's locale (`Intl.NumberFormat`).

**Done when:** the page passes the checklist of the skill you loaded this beside and the accessibility checks, and at 390px and 1440px, light and dark, nothing overflows, nothing is under 12px, and the one thing it is for is the first thing you see.
