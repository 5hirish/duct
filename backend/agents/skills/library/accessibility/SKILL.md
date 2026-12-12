---
name: accessibility
description: WCAG 2.2 AA as checks with numbers. Comes with every page and app skill. Not for layout.
metadata:
  title: Accessibility
  publisher: Duct
  include_tools: BuildReport
  listed: no
---

## A page everyone can read and use

Some readers have low vision, a tremor, a screen reader, a phone in the sun or a keyboard and no mouse. Each rule below is one a measurement settles, so check it, do not judge it. Duct measures your page in its frame at 390px and 1440px, light and dark, and names what fails.

**Contrast** (1.4.3, 1.4.11)
- Text 4.5:1 against what is really behind it; 3:1 at 24px and up, or 18.66px bold.
- Chart marks, input edges and the focus ring 3:1 against their neighbours.
- **Text on an orange fill is always the host's on-colour**: `_meta["ai.getduct/theme"].onPrimary` in a page, `var(--duct-on-primary)` in an app. Ink on Duct's orange measures 3.9:1 in light and 4.1:1 in dark, and fails; the on-colour measures 4.6:1.
- A tinted badge's word is in the text colour; its colour goes on a dot beside it.

**Colour is never alone** (1.4.1): a status, a selection or a highlighted row also has a word or a shape (dot, diamond, square, a check). A selected chip says so with `aria-pressed` and its fill.

**Names** (4.1.2, 1.1.1)
- Every control is a real `<button>`, `<a href>`, `<input>`, `<select>` or `<summary>`, never a clickable `<div>`.
- Each has a name a screen reader says: its words, a `<label>`, or `aria-label` when it shows only a symbol ("+", "✓", an arrow): `aria-label="Add tax tips to the shortlist"`.
- A chart has a title and its key values in text; a picture has `alt`, or `alt=""` when it is decoration.

**Keyboard** (2.1.1, 2.4.3, 2.4.7, 2.4.11)
- Everything a pointer can do, Tab and Enter or Space can do, in reading order.
- Focus is visible: a 2px outline at 3:1, never `outline: none` without a replacement, and never hidden under a sticky bar.

**Targets** (2.5.8): anything pressable is at least 44×44px, Duct's bar above WCAG's 24px. A checkbox counts with its label when the label is pressable.

**Reflow and resize** (1.4.10, 1.4.4, 1.4.12): nothing scrolls sideways at 320px, except a table inside its own box; text grows to 200% without clipping; sizes in `rem`, no fixed heights on text.

**Text size**: nothing under 12px as drawn. A chart drawn with `viewBox` shrinks its labels with it: on a phone keep them at 12px or more by scaling the chart, not the text (labels in HTML beside the SVG, or a narrower viewBox), or show fewer labels.

**Structure** (1.3.1, 2.4.6): one `<h1>`, then headings in order without skipping a level; a table has `<th scope="col">` header cells and a list is a `<ul>` or `<ol>`; a count that changes after a filter sits in `aria-live="polite"`.

**Motion** (2.3.3): animation and smooth scrolling stop under `@media (prefers-reduced-motion: reduce)`; nothing flashes.

**Before you send it**
1. Every text, and every word on a fill, at 4.5:1 (3:1 large) in light and in dark.
2. No meaning carried by colour alone.
3. Every control named, symbol buttons with `aria-label`.
4. Tab reaches everything in order, with a visible ring.
5. Every target 44px.
6. 320px wide: no sideways scroll; 200% text: nothing clipped; no text under 12px as drawn, chart labels included.
7. Headings in order, table header cells, the live count.

**Done when:** each check above holds at 390px and 1440px, light and dark.
