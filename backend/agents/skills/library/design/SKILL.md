---
name: design
description: Designs a piece to show: a landing page, a deck, an app's screens. Not for an answer from their numbers (report).
metadata:
  title: Design
  publisher: Duct
  include_tools: BuildReport
  loads: accessibility
---

## Designing a piece someone will show

A report tells the person what is true. A piece makes somebody else want something: a visitor, a client, an investor. So it looks like their brand and not like Duct, and it has a headline, not a verdict.

**Pick the artboard**, which sets its size on the board and takes off the limits made for reports:
- `desktop` (1280 wide): a landing page, a one-pager, a web app's screen.
- `phone` (390 wide): a mobile page, or an app's screens.
- `slides` (1280×720 each): a deck, every slide a `<section data-slide>` of exactly that size, 20 at most.

**Before you draw**
1. Who sees it, and the one thing they should do or believe after. Take it from what the person said and `<business_context>`; ask only when the two leave it open.
2. What is theirs: their words for the product, their colours, their pictures. Open their site when you have not (WebFetch) and take the colours and the tone from it. Their uploaded fonts are already in the frame as `var(--duct-font-heading)` and `var(--duct-font-body)`; fall back to `"DM Sans", system-ui, sans-serif`.
3. One idea for how it looks, in a sentence, that fits this product and would look wrong on another. Then hold every section to it.

**Drawing it**
- One HTML document, CSS and JS inline, nothing loaded from outside. Write no bridge and no data handling: Duct sizes the frame. Set your own ground and colours, the same in light and dark.
- Heights in `px` or `rem`, never `vh` or `h-screen`: the frame is as tall as what is in it.
- One thing reads first on each screen or slide. Three type sizes, one accent colour, the same spacing step throughout. A layout that repeats three equal cards under a centred headline is what everyone's looks like: choose for this content.
- A slide says one thing, its title the point in full ("Trials doubled after the pricing page changed"), 40 words at most, body text 24px or larger.
- Pictures and clips by id (`<img src="duct://assets/<id>" alt="…">`), from one they have or one the visuals skill makes. No picture yet: draw the shape with CSS and say so, never a grey box labelled "image".
- Screens to click through are an app: send `app` with `artboard`, two to six screens, every button on the main path working.

**What it claims.** Everything the page says the product is, does, costs or promises comes from `<business_context>`, the person, their site or this conversation: a feature, a price, a trial, "no credit card", a setup time, who uses it. Leave out what you do not know, and build the page from what you do; three true sections beat six of brackets. Only what the page cannot do without is a placeholder that reads as one ("[customer quote]"). Figures in a drawn screen are examples: label them so. Before you say what is true on it, open the stored page and list every claim no source gave, the ones behind a tab or a click too.

**Then** call **BuildReport** with `title`, `artboard`, `page` (or `app`) and `manifest: {"description": what it is and who it is for, "display": ["page"]}`; a `run` only when it shows figures from this conversation. Change it with `edits`, never a resend. When the reply comes with pictures of it, look before you answer, and fix what they show in one go.

**Done when:** the piece is on the board, someone who knows the brand would take it for theirs, and you said in one line what it is for and what is still a placeholder.
