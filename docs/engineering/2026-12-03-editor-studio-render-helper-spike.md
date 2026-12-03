# Editor Studio's render helper: one binary, no PyTorch, about 200 MB on first use

**Author:** Shirish Kadam, Claude · **Date:** 2026-12-03

Editor Studio (#599) renders on the person's computer through a helper the
desktop app downloads on first use. This spike measured whether the Ship with
AI edit engine can be that helper unchanged, and whether its forced aligner,
which today needs PyTorch, can come along.

| Part | Today | In the helper | Same output? | Download, compressed |
|---|---|---|---|---|
| Edit engine (cut, timeline, render) | Node and a checkout | One Bun binary per platform | Yes: identical timeline and decoded frames | 38–52 MB |
| Aligner runtime | PyTorch 2.8, 690 MB installed | ONNX Runtime, a 30–45 MB library | Yes: identical emissions | about 17 MB |
| Aligner model | 361 MB of weights | 117 MB (int8 on the transformer only) | 2,287 of 2,300 words exact, 12 off by one frame | 98 MB |
| ffmpeg | System install | Per-platform build | Not tested | about 25–35 MB (not measured) |

**At a glance**

- **The engine compiles as it is** and renders the same video, bit for bit,
  on the engine's own test fixture. Two small engine changes are needed for
  styles to load inside the binary.
- **Forced alignment works without PyTorch.** The model runs in ONNX Runtime
  and the alignment step is ported to numpy. Both are exact against torch
  over an 18.5-minute take.
- **The first download is about 180–210 MB**, not #599's 100–170 MB
  estimate, because that estimate had no aligner. The model is half of it.
- **Three things are still open**: the engine's licence, loading the ONNX
  library on macOS, and the alignment's memory on long recordings.

## The engine compiles to one binary and renders the same video

`bun build --compile` turns the engine's command line into one file per
platform. The macOS arm64 file is 85 MB (38 MB compressed); Windows is 109 MB
(52 MB). Almost all of that is Bun's runtime.

The engine's integration fixture went through `node` and through the binary:
the same `timeline.otio` byte for byte, and the same decoded video (md5 of
every frame). With a style (`--style sky-card`) both failed, for packaging
reasons only:

- **Styles are found next to the source file**, which inside a compiled
  binary is Bun's virtual file system. Fix: import the style files, so they
  are inside the binary.
- **A style's music, sounds and backgrounds are paths from the repository
  root.** Fix: give the engine an asset folder, downloaded beside the helper.

## Alignment runs without PyTorch, word for word

The aligner places each transcript word on its real sound (#599: about 75
audible problems at the joins before alignment, 21 after). Only two of its
steps use torch, and both were replaced:

1. **The model**, exported once to ONNX. Under Bun with ONNX Runtime its
   output matches Python's exactly (no difference in any of 55,397 frames).
2. **The alignment itself**, a short dynamic program, rewritten in numpy. It
   gives the same path as torchaudio's on every frame tested.

On 18.5 minutes of read speech, every one of the 2,300 words landed on the
same millisecond as with torch. Speed was the same: 65 s with torch, 60 s
with ONNX, on four cores.

> **Why now:** torchaudio removes this alignment function in version 2.9.
> The engine pins 2.8, so it keeps working, but the pin is a dead end.

## Quantizing only the transformer halves the model and keeps the cuts

| Model | Size, compressed | Words more than 20 ms off | More than 100 ms off |
|---|---|---|---|
| Full precision | 219 MB | 0 of 2,300 | 0 |
| int8, every layer | 57 MB | 647 | 335 |
| **int8, transformer only** | **98 MB** | **13** | **1** |

Quantizing every layer breaks the alignment. Quantizing only the
transformer's matrix multiplications keeps it: 12 words move by one 20 ms
frame, at the join with the next word, which the cut step moves to the
quietest point anyway.

The one large difference is a point for int8. Torch scored that "the" just
under the aligner's confidence cut-off and put it back on the transcript's
time, which is before the word it follows. int8 scored it just over and
placed it after "in", where it is. Words near the cut-off can go either way.

## What is left before phase 1 builds on it

| Open item | Why it matters | Next step |
|---|---|---|
| **The engine has no licence** | It lives in a private repository with none; #599 promises an open-source engine in an MIT app | The maintainer picks a licence and where the helper's code lives |
| **macOS library loading** | Bun embeds the small binding, not the 45 MB library beside it. Linux and Windows find a library next to the program; a notarized macOS helper ignores the usual override | Test on a Mac: load the library by full path before the binding, or ship it in the app bundle |
| **Alignment memory grows with length** | The alignment keeps one byte per frame and letter: 1.4 GB at 18.5 minutes, about 15 GB at an hour | Align span by span between confident words, as other aligners do, and test against this comparison |
| **ffmpeg's licence and size** | #599's open question; this spike did not measure a current build | Measure an LGPL build that uses each platform's own video encoder |
| **Speed on marketers' laptops** | Every number here is from a four-core Linux container | `editor_render_completed` by machine class in the beta, as #599 plans |

## How it was measured

- **Engine:** the engine's own fixture (a synthetic recording with a cut,
  a speed-up, a zoom, a webcam circle and ducked music), unstyled and with
  `sky-card`.
- **Aligner:** 146 LibriSpeech utterances (CC BY 4.0) joined into one
  18.5-minute take with pauses of 0.3 to 2.5 s. Its transcript had word
  times smeared by up to 0.5 s, like a drifting speech-to-text model. The
  reference is the engine's `align.py`, unchanged, which put every word
  inside its true utterance.
- **What this does not cover:** real recordings with fillers and room noise
  (Ep 0004's audio was not reachable from the spike), WebKit or WebView2,
  and any laptop.

Related: [#599](https://github.com/5hirish/duct/issues/599) (Editor Studio),
[#603](https://github.com/5hirish/duct/issues/603) (folders on the person's
computer), [#604](https://github.com/5hirish/duct/issues/604) (live preview).
