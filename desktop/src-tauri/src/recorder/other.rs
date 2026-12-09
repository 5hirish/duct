//! Every computer that is not a Mac: nothing records here, and nothing
//! pretends to. The commands exist on every platform so the capability files
//! never differ; `available` is false, so the page never offers Record, and a
//! page that asks anyway is told it failed.

use std::path::Path;

use serde_json::Value;
use tauri::AppHandle;

use super::{Code, StartRequest};

pub fn supported() -> bool {
    false
}

pub fn pick(_app: &AppHandle) -> Result<Value, Code> {
    Err(Code::Failed)
}

pub fn start(_app: &AppHandle, _request: &StartRequest, _file: &Path, _rel: &str) -> Result<(), Code> {
    Err(Code::Failed)
}

pub fn stop(_app: &AppHandle) {}

pub fn reveal(_file: &Path) -> bool {
    false
}

pub fn settle() {}
