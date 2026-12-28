# Edit engine (ffmpeg only)

Cuts, joins, zooms, screen and talking-head layouts (shapes, moves, background removal), cue overlays, music,
sound effects and loudness for a recorded video, with no vendor service. It is the engine under Editor Studio
([#599](https://github.com/5hirish/duct/issues/599)) and runs on your own computer.

It came from one YouTube channel's episodes and the examples below still use that channel's paths
(`public/0004/...` is episode 4's folder). Conventions and what still falls short: [AGENTS.md](AGENTS.md).

```
edit.json ──timeline──▶ timeline.otio ──render──▶ final.mp4
 (agent or compiled      (OpenTimelineIO,          (batched, cached,
  cut.md/direction.md)    engine-neutral)           mastered to -14 LUFS)
```

## Commands

```bash
node engine/cli.mjs timeline public/0004/edit.json            # resolve anchors → public/0004/timeline.otio
node engine/cli.mjs render public/0004/edit.json --out out/0004/final.mp4
node engine/cli.mjs render public/0004/edit.json --out out/0004/review.mp4 --encoder draft
node engine/cli.mjs render public/0004/edit.json --out out/0004/final/0004.mp4 --encoder youtube   # the upload master
node engine/cli.mjs align public/0004/raw/obs.mp4 --transcript public/0004/raw/obs.transcript.json   # real word edges → obs.aligned.json (--precision full: 378 MB model, default compressed: 122 MB)
node engine/cli.mjs cut public/0004/cuts.json --edit public/0004/edit.json   # transcript cut list → ranges, cut.md, chapters.txt
node engine/cli.mjs blur-bg cam.mp4 --out cam-blur.mp4         # blur behind the person in a camera clip (MATTE_PYTHON=.venv/bin/python)
node engine/cli.mjs retime public/0004/edit.json --source obs  # transcript on the cut's timeline, ASR-fixed captions
node engine/cli.mjs gaps public/0004/raw/obs.mp4 --range 120:180   # where speech actually stops (cut points)
node engine/cli.mjs sheet out/0004/final.mp4 --at 12,95,301 --out out/0004/qa/sheet.png   # contact sheet for vision QA
```

`render` accepts `edit.json` or a `timeline.otio` (for example one adjusted in Kdenlive or Resolve).

## The helper: how Duct runs the engine

The desktop app does not use the commands above. It runs `helper.mjs`, compiled to one file, with one JSON
request on stdin and one JSON object per line on stdout:

```bash
echo '{"path":"raw/take1.mp4"}' | node engine/helper.mjs probe --root /path/to/attached/folder
echo '{"edit":{ ... },"out":"renders/final.mp4"}' | node engine/helper.mjs render --root /path/to/attached/folder
```

```
{"event":"progress","stage":"video","done":1800,"total":7200}
{"event":"done","result":{"out":"renders/final.mp4","seconds":120, ...}}
```

| Job | Request | It does |
|---|---|---|
| `version` | none | Says which jobs and encoders this helper has |
| `probe` | `{ path }` | Length, size, frame rate and audio streams of a recording; for a take from Duct's recorder, its clicks and the zooms they suggest; for a landscape video, `looks`: each look it can be given (`sky-card` today), with its picture size, where the screen's card and the camera sit, and a small JPEG of its background (base64url); `captions`: the caption files `render` can write (`srt`, `vtt`); `captionStyles`: the styles it can draw captions in on the video (`band`), listed only where this ffmpeg can draw text; `captionLetters`: with them, the characters its font can write, as ranges of code points (`[[32, 126], …]`) |
| `upload` | `{ path, url, headers? }` | One finished video (`.mp4`, `.mov`) sent with a single PUT to the https address a scheduler gave for it, through `HTTPS_PROXY` when one is set. Answers `{ path, bytes, host }`; progress is bytes sent, and goes back to 0 when a dropped connection or a 5xx sends the file again (three tries in all). A private address, a redirect or a header an upload does not carry is refused |
| `thumbnail` | `{ paths }` | Up to twelve recordings at a glance: each one's length, size, date and a small JPEG (base64url), kept in `.duct/thumbs/`. One that cannot be read answers with a code and the rest still come back |
| `stills` | `{ path, at }` | Up to six pictures of one video, at the seconds asked for, for an agent deciding where to cut. Nothing is kept |
| `audio` | `{ path, stream? }` | The voice as five-minute MP3 pieces in `.duct/audio/`, for speech-to-text |
| `transcribe` | `{ path, stream?, key }` | Every word with its times, from OpenRouter's speech model on the person's own key. Fillers are kept |
| `cut` | `{ path, stream?, captions, spec }` | A cut list to the ranges that are kept, each join moved to a quiet moment in the audio, plus chapter times. A silence of five seconds or more (a page loading, an agent answering) stays, played 4x to 16x with no sound; `counts.wait` says how many |
| `render` | `{ edit, out, encoder?, captions?, captionStyle? }` | The plan to a new video file, with progress. With `captions` (the recording's words, as `cut` takes them), the kept words are also written beside it as `.srt` and `.vtt`, on the video's clock, and the answer names them. With `captionStyle` too, the same words are drawn on the video, unless the recording has a letter the font cannot write (`captionLetters`): then nothing is drawn and the answer names no style. A muted range at 4x or faster (a wait) gets a small fast-forward mark in the top right corner. `"style": "sky-card"` in the plan draws that look, fitted to the recording; its background is built once for a folder, in `.duct/looks/` |

A take from Duct's own recorder keeps the voice and the camera in files beside the video, listed in
`<name>.take.json`. Name the video and the helper finds the rest: `transcribe` and `cut` listen to the
voice, and `render` puts both back, the camera in a corner unless the plan places it.

It reads and writes only inside `--root`, refuses any plan key it does not know (free ffmpeg text among
them), and never replaces a file. Why, and what that means when you add a key: [AGENTS.md](AGENTS.md).

## Styles and formats: swap the look, keep the episode

An episode is three things kept apart, so any one can change without touching the others:

```
episode facts            format                     style
(public/<ep>/assemble.mjs) (engine/formats/)  (engine/styles/<name>.json)
parts, waits, the join,   how a kind of episode is   the look (background, screen card,
the gag, beats by role ─▶ put together (tech-demo) ◀─ camera shapes, loudness) and the
                                   │                  kit (music beds, SFX by role, cue comps)
                                   ▼
                           edit.json  { "style": "sky-card", ranges, zooms, layout, cues, audio }
```

| To | Do |
|---|---|
| Swap an episode's style | change `style` in its `assemble.mjs`, run `node public/<ep>/assemble.mjs`, render |
| Preview another look without re-assembling | `render <edit.json> --style plain` (look only; music and cues stay as assembled) |
| Make a new style | copy `styles/sky-card.json`; keep the roles: camera `hero` (intro, outro), `talk` (over the demo), `gag` (centre); screen `main` |
| Make a new format | a module in `formats/` that takes episode facts and a style and returns `{ edit, summary }`; `tech-demo.mjs` is the pattern |

Styles today: `sky-card` (Ep 0004: screen card on a drifting sky, rounded webcam, lofi beds) and `plain` (full-frame
screen on navy, circle bubble, no music). An edit's own keys always beat its style's, key by key.

What is not in this repository: the music and sounds a style names under `public/library/`, and background loops,
which `render` rebuilds from the style's `background.from` still on first use (or `drift <still> --out <mp4>`).
The `tech-demo` format renders its animated cue clips through a separate motion-graphics project that has not
moved here yet, so it builds an edit but its cue clips do not render.

## What it guarantees

- **Frame-exact cuts.** Every range is snapped to the output frame grid; the output has exactly the sum
  of the ranges' frames, and `retime` moves word timings onto the same instants. Never re-transcribe a cut.
- **Clean captions, stable anchors.** `retime` applies the channel's ASR fixes in `engine/lib/caption-fixes.mjs`
  (plus `fixes` in edit.json, which win) to the captions it writes. The source transcript is never rewritten, so
  word-index anchors keep pointing at the same words.
- **No clicks at joins.** Audio joins crossfade over `crossfadeMs` (default 30 ms).
- **Cues stay on their words.** Overlay, SFX and zoom anchors can be source time or a transcript word
  index; they are mapped through the cut, so re-cutting never needs re-directing. Anchors in removed
  footage are dropped with a warning.
- **Sharp zooms.** Zooms scale from the native source pixels and are capped at `source width ÷ canvas width`
  (no upscaling). A capped zoom prints a warning.
- **Ducking that follows the voice.** Music marked `"duck": true` is pushed down by a sidechain compressor
  keyed by the (level-normalised) voice, about 10 dB under speech, and comes back up in pauses.
- **Delivery loudness.** Two-pass loudnorm to −14 LUFS / −1.5 dBTP plus a safety limiter.
- **Partial re-render.** Video renders in ~60 s batches cached by content hash. Change one cue or one cut
  and only the batches it touches re-encode; batches are joined by stream copy. Delete `<out>.parts/` to
  start clean.

## Go deeper

| Read | For |
|---|---|
| [Framing](docs/framing.md) | screen and webcam states, background removal, the pointer and zooms at clicks |
| [Cutting](docs/cutting.md) | `cuts.json`, forced alignment, trims, which tics to keep |
| [Rendering and exporting](docs/export.md) | the YouTube master, social clips, the 8 GB Air |

## Not yet

- `direction.md` → cues compiler.
- A `qa` command for the listening loop (stitch the cut's voice, re-transcribe, list leftover sounds). Ep 0004 ran it
  by hand.
- Drop shadows that follow a cutout's silhouette (cutouts currently have no shadow).
- Noise suppression: pass an ffmpeg chain in `voiceFilters` (e.g. `"highpass=f=80,afftdn=nf=-25"`) and judge by ear.
  That field is free ffmpeg text, so Duct's render helper will not accept it as it is ([AGENTS.md](AGENTS.md)).
