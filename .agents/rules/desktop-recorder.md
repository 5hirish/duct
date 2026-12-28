---
trigger: glob
globs: desktop/src-tauri/src/recorder/**, app/src/lib/recorder.js
paths:
  - "desktop/src-tauri/src/recorder/**"
  - "app/src/lib/recorder.js"
---

# Desktop: Duct's own recorder

`desktop/src-tauri/src/recorder/` (`capabilities.recorder`, #701) records a
screen, a window or an app into an attached folder, with the person's voice
and camera as files of their own, on a Mac with macOS 15 or later (`mac.rs`,
`mic.rs`, `camera.rs`). Every other platform compiles a stand-in that answers
"failed" (`other.rs`), so the capability files never differ. What the page
can never make it do is in `desktop/src-tauri/src/recorder/mod.rs`; the plan
and its slices are in `docs/engineering/2026-12-09-shell-recorder-plan.md`.
The rest, each tested in the module:

- **The picker is also the permission.** `recorder_pick` opens Apple's own
  picker and the page gets an id, used once, stale after ten minutes
  (`Picks`, `PICK_LIFETIME`). This module never lists windows itself, so Duct
  asks for no Screen Recording grant.
- **The page reads words it has sentences for**: the phases and codes in
  `mod.rs` are `RecordPhase` and `RecordCode` in `app/src/lib/recorder.js`.
  Change both together.
- **The bar** (`recorder/bar.html`) is one document with no subresources,
  compiled in and served under the `duct-recorder` scheme, so a dev build's
  bar does not wait on the dev server. It counts down first (`COUNTDOWN`),
  and Stop then calls the start off: nothing is kept and the pick is still
  good. Its words are in the page, in the app's six languages, picked by the
  Mac's own: never fetch a catalogue for it.
- **The bar can call no command: it asks by going to an address.** The
  window's guard turns each into the one thing it means and refuses the
  navigation (`bar_navigation`): stop, start again, discard, mark this
  moment, mute the mic, pause, resume, switch the computer's sound or the
  camera, be this size, be dragged. The page
  sends them one at a time (`go`): a page that goes to two addresses in one
  breath is taken to the second alone. A new button is a new address with its own case in
  `the_bar_goes_to_its_page_and_what_it_may_ask_for_and_nowhere_else`; the
  page makes addresses in one place (`go`), which
  `every_address_the_bar_goes_to_is_one_the_guard_knows` holds.
- **The bar is one window that changes shape** (`island.rs`): the menu is the
  bar getting taller, shrinking is the same window getting small, each with a
  spring stepped in Rust. The page only says how big it wants to be; never
  open a second window for a menu or a tooltip. It is dragged from Rust too,
  since dragging from a page takes a command, and where it was left is kept
  beside Duct's settings.
- **Start again and Discard put the take in the Trash** (`to_trash`), and the
  bar asks before either. Starting again keeps the pick and the tracks, makes
  new files and counts down again; to the page it is one recording that goes
  on.
- **A mark changes nothing in the recording.** It is a moment written in the
  take file (`marks`, `marks_in_video`) for the editor to show; two presses
  inside a second are one (`marks_another`), and the bar's page is told the
  count so a press that was heard is seen, shrunk or not.
- **Switched off means written nowhere**, for the mic, a pause, the
  computer's sound and the camera alike, and a take written in several files
  is joined when it stops. How each is done and why is in
  `.agents/rules/desktop-recorder-files.md`, which loads with `mac.rs`,
  `join.rs` and `camera.rs`. Read it before touching what a take writes.
- **The keys** (`keys` in `mac.rs`, `BAR_KEYS`) are held only while a
  recording runs, and while they are, those letters do not reach the app
  being shown: add one only for something a person does mid-take. Each is
  listed in the bar and named to the page by `recorder_access`, so the set-up
  screen lists what this shell answers to (`RecordKey` in
  `app/src/lib/recorder.js`; three tests hold the lists together).
- **To see the bar, run its try-out**, since a test cannot open a window:
  `cargo run --example bar` (press things), `-- shots` (photographs of every
  shape, in `target/bar-shots`), `-- take` (a real take of the screen through
  Start again, Discard, marks, two pauses and Stop, with the take file
  printed; `-- take voice` also mutes the mic in the middle, `sound`
  switches the computer's sound and `camera` the camera, off across a pause).
  Run `shots` and `take` after changing the bar.
- **The bar is never in the picture, by how its window is shared**
  (`content_protected`, AppKit's `NSWindowSharingNone`), not by leaving it out
  of the filter: naming a window to a filter means listing windows, which
  needs the Screen Recording grant the picker spares the person. Every start
  asks the window how it is shared and refuses to record when the answer is
  not "with nobody" (`in_no_picture`). **Any window the recorder opens goes
  through the same check**: a menu or a tooltip in a window of its own is in
  the video otherwise. `the_real_bar` holds the other half, that such a window
  reaches no frame, on the screen and when Duct itself is what is recorded.
- **macOS has a Stop of its own**, in the menu bar. Pressed there, the take is
  saved like any other (`stopped_by_the_person`); every other ending nobody
  asked for is still told as the source going away.

## A take

The video and the files beside it, named alike: the voice (`.voice.mp4`, the
mic alone, on a second stream because Apple's writer would mix it into the
video's sound; `.voice-2.mp4` and on after each mute, listed in order under
the first as `then`), the camera (`.camera.mov`, picture only) and the take file
(`.take.json`, `take_notes`), which holds how far apart they began, where
each click landed, in the video's own pixels (`clicks_in_video`), the
moments the person marked (`marks_in_video`), where the take was paused
(`pauses`: where two stretches of the whole video meet) and the stretches
the computer's sound was off for (`soundOff`); under the camera, the
stretches it was switched off for (`off`). While a take that was paused or
had its sound or camera switched records, its later files are beside it
(`.part-2.mp4`, `.camera.part-2.mov`); they are gone once it is saved. The camera
begins first, during the countdown, so its `startsAfterMs` is negative. The
render helper reads the take file (`engine/lib/take.mjs`), so the page only
ever names the video.

- **A voice or a camera needs a device macOS has allowed and this Mac lists**,
  or the start is refused; one lost mid-take ends the take as failed, never as
  one without it.
- **The meter** (`recorder_level`) opens the mic on the first ask and closes it
  when the page stops asking.
- **`Info.plist` holds the sentences macOS shows when it asks**; without them
  macOS ends the app.
- **Never stop a camera while the main thread waits for it.** Apple's camera
  writer ends its file on the main thread, so a blocked main thread leaves the
  camera on. Stops run off it, and the quit keeps the run loop turning
  (`settle`). A test run blocks the main thread too, so no test records from a
  camera: try that in the running app.

## Clicks

`clicks.rs` is a listen-only event tap whose mask is the three mouse-downs and
nothing else: **never add a keyboard event to it**. The clicks screen promises
a person their typing never reaches Duct, and
`the_tap_hears_mouse_presses_and_never_the_keyboard` holds it. The tap runs
only during a take, only where Input Monitoring is on (without it a tap is
made and hears nothing), and a click on the bar is left out: the bar moves
and changes size, so each click is held against where the bar was then
(`island::trail`).

## Testing and the macOS minimum

Pull requests that touch the module build and test it on a Mac
(`.github/workflows/desktop-mac-check.yml`), but a runner has no screen or mic.
After touching it, also run the ten ignored tests (`the_real_screen`,
`the_real_voice`, `the_real_mute`, `the_real_pause`, `the_real_sound_switch`,
`the_real_mic`, `the_real_talking`, `the_real_clicks`, `the_real_bar`,
`the_real_trash`, each with `-- --ignored`) to record the real screen, hear
the real mic, mute it and see that neither file holds the mute, pause and see
that the parts join into one video as long as both, switch the computer's
sound and hear a tone only while it was on (plays one, needs ffmpeg), tell
a voice from a quiet room (it speaks aloud), click, look for a window shared like the bar in what was recorded, and put a
file in the Trash. They need Screen Recording and the
microphone allowed for whatever runs them.

The capture crate's Swift bridge is built for macOS 13, and the app links it
on every Mac, which is why `minimumSystemVersion` went from 12.0 to 13.0 with
it (0.10.0). Do not lower it while that crate is linked.
