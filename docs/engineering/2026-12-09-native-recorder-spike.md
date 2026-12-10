# Duct's own recorder: five answers from a real Mac before the shell records

**Author:** Shirish Kadam, Claude · **Date:** 2026-12-09

The record screens for #701 are built against a stand-in (#722). Before the
desktop app's recorder is written, this spike answered five questions on a
real Mac (MacBook Pro, macOS 27.2). **Two answers change the screens: Apple's
picker replaces our source grid, and the voice needs its own file.**

| # | Question | Answer | What it changes |
|---|---|---|---|
| 1 | Our own source grid, or Apple's picker? | **Apple's picker.** It recorded picture and computer sound with no Screen Recording grant and no alert | Set-up swaps the thumbnail grid for one **Choose what to share** button. The permission step drops Screen Recording |
| 2 | Computer sound and mic: two tracks or one mix? | **One mix.** One audio track, the voice inside it | "Each on its own track" is not true yet. The shell writes the mic to its own file |
| 3 | Does a click track need a permission, and does typing? | **Yes, Input Monitoring, for both.** With it: 34 of 34 clicks and keys heard. Without: none | The **Clicks and typing** row stays. macOS asks for a restart of Duct after the switch |
| 4 | Can the camera be its own file through ffmpeg? | **Yes**, but the two files start seconds apart | No camera code in the shell. The helper lines the files up each take |
| 5 | Do clicks land where the video shows them? | **Yes, 2 ms off,** timed from the file's own start | The Zooms tab can be built on this click track |

## What each answer means for the build

**Q1: one button, no Screen Recording step**

- The picker is Apple's own window, so macOS treats the choice as the
  permission. Our own grid first sent the person to System Settings.
- Say it on the screen: a picked window carries only its own app's sound; a
  picked screen carries all of it.

**Q2: the voice needs its own file**

- Apple's writer mixes computer sound and the mic into one track, even in a
  mic-only take.
- So the mic goes through a second, tiny stream of the same pick into its own
  file. Tested the same evening: it works with Apple's writer alone.
- The two files started 74 ms apart, known from their start signals.

**Q3: Input Monitoring, then a restart**

- macOS prompted on its own the first time the app listened. The switch is in
  System Settings.
- After the switch macOS says the app "will not be able to monitor input from
  your keyboard until it is quit", and offers **Quit & Reopen**. Offer this
  row before a take, never during one.
- Not tested: whether the grant works without that restart. Every run here
  took Quit & Reopen.
- The app checks the grant itself. Without it the listener opens fine, hears
  nothing and reports no error.

**Q4: ffmpeg records the camera, and the gap is measured each take**

- The camera took 4.5 s to deliver its first frame. Launched 3.2 s before the
  take, its file still began 1.3 s after it.
- Both files carry the same voice, which gives the helper a way to line them
  up. That step is not built yet.
- A countdown before the take covers the camera waking up.

**Q5: time clicks from the file's start, not from the request**

- A pointer jump, stamped like a click, showed in the next frame, 2 ms later.
- The file began 23 to 683 ms after capture was asked to start. Timed from
  the ask, clicks land up to 20 frames late.

## Found on the way

- **The shell's build needs one extra line.** The capture crate sets the Swift
  runtime path for itself only; the app binary fails at launch without
  `-rpath /usr/lib/swift` in its own `build.rs`.
- **Duct's Info.plist needs two usage strings**, for the microphone and the
  camera. ffmpeg, started by the app, asks in the app's name.
- **A rebuilt dev app loses its grants.** Each unsigned rebuild is a new app to
  macOS. Dev builds need a stable signing identity, or a re-grant every build.
- **Two crates ship the same Swift bridge.** The linker warns about duplicate
  symbols, keeps one copy, and the binary works. Pin the version.
- **File size:** about 27 MB a minute for a still screen at full Retina size
  (3,024 × 1,964), up to 240 MB when the screen is busy. The camera at 720p is
  about 14 MB a minute.
- **Typing never reaches the track on the lock screen**, even with the grant.

## Limits of this spike

- **macOS 15's monthly "allow to continue" alert never showed.** It cannot be
  triggered on demand, and the picker makes it moot.
- **One machine, one macOS version** (the picker needs 14, the writer 15).
- **The stop bar, and keeping Duct's own windows out of the take,** are
  decided when the shell code is written.

## Run it again

The tool is on the branch `chore/recorder-spike`, never merged. From its
`desktop/spikes/recorder`, with Xcode, Rust and ffmpeg.
Everything it makes stays in `out/`.

- `cargo run -- <command>` uses the terminal's permissions.
- `./bundle.sh run <command>` runs the spike as its own small app, **Recorder
  Spike**, so macOS asks in that app's name, the way it will for Duct.
- `./bundle.sh forget` takes every grant back.

| Question | Command |
|---|---|
| 1 | `./bundle.sh run pick`, then `./bundle.sh run sources` |
| 2 | `cargo run -- record --no-sound`, then `cargo run -- record --split-mic --mark-at 3` |
| 3 | `./bundle.sh run clicks --keys`, beside `cargo run -- clicks --keys` |
| 4 | `cargo run -- camera` |
| 5 | `cargo run -- record --mark-at 3` |
