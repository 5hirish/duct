# Captioned short

The first template on a stage along time: a short vertical video with its
words on screen. Read this before changing any file here. What a stage is:
[`docs/engineering/artifact-stage.md`](../../../../docs/engineering/artifact-stage.md).

## What is here

| File | What it is |
|---|---|
| `artifact.json` | The manifest: one 9:16 frame, 30 frames a second, the clips that play under it |
| `page.html` | The template: a page that draws the words for one moment, on a clear ground |
| `data.schema.json` | The contract: how long, the hook, the captions, the clips |
| `sample.json` | Words to show before any real video exists (it has no clip) |
| `tests/` | Fixture runs, and `checks.json`: what must hold for each |
| `artifact.lock.json` | Generated: a hash of every file here |

## What must not change

- **The page draws words, never the film.** The host plays the run's clips
  (`shots`) under the page, and the page's ground is clear. A page in a
  sandbox cannot be handed a film, and a still of words alone needs none.
- **The page is a function of the time it is sent.** It keeps no clock and
  plays nothing: the same `at` always draws the same frame, which is what
  makes the export match the preview.
- **No word lives in the page**, and every word is written as text.
- **No word is drawn under 44 px**, and every word keeps inside the safe
  margins (`--safe-top`, `--safe-bottom`, `--side`): where TikTok, Reels and
  Shorts draw their own tabs, captions and buttons.
- **A still is the `look` stylesheet and one `.frame` element**, with no
  backslash in `look`. The host refuses a still that could run or load.
- **A caption is WebVTT's cue**: `text`, `from`, `to`, in seconds. One shows
  at a time, the first whose time holds the moment.
- **A field added to `data.schema.json` is optional.**

## Changing it

1. Change the file; change `data.schema.json`, `sample.json` and the fixture
   runs together when the run's shape changes.
2. `npm --prefix app run artifacts:build`, then `npm --prefix app test`.
3. Look at it: `/preview`, scenes `stage-short` and `stage-short-export`.
