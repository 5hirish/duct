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
//! - **The bar is the shell's own window**, always on top and left out of
//!   the picture: each start asks the window whether macOS keeps it out of
//!   captures, and does not record when it does not. A page cannot hide it
//!   or draw over it, and it can call no command: what it asks for is an
//!   address its window is sent to, and each address means one thing
//!   (`bar_navigation`). The keys it has work from any app while a recording
//!   runs, and only then, and macOS's own Stop stops it too.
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
//! recording, which is why the shell writes them down. A take that was
//! paused is recorded in parts and is one video all the same by the time it
//! is saved (`Stretches`, and `join.rs` on a Mac).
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
mod island;
#[cfg(target_os = "macos")]
mod join;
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
const BAR_AGAIN: &str = "/restart";
const BAR_DISCARD: &str = "/discard";
const BAR_SIZE: &str = "/size";
const BAR_DRAG: &str = "/drag";
const BAR_MARK: &str = "/mark";
const BAR_MUTE: &str = "/mute";
const BAR_PAUSE: &str = "/pause";
const BAR_RESUME: &str = "/resume";
const BAR_SOUND: &str = "/sound";
const BAR_CAMERA: &str = "/camera";

/// How small and how large the bar's page may ask its window to be, in
/// points: a dot with a clock, up to the question it asks before a take is
/// thrown away, in the longest of its languages, and the bar with its
/// tallest panel open. The page is the shell's own, so this is a floor under
/// a mistake in it, not a fence round a stranger.
pub const BAR_SMALLEST: (f64, f64) = (48.0, 32.0);
pub const BAR_LARGEST: (f64, f64) = (960.0, 480.0);

/// The bar before its page has said how big it is: the countdown, roughly.
pub const BAR_FIRST: (f64, f64) = (220.0, 48.0);

/// Where the bar's window opens, and the count its page starts from.
pub fn bar_url() -> String {
    format!("{BAR_SCHEME}://localhost{BAR_PAGE}?count={}", COUNTDOWN.as_secs())
}

/// What the shell tells the bar's page, each a function the page has
/// (`the_bar_answers_everything_the_shell_says_to_it`). The countdown is over
/// and the recording has begun: show the clock, from zero.
pub const BAR_RECORDING: &str = "recording()";
/// Stop was pressed and the files are being finished.
pub const BAR_SAVING: &str = "saving()";
/// The key for shrinking the bar, or showing it again, was pressed.
pub const BAR_SHRINK: &str = "shrink()";
/// The key for starting again was pressed: ask first, as the menu does.
pub const BAR_ASK_AGAIN: &str = "ask('restart')";

/// A moment was marked, and this many are in the take now.
pub fn bar_marked(count: usize) -> String {
    format!("marked({count})")
}

/// The mic was muted or unmuted: what the bar shows is what the shell did.
pub fn bar_muted(muted: bool) -> String {
    format!("muted({muted})")
}

/// Someone is talking into a muted mic, or has stopped (`Talking`): the bar
/// says so, since a voice nobody is recording is otherwise found at playback.
pub fn bar_talking(talking: bool) -> String {
    format!("talking({talking})")
}

/// The computer's sound is being recorded, or was switched off: what the bar
/// shows is what the shell did. Said first as the take begins, and only for
/// a take that records it: the bar has a switch for it from then on.
pub fn bar_sound(on: bool) -> String {
    format!("sound({on})")
}

/// The camera is recording, or was switched off and let go: what the bar
/// shows is what the shell did. Said first as the take begins, and only for
/// a take that has a camera: the bar has a switch for it from then on.
pub fn bar_camera(on: bool) -> String {
    format!("camera({on})")
}

/// The take was paused or goes on again, and this many seconds of it are
/// recorded: what the bar shows is what the shell did, and its clock is the
/// video's length, which a pause does not add to.
pub fn bar_paused(paused: bool, seconds: f64) -> String {
    format!("paused({paused}, {:.1})", if seconds.is_finite() { seconds.max(0.0) } else { 0.0 })
}

/// A new take is about to begin: count down again.
pub fn bar_counting() -> String {
    format!("counting({})", COUNTDOWN.as_secs())
}

/// How loud the mic is, 0 to 1, for the bar's meter.
pub fn bar_level(level: f64) -> String {
    format!("level({:.2})", if level.is_finite() { level.clamp(0.0, 1.0) } else { 0.0 })
}

/// Which edge of the screen the bar is nearer, so its panel opens away from it.
pub fn bar_side(top: bool) -> String {
    format!("side('{}')", if top { "top" } else { "bottom" })
}

/// What the bar's window does with an address it is asked to go to.
#[derive(Debug, PartialEq)]
pub enum BarNavigation {
    /// Its own page: load it.
    Page,
    /// Stop: stop the recording, or call it off while it counts down. Go
    /// nowhere, like every address below.
    Stop,
    /// Start again: this take goes to the Trash and a new one counts down.
    Again,
    /// Discard: this take goes to the Trash and nothing is kept.
    Discard,
    /// The bar's page is now this big, in points: bring the window there.
    Size(f64, f64),
    /// The grip is held: the window follows the pointer until it is let go.
    Drag,
    /// Mark this moment, to find it again when the take is edited.
    Mark,
    /// Mute the mic, or unmute it: nothing of the voice is written meanwhile.
    Mute,
    /// Pause: nothing at all is written until it is resumed.
    Pause,
    /// Go on recording after a pause.
    Resume,
    /// Switch the computer's sound off, or on again: nothing of it is
    /// written meanwhile.
    Sound,
    /// Switch the camera off, or on again: off, it is let go and its light
    /// goes out.
    Camera,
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
        BAR_AGAIN => BarNavigation::Again,
        BAR_DISCARD => BarNavigation::Discard,
        BAR_SIZE => bar_size(url).map_or(BarNavigation::Refuse, |(width, height)| BarNavigation::Size(width, height)),
        BAR_DRAG => BarNavigation::Drag,
        BAR_MARK => BarNavigation::Mark,
        BAR_MUTE => BarNavigation::Mute,
        BAR_PAUSE => BarNavigation::Pause,
        BAR_RESUME => BarNavigation::Resume,
        BAR_SOUND => BarNavigation::Sound,
        BAR_CAMERA => BarNavigation::Camera,
        _ => BarNavigation::Refuse,
    }
}

/// The size an address asks for, when it names one a bar can be.
fn bar_size(url: &tauri::Url) -> Option<(f64, f64)> {
    let side = |name: &str, (least, most): (f64, f64)| {
        let asked: f64 = url.query_pairs().find(|(key, _)| key == name)?.1.parse().ok()?;
        (asked.is_finite() && asked >= least && asked <= most).then_some(asked)
    };
    Some((side("w", (BAR_SMALLEST.0, BAR_LARGEST.0))?, side("h", (BAR_SMALLEST.1, BAR_LARGEST.1))?))
}

/// What a key pressed anywhere on the Mac means while a recording runs. The
/// keys themselves are the platform's (`mac.rs`); the bar's page lists them.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BarKey {
    Stop,
    Again,
    Shrink,
    Mark,
    Mute,
    Pause,
}

/// Every key the recorder has. `recorder_access` names them, so the set-up
/// screen lists what this shell really answers to and no more (`RecordKey`
/// in app/src/lib/recorder.js; keep the two the same).
pub const BAR_KEYS: [BarKey; 6] = [BarKey::Stop, BarKey::Again, BarKey::Shrink, BarKey::Mark, BarKey::Mute, BarKey::Pause];

impl BarKey {
    pub fn as_str(self) -> &'static str {
        match self {
            BarKey::Stop => "stop",
            BarKey::Again => "again",
            BarKey::Shrink => "shrink",
            BarKey::Mark => "mark",
            BarKey::Mute => "mute",
            BarKey::Pause => "pause",
        }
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
#[derive(Debug, Clone, Deserialize)]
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
/// it ended, outside what was recorded, or on the bar is not one the editor
/// can zoom to, so it is left out.
///
/// `heard` is each click's time relative to the video's start, in
/// milliseconds, with its place on the screen in points. `bar` is where the
/// bar was and from when, oldest first: it can be dragged and it changes
/// size, so a click is held against where it was when the click landed.
pub fn clicks_in_video(heard: &[(i64, f64, f64)], length_ms: i64, area: Area, bar: &[(i64, Area)]) -> Vec<Value> {
    let on_bar = |ms: i64, x: f64, y: f64| {
        // Where it was put last before the click; before the first, there.
        let then = bar.iter().rev().find(|(since, _)| *since <= ms).or(bar.first());
        then.is_some_and(|(_, bar)| bar.holds(x, y))
    };
    heard
        .iter()
        .filter(|(ms, x, y)| (0..=length_ms).contains(ms) && area.holds(*x, *y) && !on_bar(*ms, *x, *y))
        .take(MAX_CLICKS)
        .map(|(ms, x, y)| {
            let (px, py) = ((x - area.x) * area.scale, (y - area.y) * area.scale);
            json!({ "ms": ms, "x": px.round() as u32, "y": py.round() as u32 })
        })
        .collect()
}

/// The most files one take's voice is in: one more for each time the mic is
/// unmuted. Past it the mic can no longer be muted, which errs on the side of
/// a voice that is recorded.
pub const MAX_VOICE_FILES: usize = 100;

/// Whether the mic may be muted now, in a take whose voice is in `files`
/// files and that is in its `parts`th part: unmuting begins one more file,
/// and so does every time the take may still go on after a pause, and the
/// render helper reads no more than `MAX_VOICE_FILES` of them.
pub fn voice_has_room(files: usize, parts: usize) -> bool {
    files.saturating_add(1).saturating_add(MAX_PARTS.saturating_sub(parts)) <= MAX_VOICE_FILES
}

/// Two presses of mute closer than this are one: a key held down.
pub const MUTE_APART: Duration = Duration::from_millis(400);

/// Two presses of the computer sound's switch closer than this are one.
pub const SOUND_APART: Duration = Duration::from_millis(400);

/// The stretch of one file of the camera's that belongs in its part of the
/// video: how far into the file it starts, how long it is, and how far into
/// the part it goes. `part` is when the part's picture began and how long the
/// part is in the video; the file `began` then, and `ended` when the camera
/// was switched off, where it was.
///
/// A file begun with its part began ahead of the picture, so it starts that
/// far in and goes at the part's start. One begun later (the camera was
/// switched on) starts at its own start and goes that much into the part.
/// Either runs to the part's end, or to where the camera was switched off.
/// None for a file with nothing of the part in it.
pub fn filmed_in(part: (Instant, Duration), began: Instant, ended: Option<Instant>) -> Option<(Duration, Duration, Duration)> {
    let (picture, lasts) = part;
    let (from, late) = if began <= picture { (picture.duration_since(began), Duration::ZERO) } else { (Duration::ZERO, began.duration_since(picture)) };
    let until = ended.map_or(lasts, |ended| ended.saturating_duration_since(picture).min(lasts));
    let kept = until.checked_sub(late).filter(|kept| !kept.is_zero())?;
    Some((from, kept, late))
}

/// Two presses of the camera's switch closer than this are one.
pub const CAMERA_APART: Duration = Duration::from_millis(400);

/// The stretches of a video something was switched off for, as the take file
/// lists them: milliseconds from and to. `switched` is each time it was
/// switched off and, where it was, on again, as moments of the video; never
/// on again is off to the video's end, `length`. A stretch that is no time
/// at all (off and on again inside one pause) is none, and two that meet are
/// one.
pub fn stretches_off(switched: &[(i64, Option<i64>)], length: i64) -> Vec<(i64, i64)> {
    let mut off: Vec<(i64, i64)> = Vec::new();
    for (from, to) in switched {
        let (from, to) = (from.clamp(&0, &length), to.unwrap_or(length).clamp(0, length));
        if to <= *from {
            continue;
        }
        match off.last_mut().filter(|(_, until)| *until >= *from) {
            Some((_, until)) => *until = to.max(*until),
            None => off.push((*from, to)),
        }
    }
    off
}

/// The stretches of a video the computer's sound was switched off for, in
/// milliseconds from and to, as the take file lists them. `files` is the
/// screen's files in order: where each starts in the video, how long it is
/// there, and whether it records the sound. Files without it that meet are
/// one stretch: a take that went on after a pause with the sound still off.
pub fn sound_off(files: &[(Duration, Duration, bool)]) -> Vec<(i64, i64)> {
    let mut off: Vec<(i64, i64)> = Vec::new();
    for (at, lasts, _) in files.iter().filter(|(_, _, sound)| !sound) {
        let (from, to) = (at.as_millis() as i64, (*at + *lasts).as_millis() as i64);
        match off.last_mut().filter(|(_, until)| *until >= from) {
            Some((_, until)) => *until = to,
            None => off.push((from, to)),
        }
    }
    off
}

/// How loud, on the meter's 0 to 1, a reading has to be to count as a voice:
/// 35 decibels below full scale. Speech at arm's length from a laptop reads
/// 0.4 to 0.7, a quiet room under 0.1.
pub const TALKING_LEVEL: f64 = 0.3;

/// Of the last eight readings, a second of them at the pace the meter is read
/// (`LEVEL_EVERY` in `mac.rs`), this many loud ones are somebody talking. A
/// door, a key, one cough are a reading or two, and the person muted for the
/// cough: saying "you're talking" over it would be the bar being wrong.
pub const TALKING_READINGS: u32 = 4;

/// Quiet this long, they have stopped: the bar stops saying it.
pub const TALKING_QUIET: Duration = Duration::from_secs(3);

/// Whether somebody is talking into a mic that is muted, from its level alone
/// (the meter keeps no sound, `mic.rs`). Told each reading while the mic is
/// muted, and forgotten when it is unmuted or the take is paused.
#[derive(Debug, Default, Clone, Copy)]
pub struct Talking {
    /// The last eight readings, the newest in the lowest bit: loud or not.
    recent: u8,
    /// When a reading was last loud, once they have been taken for talking.
    since: Option<Instant>,
}

impl Talking {
    /// One more reading of the muted mic. True while they are talking.
    pub fn hears(&mut self, level: f64, now: Instant) -> bool {
        let loud = level.is_finite() && level >= TALKING_LEVEL;
        self.recent = (self.recent << 1) | u8::from(loud);
        if loud && (self.recent.count_ones() >= TALKING_READINGS || self.since.is_some()) {
            self.since = Some(now);
        }
        if self.since.is_some_and(|last| now.saturating_duration_since(last) >= TALKING_QUIET) {
            *self = Self::default();
        }
        self.since.is_some()
    }

    /// The mic is on again, or nothing is being recorded: nobody is talking
    /// into a muted mic.
    pub fn forgets(&mut self) {
        *self = Self::default();
    }
}

/// The most moments one take keeps marked. A mark is a place to come back to,
/// and past a couple of hundred nobody comes back to them.
pub const MAX_MARKS: usize = 200;

/// Two presses closer than this are one moment: a key held down, or pressed
/// twice to be sure.
pub const MARK_APART: Duration = Duration::from_secs(1);

/// Whether a press now marks a moment of its own, after the ones marked
/// already (oldest first).
pub fn marks_another(marked: &[Instant], now: Instant) -> bool {
    marked.len() < MAX_MARKS && !marked.last().is_some_and(|last| now.saturating_duration_since(*last) < MARK_APART)
}

/// The marks as the take file holds them: milliseconds into the video, in
/// the order they were made. One made before the video began or after it
/// ended is a moment the video does not have.
pub fn marks_in_video(marked: &[i64], length_ms: i64) -> Vec<i64> {
    marked.iter().copied().filter(|ms| (0..=length_ms).contains(ms)).take(MAX_MARKS).collect()
}

/// The most parts one take is recorded in: one more for each time it is
/// paused and resumed. Past it a take can no longer be paused, which errs on
/// the side of a recording that goes on.
pub const MAX_PARTS: usize = 50;

/// Two presses of pause closer than this are one: a key held down.
pub const PAUSE_APART: Duration = Duration::from_millis(400);

/// How long a take has recorded for. Time it was paused for does not count:
/// the clock is the length of the video, not the time on the wall.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Clock {
    /// What had been recorded when it was last paused.
    run: Duration,
    /// Since when it has been recording; none while it is paused.
    since: Option<Instant>,
}

impl Clock {
    pub fn started(at: Instant) -> Self {
        Self { run: Duration::ZERO, since: Some(at) }
    }

    pub fn paused(self, at: Instant) -> Self {
        Self { run: self.at(at), since: None }
    }

    pub fn resumed(self, at: Instant) -> Self {
        Self { run: self.run, since: self.since.or(Some(at)) }
    }

    pub fn is_paused(&self) -> bool {
        self.since.is_none()
    }

    pub fn at(&self, now: Instant) -> Duration {
        self.run + self.since.map_or(Duration::ZERO, |since| now.saturating_duration_since(since))
    }
}

/// The stretches a take was recorded in, oldest first: when each one's
/// picture began and how long its picture is. One for a take that was never
/// paused. Put end to end they are the video, so this is how a moment on the
/// wall's clock becomes a moment of the video's: what happened in a pause is
/// in no stretch, and so is nowhere in the video.
#[derive(Debug, Clone, PartialEq)]
pub struct Stretches(Vec<(Instant, Duration)>);

impl Stretches {
    pub fn new(stretches: Vec<(Instant, Duration)>) -> Self {
        Self(stretches)
    }

    /// How long the video is.
    pub fn length(&self) -> Duration {
        self.0.iter().map(|(_, lasts)| *lasts).sum()
    }

    /// Where in the video stretch `k` starts.
    pub fn starts(&self, k: usize) -> Duration {
        self.0.iter().take(k).map(|(_, lasts)| *lasts).sum()
    }

    /// A moment of the video, in milliseconds: none for one in a pause,
    /// before the first picture or after the last.
    pub fn at(&self, moment: Instant) -> Option<i64> {
        self.0.iter().enumerate().find_map(|(k, (began, lasts))| {
            let into = moment.checked_duration_since(*began).filter(|into| into <= lasts)?;
            Some((self.starts(k) + into).as_millis() as i64)
        })
    }

    /// Where a file begun for stretch `k` starts on the video's clock, in
    /// milliseconds: that stretch's start, and however long after its
    /// picture the file began. Negative for one begun before the first
    /// picture of all, as a camera is.
    pub fn beside(&self, k: usize, began: Instant) -> Option<i64> {
        let (picture, _) = *self.0.get(k)?;
        let after = if began >= picture { began.duration_since(picture).as_millis() as i64 } else { -(picture.duration_since(began).as_millis() as i64) };
        Some(self.starts(k).as_millis() as i64 + after)
    }

    /// A moment as the video has it, for something that stays as it is until
    /// it next changes (where the bar is): one in a pause is the start of the
    /// stretch after it, and one before the first picture is before zero.
    pub fn from(&self, moment: Instant) -> i64 {
        if let Some(at) = self.at(moment) {
            return at;
        }
        match self.0.iter().position(|(began, _)| moment < *began) {
            Some(0) => self.beside(0, moment).unwrap_or(0),
            Some(k) => self.starts(k).as_millis() as i64,
            None => self.length().as_millis() as i64,
        }
    }

    /// Where the video was paused: the start of each stretch after the first,
    /// in milliseconds. What the take file lists as `pauses`.
    pub fn pauses(&self) -> Vec<i64> {
        (1..self.0.len()).map(|k| self.starts(k).as_millis() as i64).collect()
    }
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
/// (negative when that one began first), the clicks (`clicks_in_video`) when
/// they were listened for, the moments the person marked
/// (`marks_in_video`), and where the video was paused (`Stretches::pauses`):
/// the video is whole, and these are the places two stretches of it meet. An
/// empty list of clicks means nobody clicked; no list means clicks were off.
/// Marks and pauses are listed only when there were some, and so are the
/// stretches the computer's sound was switched off for (`soundOff`, each
/// from and to, in milliseconds): the video is silent there, and this says it
/// was meant. The camera's file is one file too, and `off` under it lists
/// the stretches the camera was switched off for, on the video's clock: its
/// picture stands still there, and whoever shows it hides it. The render helper
/// reads it (`engine/lib/take.mjs`): change both together.
///
/// `voice` is the voice's files in the order they were begun. There is more
/// than one when the mic was muted: muting ends a file and unmuting begins
/// the next, so what was said meanwhile is in none of them. The first is
/// where a reader has always looked; the rest are listed under it, in `then`.
pub fn take_notes(video: &str, voice: &[(&str, i64)], camera: Option<(&str, i64, &[(i64, i64)])>, clicks: Option<Vec<Value>>, marks: &[i64], pauses: &[i64], sound_off: &[(i64, i64)]) -> Value {
    let piece = |(file, after_ms): &(&str, i64)| json!({ "file": name_of(file), "startsAfterMs": after_ms });
    let mut notes = json!({ "version": 1, "video": name_of(video) });
    if let Some((first, then)) = voice.split_first() {
        notes["voice"] = piece(first);
        if !then.is_empty() {
            notes["voice"]["then"] = then.iter().map(piece).collect();
        }
    }
    if let Some((file, after_ms, off)) = camera {
        notes["camera"] = piece(&(file, after_ms));
        if !off.is_empty() {
            notes["camera"]["off"] = off.iter().map(|(from, to)| json!([from, to])).collect();
        }
    }
    if let Some(clicks) = clicks {
        notes["clicks"] = Value::Array(clicks);
    }
    if !marks.is_empty() {
        notes["marks"] = json!(marks);
    }
    if !pauses.is_empty() {
        notes["pauses"] = json!(pauses);
    }
    if !sound_off.is_empty() {
        notes["soundOff"] = sound_off.iter().map(|(from, to)| json!([from, to])).collect();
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
    Recording { clock: Clock },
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
    /// How many moments the person marked in it.
    pub marks: usize,
    /// How many times the mic was muted in it.
    pub mutes: usize,
    /// How many times it was paused.
    pub pauses: usize,
    /// How many times the computer's sound was switched off or on in it.
    pub sound_switches: usize,
    /// How many times the camera was.
    pub camera_switches: usize,
}

impl Saved {
    fn view(&self) -> Value {
        json!({ "grantId": self.grant_id, "path": self.path, "seconds": self.seconds, "tracks": self.tracks, "modified": self.modified_ms, "marks": self.marks, "mutes": self.mutes, "pauses": self.pauses, "soundSwitches": self.sound_switches, "cameraSwitches": self.camera_switches })
    }
}

pub static PHASE: Mutex<Phase> = Mutex::new(Phase::Idle);

pub fn set_phase(next: Phase) {
    if let Ok(mut phase) = PHASE.lock() {
        *phase = next;
    }
}

/// Pause the recording's clock, or set it going again, and say how many
/// seconds it shows. Nothing where nothing is being recorded.
pub fn turn_clock(turn: impl FnOnce(Clock) -> Clock, now: Instant) -> f64 {
    let Ok(mut phase) = PHASE.lock() else {
        return 0.0;
    };
    let Phase::Recording { clock } = &mut *phase else {
        return 0.0;
    };
    *clock = turn(*clock);
    clock.at(now).as_secs_f64()
}

fn view(phase: &Phase, now: Instant) -> Value {
    match phase {
        Phase::Idle => json!({ "phase": "idle" }),
        Phase::Recording { clock } => json!({ "phase": "recording", "seconds": clock.at(now).as_secs_f64(), "paused": clock.is_paused() }),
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
/// on, and either way the switch is in System Settings. With them, the keys
/// that work while a recording runs, by name: a shell from before the bar
/// had more than Stop names none, and the page then shows Stop's alone.
#[tauri::command(async)]
pub fn recorder_access() -> Value {
    // Where nothing can record, nothing is asked or told.
    if !native::supported() {
        return json!({ "input": "not_yet", "camera": "not_yet", "mic": "not_yet" });
    }
    let input = if native::input_allowed() { Access::Allowed } else { Access::NotYet };
    let keys: Vec<&str> = BAR_KEYS.iter().map(|key| key.as_str()).collect();
    json!({ "input": input.as_str(), "camera": native::camera_access().as_str(), "mic": native::mic_access().as_str(), "keys": keys })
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
    let take = take_for(&request).map_err(refusal)?;
    native::start(&app, &request, &take).map_err(refusal)?;
    made_by_duct(&request, &take);
    Ok(())
}

/// The files a recording of `request` writes, named for this moment, in the
/// folder it was granted. Also what starting again asks for: a new take is
/// new files, never the old ones written over.
pub fn take_for(request: &StartRequest) -> Result<Take, Code> {
    let grant = store().ok_or(Code::Failed)?.get(&request.grant_id).ok_or(Code::Revoked)?;
    let root = guard::root(&grant.path).map_err(|_| Code::Revoked)?;
    // The same gate every write into a folder goes through: inside the
    // folder with links resolved, and never over a file that is there.
    let target = |rel: String| guard::new_file(&root, &rel).map(|file| Target { file, rel }).map_err(|_| Code::Failed);
    let video = file_name(&Local::now());
    Ok(Take {
        voice: request.mic.is_some().then(|| target(beside(&video, "voice.mp4"))).transpose()?,
        camera: request.camera.is_some().then(|| target(beside(&video, "camera.mov"))).transpose()?,
        notes: target(beside(&video, "take.json"))?,
        video: target(video)?,
    })
}

/// One more file of a take, made after it began: beside the video and named
/// like it, through the same gate as the take's first files, and Duct's own
/// like them.
///
/// `lasting` is a file the take keeps (the voice's next file): it is noted
/// as made by Duct. A part of a paused take, or the joined file before it
/// takes the video's name, is gone again by the time the take is saved.
pub fn another_file(request: &StartRequest, take: &Take, ending: &str, lasting: bool) -> Result<Target, Code> {
    let store = store().ok_or(Code::Failed)?;
    let grant = store.get(&request.grant_id).ok_or(Code::Revoked)?;
    let root = guard::root(&grant.path).map_err(|_| Code::Revoked)?;
    let rel = beside(&take.video.rel, ending);
    let file = guard::new_file(&root, &rel).map_err(|_| Code::Failed)?;
    if lasting {
        let _ = store.touch(&request.grant_id, grants::now(), Some(rel.clone()));
    }
    Ok(Target { file, rel })
}

/// The voice's next file, for a take whose mic was muted and is unmuted
/// again, or that goes on after a pause: `a.voice-2.mp4` beside
/// `a.voice.mp4`. `n` counts from 2.
pub fn voice_ending(n: usize) -> String {
    format!("voice-{n}.mp4")
}

/// What a paused take is written in until it is stopped: the screen's next
/// part, `a.part-2.mp4` beside `a.mp4`, and the camera's,
/// `a.camera.part-2.mov`. `n` counts from 2. They are joined into the video
/// and the camera's file when the take is stopped, and then they go.
pub fn part_ending(camera: bool, n: usize) -> String {
    if camera { format!("camera.part-{n}.mov") } else { format!("part-{n}.mp4") }
}

/// The joined file while it is being written: it takes the name of the
/// video, or of the camera's file, once it is whole.
pub fn joined_ending(camera: bool) -> &'static str {
    if camera { "camera.joined.mov" } else { "joined.mp4" }
}

/// A take's files were made by Duct, so the agent may edit them later like
/// any file it wrote.
pub fn made_by_duct(request: &StartRequest, take: &Take) {
    let Some(store) = store() else {
        return;
    };
    for made in [Some(&take.video), take.voice.as_ref(), take.camera.as_ref(), Some(&take.notes)].into_iter().flatten() {
        let _ = store.touch(&request.grant_id, grants::now(), Some(made.rel.clone()));
    }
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

/// The bar by itself, with no recording behind it, for `cargo run --example
/// bar`: a test cannot open a window, so this is how the bar is looked at
/// while it is worked on. Only in a debug build.
#[cfg(all(debug_assertions, target_os = "macos"))]
pub fn try_bar(app: &AppHandle) -> bool {
    native::try_bar(app)
}

/// A real take of the main screen into `folder`, for the same try-out: the
/// pick is made here where a person would make it in Apple's picker, and
/// everything after it is the recorder as it ships. Needs Screen Recording
/// allowed for whatever runs it, like the real-Mac tests. With `voice`, the
/// first microphone too, with `camera` the first camera, and with `sound`
/// the computer's sound: the try-out is a running app, so it is the one place
/// outside Duct a camera can be tried.
#[cfg(all(debug_assertions, target_os = "macos"))]
pub fn try_take(app: &AppHandle, folder: &Path, voice: bool, camera: bool, sound: bool) -> Result<(), Value> {
    let grant = store().ok_or_else(|| refusal(Code::Failed))?.grant(folder, grants::now()).map_err(|_| refusal(Code::Revoked))?;
    let mic = voice.then(|| native::mics().into_iter().next().map(|(id, _)| id)).flatten();
    let camera = camera.then(|| native::cameras().into_iter().next().map(|(id, _)| id)).flatten();
    let request = StartRequest { source: "try-out".into(), grant_id: grant.id, mic, camera, sound, clicks: false };
    native::try_pick(&request.source).map_err(refusal)?;
    recorder_start(app.clone(), request)
}

/// One of the recorder's keys was pressed. Only the recorder registers any,
/// and only while it records, so a press is always for the take under way.
#[cfg(target_os = "macos")]
pub fn key_pressed(app: &AppHandle, shortcut: &tauri_plugin_global_shortcut::Shortcut) {
    native::key_pressed(app, shortcut);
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
    fn the_bar_goes_to_its_page_and_what_it_may_ask_for_and_nowhere_else() {
        assert_eq!(bar_url(), "duct-recorder://localhost/bar?count=3");
        assert_eq!(nav(&bar_url()), BarNavigation::Page);
        assert_eq!(nav("duct-recorder://localhost/stop"), BarNavigation::Stop);
        assert_eq!(nav("duct-recorder://localhost/restart"), BarNavigation::Again);
        assert_eq!(nav("duct-recorder://localhost/discard"), BarNavigation::Discard);
        assert_eq!(nav("duct-recorder://localhost/drag"), BarNavigation::Drag);
        assert_eq!(nav("duct-recorder://localhost/mark"), BarNavigation::Mark);
        assert_eq!(nav("duct-recorder://localhost/mute"), BarNavigation::Mute);
        assert_eq!(nav("duct-recorder://localhost/pause"), BarNavigation::Pause);
        assert_eq!(nav("duct-recorder://localhost/resume"), BarNavigation::Resume);
        assert_eq!(nav("duct-recorder://localhost/sound"), BarNavigation::Sound);
        assert_eq!(nav("duct-recorder://localhost/camera"), BarNavigation::Camera);
        assert_eq!(nav("duct-recorder://localhost/size?w=396&h=48"), BarNavigation::Size(396.0, 48.0));
        for elsewhere in ["duct-recorder://localhost/other", "https://app.getduct.ai/", "tauri://localhost/index.html", "file:///etc/hosts", "javascript:void(0)"] {
            assert_eq!(nav(elsewhere), BarNavigation::Refuse, "{elsewhere}");
        }
    }

    #[test]
    fn the_bar_is_only_ever_a_size_a_bar_can_be() {
        // Too big to be a bar, too small to press, half said, or not a number.
        for wrong in ["w=5000&h=48", "w=396&h=2000", "w=10&h=48", "w=396&h=4", "w=396", "h=48", "", "w=NaN&h=48", "w=inf&h=48", "w=-396&h=48", "w=wide&h=tall"] {
            assert_eq!(nav(&format!("duct-recorder://localhost/size?{wrong}")), BarNavigation::Refuse, "{wrong}");
        }
        let (least, most) = (BAR_SMALLEST, BAR_LARGEST);
        assert_eq!(nav(&format!("duct-recorder://localhost/size?w={}&h={}", least.0, least.1)), BarNavigation::Size(least.0, least.1));
        assert_eq!(nav(&format!("duct-recorder://localhost/size?w={}&h={}", most.0, most.1)), BarNavigation::Size(most.0, most.1));
        // What it opens at is one of them.
        assert_eq!(nav(&format!("duct-recorder://localhost/size?w={}&h={}", BAR_FIRST.0, BAR_FIRST.1)), BarNavigation::Size(BAR_FIRST.0, BAR_FIRST.1));
    }

    #[test]
    fn the_bar_is_one_document_that_fetches_nothing() {
        for fetch in ["src=", "<link", "url(", "http:", "https:", "@import", "fetch(", "__TAURI", "innerHTML", "eval("] {
            assert!(!BAR_HTML.contains(fetch), "the bar's page holds {fetch}");
        }
        assert_eq!(bar_response("/bar").status(), 200);
        assert_eq!(bar_response("/stop").status(), 404);
    }

    #[test]
    fn every_address_the_bar_goes_to_is_one_the_guard_knows() {
        // The page makes an address in one place, `go`, from the scheme and a
        // path; every path it is ever handed is spelled in the page.
        assert_eq!(BAR_HTML.matches(BAR_SCHEME).count(), 1, "one place makes an address");
        assert!(BAR_HTML.contains(&format!("location.href = \"{BAR_SCHEME}://localhost/\" + path")));
        for path in [BAR_STOP, BAR_AGAIN, BAR_DISCARD, BAR_DRAG, BAR_MARK, BAR_MUTE, BAR_PAUSE, BAR_RESUME, BAR_SOUND, BAR_CAMERA] {
            let name = path.trim_start_matches('/');
            assert!(BAR_HTML.contains(&format!("\"{name}\"")) || BAR_HTML.contains(&format!("go:{name}")), "the page asks for {name}");
            assert_ne!(nav(&format!("{BAR_SCHEME}://localhost{path}")), BarNavigation::Refuse);
        }
        assert!(BAR_HTML.contains("`size?w=${"), "and says its size the way the guard reads it");
    }

    #[test]
    fn the_bar_answers_everything_the_shell_says_to_it() {
        for said in [BAR_RECORDING.to_string(), BAR_SAVING.to_string(), BAR_SHRINK.to_string(), BAR_ASK_AGAIN.to_string(), bar_counting(), bar_level(0.5), bar_side(true), bar_marked(2), bar_muted(true), bar_paused(true, 4.0), bar_talking(true), bar_sound(false), bar_camera(false)] {
            let name = said.split('(').next().unwrap();
            assert!(BAR_HTML.contains(&format!("function {name}(")), "the page has {name}");
        }
        assert_eq!(bar_counting(), "counting(3)");
        assert_eq!(bar_level(7.0), "level(1.00)");
        assert_eq!(bar_level(f64::NAN), "level(0.00)");
        assert_eq!((bar_side(true), bar_side(false)), ("side('top')".to_string(), "side('bottom')".to_string()));
        // The clock the bar shows while paused is the shell's, to a tenth of a second.
        assert_eq!((bar_paused(true, 12.34), bar_paused(false, f64::NAN)), ("paused(true, 12.3)".to_string(), "paused(false, 0.0)".to_string()));
    }

    #[test]
    fn the_bar_lists_every_key_it_has_and_no_other() {
        // The keys are registered in `mac.rs`; this holds the page to the same six.
        for keys in ["<b>⌘</b><b>⇧</b><b>2</b>", "<b>⌥</b><b>⇧</b><b>R</b>", "<b>⌥</b><b>⇧</b><b>H</b>", "<b>⌥</b><b>⇧</b><b>F</b>", "<b>⌥</b><b>⇧</b><b>M</b>", "<b>⌥</b><b>⇧</b><b>P</b>"] {
            assert!(BAR_HTML.contains(keys), "the page lists {keys}");
        }
        let listed = BAR_HTML.split("id=\"keys\"").nth(1).and_then(|rest| rest.split("</div>\n\n").next()).expect("the list of keys");
        assert_eq!(listed.matches("class=\"key\"").count(), BAR_KEYS.len());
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
        assert_eq!(take_notes(video, &[], None, None, &[], &[], &[]), json!({ "version": 1, "video": "2026-12-09 at 20.31.07.mp4" }));
        assert_eq!(
            take_notes(video, &[(&beside(video, "voice.mp4"), 74)], Some((&beside(video, "camera.mov"), -12, &[])), Some(vec![]), &[], &[], &[]),
            json!({
                "version": 1, "video": "2026-12-09 at 20.31.07.mp4",
                "voice": { "file": "2026-12-09 at 20.31.07.voice.mp4", "startsAfterMs": 74 },
                "camera": { "file": "2026-12-09 at 20.31.07.camera.mov", "startsAfterMs": -12 },
                "clicks": []
            })
        );
    }

    #[test]
    fn a_mark_is_a_moment_of_the_video_and_a_second_press_is_the_same_one() {
        let began = Instant::now();
        let at = |ms: u64| began + Duration::from_millis(ms);
        // The first press marks; one inside a second of it is the same moment.
        assert!(marks_another(&[], at(0)));
        assert!(!marks_another(&[at(4_000)], at(4_600)));
        assert!(marks_another(&[at(4_000)], at(5_000)));
        // However long the take, there is an end to them.
        assert!(!marks_another(&vec![began; MAX_MARKS], at(60_000)));

        // In the file: only the ones the video has, in the order they were made.
        assert_eq!(marks_in_video(&[-200, 1_500, 42_000, 61_000], 60_000), vec![1_500, 42_000]);
        assert_eq!(marks_in_video(&vec![10; MAX_MARKS + 5], 60_000).len(), MAX_MARKS);
        let video = "recordings/a.mp4";
        assert_eq!(take_notes(video, &[], None, None, &[1_500, 42_000], &[], &[]), json!({ "version": 1, "video": "a.mp4", "marks": [1_500, 42_000] }));
    }

    #[test]
    fn talking_into_a_muted_mic_is_a_second_of_voice_and_not_one_cough() {
        let start = Instant::now();
        // A reading every eighth of a second, as the meter is read.
        let at = |reading: u64| start + Duration::from_millis(125 * reading);
        let hear = |levels: &[f64]| {
            let mut talking = Talking::default();
            levels.iter().enumerate().map(|(i, level)| talking.hears(*level, at(i as u64))).collect::<Vec<_>>()
        };
        let (voice, room) = (0.55, 0.05);

        // A quiet room, a door, a cough of three readings: nobody is talking.
        assert!(hear(&[room; 40]).iter().all(|said| !said));
        assert!(hear(&[room, 0.9, room, room, room, room, room, room, room]).iter().all(|said| !said));
        assert!(hear(&[room, voice, voice, voice, room, room, room, room, room, room, room, room]).iter().all(|said| !said));
        // Words with gaps between them: said by the fourth loud reading in a second.
        assert_eq!(hear(&[voice, room, voice, voice, room, voice, voice]), [false, false, false, false, false, true, true]);
        // Just under the level is not a voice, and a level that is no number is no reading.
        assert!(hear(&[TALKING_LEVEL - 0.01; 16]).iter().all(|said| !said));
        assert!(hear(&[f64::NAN; 16]).iter().all(|said| !said));

        // They stop: the bar goes on saying it for three seconds, then stops.
        let mut talking = Talking::default();
        for reading in 0..8 {
            talking.hears(voice, at(reading));
        }
        assert!(talking.hears(room, at(8)));
        assert!(talking.hears(room, at(7) + TALKING_QUIET - Duration::from_millis(1)));
        assert!(!talking.hears(room, at(7) + TALKING_QUIET));
        // And a single word after that is one reading again, not talking.
        assert!(!talking.hears(voice, at(7) + TALKING_QUIET + Duration::from_millis(125)));
        // While they are taken for talking, one more loud reading keeps it said.
        let mut talking = Talking::default();
        for reading in 0..8 {
            talking.hears(voice, at(reading));
        }
        for reading in 8..28 {
            talking.hears(room, at(reading));
        }
        assert!(talking.hears(voice, at(28)));
        assert!(talking.hears(room, at(28) + TALKING_QUIET - Duration::from_millis(1)));
        // Unmuted or paused, it is forgotten.
        talking.forgets();
        assert!(!talking.hears(room, at(29)));
    }

    #[test]
    fn a_voice_that_was_muted_is_in_files_one_after_another() {
        let video = "recordings/a.mp4";
        // Muted from 0:20 to 0:31: the first file ends, and the next begins 31.25 s into the video.
        let voice = [("recordings/a.voice.mp4", 74), ("recordings/a.voice-2.mp4", 31_250), ("recordings/a.voice-3.mp4", 95_010)];
        assert_eq!(
            take_notes(video, &voice, None, None, &[], &[], &[]),
            json!({
                "version": 1, "video": "a.mp4",
                // The first is where a reader has always looked; the rest are under it.
                "voice": { "file": "a.voice.mp4", "startsAfterMs": 74, "then": [
                    { "file": "a.voice-2.mp4", "startsAfterMs": 31_250 },
                    { "file": "a.voice-3.mp4", "startsAfterMs": 95_010 },
                ] },
            })
        );
        // Never muted, the take file is the one it always was.
        assert_eq!(take_notes(video, &voice[..1], None, None, &[], &[], &[])["voice"], json!({ "file": "a.voice.mp4", "startsAfterMs": 74 }));
        assert_eq!(beside(video, "voice-2.mp4"), "recordings/a.voice-2.mp4");
    }

    #[test]
    fn a_paused_take_is_its_stretches_end_to_end_and_a_pause_is_nowhere_in_it() {
        let wall = Instant::now();
        let at = |ms: u64| wall + Duration::from_millis(ms);
        let ms = Duration::from_millis;
        // Recorded for 10 s, paused for 20, recorded for 5 more, paused again, and 3 more.
        let take = Stretches::new(vec![(at(1_000), ms(10_000)), (at(31_000), ms(5_000)), (at(60_000), ms(3_000))]);
        assert_eq!(take.length(), ms(18_000));
        assert_eq!((take.starts(0), take.starts(1), take.starts(2)), (ms(0), ms(10_000), ms(15_000)));
        assert_eq!(take.pauses(), vec![10_000, 15_000]);

        // A moment in a stretch is that far into it, after everything recorded before.
        assert_eq!(take.at(at(1_000)), Some(0));
        assert_eq!(take.at(at(4_500)), Some(3_500));
        assert_eq!(take.at(at(33_000)), Some(12_000));
        assert_eq!(take.at(at(63_000)), Some(18_000));
        // One in a pause, before the first picture or after the last is in no video.
        for nowhere in [0, 500, 11_001, 20_000, 30_999, 36_001, 63_001, 90_000] {
            assert_eq!(take.at(at(nowhere)), None, "{nowhere}");
        }

        // A file begun for a stretch sits that long after the stretch's first picture:
        // a voice 80 ms into the second, a camera a second before the first.
        assert_eq!(take.beside(1, at(31_080)), Some(10_080));
        assert_eq!(take.beside(0, at(0)), Some(-1_000));
        assert_eq!(take.beside(3, at(0)), None);

        // Where the bar was put while paused is where it is when the next stretch begins.
        assert_eq!(take.from(at(200)), -800);
        assert_eq!(take.from(at(4_500)), 3_500);
        assert_eq!(take.from(at(20_000)), 10_000);
        assert_eq!(take.from(at(40_000)), 15_000);
        assert_eq!(take.from(at(90_000)), 18_000);

        // Never paused, a take is one stretch, and its file says nothing of pauses.
        let plain = Stretches::new(vec![(at(1_000), ms(8_000))]);
        assert_eq!((plain.at(at(3_000)), plain.at(at(9_500)), plain.beside(0, at(1_074))), (Some(2_000), None, Some(74)));
        assert!(plain.pauses().is_empty());
        assert_eq!(take_notes("recordings/a.mp4", &[], None, None, &[], &plain.pauses(), &[]), json!({ "version": 1, "video": "a.mp4" }));
        assert_eq!(take_notes("recordings/a.mp4", &[], None, None, &[], &take.pauses(), &[]), json!({ "version": 1, "video": "a.mp4", "pauses": [10_000, 15_000] }));
        // The stretches the computer's sound was switched off for, each from and to: the files without
        // it, and two of them that meet (a pause with the sound off) are one stretch.
        let file = |at: u64, lasts: u64, sound: bool| (ms(at), ms(lasts), sound);
        assert_eq!(sound_off(&[file(0, 4_000, true), file(4_000, 5_500, false), file(9_500, 2_500, true), file(12_000, 400, false), file(12_400, 600, false), file(13_000, 2_000, true)]), [(4_000, 9_500), (12_000, 13_000)]);
        assert!(sound_off(&[file(0, 4_000, true)]).is_empty());
        // The camera's file is one file, and the stretches the camera was off for are listed under it.
        assert_eq!(
            take_notes("recordings/a.mp4", &[], Some(("recordings/a.camera.mov", -412, &[(8_000, 21_500)])), None, &[], &[], &[])["camera"],
            json!({ "file": "a.camera.mov", "startsAfterMs": -412, "off": [[8_000, 21_500]] })
        );
        // A camera's file in its part, which began at 1.0 s and is 8 s long. Begun 400 ms ahead of the
        // picture, it starts that far in and runs the part's length; switched off at 4.0 s, three seconds.
        let part = (at(1_000), ms(8_000));
        assert_eq!(filmed_in(part, at(600), None), Some((ms(400), ms(8_000), ms(0))));
        assert_eq!(filmed_in(part, at(600), Some(at(4_000))), Some((ms(400), ms(3_000), ms(0))));
        // Switched on again at 6.5 s: its own start, 5.5 s into the part, to the part's end or to the next off.
        assert_eq!(filmed_in(part, at(6_500), None), Some((ms(0), ms(2_500), ms(5_500))));
        assert_eq!(filmed_in(part, at(6_500), Some(at(7_000))), Some((ms(0), ms(500), ms(5_500))));
        // Ended after the part did, it is cut to the part; with nothing of the part in it, it is none.
        assert_eq!(filmed_in(part, at(6_500), Some(at(20_000))), Some((ms(0), ms(2_500), ms(5_500))));
        assert_eq!(filmed_in(part, at(600), Some(at(900))), None);
        assert_eq!(filmed_in(part, at(9_500), None), None);
        // Off and on again as moments of the video: never on again is off to the end, off and on inside
        // one pause is no time at all, two that meet are one, and none is outside the video.
        assert_eq!(stretches_off(&[(8_000, Some(21_500)), (30_000, Some(30_000)), (40_000, Some(45_000)), (45_000, None)], 60_000), [(8_000, 21_500), (40_000, 60_000)]);
        assert_eq!(stretches_off(&[(-300, Some(2_000)), (58_000, Some(70_000))], 60_000), [(0, 2_000), (58_000, 60_000)]);
        assert!(stretches_off(&[], 60_000).is_empty());
        assert_eq!(take_notes("recordings/a.mp4", &[], None, None, &[], &[], &[(4_000, 9_500), (12_000, 13_000)]), json!({ "version": 1, "video": "a.mp4", "soundOff": [[4_000, 9_500], [12_000, 13_000]] }));
    }

    #[test]
    fn the_clock_counts_what_was_recorded_and_stands_still_in_a_pause() {
        let began = Instant::now();
        let at = |seconds: u64| began + Duration::from_secs(seconds);
        let clock = Clock::started(began);
        assert_eq!((clock.at(at(7)), clock.is_paused()), (Duration::from_secs(7), false));
        let paused = clock.paused(at(10));
        assert_eq!((paused.at(at(10)), paused.at(at(95)), paused.is_paused()), (Duration::from_secs(10), Duration::from_secs(10), true));
        // Paused twice is paused once, and so is going on twice.
        assert_eq!(paused.paused(at(50)), paused);
        let going = paused.resumed(at(100));
        assert_eq!((going.at(at(104)), going.is_paused()), (Duration::from_secs(14), false));
        assert_eq!(going.resumed(at(103)), going);
    }

    #[test]
    fn a_paused_take_names_its_parts_beside_the_video_and_keeps_room_for_its_voice() {
        let video = "recordings/a.mp4";
        assert_eq!(beside(video, &part_ending(false, 2)), "recordings/a.part-2.mp4");
        assert_eq!(beside(video, &part_ending(true, 3)), "recordings/a.camera.part-3.mov");
        assert_eq!((beside(video, joined_ending(false)), beside(video, joined_ending(true))), ("recordings/a.joined.mp4".to_string(), "recordings/a.camera.joined.mov".to_string()));
        assert_eq!(beside(video, &voice_ending(2)), "recordings/a.voice-2.mp4");

        // A take that can still go on after 49 pauses needs a file of the voice for each:
        // muting is refused once unmuting would leave too few.
        assert!(voice_has_room(1, 1));
        assert!(voice_has_room(MAX_VOICE_FILES - MAX_PARTS, 1));
        assert!(!voice_has_room(MAX_VOICE_FILES - MAX_PARTS + 1, 1));
        // In its last part it can use every file there is, but one for the unmute.
        assert!(voice_has_room(MAX_VOICE_FILES - 1, MAX_PARTS));
        assert!(!voice_has_room(MAX_VOICE_FILES, MAX_PARTS));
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
            clicks_in_video(&heard, 8_000, window, &[(-3_000, bar)]),
            vec![json!({ "ms": 1_000, "x": 0, "y": 0 }), json!({ "ms": 2_000, "x": 801, "y": 600 })]
        );
        // Bounded however long the take.
        let many = vec![(10, 500.0, 350.0); MAX_CLICKS + 5];
        assert_eq!(clicks_in_video(&many, 8_000, window, &[]).len(), MAX_CLICKS);
    }

    #[test]
    fn a_click_is_held_against_where_the_bar_was_then() {
        let window = Area { x: 0.0, y: 0.0, width: 1000.0, height: 800.0, scale: 1.0 };
        let at = |x: f64, y: f64| Area { x, y, width: 300.0, height: 48.0, scale: 1.0 };
        // Up before the video began, dragged to the top three seconds in.
        let bar = [(-3_000, at(350.0, 700.0)), (3_000, at(350.0, 40.0))];
        let heard = [
            (1_000, 400.0, 720.0), // on the bar, where it began
            (2_000, 400.0, 60.0),  // where it will be: nothing is there yet
            (4_000, 400.0, 720.0), // where it was: it has gone
            (5_000, 400.0, 60.0),  // on the bar, where it is now
        ];
        assert_eq!(clicks_in_video(&heard, 8_000, window, &bar), vec![json!({ "ms": 2_000, "x": 400, "y": 60 }), json!({ "ms": 4_000, "x": 400, "y": 720 })]);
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
        let clock = Clock::started(now - Duration::from_secs(3));
        assert_eq!(view(&Phase::Recording { clock }, now), json!({ "phase": "recording", "seconds": 3.0, "paused": false }));
        // Paused a second ago, the clock stands where it stood then.
        assert_eq!(view(&Phase::Recording { clock: clock.paused(now - Duration::from_secs(1)) }, now), json!({ "phase": "recording", "seconds": 2.0, "paused": true }));
        let saved = Saved { grant_id: "g1".into(), path: "recordings/a.mp4".into(), seconds: 12.5, tracks: vec!["screen"], modified_ms: 9, marks: 2, mutes: 1, pauses: 3, sound_switches: 4, camera_switches: 5 };
        assert_eq!(
            view(&Phase::Saved(saved.clone()), now),
            json!({ "phase": "saved", "file": { "grantId": "g1", "path": "recordings/a.mp4", "seconds": 12.5, "tracks": ["screen"], "modified": 9, "marks": 2, "mutes": 1, "pauses": 3, "soundSwitches": 4, "cameraSwitches": 5 } })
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

    #[test]
    fn every_key_is_one_the_page_has_a_cap_for() {
        // `RecordKey` in the page, read here so the two cannot drift apart.
        let page = include_str!("../../../../app/src/lib/recorder.js");
        let named = page.split("export const RecordKey = Object.freeze({").nth(1).and_then(|rest| rest.split("});").next()).expect("the page's RecordKey");
        for key in BAR_KEYS {
            assert!(named.contains(&format!("\"{}\"", key.as_str())), "the page knows {}", key.as_str());
        }
        assert_eq!(named.matches(": \"").count(), BAR_KEYS.len(), "and no key the shell does not have");
        assert_eq!(recorder_access()["keys"].as_array().map(Vec::len), if native::supported() { Some(BAR_KEYS.len()) } else { None });
    }
}
