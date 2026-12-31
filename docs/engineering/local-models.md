# Models that run on this computer

**Author:** Shirish Kadam · **Updated:** 2026-12-31

The desktop app can turn a recording's voice into words on the person's own
Mac: no key, no cost, and the recording never leaves the computer. This is
the shell's half of #935.

| Step | Runs in | The page sends |
|---|---|---|
| Download a model | The shell, from Hugging Face | A model id |
| Cut the voice into pieces | The editor's helper | A folder grant and a path |
| Turn one piece into words | The shell's own process | A grant, a path, a model id |

## At a glance

- **Apple silicon Macs on macOS 13.4 or later, for now.** Everywhere else
  the same commands answer "unsupported". The page reads the `localModels` flag.
- **The page names a model, never an address.** What is fetched, and its
  hashes, are fixed in the app.
- **The page asks, it is never told.**
- **A recording goes online only if she says so.** If this Mac cannot finish,
  or cannot say what it holds, the run stops. A switch on Your AI allows a
  key to finish it; it starts off. "Busy" is another recording's turn, never
  a reason to go online. The chat follows the same choice: it will not send
  a recording's sound to a key while she makes transcripts here.
- **Setting it up is choosing it.** From the press, a recording waits for
  this Mac. It is never sent to a key she happens to have, not while the
  download runs and not after an update that needs the files again.
- **It is set up where she is.** The editor's card, its New video dialog and
  Your AI all start the download in place and show it running.
- **The sound stays; the words do not.** The transcript is saved to the Duct
  account like any other, so the screen promises only the recording.
- **Five minutes of voice takes six seconds** on an M6, and 2.2 GB of memory.

## Seven commands

| Command | Does |
|---|---|
| `local_models` | Says what this computer is, and each model's state and needs |
| `local_model_get` | Starts a download, or resumes one that stopped |
| `local_model_cancel` | Stops it and keeps what arrived |
| `local_model_remove` | Deletes the model, unless it is transcribing |
| `local_speech_start` | Transcribes one MP3 piece in a granted folder |
| `local_speech_job` | Gives progress, then words with start and end times |
| `local_speech_cancel` | Stops at once, also while the voice is decoded or the model loads |

Answers and error words: `desktop/src-tauri/src/local_models/`.

## A model is trusted only after its hash matched

Models live in the app's data folder, one folder per model and version. A
file keeps a `.part` ending until its size and SHA-256 match, and a `ready`
file marks the whole model. A file that is already there under its name is
hashed again before the model is marked ready.

A folder the person attached cannot reach the data folder, even when it is a
parent of it: the grant guard refuses any path that resolves inside.

## A download says why it stopped

| The page hears | When | What the shell did first |
|---|---|---|
| `offline` | No connection, or a stall | Went on by itself three times, after 1, 4 and 15 seconds |
| `unavailable` | The host answered and will not serve the file | Nothing for a 4xx; three tries for a 5xx or 429 |
| `no_space` | The disk is full | Nothing |
| `checksum` | A file arrived and was not the one named | Deleted it |
| `failed` | Any other file error | Nothing |

What arrived is kept, so the next try goes on from there.

## A word ends when its sound does

The engine times a word's end at the next word's start, so a pause looked
like part of the word before it. The shell now ends a word 0.4 seconds after
its last sound begins, or at the next word, whichever is first. A real pause
shows as one, which the cut finder needs to take a habit word out cleanly.
The 0.4 is a rule of thumb, not measured on a real voice.

A word belongs to the 20-second window it starts in, so one before a long
pause is kept once.

## Exact word edges are built, not switched on

The transcript's times are close, not exact: a cut on one can clip a
syllable. A second model listens to the voice with the words in hand and
puts each word where its sound is. The shell has that step
(`local_models/align.rs`), ported from the edit engine's Python aligner and
held to it by values that aligner printed (`align/golden.py` makes them).

Nothing calls it yet, and no model for it is in the manifest (#966).

## Each model says how much memory it needs

The download's size does not say: this model is 0.66 GB to fetch and 2.2 GB
to run. `memoryBytes` is measured, and the page sets it against the
computer's memory.

## Adding a model

1. Add it to the manifest: id, job, engine, the pinned commit, each file's
   size and SHA-256, and the memory it was measured to need.
2. Teach the engine file its engine, if new.
3. Add what a person is told about it to the backend's local models.
4. Bump the shell's version: a model arrives with a release.

## Not proven yet

- **Other computers.** Intel Macs, Windows and Linux do not build the engine.
- **A signed release.** Nothing new needs signing, but no notarized build
  has run it.
- **macOS 13.0 to 13.3.** No model is offered there (the engine needs
  13.4). Whether the app still opens there is untested.
- **An 8 GB Mac, and a real person's voice.**

## Measured

On an M6 with 32 GB, a debug build, 2026-12-25:

| What | Result |
|---|---|
| Download, 0.66 GB, stopped once then resumed | 12.6 s, every hash matched |
| 5 minutes of voice, model in memory | 5.6 s, 53 times real time |
| Most memory: model loaded, then transcribing | 1.4 GB, then 2.2 GB |
| "Um" and "uh" said by the system voice | 4 of 4 kept |
| App binary | 15.7 MB, now 39.5 MB |

The word-edge step against the Python aligner, a release build, 2026-12-30:

| Recording | Words | On the same millisecond | Time | Most memory |
|---|---|---|---|---|
| 8 minutes | 1,242 | 1,242 | 20 s | 1.3 GB |
| 27 minutes | 4,312 | 4,312 | 67 s | 1.5 GB |
