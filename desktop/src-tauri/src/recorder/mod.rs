//! Duct's own recorder (issue #701): a screen, a window or an app, with the
//! computer's sound, saved into an attached folder. macOS 15 or later, on
//! Apple's ScreenCaptureKit; every other computer keeps using any recorder,
//! and Editor Studio offers the file when it lands.
//!
//! The window loads a hosted page, so the page is not trusted with the
//! recorder. Four things hold whatever it sends:
//!
//! - **A start needs a pick.** What to record is chosen in Apple's own
//!   picker, which this module opens. The page is handed an id for the choice
//!   and nothing else: the id is used once, and goes stale after
//!   `PICK_LIFETIME`. No pick, no recording, so a page cannot start one
//!   that the person did not choose a moment ago.
//! - **The stop bar is the shell's own window**, always on top and left out
//!   of the picture: each start asks the window whether macOS keeps it out
//!   of captures, and does not record when it does not. A page cannot hide
//!   it or draw over it, and it can call no command: its window may go to
//!   two addresses (`bar_navigation`). A keyboard shortcut stops from
//!   anywhere while a recording runs, and so does macOS's own Stop.
//! - **The file goes into a granted folder**, through `folders::guard`: the
//!   page names a grant id, never a path, and a recording never replaces a
//!   file that is there.
//! - **Clicks only**: the listener (`clicks.rs`) asks macOS for mouse presses
//!   and nothing from the keyboard. The page's clicks screen promises it, and
//!   a test there holds it.
//!
//! Like the editor's jobs, the page starts a recording and then asks how it
//! is doing (`recorder_status`): asking keeps events out of the capabilities.
//!
//! A take is the video and the files beside it, named alike: the voice
//! (`.voice.mp4`), the camera (`.camera.mov`) and the take file
//! (`.take.json`), which says what the files are, how far apart they began,
//! and where each click landed in the picture. Both are known only while
//! recording, which is why the shell writes them down.
//!
//! The design, and what was left out of it:
//! docs/engineering/2026-12-09-shell-recorder-plan.md.

// Off a Mac only the stand-in runs, so the pick store, the phases and the
// bar's names have no caller there. They are kept in one place rather than
// behind `cfg`s, so the tests below run on the Linux machines CI has.
#![cfg_attr(not(target_os = "macos"), allow(dead_code))]

#[cfg(target_os = "macos")]
mod camera;
#[cfg(target_os = "macos")]
mod clicks;
#[cfg(target_os = "macos")]
mod mac;
#[cfg(target_os = "macos")]
mod mic;
#[cfg(target_os = "macos")]
use mac as native;

#[cfg(not(target_os = "macos"))]
mod other;
#[cfg(not(target_os = "macos"))]
use other as native;

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{Receiver, TryRecvError};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Deserialize;
use serde_json::{json, Value};
use tauri::AppHandle;

use crate::folders::{grants, guard};

/// How long a pick may wait for its Start. Long enough to set the tracks up,
/// short enough that a pick is not a standing licence to record.
pub const PICK_LIFETIME: Duration = Duration::from_secs(10 * 60);

/// From Record to the first frame, counted down in the bar: time to get from
/// Duct to what is being recorded, and for most cameras to wake.
pub const COUNTDOWN: Duration = Duration::from_secs(3);

/// How often the countdown looks up: Stop feels immediate at this.
const COUNT_TICK: Duration = Duration::from_millis(25);

/// Where recordings go inside the granted folder.
const FOLDER: &str = "recordings";

/// The label of the stop bar's window. No capability file names it, so the
/// bar can call no command.
pub const BAR_LABEL: &str = "recorder-bar";

/// The bar's page is compiled into the shell and served under a scheme of its
/// own, never from the app's pages: a development build takes those from a
/// dev server, and the one way to stop must not wait on one.
pub const BAR_SCHEME: &str = "duct-recorder";
pub const BAR_HTML: &str = include_str!("bar.html");
const BAR_PAGE: &str = "/bar";
const BAR_STOP: &str = "/stop";

/// Where the bar's window opens, and the count its page starts from.
pub fn bar_url() -> String {
    format!("{BAR_SCHEME}://localhost{BAR_PAGE}?count={}", COUNTDOWN.as_secs())
}

/// What the shell tells the bar's page when the countdown is over and the
/// recording has begun: show the clock, from zero.
pub const BAR_RECORDING: &str = "recording()";

/// What the bar's window does with an address it is asked to go to.
#[derive(Debug, PartialEq, Eq)]
pub enum BarNavigation {
    /// Its own page: load it.
    Page,
    /// The Stop link: stop the recording, or call it off while it counts
    /// down. Go nowhere.
    Stop,
    /// Anything else, a web page included: go nowhere.
    Refuse,
}

pub fn bar_navigation(url: &tauri::Url) -> BarNavigation {
    if url.scheme() != BAR_SCHEME {
        return BarNavigation::Refuse;
    }
    match url.path() {
        BAR_PAGE => BarNavigation::Page,
        BAR_STOP => BarNavigation::Stop,
        _ => BarNavigation::Refuse,
    }
}

/// The bar's page, for the scheme's handler: one document, at one address.
pub fn bar_response(path: &str) -> tauri::http::Response<Vec<u8>> {
    let (status, body) = if path == BAR_PAGE { (200, BAR_HTML.as_bytes().to_vec()) } else { (404, Vec::new()) };
    tauri::http::Response::builder()
        .status(status)
        .header("content-type", "text/html; charset=utf-8")
        .body(body)
        .expect("a fixed status and one header make a response")
}

/// Why a recording did not start or stopped early. The page has a sentence
/// for each (`RecordCode` in app/src/lib/recorder.js); keep the two the same.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Code {
    NoSpace,
    SourceGone,
    Revoked,
    Busy,
    /// Stopped while it was still counting down: nothing was recorded, and
    /// nothing went wrong.
    Cancelled,
    Failed,
}

impl Code {
    pub fn as_str(self) -> &'static str {
        match self {
            Code::NoSpace => "no_space",
            Code::SourceGone => "source_gone",
            Code::Revoked => "revoked",
            Code::Busy => "busy",
            Code::Cancelled => "cancelled",
            Code::Failed => "failed",
        }
    }
}

/// What the page sends to start: the pick's id, the folder's grant id and
/// switches. `startRequest` in app/src/lib/recorder.js builds it.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartRequest {
    pub source: String,
    pub grant_id: String,
    /// The mic to record, by the id `recorder_devices` listed; none for no voice.
    #[serde(default)]
    pub mic: Option<String>,
    /// The camera to record, by the id `recorder_devices` listed; none for no camera.
    #[serde(default)]
    pub camera: Option<String>,
    #[serde(default)]
    pub sound: bool,
    /// Where the person clicks, for zooms. Mouse presses only.
    #[serde(default)]
    pub clicks: bool,
}

/// The most clicks one take keeps: an hour of steady clicking. The take
/// file stays small enough for the page to read whole.
pub const MAX_CLICKS: usize = 10_000;

/// A part of the screen in points, as macOS measures it (from the top left of
/// the main screen), with the picture's pixels per point.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Area {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub scale: f64,
}

impl Area {
    fn holds(&self, x: f64, y: f64) -> bool {
        x >= self.x && y >= self.y && x < self.x + self.width && y < self.y + self.height
    }
}

/// The clicks as the take file holds them: milliseconds into the video, and
/// where, in the video's own pixels. A click before the video began or after
/// it ended, outside what was recorded, or on the stop bar is not one the
/// editor can zoom to, so it is left out.
///
/// `heard` is each click's time relative to the video's start, in
/// milliseconds, with its place on the screen in points.
pub fn clicks_in_video(heard: &[(i64, f64, f64)], length_ms: i64, area: Area, bar: Option<Area>) -> Vec<Value> {
    heard
        .iter()
        .filter(|(ms, x, y)| (0..=length_ms).contains(ms) && area.holds(*x, *y) && !bar.is_some_and(|bar| bar.holds(*x, *y)))
        .take(MAX_CLICKS)
        .map(|(ms, x, y)| {
            let (px, py) = ((x - area.x) * area.scale, (y - area.y) * area.scale);
            json!({ "ms": ms, "x": px.round() as u32, "y": py.round() as u32 })
        })
        .collect()
}

/// Where macOS stands on letting Duct use something (`AccessState` on the page).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Access {
    Allowed,
    NotYet,
    Denied,
}

impl Access {
    pub fn as_str(self) -> &'static str {
        match self {
            Access::Allowed => "allowed",
            Access::NotYet => "not_yet",
            Access::Denied => "denied",
        }
    }
}

/// One file of a take: where it goes on disk, and its path inside the folder.
#[derive(Debug, Clone)]
pub struct Target {
    pub file: PathBuf,
    pub rel: String,
}

/// The files one recording writes. The voice only when a mic is recorded, the
/// camera only when one is.
#[derive(Debug, Clone)]
pub struct Take {
    pub video: Target,
    pub voice: Option<Target>,
    pub camera: Option<Target>,
    pub notes: Target,
}

/// The names beside a video: `a.mp4` has `a.voice.mp4`, `a.camera.mov` and
/// `a.take.json`.
pub fn beside(video: &str, ending: &str) -> String {
    format!("{}.{ending}", video.strip_suffix(".mp4").unwrap_or(video))
}

fn name_of(rel: &str) -> &str {
    Path::new(rel).file_name().and_then(|name| name.to_str()).unwrap_or(rel)
}

/// The take file: what the files are, by name (they sit side by side), how
/// long after the video the voice and the camera each began, in milliseconds
/// (negative when that one began first), and the clicks (`clicks_in_video`)
/// when they were listened for. An empty list means nobody clicked; no list
/// means clicks were off. The render helper reads it (`engine/lib/take.mjs`):
/// change both together.
pub fn take_notes(video: &str, voice: Option<(&str, i64)>, camera: Option<(&str, i64)>, clicks: Option<Vec<Value>>) -> Value {
    let mut notes = json!({ "version": 1, "video": name_of(video) });
    for (track, beside) in [("voice", voice), ("camera", camera)] {
        if let Some((file, after_ms)) = beside {
            notes[track] = json!({ "file": name_of(file), "startsAfterMs": after_ms });
        }
    }
    if let Some(clicks) = clicks {
        notes["clicks"] = Value::Array(clicks);
    }
    notes
}

/// Wait out the countdown, and for what is being made ready meanwhile (a camera
/// waking). Answers with it once both are done: an early camera waits for the
/// count, a slow one holds it up for at most `patience`. Stop calls it off.
pub fn count_down<T>(waking: Option<&Receiver<Option<T>>>, cancelled: &AtomicBool, count: Duration, patience: Duration) -> Result<Option<T>, Code> {
    let began = Instant::now();
    let mut ready = None;
    loop {
        if cancelled.load(Ordering::SeqCst) {
            return Err(Code::Cancelled);
        }
        if let (Some(waking), None) = (waking, &ready) {
            match waking.try_recv() {
                Ok(Some(awake)) => ready = Some(awake),
                Ok(None) | Err(TryRecvError::Disconnected) => return Err(Code::Failed),
                Err(TryRecvError::Empty) if began.elapsed() > patience => return Err(Code::Failed),
                Err(TryRecvError::Empty) => {}
            }
        }
        if began.elapsed() >= count && (waking.is_none() || ready.is_some()) {
            return Ok(ready);
        }
        std::thread::sleep(COUNT_TICK);
    }
}

/// One pick, kept until its Start. A new pick replaces the last: the person
/// changed their mind, and the old choice is not theirs any more.
pub struct Picks<T> {
    held: Option<(String, Instant, T)>,
}

impl<T> Picks<T> {
    pub const fn new() -> Self {
        Self { held: None }
    }

    pub fn put(&mut self, id: String, now: Instant, pick: T) {
        self.held = Some((id, now, pick));
    }

    /// The pick this id names, once. A wrong id leaves the held pick alone, so
    /// guessing does not cost the person their choice; a stale one is dropped.
    pub fn take(&mut self, id: &str, now: Instant) -> Option<T> {
        match &self.held {
            Some((held, _, _)) if held != id => None,
            Some((_, made, _)) if now.duration_since(*made) > PICK_LIFETIME => {
                self.held = None;
                None
            }
            Some(_) => self.held.take().map(|(_, _, pick)| pick),
            None => None,
        }
    }
}

/// Where a recording is, as `recorder_status` tells it.
#[derive(Debug, Clone, PartialEq)]
pub enum Phase {
    Idle,
    Recording { started: Instant },
    Saving,
    Saved(Saved),
    /// `saved` is the part that was written before it stopped, if any.
    Failed { code: Code, saved: Option<Saved> },
}

/// A finished file, in the page's words: the grant it is in and its path
/// inside that folder, never where the folder is.
#[derive(Debug, Clone, PartialEq)]
pub struct Saved {
    pub grant_id: String,
    pub path: String,
    pub seconds: f64,
    pub tracks: Vec<&'static str>,
    pub modified_ms: u64,
}

impl Saved {
    fn view(&self) -> Value {
        json!({ "grantId": self.grant_id, "path": self.path, "seconds": self.seconds, "tracks": self.tracks, "modified": self.modified_ms })
    }
}

pub static PHASE: Mutex<Phase> = Mutex::new(Phase::Idle);

pub fn set_phase(next: Phase) {
    if let Ok(mut phase) = PHASE.lock() {
        *phase = next;
    }
}

fn view(phase: &Phase, now: Instant) -> Value {
    match phase {
        Phase::Idle => json!({ "phase": "idle" }),
        Phase::Recording { started } => json!({ "phase": "recording", "seconds": now.duration_since(*started).as_secs_f64() }),
        Phase::Saving => json!({ "phase": "saving" }),
        Phase::Saved(file) => json!({ "phase": "saved", "file": file.view() }),
        Phase::Failed { code, saved } => json!({ "phase": "failed", "code": code.as_str(), "file": saved.as_ref().map(Saved::view) }),
    }
}

/// The tracks a request records, in the page's `Track` order.
pub fn tracks(request: &StartRequest) -> Vec<&'static str> {
    let mut tracks = vec!["screen"];
    if request.camera.is_some() {
        tracks.push("camera");
    }
    if request.mic.is_some() {
        tracks.push("mic");
    }
    if request.sound {
        tracks.push("sound");
    }
    if request.clicks {
        tracks.push("clicks");
    }
    tracks
}

/// The recording's path inside the folder, named for when it began on this
/// computer's clock: `recordings/2026-12-09 at 20.31.07.mp4`. Dots, since a
/// colon is not a character a file name may hold everywhere.
pub fn file_name(at: &Local) -> String {
    format!("{FOLDER}/{:04}-{:02}-{:02} at {:02}.{:02}.{:02}.mp4", at.year, at.month, at.day, at.hour, at.minute, at.second)
}

/// A moment on this computer's own clock, as the person would read it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Local {
    pub year: i32,
    pub month: u32,
    pub day: u32,
    pub hour: u32,
    pub minute: u32,
    pub second: u32,
}

impl Local {
    /// Now, in the computer's time zone.
    #[cfg(unix)]
    pub fn now() -> Self {
        let seconds = grants::now() as libc::time_t;
        // SAFETY: `localtime_r` writes into the `tm` it is handed and reads
        // only the `time_t` beside it; both live for the call.
        let tm = unsafe {
            let mut tm: libc::tm = std::mem::zeroed();
            libc::localtime_r(&seconds, &mut tm);
            tm
        };
        Self { year: tm.tm_year + 1900, month: tm.tm_mon as u32 + 1, day: tm.tm_mday as u32, hour: tm.tm_hour as u32, minute: tm.tm_min as u32, second: tm.tm_sec as u32 }
    }

    /// Now, on the world's clock: where there is no recorder there is no
    /// file to name, so the time zone is not worth a dependency.
    #[cfg(not(unix))]
    pub fn now() -> Self {
        Self::from_utc(grants::now())
    }

    /// Seconds since 1970 as a date and time, with no time zone applied.
    #[cfg(any(test, not(unix)))]
    pub fn from_utc(seconds: u64) -> Self {
        let (days, rest) = ((seconds / 86_400) as i64, seconds % 86_400);
        // Days to a civil date (Howard Hinnant's algorithm): eras of 400
        // years counted from 1 March, so the leap day is the last of its year.
        let z = days + 719_468;
        let era = z.div_euclid(146_097);
        let day_of_era = z.rem_euclid(146_097);
        let year_of_era = (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
        let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
        let month_from_march = (5 * day_of_year + 2) / 153;
        let day = (day_of_year - (153 * month_from_march + 2) / 5 + 1) as u32;
        let month = if month_from_march < 10 { month_from_march + 3 } else { month_from_march - 9 } as u32;
        let year = (year_of_era + era * 400 + i64::from(month <= 2)) as i32;
        Self { year, month, day, hour: (rest / 3_600) as u32, minute: (rest % 3_600 / 60) as u32, second: (rest % 60) as u32 }
    }
}

fn store() -> Option<grants::Store> {
    crate::telemetry::default_data_dir().map(|dir| grants::Store::in_dir(&dir))
}

fn refusal(code: Code) -> Value {
    json!({ "code": code.as_str() })
}

/// Whether this computer can record at all: the capability the page gates
/// Record on. Only the version of macOS decides.
pub fn available() -> bool {
    native::supported()
}

/// What macOS lets Duct use: the mic, the camera, clicks. Clicks are allowed
/// or not yet: macOS does not say whether a person switched them off or never
/// on, and either way the switch is in System Settings.
#[tauri::command(async)]
pub fn recorder_access() -> Value {
    // Where nothing can record, nothing is asked or told.
    if !native::supported() {
        return json!({ "input": "not_yet", "camera": "not_yet", "mic": "not_yet" });
    }
    let input = if native::input_allowed() { Access::Allowed } else { Access::NotYet };
    json!({ "input": input.as_str(), "camera": native::camera_access().as_str(), "mic": native::mic_access().as_str() })
}

/// Ask macOS for one of them: in place the first time, and after a refusal by
/// opening the pane of System Settings that holds its switch. Answers once
/// the person has; the page then reads `recorder_access` again. Clicks have
/// no prompt in place: their pane is opened.
#[tauri::command(async)]
pub fn recorder_allow(kind: String) {
    if !native::supported() {
        return;
    }
    match kind.as_str() {
        "mic" => native::allow_mic(),
        "camera" => native::allow_camera(),
        "input" => native::allow_input(),
        _ => {}
    }
}

/// Open Apple's picker and wait for the person's choice. Answers with what
/// they picked and the id `recorder_start` needs, or null when they closed it.
#[tauri::command(async)]
pub fn recorder_pick(app: AppHandle) -> Result<Value, Value> {
    native::pick(&app).map_err(refusal)
}

/// The cameras and mics there are, the Mac's own choice of each first.
#[tauri::command(async)]
pub fn recorder_devices() -> Value {
    let (cameras, mics) = if native::supported() { (native::cameras(), native::mics()) } else { Default::default() };
    let named = |devices: Vec<(String, String)>| devices.into_iter().map(|(id, name)| json!({ "id": id, "name": name })).collect::<Vec<Value>>();
    json!({ "camera": named(cameras), "mic": named(mics) })
}

/// The mic's level now, 0 to 1, for the meter. Listening starts with the
/// first ask and ends by itself when the page stops asking, so the mic is
/// open only while the set-up shows its meter.
#[tauri::command(async)]
pub fn recorder_level(mic: Option<String>) -> f64 {
    if !native::supported() {
        return 0.0;
    }
    native::mic_level(mic.as_deref())
}

/// Start recording the pick into the granted folder. Answers once it is
/// recording, which is after the countdown; a refusal is an `Err` carrying `{ code }`, which is how the page
/// reads it (`useRecorder`).
#[tauri::command(async)]
pub fn recorder_start(app: AppHandle, request: StartRequest) -> Result<(), Value> {
    // Before anything touches the folder: where nothing can record, a start
    // must not leave an empty `recordings` directory behind.
    if !native::supported() {
        return Err(refusal(Code::Failed));
    }
    let store = store().ok_or_else(|| refusal(Code::Failed))?;
    let grant = store.get(&request.grant_id).ok_or_else(|| refusal(Code::Revoked))?;
    let root = guard::root(&grant.path).map_err(|_| refusal(Code::Revoked))?;
    // The same gate every write into a folder goes through: inside the
    // folder with links resolved, and never over a file that is there.
    let target = |rel: String| guard::new_file(&root, &rel).map(|file| Target { file, rel }).map_err(|_| refusal(Code::Failed));
    let video = file_name(&Local::now());
    let take = Take {
        voice: request.mic.is_some().then(|| target(beside(&video, "voice.mp4"))).transpose()?,
        camera: request.camera.is_some().then(|| target(beside(&video, "camera.mov"))).transpose()?,
        notes: target(beside(&video, "take.json"))?,
        video: target(video)?,
    };
    native::start(&app, &request, &take).map_err(refusal)?;
    // Made by Duct here, so the agent may edit them later like any file it wrote.
    for made in [Some(&take.video), take.voice.as_ref(), take.camera.as_ref(), Some(&take.notes)].into_iter().flatten() {
        let _ = store.touch(&grant.id, grants::now(), Some(made.rel.clone()));
    }
    Ok(())
}

/// Stop the recording. Answers at once; `recorder_status` says when the file
/// is whole.
#[tauri::command(async)]
pub fn recorder_stop(app: AppHandle) {
    native::stop(&app);
}

/// Where the recording is: idle, recording (with its clock), saving, saved
/// (with the file) or failed (with why).
#[tauri::command(async)]
pub fn recorder_status() -> Value {
    match PHASE.lock() {
        Ok(phase) => view(&phase, Instant::now()),
        Err(_) => json!({ "phase": "failed", "code": Code::Failed.as_str() }),
    }
}

/// Show a recording in the file manager. The path is checked like any other
/// the page names: it must be a file inside the granted folder.
#[tauri::command(async)]
pub fn recorder_reveal(grant_id: String, path: String) -> bool {
    let Some(grant) = store().and_then(|store| store.get(&grant_id)) else {
        return false;
    };
    let Ok(root) = guard::root(&grant.path) else {
        return false;
    };
    match guard::existing(&root, &path) {
        Ok(file) => native::reveal(&file),
        Err(_) => false,
    }
}

/// The stop shortcut was pressed. Only the recorder registers a shortcut, and
/// only while it records, so a press means Stop.
#[cfg(target_os = "macos")]
pub fn stop_from_shortcut(app: &AppHandle) {
    native::stop(app);
}

/// Stop a recording still running. Called when the app quits, so the file is
/// finished rather than left without its ending.
pub fn shutdown(app: &AppHandle) {
    native::settle(app);
    native::mic_quiet();
}

#[cfg(test)]
mod tests {
    use super::*;

    fn nav(address: &str) -> BarNavigation {
        bar_navigation(&address.parse().unwrap())
    }

    #[test]
    fn the_bar_goes_to_its_page_and_its_stop_and_nowhere_else() {
        assert_eq!(bar_url(), "duct-recorder://localhost/bar?count=3");
        assert_eq!(nav(&bar_url()), BarNavigation::Page);
        assert_eq!(nav("duct-recorder://localhost/stop"), BarNavigation::Stop);
        for elsewhere in ["duct-recorder://localhost/other", "https://app.getduct.ai/", "tauri://localhost/index.html", "file:///etc/hosts", "javascript:void(0)"] {
            assert_eq!(nav(elsewhere), BarNavigation::Refuse, "{elsewhere}");
        }
    }

    #[test]
    fn the_bar_is_one_document_that_fetches_nothing() {
        // Its Stop link is the one address in it, and it is the one the guard knows.
        assert!(BAR_HTML.contains(&format!("href=\"{BAR_SCHEME}://localhost{BAR_STOP}\"")));
        for fetch in ["src=", "<link", "url(", "http:", "https:", "@import", "fetch(", "__TAURI"] {
            assert!(!BAR_HTML.contains(fetch), "the bar's page holds {fetch}");
        }
        // And the one thing the shell says to it is something it answers.
        assert!(BAR_HTML.contains(&format!("function {BAR_RECORDING}")));
        assert_eq!(bar_response("/bar").status(), 200);
        assert_eq!(bar_response("/stop").status(), 404);
    }

    #[test]
    fn no_capability_names_the_bar() {
        // A capability lists the windows it serves; the bar is in none, which
        // is what "it can call no command" rests on.
        for file in [include_str!("../../capabilities/default.json"), include_str!("../../capabilities/selfhost.json"), include_str!("../../capabilities/dev-localhost.json")] {
            let capability: Value = serde_json::from_str(file).unwrap();
            let windows = capability["windows"].as_array().expect("a capability names its windows");
            assert!(windows.iter().all(|w| w.as_str().is_some_and(|w| w != BAR_LABEL && !w.contains('*'))));
        }
    }

    #[test]
    fn a_take_names_its_files_alike_and_says_how_they_line_up() {
        let video = "recordings/2026-12-09 at 20.31.07.mp4";
        assert_eq!(beside(video, "voice.mp4"), "recordings/2026-12-09 at 20.31.07.voice.mp4");
        assert_eq!(beside(video, "take.json"), "recordings/2026-12-09 at 20.31.07.take.json");
        // By name, not by path: the files sit side by side, wherever the folder is.
        assert_eq!(take_notes(video, None, None, None), json!({ "version": 1, "video": "2026-12-09 at 20.31.07.mp4" }));
        assert_eq!(
            take_notes(video, Some((&beside(video, "voice.mp4"), 74)), Some((&beside(video, "camera.mov"), -12)), Some(vec![])),
            json!({
                "version": 1, "video": "2026-12-09 at 20.31.07.mp4",
                "voice": { "file": "2026-12-09 at 20.31.07.voice.mp4", "startsAfterMs": 74 },
                "camera": { "file": "2026-12-09 at 20.31.07.camera.mov", "startsAfterMs": -12 },
                "clicks": []
            })
        );
    }

    #[test]
    fn a_click_lands_in_the_videos_own_pixels_or_not_at_all() {
        // A window at (100, 50), 800 × 600 points, on a 2× screen; the stop bar above it.
        let window = Area { x: 100.0, y: 50.0, width: 800.0, height: 600.0, scale: 2.0 };
        let bar = Area { x: 400.0, y: 44.0, width: 168.0, height: 44.0, scale: 1.0 };
        let heard = [
            (1_000, 100.0, 50.0),  // the window's top-left corner
            (2_000, 500.25, 350.0),  // its middle, rounded to a pixel
            (-40, 500.0, 350.0),   // before the video began
            (9_000, 500.0, 350.0), // after it ended
            (3_000, 50.0, 350.0),  // beside the window
            (4_000, 480.0, 60.0),  // on the stop bar, which is over the window
            (5_000, 900.0, 650.0), // just past the far corner
        ];
        assert_eq!(
            clicks_in_video(&heard, 8_000, window, Some(bar)),
            vec![json!({ "ms": 1_000, "x": 0, "y": 0 }), json!({ "ms": 2_000, "x": 801, "y": 600 })]
        );
        // Bounded however long the take.
        let many = vec![(10, 500.0, 350.0); MAX_CLICKS + 5];
        assert_eq!(clicks_in_video(&many, 8_000, window, None).len(), MAX_CLICKS);
    }

    #[test]
    fn the_countdown_waits_for_the_count_and_for_the_camera() {
        let (count, patience) = (Duration::from_millis(60), Duration::from_millis(300));
        let going = AtomicBool::new(false);
        let timed = |waking: Option<&Receiver<Option<u8>>>, cancelled: &AtomicBool| {
            let began = Instant::now();
            (count_down(waking, cancelled, count, patience), began.elapsed())
        };

        // Nothing to wait for but the count.
        let (done, took) = timed(None, &going);
        assert_eq!(done, Ok(None));
        assert!(took >= count);

        // A camera awake early still waits for the count.
        let (tx, waking) = std::sync::mpsc::channel();
        tx.send(Some(7)).unwrap();
        let (done, took) = timed(Some(&waking), &going);
        assert_eq!(done, Ok(Some(7)));
        assert!(took >= count);

        // One that never wakes is given up on, one that cannot at once.
        let (done, took) = timed(Some(&waking), &going);
        assert_eq!(done, Err(Code::Failed));
        assert!(took >= patience);
        tx.send(None).unwrap();
        assert_eq!(timed(Some(&waking), &going).0, Err(Code::Failed));

        // And Stop calls it off without waiting for either.
        let (done, took) = timed(Some(&waking), &AtomicBool::new(true));
        assert_eq!(done, Err(Code::Cancelled));
        assert!(took < count);
    }

    #[test]
    fn a_pick_is_used_once() {
        let mut picks = Picks::new();
        let now = Instant::now();
        picks.put("a".into(), now, 7);
        assert_eq!(picks.take("a", now), Some(7));
        assert_eq!(picks.take("a", now), None);
    }

    #[test]
    fn a_wrong_id_does_not_spend_the_pick() {
        let mut picks = Picks::new();
        let now = Instant::now();
        picks.put("a".into(), now, 7);
        assert_eq!(picks.take("b", now), None);
        assert_eq!(picks.take("a", now), Some(7));
    }

    #[test]
    fn a_pick_goes_stale() {
        let mut picks = Picks::new();
        let made = Instant::now();
        picks.put("a".into(), made, 7);
        assert_eq!(picks.take("a", made + PICK_LIFETIME + Duration::from_secs(1)), None);
        // And it is gone, not waiting for a clock that runs backwards.
        assert_eq!(picks.take("a", made), None);
    }

    #[test]
    fn a_new_pick_replaces_the_last() {
        let mut picks = Picks::new();
        let now = Instant::now();
        picks.put("a".into(), now, 1);
        picks.put("b".into(), now, 2);
        assert_eq!(picks.take("a", now), None);
        assert_eq!(picks.take("b", now), Some(2));
    }

    #[test]
    fn a_recording_is_named_for_when_it_began() {
        let at = Local { year: 2026, month: 12, day: 9, hour: 8, minute: 5, second: 7 };
        assert_eq!(file_name(&at), "recordings/2026-12-09 at 08.05.07.mp4");
    }

    #[test]
    fn a_date_is_read_off_the_clock() {
        // 2026-12-09 20:31:07 UTC, and a leap day, which is where this goes wrong.
        assert_eq!(Local::from_utc(1_796_848_267), Local { year: 2026, month: 12, day: 9, hour: 20, minute: 31, second: 7 });
        assert_eq!(Local::from_utc(1_709_164_800), Local { year: 2024, month: 2, day: 29, hour: 0, minute: 0, second: 0 });
        assert_eq!(Local::from_utc(0), Local { year: 1970, month: 1, day: 1, hour: 0, minute: 0, second: 0 });
    }

    #[test]
    fn the_request_is_read_in_the_pages_spelling() {
        let request: StartRequest = serde_json::from_value(json!({
            "source": "p1", "kind": "window", "grantId": "g1", "camera": null,
            "mic": null, "sound": true, "clicks": false, "trim": false
        }))
        .unwrap();
        assert_eq!((request.source.as_str(), request.grant_id.as_str(), request.sound), ("p1", "g1", true));
        assert_eq!(tracks(&request), vec!["screen", "sound"]);

        let voiced: StartRequest = serde_json::from_value(json!({ "source": "p1", "grantId": "g1", "mic": "BuiltInMicrophoneDevice", "sound": true })).unwrap();
        assert_eq!(voiced.mic.as_deref(), Some("BuiltInMicrophoneDevice"));
        // In the page's `Track` order: the voice comes before the computer's sound.
        assert_eq!(tracks(&voiced), vec!["screen", "mic", "sound"]);

        let seen: StartRequest = serde_json::from_value(json!({ "source": "p1", "grantId": "g1", "mic": "m1", "camera": "c1" })).unwrap();
        assert_eq!(seen.camera.as_deref(), Some("c1"));
        assert_eq!(tracks(&seen), vec!["screen", "camera", "mic"]);

        let clicked: StartRequest = serde_json::from_value(json!({ "source": "p1", "grantId": "g1", "clicks": true })).unwrap();
        assert_eq!(tracks(&clicked), vec!["screen", "clicks"]);
    }

    #[test]
    fn the_status_speaks_the_pages_words() {
        let now = Instant::now();
        assert_eq!(view(&Phase::Idle, now), json!({ "phase": "idle" }));
        assert_eq!(view(&Phase::Recording { started: now - Duration::from_secs(3) }, now)["phase"], "recording");
        let saved = Saved { grant_id: "g1".into(), path: "recordings/a.mp4".into(), seconds: 12.5, tracks: vec!["screen"], modified_ms: 9 };
        assert_eq!(
            view(&Phase::Saved(saved.clone()), now),
            json!({ "phase": "saved", "file": { "grantId": "g1", "path": "recordings/a.mp4", "seconds": 12.5, "tracks": ["screen"], "modified": 9 } })
        );
        let failed = view(&Phase::Failed { code: Code::SourceGone, saved: Some(saved) }, now);
        assert_eq!((failed["phase"].as_str(), failed["code"].as_str()), (Some("failed"), Some("source_gone")));
        assert_eq!(failed["file"]["path"], "recordings/a.mp4");
    }

    #[test]
    fn every_code_is_one_the_page_has_words_for() {
        let codes: Vec<_> = [Code::NoSpace, Code::SourceGone, Code::Revoked, Code::Busy, Code::Cancelled, Code::Failed].iter().map(|c| c.as_str()).collect();
        assert_eq!(codes, ["no_space", "source_gone", "revoked", "busy", "cancelled", "failed"]);
    }
}
