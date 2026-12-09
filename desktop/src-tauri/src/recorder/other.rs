//! Every computer that is not a Mac: nothing records here, and nothing
//! pretends to. The commands exist on every platform so the capability files
//! never differ; `available` is false, so the page never offers Record, and a
//! page that asks anyway is told it failed.

use std::path::Path;

use serde_json::Value;
use tauri::AppHandle;

use super::{Access, Code, StartRequest, Take};

pub fn supported() -> bool {
    false
}

pub fn pick(_app: &AppHandle) -> Result<Value, Code> {
    Err(Code::Failed)
}

pub fn start(_app: &AppHandle, _request: &StartRequest, _take: &Take) -> Result<(), Code> {
    Err(Code::Failed)
}

pub fn camera_access() -> Access {
    Access::NotYet
}

pub fn allow_camera() {}

pub fn cameras() -> Vec<(String, String)> {
    Vec::new()
}

pub fn mic_access() -> Access {
    Access::NotYet
}

pub fn allow_mic() {}

pub fn mics() -> Vec<(String, String)> {
    Vec::new()
}

pub fn mic_level(_mic: Option<&str>) -> f64 {
    0.0
}

pub fn mic_quiet() {}

pub fn input_allowed() -> bool {
    false
}

pub fn allow_input() {}

pub fn stop(_app: &AppHandle) {}

pub fn reveal(_file: &Path) -> bool {
    false
}

pub fn settle(_app: &AppHandle) {}
