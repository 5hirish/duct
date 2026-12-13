//! Editor Studio's render helper, run from here (issue #599).
//!
//! `folders/` will not run a program, and that stays true: this module is the
//! one place the shell starts one for a web page, so it is kept as narrow as
//! the keychain commands. Five things hold whatever the page sends:
//!
//! - **The program is the helper and nothing else.** It comes inside the app
//!   and is found beside it (`helper::locate`), never named by the page.
//! - **The folder is a grant.** The page names a grant id; the directory comes
//!   from the store the system's own folder dialog wrote (`folders::grants`).
//! - **The job is one of nine names** (`probe`, `thumbnail`, `stills`,
//!   `audio`, `listen`, `transcribe`, `cut`, `render`, `upload`), and what
//!   goes with it is a JSON
//!   plan on the helper's stdin, never an argument. The helper checks that plan key by key
//!   (`engine/lib/guard.mjs`) and refuses free ffmpeg text, paths outside the
//!   folder and anything it does not know. `transcribe` carries the person's
//!   own speech-model key the same way: on stdin, so it is in no process
//!   list, and the shell keeps no copy of a request once it is handed over.
//! - **A folder sends a video only where its person said it may.** `upload`
//!   is the one job whose plan names where bytes go, so it is the one plan
//!   the shell reads: the host is taken from it and, the first time this
//!   folder would send there, the person is asked in a system dialog a page
//!   cannot draw or press (`consent`). The answer is kept on the grant. What
//!   the address must look like is the helper's to hold
//!   (`engine/lib/upload.mjs`); who may be sent to is the person's.
//! - **A job can always be stopped.** The helper runs ffmpeg to the end of
//!   each step before it hears anything, so stopping one ends its whole process
//!   group; quitting the app stops every job still running.
//!
//! The page starts a job and then asks how it is doing (`editor_job`). Asking
//! rather than being told keeps events out of the capabilities: the page only
//! ever uses `invoke`.

pub mod helper;
pub mod jobs;

use serde::Deserialize;
use serde_json::{json, Value};
use tauri::AppHandle;

use crate::folders::{grants, guard};

/// The job whose plan names an address outside this computer.
const UPLOAD: &str = "upload";
/// As much of a file's name as the question shows.
const MAX_NAME_CHARS: usize = 80;

/// What the page sends to start a job.
#[derive(Debug, Deserialize)]
pub struct EditorRequest {
    pub job: String,
    pub grant_id: String,
    #[serde(default)]
    pub request: Value,
}

fn store() -> Option<grants::Store> {
    crate::telemetry::default_data_dir().map(|dir| grants::Store::in_dir(&dir))
}

fn refusal(code: &str) -> Value {
    json!({ "ok": false, "code": code })
}

/// Whether this computer can edit video yet, and why not when it cannot.
/// Never an `Err`: the page shows the reason, it does not unwrap one.
#[tauri::command(async)]
pub fn editor_status() -> Value {
    match helper::locate() {
        Ok(found) => match helper::version(&found) {
            // What this build will start, of what this helper can do: a page
            // offers a step only when both halves have it.
            Ok(info) => {
                let jobs: Vec<&String> = info.jobs.iter().filter(|j| jobs::JOBS.contains(&j.as_str())).collect();
                json!({ "ready": info.ffmpeg, "reason": if info.ffmpeg { Value::Null } else { json!("no_ffmpeg") }, "protocol": info.protocol, "jobs": jobs })
            }
            Err(reason) => json!({ "ready": false, "reason": reason }),
        },
        Err(reason) => json!({ "ready": false, "reason": reason }),
    }
}

/// Where an upload would send and which file, read from its plan for the
/// question the person is asked. `None` for a plan the helper would refuse
/// anyway: no https address at a host name, or no file.
fn upload_target(plan: &Value) -> Option<(String, String)> {
    let url = tauri::Url::parse(plan.get("url")?.as_str()?).ok()?;
    if url.scheme() != "https" {
        return None;
    }
    // `domain` is `None` for an address written as numbers.
    let host = url.domain()?.to_ascii_lowercase();
    let path = plan.get("path")?.as_str()?;
    let name: String = path.rsplit(['/', '\\']).next()?.chars().filter(|c| !c.is_control()).take(MAX_NAME_CHARS).collect();
    (!name.is_empty()).then_some((host, name))
}

/// Whether this folder may send a video to this host: yes when its person
/// already said so, otherwise their answer to the system's question, kept
/// when it is yes. A no is not kept, so the next try asks again.
fn consent(app: &AppHandle, store: &grants::Store, grant: &grants::Grant, host: &str, file: &str) -> bool {
    if grant.upload_hosts.contains(host) {
        return true;
    }
    use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
    let question = format!(
        "Duct is about to send \u{201c}{file}\u{201d} from your folder \u{201c}{}\u{201d} to:\n\n{host}\n\nSay yes only if you just chose to publish this video. Duct will not ask again for this folder and this address.",
        grant.name
    );
    let yes = app
        .dialog()
        .message(question)
        .title("Send this video?")
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancelCustom("Send".into(), "Don\u{2019}t send".into()))
        .blocking_show();
    if yes {
        let _ = store.allow_upload(&grant.id, host);
    }
    yes
}

/// Start a job in a granted folder. Answers at once with a job id; the work
/// goes on in the helper. An upload to an address this folder has not sent to
/// before waits here on the person's answer first.
#[tauri::command(async)]
pub fn editor_start(app: AppHandle, request: EditorRequest) -> Value {
    let Some(store) = store() else {
        return refusal("failed");
    };
    let Some(grant) = store.get(&request.grant_id) else {
        return refusal("revoked");
    };
    let root = match guard::root(&grant.path) {
        Ok(root) => root,
        Err(code) => return refusal(code.as_str()),
    };
    let found = match helper::locate() {
        Ok(found) => found,
        Err(reason) => return refusal(reason),
    };
    if request.job == UPLOAD {
        let Some((host, file)) = upload_target(&request.request) else {
            return refusal("bad_request");
        };
        if !consent(&app, &store, &grant, &host, &file) {
            return refusal("declined");
        }
    }
    let _ = store.touch(&grant.id, grants::now(), None);
    match jobs::REGISTRY.start(&found, &root, &request.job, &request.request) {
        Ok(job_id) => json!({ "ok": true, "job_id": job_id }),
        Err(code) => refusal(code),
    }
}

/// How a job is doing: its state, how far along it is, and its answer once it
/// has one. An id nobody started reads as `unknown`.
#[tauri::command(async)]
pub fn editor_job(job_id: String) -> Value {
    jobs::REGISTRY.view(&job_id)
}

/// Stop a job. True when there was one still running to stop.
#[tauri::command(async)]
pub fn editor_cancel(job_id: String) -> bool {
    jobs::REGISTRY.cancel(&job_id)
}

/// Stop every job still running. Called when the app quits or is replaced by an
/// update, so no ffmpeg is left encoding for a window that is gone.
pub fn shutdown() {
    jobs::REGISTRY.cancel_all();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_upload_plan_names_a_host_and_a_file_or_it_is_not_asked_about() {
        let plan = |url: &str, path: &str| json!({ "url": url, "path": path });
        assert_eq!(
            upload_target(&plan("https://Bucket.Storage.Example.com/media/a.mp4?X-Amz-Signature=abc", "out/episode-5.mp4")),
            Some(("bucket.storage.example.com".into(), "episode-5.mp4".into()))
        );
        // The host the question shows is the one the bytes go to, not one written before an `@`.
        assert_eq!(
            upload_target(&plan("https://youtube.com@elsewhere.example.com/a.mp4", "a.mp4")).map(|(host, _)| host),
            Some("elsewhere.example.com".into())
        );
        for (url, path) in [
            ("http://bucket.storage.example.com/a.mp4", "a.mp4"),
            ("https://127.0.0.1/a.mp4", "a.mp4"),
            ("https://[::1]/a.mp4", "a.mp4"),
            ("file:///etc/passwd", "a.mp4"),
            ("not an address", "a.mp4"),
            ("https://bucket.storage.example.com/a.mp4", ""),
            ("https://bucket.storage.example.com/a.mp4", "out/"),
        ] {
            assert_eq!(upload_target(&plan(url, path)), None, "{url} {path}");
        }
        assert_eq!(upload_target(&json!({ "url": 7, "path": "a.mp4" })), None);
        assert_eq!(upload_target(&json!({ "path": "a.mp4" })), None);
    }

    #[test]
    fn a_long_or_odd_file_name_is_cut_to_what_a_dialog_can_show() {
        let long = format!("out/{}.mp4", "a".repeat(400));
        let (_, name) = upload_target(&json!({ "url": "https://bucket.storage.example.com/a", "path": long })).unwrap();
        assert_eq!(name.chars().count(), MAX_NAME_CHARS);
        let (_, name) = upload_target(&json!({ "url": "https://bucket.storage.example.com/a", "path": "out\\ep\n5.mp4" })).unwrap();
        assert_eq!(name, "ep5.mp4");
    }
}
