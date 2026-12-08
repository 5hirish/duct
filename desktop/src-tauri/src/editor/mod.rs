//! Editor Studio's render helper, run from here (issue #599).
//!
//! `folders/` will not run a program, and that stays true: this module is the
//! one place the shell starts one for a web page, so it is kept as narrow as
//! the keychain commands. Four things hold whatever the page sends:
//!
//! - **The program is the helper and nothing else.** Which file that is comes
//!   from this build (`helper::locate`), never from the page.
//! - **The folder is a grant.** The page names a grant id; the directory comes
//!   from the store the system's own folder dialog wrote (`folders::grants`).
//! - **The job is one of six names** (`probe`, `thumbnail`, `audio`,
//!   `transcribe`, `cut`, `render`), and what goes with it is a JSON plan on the helper's stdin,
//!   never an argument. The helper checks that plan key by key
//!   (`engine/lib/guard.mjs`) and refuses free ffmpeg text, paths outside the
//!   folder and anything it does not know. `transcribe` carries the person's
//!   own speech-model key the same way: on stdin, so it is in no process
//!   list, and the shell keeps no copy of a request once it is handed over.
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

use crate::folders::{grants, guard};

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
            Ok(info) => json!({ "ready": info.ffmpeg, "reason": if info.ffmpeg { Value::Null } else { json!("no_ffmpeg") }, "protocol": info.protocol, "jobs": info.jobs }),
            Err(reason) => json!({ "ready": false, "reason": reason }),
        },
        Err(reason) => json!({ "ready": false, "reason": reason }),
    }
}

/// Start a job in a granted folder. Answers at once with a job id; the work
/// goes on in the helper.
#[tauri::command(async)]
pub fn editor_start(request: EditorRequest) -> Value {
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

/// Stop every job still running. Called when the app quits, so no ffmpeg is
/// left encoding for a window that is gone.
pub fn shutdown() {
    jobs::REGISTRY.cancel_all();
}
