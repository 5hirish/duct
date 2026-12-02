# Carousel

The first template drawn on a stage: one post of slides, at 9:16 and at 4:5
from the same run. It is the slide engine Content Studio had before
(`backend/agents/content/styles.py`, `templates.py`) ported: the same five
caption styles (hook, stroke, pill, raw, whisper) and five kinds of slide
(photo, text, collage, before and after, editorial). Design slides, which
the agent lays out itself, are not part of it.

Read this before changing any file here. What a stage is:
[`docs/engineering/artifact-stage.md`](../../../../docs/engineering/artifact-stage.md).

## What is here

| File | What it is |
|---|---|
| `artifact.json` | The manifest: the two frame sizes, that it runs along pages, what it saves as |
| `page.html` | The template: a page that draws one slide of a run in a fixed frame |
| `OFL.txt` | The licence of Playfair Display, the serif written into `page.html` |
| `data.schema.json` | The contract: the shape one post must have |
| `values.schema.json` | What a brand's version may set: four colours and the headline typeface |
| `sample.json` | A post to show before any real one exists |
| `tests/` | Fixture runs, and `checks.json`: what must hold for each |
| `artifact.lock.json` | Generated: a hash of every file here |

## What must not change

- **No word lives in the page.** Every word on a slide is the run's, written
  as text and never as markup.
- **No word is drawn under 44 px.** Words that do not fit are set smaller a
  step at a time and stop at 44 (`SMALLEST`). A slide is read on a phone.
  The old engine's whisper caption, collage labels, before-and-after marks
  and editorial line were smaller, and were raised to 44 here.
- **Words stay inside the safe margins**, on every kind: `--safe-top`,
  `--safe-bottom` and `--side`, one set per size. At 9:16 they are where
  TikTok draws its own tabs, caption and buttons.
- **The frame is exactly its size.** A kind that pads `.frame` relies on its
  `box-sizing: border-box`; without it the collage grew to 1144 by 2370 and
  lost its bottom row.
- **A still is the `look` stylesheet and one `.frame` element.** The host
  draws a slide to a picture from exactly that, so no rule in `look` may lean
  on `html` or `body`, and nothing in a frame may load or run anything. The
  host refuses a still that tries (`stillCss`, `stillAttribute`).
- **A picture is named, not carried.** A still gives a photo by the `uri`
  the run gave it. The host holds the file.
- **The page requests nothing.** It runs in a frame with no network, so the
  serif is written in as two `@font-face` rules with `data:` sources (Latin
  only, about 62 KB). A new typeface is written in the same way, with its
  licence beside it, and costs the bundle its size.
- **No backslash in `look`.** A still that holds one is refused (an escape
  can spell `url` unseen), and a still is drawn from `look`.
- **A brand's value is checked again in the page.** `brand()` holds each
  colour to six hex digits before it becomes a custom property: a custom
  property takes any words, `url()` included. A new value gets a line in
  `values.schema.json`, in `brand()` and in the backend's
  `agents/content/carousel_brand.py`, together.
- **A field added to `data.schema.json` is optional**, so posts stored before
  the change still draw. Removing or renaming a field is a major version.

## Changing it

1. Change the file. If the run's shape changes, change `data.schema.json`,
   `sample.json` and the fixture runs together.
2. Add or update a run under `tests/runs/` and say what must hold for it in
   `tests/checks.json`.
3. `npm --prefix app run artifacts:build`, then `npm --prefix app test`.
4. Look at it at both sizes: `/preview`, scenes `stage-carousel`,
   `stage-carousel-long`, `stage-carousel-drafting` and
   `stage-carousel-stills`. The last shows the pictures that would publish.
