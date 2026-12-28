//! Where the render helper and its ffmpeg are.
//!
//! Both come inside the app (`tauri.editor.conf.json`): three programs beside
//! this one, signed and notarized with it on a Mac. On Linux they are in
//! `libexec/duct` (`tauri.editor-linux.conf.json`), because the AppImage's
//! packager rewrites every program in `bin` and `lib`, and the engine it
//! rewrote for ARM no longer started. They used to be a separate
//! download kept in the data directory, which needed a list of hashes to be
//! safe and left a person waiting the first time they opened the editor. A
//! program that arrives with the app is as trusted as the app.
//!
//! | File | What it is |
//! |---|---|
//! | `duct-engine` | The engine (`engine/helper.mjs`), compiled to one file |
//! | `duct-ffmpeg`, `duct-ffprobe` | ffmpeg from its own source (`engine/ffmpeg/build.sh`) |
//!
//! A build without them (`cargo run`, a plain `tauri build`) answers
//! `not_published`, the word the web app already has for "this version of
//! Duct does not include the editor yet". A debug build also runs a helper
//! built from the working tree (`npm --prefix engine run build`) with the
//! ffmpeg on the machine: the one `DUCT_ENGINE_BIN` names, else the one in
//! this checkout's `engine/dist/`. That is how the engine is developed against
//! the shell, and why a Duct Dev opened from the Dock, without the launch's
//! environment, still has its editor. A release build looks at neither.

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use serde::Deserialize;

/// The request and answer shapes this shell speaks (`PROTOCOL` in
/// `engine/helper.mjs`). A helper that speaks another is not started.
pub const PROTOCOL: u64 = 1;

const DEV_OVERRIDE: &str = "DUCT_ENGINE_BIN";
#[cfg(windows)]
const EXE: &str = ".exe";
#[cfg(not(windows))]
const EXE: &str = "";

/// The helper and the ffmpeg it should use.
#[derive(Debug, Clone)]
pub struct Found {
    pub helper: PathBuf,
    pub ffmpeg: Option<PathBuf>,
    pub ffprobe: Option<PathBuf>,
}

/// What a helper says about itself.
#[derive(Debug, Deserialize)]
pub struct Info {
    pub protocol: u64,
    #[serde(default)]
    pub jobs: Vec<String>,
    #[serde(default)]
    pub ffmpeg: bool,
}

/// The helper this build runs, or `not_published` when it came without one.
pub fn locate() -> Result<Found, &'static str> {
    if let Some(helper) = dev_override() {
        let dirs = search_dirs();
        return Ok(Found { helper, ffmpeg: find_program("ffmpeg", &dirs), ffprobe: find_program("ffprobe", &dirs) });
    }
    let program = std::env::current_exe().map_err(|_| "failed")?;
    let beside = program.parent().ok_or("failed")?;
    let found = if cfg!(target_os = "linux") { bundled(&beside.join("../libexec/duct")) } else { bundled(beside) };
    found.ok_or("not_published")
}

/// The three programs in `dir`. ffmpeg is named even when its file is
/// missing: the helper then says it has none, where a blank would send it to
/// whatever `ffmpeg` the PATH finds first.
fn bundled(dir: &Path) -> Option<Found> {
    let program = |name: &str| dir.join(format!("{name}{EXE}"));
    let helper = program("duct-engine");
    helper.is_file().then(|| Found { helper, ffmpeg: Some(program("duct-ffmpeg")), ffprobe: Some(program("duct-ffprobe")) })
}

/// The ffmpeg that came with the app, for the shell's own use: a voice is
/// decoded with it before a model on this computer hears it
/// (`local_models::speech`). A debug build that has none beside it may use
/// the machine's, as its helper does; a release build never looks there.
pub fn ffmpeg() -> Option<PathBuf> {
    let with_the_app = locate().ok().and_then(|found| found.ffmpeg).filter(|path| path.is_file());
    if with_the_app.is_some() || !cfg!(debug_assertions) {
        return with_the_app;
    }
    find_program("ffmpeg", &search_dirs())
}

fn dev_override() -> Option<PathBuf> {
    if !cfg!(debug_assertions) {
        return None;
    }
    let named = std::env::var_os(DEV_OVERRIDE).filter(|v| !v.is_empty()).map(PathBuf::from);
    let path = named.unwrap_or_else(working_copy_engine);
    path.is_file().then_some(path)
}

/// Where `npm --prefix engine run build` leaves the helper in this checkout,
/// from this crate's directory at compile time, as `sidecar.rs` finds the
/// dev sidecar.
fn working_copy_engine() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../engine/dist").join(format!("duct-engine{EXE}"))
}

/// Where a developer's own ffmpeg is: the PATH, then where package managers
/// put it, because an app started from the Dock gets a PATH without
/// `/opt/homebrew/bin`.
fn search_dirs() -> Vec<PathBuf> {
    let on_path = std::env::var_os("PATH").map(|path| std::env::split_paths(&path).collect::<Vec<_>>()).unwrap_or_default();
    let usual: &[&str] = if cfg!(unix) { &["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"] } else { &[] };
    on_path.into_iter().chain(usual.iter().map(PathBuf::from)).collect()
}

fn find_program(name: &str, dirs: &[PathBuf]) -> Option<PathBuf> {
    let file = format!("{name}{EXE}");
    dirs.iter().map(|d| d.join(&file)).find(|p| p.is_file())
}

/// What the helper's environment keeps of the shell's. The second row is for
/// its one network call (`transcribe`, to the speech model): a person behind
/// a proxy or a company's own certificate authority has these set, and without
/// them the call fails where every other program on the machine works.
const ENVIRONMENT: [&str; 18] = [
    "PATH", "HOME", "TMPDIR", "TEMP", "TMP", "SystemRoot", "USERPROFILE", "LANG",
    "HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "NO_PROXY", "no_proxy", "ALL_PROXY", "all_proxy",
    "SSL_CERT_FILE", "NODE_EXTRA_CA_CERTS",
];

/// The helper's command line, with only the environment it needs. A compiled
/// Bun program reads `BUN_*` variables (one of them turns it back into the Bun
/// command line), so it gets a named few and nothing else.
pub fn command(found: &Found) -> Command {
    let mut command = Command::new(&found.helper);
    command.env_clear();
    for key in ENVIRONMENT {
        if let Some(value) = std::env::var_os(key) {
            command.env(key, value);
        }
    }
    if let Some(ffmpeg) = &found.ffmpeg {
        command.env("FFMPEG_BIN", ffmpeg);
    }
    if let Some(ffprobe) = &found.ffprobe {
        command.env("FFPROBE_BIN", ffprobe);
    }
    // A console program started from a windowed one opens a console window on
    // Windows unless it is told not to (the same flag the sidecar is given).
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command
}

/// Ask the helper what it is. `helper_outdated` when it speaks another
/// protocol than this shell, `failed` when it does not answer at all.
pub fn version(found: &Found) -> Result<Info, &'static str> {
    let output = command(found)
        .arg("version")
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .map_err(|_| "failed")?;
    let line = String::from_utf8_lossy(&output.stdout);
    let event: serde_json::Value = serde_json::from_str(line.trim()).map_err(|_| "failed")?;
    let info: Info = serde_json::from_value(event.get("result").cloned().unwrap_or_default()).map_err(|_| "failed")?;
    if info.protocol != PROTOCOL {
        return Err("helper_outdated");
    }
    Ok(info)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_helper_is_the_one_in_the_app_and_brings_its_own_ffmpeg() {
        let dir = tempfile::tempdir().unwrap();
        assert!(bundled(dir.path()).is_none());
        // Somebody else's ffmpeg there is not the editor.
        std::fs::write(dir.path().join(format!("ffmpeg{EXE}")), b"").unwrap();
        assert!(bundled(dir.path()).is_none());

        std::fs::write(dir.path().join(format!("duct-engine{EXE}")), b"").unwrap();
        let found = bundled(dir.path()).unwrap();
        assert_eq!(found.helper, dir.path().join(format!("duct-engine{EXE}")));
        // Named though the file is missing, so the PATH is never searched for one.
        assert_eq!(found.ffmpeg, Some(dir.path().join(format!("duct-ffmpeg{EXE}"))));
        assert_eq!(found.ffprobe, Some(dir.path().join(format!("duct-ffprobe{EXE}"))));
    }

    #[test]
    fn a_build_that_came_without_the_helper_says_so() {
        // What `cargo test` is: nothing was bundled beside it.
        if dev_override().is_none() {
            assert_eq!(locate().unwrap_err(), "not_published");
        }
    }

    #[test]
    fn a_program_is_the_first_one_in_the_directories_searched() {
        let first = tempfile::tempdir().unwrap();
        let second = tempfile::tempdir().unwrap();
        let dirs = [first.path().to_path_buf(), second.path().to_path_buf()];
        let later = second.path().join(format!("ffmpeg{EXE}"));
        std::fs::write(&later, b"").unwrap();
        assert_eq!(find_program("ffmpeg", &dirs), Some(later));
        let sooner = first.path().join(format!("ffmpeg{EXE}"));
        std::fs::write(&sooner, b"").unwrap();
        assert_eq!(find_program("ffmpeg", &dirs), Some(sooner));
        assert_eq!(find_program("no-such-program-anywhere", &dirs), None);
    }
}
