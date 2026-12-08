# engine/ — the edit engine

Turns a recording and a list of decisions into a finished video, with ffmpeg and nothing else. It is the part of Editor Studio ([#599](https://github.com/5hirish/duct/issues/599)) that does the cutting and rendering, and it runs on the user's computer, never on Duct's servers.

```
edit.json ──timeline──▶ timeline.otio ──render──▶ final.mp4
```

It was written for one YouTube channel and moved here as it was, so the code is proven on real episodes but still carries that channel's habits. [What still falls short](#what-still-falls-short) lists them; read it before trusting a default.

## Where things are

| Path | What it holds |
|------|---------------|
| `cli.mjs` | The commands: `timeline`, `render`, `cut`, `align`, `retime`, `gaps`, `cursor`, `blur-bg`, `drift`, `sheet` |
| `lib/` | One module per job: `cut` (words to ranges), `timeline` (anchors to a timeline), `render` (batches, cache, loudness), `layout`, `cursor`, `matte`, `speech`, `style`, `recordly`, `ffmpeg` |
| `styles/` | A look as data: background, camera shapes, music and sound roles |
| `formats/` | How one kind of video is put together from a style |
| `transcribe/` | Speech to text on the user's own OpenRouter key |
| `align/`, `matte/`, `cursor/` | The Python steps: word alignment (ONNX), background removal (MediaPipe), cursor sprites |
| `docs/` | Cutting, framing and export, for a person |
| `test/` | `bun:test`; the render tests drive a real ffmpeg |

## Rules

- **No runtime dependencies.** `node:` built-ins and ffmpeg only. The plan is to ship this as one compiled file (`bun build --compile`), and a dependency is one more thing to audit in a binary that runs on someone's computer.
- **Cuts are exact to the frame.** A range snaps to the output frame grid and the output has exactly the sum of the ranges' frames. `test/edit-engine.test.js` counts them; a change that makes it flaky is wrong.
- **The source transcript is never rewritten.** Cues point at word indices in it. Fix a caption in `retime` or the edit's `fixes`, never in the transcript.
- **`cut` writes everything or nothing.** A cut whose expected `text` no longer matches the words fails the run instead of cutting the wrong ones.
- **A model or sprite in git says where it came from.** `matte/models/README.md` is the pattern, and `NOTICE` lists anything that is not ours.

## Check

```bash
make check-engine
```

It needs `bun` and `ffmpeg` on the path and fails without them, because the render tests skip themselves when ffmpeg is missing and a green run that rendered nothing proves nothing. `.github/workflows/engine.yml` runs the same thing. The Python steps (`align`, `matte`) have no tests yet.

## What still falls short

Each of these is fine for the author's own episodes and wrong for a product. They are fixed where the engine meets the desktop shell, not here by default.

| What | Why it matters |
|------|----------------|
| `voiceFilters` and `camera.filter` take free ffmpeg text | Anything that writes an `edit.json` can run any ffmpeg filter, including ones that read other files. The render helper must reject them before a plan reaches ffmpeg |
| Styles name files under `public/library/`, relative to where the command runs | The music and sounds are not in this repository. A style needs an asset folder it can be pointed at |
| `formats/tech-demo.mjs` renders cue clips by running `npm --prefix hyperframes` | That project did not move. The format builds an edit, but its animated cues do not render yet |
| `lib/caption-fixes.mjs` ships one channel's ASR fixes as the default | "cloud code" becomes "Claude Code" for everybody. Defaults should come from the project's own words |
| Output paths are not confined | `--out` writes wherever it is told. The helper must keep output inside the folder the user attached |
