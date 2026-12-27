# Models that run on this computer

**Author:** Shirish Kadam · **Updated:** 2026-12-27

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
  key to finish it; it starts off.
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
| `local_speech_cancel` | Stops before the next 20 seconds of voice |

Answers and error words: `desktop/src-tauri/src/local_models/`.

## A model is trusted only after its hash matched

Models live in the app's data folder, one folder per model and version. A
file keeps a `.part` ending until its size and SHA-256 match, and a `ready`
file marks the whole model.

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
