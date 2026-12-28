# engine/ — the edit engine

Turns a recording and a list of decisions into a finished video, with ffmpeg and nothing else. It is the part of Editor Studio ([#599](https://github.com/5hirish/duct/issues/599)) that does the cutting and rendering, and it runs on the user's computer, never on Duct's servers.

```
edit.json ──timeline──▶ timeline.otio ──render──▶ final.mp4
```

It has two doors, and which one a change touches decides how careful it has to be:

| Door | Who uses it | What it trusts |
|------|-------------|----------------|
| `cli.mjs` | The person at the keyboard, on their own recordings | Everything they type |
| `helper.mjs` | The desktop shell, with a plan that came from a hosted page | Nothing: one folder, a checked plan, no ffmpeg text |

It was written for one YouTube channel and moved here as it was, so the code is proven on real episodes but still carries that channel's habits. [What still falls short](#what-still-falls-short) lists them; read it before trusting a default.

## Where things are

| Path | What it holds |
|------|---------------|
| `cli.mjs` | The commands: `timeline`, `render`, `cut`, `align`, `retime`, `gaps`, `cursor`, `blur-bg`, `drift`, `sheet` |
| `helper.mjs` | The render helper: `version`, `probe`, `thumbnail`, `stills`, `audio`, `transcribe`, `cut`, `render`, `upload`, as JSON in and JSON lines out. This is the file that is compiled and shipped |
| `lib/guard.mjs` | What a plan from outside may say: every key, every number's range, every path |
| `lib/` | One module per job: `cut` (words to ranges), `pacing` (how a cut sounds at its pauses and joins), `timeline` (anchors to a timeline), `render` (batches, cache, loudness), `layout`, `cursor`, `matte`, `speech`, `style`, `look` (a style fitted to any recording), `take`, `zooms` (clicks to suggested zooms), `ffmpeg` |
| `styles/` | A style as data: background, camera shapes, music and sound roles. `assets/` holds the pictures a look is drawn from, and `assets.gen.mjs` the same pictures for the compiled helper |
| `formats/` | How one kind of video is put together from a style |
| `transcribe/` | Speech to text on the user's own OpenRouter key |
| `align/`, `matte/`, `cursor/` | The Python steps: word alignment (ONNX), background removal (MediaPipe), cursor sprites |
| `ffmpeg/` | The script that compiles the ffmpeg inside Duct from its official source, and the notice that ships with it |
| `docs/` | Cutting, framing and export, for a person |
| `test/` | `bun:test`; the render tests drive a real ffmpeg |

## Rules

- **No runtime dependencies.** `node:` built-ins and ffmpeg only. It ships as one compiled file (`bun build --compile`), and a dependency is one more thing to audit in a binary that runs on someone's computer.
- **Cuts are exact to the frame.** A range snaps to the output frame grid and the output has exactly the sum of the ranges' frames. `test/edit-engine.test.js` counts them; a change that makes it flaky is wrong.
- **A recording's picture is never opened with a bare `-ss`.** A screen recording has a picture only where the screen changed, and `-ss` hands over the next change in place of what was on screen. Open it with `openAt` and `picturesFrom` (`lib/ffmpeg.mjs`), which also say why such an input takes no `-t`.
- **The rate Duct works at is `workingRate`, never the file's own.** A file's frame rate is a guess from the gaps between its pictures: a take from a 120 Hz screen says 120 and holds 30 a second. Cuts snap to the working rate and the render makes that many frames, so `probe`, `cut` and `render` all read it from `lib/ffmpeg.mjs`.
- **The source transcript is never rewritten.** Cues point at word indices in it. Fix a caption in `retime` or the edit's `fixes`, never in the transcript.
- **`cut` writes everything or nothing.** A cut whose expected `text` no longer matches the words fails the run instead of cutting the wrong ones.
- **A model or sprite in git says where it came from.** `matte/models/README.md` is the pattern, and `NOTICE` lists anything that is not ours.

## The helper refuses what it does not know

A render started from Duct is a web page asking a program to run on someone's files, so the helper holds three lines, all in `lib/guard.mjs` and all tested in `test/guard.test.js` and `test/helper.test.js`:

- **It works in one folder.** The shell passes the attached folder as `--root`; every path in a request is relative to it, must exist, and must still be inside it once links are followed. Working files go in `.duct/` there. It never replaces a file.
- **It takes a plan, never ffmpeg text.** The guard copies out the keys it knows and refuses the rest, so `voiceFilters`, `camera.filter` and `camera.matte` (whose `command` backend runs a shell) never arrive. A number must be a number: the renderer writes them straight into filter graphs.
- **ffmpeg opens only plain media.** `setSafeInputs` holds every input to media containers on the local disk, so a text file named `clip.mp4` is not read as a list of other files to open.

Two jobs reach the network. `transcribe` sends the recording's voice to OpenRouter's speech endpoint, on the person's own key. The address and the model are written in the code, never taken from a request. The key arrives on stdin, is used for that call and is kept nowhere: `test/helper-words.test.js` looks for it in every file the job leaves and every line it prints. What the speech model answers comes back as a code (`bad_key`, `no_credit`, `rate_limited`, `no_speech`, `offline`), never as the model's own text.

`upload` is the other, and the only job whose request names where bytes go: it PUTs one finished video (`.mp4` or `.mov`, inside the folder) to the address a scheduler gave the page for it, so Duct's servers never hold the file. A page could name any address, so `lib/upload.mjs` holds it to https on port 443 at a host name whose every address is public, connects to the address it checked, follows no redirect, and sends only the headers a storage service asks for (`content-type`, `x-amz-*`, `x-goog-*`, `x-ms-*`), never a cookie or an authorization. Behind a proxy (`HTTPS_PROXY`, read as `fetch` reads it) it opens a CONNECT tunnel and runs TLS to the real name inside it; the proxy's password goes on the CONNECT and into nothing the helper prints. A dropped connection or a 5xx sends the whole file again, three tries in all; a 4xx is final. What comes back is a byte count or a code (`offline`, `upload_refused`), never the address's or the proxy's own text. Whether a folder may send to a host at all is asked of the person by the shell. `test/upload.test.js` holds each line.

A recording from Duct's recorder is a take: the video, and the voice and the camera in files beside it, and the clicks in its take file (`lib/take.mjs`). A voice is in more than one file when the mic was muted while recording (`then` in the take file): the helper lays them on the first one's clock with silence between, once, among its working files (`takeOf`), and every job after that hears one voice. `probe` also hands over the moments the person marked while they recorded (`marks`, seconds into the video): the page shows them and nothing here acts on them. A camera that was switched off while recording is still one file, its picture standing still through the stretches the take file lists (`off` under `camera`): `cameraOff` in `lib/timeline.mjs` finds where those fall in the cut and `hiddenDuring` in `lib/layout.mjs` hides the camera there, whatever the plan's own layout does around them. A take that was paused arrives as one video like any other, joined by the recorder with the pause in none of its files; the take file says where (`pauses`) and nothing here reads it. `probe` hands a take's clicks to the page with the zooms they suggest (`lib/zooms.mjs`); the page keeps the ones the person wants and sends them back as the plan's ordinary `zooms`, so nothing about a zoom is trusted that `guardEdit` does not already check. The page names the video only, and the helper finds the rest, so **a time in a request or an answer is always a time in the video**; the files' own clocks stay in here. The take file is somebody's file, not ours: it names files by name, beside the video, and each goes through `existingFile`. Its format is written by `take_notes` in `desktop/src-tauri/src/recorder/mod.rs`; change both together.

`cut` is where a cut list becomes ranges. The list says which words go; the helper decides where each join falls, on the audio, so the page never places a cut itself and the same list always gives the same ranges. It also decides which silences are waits (five seconds or more, `WAITS` in `lib/cut.mjs`): they stay as fast, muted ranges, and `render` draws a fast-forward mark on them from geometry, because the shipped ffmpeg has no fonts. No request key asks for either, since an older helper refuses a key it does not know; its answer simply has no waits. One cut it may refuse: a tic or filler of one or two words with no quiet join beside it stays in, because cutting it clips the next word, and the answer lists it in `kept` instead of `removed`. Unless the list's `gaps` ask for a tight cut (pauses that may not reach half a second: Heavy), the cut is paced (`lib/pacing.mjs`): the pause after a sentence is left longer than one inside a sentence, a join keeps the take's own silence, which can add a short range of pure pause between two others, and a habit with no silence to join on stays in and is listed in `kept` too. No request key asks for it either; `backend/tests/test_editor.py` holds the levels to the helper's rule. It also takes out what no list can name: a short loud sound alone in a pause between two kept words, which the speech model never wrote down (a cough, a throat clear), listed in `sounds`. `trimSounds` in `lib/cut.mjs` holds it to what a word cannot be, because cutting a word the model missed is far worse than leaving a cough in.

A look is a style fitted to the recording in front of it (`lib/look.mjs`): 1080p or the style's own size, the screen on a card of the recording's own shape so nothing is cropped, a take's camera in the style's small corner state, none of the channel's habits. `probe` lists the looks a landscape recording can have, each with where its parts sit and a small picture of its background, and the page draws its preview from that list and holds no layout numbers of its own. The plan names one in `style`, which `guardEdit` already knew, and `render` builds its background once for a folder, in `.duct/looks/`, from a picture the helper carries. No new request key and no new job: an older helper lists no looks, so a page offers none. Only the names in `LOOKS` are looks; `plain` is the channel's navy style, and "Plain" in Duct is no style at all.

`listen` writes down everything heard in a recording as plain samples (16-bit mono, in `.duct/listen/`), so the page can play the edit before anything is rendered. It mixes with the render's own code (`soundOf` in `lib/render.mjs`), because a preview that sounds different from the file is worse than none. It stays under the 200 MB the shell will read out, at a lower rate past an hour, and a file nobody used for two weeks is removed, like every other working file in `.duct/` (`sweepWork` in `helper.mjs`).

`render` also writes what is said as captions beside the video (`.srt` and `.vtt`, `lib/captions.mjs`) when the request carries the words in `captions`: the words of the plan's first recording that were kept, on the finished video's clock, in lines a person can read. It is the one request key added since the first helper shipped, so a page sends it only to a helper whose `probe` answer lists `captions`; an older one refuses the key. The files take the video's name and are new files like it: a name that is taken refuses the render before any work, with the `exists` a page already answers by asking for the next name.

The same words are drawn on the video when the request also names a style in `captionStyle` (`band`, the only one: white words on a dark band, `ass` in `lib/captions.mjs`). `probe` lists the styles in `captionStyles`, and only where this ffmpeg has the `ass` filter, which it has when it was built with libass (`engine/ffmpeg/build.sh`); the one on your machine may not, and the render tests for it then skip. Each batch gets its own caption file, on the batch's clock, and a finished batch is kept by what that file says, so a changed word re-renders only the batches it shows in. Three things keep it safe. The words are held to being words: a brace or a backslash would be a command to libass. The file and the font are opened by the filter itself, past the input allowlists, and libass opens every file in its font folder, so neither is kept in the attached folder, which other people may write to: each render makes a folder of its own among the computer's temporary files and removes it when it ends (`captionFolder` in `helper.mjs`). And their paths go through `filterPath`. The words are drawn only when the font can write every letter in the recording (`drawnWords`, against the font's own list from `lib/font.mjs`): libass draws a letter it lacks as an empty box, so a recording in Japanese or Hindi renders with no captions on it and its caption files whole. `probe` hands the page the same list in `captionLetters`, so it offers what will be drawn.

The page also runs `cut` after every edit, only to hear the exact joins: it must keep writing nothing but its own cache. The page lays the ranges out by itself, and `app/src/lib/__tests__/cutTimeline.test.js` holds that to `layoutRanges` here.

Three things follow when you change the engine:

- **A new key in `edit.json` is invisible to Duct until `guardEdit` names it**, with its type and range. That is the point: add it there on purpose, with a test for what it refuses.
- **A new place that starts ffmpeg goes through `run`, `runForLog`, `guardInputs` or `probeArgs`**, or its input skips the allowlists.
- **A style is built in** (`BUILT_IN` in `lib/style.mjs`), and so are each picture a look is drawn from and the font captions are drawn in (`styles/assets.gen.mjs`, written by `npm --prefix engine run assets`), because the compiled helper has no `styles/` folder beside it. `test/compiled.test.js` builds the binary and renders a style and a look through it; `test/edit-style.test.js` fails when a style file is not registered or the module is not what `styles/assets/` holds.

The request and answer shapes are a contract with shipped desktop apps. Changing one means a new `PROTOCOL` number in `helper.mjs`. Adding to an answer does not, and neither does a request key a page sends only where an answer announced it.

## Check

```bash
make check-engine
```

It needs `bun` and `ffmpeg` on the path and fails without them, because the render tests skip themselves when ffmpeg is missing and a green run that rendered nothing proves nothing. `.github/workflows/engine.yml` runs the same thing. The Python steps (`align`, `matte`) have no tests yet.

`npm run build` (in `engine/`) compiles the helper to `dist/duct-engine`, about 110 MB on Linux, nearly all of it Bun's runtime.

**The ffmpeg people get is not the one on your machine.** `ffmpeg/build.sh` compiles it with x264, LAME and dav1d and nothing else, so a filter or codec that comes from another library (`drawtext`, `libwebp`) works here and fails in Duct. The reverse holds for captions: Duct's is to carry libass (#965), and Homebrew's ffmpeg does not. `.github/workflows/editor-bundle.yml` runs these tests with that build and renders from inside each installer.

## What still falls short

The helper closes the gaps that mattered for safety. These are what is left.

| What | Why it matters |
|------|----------------|
| The author's command line still takes free ffmpeg text, a matte command and any output path | Right for a person on their own files, and the reason nothing but the helper may be reached from the desktop shell |
| The helper cannot be cancelled from inside | ffmpeg runs each step to its end before the helper hears anything, so the shell ends the helper's whole process group. That is a kill, mid-write: a working file that is reused gets its name only once it is whole (`madeWhole` in `lib/ffmpeg.mjs`), so the next render resumes from finished batches and never from half of one. What a stopped render left unfinished goes when the recording is next rendered |
| `.duct/` keeps two weeks of working files | Rendered batches, voice pieces and lined-up voices nobody used for two weeks are cleared when the same kind of job next runs. A folder that is never opened again keeps its last files until the person deletes `.duct/` |
| A style's music, sounds and cue clips are under `public/library/`, in no repository | A look needs only its background, which the helper carries, so `sky-card` renders in Duct as a look: framing, no music bed and no sounds. A format that uses the rest still needs the author's library. The helper still takes an asset folder (`--assets`) for a style that is not a look and refuses one whose files are missing; no built-in style needs it today |
| No background removal or blur in the helper | `removeBg` needs MediaPipe in Python, which the compiled file does not carry |
| The helper has no `align` yet | Cuts sit on the speech model's word timings, moved to the nearest quiet 10 ms. Forced alignment (Python and a 122 MB model) took Ep 0004 from about 75 audible problems to 21, so it is the next thing the helper needs |
| Through a proxy, `upload` is not held to the address it checked | The proxy looks the name up again, so TLS to the real name is what stops a stand-in there. A name that resolves to a private address here is still refused, but one this machine cannot look up at all answers `offline`, even when the proxy could reach it. A SOCKS proxy is passed over, as `fetch` passes it |
| `upload` cannot resume | The scheduler's address (Zernio's `/media/presign`, PostBridge's upload URL) is one presigned PUT, and a PUT that stops partway leaves nothing to continue from. A dropped connection or a 5xx sends the whole file again, three tries in all, 2 s and then 4 s apart; a 4xx is not retried. Resuming needs a scheduler that hands out a multipart or resumable session; Zernio documents only the single PUT |
| No test calls the real speech model | It is faked at `fetch`. The request shape is the one that transcribed Ep 0003 and Ep 0004, but a change at OpenRouter would show up in use first |
| `formats/tech-demo.mjs` renders cue clips by running `npm --prefix hyperframes` | That project did not move. The format builds an edit, but its animated cues do not render yet |
