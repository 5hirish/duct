# Duct Desktop — agent instructions

Tauri v2 shell that loads the hosted Duct web app (`app.getduct.ai`, set in
`src-tauri/tauri.conf.json`), plus an OS-keychain store for bring-your-own
provider API keys. Design: `docs/engineering/2026-06-18-tauri-desktop-byo-keys-plan.md`.

**Read first, by task:**

- **Release and release-CI work** (`desktop-release.yml`, signing,
  notarization, the updater key, installer names, the Windows installer): read
  `docs/engineering/desktop-release.md` first.
- **A crash report with no frame names, E0463 on a dev build, "local backend
  stopped responding", a dev build that lost its keychain items:**
  `docs/engineering/desktop-debugging.md`.
- **Checking a change in the real window** (the shell, the composer, moving a
  chat between models): `docs/engineering/desktop-e2e.md`. Never add the `e2e`
  feature to a default, a release or `build:dev`.
- **Anything that stores a secret, or touches the bundle identifier, the
  signing identity or a keychain service name:**
  `docs/engineering/credential-storage.md`.

## Two build shapes, one binary

The official build is a thin client that talks to the hosted API. A self-host
build restores `bundle.resources` (`tauri.selfhost.conf.json`) and ships the
FastAPI backend frozen by PyInstaller (~470 MB), which the shell supervises on
a loopback port. The Rust is identical: `sidecar::is_available` probes at
runtime for what shipped. Never gate this on a cargo feature: that means two
binaries and two capability sets to keep honest.

**A build that ships the sidecar puts everything under `backend/` on the
user's disk.** Neither shape carries a credential (the sidecar mints its own on
first run). Keep this shell thin: no agent code, prompts or secrets in
`desktop/`.

## Windows: a splash, then the guarded main window

- **`main` starts hidden behind a splash** (`desktop/src/index.html`, the
  `frontendDist`). `on_page_load` reveals it once (`MAIN_REVEALED`); later
  loads leave focus alone. `SPLASH_DEADLINE` reveals it after 30 s anyway,
  because `on_page_load` never fires when the host is unreachable.
- **Both windows are built in Rust** (`open_splash`, `open_main_window`), never
  declared only in config: Tauri *replaces* `app.windows` when it merges a
  `--config` overlay, and the navigation guard can only attach while a window
  is built. `check-shell-contract.py` asserts the five settings every config's
  `main` needs (`create`, `visible`, `dragDropEnabled` false; `center`,
  `preventOverflow` true) and prints why each matters.
- **The splash paints from one document with zero subresources.** No
  stylesheet, script file or web font; the four brand tokens are copied by
  hand from `site/assets/duct.css`. `salve.webp` is the one exception, loaded on
  a first run only.
- **Splash copy:** each remark fits one line at 380 px (a fixed 16 px row), and
  past `SLOW_AFTER_MS` (8 s) only "Still connecting. Check your network." shows,
  never a quip. The strings are **English only, by design**: a catalogue would
  be the subresource the window exists to avoid, and it is pre-sign-in. If that
  stops being acceptable, drop the line for non-English locales; never fetch a
  catalogue.
- **First launch** (`claim_first_run`, a `greeted` marker written up front)
  opens a 380×330 splash with `window.__DUCT_FIRST_RUN__` and the `salve`
  panel. `?first=1` previews it in a browser. `desktop/src/salve.webp` must
  stay byte-identical to `app/public/art/mosaic/salve.webp` (the check
  enforces it): re-copy when the panel is regenerated.

## The window only ever shows the app's origin

`navigation_policy` loads the app origin, opens any other web URL in the
system browser, and drops every other scheme. The origin comes from
`app.windows[0].url`, the same place the sidecar's `FRONTEND_ORIGIN` and deep
links read it; a config with no remote URL fails setup.

- **A new `<iframe src>` in `app/` adds its origin to `EMBEDDED_FRAME_ORIGINS`
  in the same change**, with its case in
  `the_window_only_ever_shows_the_app_origin`. On macOS and Linux the guard
  sees frames too, so a missing origin bounces the frame to the browser. 0.7.2
  shipped without Turnstile's, and no dev build caught it: sidecar builds skip
  Turnstile. `srcdoc`, `about:blank` and the app's own `blob:` pass.
- **`target="_blank"` links** are rerouted to the system browser by
  `installExternalLinkHandler` (`app/src/lib/shell.js`). It touches only
  anchors that asked for a new tab.

## Sign-in and OAuth run in the system browser

Every OAuth flow runs in the system browser: Google refuses an embedded
webview, and the user has none of their browser's sessions, passwords or
passkeys there. The web app probes `get_shell_info`, calls `open_external`
(http/https only), and the backend returns through an `ai.getduct.desktop://`
deep link the shell forwards into the webview:

| Deep link | Webview route | Capability | Backend |
|---|---|---|---|
| `//auth?auth_code=` | `/?auth_code=` | `browserAuth` | `routes/signin.py` |
| `//connector?connector=&auth_code=` | `/connections?connector=&auth_code=` | `browserConnectors` | `routes/auth.py` |

- **No credential ever rides in a deep link.** Any app can claim the scheme, so
  both carry a single-use, short-lived code: sign-in redeems it at
  `/auth/exchange`; a connector code is a claim ticket the signed-in page
  redeems, and the refresh token never reaches the webview. The code goes to
  the *configured* window URL, never `window.url()`.
- **The deep-link shape is a contract with released shells** (`connector` and
  `auth_code`, both required by `deep_link_target`). Change the backend's
  redirect, never it.
- **Failures go to the app's `/desktop-auth` relay page**, never an
  `HTTPException`: the browser would show bare JSON after the user approved.
- **Gate a new shell-dependent web flow on a `get_shell_info` capability
  flag**, never on the version: old shells keep the legacy path. Sign-in is the
  one exception: with no `browserAuth` it cannot complete, so the page says the
  app needs updating.
- **Deep links work only from a bundled app** (`tauri build`, which registers
  the scheme from Info.plist), not `tauri dev`. A link that launched the app is
  read by `get_current` in `setup`, later ones by `on_open_url`; both go through
  `route_deep_link`.
- **"Continue with ChatGPT"** (`src/chatgpt.rs`, `chatgptAuth`) is the one OAuth
  the shell runs itself: OpenAI's client accepts only `localhost:1455`. **The
  refresh token never leaves the machine**; the web app gets an hour-long
  access token. Port fallback, `/cancel`, `REFRESH_LOCK` and revoke-on-sign-out
  are explained in the module's docs and constants: read them before changing
  it. Whether it is *allowed* is the backend's `CHATGPT_AUTH_ENABLED`.

## Keychain

Provider keys live only in the OS keychain (the `keyring` crate), never on
disk or in logs: `get_provider_key` / `set_provider_key` /
`delete_provider_key`, called from `app/src/lib/providerKeys.js` through
`invoke`. Credentials stay per user: nothing goes to a system-wide path.
Service names, the identifier and why a dev rebuild loses items:
`docs/engineering/credential-storage.md`.

## Local backend ("sidecar"), self-host builds only

Frozen by PyInstaller (`backend/duct_sidecar.spec`), supervised by
`src/sidecar.rs`: an OS-picked loopback port, SQLite in the per-user data dir,
one JSON handshake line on stdout. The web app reads `get_sidecar_info` and
repoints its API base (`app/src/lib/localBackend.js`), gated on `localSidecar`.

- **Build it with `npm --prefix desktop run sidecar`.** `bundle.resources`
  copies `backend/dist/duct-sidecar/` verbatim. `scripts/ensure-sidecar-fresh.mjs`
  is a `pre*` hook on every sidecar-shipping script and refreezes when the
  backend has moved (`DUCT_SKIP_SIDECAR_CHECK=1` opts out).
- **Never run `pyinstaller duct_sidecar.spec` in place**: it deletes the freeze
  a running dev app executes. The script stages and swaps; why is in
  `docs/engineering/desktop-debugging.md`.
- **Onedir, never onefile**: a onefile binary unpacks to a temp dir at startup
  and does not survive signing and notarization.
- **The stdin pipe is the sidecar's lifeline.** It runs with
  `--exit-on-stdin-eof`, so it ends with the shell however the shell ends. The
  `Child` in `SidecarState` holds the write end: take `stdin` out of it
  anywhere but `shutdown` and the sidecar exits on the spot.
- **A new secret goes on the stdin line** (`secrets_line`, `--secrets-on-stdin`),
  never in `command.env`, and its name joins `SECRET_ENV_NAMES` in
  `backend/local_server.py` so the scrub covers it.
- **Migrations must be SQLite-safe**: the sidecar runs Alembic
  (`backend/db/migrate.py`), so `alter_column` goes inside
  `op.batch_alter_table` and JSON columns use `json_column()`.
  `backend/tests/test_desktop_migrations.py` guards it.
- **Stop what you started:** `open` hands a dev bundle to launchd, so nothing
  owns it. The `Duct: stop everything` task in `.vscode/tasks.json` clears it all.

## Platform behaviour that is easy to regress

- **`tauri-plugin-single-instance` is registered first.** Windows and Linux
  start a second process with the deep link in argv: a second window and a
  second sidecar, with the auth code in the wrong one.
- **`CREATE_NO_WINDOW`** in `sidecar.rs` stops a console window on every
  Windows launch. The sidecar stays a console binary: stdout is the handshake.
- **Linux on NVIDIA:** `run()` sets `WEBKIT_DISABLE_DMABUF_RENDERER=1` before
  any thread starts (`set_var` is not thread-safe). Deep-link registration runs
  on its own thread: on Linux it waits on two subprocesses.
- **The menu is built, not defaulted** (`install_app_menu`; its doc comment
  says why: an empty macOS Help menu is an App Store rejection, and the
  default grew a second View). Help items open in the system browser, never
  this webview. `about_metadata` sets both `credits` (macOS) and `comments`
  (Windows, Linux). Off macOS `set_menu` gives every window a menu bar, so
  `setup` removes it from the splash.
- **Zoom** goes through View → `set_zoom` (`MAIN_ZOOM` remembers it):
  `zoomHotkeysEnabled` needs a webview permission the capabilities withhold.
- **Notifications** go through the `notify` command. The plugin still injects
  a `window.Notification` polyfill that calls `is_permission_granted` on load,
  so the capabilities must permit `notification:allow-is-permission-granted`,
  `allow-request-permission` and `allow-notify`, or every page load throws.
  The web app decides when (`app/src/lib/notify.js`), the shell how. The shell
  cannot tell whether they are enabled, so it offers
  `open_notification_settings`, which takes no URL.
- **Self-update** is `tauri-plugin-updater` behind the default-on `updater`
  feature, driven by `check_for_update` / `install_update` from Rust: the
  remote origin cannot import the plugin's JS, so no `updater:*` permission
  exists. Without the feature both commands stay as stubs, so capability files
  never differ. A release that raises `minimumSystemVersion` is not offered
  where it would not open: the manifest carries the minimum and `src/macos.rs`
  checks it. Shells before 0.10.0 do not, so raising it again also adds a row to
  `MACOS_MINIMUMS` in `app/src/lib/updater.js`.

## Commands and capabilities

- **A command that blocks runs off the main thread**, which is the UI thread:
  keychain, file and bundle-probing commands are `#[tauri::command(async)]`,
  and an `async fn` wraps keychain calls in `spawn_blocking` (`off_runtime` in
  `chatgpt.rs`). `get_shell_info` is cached in a `OnceLock`.
- **A new `#[tauri::command]` needs three edits:** `generate_handler!` in
  `src/lib.rs`, `AppManifest::commands` in `build.rs`, and `allow-<kebab-name>`
  in the capabilities. Skip one and the command is unreachable at runtime while
  the JS side degrades silently. `check-shell-contract.py` fails CI on it.
- **Attached folders** (`src-tauri/src/folders/`, `capabilities.attachedFolders`,
  #603): the web app hands each of the cloud agent's file operations to
  `device_call` (`app/src/lib/deviceBridge.js`), which runs it in one granted
  folder and answers with a code from the backend's `DeviceCode` list
  (`test_device_bridge.py` holds the two equal). Five rules, each tested in
  the module:
  - **A folder is granted only in the system's own dialog** (`folder_pick`,
    the dialog plugin reached from Rust, so no `dialog:*` permission), or is the
    one Duct makes for a project's recordings (`folder_home`:
    `Movies/duct/<project>`, the name cleaned and a link refused). The page
    names a 128-bit grant id, never a directory, and `folder_grants` lists
    names, never paths. Grants live in `folders.json` in the data dir, `0600`.
  - **Every path is resolved against the disk** (`guard.rs`): symlinks
    followed, and the result must sit inside the folder's canonical root, so a
    link to `~/.ssh` is refused like any other way out. Walks never follow
    links. The backend's spelling check is the first gate; this one counts.
  - **One file is added by copying it** (`add.rs`, `recording_add`,
    `capabilities.addRecording`). A person who picks a recording in Downloads
    has not given Duct Downloads, so the file is copied into the project's own
    folder (a clone on a Mac's disk: instant, no space) and its folder is
    never granted. A file dropped on the window (`dropRecording`, a Mac) is
    looked up on the system's drag clipboard, and taken only when its name,
    size and date are the ones the page was told: the page never names a path.
  - **No delete for good, no program, no overwrite.** A write uses
    `create_new`; an edit touches only a file Duct made there (`made` on the
    grant), else `not_yours`, unless the request carries `approved`; `trash`
    moves one file to the system Trash. Those two run only after the person's
    yes on the approval card, which the backend raises.
  - **Everything is bounded** (read size, line length, entries, files visited,
    matches, each with `truncated`), because a folder can be a whole home
    directory. Search is literal text, never a regex. `glob` adds each file's
    size and date only when asked (`stat`): a page listing recordings asks, an
    agent's search does not. A picture or a clip leaves in pieces (`bytes`:
    512 KB each, nothing over 200 MB) and one Duct made arrives the same way
    (`save`: media files only, a free name, later pieces only onto the file
    Duct began); a shell without an op answers `failed`, so a new op needs a
    release before the backend can count on it.
- **Editor Studio's render helper** (`src-tauri/src/editor/`,
  `capabilities.editorStudio`, #599) is the one place the shell starts a
  program for a web page: `editor_status`, `editor_start`, `editor_job`,
  `editor_cancel`. `folders/` still runs nothing. Seven rules, each tested in
  the module:
  - **The program is the helper inside the app.** It and its ffmpeg ship
    inside every installer (`tauri.editor.conf.json` and its Linux twin,
    overlays, so a plain build and `cargo check` need neither). `helper.rs`
    looks nowhere else in a release build, and one that came without them
    answers `not_published`.
    A debug build also takes `DUCT_ENGINE_BIN` (a helper built with
    `npm --prefix engine run build`) and then the ffmpeg on the machine.
    How they are built: `engine/ffmpeg/README.md`.
  - **The folder is a grant id, the job is one of nine names** (`probe`,
    `thumbnail`, `stills`, `audio`, `listen`, `transcribe`, `cut`, `render`,
    `upload`), and
    everything else is a JSON plan on the helper's stdin, never an argument.
    The helper checks the plan ([`engine/AGENTS.md`](../engine/AGENTS.md));
    the shell reads one, an upload's, and only for the host. `transcribe`
    carries the person's speech-model key on that same stdin, so
    it is in no process list, and the shell keeps no copy of a request.
  - **The helper gets a named few environment variables** (`ENVIRONMENT` in
    `helper.rs`). A compiled Bun program reads `BUN_*`, so `command()` clears
    the rest; the proxy and certificate names stay, for its network calls.
  - **Two jobs at a time, and a glance beside them.** A render uses every
    core, so a third job answers `busy`. `thumbnail` and `stills` are counted on their own, one
    at a time: opening a page starts it, and it must never be why a render a
    person clicked will not start. The page starts `listen` and `cut` by itself
    too (`runQuietly` in `app/src/lib/editorShell.js`) and stops them when a
    person's own job finds no room.
  - **A job can always be stopped.** The helper leads its own process group;
    `editor_cancel` ends the group (ffmpeg included), hard after three seconds,
    and quitting the app or updating it stops every job. Nothing is signalled
    once the helper has ended (`alive`), because a process id is reused.
  - **A folder sends a video only where its person said it may.** `upload`
    PUTs one finished video to the address a scheduler gave for it, and is the
    one job whose plan the shell reads: it takes the host and, the first time
    a folder would send there, asks in a system dialog (`consent`), which a
    page can neither draw nor press. Yes is kept on the grant
    (`upload_hosts`); no answers `declined` and is not kept. The address's
    shape is the helper's to hold (https, a public host, no redirect). No
    host is written in the shell: which scheduler a person uses is theirs.
  - **`editor_status` lists the jobs both halves have**: the helper's, cut to
    the ones this build will start. A page offers a step from that list,
    never from the version.
  - **The folder's path never reaches the page**: it is taken out of every log
    line and error before `editor_job` returns them.

  Progress is asked for (`editor_job`), not pushed, so the capabilities gain no
  event permission. The consent dialog has never been pressed by a test: it
  needs a window. Not built yet: stopping jobs when the app is killed rather
  than quit. `the_real_helper_...` in `jobs.rs` runs the whole path against a
  built helper and is ignored by default.
- **Duct's own recorder** (`src-tauri/src/recorder/`, `capabilities.recorder`,
  #701) records a screen, a window or an app into an attached folder, with
  the person's voice and camera as files of their own, on a Mac with macOS 15
  or later (`mac.rs`, `mic.rs`, `camera.rs`); every other platform compiles a
  stand-in that answers "failed" (`other.rs`), so the capability files never
  differ. The plan and its slices:
  `docs/engineering/2026-12-09-shell-recorder-plan.md`. Four rules, each
  tested in the module:
  - **A start needs a pick.** `recorder_pick` opens Apple's own picker; the
    page gets an id, used once, stale after ten minutes (`Picks`). The picker
    is also the permission: this module never lists windows itself, so Duct
    asks for no Screen Recording grant.
  - **The file goes through `folders::guard`** like every write into a
    folder: a grant id, never a path, and never over a file that is there.
  - **The page reads words it has sentences for**: the phases and codes in
    `mod.rs` are `RecordPhase` and `RecordCode` in `app/src/lib/recorder.js`.
    Change both together.
  - **The stop bar is the shell's own window** (`recorder/bar.html`, one
    document with no subresources, compiled in and served under the
    `duct-recorder` scheme, so a dev build's bar does not wait on the dev
    server). It is always on top, left out of the picture
    (`content_protected`), and holds no permission to call a command: Stop is
    a link, which the window's guard turns into the stop (`bar_navigation`,
    tested). It counts down first (`COUNTDOWN`), and Stop then calls the
    start off: nothing is kept and the pick is still good. ⌘⇧2 is registered
    only while a recording runs.

  A take is the video and the files beside it, named alike: the voice
  (`.voice.mp4`, the mic alone, on a second stream because Apple's writer
  would mix it into the video's sound), the camera (`.camera.mov`, picture
  only) and the take file (`.take.json`, `take_notes`), which holds how far
  apart they began and where each click landed, in the video's own pixels
  (`clicks_in_video`): both known only while recording. The camera begins
  first, during the countdown, so its `startsAfterMs` is negative. The render
  helper reads the take file (`engine/lib/take.mjs`), so the page only ever
  names the video. A voice or a camera needs a device macOS has allowed and this Mac lists, or the
  start is refused; one lost mid-take ends the take as failed, never as one
  without it. The meter (`recorder_level`) opens the mic on the first ask and
  closes it when the page stops asking. `Info.plist` holds the sentences
  macOS shows when it asks; without them macOS ends the app.

  **Never stop a camera while the main thread waits for it.** Apple's camera
  writer ends its file on the main thread, so a blocked main thread leaves
  the camera on. Stops run off it, and the quit keeps the run loop turning
  (`settle`). A test run blocks the main thread too, so no test records from
  a camera: try that in the running app.

  Clicks (`clicks.rs`) are a listen-only event tap whose mask is the three
  mouse-downs and nothing else: **never add a keyboard event to it**, the
  clicks screen promises a person their typing never reaches Duct, and
  `the_tap_hears_mouse_presses_and_never_the_keyboard` holds it. The tap
  runs only during a take, only where Input Monitoring is on (without it a
  tap is made and hears nothing), and a click on the stop bar is left out.

  `recorder` is true on a Mac with macOS 15 or later. Pull requests that touch
  the module build and test it on a Mac (`desktop-mac-check.yml`); a runner has
  no screen or mic to record, so after touching it also run the four ignored tests
  (`the_real_screen`, `the_real_voice`, `the_real_mic`, `the_real_clicks`,
  each with `-- --ignored`) to record the real screen, hear the real mic
  and click.
  The capture crate's Swift bridge is built for macOS 13, and the app links
  it on every Mac, which is why `minimumSystemVersion` went from 12.0 to 13.0
  with it (0.10.0). Do not lower it while that crate is linked.
- **Playing a recording in the page** (`src-tauri/src/media.rs`,
  `capabilities.playRecordings`, #701). `recording_open` takes a grant id and a
  name, and answers with `duct-media://` addresses for the video and, for a
  take of Duct's own, its voice and camera with how far apart they began. Four
  rules:
  - **Every request goes through `folders::guard` again**, not only the first:
    a folder detached while a video plays stops it.
  - **Only video and sound are served**, by the file's ending, at most 1 MiB a
    request, so a long recording is never read into memory.
  - **No CORS header, on purpose**: the page can play a file and `fetch` cannot
    read it. A script can still draw a playing frame to a canvas, so this is
    for the app's own origin and no other.
  - **On a Mac only.** It was proven in WKWebView from the app's real origin;
    the flag is false on Windows and Linux until somebody tries it there.
- **A capability grants the shell's own `allow-*` commands and the three
  `notification:*` entries, nothing else.** `core:default` and
  `opener:default` reached further than the page needs (window enumeration,
  devtools, `open_url` for any address). What the shell opens itself goes
  through Rust and needs no capability. The three files keep identical lists;
  the check enforces it.
- **Any origin the webview loads** must be under `remote.urls` in its
  capability file for `invoke` to work. Local dev origins live in
  `dev-localhost.json`, kept out of release builds by `app.security.capabilities`
  (unset means every file ships); only `tauri.dev.conf.json` opts in.
- **`tauri-build` validates every file in `capabilities/`**, loaded or not, so
  a permission from a conditionally compiled plugin breaks builds that never
  load it. Keep optional plugins' permissions out of `capabilities/`.
- **`bundle` uses `deny_unknown_fields`**: a mistyped key fails the build, and
  a `"comment"` key fails with `Additional properties are not allowed`. Explain
  overlay settings here or in `README.md`. Keys are camelCase.
- **Entitlements are per build:** `Entitlements.developerid.plist` carries two
  (the microphone and the camera, for the recorder),
  `Entitlements.selfhost.plist` adds the four keys embedded Python needs. An
  entitlement goes in the official file only beside a named binary that fails
  without it (history: `desktop-release.md`).
- **Building needs the platform webview libraries** (`README.md`). The
  Claude-on-the-web container has none until you install them
  (`apt-get install -y libwebkit2gtk-4.1-dev libgtk-3-dev libsoup-3.0-dev
  libdbus-1-dev libayatana-appindicator3-dev`); after that `make check-desktop`
  runs there, about three minutes the first time. CI compiles on Linux only
  (the recorder is the exception), so a `#[cfg(windows)]` or other macOS-only
  line is first compiled by the release.

## Forkability

Four things identify *Duct's* build rather than the app. Each is configuration
a fork overrides without editing code; a new Duct-specific constant goes in one
of them, never inline:

| What | Where |
|---|---|
| Whether a backend ships | `bundle.resources`: empty in `tauri.conf.json`, restored by `tauri.selfhost.conf.json` |
| Window URL and bundle identity | A `--config` overlay (`tauri.selfhost.conf.json` is the template) |
| The origin allowed to `invoke` | `capabilities/selfhost.json`. Change the URL without it and every command fails with "not allowed. Plugin not found" |
| The Google desktop OAuth client | `GOOGLE_DESKTOP_OAUTH_CLIENT_ID` and `…_SECRET`, `option_env!` in `sidecar.rs`, baked from `backend/.env.local` by `build.rs`. Change both or neither |

Code signing is deliberately not on the list: it is Duct's legal identity, and
a fork builds unsigned ("Build your own" in `README.md`).

## Crash reporting

`src/telemetry/mod.rs` holds the policy and names no vendor; `reporter.rs`
holds PostHog behind the `crash-reporting` feature, with a complete no-op arm.
The feature is **not default**: only distributed builds pass it, so a
self-hoster runs none of our observability. Keep `get_telemetry_settings`'s
shape (the web app reads it). The data-dir path is duplicated in
`telemetry/mod.rs` and `backend/utils/appdirs.py`: change both. What a report
carries and why `strip = true` blanks it: `docs/engineering/desktop-debugging.md`.

## Versioning

The shell is the monorepo's only versioned installable. `MAJOR.MINOR.PATCH`,
digits and dots only (Apple rejects suffixes), in `tauri.conf.json` and
`Cargo.toml`; `check-shell-contract.py` fails when they differ, or when
`get_shell_info`'s capability flags change without a bump.

SemVer is measured against the **shell↔web contract**: invoke commands,
capability flags, the deep-link scheme, the keychain service and format, and
the origins allowed to invoke. Bump in the same PR as the change, at most once
per PR:

| Bump | When |
|---|---|
| MAJOR | A capable web app or existing user data breaks: removing or renaming a command or flag, changing the deep-link scheme or a keychain service, raising `minimumSystemVersion`. `1.0.0` is reserved for the first public release |
| MINOR | New, backwards compatible: a command, a capability flag, a deep-link route, an entitlement |
| PATCH | No contract change: bug and security fixes, UI or icon polish, dependency bumps |
| None | Nothing in the bundle changed: CI, docs, comments. Markdown under `desktop/` is outside the release path filter |

While the version is `0.y.z`, a contract break bumps MINOR and is called out in
the PR description. CI stamps the run number as `CFBundleVersion`: never set
the build number by hand. Never gate web-app behaviour on the version string;
probe `get_shell_info().capabilities`.
