//! Which file is the render helper, and where ffmpeg is.
//!
//! The helper is the engine (`engine/helper.mjs`) compiled to one file. It is
//! not in the app bundle: it is about 110 MB and most people never edit a
//! video, so it is fetched on first use and kept in the data directory.
//!
//! A file is not trusted for being in that directory. This build carries the
//! SHA-256 of every helper it will run (`PINNED`), and a file whose hash is
//! not on that list is not started: a download that was cut short, swapped on
//! the way or made for another version of the shell stays unrun. The list is
//! empty until the first helper is published, so a release build answers
//! `not_published` and Editor Studio stays switched off there.
//!
//! ffmpeg is the person's own for now (the PATH, then where Homebrew and the
//! system put it), run as they would run it themselves. Nothing in the data
//! directory is looked at for it: a program there would need a pin like the
//! helper's, and none is published yet.
//!
//! A debug build also takes `DUCT_ENGINE_BIN`, the path of a helper built
//! from the working tree (`npm --prefix engine run build`), with no hash
//! check: that is how the engine is developed against the shell. A release
//! build never reads it.

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::SystemTime;

use serde::Deserialize;
use sha2::{Digest, Sha256};

/// The request and answer shapes this shell speaks (`PROTOCOL` in
/// `engine/helper.mjs`). A helper that speaks another is not started.
pub const PROTOCOL: u64 = 1;

/// SHA-256 (lowercase hex) of each helper build this shell will run.
const PINNED: &[&str] = &[];

const DEV_OVERRIDE: &str = "DUCT_ENGINE_BIN";
const DIR: &str = "editor";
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

fn data_dir() -> Option<PathBuf> {
    crate::telemetry::default_data_dir().map(|d| d.join(DIR))
}

/// The helper this build may run, or the reason there is none:
/// `not_published` (this build pins no helper), `not_installed` (it pins one
/// and the file is not here yet), `changed` (the file is not the one pinned).
pub fn locate() -> Result<Found, &'static str> {
    let helper = if let Some(dev) = dev_override() {
        dev
    } else {
        if PINNED.is_empty() {
            return Err("not_published");
        }
        let file = data_dir().ok_or("failed")?.join(format!("duct-engine{EXE}"));
        if !file.is_file() {
            return Err("not_installed");
        }
        if !is_pinned(&file, PINNED) {
            return Err("changed");
        }
        file
    };
    Ok(Found {
        ffmpeg: find_program("ffmpeg", &search_dirs()),
        ffprobe: find_program("ffprobe", &search_dirs()),
        helper,
    })
}

fn dev_override() -> Option<PathBuf> {
    if !cfg!(debug_assertions) {
        return None;
    }
    let path = PathBuf::from(std::env::var_os(DEV_OVERRIDE).filter(|v| !v.is_empty())?);
    path.is_file().then_some(path)
}

/// The last file hashed, and what it looked like then.
#[derive(PartialEq)]
struct Stamp {
    path: PathBuf,
    len: u64,
    modified: Option<SystemTime>,
}

/// One hash per file version: hashing 110 MB before every job would be felt.
static HASHED: Mutex<Option<(Stamp, String)>> = Mutex::new(None);

fn is_pinned(file: &Path, pinned: &[&str]) -> bool {
    let Ok(meta) = std::fs::metadata(file) else {
        return false;
    };
    let stamp = Stamp { path: file.to_path_buf(), len: meta.len(), modified: meta.modified().ok() };
    let mut cache = HASHED.lock().unwrap_or_else(|p| p.into_inner());
    if let Some((_, hex)) = cache.as_ref().filter(|(seen, _)| *seen == stamp) {
        return pinned.contains(&hex.as_str());
    }
    let Some(hex) = sha256_hex(file) else {
        return false;
    };
    let ok = pinned.contains(&hex.as_str());
    *cache = Some((stamp, hex));
    ok
}

pub fn sha256_hex(file: &Path) -> Option<String> {
    use std::io::Read;
    let mut reader = std::fs::File::open(file).ok()?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0u8; 1 << 20];
    loop {
        let n = reader.read(&mut buffer).ok()?;
        if n == 0 {
            break;
        }
        hasher.update(&buffer[..n]);
    }
    Some(hasher.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

/// Where to look for a program: the PATH, then where package managers put it.
/// A Mac app started from the Dock gets a PATH without `/opt/homebrew/bin`,
/// which is exactly where ffmpeg usually is.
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
    fn a_file_is_run_only_when_its_hash_is_pinned() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("duct-engine");
        std::fs::write(&file, b"abc").unwrap();
        let hash = sha256_hex(&file).unwrap();
        // The published test vector for "abc", so the hex is known to be SHA-256 and not merely stable.
        assert_eq!(hash, "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        assert!(is_pinned(&file, &[hash.as_str()]));
        assert!(!is_pinned(&file, &["00"]));
        assert!(!is_pinned(&file, &[]));
        // The same path with other bytes is another file: the remembered hash must not answer for it.
        std::fs::write(&file, b"helper v2, swapped in").unwrap();
        assert!(!is_pinned(&file, &[hash.as_str()]));
        assert!(!is_pinned(&dir.path().join("missing"), &[hash.as_str()]));
    }

    #[test]
    fn no_helper_is_pinned_yet_so_a_release_build_has_none() {
        // When the first helper is published its hash goes in PINNED and this
        // test goes with it; until then nothing in the data directory is run.
        assert!(PINNED.is_empty());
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
        // The data directory is not searched: nothing there is run without a pin.
        if let Some(data) = data_dir() {
            assert!(!search_dirs().contains(&data));
        }
    }
}
