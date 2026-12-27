---
trigger: glob
globs: desktop/src-tauri/src/recorder/mac.rs, desktop/src-tauri/src/recorder/join.rs, desktop/src-tauri/src/recorder/camera.rs
paths:
  - "desktop/src-tauri/src/recorder/mac.rs"
  - "desktop/src-tauri/src/recorder/join.rs"
  - "desktop/src-tauri/src/recorder/camera.rs"
---

# Desktop recorder: what a take writes, and what it never does

One rule runs through the mic, a pause, the computer's sound and the camera:
**switched off means written nowhere.** Hiding a stretch in the edit would
leave on disk what the person switched off to keep out. So each switch ends a
file and begins another, and a take that ends up in several files is joined
into the one video and the one camera file the rest of Duct knows. The rest
of the recorder's rules are in `.agents/rules/desktop-recorder.md`.

- **Muted means written nowhere.** Muting stops the voice's stream, which
  ends its file, and unmuting starts a new stream with the next file (`mute`,
  `voice_part`, `open_voice`), so what was said meanwhile is in no file:
  silencing it in the edit would leave it on disk. The bar is told what was
  done after it is done, never before. Muted, the meter still reads the mic's
  level and nothing else, so the bar can say when somebody is talking into it
  (`Talking`, `show_level`): macOS goes on showing the mic in use, which is
  the price of that line. Paused, the meter lets the mic go.
  **A stream for each file, never one stream with files put on and taken
  off**: a writer put on a running stream waits for the stream's next picture,
  which cost half a second of speech after each unmute, and a still screen
  sends none. `the_real_mute` holds each file to the time the mic was on.
- **Paused means written nowhere, too.** Pausing ends every file being
  written and resuming begins new ones (`pause`, `resume`, `next_part`), a
  stream and a writer for each part, for mute's reason. What happened in the
  pause is in no file: cutting it in the edit would leave it on disk. Each
  part is begun the way a take is, the camera's file first, then the picture,
  then the voice, and ended the other way round, so a part never has voice or
  camera missing at its start. **Do not change that order**: a camera's file
  that began after its picture leaves the camera standing still until it
  does. The camera stays awake through a
  pause, with nothing of it written, because waking it takes seconds. The bar
  is told how the take stands after every press, so its button never waits
  on an answer that does not come; the question Start again and Discard ask
  holds the take still while it is answered.
- **A paused take is joined when it stops** (`Watch::whole`, `join.rs`), so
  the rest of Duct still gets one video and one camera file. Every picture
  is copied as it is into a new file and given its time on that file's one
  clock; the computer's sound is decoded and encoded once, as one track.
  **Never join by listing the parts as edits** (Apple's exporter, a
  composition): WebKit follows such a list and ffmpeg, which renders, drops
  the holes in it, so the screen sat 80 ms early after a pause and the
  camera slid further with each one. `join.rs` holds the measurements. The
  video's clock is the parts' own lengths (`Stretches`), each a few
  milliseconds longer where the next part needs it to start on the screen's
  beat (`in_step`: ffmpeg guesses the frame rate from it), and every time in
  the take file (clicks, marks, where each file of the voice begins) is put
  on it, so a moment in a pause is in no video. Parts go only once the whole
  is written and named; where they will not join, the first part is the
  video, the rest stay beside it, and the take is told as failed.
- **The computer's sound switched off is written nowhere, and the screen
  goes on in a new file** (`sound`, `go_on_with`). Apple's writer ends the
  video's file when a running capture is told to stop taking sound (tried 27
  Dec 2026), so the switch begins a stream and file with the sound or
  without, and ends the one before it once the new one has a picture: no
  gap, and the voice and the camera go on untouched. **A part is one stretch
  of the wall's clock in one or more files of the screen's** (`Part::then`);
  the join puts each where it began in its part (`in_step`), and a file
  with no sound track is silence. Only a take that records the sound has
  the switch. `the_real_sound_switch` holds it.
- **The camera switched off is let go, and its light goes out**
  (`camera_switch`, `camera_off`, `camera_on`). Off ends its file and drops
  the `Camera`: one kept awake is a light that says somebody is still
  watched. On wakes it again, which takes a camera's time, into a new file,
  so the bar's switch waits until the shell says it is on. A part has a
  camera's file for each time it was on in it (`Part::cameras`), each cut to
  when it began and ended; they are joined into the one camera file, whose
  picture stands still while it was off, and the take file lists those
  stretches (`camera.off`). **Whoever shows the camera hides it there**: the
  render (`cameraOff`, `hiddenDuring` in `engine/lib/`) and both players in
  the page (`cameraOffAt`). Wait for a file's ending to be told before the
  camera is dropped (`ENDS_OVER`), or nobody hears it. No test wakes a
  camera (`camera.rs` says why): `cargo run --example bar -- take camera`.
