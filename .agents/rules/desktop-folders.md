---
trigger: glob
globs: desktop/src-tauri/src/folders/**, desktop/src-tauri/src/media.rs, app/src/lib/deviceBridge.js, app/src/lib/folders.js
paths:
  - "desktop/src-tauri/src/folders/**"
  - "desktop/src-tauri/src/media.rs"
  - "app/src/lib/deviceBridge.js"
  - "app/src/lib/folders.js"
---

# Desktop: attached folders and playing recordings

The shell side of the cloud agent's file access (#603) and of playing a
recording in the page (#701). What the modules promise is in their `//!`
comments (`desktop/src-tauri/src/folders/mod.rs`, `desktop/src-tauri/src/media.rs`);
this is the rest, each rule tested in the module.

## Attached folders (`capabilities.attachedFolders`)

The web app hands each file operation to `device_call`
(`app/src/lib/deviceBridge.js`), which runs it in one granted folder and
answers with a code from the backend's `DeviceCode` list
(`backend/tests/test_device_bridge.py` holds the two equal).

- **A folder is granted only in the system's own dialog** (`folder_pick`, the
  dialog plugin reached from Rust, so no `dialog:*` permission), or is the one
  Duct makes for a project's recordings (`folder_home`:
  `Movies/duct/<project>`, the name cleaned and a link refused). The page
  names a 128-bit grant id, never a directory, and `folder_grants` lists
  names, never paths. Grants live in `folders.json` in the data dir, `0600`.
- **Every path is resolved against the disk** (`guard.rs`): symlinks followed,
  and the result must sit inside the folder's canonical root, so a link to
  `~/.ssh` is refused like any other way out. Walks never follow links. The
  backend's spelling check is the first gate; this one counts.
- **The app's own data folder is never part of an attached folder**, even
  when the person attached one that holds it (her home folder): a path that
  resolves into it answers `outside_folder`, nothing is made in it, and a
  walk does not go into it. It holds the grants, the database and the models
  this process loads. A new way to reach a granted folder goes through
  `guard::existing`, `guard::new_file` or `guard::walk`, or it skips this.
- **One file is added by copying it** (`add.rs`, `recording_add`,
  `capabilities.addRecording`): a person who picks a recording in Downloads
  has not given Duct Downloads. The copy is a clone on a Mac's disk (instant,
  no space). A file dropped on the window (`dropRecording`, a Mac) is looked
  up on the system's drag clipboard and taken only when its name, size and
  date are the ones the page was told: the page never names a path.
- **No delete for good, no program, no overwrite.** A write uses `create_new`;
  an edit touches only a file Duct made there (`made` on the grant), else
  `not_yours`, unless the request carries `approved`; `trash` moves one file
  to the system Trash. Those two run only after the person's yes on the
  approval card, which the backend raises.
- **Everything is bounded** (read size, line length, entries, files visited,
  matches, each with `truncated`), because a folder can be a whole home
  directory. Search is literal text, never a regex. `glob` adds each file's
  size and date only when asked (`stat`): a page listing recordings asks, an
  agent's search does not. A picture or a clip leaves in pieces (`bytes`:
  512 KB each, nothing over 200 MB) and one Duct made arrives the same way
  (`save`: media files only, a free name, later pieces only onto the file
  Duct began).
- **A shell without an op answers `failed`**, so a new op needs a release
  before the backend can count on it.

## Playing a recording (`capabilities.playRecordings`)

`recording_open` takes a grant id and a name and answers with `duct-media://`
addresses for the video and, for a take of Duct's own, its voice and camera
with how far apart they began.

- **Every request goes through `folders::guard` again**, not only the first: a
  folder detached while a video plays stops it.
- **Only video and sound are served**, by the file's ending, at most 1 MiB a
  request (`MAX_PIECE`).
- **No CORS header, on purpose**: the page can play a file and `fetch` cannot
  read it. A script can still draw a playing frame to a canvas, so this is for
  the app's own origin and no other.
- **On a Mac only.** It was proven in WKWebView from the app's real origin;
  the flag is false on Windows and Linux until somebody tries it there.
