# Where each word really starts and stops

**Author:** Shirish Kadam · **Updated:** 2026-12-31

**The desktop app listens to a recording a second time, with its words in
hand, and moves every word onto its real start and end.** A cut then lands
in the quiet between two words, not on one (#966).

A transcript only roughly knows when a word ends. Only times change here: no
word is added, removed, reordered or respelled.

## It rides on the transcript set-up

```
set up ──▶ transcript model ──▶ brings the word-edges model (one bar)
a run  ──▶ words for every piece ──▶ each piece placed ──▶ saved
```

- **One set-up.** The shell starts the second download when the first is
  whole, and marks its row `chained`. The page shows both as one.
- **Set up before 0.13.0.** Transcripts work, and the page offers the second
  model by itself, as one more download.
- **Any transcript.** Words heard here or by a key are placed the same way.
- **All or nothing.** If one piece cannot be placed, every word keeps the
  time its transcript gave it. The run never fails for it.
- **Only times change.** Which piece keeps a word is still decided by the
  transcript's own times, so placing never adds, drops or doubles a word.
- **One model in memory.** Loading either lets the other go.

## Another language is left alone

The model was taught English and nobody tells the shell which language a
voice is in. So it judges by how sure it was of the middle word:

| Voice | Middle word's score | What happens |
|---|---|---|
| Two real English takes | 0.97 | Placed |
| The system voice, English | 0.99 | Placed |
| The system voice, Spanish | 0.57 | Left as the transcript had it |
| Words in another script | None to score | Left as the transcript had it |

The line is 0.8. No real voice has been tried near it: an accent or a poor
microphone may land closer than these did.

## Where the code is

| Part | File |
|---|---|
| The model's row, and that the transcript model brings it | `desktop/src-tauri/src/local_models/manifest.rs` |
| The second download starting by itself | `download.rs`, same folder |
| Placing words, and the rule for another language | `align.rs` |
| The job that runs it, one model in memory | `speech.rs` |
| The page's run and its second pass | `app/src/lib/editorSpeech.js` |
| The set-up as one row, and the offer of the missing part | `app/src/lib/localModels.js` |

`align.rs` is the edit engine's Python aligner in Rust. Its tests hold it to
values that script printed (`align/golden.py` makes them).

## Not proven yet

- **In a real window.** The shell's job and the page's run are each tested.
  Nobody has pressed the button in the app yet.
- **A voice that is not ours.** Other microphones, accents and unscripted
  speech.
- **Languages other than English and Spanish.**
- **Whether fewer cuts are heard.** `aligned` on the transcript event counts
  how often words were placed. It does not say the cuts sound better.

## Measured

The word-edge step against the Python aligner, a release build, 2026-12-30:

| Recording | Words | On the same millisecond | Time | Most memory |
|---|---|---|---|---|
| 8 minutes | 1,242 | 1,242 | 20 s | 1.3 GB |
| 27 minutes | 4,312 | 4,312 | 67 s | 1.5 GB |

The whole set-up with the real files, a debug build, 2026-12-31:

| What | Result |
|---|---|
| Both downloads from one press, 1.04 GB | 19 s, every hash matched, the second started by itself |
| One five-minute piece, 870 words, placed | 10 to 14 s, 22 to 30 times real time |
| Most memory while placing | 1.43 GB |
