//! The recorder on a Mac: Apple's picker, Apple's capture and Apple's file
//! writer (ScreenCaptureKit, macOS 15 or later). Nothing here encodes video
//! or mixes sound.
//!
//! What a real Mac taught, which this file is built on
//! (docs/engineering/2026-12-09-native-recorder-spike.md):
//!
//! - A filter from the picker records with no Screen Recording grant, so
//!   this never lists a person's windows itself.
//! - A window or an app carries only its own sound, a screen all of it. That
//!   follows from the pick, so there is no setting for it.
//! - Apple's writer mixes the mic into the video's one sound track. So the
//!   voice gets a second stream of the same pick, as small and slow as a
//!   stream may be, with a writer of its own: the mic alone, in its own file.
//! - A camera takes up to seconds to wake, and its file begins about a second
//!   after it is asked to. So it is woken and recording before the countdown
//!   ends, and the screen starts after it: the take has the person's face from
//!   its first moment, and the editor skips what came before.
//! - The file begins a moment after capture is asked to start (23 to 683 ms
//!   in the test). Anything timed against the video is timed from the
//!   writer's own start signal, never from the ask: the voice's gap, the
//!   camera's and the clicks all are.
//! - macOS measures a click and the picked area the same way, in points from
//!   the top left of the main screen, so a click maps to the video's pixels
//!   by the area alone. The area is read when the take starts: a window
//!   moved during a take puts its later clicks where it was.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use objc2::rc::Retained;
use objc2::runtime::AnyObject;
use objc2::{class, msg_send};
use screencapturekit::content_sharing_picker::{
    SCContentSharingPicker, SCContentSharingPickerConfiguration, SCContentSharingPickerMode, SCPickedSource, SCPickerOutcome, SCPickerResult,
};
use screencapturekit::error::{SCError, SCStreamErrorCode};
use screencapturekit::prelude::*;
use screencapturekit::recording_output::{RecordingCallbacks, SCRecordingOutput, SCRecordingOutputConfiguration, SCRecordingOutputFileType};
use serde_json::{json, Value};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Modifiers, Shortcut};

use super::camera::{self, Camera};
use super::{
    bar_counting, bar_level, bar_marked, bar_navigation, bar_url, clicks, clicks_in_video, count_down, island, made_by_duct, marks_another, marks_in_video, mic, set_phase, take_for, take_notes, tracks, Access,
    Area, BarKey, BarNavigation, Code,
    Phase, Picks, Saved, StartRequest, Take, Target, BAR_ASK_AGAIN, BAR_FIRST, BAR_LABEL, BAR_RECORDING, BAR_SAVING, BAR_SHRINK, COUNTDOWN,
};

/// The first macOS whose writer saves a stream straight to a file.
const FIRST_MACOS: u32 = 15;

/// How long the picker may stay open before the page is told nothing was
/// picked. The picker is the person's to close; this only frees the command.
const PICK_WAIT: Duration = Duration::from_secs(10 * 60);

/// How long the writer has to finish the file once it is asked to stop.
const SAVE_WAIT: Duration = Duration::from_secs(20);

/// How long a camera has to wake before the start is given up. Past the
/// countdown the bar says it is still waiting.
const CAMERA_WAIT: Duration = Duration::from_secs(15);

/// Less room than this in the folder and a recording is not started: a busy
/// screen writes about 240 MB a minute, and a file that runs out of disk
/// mid-sentence is worse than a clear no.
const ROOM_TO_START: u64 = 1024 * 1024 * 1024;

/// How often the bar's meter is told how loud the mic is.
const LEVEL_EVERY: Duration = Duration::from_millis(125);

/// AppKit's `NSWindowSharingNone`: a window no capture may read. What
/// `content_protected` asks for, and what `in_no_picture` reads back.
const SHARING_NONE: usize = 0;

/// How long the main thread has to say how the bar's window is shared.
const BAR_CHECK_WAIT: Duration = Duration::from_secs(2);

/// What the picker handed back: the filter is the permission, so it is kept
/// here and only its id goes to the page.
struct Picked {
    filter: SCContentFilter,
    size: (u32, u32),
    /// When it was chosen. A start that is called off puts the pick back with
    /// the age it had.
    made: Instant,
}

static PICKS: Mutex<Picks<Picked>> = Mutex::new(Picks::new());

/// The voice's stream is a picture nobody looks at: the smallest and slowest
/// a stream may be, since only its mic is wanted.
const VOICE_PICTURE: (u32, u32, u32) = (16, 16, 1);

/// The recording under way. Each stream and its writer live here until the
/// watcher sees the files finished, since dropping either ends a file early.
struct Running {
    stream: SCStream,
    _output: SCRecordingOutput,
    voice: Option<(SCStream, SCRecordingOutput)>,
    camera: Option<Camera>,
    shared: Arc<Shared>,
}

impl Running {
    fn stop_streams(&self) {
        let _ = self.stream.stop_capture();
        if let Some((voice, _)) = &self.voice {
            let _ = voice.stop_capture();
        }
        if let Some(camera) = &self.camera {
            camera.stop();
        }
    }
}

#[derive(Default)]
struct Shared {
    /// When the writer said the file began: what the length is measured from.
    began: OnceLock<Instant>,
    /// When the voice's writer said its file began. The gap between the two
    /// is what lines the voice up with the picture.
    voice_began: OnceLock<Instant>,
    /// When the camera's writer said its file began, for the same reason.
    camera_began: OnceLock<Instant>,
    /// When Stop was asked for, by the page, the bar or the shortcut.
    asked: OnceLock<Instant>,
    /// What becomes of the take once its files are whole: said once, by
    /// whoever asked first. A later press never turns a take the person
    /// threw away into one that is kept, or the other way round.
    fate: OnceLock<Fate>,
    /// The take is over: what was running beside it (the meter) ends.
    over: AtomicBool,
    /// The moments the person marked, oldest first (`mark`).
    marks: Mutex<Vec<Instant>>,
}

/// What becomes of a take when it is stopped.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Fate {
    /// Stop: it is saved.
    Keep,
    /// Start again: it goes to the Trash and a new one counts down.
    Again,
    /// Discard: it goes to the Trash.
    Discard,
}

/// What the watcher does once a take's files have ended.
#[derive(Debug, PartialEq, Eq)]
enum Then {
    /// Keep what was written and tell the page how it ended.
    Save,
    /// Throw it away and count down to a new one.
    Again,
    /// Throw it away: nothing happened that the page needs telling.
    Gone,
    /// Throw it away, and say the recorder failed: it was to start again,
    /// and a recorder that just broke is not started again unasked.
    Broken,
}

/// Start again and Discard are the person's word, so they hold however the
/// files ended: a take they threw away is never kept because a writer
/// failed on the way out. A take nobody stopped is kept, whatever was being
/// decided when it ended.
fn then(said: Option<Fate>, asked: bool, whole: bool) -> Then {
    match (said.filter(|_| asked), whole) {
        (None | Some(Fate::Keep), _) => Then::Save,
        (Some(Fate::Discard), _) => Then::Gone,
        (Some(Fate::Again), true) => Then::Again,
        (Some(Fate::Again), false) => Then::Broken,
    }
}

static RUNNING: Mutex<Option<Running>> = Mutex::new(None);

/// A start is under way: from the ask, through the countdown, to the first
/// frame. `RUNNING` is empty all that time and its lock free, so Stop can be
/// heard; `CANCELLED` is where Stop says so.
static STARTING: AtomicBool = AtomicBool::new(false);
static CANCELLED: AtomicBool = AtomicBool::new(false);

/// Which start the bar on the screen belongs to. A watcher finishing an
/// older take's files closes the bar only if it is still its own: never one
/// a newer start has put up since.
static BAR_OF: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

/// A take is being recorded or written: from the first frame until every file
/// of it is whole. What the app's quit waits for.
static UNFINISHED: AtomicBool = AtomicBool::new(false);

/// Holds `STARTING` for as long as a start takes, however it ends.
struct Starting;

impl Starting {
    /// None when another start is under way.
    fn begin() -> Option<Self> {
        if STARTING.swap(true, Ordering::SeqCst) {
            return None;
        }
        CANCELLED.store(false, Ordering::SeqCst);
        Some(Self)
    }

    /// The claim Start again made when it was pressed (`end_with`), taken up
    /// by the watcher: held until the new take records, or let go.
    fn claimed() -> Self {
        Self
    }
}

impl Drop for Starting {
    fn drop(&mut self) {
        STARTING.store(false, Ordering::SeqCst);
    }
}

/// What the writers and the stream tell the watcher.
enum Event {
    Finished,
    Failed,
    /// The stream ended by itself: the window closed, the screen went away.
    StreamEnded,
    /// The person stopped it from macOS's own controls, in the menu bar.
    StoppedInMacos,
    VoiceFinished,
    /// The voice's file stopped being written: the mic was unplugged, or
    /// macOS took it away.
    VoiceFailed,
    CameraFinished,
    /// The camera's file ended broken.
    CameraFailed,
}

/// The keys that work from any app while a recording runs, and what each
/// means. Stop is ⌘⇧2, beside macOS's own ⌘⇧3 to 5 for screenshots; the rest
/// are ⌥⇧ and a letter, which is what other recorders taught hands. While a
/// recording runs those letters do not reach the app being shown, so there
/// are as few as there are things to do. The bar's page lists the same ones
/// (`the_bar_lists_every_key_it_has_and_no_other`).
fn keys() -> [(Shortcut, BarKey); 4] {
    use tauri_plugin_global_shortcut::Code as Key;
    let with_option = |key| Shortcut::new(Some(Modifiers::ALT | Modifiers::SHIFT), key);
    [
        (Shortcut::new(Some(Modifiers::SUPER | Modifiers::SHIFT), Key::Digit2), BarKey::Stop),
        (with_option(Key::KeyR), BarKey::Again),
        (with_option(Key::KeyH), BarKey::Shrink),
        (with_option(Key::KeyF), BarKey::Mark),
    ]
}

fn hold_keys(app: &AppHandle) {
    for (key, _) in keys() {
        // Already held, when a take starts again: that is the same answer.
        let _ = app.global_shortcut().register(key);
    }
}

fn let_keys_go(app: &AppHandle) {
    for (key, _) in keys() {
        let _ = app.global_shortcut().unregister(key);
    }
}

/// One of them was pressed. Stop stops and Mark marks; the others are the
/// bar's to show, since starting again asks first and shrinking is how the
/// bar looks.
pub fn key_pressed(app: &AppHandle, pressed: &Shortcut) {
    let Some((_, key)) = keys().into_iter().find(|(key, _)| key == pressed) else {
        return;
    };
    match key {
        BarKey::Stop => stop(app),
        BarKey::Again => tell_bar(app, BAR_ASK_AGAIN),
        BarKey::Shrink => tell_bar(app, BAR_SHRINK),
        BarKey::Mark => mark(app, Instant::now()),
    }
}

fn tell_bar(app: &AppHandle, said: &str) {
    if let Some(bar) = app.get_webview_window(BAR_LABEL) {
        let _ = bar.eval(said);
    }
}

pub fn supported() -> bool {
    crate::macos::version().is_some_and(|(major, _)| major >= FIRST_MACOS)
}

fn new_id() -> Option<String> {
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).ok()?;
    Some(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

/// Open Apple's picker and wait for the choice. The picker answers on the
/// main thread, so it is shown from there while this command waits off it.
pub fn pick(app: &AppHandle) -> Result<Value, Code> {
    if !supported() {
        return Err(Code::Failed);
    }
    let (tx, rx) = mpsc::channel();
    app.run_on_main_thread(move || {
        let mut config = SCContentSharingPickerConfiguration::new();
        config.set_allowed_picker_modes(&[
            SCContentSharingPickerMode::SingleDisplay,
            SCContentSharingPickerMode::SingleWindow,
            SCContentSharingPickerMode::SingleApplication,
        ]);
        SCContentSharingPicker::set_active(true);
        SCContentSharingPicker::show(&config, move |outcome| {
            let _ = tx.send(outcome);
        });
    })
    .map_err(|_| Code::Failed)?;

    let outcome = match rx.recv_timeout(PICK_WAIT) {
        Ok(outcome) => outcome,
        Err(_) => return Ok(Value::Null),
    };
    // Back to the set-up the person came from, whatever they chose.
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.set_focus();
    }
    match outcome {
        SCPickerOutcome::Picked(result) => {
            let id = new_id().ok_or(Code::Failed)?;
            let described = describe(&result, &id);
            let picked = Picked { filter: result.filter(), size: result.pixel_size(), made: Instant::now() };
            PICKS.lock().map_err(|_| Code::Failed)?.put(id, picked.made, picked);
            Ok(described)
        }
        SCPickerOutcome::Cancelled => Ok(Value::Null),
        SCPickerOutcome::Error(_) => Err(Code::Failed),
    }
}

/// The pick in the page's shape. A name is sent only where macOS has one (an
/// app's): the shell holds no words of its own, so a screen goes without and
/// the page says "Screen" in the reader's language.
fn describe(result: &SCPickerResult, id: &str) -> Value {
    let (width, height) = result.pixel_size();
    match result.source() {
        SCPickedSource::Window(title) => {
            let app = result.windows().first().and_then(|w| w.owning_application()).map(|a| a.application_name()).filter(|n| !n.is_empty());
            let title = Some(title).filter(|t| !t.is_empty());
            // An app with no name is still a window with a title; lead with what there is.
            let (name, detail) = match (app, title) {
                (Some(app), title) => (Some(app), title),
                (None, title) => (title, None),
            };
            json!({ "id": id, "kind": "window", "name": name, "detail": detail })
        }
        SCPickedSource::Application(name) => json!({ "id": id, "kind": "app", "name": Some(name).filter(|n| !n.is_empty()) }),
        SCPickedSource::Display(_) | SCPickedSource::Unknown => json!({ "id": id, "kind": "screen", "detail": format!("{width} × {height}") }),
    }
}

/// The samples go to the writer; the stream still wants somewhere to hand
/// each kind, or it drops them before the writer sees them.
struct Ignore;

impl SCStreamOutputTrait for Ignore {
    fn did_output_sample_buffer(&self, _sample: CMSampleBuffer, _of_type: SCStreamOutputType) {}
}

/// Tells the watcher when the stream ends without being asked to, and when
/// it was the person who ended it, from macOS.
struct Ended(mpsc::Sender<Event>);

impl SCStreamDelegateTrait for Ended {
    // Called before `stream_did_stop` for the same ending, so the watcher
    // hears who stopped it before it hears that it stopped.
    fn did_stop_with_error(&self, error: SCError) {
        if stopped_by_the_person(&error) {
            let _ = self.0.send(Event::StoppedInMacos);
        }
    }

    fn stream_did_stop(&self, _error: Option<String>) {
        let _ = self.0.send(Event::StreamEnded);
    }
}

/// macOS puts a Stop of its own in the menu bar while anything records the
/// screen. Pressed there, the stream ends with this one reason: the person
/// meant it, so the take is saved as if they had pressed Duct's Stop. Every
/// other ending the stream did not ask for is what was recorded going away.
fn stopped_by_the_person(error: &SCError) -> bool {
    matches!(error, SCError::SCStreamError { code: SCStreamErrorCode::UserStopped, .. })
}

/// A stream of `filter` with Apple's writer on it, ready to start: the
/// picture at its own size, the pointer in it, and the computer's sound when
/// asked for. Never the mic: Apple's writer would mix it into the one sound
/// track, so the voice gets a stream and a file of its own (`voice_capture`).
fn capture(filter: &SCContentFilter, size: (u32, u32), sound: bool, file: &Path, shared: &Arc<Shared>, tx: &mpsc::Sender<Event>) -> Result<(SCStream, SCRecordingOutput), Code> {
    let (width, height) = size;
    let config = SCStreamConfiguration::new()
        .with_width(width)
        .with_height(height)
        .with_fps(30)
        .with_shows_cursor(true)
        .with_captures_audio(sound)
        // Duct's own chimes are not part of anyone's demo.
        .with_excludes_current_process_audio(true)
        .with_captures_microphone(false);

    let output = SCRecordingOutputConfiguration::new().with_output_url(file).with_output_file_type(SCRecordingOutputFileType::MP4);
    let (began, finished, failed) = (shared.clone(), tx.clone(), tx.clone());
    let callbacks = RecordingCallbacks::new()
        .on_start(move || {
            let _ = began.began.set(Instant::now());
        })
        .on_finish(move || {
            let _ = finished.send(Event::Finished);
        })
        .on_fail(move |_reason| {
            let _ = failed.send(Event::Failed);
        });
    let recording = SCRecordingOutput::new_with_delegate(&output, callbacks).ok_or(Code::Failed)?;

    let mut stream = SCStream::new_with_delegate(filter, &config, Ended(tx.clone()));
    stream.add_output_handler(Ignore, SCStreamOutputType::Screen);
    if sound {
        stream.add_output_handler(Ignore, SCStreamOutputType::Audio);
    }
    stream.add_recording_output(&recording).map_err(|_| Code::Failed)?;
    Ok((stream, recording))
}

/// The voice: a second stream of the same pick that carries `mic` and
/// nothing else worth keeping, with a writer of its own.
fn voice_capture(filter: &SCContentFilter, mic: &str, file: &Path, shared: &Arc<Shared>, tx: &mpsc::Sender<Event>) -> Result<(SCStream, SCRecordingOutput), Code> {
    let (width, height, fps) = VOICE_PICTURE;
    let config = SCStreamConfiguration::new()
        .with_width(width)
        .with_height(height)
        .with_fps(fps)
        .with_shows_cursor(false)
        .with_captures_audio(false)
        .with_captures_microphone(true)
        .with_microphone_capture_device_id(mic);

    let output = SCRecordingOutputConfiguration::new().with_output_url(file).with_output_file_type(SCRecordingOutputFileType::MP4);
    let (began, finished, failed) = (shared.clone(), tx.clone(), tx.clone());
    let callbacks = RecordingCallbacks::new()
        .on_start(move || {
            let _ = began.voice_began.set(Instant::now());
        })
        .on_finish(move || {
            let _ = finished.send(Event::VoiceFinished);
        })
        .on_fail(move |_reason| {
            let _ = failed.send(Event::VoiceFailed);
        });
    let recording = SCRecordingOutput::new_with_delegate(&output, callbacks).ok_or(Code::Failed)?;

    let mut stream = SCStream::new(filter, &config);
    stream.add_output_handler(Ignore, SCStreamOutputType::Screen);
    stream.add_output_handler(Ignore, SCStreamOutputType::Microphone);
    stream.add_recording_output(&recording).map_err(|_| Code::Failed)?;
    Ok((stream, recording))
}

/// Wake the camera and start its file, on a thread of its own: both block.
/// Answers with the camera once the file has begun, and with none when it
/// could not. Called off meanwhile, nobody is there to take the camera: it is
/// put out here, and what it had written goes with it.
fn wake_camera(id: String, file: PathBuf, shared: &Arc<Shared>, events: &mpsc::Sender<Event>) -> mpsc::Receiver<Option<Camera>> {
    let (shared, events) = (shared.clone(), events.clone());
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let (begun, beginning) = mpsc::channel();
        let callbacks = camera::Callbacks {
            began: Box::new(move |ago| {
                let _ = shared.camera_began.set(Instant::now() - ago);
                let _ = begun.send(());
            }),
            finished: Box::new(move |whole| {
                let _ = events.send(if whole { Event::CameraFinished } else { Event::CameraFailed });
            }),
        };
        let camera = Camera::open(&id)
            .and_then(|mut camera| camera.record(&file, callbacks).then_some(camera))
            .filter(|_| beginning.recv_timeout(CAMERA_WAIT).is_ok());
        if let Err(unwanted) = tx.send(camera) {
            drop(unwanted);
            let _ = std::fs::remove_file(&file);
        }
    });
    rx
}

pub fn camera_access() -> Access {
    camera::access()
}

pub fn allow_camera() {
    camera::allow();
}

pub fn cameras() -> Vec<(String, String)> {
    camera::devices()
}

pub fn mic_access() -> Access {
    mic::access()
}

pub fn allow_mic() {
    mic::allow();
}

pub fn mics() -> Vec<(String, String)> {
    mic::devices()
}

pub fn mic_level(mic: Option<&str>) -> f64 {
    mic::level(mic)
}

pub fn mic_quiet() {
    mic::quiet();
}

pub fn input_allowed() -> bool {
    clicks::allowed()
}

pub fn allow_input() {
    clicks::allow();
}

/// Where the pick is on the screen now, and its pixels per point.
fn area_of(filter: &SCContentFilter) -> Area {
    let rect = filter.content_rect();
    Area { x: rect.origin.x, y: rect.origin.y, width: rect.size.width, height: rect.size.height, scale: f64::from(filter.point_pixel_scale()) }
}

pub fn start(app: &AppHandle, request: &StartRequest, take: &Take) -> Result<(), Code> {
    let _starting = Starting::begin().ok_or(Code::Busy)?;
    if RUNNING.lock().map_err(|_| Code::Failed)?.is_some() {
        return Err(Code::Busy);
    }
    if free_bytes(&take.video.file).is_some_and(|free| free < ROOM_TO_START) {
        return Err(Code::NoSpace);
    }
    // A voice or a camera is recorded only from a device this Mac has and
    // macOS has allowed: asked for any other way, the capture would put
    // macOS's prompt up itself, or record a track with nothing in it.
    let usable = |id: &String, access: Access, devices: Vec<(String, String)>| access == Access::Allowed && devices.iter().any(|(listed, _)| listed == id);
    if request.mic.as_ref().is_some_and(|mic| !usable(mic, mic::access(), mic::devices())) {
        return Err(Code::Failed);
    }
    if request.camera.as_ref().is_some_and(|camera| !usable(camera, camera::access(), camera::devices())) {
        return Err(Code::Failed);
    }
    let picked = PICKS.lock().map_err(|_| Code::Failed)?.take(&request.source, Instant::now()).ok_or(Code::Failed)?;

    // The bar first: a recording with no visible Stop is one this module
    // does not make, so no bar, no recording.
    let bar = BAR_OF.fetch_add(1, Ordering::SeqCst) + 1;
    open_bar(app)?;
    count_and_record(app, request, take, picked, bar).map_err(|(code, picked)| {
        end_bar(app);
        if code == Code::Cancelled {
            // Called off, not used: the person is back where they were.
            if let Ok(mut picks) = PICKS.lock() {
                picks.put(request.source.clone(), picked.made, picked);
            }
        }
        code
    })
}

/// Count down with the bar up, the camera waking meanwhile, then record, and
/// leave a watcher with the take. A start that does not happen hands the
/// pick back, and leaves nothing of the camera's: its file begins before the
/// take does, and with no take it is a video of someone who was told nothing
/// was recorded. The path was a new one a moment ago, so it is nobody else's.
fn count_and_record(app: &AppHandle, request: &StartRequest, take: &Take, picked: Picked, bar: u64) -> Result<(), (Code, Picked)> {
    match begin(app, request, take, &picked) {
        Ok((shared, events, area, listening)) => {
            let watch = Watch { app: app.clone(), shared, take: take.clone(), request: request.clone(), picked, area, listening, bar };
            std::thread::spawn(move || watch.until_done(&events));
            Ok(())
        }
        Err(code) => {
            if let Some(camera) = &take.camera {
                let _ = std::fs::remove_file(&camera.file);
            }
            Err((code, picked))
        }
    }
}

/// The counting and the starting: answers once every stream is running, with
/// what the watcher needs.
fn begin(app: &AppHandle, request: &StartRequest, take: &Take, picked: &Picked) -> Result<(Arc<Shared>, mpsc::Receiver<Event>, Area, bool), Code> {
    let shared = Arc::new(Shared::default());
    let (tx, rx) = mpsc::channel();
    let waking = match (&request.camera, &take.camera) {
        (Some(id), Some(target)) => Some(wake_camera(id.clone(), target.file.clone(), &shared, &tx)),
        _ => None,
    };
    let camera = count_down(waking.as_ref(), &CANCELLED, COUNTDOWN, CAMERA_WAIT)?;

    let mut running = RUNNING.lock().map_err(|_| Code::Failed)?;
    // Once more under the lock Stop takes: from here on it finds a recording.
    if CANCELLED.load(Ordering::SeqCst) {
        return Err(Code::Cancelled);
    }
    // And the bar is still up: nothing records without its Stop on the screen.
    if app.get_webview_window(BAR_LABEL).is_none() {
        return Err(Code::Failed);
    }

    // Read now and not before the countdown, in which a window may be moved.
    let area = area_of(&picked.filter);
    let (stream, recording) = capture(&picked.filter, picked.size, request.sound, &take.video.file, &shared, &tx)?;
    let voice = match (&request.mic, &take.voice) {
        (Some(mic), Some(target)) => Some(voice_capture(&picked.filter, mic, &target.file, &shared, &tx)?),
        _ => None,
    };
    // The meter has had the mic while the set-up was open; the take has it now.
    mic::quiet();

    let live = Running { stream, _output: recording, voice, camera, shared: shared.clone() };
    // Clicks are listened for only where macOS allows it, so a take never
    // lists a click track that heard nothing. Listening starts before the
    // video does; what came before the video's first frame is left out.
    let listening = request.clicks && clicks::allowed() && clicks::start();
    let started = live.stream.start_capture().is_ok() && live.voice.as_ref().is_none_or(|(voice, _)| voice.start_capture().is_ok());
    if !started {
        // Whichever did start is stopped, so nothing records without its bar.
        live.stop_streams();
        if listening {
            clicks::stop();
        }
        return Err(Code::Failed);
    }
    tell_bar(app, BAR_RECORDING);
    hold_keys(app);
    if let (Some(mic), true) = (&request.mic, live.voice.is_some()) {
        show_level(app, mic.clone(), &shared);
    }

    set_phase(Phase::Recording { started: Instant::now() });
    UNFINISHED.store(true, Ordering::SeqCst);
    *running = Some(live);
    Ok((shared, rx, area, listening))
}

/// Tell the bar how loud the mic is, a few times a second, for as long as
/// this take is being recorded: a voice that is not being heard shows in the
/// first second, not when the take is played back. The level only: the
/// meter keeps no sound (`mic.rs`).
fn show_level(app: &AppHandle, mic: String, shared: &Arc<Shared>) {
    let (app, shared) = (app.clone(), shared.clone());
    std::thread::spawn(move || {
        while !shared.over.load(Ordering::SeqCst) && shared.asked.get().is_none() {
            tell_bar(&app, &bar_level(mic::level(Some(&mic))));
            std::thread::sleep(LEVEL_EVERY);
        }
        mic::quiet();
    });
}

/// Ask the recording to stop. The watcher finishes the job when the writers
/// say their files are whole. Asked while it still counts down, the start is
/// called off and nothing was recorded. Never from the main thread: a
/// camera's file ends there, and this waits for it.
pub fn stop(app: &AppHandle) {
    end_with(app, Fate::Keep);
}

/// Mark the moment `at` in the take being recorded: a place the person wants
/// to find again when they edit it. It changes nothing in the recording. The
/// bar is told how many there are now, so a press that was heard is seen.
/// Nothing to mark while it counts down, before the video's first frame, or
/// once it has been asked to stop: the count the bar shows is the count the
/// take file will hold.
pub fn mark(app: &AppHandle, at: Instant) {
    let Ok(running) = RUNNING.lock() else {
        return;
    };
    let Some(shared) = running.as_ref().map(|running| &running.shared) else {
        return;
    };
    if shared.asked.get().is_some() || !shared.began.get().is_some_and(|began| at >= *began) {
        return;
    }
    let Ok(mut marks) = shared.marks.lock() else {
        return;
    };
    if marks_another(&marks, at) {
        marks.push(at);
    }
    let count = marks.len();
    drop(marks);
    tell_bar(app, &bar_marked(count));
}

/// This take goes to the Trash and a new one of the same pick counts down.
/// The bar asks first (`bar.html`); this is the yes.
pub fn again(app: &AppHandle) {
    end_with(app, Fate::Again);
}

/// This take goes to the Trash and nothing is kept. The bar asks first.
pub fn discard(app: &AppHandle) {
    end_with(app, Fate::Discard);
}

/// End the take under way, to be kept or not. While it still counts down
/// there is no take: all three call the start off.
fn end_with(app: &AppHandle, fate: Fate) {
    let Ok(running) = RUNNING.lock() else {
        return;
    };
    let Some(running) = running.as_ref() else {
        if STARTING.load(Ordering::SeqCst) {
            CANCELLED.store(true, Ordering::SeqCst);
        }
        return;
    };
    // The first to ask decides, under the lock every asker takes, so two
    // cannot both be first.
    if running.shared.fate.set(fate).is_err() {
        // Asked already. Where that was Start again, a press now is the
        // person changing their mind: the new take is called off.
        if STARTING.load(Ordering::SeqCst) {
            CANCELLED.store(true, Ordering::SeqCst);
        }
        return;
    }
    if fate == Fate::Again {
        // The next start is claimed now, while this take is still the one
        // running: until the new one records, Stop finds a start to call
        // off (above), and nobody else can begin one in between.
        STARTING.store(true, Ordering::SeqCst);
        CANCELLED.store(false, Ordering::SeqCst);
    }
    let _ = running.shared.asked.set(Instant::now());
    // A take that starts again is, to the page, one recording that goes on.
    if fate != Fate::Again {
        set_phase(Phase::Saving);
        tell_bar(app, BAR_SAVING);
    }
    running.stop_streams();
}

/// What the thread that waits on a recording holds: where the files are and
/// whose they are, for the moment it ends.
struct Watch {
    app: AppHandle,
    shared: Arc<Shared>,
    take: Take,
    /// What was asked for and what was picked, kept so the take can start again.
    request: StartRequest,
    picked: Picked,
    area: Area,
    listening: bool,
    /// The bar this take's start put up (`BAR_OF`).
    bar: u64,
}

impl Watch {
    fn until_done(self, events: &mpsc::Receiver<Event>) {
        let mut ended_at: Option<Instant> = None;
        // Each track is done once its writer says so, whole or not. `lost` is a
        // track that was asked for and stopped being written before its time.
        let (mut video_done, mut voice_done, mut camera_done) = (false, self.take.voice.is_none(), self.take.camera.is_none());
        let mut lost = false;
        let outcome = loop {
            let event = events.recv_timeout(Duration::from_millis(250));
            // Nobody asked, so a file that ends is the recording ending.
            let by_itself = self.shared.asked.get().is_none() && ended_at.is_none();
            match event {
                Ok(Event::Finished) => video_done = true,
                Ok(Event::Failed) => break Err(self.failure()),
                Ok(Event::StreamEnded) => {}
                // Their Stop, pressed in macOS: the same as ours from here on.
                // The streams still running are stopped below, with the rest.
                Ok(Event::StoppedInMacos) => {
                    // A Stop like ours: first to ask, it is the one that counts.
                    let _ = self.shared.fate.set(Fate::Keep);
                    if self.shared.asked.set(Instant::now()).is_ok() {
                        set_phase(Phase::Saving);
                        tell_bar(&self.app, BAR_SAVING);
                    }
                }
                Ok(Event::VoiceFinished) => voice_done = true,
                Ok(Event::VoiceFailed) => (voice_done, lost) = (true, true),
                // A camera that is unplugged ends its file whole.
                Ok(Event::CameraFinished) => (camera_done, lost) = (true, lost || by_itself),
                Ok(Event::CameraFailed) => (camera_done, lost) = (true, true),
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => break Err(Code::Failed),
            }
            // Whichever ended, the rest end with it. A take that goes on
            // without its voice or its camera is one nobody asked for: it is
            // brought to its ending instead, and told as failed.
            if event.is_ok() && by_itself {
                ended_at = Some(Instant::now());
                if let Ok(running) = RUNNING.lock() {
                    if let Some(running) = running.as_ref() {
                        running.stop_streams();
                    }
                }
            }
            if video_done && voice_done && camera_done {
                break if lost { Err(self.failure()) } else { Ok(()) };
            }
            // Asked to stop, or ended by itself, and the writers have had their time.
            let asked = self.shared.asked.get().copied();
            if asked.or(ended_at).is_some_and(|at| at.elapsed() > SAVE_WAIT) {
                // Nobody pressed Stop, so what was being recorded went away.
                break Err(if asked.is_some() || lost { Code::Failed } else { Code::SourceGone });
            }
        };

        // Out of the registry first: dropping the streams, the writers and the
        // camera is what lets a file that did not finish cleanly close at all,
        // and what puts the camera's light out. Dropped with the lock let go,
        // since a camera may take a moment.
        let ended = RUNNING.lock().ok().and_then(|mut running| running.take());
        drop(ended);
        self.shared.over.store(true, Ordering::SeqCst);

        let heard = if self.listening { clicks::stop() } else { Vec::new() };
        let asked = self.shared.asked.get().is_some();
        let said = self.shared.fate.get().copied();
        // Start again claimed the next start when it was pressed. Taken up
        // here whatever happens next, so it is let go if no take follows.
        let claim = (said == Some(Fate::Again)).then(Starting::claimed);
        let next = then(said, asked, outcome.is_ok());
        if next != Then::Save {
            // Whatever of it was written, whole or not.
            for file in [Some(&self.take.video), self.take.voice.as_ref(), self.take.camera.as_ref()].into_iter().flatten() {
                let _ = to_trash(&file.file);
            }
            UNFINISHED.store(false, Ordering::SeqCst);
            return match (next, claim, outcome) {
                (Then::Again, Some(claim), _) => self.start_again(claim),
                (Then::Broken, _, Err(code)) => self.end(Phase::Failed { code, saved: None }),
                (Then::Again | Then::Broken, _, _) => self.end(Phase::Failed { code: Code::Failed, saved: None }),
                (Then::Gone | Then::Save, _, _) => self.end(Phase::Idle),
            };
        }
        let saved = self.saved();
        if let Some(saved) = &saved {
            self.write_notes(saved, &heard);
        }
        // Everything is on disk. Before what asks the main thread for
        // something: it may be waiting on this, to quit.
        UNFINISHED.store(false, Ordering::SeqCst);
        self.end(match (outcome, asked, saved) {
            (Ok(()), true, Some(file)) => Phase::Saved(file),
            // Finished without being asked: what was being recorded went away.
            (Ok(()), false, saved) => Phase::Failed { code: Code::SourceGone, saved },
            (Ok(()), true, None) => Phase::Failed { code: Code::Failed, saved: None },
            (Err(code), _, saved) => Phase::Failed { code, saved },
        });
    }

    /// The recording is over, and this is how: the keys go back to whoever
    /// had them, the bar goes, and the page is told.
    fn end(&self, phase: Phase) {
        end_own_bar(&self.app, self.bar);
        set_phase(phase);
    }

    /// The same pick and the same tracks, into new files, after a new
    /// countdown: the bar stays up and the keys stay held. Called off in the
    /// countdown, there is no take at all, which is the same as discarding.
    ///
    /// `_claim` is the start this was promised when Start again was pressed:
    /// held to the end of this, so a Stop pressed at any moment since finds
    /// either the old take or a start to call off, never nothing.
    fn start_again(self, _claim: Starting) {
        tell_bar(&self.app, &bar_counting());
        let Watch { app, request, picked, bar, .. } = self;
        let started = take_for(&request).map_err(|code| (code, None)).and_then(|take| {
            count_and_record(&app, &request, &take, picked, bar).map(|()| made_by_duct(&request, &take)).map_err(|(code, picked)| (code, Some(picked)))
        });
        if let Err((code, _pick)) = started {
            end_own_bar(&app, bar);
            set_phase(if code == Code::Cancelled { Phase::Idle } else { Phase::Failed { code, saved: None } });
        }
    }

    /// Why a writer gave up. It says so in a sentence of its own; the disk says
    /// it in a number.
    fn failure(&self) -> Code {
        if free_bytes(&self.take.video.file).is_some_and(|free| free < ROOM_TO_START / 16) {
            Code::NoSpace
        } else {
            Code::Failed
        }
    }

    /// The video as it ended up, if anything was written, with the tracks
    /// that really are on disk beside it.
    fn saved(&self) -> Option<Saved> {
        let meta = std::fs::metadata(&self.take.video.file).ok().filter(|m| m.len() > 0)?;
        let began = self.shared.began.get().copied()?;
        let end = self.shared.asked.get().copied().unwrap_or_else(Instant::now);
        let modified_ms = meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64);
        let (voice, camera) = (self.voice().is_some(), self.camera().is_some());
        let tracks = tracks(&self.request).into_iter().filter(|track| match *track {
            "mic" => voice,
            "camera" => camera,
            "clicks" => self.listening,
            _ => true,
        });
        let tracks = tracks.collect();
        let seconds = end.saturating_duration_since(began).as_secs_f64();
        Some(Saved { grant_id: self.request.grant_id.clone(), path: self.take.video.rel.clone(), seconds, tracks, modified_ms, marks: self.marks(seconds).len() })
    }

    /// The moments marked in a video this long, on its own clock.
    fn marks(&self, seconds: f64) -> Vec<i64> {
        let marked: Vec<i64> = self.shared.marks.lock().map(|marks| marks.iter().filter_map(|at| self.in_video(*at)).collect()).unwrap_or_default();
        marks_in_video(&marked, (seconds * 1000.0) as i64)
    }

    /// A moment on the video's own clock, in milliseconds: negative before its
    /// first frame. None when the video never began.
    fn in_video(&self, at: Instant) -> Option<i64> {
        let began = *self.shared.began.get()?;
        Some(if at >= began { at.duration_since(began).as_millis() as i64 } else { -(began.duration_since(at).as_millis() as i64) })
    }

    /// A file beside the video and how long after it that file began, when
    /// there is one on disk with something in it.
    fn beside<'a>(&self, target: Option<&'a Target>, began: &OnceLock<Instant>) -> Option<(&'a str, i64)> {
        let target = target?;
        std::fs::metadata(&target.file).ok().filter(|m| m.len() > 0)?;
        Some((&target.rel, self.in_video(*began.get()?)?))
    }

    fn voice(&self) -> Option<(&str, i64)> {
        self.beside(self.take.voice.as_ref(), &self.shared.voice_began)
    }

    fn camera(&self) -> Option<(&str, i64)> {
        self.beside(self.take.camera.as_ref(), &self.shared.camera_began)
    }

    /// The take file, beside the video. Never over a file that is there.
    fn write_notes(&self, saved: &Saved, heard: &[(Instant, f64, f64)]) {
        use std::io::Write;
        let clicks = self.listening.then(|| {
            let heard: Vec<(i64, f64, f64)> = heard.iter().filter_map(|(at, x, y)| Some((self.in_video(*at)?, *x, *y))).collect();
            let bar: Vec<(i64, Area)> = island::trail().into_iter().filter_map(|(since, bar)| Some((self.in_video(since)?, bar))).collect();
            clicks_in_video(&heard, (saved.seconds * 1000.0) as i64, self.area, &bar)
        });
        let notes = take_notes(&self.take.video.rel, self.voice(), self.camera(), clicks, &self.marks(saved.seconds));
        if let Ok(mut file) = std::fs::OpenOptions::new().write(true).create_new(true).open(&self.take.notes.file) {
            let _ = file.write_all(notes.to_string().as_bytes());
        }
    }
}

/// The stop bar: the shell's own window, on top of everything and on every
/// desktop, and left out of the picture (`content_protected`). It holds no
/// permission to call a command: Stop is a link, and the guard here turns
/// that one address into `stop` and refuses every other (`bar_navigation`).
///
/// Left out by how the window is shared, not by leaving it out of the filter:
/// naming a window to a filter means listing windows, which needs the Screen
/// Recording grant the picker spares the person. So the window is asked how
/// it is shared once it is up, and a bar that would be in the picture is no
/// bar: the start is refused.
fn open_bar(app: &AppHandle) -> Result<(), Code> {
    end_bar(app);
    let asker = app.clone();
    let page = bar_url().parse().map_err(|_| Code::Failed)?;
    let bar = WebviewWindowBuilder::new(app, BAR_LABEL, WebviewUrl::CustomProtocol(page))
        .title("Duct")
        .inner_size(BAR_FIRST.0, BAR_FIRST.1)
        .resizable(false)
        .decorations(false)
        .shadow(true)
        .always_on_top(true)
        .visible_on_all_workspaces(true)
        .skip_taskbar(true)
        .content_protected(true)
        .focused(false)
        // One click stops, even while another app is in front.
        .accept_first_mouse(true)
        .on_navigation(move |url| {
            let app = asker.clone();
            let bar = || app.get_webview_window(BAR_LABEL);
            match bar_navigation(url) {
                BarNavigation::Page => return true,
                // Never on this thread: a camera's file ends here, and a stop waits for it.
                BarNavigation::Stop => drop(std::thread::spawn(move || stop(&app))),
                BarNavigation::Again => drop(std::thread::spawn(move || again(&app))),
                BarNavigation::Discard => drop(std::thread::spawn(move || discard(&app))),
                BarNavigation::Size(width, height) => {
                    if let Some(bar) = bar() {
                        island::resize(&app, &bar, (width, height));
                    }
                }
                BarNavigation::Drag => {
                    if let Some(bar) = bar() {
                        island::drag(&app, &bar);
                    }
                }
                // The moment is now, whenever the thread that writes it down runs.
                BarNavigation::Mark => {
                    let at = Instant::now();
                    drop(std::thread::spawn(move || mark(&app, at)));
                }
                BarNavigation::Refuse => {}
            }
            false
        })
        .build()
        .map_err(|_| Code::Failed)?;
    if !in_no_picture(app, &bar) {
        let _ = bar.destroy();
        return Err(Code::Failed);
    }
    island::open(app, &bar, BAR_FIRST);
    Ok(())
}

/// Whether macOS keeps `window` out of every capture, this recording
/// included: asked of the window itself, on the main thread, where AppKit
/// answers. No answer in time is a no.
fn in_no_picture(app: &AppHandle, window: &WebviewWindow) -> bool {
    let (tx, rx) = mpsc::channel();
    let window = window.clone();
    let asked = app.run_on_main_thread(move || {
        let kept = window.ns_window().is_ok_and(|ns_window| {
            // SAFETY: Tauri hands back its own live `NSWindow`, and
            // `sharingType` is a getter that returns an `NSUInteger`.
            let sharing: usize = unsafe { msg_send![ns_window.cast::<AnyObject>(), sharingType] };
            sharing == SHARING_NONE
        });
        let _ = tx.send(kept);
    });
    asked.is_ok() && rx.recv_timeout(BAR_CHECK_WAIT).unwrap_or(false)
}

/// The bar alone (`try_bar` in mod.rs): opened as a take opens it, checked
/// the same way, with nothing recording.
#[cfg(debug_assertions)]
pub fn try_bar(app: &AppHandle) -> bool {
    open_bar(app).is_ok()
}

/// The main screen, picked without the picker (`try_take` in mod.rs).
#[cfg(debug_assertions)]
pub fn try_pick(id: &str) -> Result<(), Code> {
    let content = SCShareableContent::get().map_err(|_| Code::Failed)?;
    let display = content.displays().into_iter().find(|display| display.frame().origin.x == 0.0 && display.frame().origin.y == 0.0).ok_or(Code::Failed)?;
    let filter = SCContentFilter::create().with_display(&display).with_excluding_windows(&[]).build();
    let picked = Picked { filter, size: (display.width() * 2, display.height() * 2), made: Instant::now() };
    PICKS.lock().map_err(|_| Code::Failed)?.put(id.to_string(), picked.made, picked);
    Ok(())
}

/// A take is over: its keys go back to whoever had them and its bar goes,
/// unless a newer start has put its own bar up since. Then both are that
/// start's, and closing them would leave it recording with no Stop to see.
fn end_own_bar(app: &AppHandle, bar: u64) {
    if BAR_OF.load(Ordering::SeqCst) == bar {
        let_keys_go(app);
        end_bar(app);
    }
}

fn end_bar(app: &AppHandle) {
    island::close();
    if let Some(window) = app.get_webview_window(BAR_LABEL) {
        let _ = window.destroy();
    }
}

/// Move one of a take's files to the Trash, where a wrong press can still be
/// undone, and say where in it the file now is. Where a folder has no Trash
/// (some network disks) the file is deleted and the answer is none: the
/// person said this take is not wanted, twice.
fn to_trash(file: &Path) -> Option<PathBuf> {
    use std::os::unix::ffi::OsStrExt;
    if !file.exists() {
        return None;
    }
    let path = std::ffi::CString::new(file.as_os_str().as_bytes()).ok()?;
    // SAFETY: Foundation's own classes, inside a pool that frees what they
    // hand back. `path` is a C string that outlives the call that copies it;
    // `put` is filled with the file's new address, read before the pool
    // ends; nobody reads the error, and null is allowed for it.
    let put = objc2::rc::autoreleasepool(|_| unsafe {
        let path: Option<Retained<AnyObject>> = msg_send![class!(NSString), stringWithUTF8String: path.as_ptr()];
        let url: Option<Retained<AnyObject>> = msg_send![class!(NSURL), fileURLWithPath: &*path?];
        let files: Option<Retained<AnyObject>> = msg_send![class!(NSFileManager), defaultManager];
        let mut put: *mut AnyObject = std::ptr::null_mut();
        let moved: bool = msg_send![&*files?, trashItemAtURL: &*url?, resultingItemURL: &mut put as *mut *mut AnyObject, error: std::ptr::null_mut::<*mut AnyObject>()];
        if !moved || put.is_null() {
            return None;
        }
        let there: *mut AnyObject = msg_send![put, path];
        let there: *const std::ffi::c_char = msg_send![there, UTF8String];
        (!there.is_null()).then(|| PathBuf::from(std::ffi::OsStr::from_bytes(std::ffi::CStr::from_ptr(there).to_bytes())))
    });
    if put.is_none() {
        let _ = std::fs::remove_file(file);
    }
    put
}

/// How much room is left where `file` is going, in bytes.
fn free_bytes(file: &Path) -> Option<u64> {
    use std::os::unix::ffi::OsStrExt;
    let dir = std::ffi::CString::new(file.parent()?.as_os_str().as_bytes()).ok()?;
    // SAFETY: `dir` is a C string that outlives the call, and the kernel
    // fills the `statvfs` it is handed.
    let stat = unsafe {
        let mut stat: libc::statvfs = std::mem::zeroed();
        if libc::statvfs(dir.as_ptr(), &mut stat) != 0 {
            return None;
        }
        stat
    };
    Some(stat.f_bavail as u64 * stat.f_frsize as u64)
}

/// Show the file in Finder, selected.
pub fn reveal(file: &Path) -> bool {
    std::process::Command::new("/usr/bin/open").arg("-R").arg(file).status().is_ok_and(|status| status.success())
}

/// For the app's quit, on the main thread: stop a recording, or a start that
/// still counts down, and wait, briefly, for its files to get their ending.
/// The run loop is kept turning meanwhile, because a camera's file ends on
/// this very thread: only sleeping here would leave the two waiting on each
/// other, with the camera on.
pub fn settle(app: &AppHandle) {
    let unsettled = || STARTING.load(Ordering::SeqCst) || UNFINISHED.load(Ordering::SeqCst);
    if !unsettled() {
        return;
    }
    let stopper = app.clone();
    std::thread::spawn(move || stop(&stopper));
    let until = Instant::now() + SAVE_WAIT;
    while unsettled() && Instant::now() < until {
        clicks::turn_run_loop(Duration::from_millis(50));
        std::thread::sleep(Duration::from_millis(5));
    }
}

#[cfg(test)]
mod tests {
    use screencapturekit::cv::CVPixelBufferLockGuard;

    use super::*;

    #[test]
    fn what_the_person_said_holds_however_the_files_ended() {
        use Fate::*;
        // Stop, ours or macOS's, saves; so does a take nobody stopped.
        for whole in [true, false] {
            assert_eq!(then(Some(Keep), true, whole), Then::Save);
            assert_eq!(then(None, false, whole), Then::Save);
            // Thrown away is thrown away, even when a writer failed on the way out.
            assert_eq!(then(Some(Discard), true, whole), Then::Gone);
        }
        assert_eq!(then(Some(Again), true, true), Then::Again);
        // A recorder that just broke is not started again unasked, and the take still goes.
        assert_eq!(then(Some(Again), true, false), Then::Broken);
        // It ended by itself in the instant a button was being pressed: kept.
        assert_eq!(then(Some(Discard), false, true), Then::Save);
        assert_eq!(then(Some(Again), false, true), Then::Save);
    }

    #[test]
    fn the_first_to_ask_decides_what_becomes_of_a_take() {
        let shared = Shared::default();
        assert!(shared.fate.set(Fate::Discard).is_ok());
        // A Stop pressed after, by a key or the app quitting, does not bring it back.
        assert!(shared.fate.set(Fate::Keep).is_err());
        assert_eq!(shared.fate.get().copied(), Some(Fate::Discard));
    }

    #[test]
    fn every_key_the_page_is_told_of_is_held_once_and_they_are_all_different() {
        let held = keys();
        for named in super::super::BAR_KEYS {
            assert_eq!(held.iter().filter(|(_, key)| *key == named).count(), 1, "{named:?}");
        }
        assert_eq!(held.len(), super::super::BAR_KEYS.len());
        for (i, (key, _)) in held.iter().enumerate() {
            assert!(held[i + 1..].iter().all(|(other, _)| other != key), "two things on one key");
        }
    }

    #[test]
    fn only_the_persons_own_stop_in_macos_counts_as_a_stop() {
        let by = |code| SCError::SCStreamError { code, message: None };
        assert!(stopped_by_the_person(&by(SCStreamErrorCode::UserStopped)));
        // What was recorded went away, or the system took the stream: not a
        // Stop anyone pressed, so the take is told as cut short.
        assert!(!stopped_by_the_person(&by(SCStreamErrorCode::SystemStoppedStream)));
        assert!(!stopped_by_the_person(&by(SCStreamErrorCode::UserDeclined)));
        assert!(!stopped_by_the_person(&SCError::StreamError("the window closed".into())));
    }

    /// Start again and Discard put a take in the Trash, not in the bin for
    /// good: the file leaves its folder, is in the Trash under its own name,
    /// and what was in it is still in it. Ignored by default: it uses this
    /// Mac's real Trash, and takes its file back out.
    ///
    ///   cargo test --lib the_real_trash -- --ignored --nocapture
    #[test]
    #[ignore]
    fn the_real_trash_gets_a_take_that_is_thrown_away() {
        // Under the home folder: a file in the system's temporary folder is
        // on a disk whose Trash is somewhere else again.
        let dir = tempfile::tempdir_in(std::env::var_os("HOME").expect("a home folder")).unwrap();
        let file = dir.path().join("2026-12-09 at 20.31.07.mp4");
        std::fs::write(&file, b"a take nobody wanted").unwrap();

        let put = to_trash(&file).expect("this Mac has a Trash for the home folder");
        println!("in the Trash as {}", put.display());
        assert!(!file.exists(), "it left its folder");
        assert!(put.to_string_lossy().contains("/.Trash/"));
        assert_eq!(std::fs::read(&put).unwrap(), b"a take nobody wanted");
        std::fs::remove_file(&put).unwrap();
        // A file that is not there is not an error, and not in the Trash.
        assert_eq!(to_trash(&file), None);
    }

    /// Two windows from another program, until it is ended: one magenta and
    /// shared the way the stop bar is (`NSWindowSharingNone`, which is what
    /// `content_protected` sets), one cyan and shared like any window.
    /// Both are on every desktop, as the bar is, so changing desktop mid-test
    /// does not take them off the screen. In AppKit's numbers, since the
    /// script bridge has no names for them: no title bar (0), buffered (2),
    /// above every app's windows (25), on every desktop and beside a
    /// full-screen app (1 | 256), an app with no Dock icon (1).
    const TWO_WINDOWS: &str = r"
        ObjC.import('Cocoa');
        function show(x, red, green, kept) {
            const w = $.NSWindow.alloc.initWithContentRectStyleMaskBackingDefer($.NSMakeRect(x, 300, 240, 160), 0, 2, false);
            w.setBackgroundColor($.NSColor.colorWithSRGBRedGreenBlueAlpha(red, green, 1, 1));
            w.setLevel(25);
            w.setCollectionBehavior(257);
            w.setHasShadow(false);
            if (kept) w.setSharingType(0);
            w.orderFrontRegardless;
            return w;
        }
        $.NSApplication.sharedApplication.setActivationPolicy(1);
        const kept = show(200, 1, 0, true);
        const plain = show(500, 0, 1, false);
        $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(30));
    ";
    /// Where `TWO_WINDOWS` puts them, in points: left edge, and width and
    /// height. Both sit 300 points up from the bottom of the screen.
    const KEPT_LEFT: f64 = 200.0;
    const PLAIN_LEFT: f64 = 500.0;
    const WINDOW_SIZE: (f64, f64) = (240.0, 160.0);
    const WINDOW_BOTTOM: f64 = 300.0;

    /// The pixel format `Look` reads: four bytes a pixel, blue first.
    const BGRA: u32 = u32::from_be_bytes(*b"BGRA");

    /// How much of each window's place in the newest frame is that window's
    /// colour, from 0 to 1.
    #[derive(Default, Clone, Copy, Debug)]
    struct Seen {
        kept: f64,
        plain: f64,
    }

    /// Reads each frame on its way to the writer.
    struct Look {
        seen: Arc<Mutex<Option<Seen>>>,
        /// The screen's height in points, to turn AppKit's bottom-up places
        /// into the picture's top-down ones.
        screen_height: f64,
        /// The picture's pixels per point.
        scale: f64,
    }

    impl Look {
        /// The share of `left`'s window that is `colour` in `frame`.
        fn share(&self, frame: &CVPixelBufferLockGuard<'_>, left: f64, colour: fn(u8, u8, u8) -> bool) -> f64 {
            let px = |points: f64| (points * self.scale) as usize;
            let (x0, x1) = (px(left), px(left + WINDOW_SIZE.0).min(frame.width()));
            let top = self.screen_height - WINDOW_BOTTOM - WINDOW_SIZE.1;
            let (y0, y1) = (px(top), px(top + WINDOW_SIZE.1).min(frame.height()));
            let (mut hits, mut all) = (0usize, 0usize);
            for y in y0..y1 {
                let Some(row) = frame.row(y) else { continue };
                // Four bytes a pixel: blue, green, red, alpha.
                for pixel in row[x0 * 4..x1 * 4].chunks_exact(4) {
                    all += 1;
                    hits += usize::from(colour(pixel[2], pixel[1], pixel[0]));
                }
            }
            if all == 0 { 0.0 } else { hits as f64 / all as f64 }
        }
    }

    impl SCStreamOutputTrait for Look {
        fn did_output_sample_buffer(&self, sample: CMSampleBuffer, _of_type: SCStreamOutputType) {
            // A frame in which nothing moved carries no picture.
            // The capture leaves the pixel format to macOS, which hands back
            // BGRA; a frame in any other is not one this can read.
            let Some(picture) = sample.image_buffer().filter(|picture| picture.pixel_format() == BGRA) else { return };
            let Ok(frame) = picture.lock_read_only() else { return };
            // Loose on purpose: a wide-gamut screen shifts both colours.
            let seen = Seen {
                kept: self.share(&frame, KEPT_LEFT, |r, g, b| r > 180 && g < 110 && b > 180),
                plain: self.share(&frame, PLAIN_LEFT, |r, g, b| r < 140 && g > 180 && b > 180),
            };
            if let Ok(mut newest) = self.seen.lock() {
                *newest = Some(seen);
            }
        }
    }

    /// Record `filter` the way a take is recorded, for a second and a half,
    /// and say what the frames that went to the file showed.
    fn record_and_look(filter: &SCContentFilter, display: &SCDisplay) -> Seen {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("take.mp4");
        let shared = Arc::new(Shared::default());
        let (tx, events) = mpsc::channel();
        let scale = 2.0;
        let size = ((f64::from(display.width()) * scale) as u32, (f64::from(display.height()) * scale) as u32);
        let (mut stream, _recording) = capture(filter, size, false, &file, &shared, &tx).unwrap();
        let seen = Arc::new(Mutex::new(None));
        stream.add_output_handler(Look { seen: seen.clone(), screen_height: f64::from(display.height()), scale }, SCStreamOutputType::Screen);
        stream.start_capture().expect("the stream starts");
        std::thread::sleep(Duration::from_millis(1500));
        stream.stop_capture().expect("the stream stops");
        let finished = std::iter::from_fn(|| events.recv_timeout(SAVE_WAIT).ok()).any(|event| matches!(event, Event::Finished));
        assert!(finished, "the writer said the file was whole");
        // An app alone on an empty screen is a small file: a picture, not a size.
        let bytes = std::fs::metadata(&file).unwrap().len();
        println!("{bytes} bytes in {}", file.display());
        assert!(bytes > 1_000, "and there is a picture in it");
        let seen = seen.lock().unwrap().expect("a BGRA frame with a picture in it");
        seen
    }

    /// The program showing the two windows, ended when the test is done with
    /// it, however the test ends.
    struct Shown(std::process::Child);

    impl Drop for Shown {
        fn drop(&mut self) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }

    /// What keeps the stop bar out of every take: a window shared the way the
    /// bar is does not reach the frames Duct's own capture writes, on the
    /// whole screen and when the app that owns it is what is recorded (which
    /// is a person recording Duct itself). A plain window beside it does
    /// reach them, so the test is one that can see a window. Ignored by
    /// default: it needs what `the_real_screen` needs, and it puts two small
    /// coloured windows on the screen for the few seconds it runs.
    ///
    ///   cargo test --lib the_real_bar -- --ignored --nocapture
    #[test]
    #[ignore]
    fn the_real_bar_is_in_no_picture() {
        let windows = Shown(std::process::Command::new("/usr/bin/osascript").args(["-l", "JavaScript", "-e", TWO_WINDOWS]).spawn().expect("osascript, which every Mac has"));
        // The script takes a moment to start, longer the first time: wait
        // until macOS lists both of its windows, then for them to be drawn.
        let shown = |content: &SCShareableContent| content.windows().iter().filter(|window| window.owning_application().is_some_and(|app| app.process_id() == windows.0.id() as i32)).count() == 2;
        let content = std::iter::repeat_with(|| {
            std::thread::sleep(Duration::from_millis(250));
            SCShareableContent::get().expect("Screen Recording is allowed for this terminal")
        })
        .take(60)
        .find(shown)
        .expect("the two windows, within fifteen seconds");
        std::thread::sleep(Duration::from_millis(500));
        // The main screen, which is where a window with no screen named is
        // put, and the one macOS measures every place from.
        let display = content.displays().into_iter().find(|display| display.frame().origin.x == 0.0 && display.frame().origin.y == 0.0).expect("the main screen, unlocked");
        println!("{} screens; looking at the main one, {} by {} points", content.displays().len(), display.width(), display.height());

        let screen = SCContentFilter::create().with_display(&display).with_excluding_windows(&[]).build();
        let on_screen = record_and_look(&screen, &display);

        let owner = content.applications().into_iter().find(|app| app.process_id() == windows.0.id() as i32).expect("the program showing the windows");
        let its_app = SCContentFilter::create().with_display(&display).with_including_applications(&[&owner], &[]).build();
        let in_its_app = record_and_look(&its_app, &display);

        drop(windows);
        println!("the whole screen: {on_screen:?}; the app that owns them: {in_its_app:?}");
        for (what, seen) in [("the whole screen", on_screen), ("the app that owns the windows", in_its_app)] {
            assert!(seen.plain > 0.9, "recording {what}, the plain window is in the picture: {seen:?}");
            assert!(seen.kept < 0.01, "recording {what}, the window shared like the bar is not: {seen:?}");
        }
    }

    /// The whole capture path against the real screen: two seconds of the
    /// first display into a file, stopped, and the file is there. Ignored by
    /// default: it needs a Mac on macOS 15, an unlocked screen and Screen
    /// Recording allowed for whatever runs the tests (the picker, which needs
    /// no such grant, cannot be pressed by a test).
    ///
    ///   cargo test --lib the_real_screen -- --ignored --nocapture
    #[test]
    #[ignore]
    fn the_real_screen_is_written_to_a_file() {
        let content = SCShareableContent::get().expect("Screen Recording is allowed for this terminal");
        let display = content.displays().into_iter().next().expect("a screen, unlocked");
        let filter = SCContentFilter::create().with_display(&display).with_excluding_windows(&[]).build();
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("take.mp4");

        let shared = Arc::new(Shared::default());
        let (tx, events) = mpsc::channel();
        let (stream, _recording) = capture(&filter, (display.width() * 2, display.height() * 2), true, &file, &shared, &tx).unwrap();
        stream.start_capture().expect("the stream starts");
        std::thread::sleep(Duration::from_secs(2));
        stream.stop_capture().expect("the stream stops");

        let finished = std::iter::from_fn(|| events.recv_timeout(SAVE_WAIT).ok()).any(|event| matches!(event, Event::Finished));
        assert!(finished, "the writer said the file was whole");
        assert!(shared.began.get().is_some(), "and when it began");
        let bytes = std::fs::metadata(&file).unwrap().len();
        println!("{bytes} bytes in {}", file.display());
        assert!(bytes > 10_000);
    }

    /// The voice beside the picture, against the real screen and the real
    /// mic: two files, each whole, and the gap between their starts known.
    /// Ignored by default: it needs what the test above needs, and the
    /// microphone allowed for whatever runs the tests.
    ///
    ///   cargo test --lib the_real_voice -- --ignored --nocapture
    #[test]
    #[ignore]
    fn the_real_voice_is_a_file_of_its_own() {
        assert_eq!(mic::access(), Access::Allowed, "the microphone is allowed for this terminal");
        let (mic, name) = mic::devices().into_iter().next().expect("a microphone");
        let content = SCShareableContent::get().expect("Screen Recording is allowed for this terminal");
        let display = content.displays().into_iter().next().expect("a screen, unlocked");
        let filter = SCContentFilter::create().with_display(&display).with_excluding_windows(&[]).build();
        let dir = tempfile::tempdir().unwrap();
        let (video, voice) = (dir.path().join("take.mp4"), dir.path().join("take.voice.mp4"));

        let shared = Arc::new(Shared::default());
        let (tx, events) = mpsc::channel();
        let (stream, _recording) = capture(&filter, (display.width() * 2, display.height() * 2), false, &video, &shared, &tx).unwrap();
        let (second, _voice_recording) = voice_capture(&filter, &mic, &voice, &shared, &tx).unwrap();
        stream.start_capture().expect("the stream starts");
        second.start_capture().expect("the voice's stream starts");
        std::thread::sleep(Duration::from_secs(2));
        stream.stop_capture().expect("the stream stops");
        second.stop_capture().expect("the voice's stream stops");

        let (mut video_whole, mut voice_whole) = (false, false);
        while !(video_whole && voice_whole) {
            match events.recv_timeout(SAVE_WAIT).expect("both writers said their file was whole") {
                Event::Finished => video_whole = true,
                Event::VoiceFinished => voice_whole = true,
                Event::Failed | Event::VoiceFailed | Event::CameraFailed => panic!("a writer failed"),
                Event::StreamEnded | Event::StoppedInMacos | Event::CameraFinished => {}
            }
        }
        let gap = shared.voice_began.get().unwrap().saturating_duration_since(*shared.began.get().unwrap());
        println!("{name}: {} bytes of voice, begun {} ms after the video", std::fs::metadata(&voice).unwrap().len(), gap.as_millis());
        assert!(std::fs::metadata(&voice).unwrap().len() > 1_000);
        assert!(std::fs::metadata(&video).unwrap().len() > 10_000);
    }
}
