# The desktop app's recorder: four slices, and it ships with the last

**Author:** Shirish Kadam, Claude · **Date:** 2026-12-09

The record screens are built (#722), and [a real Mac](2026-12-09-native-recorder-spike.md)
has answered what they rest on. This plans the part that records, in slices.

**Version 0.10.0 waits for the fourth**: until then Editor Studio opens only
the screen's video, so an edited take has no voice and no camera.

| Slice | A person can | Ships with |
|---|---|---|
| 1 | Pick a screen or window, record it with computer sound, stop, find the file | The stop bar, the stop shortcut, the file in the attached folder |
| 2 | Add their voice and their clicks | The mic in its own file, the click track, the two permission paths |
| 3 | Add their camera, and see Record | The camera in its own file, a countdown, Record switched on |
| 4 | Edit the take whole | The render helper reads the take file, so voice and camera are cut with the screen |

**At a glance**

- Apple's frameworks do the recording; Duct writes no encoder or mixer.
- The page asks, the desktop app decides: a recording starts only from a
  choice made in Apple's own picker.
- Mac only, macOS 15 or later. Every other computer keeps using any recorder.

## A take is one video and the files beside it

| File | Holds | Written by |
|---|---|---|
| The video (MP4) | Picture and computer sound | Apple's writer |
| The voice | The mic alone | Apple's writer, on a second, tiny stream of the same pick |
| The camera (MOV) | The camera's picture alone | Apple's camera writer |
| The take file (JSON) | Clicks, and how far apart the files started | The desktop app |

Everything lands in a `recordings` folder inside the attached folder, named
by date and time. One take file, not two formats.

**Why a second stream for the voice.** Apple's writer mixes the mic into the
video's one sound track. A second stream, 16 pixels wide, carries the mic
alone. How far apart the files started is known from their start signals.

## The page can never start a silent recording

The desktop app loads a hosted page, so the page is not trusted with the
recorder. Four rules, each with a test:

1. **A start needs a pick.** The page gets a pick only after the person chose
   in Apple's picker. A pick is used once and goes stale after a few minutes.
2. **The stop bar is the desktop app's own window**, always on top and left
   out of the picture. It shows the clock and Stop.
3. **Files go only into an attached folder**, through the same guard every
   folder write uses. The page names a folder it was granted, never a path.
4. **Clicks only.** The listener asks macOS for mouse presses and nothing
   from the keyboard, as the clicks screen promises.

## Each slice, and what proves it

**Slice 1: a screen with sound**

1. The module, on the Mac only, with a stand-in elsewhere that says "cannot
   record", and its nine commands.
2. Pick, start, stop, status, show in Finder. The stop bar and ⌘⇧2.
3. Proved by: a take recorded from the dev build, opened in Editor Studio.

**Slice 2: voice and clicks**

1. The mic: macOS asks in place; a refusal opens the right pane next time.
2. The level meter, the second stream, the click listener, the take file.
3. Proved by: the voice file alone transcribes, and a zoom lands on a click.

**Slice 3: camera, then on**

1. The camera starts during a three-second countdown, so the take has the
   person in it from its first frame.
2. Apple's writer, not ffmpeg as first planned: nothing to install, and it
   says when its first picture was taken.
3. Record is switched on for macOS 15 and later.
4. Proved by: a take with a stand-in camera. A real one is the hands-on run.

**Slice 4: the editor opens a take whole**

1. The helper finds the files named in the take file, beside the video.
2. Words come from the voice; a cut lands on every file; the camera sits in a
   corner. Proved by: a recorded take, cut and rendered, with both in it.

## Five things to settle before or during slice 1

| Risk | Why it matters | How it is settled |
|---|---|---|
| The app must still open on macOS 12 | The capture library's own code targets macOS 13, and Duct supported 12 | Settled in slice 1: Duct's minimum is macOS 13 from 0.10.0. A Mac on 12 must not be offered that update |
| Signed builds need two entitlements | Under Apple's hardened runtime the mic and camera are refused without them, silently | Both are in |
| CI compiles on Linux only | Mac-only code can rot unseen | A Mac runner builds and tests it, on pull requests that touch the recorder |
| Does Input Monitoring need the restart? | Decides whether the clicks screen can return by itself | One minute at the Mac: flip the switch, choose Later, click |
| A camera left on | If the app's main thread is blocked, Apple's writer never ends the file. A test did this | No stop waits on that thread |

## Not in this plan

- **Just the page** (hiding a browser's tabs): the desktop app offers it for
  no window yet, so the checkbox stays hidden.
- **Seeing yourself while recording.**
- **Silencing notifications.** macOS gives apps no way to turn Focus on.
- **Windows and Linux.**

## What it costs to keep

One Rust module on one capture library, nine commands, two entitlements, the
take file's format, and a Mac job in CI.
