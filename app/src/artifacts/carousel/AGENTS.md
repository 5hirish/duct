# Carousel

The first template drawn on a stage: one post of slides, at 9:16 and at 4:5
from the same run. Read this before changing any file here. What a stage is:
[`docs/engineering/artifact-stage.md`](../../../../docs/engineering/artifact-stage.md).

## What is here

| File | What it is |
|---|---|
| `artifact.json` | The manifest: the two frame sizes, that it runs along pages, what it saves as |
| `page.html` | The template: a page that draws one slide of a run in a fixed frame |
| `data.schema.json` | The contract: the shape one post must have |
| `sample.json` | A post to show before any real one exists |
| `tests/` | Fixture runs, and `checks.json`: what must hold for each |
| `artifact.lock.json` | Generated: a hash of every file here |

## What must not change

- **No word lives in the page.** Every word on a slide is the run's, written
  as text and never as markup.
- **No word is drawn under 44 px.** Words that do not fit are set smaller a
  step at a time and stop at 44 (`SMALLEST`). A slide is read on a phone.
- **Words stay inside the safe box.** Its edges are the `--safe-*` variables,
  one set per size. They are where each app draws its own buttons.
- **A still is the `look` stylesheet and one `.frame` element.** The host
  draws a slide to a picture from exactly that, so no rule in `look` may lean
  on `html` or `body`, and nothing in a frame may load or run anything. The
  host refuses a still that tries (`stillCss`, `stillAttribute`).
- **A picture is named, not carried.** A still gives a photo by the `uri`
  the run gave it. The host holds the file.
- **The page requests nothing.** It runs in a frame with no network. A font
  or a library would have to be pasted into the file.
- **A field added to `data.schema.json` is optional**, so posts stored before
  the change still draw. Removing or renaming a field is a major version.

## Changing it

1. Change the file. If the run's shape changes, change `data.schema.json`,
   `sample.json` and the fixture runs together.
2. Add or update a run under `tests/runs/` and say what must hold for it in
   `tests/checks.json`.
3. `npm --prefix app run artifacts:build`, then `npm --prefix app test`.
4. Look at it at both sizes: `/preview`, scenes `stage-carousel` and
   `stage-carousel-stills`. The second shows the pictures that would publish.
