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

## What went wrong, and the rule it left

| Symptom | Cause | Rule |
|---|---|---|
| Fragments like "'tually" at joins | The ASR's word times drift 0.2–0.8 s | Align before cutting (wav2vec 2.0; under a minute per 18 min of speech on four cores) |
| An "um" survives every pass | The ASR never transcribed it, so it has no index | Remove it with a `trims` span in source seconds; its edges snap to silence |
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
