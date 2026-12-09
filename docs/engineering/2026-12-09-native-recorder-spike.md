# Duct's own recorder: five answers from a real Mac before the shell records

**Author:** Shirish Kadam, Claude · **Date:** 2026-12-09

The record screens for #701 are built against a stand-in (#722). Before the
desktop app's recorder is written, this spike answers five questions on a
real Mac. Two of the answers can change those screens, so they come first.

| # | Question | What the answer decides | Answer |
|---|---|---|---|
| 1 | Does our own source grid bring macOS 15's repeat "allow to continue" alert, and does Apple's picker record without the Screen Recording grant? | Keep the thumbnail grid in set-up, or swap it for one **Choose what to share** button that opens Apple's picker. Also whether the permission step still leads with Screen Recording | |
| 2 | With computer sound and the mic both on, does the file hold them as two audio tracks or one mix? | The saved dialog says "each on its own track". The cut needs the voice apart for loudness and fillers; one mix means the mic needs its own writer | |
| 3 | Does a click track need a permission, and does typing? | Whether the **Clicks and typing** row stays on the permission step, and what it asks for | |
| 4 | Can the camera be its own file through ffmpeg, which the helper already ships, and how far apart do the two files start? | Whether the shell needs camera code of its own at all | |
| 5 | Do the clicks land where the video shows them? | Zooms at clicks are only as good as this. Over two frames off needs a fix before the Zooms tab | |

**At a glance**

- The tool is `desktop/spikes/recorder`: a small command-line program, Mac
  only, never shipped and never merged. It records with ScreenCaptureKit, the
  same Apple framework the app will use.
- Everything it makes stays in its `out/` folder.
- macOS will ask permission for **the terminal**, not for Duct. The prompts'
  wording differs; whether they appear does not.
- About an hour, most of it clicking through System Settings.

## Before you start

macOS 15 or later, Xcode (the framework bridge is built with Swift), Rust,
and ffmpeg (`brew install ffmpeg`). Run everything from
`desktop/spikes/recorder`. The first `cargo run` takes a few minutes.

## Run it in this order

1. **List the microphones**: `cargo run -- mics`. The one marked `*` is the
   default.
2. **Q1, Apple's picker first.** Turn Screen Recording off for your terminal
   in System Settings, Privacy & Security, or run
   `tccutil reset ScreenCapture com.apple.Terminal` (another terminal app has
   its own id). Then `cargo run -- pick`, choose a window, and let it record
   five seconds. Write down: did it record with the grant off, and did any
   alert appear?
3. **Q1, our own grid.** `cargo run -- sources`. macOS asks for Screen
   Recording: allow it, restart the terminal, run it again. Write down every
   alert's exact wording, and the thumbnail times it prints.
4. **Q2, the tracks.** `cargo run -- record --seconds 10`. Talk, and play a
   video with sound. Then run the `ffprobe` line it prints and copy the
   output: one `audio` row or two?
5. **Q3, clicks.** Reset Input Monitoring:
   `tccutil reset ListenEvent com.apple.Terminal`. Run `cargo run -- clicks`,
   then `cargo run -- clicks --keys`. Write down which one was refused.
6. **Q4, the camera.** Find the camera's number with
   `ffmpeg -f avfoundation -list_devices true -i ""`. Start
   `ffmpeg -f avfoundation -framerate 30 -i "0:none" out/camera.mov` in a
   second terminal, then `cargo run -- record`, and clap once in view of the
   camera. The clap's peak in `out/take.mp4` and the hands meeting in
   `out/camera.mov` give the offset.
7. **Q5, where clicks land.** Run `record` again and click three things you
   can see. Open `out/take.mp4` in QuickTime at each `t` in
   `out/take.clicks.json`: the pointer should be pressing the thing. Write
   down the worst gap in frames (one frame is 33 ms).

## Done means every row has an answer and a decision

Fill the **Answer** column, then add one line under each with what changes
(the set-up screen, the permission step, the saved dialog's sentence, the
shell's camera code). Then #701 gets the decisions, and the shell's recorder
is planned from this page.

## Not in this spike

- **The stop bar, and keeping Duct's own windows out of the take.** Both are
  decided when the shell code is written.
- **Prompts that name Duct.** That needs a bundled build. One check at the
  end, with the dev bundle, is enough.
- **Windows and Linux** keep using any recorder; the helper reads the file.
