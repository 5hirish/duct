---
trigger: glob
globs: desktop/src-tauri/src/editor/**, desktop/src-tauri/tauri.editor.conf.json, desktop/src-tauri/tauri.editor-linux.conf.json, app/src/lib/editorShell.js
paths:
  - "desktop/src-tauri/src/editor/**"
  - "desktop/src-tauri/tauri.editor.conf.json"
  - "desktop/src-tauri/tauri.editor-linux.conf.json"
  - "app/src/lib/editorShell.js"
---

# Desktop: Editor Studio's render helper

`desktop/src-tauri/src/editor/` (`capabilities.editorStudio`, #599) is the one
place the shell starts a program for a web page: `editor_status`,
`editor_start`, `editor_job`, `editor_cancel`. `folders/` still runs nothing.
The guarantees (the helper only, a grant id, nine job names with a JSON plan
on stdin, upload consent, progress asked for rather than pushed) are in
`desktop/src-tauri/src/editor/mod.rs`; the helper's side of the plan is
[`engine/AGENTS.md`](../../engine/AGENTS.md). The rest, each tested in the
module:

- **The helper and its ffmpeg ship inside every installer**
  (`tauri.editor.conf.json` and its Linux twin are overlays, so a plain build
  and `cargo check` need neither). `helper.rs` looks nowhere else in a release
  build, and one that came without them answers `not_published`. A debug
  build also runs a helper built with `npm --prefix engine run build` (the
  one `DUCT_ENGINE_BIN` names, else `engine/dist/duct-engine`) with the
  ffmpeg on the machine. How
  they are built: `engine/ffmpeg/README.md`.
- **The helper gets a named few environment variables** (`ENVIRONMENT` in
  `helper.rs`). A compiled Bun program reads `BUN_*`, so `command()` clears
  the rest; the proxy and certificate names stay, for its network calls.
- **Two jobs at a time, and a glance beside them** (`MAX_RUNNING` in
  `jobs.rs`). A render uses every core, so a third job answers `busy`.
  `thumbnail` and `stills` are counted on their own, one at a time: opening a
  page starts one, and it must never be why a render a person clicked will
  not start. The page starts `listen` and `cut` by itself too (`runQuietly` in
  `app/src/lib/editorShell.js`) and stops them when a person's own job finds
  no room.
- **A job can always be stopped.** `editor_cancel` ends the helper's process
  group (ffmpeg included), hard after three seconds, and quitting or updating
  the app stops every job. Nothing is signalled once the helper has ended
  (`alive`), because a process id is reused.
- **Upload consent is kept on the grant.** Yes goes in `upload_hosts`; no
  answers `declined` and is not kept. The address's shape is the helper's to
  hold (https, a public host, no redirect). No host is written in the shell:
  which scheduler a person uses is theirs.
- **`editor_status` lists the jobs both halves have**: the helper's, cut to
  the ones this build will start. A page offers a step from that list, never
  from the version.
- **The folder's path never reaches the page**: it is taken out of every log
  line and error before `editor_job` returns them.

Not covered by tests: the consent dialog has never been pressed by one (it
needs a window). Not built yet: stopping jobs when the app is killed rather
than quit. `the_real_helper_...` in `jobs.rs` runs the whole path against a
built helper and is ignored by default.
