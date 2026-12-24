# Cutting from the transcript

The agent cuts by words, not by eye: it marks which words go, and `cut` turns that into clean joins. Ep 0004 needed five listening passes to get the voice clean; the lessons are below. Back to the [engine README](../README.md).

## The loop

```
transcribe ─▶ align ─▶ cuts.json ─▶ cut ─▶ listen to the cut ─▶ fix ─┐
                          ▲                                            │
                          └────────────────────────────────────────────┘
                                          until a strict listen finds nothing
```

1. **Align first.** `align` rewrites only the word times, so word indices stay valid.
2. **Write `cuts.json`.** Each cut is a word range with a reason and the words it expects (`text`). A stale index fails instead of cutting the wrong words.
3. **Run `cut`.** It removes fillers, trims head and tail, moves each join to the quietest 10 ms and shortens long silences. It writes `edit.json`, `cut.md` and `chapters.txt`, or nothing if anything fails to validate.
4. **Listen.** Re-transcribe the cut, listen to it, and scan for voiced sound no kept word covers. Fix and repeat.

The schema is in the header of `lib/cut.mjs`.

Duct's helper does one thing more than step 3: a silence of five seconds or more is a wait (a page loading, an agent answering), not a pause. It stays in, four to sixteen times as fast, with no sound and a fast-forward mark, so the viewer sees the wait happen instead of a jump (`WAITS` in `lib/cut.mjs`). The command line leaves it to you, as Ep 0004's format did.

## Pacing: a long video keeps its pauses

A Short wants every pause gone. A long video cut that way sounds chopped: two went out with every pause flattened to a third of a second and one join in five with no silence in it, and a viewer said so. So Duct's helper paces every cut that does not ask to be tight (`lib/pacing.mjs`).

| What a paced cut does | Why |
|---|---|
| Leaves the pause after a sentence longer than one inside a sentence | That pause is the beat between two thoughts; the other is a search for a word |
| Gives a join the take's own silence: what sits beside it, then a slice of a pause from the removed stretch | A retake cut with no air sounds like a skipped record |
| Leaves a habit word in when there is no silence to join on | Cut out of running speech it leaves a scar |
| Ignores a click of 30 ms or less inside a pause | Counted as speech, it splits one pause into two that are never shortened |
| Places each cut edge in the last silence before the removed word, or at the dip where two words meet | A word's times sit a little inside its sound |

No request key asks for it. A cut list says how hard to cut with the `gaps` it always had, and a list whose pauses may not reach half a second is cut tight, as before: in Duct that is Heavy, and Light and Medium are paced. The command line still cuts with one flat rule.

Not here yet, and in the channel's own cut step: a beat written down by hand, a shorter video from spans of a longer take, and the checks that refuse a cut. Those checks lean on an aligner's score for each word, which the helper does not have.

## What went wrong, and the rule it left

| Symptom | Cause | Rule |
|---|---|---|
| Fragments like "'tually" at joins | The ASR's word times drift 0.2–0.8 s | Align before cutting (wav2vec 2.0; under a minute per 18 min of speech on four cores) |
| An "um" survives every pass | The ASR never transcribed it, so it has no index | Remove it with a `trims` span in source seconds; its edges snap to silence |
| Cuts feel abrupt, the beats are gone | A Short's pacing on a long video: every pause became 0.35 s, a join every 2 to 3 s | Pace anything that is not a Short (above) |
| A long hole with a click in it, at a beat | A lip smack counted as speech and split one pause into two | Clicks of 30 ms or less are not speech |
| A clipped "it" or "you" | A single tic cut out of a tight phrase | Cut tics only where a pause surrounds them; keep the rest |
| A 350 GB WAV | An open-ended `apad` after `amix` never ends in ffmpeg 9 | Every `apad` states its length; audio outputs carry `-t` |

## Setup

Alignment needs no PyTorch: ONNX Runtime and numpy in the repo's `.venv` (about 160 MB).

```bash
uv pip install --python .venv/bin/python -r engine/align/requirements.txt
```

The first `align` downloads the model once (378 MB, a pinned and checksummed ONNX export of
wav2vec 2.0 base) into `.cache/aligner/`. Pick the precision per run:

| `--precision` | On disk | Result |
|---|---|---|
| `compressed` (default) | 122 MB | Within one 20 ms frame of full precision on 2,287 of 2,300 words, none more than 100 ms off |
| `full` | 378 MB | The same word times as the torch aligner it replaced, on all 2,300 words |

Measured on four cores:

| Take | `compressed` | `full` |
|---|---|---|
| 18.5 minutes | 48 s, 0.9 GB of memory | 67 s, 1.2 GB |
| 60 minutes | 149 s, 1.1 GB | 206 s, 1.5 GB |

For `compressed` the download is quantized locally and then deleted. `ALIGN_PYTHON` picks another Python,
`--model-dir` or `ALIGN_MODEL_DIR` another model folder, and `ALIGN_MODEL_URL` a mirror of the same file.

Each word is searched for within 10 s of its transcript time, which is what keeps an hour-long take in
about a gigabyte (searching the whole file would need about 15 GB). When a word turns out to sit near the edge of
that window the aligner says so, doubles the window and runs again, so badly timed transcripts still
align; they only take longer.
