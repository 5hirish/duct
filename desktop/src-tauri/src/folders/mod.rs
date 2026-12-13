//! Folders on this computer, attached to a Duct chat (issue #603).
//!
//! The agent runs in the cloud and the folder is here, so the web app hands
//! each of the agent's file operations to `device_call`, which does it in one
//! granted folder and answers with JSON (`app/src/lib/deviceBridge.js`,
//! `backend/agents/core/device.py`). A folder is granted only in the system's
//! own dialog (`folder_pick`), so the page can name a grant and never a
//! directory, and the person can take any grant back (`folder_revoke`).
//!
//! A single recording gets in without its folder being granted: it is copied
//! into the project's own (`add.rs`).
//!
//! Three things this module will not do, whatever it is asked: run a program,
//! delete a file for good, or overwrite one. Those are the reasons the
//! commands take an op from a fixed list rather than anything like a command
//! line. Moving a file to the Trash, and editing one Duct did not make, happen
//! only after the person's yes on a card in the chat (`backend/agents/core/
//! device_backend.py` asks; this side carries out).

pub mod add;
pub mod grants;
pub mod guard;
pub mod ops;

use serde::Deserialize;
use serde_json::{json, Value};
use tauri::AppHandle;

/// Why an operation did not happen. The same strings as the backend's
/// `DeviceCode`; the backend keeps only the code, never a message from here.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Code {
    OutsideFolder,
    NotFound,
    IsDirectory,
    NotText,
    TooLarge,
    Exists,
    NoMatch,
    NotYours,
    Revoked,
    Failed,
}

impl Code {
    pub fn as_str(self) -> &'static str {
        match self {
            Code::OutsideFolder => "outside_folder",
            Code::NotFound => "not_found",
            Code::IsDirectory => "is_directory",
            Code::NotText => "not_text",
            Code::TooLarge => "too_large",
            Code::Exists => "exists",
            Code::NoMatch => "no_match",
            Code::NotYours => "not_yours",
            Code::Revoked => "revoked",
            Code::Failed => "failed",
        }
    }
}

/// One operation, as the page sends it from a `device_call` event.
#[derive(Debug, Deserialize)]
pub struct DeviceRequest {
    pub op: String,
    pub grant_id: String,
    #[serde(default)]
    pub path: String,
    #[serde(default)]
    pub args: Value,
}

fn store() -> Option<grants::Store> {
    crate::telemetry::default_data_dir().map(|dir| grants::Store::in_dir(&dir))
}

/// Do one operation in one granted folder. Never an `Err`: every outcome is
/// a result the agent can be told, and a `Result` the page would have to
/// unwrap is one more place for it to be lost.
pub fn run(store: &grants::Store, request: &DeviceRequest) -> Value {
    let fail = |code: Code| json!({ "ok": false, "code": code.as_str() });
    let Some(grant) = store.get(&request.grant_id) else {
        return fail(Code::Revoked);
    };
    let root = match guard::root(&grant.path) {
        Ok(r) => r,
        Err(code) => return fail(code),
    };
    let args = &request.args;
    let text = |key: &str| args.get(key).and_then(Value::as_str).unwrap_or("");
    let number = |key: &str, default: usize| args.get(key).and_then(Value::as_u64).map(|n| n as usize).unwrap_or(default);

    let mut made = None;
    let result = match request.op.as_str() {
        "ls" => ops::ls(&root, &request.path),
        "read" => ops::read(&root, &request.path, number("offset", 0), number("limit", ops::MAX_LINES)),
        "bytes" => ops::bytes(&root, &request.path, number("offset", 0) as u64, number("limit", ops::MAX_READ_BYTES)),
        "write" => match ops::write(&root, &request.path, text("content")) {
            Ok(rel) => {
                made = Some(rel);
                json!({ "ok": true })
            }
            Err(failure) => failure,
        },
        "save" => match ops::save(&root, &request.path, &grant.made, text("data"), number("offset", 0) as u64) {
            Ok(rel) => {
                made = Some(rel);
                json!({ "ok": true })
            }
            Err(failure) => failure,
        },
        "edit" => ops::edit(
            &root,
            &request.path,
            &grant.made,
            text("old_string"),
            text("new_string"),
            args.get("replace_all").and_then(Value::as_bool).unwrap_or(false),
            args.get("approved").and_then(Value::as_bool).unwrap_or(false),
        ),
        "trash" => ops::trash(&root, &request.path),
        "glob" => ops::glob(&root, &request.path, text("pattern"), args.get("stat").and_then(Value::as_bool).unwrap_or(false)),
        "grep" => ops::grep(
            &root,
            &request.path,
            text("pattern"),
            args.get("glob").and_then(Value::as_str),
            args.get("max_count").and_then(Value::as_u64).map(|n| n as usize),
        ),
        _ => fail(Code::Failed),
    };
    // Every piece of one file after its first is the same use of the folder.
    if !matches!(request.op.as_str(), "bytes" | "save") || number("offset", 0) == 0 {
        let _ = store.touch(&grant.id, grants::now(), made);
    }
    result
}

#[tauri::command(async)]
pub fn device_call(request: DeviceRequest) -> Value {
    match store() {
        Some(store) => run(&store, &request),
        None => json!({ "ok": false, "code": Code::Failed.as_str() }),
    }
}

/// The system's folder dialog. `None` when the person cancels.
#[tauri::command(async)]
pub fn folder_pick(app: AppHandle) -> Result<Option<grants::GrantView>, String> {
    use tauri_plugin_dialog::DialogExt;
    let Some(picked) = app.dialog().file().set_title("Attach a folder to Duct").blocking_pick_folder() else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(|e| e.to_string())?;
    let store = store().ok_or("could not resolve the data directory")?;
    store.grant(&path, grants::now()).map(|g| Some(g.view()))
}

/// Where Duct puts a project's recordings when nobody has chosen a folder:
/// `Movies/duct/<project>`, made if it is not there.
const RECORDINGS: &str = "duct";
/// As much of a project's name as its folder takes.
const MAX_HOME_CHARS: usize = 60;

/// A project's name as one folder's name: no separator, nothing hidden, and
/// never empty, so it can only ever be a folder directly inside `Movies/duct`.
fn home_name(project: &str) -> String {
    let kept: String = project.chars().map(|c| if c.is_alphanumeric() || " -_&().".contains(c) { c } else { ' ' }).collect();
    let name: String = kept.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(MAX_HOME_CHARS).collect();
    let name = name.trim_matches(|c: char| c == '.' || c == ' ');
    if name.is_empty() { "Recordings".into() } else { name.into() }
}

/// Make and grant `<movies>/duct/<project>`. Refused when it turns out to be a
/// link to somewhere else: the one folder granted without a dialog has to be
/// the one Duct made.
fn grant_home(store: &grants::Store, movies: &std::path::Path, project: &str) -> Result<grants::GrantView, String> {
    let root = movies.join(RECORDINGS);
    let home = root.join(home_name(project));
    std::fs::create_dir_all(&home).map_err(|e| e.to_string())?;
    let real = |p: &std::path::Path| p.canonicalize().map_err(|e| e.to_string());
    if real(&home)?.parent() != Some(&real(movies)?.join(RECORDINGS)) {
        return Err("the recordings folder is a link to another place".into());
    }
    store.grant(&home, grants::now()).map(|g| g.view())
}

/// The folder a project's recordings go into by themselves, so a person can
/// press Record without choosing one. The page gives the project's name and
/// nothing else; where it goes is decided here.
#[tauri::command(async)]
pub fn folder_home(app: AppHandle, project: String) -> Result<grants::GrantView, String> {
    use tauri::Manager;
    let movies = app.path().video_dir().map_err(|e| e.to_string())?;
    grant_home(&store().ok_or("could not resolve the data directory")?, &movies, &project)
}

/// The folders this computer has granted, most recently used first. Names
/// only, never paths: this list reaches a web page.
#[tauri::command(async)]
pub fn folder_grants() -> Vec<grants::GrantView> {
    store().map(|s| s.list()).unwrap_or_default()
}

/// Take a folder back. Takes effect on the next operation, which then
/// answers `revoked`.
#[tauri::command(async)]
pub fn folder_revoke(grant_id: String) -> Result<bool, String> {
    store().ok_or("could not resolve the data directory")?.revoke(&grant_id)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(op: &str, grant_id: &str, path: &str, args: Value) -> DeviceRequest {
        DeviceRequest { op: op.into(), grant_id: grant_id.into(), path: path.into(), args }
    }

    #[test]
    fn a_projects_recordings_have_a_folder_of_their_own_and_nowhere_else() {
        for (project, name) in [
            ("Solo demos", "Solo demos"),
            ("../../Documents", "Documents"),
            ("a/b\\c:d", "a b c d"),
            ("...", "Recordings"),
            ("", "Recordings"),
            ("Café Ñandú 予算", "Café Ñandú 予算"),
        ] {
            assert_eq!(home_name(project), name);
        }
        assert!(home_name(&"x".repeat(500)).len() <= MAX_HOME_CHARS);

        let data = tempfile::tempdir().unwrap();
        let movies = tempfile::tempdir().unwrap();
        let store = grants::Store::in_dir(data.path());
        let first = grant_home(&store, movies.path(), "../../Solo").unwrap();
        assert!(movies.path().join("duct/Solo").is_dir());
        // The same folder the next time, not a second grant.
        assert_eq!(serde_json::to_value(grant_home(&store, movies.path(), "Solo").unwrap()).unwrap()["grant_id"], serde_json::to_value(&first).unwrap()["grant_id"]);
        assert_eq!(store.list().len(), 1);
    }

    #[cfg(unix)]
    #[test]
    fn a_recordings_folder_that_leads_elsewhere_is_not_granted() {
        let data = tempfile::tempdir().unwrap();
        let movies = tempfile::tempdir().unwrap();
        let private = tempfile::tempdir().unwrap();
        std::fs::create_dir(movies.path().join("duct")).unwrap();
        std::os::unix::fs::symlink(private.path(), movies.path().join("duct/Solo")).unwrap();
        let store = grants::Store::in_dir(data.path());
        assert!(grant_home(&store, movies.path(), "Solo").is_err());
        assert!(store.list().is_empty());
    }

    #[test]
    fn an_operation_reaches_only_a_folder_the_person_granted() {
        let data = tempfile::tempdir().unwrap();
        let folder = tempfile::tempdir().unwrap();
        std::fs::write(folder.path().join("a.csv"), "x").unwrap();
        let store = grants::Store::in_dir(data.path());
        let grant = store.grant(folder.path(), 1).unwrap();
        assert_eq!(run(&store, &request("read", &grant.id, "a.csv", json!({})))["content"], "x");
        assert_eq!(run(&store, &request("bytes", &grant.id, "a.csv", json!({"offset": 0, "limit": 9})))["data"], "eA==");
        assert_eq!(run(&store, &request("read", "made-up", "a.csv", json!({})))["code"], "revoked");
        assert_eq!(run(&store, &request("rm", &grant.id, "a.csv", json!({})))["code"], "failed");
        assert!(folder.path().join("a.csv").exists());
    }

    #[test]
    fn a_clip_is_saved_in_pieces_and_only_onto_the_file_duct_began() {
        let data = tempfile::tempdir().unwrap();
        let folder = tempfile::tempdir().unwrap();
        std::fs::write(folder.path().join("theirs.mp4"), "ab").unwrap();
        let store = grants::Store::in_dir(data.path());
        let grant = store.grant(folder.path(), 1).unwrap();
        let save = |path: &str, piece: &str, offset: u64| run(&store, &request("save", &grant.id, path, json!({"data": piece, "offset": offset})));
        // "eHk=" is "xy", "eg==" is "z".
        assert_eq!(save("Duct clips/intro.mp4", "eHk=", 0)["ok"], true);
        assert_eq!(save("Duct clips/intro.mp4", "eg==", 2)["ok"], true);
        assert_eq!(std::fs::read(folder.path().join("Duct clips/intro.mp4")).unwrap(), b"xyz");
        // A piece out of turn, a name that is taken, somebody else's file, a way out, and a program.
        assert_eq!(save("Duct clips/intro.mp4", "eg==", 2)["code"], "failed");
        assert_eq!(save("theirs.mp4", "eg==", 0)["code"], "exists");
        assert_eq!(save("theirs.mp4", "eg==", 2)["code"], "not_yours");
        assert_eq!(save("../out.mp4", "eg==", 0)["code"], "outside_folder");
        for name in ["run.sh", "run.command", "run", "page.html"] {
            assert_eq!(save(name, "eg==", 0)["code"], "failed");
            assert!(!folder.path().join(name).exists());
        }
        assert_eq!(std::fs::read(folder.path().join("theirs.mp4")).unwrap(), b"ab");
    }

    #[test]
    fn a_file_duct_wrote_can_be_edited_later_and_a_revoked_folder_cannot_be_reached() {
        let data = tempfile::tempdir().unwrap();
        let folder = tempfile::tempdir().unwrap();
        let store = grants::Store::in_dir(data.path());
        let grant = store.grant(folder.path(), 1).unwrap();
        assert_eq!(run(&store, &request("write", &grant.id, "notes.md", json!({"content": "one"})))["ok"], true);
        let edited = run(&store, &request("edit", &grant.id, "notes.md", json!({"old_string": "one", "new_string": "two"})));
        assert_eq!(edited["ok"], true);
        store.revoke(&grant.id).unwrap();
        assert_eq!(run(&store, &request("ls", &grant.id, "", json!({})))["code"], "revoked");
    }
}
