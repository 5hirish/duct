# Debugging the desktop shell

**Author:** Shirish Kadam · **Updated:** 2026-12-18

What a desktop crash report can and cannot tell you, and the dev-build
failures that look like app bugs but are not. Read it when a report has no
frame names, a dev build stops compiling, or the local backend stops
responding.

## At a glance

- **Crash reports name frames from the shipped binary's own symbols.** Strip
  the binary and every report goes anonymous, with no failing test.
- **Native reports are anonymous and bounded:** a random install id, no person
  profile, ten per run.
- **A dev build loses its keychain items on every rebuild.** That is macOS
  signing, not the feature: see [Credential storage](credential-storage.md).
- **"Local backend stopped responding" in dev is usually a refreeze** under a
  running app, not a backend bug.

## One switch covers three processes

| Process | Reports through | When |
|---|---|---|
| Shell (Rust) | Its own panic hook, one JSON POST per report | Opted in |
| Local backend | PostHog in the backend; the shell passes the public token in its environment | Opted in only; silent by default |
| Webview | PostHog's JavaScript library in the web app | Reads the same switch |

The switch is a preference file in the per-user data directory, not the
keychain. Distributed builds default it on at build time; a
self-host build defaults off. **No file means nobody chose**, so the build
default applies. **An unreadable file means off**: it may be a refusal we are
one step from overriding.

The project token is public and compiled in. With no token the whole path is
inert and the settings card hides its switch.

## What a native report carries

- **Anonymous.** A random id made on the first report, events without a person
  profile, the home directory replaced by `~` in every path.
- **Tagged** with the shell version, OS, platform and architecture, as
  `surface: desktop-native`.
- **Bounded.** Ten reports per run. The switch is read again before each send,
  so turning it off stops reports at once.
- **Panics only.** A segfault, an abort or an Objective-C exception is not a
  panic and is not reported. Sentry's Rust SDK did not catch those either.

## Frames are named in process, from the binary's symbols

Nothing uploads debug symbols, so the shipped binary's symbol table is the
only place frame names exist.

> **Gotcha:** `strip = true` in the release profile breaks no build and no
> test, and turns every release report into nameless frames. If you want the
> roughly 30 MB it saves, upload symbols with PostHog's CLI and send
> instruction addresses in the same change. The Cargo manifest says so in place.

- **Windows ships no PDB**, so its reports carry the panic's file and line and
  little or no stack.
- **Frames come from parsing the standard backtrace's text**, not a second
  symbolizer crate. A reporter test fails if a toolchain changes the format.
- **Names vary by build.** rustc 1.97 prints v0-style names, and a dev build
  names this crate's functions bare, so "our code" is decided by name or file.

## Dev builds fail in ways that look like app bugs

| Symptom | Cause | Fix |
|---|---|---|
| E0463 "can't find crate" for a macro crate | macOS 27's loader refusing a stripped library; rustc hides why | Below |
| "Duct's local backend stopped responding" | The freeze was replaced under a running app | Freeze with `npm --prefix desktop run sidecar` only |
| Saved key or ChatGPT sign-in reads back as missing | A rebuild changed the ad-hoc signature | [Credential storage](credential-storage.md); for good, sign debug builds with a stable identity |
| "Not Found" for a route the API has | `DUCT_DEV_SIDECAR` is set, so a dev build runs an old freeze | Unset it, or refreeze with `npm --prefix desktop run sidecar` |
| Processes outlive the debug session | `open` hands the bundle to launchd | Run the `Duct: stop everything` task |

### E0463 is macOS refusing a library

rustc swallows the loader's reason, so ask the loader directly:

1. Find the library's path in `cargo build --verbose`, on its `--extern` flag.
2. Run `python3 -c "import ctypes,sys; ctypes.CDLL(sys.argv[1])" <path>`.
3. "mis-aligned LINKEDIT string pool" means rust-objcopy's strip dropped the
   padding after an odd number of indirect symbols.

That is why `[profile.dev.package."*"]` sets `strip = "none"`. It looked
intermittent because `tauri dev` and `tauri build` use different features, so
each loads its own copy of the library.

### Never freeze the backend in place

PyInstaller deletes its output folder before rebuilding. A dev build ships no
backend of its own and runs `backend/dist/duct-sidecar/` from the working copy.
So freezing in place pulls the binary and its libraries out from under a
running app.

The `sidecar` script freezes to a staging folder and renames it in, so the
displaced copy stays whole for whatever still runs from it. It also refuses
while an app runs from the freeze. Quit the app first.

### A dev build runs a freeze only when asked

A dev build runs the freeze in the working copy only when `DUCT_DEV_SIDECAR=1`
is in the app's environment, and a bundle sees it only via `open --env`. The
web app then talks to it instead of the configured API. Without it, a dev build
is the thin client, as a released one is. The self-host and prod-data launches
set it.

## Go deeper

- [`telemetry/`](../../desktop/src-tauri/src/telemetry/): the policy in `mod.rs`, the vendor in `reporter.rs`
- [`sidecar.rs`](../../desktop/src-tauri/src/sidecar.rs): spawn, secrets line, shutdown pipe
- [`ensure-sidecar-fresh.mjs`](../../desktop/scripts/ensure-sidecar-fresh.mjs): the staged refreeze
- [Shipping the desktop app](desktop-release.md): signing, the updater, installers
