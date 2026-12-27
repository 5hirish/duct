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
//! - A pause that is true ends every file, and going on begins new ones: a
//!   stream and a writer for each part, as for each file of the voice. The
//!   parts are joined when the take stops, every picture copied as it is
//!   (`join.rs`), so "nothing here encodes video" still holds. The
//!   computer's sound is the one thing encoded once more on the way.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU8, AtomicUsize, Ordering};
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
use super::join::{self, Kind, Piece};
use super::{
    another_file, bar_camera, bar_counting, bar_level, bar_marked, bar_muted, bar_navigation, bar_paused, bar_sound, bar_talking, bar_url, clicks, clicks_in_video, count_down, island, joined_ending, made_by_duct, marks_another, marks_in_video, mic, part_ending,
    filmed_in, set_phase, sound_off, stretches_off, take_for, take_notes, tracks, turn_clock, voice_ending, voice_has_room, Access, Area, BarKey, BarNavigation, Clock, Code, Phase, Picks, Saved, StartRequest, Stretches, Take, Talking, Target, BAR_ASK_AGAIN, BAR_FIRST,
    BAR_LABEL, BAR_RECORDING, BAR_SAVING, BAR_SHRINK, CAMERA_APART, COUNTDOWN, MAX_PARTS, MUTE_APART, PAUSE_APART, SOUND_APART,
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

/// How long the picture of a take's next part has to begin, when it goes on
/// after a pause. A stream that starts sends a picture at once, so this is
/// only ever waited out by one that will not start.
const PART_WAIT: Duration = Duration::from_secs(5);

/// How long the camera has to end its last file before its next is begun.
const CAMERA_FREE_WAIT: Duration = Duration::from_secs(2);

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
    /// The screen's stream and its writer. None while the take is paused:
    /// then nothing is captured and no file is being written (`pause`).
    screen: Option<Screen>,
    /// The ones a pause closed, kept until the take ends: a writer dropped
    /// before it has said its file is whole says nothing at all.
    closed: Vec<Screen>,
    voice: Option<Voice>,
    camera: Option<Camera>,
    /// How the ending of the camera's file is to be told (`ENDS_ITSELF` and
    /// the rest). A new one for each file of the camera's.
    camera_ends: Arc<AtomicU8>,
    /// What the take's next part is made of, when it goes on after a pause.
    next: Next,
    shared: Arc<Shared>,
}

/// One part of the screen's video, with its stream and its writer.
struct Screen {
    stream: SCStream,
    _output: SCRecordingOutput,
    /// How its ending is to be told, set before it is ended on purpose.
    ends: Arc<AtomicU8>,
}

/// A file ended and nobody here asked it to: the take is over, by Stop or by
/// what was recorded going away.
const ENDS_ITSELF: u8 = 0;
/// A pause ended it: asked for, and the take goes on.
const ENDS_PAUSED: u8 = 1;
/// It was begun for a part that never came to be, and nobody is counting it:
/// its ending is told to no one.
const ENDS_UNTOLD: u8 = 2;
/// A file of the camera's has ended and its ending has been told: whoever
/// waits to put the camera out can (`camera_off`).
const ENDS_OVER: u8 = 3;

/// What a part after the first is made of: the pick, how it is recorded, and
/// where one more file of the take goes, by its ending (`another_file`).
struct Next {
    filter: SCContentFilter,
    size: (u32, u32),
    /// Whether the next file of the screen's records the computer's sound:
    /// what the take was asked for, until it is switched (`sound`).
    sound: bool,
    /// The take was asked to record the computer's sound: only then is there
    /// a switch for it.
    with_sound: bool,
    /// The camera the take was asked to record, where it was: only then is
    /// there a switch for it, and it is the one that is woken again.
    camera_id: Option<String>,
    file: FileBeside,
    events: mpsc::Sender<Event>,
}

/// One more file of a take, by its ending, through the folder's own gate.
type FileBeside = Box<dyn Fn(&str) -> Result<Target, Code> + Send>;

/// The voice while a take runs. Each file of it has a stream of its own that
/// carries the mic: muted, there is no stream and no file, so the mic is off
/// and what was said meanwhile is nowhere (`mute`).
struct Voice {
    /// None while the mic is muted.
    writing: Option<VoiceFile>,
    /// The files a mute closed, kept until the take ends: a writer dropped
    /// before it has said its file is whole says nothing at all.
    closed: Vec<VoiceFile>,
    /// What the next stream is made of, when the mic is unmuted: the pick,
    /// the mic, and where its file goes (`n` counts from 2).
    filter: SCContentFilter,
    mic: String,
    next: Box<dyn Fn(usize) -> Result<Target, Code> + Send>,
    events: mpsc::Sender<Event>,
}

/// One file of the voice, with its stream and its writer.
struct VoiceFile {
    stream: SCStream,
    _output: SCRecordingOutput,
    /// Set before a mute closes the file, so its ending is not taken for the
    /// voice being lost.
    closing: Arc<AtomicBool>,
}

impl Running {
    /// Stop whatever is being written. Paused, that is nothing.
    fn stop_streams(&self) {
        if let Some(screen) = &self.screen {
            let _ = screen.stream.stop_capture();
        }
        if let Some(file) = self.voice.as_ref().and_then(|voice| voice.writing.as_ref()) {
            let _ = file.stream.stop_capture();
        }
        if let Some(camera) = &self.camera {
            camera.stop();
        }
    }
}

#[derive(Default)]
struct Shared {
    /// The parts the take is recorded in, oldest first: one, and one more for
    /// each time it went on after a pause (`resume`).
    parts: Mutex<Vec<Part>>,
    /// The voice's files in the order they were begun: one, and one more for
    /// each time the mic was unmuted or the take went on after a pause.
    voice: Mutex<Vec<VoicePiece>>,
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
    /// The mic is muted: no file of the voice is being written, and none is
    /// begun when a paused take goes on.
    muted: AtomicBool,
    /// How many times it was muted, and when mute was last pressed.
    mutes: AtomicUsize,
    mute_pressed: Mutex<Option<Instant>>,
    /// The take is paused: no file of it is being written.
    paused: AtomicBool,
    /// How many times it was paused, and when the pause key was last pressed.
    pauses: AtomicUsize,
    pause_pressed: Mutex<Option<Instant>>,
    /// How many times the computer's sound was switched, and when its switch
    /// was last pressed.
    sounds: AtomicUsize,
    sound_pressed: Mutex<Option<Instant>>,
    /// How many times the camera was switched off or on, when its switch was
    /// last pressed, and each stretch it was off for: from when its file was
    /// ended to when the next one began, or to the take's end.
    cameras: AtomicUsize,
    camera_pressed: Mutex<Option<Instant>>,
    camera_off: Mutex<Vec<(Instant, Option<Instant>)>>,
    /// How many more files the take has begun, so each has a name of its own.
    begun: AtomicUsize,
    /// Files begun for a part that never came to be: a take that would not
    /// go on after a pause. They are no part of the take, and go when it ends.
    strays: Mutex<Vec<Target>>,
}

/// One part of a take: the screen's file, the camera's where there is one,
/// and when the writer of each said it began. Anything timed against the
/// video is timed from those, never from the ask.
#[derive(Clone)]
struct Part {
    video: Target,
    began: Arc<OnceLock<Instant>>,
    /// When a pause ended it. A part that Stop ended has none: Stop's own
    /// time is its end.
    ended: Arc<OnceLock<Instant>>,
    /// The camera's files in this part, oldest first: the one begun with the
    /// part, ahead of its picture, where the camera was on then, and one more
    /// for each time the camera was switched on in it (`camera_switch`).
    cameras: Vec<Filmed>,
    /// Whether `video` records the computer's sound.
    sound: bool,
    /// The files the screen went on in with no pause, oldest first: one for
    /// each time the computer's sound was switched in this part (`sound`).
    then: Vec<Sequel>,
}

/// One file of the camera's.
#[derive(Clone)]
struct Filmed {
    file: Target,
    began: Arc<OnceLock<Instant>>,
    /// When the camera was switched off and this file ended with it. One
    /// that ran until its part did has none.
    ended: Arc<OnceLock<Instant>>,
}

impl Filmed {
    fn new(file: Target, began: Arc<OnceLock<Instant>>) -> Self {
        Self { file, began, ended: Arc::default() }
    }
}

/// One more file of the screen's inside a part. Apple's writer ends its file
/// when a running capture is told to stop taking sound (tried, 27 Dec 2026),
/// so a switch is a new stream and a new file, begun before the one before
/// it is ended: the picture has no gap, and the voice and the camera, which
/// are files of their own, go on as they were.
#[derive(Clone)]
struct Sequel {
    video: Target,
    began: Arc<OnceLock<Instant>>,
    sound: bool,
}

/// One file of the voice, when its writer said it began, and which part of
/// the take was being recorded then.
#[derive(Clone)]
struct VoicePiece {
    file: Target,
    began: Arc<OnceLock<Instant>>,
    part: usize,
}

impl Shared {
    /// How many parts the take has so far.
    fn parts(&self) -> usize {
        self.parts.lock().map_or(0, |parts| parts.len())
    }

    /// How many files the screen is in so far: one for each part, and one
    /// more for each time the computer's sound was switched in it.
    fn screens(&self) -> usize {
        self.parts.lock().map_or(0, |parts| parts.iter().map(|part| 1 + part.then.len()).sum())
    }

    /// The number the take's next file is named by: it counts from 2, and no
    /// two files of a take get the same, whether or not they came to be.
    fn another(&self) -> usize {
        self.begun.fetch_add(1, Ordering::SeqCst) + 2
    }

    /// A file begun for something that never came to be: no part of the take.
    fn stray(&self, file: &Target) {
        if let Ok(mut strays) = self.strays.lock() {
            strays.push(file.clone());
        }
    }

    /// Since when the part being recorded has had a picture: none while the
    /// take is paused, or before the first picture of a part.
    fn recording_since(&self) -> Option<Instant> {
        if self.paused.load(Ordering::SeqCst) {
            return None;
        }
        self.parts.lock().ok()?.last()?.began.get().copied()
    }
}

/// Whether a press now is one of its own: a key held down is one press.
fn pressed_apart(last: &Mutex<Option<Instant>>, apart: Duration) -> bool {
    let now = Instant::now();
    let Ok(mut pressed) = last.lock() else {
        return false;
    };
    if pressed.is_some_and(|last| now.saturating_duration_since(last) < apart) {
        return false;
    }
    *pressed = Some(now);
    true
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
    /// A part of the video was closed because the take was paused: asked for,
    /// and the take goes on.
    PartClosed,
    /// The take goes on after a pause and a new part of the video has begun.
    PartOpened,
    VoiceFinished,
    /// A file of the voice was closed because the mic was muted or the take
    /// paused: asked for, and the take goes on.
    VoiceClosed,
    /// The mic was unmuted, or the take goes on, and a new file of the voice
    /// has been begun.
    VoiceOpened,
    /// The voice's file stopped being written: the mic was unplugged, or
    /// macOS took it away.
    VoiceFailed,
    CameraFinished,
    /// The camera's file was closed because the take was paused.
    CameraClosed,
    /// The take goes on after a pause and a new file of the camera's has begun.
    CameraOpened,
    /// The camera's file ended broken.
    CameraFailed,
}

/// The keys that work from any app while a recording runs, and what each
/// means. Stop is ⌘⇧2, beside macOS's own ⌘⇧3 to 5 for screenshots; the rest
/// are ⌥⇧ and a letter, which is what other recorders taught hands. While a
/// recording runs those letters do not reach the app being shown, so there
/// are as few as there are things to do. The bar's page lists the same ones
/// (`the_bar_lists_every_key_it_has_and_no_other`).
fn keys() -> [(Shortcut, BarKey); 6] {
    use tauri_plugin_global_shortcut::Code as Key;
    let with_option = |key| Shortcut::new(Some(Modifiers::ALT | Modifiers::SHIFT), key);
    [
        (Shortcut::new(Some(Modifiers::SUPER | Modifiers::SHIFT), Key::Digit2), BarKey::Stop),
        (with_option(Key::KeyR), BarKey::Again),
        (with_option(Key::KeyH), BarKey::Shrink),
        (with_option(Key::KeyF), BarKey::Mark),
        (with_option(Key::KeyM), BarKey::Mute),
        (with_option(Key::KeyP), BarKey::Pause),
    ]
}

/// Hold the keys for a take. Mute's only where there is a voice to mute: a
/// key that does nothing should still reach the app being shown.
fn hold_keys(app: &AppHandle, voice: bool) {
    for (key, _) in keys().into_iter().filter(|(_, does)| voice || *does != BarKey::Mute) {
        // Already held, when a take starts again: that is the same answer.
        let _ = app.global_shortcut().register(key);
    }
}

fn let_keys_go(app: &AppHandle) {
    for (key, _) in keys() {
        let _ = app.global_shortcut().unregister(key);
    }
}

/// One of them was pressed. Stop stops, Mark marks, Mute mutes and Pause
/// pauses or goes on; the others are the bar's to show, since starting again
/// asks first and shrinking is how the bar looks.
pub fn key_pressed(app: &AppHandle, pressed: &Shortcut) {
    let Some((_, key)) = keys().into_iter().find(|(key, _)| key == pressed) else {
        return;
    };
    match key {
        BarKey::Stop => stop(app),
        BarKey::Again => tell_bar(app, BAR_ASK_AGAIN),
        BarKey::Shrink => tell_bar(app, BAR_SHRINK),
        BarKey::Mark => mark(app, Instant::now()),
        BarKey::Mute => mute(app),
        BarKey::Pause => pause_or_resume(app),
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
/// it was the person who ended it, from macOS. A stream that a pause ended
/// tells nothing: its file's ending is told by its writer.
struct Ended {
    events: mpsc::Sender<Event>,
    ends: Arc<AtomicU8>,
}

impl Ended {
    fn by_itself(&self) -> bool {
        self.ends.load(Ordering::SeqCst) == ENDS_ITSELF
    }
}

impl SCStreamDelegateTrait for Ended {
    // Called before `stream_did_stop` for the same ending, so the watcher
    // hears who stopped it before it hears that it stopped.
    fn did_stop_with_error(&self, error: SCError) {
        if self.by_itself() && stopped_by_the_person(&error) {
            let _ = self.events.send(Event::StoppedInMacos);
        }
    }

    fn stream_did_stop(&self, _error: Option<String>) {
        if self.by_itself() {
            let _ = self.events.send(Event::StreamEnded);
        }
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
/// `began` is told when the file begins; the watcher is told how it ended.
///
/// A take that is paused and goes on is a stream and a file for each part,
/// like the voice's (`voice_part`), and for the same reason.
fn capture(filter: &SCContentFilter, size: (u32, u32), sound: bool, file: &Path, began: impl Fn() + Send + 'static, tx: &mpsc::Sender<Event>) -> Result<Screen, Code> {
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
    let ends = Arc::new(AtomicU8::new(ENDS_ITSELF));
    let (how, finished, failed) = (ends.clone(), tx.clone(), tx.clone());
    let callbacks = RecordingCallbacks::new()
        .on_start(began)
        .on_finish(move || {
            let _ = match how.load(Ordering::SeqCst) {
                ENDS_ITSELF => finished.send(Event::Finished),
                ENDS_PAUSED => finished.send(Event::PartClosed),
                _ => Ok(()),
            };
        })
        .on_fail(move |_reason| {
            let _ = failed.send(Event::Failed);
        });
    let recording = SCRecordingOutput::new_with_delegate(&output, callbacks).ok_or(Code::Failed)?;

    let mut stream = SCStream::new_with_delegate(filter, &config, Ended { events: tx.clone(), ends: ends.clone() });
    stream.add_output_handler(Ignore, SCStreamOutputType::Screen);
    if sound {
        stream.add_output_handler(Ignore, SCStreamOutputType::Audio);
    }
    stream.add_recording_output(&recording).map_err(|_| Code::Failed)?;
    Ok(Screen { stream, _output: recording, ends })
}

/// One file of the voice: a stream of the same pick that carries `mic` and
/// nothing else worth keeping, with a writer of its own, not yet started.
/// `began` is told when the file begins; the watcher is told how it ended.
///
/// A stream for each file, and not one stream with files put on and taken
/// off: a writer put on a running stream waits for the stream's next picture
/// before it writes a thing, which at this stream's one frame a second cost
/// half a second of speech on average (tried, 24 Dec 2026), and a still
/// screen sends no pictures at all. A stream that starts sends one at once.
fn voice_part(filter: &SCContentFilter, mic: &str, file: &Path, began: impl Fn() + Send + 'static, tx: &mpsc::Sender<Event>) -> Result<VoiceFile, Code> {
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
    let closing = Arc::new(AtomicBool::new(false));
    let (by_mute, finished, failed) = (closing.clone(), tx.clone(), tx.clone());
    let callbacks = RecordingCallbacks::new()
        .on_start(began)
        .on_finish(move || {
            let _ = finished.send(if by_mute.load(Ordering::SeqCst) { Event::VoiceClosed } else { Event::VoiceFinished });
        })
        .on_fail(move |_reason| {
            let _ = failed.send(Event::VoiceFailed);
        });
    let output = SCRecordingOutput::new_with_delegate(&output, callbacks).ok_or(Code::Failed)?;

    let mut stream = SCStream::new(filter, &config);
    stream.add_output_handler(Ignore, SCStreamOutputType::Screen);
    stream.add_output_handler(Ignore, SCStreamOutputType::Microphone);
    stream.add_recording_output(&output).map_err(|_| Code::Failed)?;
    Ok(VoiceFile { stream, _output: output, closing })
}

/// The voice of a take that is about to begin, with its first file ready to
/// start.
fn voice_capture(filter: &SCContentFilter, mic: &str, request: &StartRequest, take: &Take, first: &Target, shared: &Arc<Shared>, tx: &mpsc::Sender<Event>) -> Result<Voice, Code> {
    let began = Arc::new(OnceLock::new());
    let told = began.clone();
    let writing = voice_part(filter, mic, &first.file, move || {
            let _ = told.set(Instant::now());
        }, tx)?;
    if let Ok(mut files) = shared.voice.lock() {
        files.push(VoicePiece { file: first.clone(), began, part: 0 });
    }
    let (request, take) = (request.clone(), take.clone());
    Ok(Voice {
        writing: Some(writing),
        closed: Vec::new(),
        filter: filter.clone(),
        mic: mic.to_string(),
        next: Box::new(move |n| another_file(&request, &take, &voice_ending(n), true)),
        events: tx.clone(),
    })
}

/// What a file of the camera's tells: `began` when it begins, with whoever
/// waits on the receiver, and the watcher how it ended (`ends` says how that
/// is to be told).
fn camera_callbacks(began: Arc<OnceLock<Instant>>, ends: Arc<AtomicU8>, events: mpsc::Sender<Event>) -> (camera::Callbacks, mpsc::Receiver<()>) {
    let (begun, beginning) = mpsc::channel();
    let callbacks = camera::Callbacks {
        began: Box::new(move |ago| {
            let _ = began.set(Instant::now() - ago);
            let _ = begun.send(());
        }),
        finished: Box::new(move |whole| {
            let _ = match (ends.load(Ordering::SeqCst), whole) {
                (ENDS_UNTOLD, _) => Ok(()),
                (ENDS_PAUSED, true) => events.send(Event::CameraClosed),
                (_, true) => events.send(Event::CameraFinished),
                (_, false) => events.send(Event::CameraFailed),
            };
            ends.store(ENDS_OVER, Ordering::SeqCst);
        }),
    };
    (callbacks, beginning)
}

/// Wake the camera and start its file, on a thread of its own: both block.
/// Answers with the camera once the file has begun, and with none when it
/// could not. Called off meanwhile, nobody is there to take the camera: it is
/// put out here, and what it had written goes with it.
fn wake_camera(id: String, file: PathBuf, began: Arc<OnceLock<Instant>>, ends: Arc<AtomicU8>, events: &mpsc::Sender<Event>) -> mpsc::Receiver<Option<Camera>> {
    let events = events.clone();
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let (callbacks, beginning) = camera_callbacks(began, ends, events);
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
    let first = Part { video: take.video.clone(), began: Arc::default(), ended: Arc::default(), cameras: take.camera.clone().map(|file| Filmed::new(file, Arc::default())).into_iter().collect(), sound: request.sound, then: Vec::new() };
    let camera_ends = Arc::new(AtomicU8::new(ENDS_ITSELF));
    let waking = match (&request.camera, first.cameras.first()) {
        (Some(id), Some(filmed)) => Some(wake_camera(id.clone(), filmed.file.file.clone(), filmed.began.clone(), camera_ends.clone(), &tx)),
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
    let began = first.began.clone();
    let screen = capture(&picked.filter, picked.size, request.sound, &take.video.file, move || {
            let _ = began.set(Instant::now());
        }, &tx)?;
    let voice = match (&request.mic, &take.voice) {
        (Some(mic), Some(target)) => Some(voice_capture(&picked.filter, mic, request, take, target, &shared, &tx)?),
        _ => None,
    };
    if let Ok(mut parts) = shared.parts.lock() {
        parts.push(first);
    }
    // The meter has had the mic while the set-up was open; the take has it now.
    mic::quiet();

    let (of_request, of_take) = (request.clone(), take.clone());
    let next = Next { filter: picked.filter.clone(), size: picked.size, sound: request.sound, with_sound: request.sound, camera_id: request.camera.clone().filter(|_| take.camera.is_some()), file: Box::new(move |ending| another_file(&of_request, &of_take, ending, false)), events: tx.clone() };
    let live = Running { screen: Some(screen), closed: Vec::new(), voice, camera, camera_ends, next, shared: shared.clone() };
    // Clicks are listened for only where macOS allows it, so a take never
    // lists a click track that heard nothing. Listening starts before the
    // video does; what came before the video's first frame is left out.
    let listening = request.clicks && clicks::allowed() && clicks::start();
    let started = live.screen.as_ref().is_some_and(|screen| screen.stream.start_capture().is_ok()) && live.voice.as_ref().and_then(|voice| voice.writing.as_ref()).is_none_or(|file| file.stream.start_capture().is_ok());
    if !started {
        // Whichever did start is stopped, so nothing records without its bar.
        live.stop_streams();
        if listening {
            clicks::stop();
        }
        return Err(Code::Failed);
    }
    tell_bar(app, BAR_RECORDING);
    if request.sound {
        tell_bar(app, &bar_sound(true));
    }
    if live.camera.is_some() {
        tell_bar(app, &bar_camera(true));
    }
    hold_keys(app, live.voice.is_some());
    if let (Some(mic), true) = (&request.mic, live.voice.is_some()) {
        show_level(app, mic.clone(), &shared);
    }

    set_phase(Phase::Recording { clock: Clock::started(Instant::now()) });
    UNFINISHED.store(true, Ordering::SeqCst);
    *running = Some(live);
    Ok((shared, rx, area, listening))
}

/// Tell the bar how loud the mic is, a few times a second, for as long as
/// this take is being recorded: a voice that is not being heard shows in the
/// first second, not when the take is played back. The level only: the
/// meter keeps no sound (`mic.rs`).
///
/// Muted, the level is still read and the bar is not shown it: it is told
/// instead when somebody is talking (`Talking`), since a voice nobody is
/// recording is otherwise found at playback. So macOS goes on showing the mic
/// in use while a take is muted, and nothing of it is written anywhere.
/// Paused, nothing is recorded and nobody is talking to a take: the meter
/// lets the mic go, and asking for a level opens it again.
fn show_level(app: &AppHandle, mic: String, shared: &Arc<Shared>) {
    let (app, shared) = (app.clone(), shared.clone());
    std::thread::spawn(move || {
        let (mut talking, mut said, mut let_go) = (Talking::default(), false, false);
        while !shared.over.load(Ordering::SeqCst) && shared.asked.get().is_none() {
            let (muted, paused) = (shared.muted.load(Ordering::SeqCst), shared.paused.load(Ordering::SeqCst));
            let level = (!paused).then(|| mic::level(Some(&mic)));
            let now = match level {
                Some(level) if muted => talking.hears(level, Instant::now()),
                _ => {
                    talking.forgets();
                    false
                }
            };
            if now != said {
                tell_bar(&app, &bar_talking(now));
                said = now;
            }
            match level {
                Some(level) if !muted => tell_bar(&app, &bar_level(level)),
                None if !let_go => mic::quiet(),
                _ => {}
            }
            let_go = paused;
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
/// Nothing to mark while it counts down, before the video's first frame,
/// while it is paused (the video has no such moment), or once it has been
/// asked to stop: the count the bar shows is the count the take file will
/// hold.
pub fn mark(app: &AppHandle, at: Instant) {
    let Ok(running) = RUNNING.lock() else {
        return;
    };
    let Some(shared) = running.as_ref().map(|running| &running.shared) else {
        return;
    };
    if shared.asked.get().is_some() || !shared.recording_since().is_some_and(|began| at >= began) {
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

/// Begin the voice's next file, for the part of the take being recorded, and
/// start its stream. True once it is started.
fn open_voice(voice: &mut Voice, shared: &Shared, part: usize) -> bool {
    let n = 1 + shared.voice.lock().map_or(0, |files| files.len());
    let began = Arc::new(OnceLock::new());
    let told = began.clone();
    let opened = (voice.next)(n).and_then(|target| {
        let file = voice_part(&voice.filter, &voice.mic, &target.file, move || {
            let _ = told.set(Instant::now());
        }, &voice.events)?;
        file.stream.start_capture().map_err(|_| Code::Failed)?;
        Ok((target, file))
    });
    let Ok((target, file)) = opened else {
        return false;
    };
    let _ = voice.events.send(Event::VoiceOpened);
    if let Ok(mut files) = shared.voice.lock() {
        files.push(VoicePiece { file: target, began, part });
    }
    voice.writing = Some(file);
    true
}

/// End the file of the voice that is being written, where one is. False when
/// its stream would not stop: then it is still being written.
fn close_voice(voice: &mut Voice) -> bool {
    let Some(file) = voice.writing.take() else {
        return true;
    };
    file.closing.store(true, Ordering::SeqCst);
    if file.stream.stop_capture().is_err() {
        file.closing.store(false, Ordering::SeqCst);
        voice.writing = Some(file);
        return false;
    }
    voice.closed.push(file);
    true
}

/// Mute the mic, or unmute it. Muting stops the voice's stream, which ends its
/// file, and unmuting starts a new stream with the next file, so what is said
/// meanwhile is written nowhere: a mute that only hid the sound in the edit
/// would leave it in a file on disk. Muted, only the mic's level is read, so
/// the bar can say when somebody talks into it (`show_level`).
/// The bar is told what was done, once it is done, so it never says "muted"
/// over a mic that is being recorded, nor "on" before the file has begun.
/// While the take is paused there is no file either way: the press is kept,
/// and decides whether the voice comes back when the take goes on.
/// Nothing happens for a take with no voice, while it counts down, or once it
/// is stopping. Never from the main thread: a stream is waited for.
pub fn mute(app: &AppHandle) {
    let Ok(mut running) = RUNNING.lock() else {
        return;
    };
    let Some(Running { voice: Some(voice), shared, .. }) = running.as_mut() else {
        return;
    };
    if shared.asked.get().is_some() || !pressed_apart(&shared.mute_pressed, MUTE_APART) {
        return;
    }
    let (paused, parts) = (shared.paused.load(Ordering::SeqCst), shared.parts());
    if shared.muted.load(Ordering::SeqCst) {
        // Could not begin a file: still muted, and the bar goes on saying so.
        if paused || open_voice(voice, shared, parts.saturating_sub(1)) {
            shared.muted.store(false, Ordering::SeqCst);
        }
    } else {
        // One more file would be one too many: the mic stays on, and recorded.
        let files = shared.voice.lock().map_or(usize::MAX, |files| files.len());
        if voice_has_room(files, parts) && (paused || close_voice(voice)) {
            shared.muted.store(true, Ordering::SeqCst);
            shared.mutes.fetch_add(1, Ordering::SeqCst);
        }
    }
    tell_bar(app, &bar_muted(shared.muted.load(Ordering::SeqCst)));
}

/// The pause key: pause a take that is recording, go on with one that is
/// paused.
pub fn pause_or_resume(app: &AppHandle) {
    let paused = {
        let Ok(running) = RUNNING.lock() else {
            return;
        };
        let Some(running) = running.as_ref() else {
            return;
        };
        if !pressed_apart(&running.shared.pause_pressed, PAUSE_APART) {
            return;
        }
        running.shared.paused.load(Ordering::SeqCst)
    };
    if paused {
        resume(app);
    } else {
        pause(app);
    }
}

/// Pause the take: every file being written is ended, so nothing that happens
/// until it goes on is in any file. Not the screen, not the voice, not the
/// camera's picture, not the computer's sound. A pause that only hid the
/// stretch in the edit would leave on disk what the person paused to keep out.
///
/// The voice is ended first, then the picture, then the camera, so each part
/// has no voice past its last picture, and a camera that runs a little longer
/// than the picture, which the join cuts to length (`Watch::whole`).
///
/// The bar is told how the take stands once this is done, paused or not, so
/// a press is always answered. Nothing is paused before the take's first
/// picture, or when it has been paused as often as a take may be: then it
/// goes on recording. Nothing happens at all while it counts down or once it
/// is stopping. Never from the main thread: a stream is waited for, and a
/// camera's file ends there.
pub fn pause(app: &AppHandle) {
    let Ok(mut running) = RUNNING.lock() else {
        return;
    };
    let Some(running) = running.as_mut().filter(|running| running.shared.asked.get().is_none()) else {
        return;
    };
    pause_take(app, running);
    tell_paused(app, &running.shared);
}

/// Tell the bar whether the take is paused, and how much of it is recorded.
fn tell_paused(app: &AppHandle, shared: &Shared) {
    tell_bar(app, &bar_paused(shared.paused.load(Ordering::SeqCst), turn_clock(|clock| clock, Instant::now())));
}

fn pause_take(app: &AppHandle, running: &mut Running) {
    let shared = running.shared.clone();
    let parts = shared.parts();
    if shared.recording_since().is_none() || shared.screens() >= MAX_PARTS {
        return;
    }
    let Some(screen) = running.screen.take() else {
        return;
    };
    if !running.voice.as_mut().is_none_or(close_voice) {
        running.screen = Some(screen);
        return;
    }
    screen.ends.store(ENDS_PAUSED, Ordering::SeqCst);
    let at = Instant::now();
    if screen.stream.stop_capture().is_err() {
        // The picture would not stop, so the take goes on, with its voice in
        // a new file. A voice that will not come back is a muted one.
        screen.ends.store(ENDS_ITSELF, Ordering::SeqCst);
        running.screen = Some(screen);
        if let Some(voice) = running.voice.as_mut() {
            if !shared.muted.load(Ordering::SeqCst) && !open_voice(voice, &shared, parts.saturating_sub(1)) {
                shared.muted.store(true, Ordering::SeqCst);
                tell_bar(app, &bar_muted(true));
            }
        }
        return;
    }
    running.closed.push(screen);
    if let Some(part) = shared.parts.lock().ok().as_ref().and_then(|parts| parts.last()) {
        let _ = part.ended.set(at);
    }
    if let Some(camera) = &running.camera {
        running.camera_ends.store(ENDS_PAUSED, Ordering::SeqCst);
        camera.stop();
    }
    shared.paused.store(true, Ordering::SeqCst);
    shared.pauses.fetch_add(1, Ordering::SeqCst);
    turn_clock(|clock| clock.paused(at), at);
}

/// Go on with a paused take: a new part, begun the way a take begins. The
/// camera's file first, then the picture once the camera's has begun, then
/// the voice once the picture has, so each part has its camera from its first
/// picture and no voice before it. That order is what lets the parts be
/// joined without a picture missing where one of them starts (`Watch::whole`).
///
/// It takes as long as a start takes, about a second with a camera, so the
/// bar is told only once every file is being written: it never says
/// "recording" over a take that is not. When the take will not go on, it
/// stays paused and the bar goes on saying so; what was recorded is whole,
/// and Stop saves it. Never from the main thread, like `pause`.
pub fn resume(app: &AppHandle) {
    let Ok(mut running) = RUNNING.lock() else {
        return;
    };
    let Some(running) = running.as_mut().filter(|running| running.shared.asked.get().is_none()) else {
        return;
    };
    resume_take(app, running);
    tell_paused(app, &running.shared);
}

fn resume_take(app: &AppHandle, running: &mut Running) {
    let shared = running.shared.clone();
    if !shared.paused.load(Ordering::SeqCst) {
        return;
    }
    let parts = shared.parts();
    let Ok(part) = next_part(running, shared.another()) else {
        return;
    };
    if let Ok(mut all) = shared.parts.lock() {
        all.push(part);
    }
    if let Some(voice) = running.voice.as_mut() {
        // A voice that will not come back is a muted one, and the bar says so.
        if !shared.muted.load(Ordering::SeqCst) && !open_voice(voice, &shared, parts) {
            shared.muted.store(true, Ordering::SeqCst);
            tell_bar(app, &bar_muted(true));
        }
    }
    shared.paused.store(false, Ordering::SeqCst);
    let at = Instant::now();
    turn_clock(|clock| clock.resumed(at), at);
}

/// Begin part `n` of the take (it counts from 2) and answer once its picture
/// is being written. A part that will not begin leaves nothing running, and
/// what it wrote is no part of the take (`Shared::strays`).
fn next_part(running: &mut Running, n: usize) -> Result<Part, Code> {
    let Running { screen, closed, camera, camera_ends, next, shared, .. } = running;
    let stray = |file: &Target| shared.stray(file);
    let mut of_camera = None;
    if let Some(camera) = camera.as_mut() {
        let target = (next.file)(&part_ending(true, n))?;
        // Its last file has to have ended before the next can begin.
        let until = Instant::now() + CAMERA_FREE_WAIT;
        while camera.is_recording() && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(10));
        }
        let (began, ends) = (Arc::new(OnceLock::new()), Arc::new(AtomicU8::new(ENDS_ITSELF)));
        let (callbacks, beginning) = camera_callbacks(began.clone(), ends.clone(), next.events.clone());
        if camera.is_recording() || !camera.record(&target.file, callbacks) {
            return Err(Code::Failed);
        }
        *camera_ends = ends;
        if beginning.recv_timeout(CAMERA_WAIT).is_err() {
            camera_ends.store(ENDS_UNTOLD, Ordering::SeqCst);
            camera.stop();
            stray(&target);
            return Err(Code::Failed);
        }
        let _ = next.events.send(Event::CameraOpened);
        of_camera = Some((target, began));
    }
    let opened = open_screen(next, closed, shared, n, next.sound);
    match opened {
        Ok((video, began, part)) => {
            *screen = Some(part);
            Ok(Part { video, began, ended: Arc::default(), cameras: of_camera.map(|(file, began)| Filmed::new(file, began)).into_iter().collect(), sound: next.sound, then: Vec::new() })
        }
        Err(code) => {
            // The camera's file had begun: ended as a pause ends one, and no part of the take.
            if let (Some(camera), Some((target, _))) = (camera.as_ref(), &of_camera) {
                camera_ends.store(ENDS_PAUSED, Ordering::SeqCst);
                camera.stop();
                stray(target);
            }
            Err(code)
        }
    }
}

/// Begin file `n` of the screen's (it counts from 2), with the computer's
/// sound or without, and answer once its picture is being written. One that
/// will not begin leaves nothing of itself running, and what it wrote is no
/// part of the take (`Shared::strays`).
fn open_screen(next: &Next, closed: &mut Vec<Screen>, shared: &Shared, n: usize, sound: bool) -> Result<(Target, Arc<OnceLock<Instant>>, Screen), Code> {
    let video = (next.file)(&part_ending(false, n))?;
    let began = Arc::new(OnceLock::new());
    let (told, begun) = mpsc::channel();
    let at = began.clone();
    let part = capture(
        &next.filter,
        next.size,
        sound,
        &video.file,
        move || {
            let _ = at.set(Instant::now());
            let _ = told.send(());
        },
        &next.events,
    )?;
    part.stream.start_capture().map_err(|_| Code::Failed)?;
    if begun.recv_timeout(PART_WAIT).is_err() {
        part.ends.store(ENDS_UNTOLD, Ordering::SeqCst);
        let _ = part.stream.stop_capture();
        closed.push(part);
        shared.stray(&video);
        return Err(Code::Failed);
    }
    let _ = next.events.send(Event::PartOpened);
    Ok((video, began, part))
}

/// Switch the computer's sound off, or on again. Off, it is recorded nowhere
/// until it is switched on: a switch that only silenced the stretch in the
/// edit would leave on disk what the person switched it off to keep out.
///
/// The sound is written into the video's own file by Apple's writer, which
/// ends the file when a running capture is told to stop taking sound (tried,
/// 27 Dec 2026). So a switch is the screen going on in a new file, with a
/// stream of its own that takes the sound or does not: begun first, and the
/// one before it ended once the new one has a picture, so the picture has no
/// gap. The voice and the camera are files of their own and go on as they
/// were. The files are joined when the take stops, each where it began
/// (`Watch::whole`).
///
/// The bar is told how the sound stands once this is done, switched or not.
/// While the take is paused there is no file either way: the press is kept,
/// and decides how the take goes on. Nothing happens for a take that was not
/// asked to record the computer's sound, while it counts down, or once it is
/// stopping. Never from the main thread: a stream is waited for.
pub fn sound(app: &AppHandle) {
    let Ok(mut running) = RUNNING.lock() else {
        return;
    };
    let Some(running) = running.as_mut().filter(|running| running.next.with_sound && running.shared.asked.get().is_none()) else {
        return;
    };
    let shared = running.shared.clone();
    if !pressed_apart(&shared.sound_pressed, SOUND_APART) {
        return;
    }
    let wanted = !running.next.sound;
    if shared.paused.load(Ordering::SeqCst) || go_on_with(running, wanted).is_ok() {
        running.next.sound = wanted;
        shared.sounds.fetch_add(1, Ordering::SeqCst);
    }
    tell_bar(app, &bar_sound(running.next.sound));
}

/// The screen goes on in a new file, with the computer's sound or without.
/// Where it will not, or the take has as many files as one may have, the
/// file being written goes on as it is.
fn go_on_with(running: &mut Running, sound: bool) -> Result<(), Code> {
    let Running { screen, closed, next, shared, .. } = running;
    let files = shared.screens();
    if shared.recording_since().is_none() || files >= MAX_PARTS || screen.is_none() {
        return Err(Code::Failed);
    }
    let (video, began, opened) = open_screen(next, closed, shared, shared.another(), sound)?;
    if let Some(before) = screen.take() {
        before.ends.store(ENDS_PAUSED, Ordering::SeqCst);
        if before.stream.stop_capture().is_err() {
            // It would not stop, so it is still the file being written: the new one is no part of the take,
            // and is counted closed here, since its ending is told to no one.
            before.ends.store(ENDS_ITSELF, Ordering::SeqCst);
            *screen = Some(before);
            opened.ends.store(ENDS_UNTOLD, Ordering::SeqCst);
            let _ = opened.stream.stop_capture();
            closed.push(opened);
            shared.stray(&video);
            let _ = next.events.send(Event::PartClosed);
            return Err(Code::Failed);
        }
        closed.push(before);
    }
    *screen = Some(opened);
    if let Some(part) = shared.parts.lock().ok().as_mut().and_then(|parts| parts.last_mut()) {
        part.then.push(Sequel { video, began, sound });
    }
    Ok(())
}

/// Switch the camera off, or on again. Off, its file is ended and the camera
/// is let go, so its light goes out: a camera kept awake would be a light
/// that says somebody is still being watched. On, it is woken again, which
/// takes as long as a camera takes, and records into a new file. The screen,
/// the voice and the computer's sound go on as they were; the camera's files
/// are joined when the take stops, each where it began, and the take file
/// says when there was none (`Watch::whole`).
///
/// The bar is told how the camera stands once this is done, switched or not,
/// so its switch waits for a camera that is waking. While the take is paused
/// no file is being written either way: the camera is let go, or woken to be
/// ready, and the part the take goes on in has it or has not. Nothing happens
/// for a take that was begun without a camera, while it counts down, or once
/// it is stopping. Never from the main thread: a camera's file ends there,
/// and waking one blocks.
pub fn camera_switch(app: &AppHandle) {
    let Ok(mut running) = RUNNING.lock() else {
        return;
    };
    let Some(running) = running.as_mut().filter(|running| running.next.camera_id.is_some() && running.shared.asked.get().is_none()) else {
        return;
    };
    let shared = running.shared.clone();
    if !pressed_apart(&shared.camera_pressed, CAMERA_APART) {
        return;
    }
    let switched = if running.camera.is_some() { camera_off(running) } else { camera_on(running) };
    if switched {
        shared.cameras.fetch_add(1, Ordering::SeqCst);
    }
    tell_bar(app, &bar_camera(running.camera.is_some()));
}

/// End the camera's file, where one is being written, and let the camera go.
fn camera_off(running: &mut Running) -> bool {
    let Some(camera) = running.camera.take() else {
        return false;
    };
    let shared = running.shared.clone();
    let at = Instant::now();
    if camera.is_recording() {
        running.camera_ends.store(ENDS_PAUSED, Ordering::SeqCst);
        camera.stop();
        // Its ending is told before the camera goes: a camera dropped with its file half ended tells nobody.
        let until = Instant::now() + CAMERA_FREE_WAIT;
        while running.camera_ends.load(Ordering::SeqCst) != ENDS_OVER && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(10));
        }
        if running.camera_ends.swap(ENDS_UNTOLD, Ordering::SeqCst) != ENDS_OVER {
            // It never said: counted closed here, and a late word from it is told to no one.
            let _ = running.next.events.send(Event::CameraClosed);
        }
        if let Some(filmed) = shared.parts.lock().ok().as_ref().and_then(|parts| parts.last()).and_then(|part| part.cameras.last()) {
            let _ = filmed.ended.set(at);
        }
    }
    if let Ok(mut off) = shared.camera_off.lock() {
        off.push((at, None));
    }
    // The light goes out here.
    drop(camera);
    true
}

/// Wake the camera again. Recording, it begins a new file in the part being
/// recorded; paused, it only wakes, and the next part begins its file.
fn camera_on(running: &mut Running) -> bool {
    let Running { camera, camera_ends, next, shared, .. } = running;
    let Some(id) = next.camera_id.clone() else {
        return false;
    };
    let on_at = if shared.paused.load(Ordering::SeqCst) {
        let Some(woken) = Camera::open(&id) else {
            return false;
        };
        *camera = Some(woken);
        Instant::now()
    } else {
        if shared.recording_since().is_none() {
            return false;
        }
        let Ok(target) = (next.file)(&part_ending(true, shared.another())) else {
            return false;
        };
        let (began, ends) = (Arc::new(OnceLock::new()), Arc::new(AtomicU8::new(ENDS_ITSELF)));
        let waking = wake_camera(id, target.file.clone(), began.clone(), ends.clone(), &next.events);
        let Some(woken) = waking.recv_timeout(CAMERA_WAIT + CAMERA_FREE_WAIT).ok().flatten() else {
            // Whatever it wrote is no part of the take, and its ending is told to no one.
            ends.store(ENDS_UNTOLD, Ordering::SeqCst);
            shared.stray(&target);
            return false;
        };
        *camera = Some(woken);
        *camera_ends = ends;
        let _ = next.events.send(Event::CameraOpened);
        let at = began.get().copied().unwrap_or_else(Instant::now);
        if let Some(part) = shared.parts.lock().ok().as_mut().and_then(|parts| parts.last_mut()) {
            part.cameras.push(Filmed::new(target, began));
        }
        at
    };
    if let Some((_, on)) = shared.camera_off.lock().ok().as_mut().and_then(|off| off.last_mut()) {
        *on = Some(on_at);
    }
    true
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

/// A take once it has ended: its video as one file, and how a moment on the
/// wall's clock is a moment of it.
struct Whole {
    stretches: Stretches,
    /// Which stretch of the video each part of the take became, in the order
    /// the parts were begun: none for a part with no picture in it, or one
    /// that could not be joined on.
    of: Vec<Option<usize>>,
    /// How long after the video the camera's file begins, in milliseconds,
    /// where the take has a camera's file that is whole.
    camera: Option<i64>,
    /// Why the take's parts are not one video, where they are not.
    failed: Option<Code>,
    /// The stretches of the video the computer's sound was switched off for,
    /// in milliseconds from and to.
    sound_off: Vec<(i64, i64)>,
    /// And the stretches the camera was switched off for.
    camera_off: Vec<(i64, i64)>,
}

/// A camera's pieces, laid out on the video's clock, as pieces of its own
/// joined file, and how long after the video that file begins, in
/// milliseconds. The file begins where its first part's does: before the
/// video by what that part recorded ahead of the picture, as the camera of
/// a take that was never paused does, so nothing of the first part is from
/// before its file. Every piece is that much later in it than in the video.
fn on_its_own_clock(mut pieces: Vec<Piece>) -> (Vec<Piece>, i64) {
    let (ahead, after) = pieces.first().map(|first| (first.from, first.at)).unwrap_or_default();
    for (k, piece) in pieces.iter_mut().enumerate() {
        if k == 0 {
            (piece.from, piece.lasts, piece.at) = (Duration::ZERO, piece.lasts + ahead, Duration::ZERO);
        } else {
            piece.at = piece.at + ahead - after;
        }
    }
    (pieces, after.as_millis() as i64 - ahead.as_millis() as i64)
}

fn has_content(file: &Path) -> bool {
    std::fs::metadata(file).is_ok_and(|meta| meta.len() > 0)
}

impl Watch {
    fn until_done(self, events: &mpsc::Receiver<Event>) {
        let mut ended_at: Option<Instant> = None;
        // The files being written, of each kind: one of the video from the
        // start, one of the voice and one of the camera's where the take has
        // them, and none of any while it is paused or, for the voice, muted.
        // Counted, since a file's ending and the next one's beginning are
        // told from different threads. `lost` is a track that was asked for
        // and stopped being written before its time.
        let mut video_open = 1usize;
        let mut voice_open = usize::from(self.take.voice.is_some());
        let mut camera_open = usize::from(self.take.camera.is_some());
        let mut lost = false;
        let outcome = loop {
            let event = events.recv_timeout(Duration::from_millis(250));
            // Nobody asked, so a file that ends is the recording ending.
            let by_itself = self.shared.asked.get().is_none() && ended_at.is_none();
            // A mute or a pause closing a file, or the next one beginning: asked for, and the take goes on.
            let on_purpose = matches!(event, Ok(Event::VoiceClosed | Event::VoiceOpened | Event::PartClosed | Event::PartOpened | Event::CameraClosed | Event::CameraOpened));
            match event {
                Ok(Event::Finished | Event::PartClosed) => video_open = video_open.saturating_sub(1),
                Ok(Event::PartOpened) => video_open += 1,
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
                Ok(Event::VoiceFinished | Event::VoiceClosed) => voice_open = voice_open.saturating_sub(1),
                Ok(Event::VoiceOpened) => voice_open += 1,
                Ok(Event::VoiceFailed) => (voice_open, lost) = (voice_open.saturating_sub(1), true),
                // A camera that is unplugged ends its file whole.
                Ok(Event::CameraFinished) => (camera_open, lost) = (camera_open.saturating_sub(1), lost || by_itself),
                Ok(Event::CameraClosed) => camera_open = camera_open.saturating_sub(1),
                Ok(Event::CameraOpened) => camera_open += 1,
                Ok(Event::CameraFailed) => (camera_open, lost) = (camera_open.saturating_sub(1), true),
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => break Err(Code::Failed),
            }
            // Whichever ended, the rest end with it. A take that goes on
            // without its voice or its camera is one nobody asked for: it is
            // brought to its ending instead, and told as failed.
            if event.is_ok() && by_itself && !on_purpose {
                ended_at = Some(Instant::now());
                if let Ok(running) = RUNNING.lock() {
                    if let Some(running) = running.as_ref() {
                        running.stop_streams();
                    }
                }
            }
            // Every file is closed and the take is over. Paused, every file
            // is closed too, and the take is not over: nobody stopped it.
            let asked = self.shared.asked.get().copied();
            if asked.or(ended_at).is_some() && video_open == 0 && voice_open == 0 && camera_open == 0 {
                break if lost { Err(self.failure()) } else { Ok(()) };
            }
            // Asked to stop, or ended by itself, and the writers have had their time.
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
            for file in self.files(true) {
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
        // What a take that would not go on left behind is no part of it.
        for file in self.files(false) {
            let _ = to_trash(&file.file);
        }
        let whole = self.whole();
        let saved = self.saved(&whole);
        if let Some(saved) = &saved {
            self.write_notes(saved, &whole, &heard);
        }
        // Everything is on disk. Before what asks the main thread for
        // something: it may be waiting on this, to quit.
        UNFINISHED.store(false, Ordering::SeqCst);
        // A take whose parts would not join is told as failed, with what there is of it.
        let outcome = outcome.and(whole.failed.map_or(Ok(()), Err));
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

    fn parts(&self) -> Vec<Part> {
        self.shared.parts.lock().map(|parts| parts.clone()).unwrap_or_default()
    }

    /// The files the take wrote or began, whole or not. With `all`, every one
    /// of them; without, only what was begun for a part that never came to be.
    fn files(&self, all: bool) -> Vec<Target> {
        let strays = self.shared.strays.lock().map(|strays| strays.clone()).unwrap_or_default();
        if !all {
            return strays;
        }
        let parts = self.parts();
        let of_parts = parts.iter().flat_map(|part| std::iter::once(part.video.clone()).chain(part.then.iter().map(|more| more.video.clone())).chain(part.cameras.iter().map(|filmed| filmed.file.clone())));
        let voice = self.shared.voice.lock().map(|files| files.iter().map(|piece| piece.file.clone()).collect::<Vec<_>>()).unwrap_or_default();
        of_parts.chain(voice).chain(strays).collect()
    }

    /// The take as one video. Written in one file, it is that file, as long
    /// as it was recorded for. Paused, or with the computer's sound switched,
    /// its files are joined into that one here: a part as long as its
    /// picture, after the part before it, and a file the screen went on in
    /// where it began in its part. The camera's are joined into the camera's
    /// (`join.rs`). The files go once the whole is written. Where they will
    /// not join, the first file is the video, the rest stay beside it, and
    /// the take is told as failed.
    fn whole(&self) -> Whole {
        let parts = self.parts();
        let end = self.shared.asked.get().copied().unwrap_or_else(Instant::now);
        // The first file as the whole video, `lasts` long: what a take written in one file is.
        let alone = |lasts: Option<Duration>, failed: Option<Code>| {
            let first = parts.first();
            let stretch = first.and_then(|part| part.began.get().copied()).zip(lasts);
            let stretches = Stretches::new(stretch.into_iter().collect());
            let camera = first.and_then(|part| part.cameras.first()).filter(|filmed| has_content(&filmed.file.file)).and_then(|filmed| stretches.beside(0, *filmed.began.get()?));
            let of = (0..parts.len()).map(|n| (n == 0 && stretch.is_some()).then_some(0)).collect();
            let camera_off = if camera.is_some() { self.camera_off(&stretches) } else { Vec::new() };
            Whole { stretches, of, camera, failed, sound_off: Vec::new(), camera_off }
        };
        // In one file of the screen's and no more than one of the camera's, there is nothing to join.
        if parts.iter().map(|part| 1 + part.then.len()).sum::<usize>() < 2 && parts.iter().map(|part| part.cameras.len()).sum::<usize>() < 2 {
            // As long as it was recorded for: to Stop, or to the pause it never went on from.
            let lasts = parts.first().and_then(|part| Some(part.ended.get().copied().unwrap_or(end).saturating_duration_since(*part.began.get()?)));
            return alone(lasts, None);
        }

        // Every file of the screen's, in order, and how each follows the one before it: a part's first
        // where the part before it ends, a file the screen went on in where it began in its part.
        let files: Vec<(&Part, &Target, bool, Option<Duration>)> = parts
            .iter()
            .flat_map(|part| {
                let went_on = part.then.iter().filter_map(move |more| Some((part, &more.video, more.sound, Some(more.began.get()?.saturating_duration_since(*part.began.get()?)))));
                std::iter::once((part, &part.video, part.sound, None)).chain(went_on)
            })
            .collect();
        let placed = join::in_step(&files.iter().map(|(_, video, _, into)| (video.file.clone(), *into)).collect::<Vec<_>>());
        // The parts with a picture in them, and how long each one is in the video: from where its first
        // file starts to where its last one ends.
        let mut of = Vec::new();
        let mut kept: Vec<(&Part, Instant, Duration)> = Vec::new();
        let mut video: Vec<Piece> = Vec::new();
        let mut heard: Vec<(Duration, Duration, bool)> = Vec::new();
        let mut unread: Vec<&Target> = Vec::new();
        for ((part, file, sound, into), placed) in files.iter().zip(placed) {
            let pictured = part.began.get().copied().zip(placed);
            if into.is_none() {
                of.push(pictured.map(|_| kept.len()));
                kept.extend(pictured.map(|(began, (_, lasts))| (*part, began, lasts)));
            }
            let Some((_, (at, lasts))) = pictured else {
                unread.extend(into.map(|_| *file));
                continue;
            };
            if let Some((_, _, whole)) = kept.last_mut().filter(|_| into.is_some()) {
                *whole += lasts;
            }
            heard.push((at, lasts, *sound));
            video.push(Piece { file: file.file.clone(), from: Duration::ZERO, lasts, at });
        }
        let stretches = Stretches::new(kept.iter().map(|(_, began, lasts)| (*began, *lasts)).collect());
        // One file that is already the video is the video as it is.
        let as_it_is = video.len() == 1 && video[0].file == self.take.video.file;
        if let Err(code) = if as_it_is { Ok(()) } else { self.join(&video, &self.take.video, false) } {
            return alone(of.first().copied().flatten().and_then(|_| video.first()).map(|first| first.lasts), Some(code));
        }
        // A part with no picture in it (the take was stopped as it went on) is no part of the video.
        for (part, _) in parts.iter().zip(&of).filter(|(part, of)| of.is_none() && part.video.file != self.take.video.file) {
            for file in std::iter::once(&part.video).chain(part.then.iter().map(|more| &more.video)).chain(part.cameras.iter().map(|filmed| &filmed.file)) {
                let _ = to_trash(&file.file);
            }
        }
        // A file the screen went on in that is no video is no part of it either.
        for file in unread {
            let _ = to_trash(&file.file);
        }
        // Only a take that records the computer's sound has stretches without it.
        let sound_off = if self.request.sound { sound_off(&heard) } else { Vec::new() };

        // The camera's files, each cut to its stretch of the video: one begun with its part begins before
        // the picture and ends after it, and one the camera was switched on or off for begins or ends
        // inside it. One that began late starts that much into its stretch, and the camera's picture
        // holds until then.
        let camera: Vec<Piece> = kept
            .iter()
            .enumerate()
            .flat_map(|(k, (part, began, lasts))| {
                let stretches = &stretches;
                part.cameras.iter().filter_map(move |filmed| {
                    let (from, lasts, late) = filmed_in((*began, *lasts), *filmed.began.get()?, filmed.ended.get().copied()).filter(|_| has_content(&filmed.file.file))?;
                    Some(Piece { file: filmed.file.file.clone(), from, lasts, at: stretches.starts(k) + late })
                })
            })
            .collect();
        let (camera, after) = on_its_own_clock(camera);
        // One file that is already the camera's own is the camera's file as it is.
        let as_it_is = |file: &Target| camera.len() == 1 && camera[0].file == file.file;
        let (camera, failed) = match (&self.take.camera, camera.is_empty()) {
            (Some(file), false) if as_it_is(file) => (Some(after), None),
            (Some(file), false) => match self.join(&camera, file, true) {
                Ok(()) => (Some(after), None),
                // The video is whole and the camera's parts are not one file: a take without the camera it was asked for.
                Err(code) => (None, Some(code)),
            },
            (Some(_), true) => (None, Some(Code::Failed)),
            (None, _) => (None, None),
        };
        let camera_off = if camera.is_some() { self.camera_off(&stretches) } else { Vec::new() };
        Whole { stretches, of, camera, failed, sound_off, camera_off }
    }

    /// The stretches of the video the camera was switched off for, in
    /// milliseconds from and to. Off in a pause is off from where the take
    /// goes on; never on again is off to the end.
    fn camera_off(&self, stretches: &Stretches) -> Vec<(i64, i64)> {
        let switched = self.shared.camera_off.lock().map(|off| off.clone()).unwrap_or_default();
        let length = stretches.length().as_millis() as i64;
        stretches_off(&switched.iter().map(|(off, on)| (stretches.from(*off), on.map(|on| stretches.from(on)))).collect::<Vec<_>>(), length)
    }

    /// Join `pieces` into one file that takes `into`'s name, which is the
    /// take's own and until now its first part's. The parts go only once the
    /// whole is written and named.
    fn join(&self, pieces: &[Piece], into: &Target, camera: bool) -> Result<(), Code> {
        let size: u64 = pieces.iter().filter_map(|piece| std::fs::metadata(&piece.file).ok()).map(|meta| meta.len()).sum();
        if free_bytes(&into.file).is_some_and(|free| free < size + ROOM_TO_START / 16) {
            return Err(Code::NoSpace);
        }
        let joined = another_file(&self.request, &self.take, joined_ending(camera), false)?;
        if !join::join(pieces, &joined.file, if camera { Kind::Mov } else { Kind::Mp4 }) {
            return Err(Code::Failed);
        }
        std::fs::rename(&joined.file, &into.file).map_err(|_| Code::Failed)?;
        for piece in pieces.iter().filter(|piece| piece.file != into.file) {
            let _ = std::fs::remove_file(&piece.file);
        }
        Ok(())
    }

    /// The video as it ended up, if anything was written, with the tracks
    /// that really are on disk beside it.
    fn saved(&self, whole: &Whole) -> Option<Saved> {
        let meta = std::fs::metadata(&self.take.video.file).ok().filter(|m| m.len() > 0)?;
        // A video that never had a picture is not one.
        let seconds = whole.of.iter().any(Option::is_some).then(|| whole.stretches.length().as_secs_f64())?;
        let modified_ms = meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64);
        let (voice, camera) = (!self.voice(whole).is_empty(), whole.camera.is_some());
        let tracks = tracks(&self.request).into_iter().filter(|track| match *track {
            "mic" => voice,
            "camera" => camera,
            "clicks" => self.listening,
            _ => true,
        });
        let tracks = tracks.collect();
        let (mutes, pauses, sound_switches, camera_switches) = (self.shared.mutes.load(Ordering::SeqCst), self.shared.pauses.load(Ordering::SeqCst), self.shared.sounds.load(Ordering::SeqCst), self.shared.cameras.load(Ordering::SeqCst));
        Some(Saved { grant_id: self.request.grant_id.clone(), path: self.take.video.rel.clone(), seconds, tracks, modified_ms, marks: self.marks(whole).len(), mutes, pauses, sound_switches, camera_switches })
    }

    /// The moments marked, on the video's own clock.
    fn marks(&self, whole: &Whole) -> Vec<i64> {
        let marked: Vec<i64> = self.shared.marks.lock().map(|marks| marks.iter().filter_map(|at| whole.stretches.at(*at)).collect()).unwrap_or_default();
        marks_in_video(&marked, whole.stretches.length().as_millis() as i64)
    }

    /// The voice's files with something in them, in the order they were
    /// begun, and how long after the video's start each begins. One that
    /// never began (unmuted as the take was stopped) is not a file of the
    /// voice, and neither is one of a part that is not in the video.
    fn voice(&self, whole: &Whole) -> Vec<(String, i64)> {
        let files = self.shared.voice.lock().map(|files| files.clone()).unwrap_or_default();
        files
            .iter()
            .filter(|piece| has_content(&piece.file.file))
            .filter_map(|piece| Some((piece.file.rel.clone(), whole.stretches.beside((*whole.of.get(piece.part)?)?, *piece.began.get()?)?)))
            .collect()
    }

    /// The take file, beside the video. Never over a file that is there.
    fn write_notes(&self, saved: &Saved, whole: &Whole, heard: &[(Instant, f64, f64)]) {
        use std::io::Write;
        let clicks = self.listening.then(|| {
            let heard: Vec<(i64, f64, f64)> = heard.iter().filter_map(|(at, x, y)| Some((whole.stretches.at(*at)?, *x, *y))).collect();
            let bar: Vec<(i64, Area)> = island::trail().into_iter().map(|(since, bar)| (whole.stretches.from(since), bar)).collect();
            clicks_in_video(&heard, (saved.seconds * 1000.0) as i64, self.area, &bar)
        });
        let voice = self.voice(whole);
        let voice: Vec<(&str, i64)> = voice.iter().map(|(file, after)| (file.as_str(), *after)).collect();
        let camera = self.take.camera.as_ref().zip(whole.camera).map(|(file, after)| (file.rel.as_str(), after, whole.camera_off.as_slice()));
        let notes = take_notes(&self.take.video.rel, &voice, camera, clicks, &self.marks(whole), &whole.stretches.pauses(), &whole.sound_off);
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
                BarNavigation::Mute => drop(std::thread::spawn(move || mute(&app))),
                // Off this thread like Stop, and for its reason: a camera's file ends here.
                BarNavigation::Pause => drop(std::thread::spawn(move || pause(&app))),
                BarNavigation::Resume => drop(std::thread::spawn(move || resume(&app))),
                BarNavigation::Sound => drop(std::thread::spawn(move || sound(&app))),
                // Off this thread, and for more than its reason: a camera's file ends here, and one wakes.
                BarNavigation::Camera => drop(std::thread::spawn(move || camera_switch(&app))),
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
    fn a_joined_camera_begins_where_its_first_part_does_and_keeps_what_it_recorded_ahead() {
        let ms = Duration::from_millis;
        let piece = |from, lasts, at| Piece { file: PathBuf::from("camera.mov"), from: ms(from), lasts: ms(lasts), at: ms(at) };
        // Three stretches of the video, at 0, 5 s and 7 s. Each part of the camera began before its
        // picture: 1,094 ms before the first, a few hundred before the others.
        let (pieces, after) = on_its_own_clock(vec![piece(1094, 5000, 0), piece(360, 2000, 5000), piece(340, 1500, 7000)]);
        // The file is the first part from its start, so it begins that long before the video, and a
        // moment of the video is that much later in it.
        assert_eq!(after, -1094);
        assert_eq!(pieces, [piece(0, 6094, 0), piece(360, 2000, 6094), piece(340, 1500, 8094)]);

        // A camera that began after its first picture: the file begins that long after the video.
        let (pieces, after) = on_its_own_clock(vec![piece(0, 4800, 200), piece(360, 2000, 5000)]);
        assert_eq!((pieces, after), (vec![piece(0, 4800, 0), piece(360, 2000, 4800)], 200));
        assert_eq!(on_its_own_clock(vec![]), (vec![], 0));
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
        let (tx, events) = mpsc::channel();
        let scale = 2.0;
        let size = ((f64::from(display.width()) * scale) as u32, (f64::from(display.height()) * scale) as u32);
        let mut screen = capture(filter, size, false, &file, || {}, &tx).unwrap();
        let seen = Arc::new(Mutex::new(None));
        screen.stream.add_output_handler(Look { seen: seen.clone(), screen_height: f64::from(display.height()), scale }, SCStreamOutputType::Screen);
        screen.stream.start_capture().expect("the stream starts");
        std::thread::sleep(Duration::from_millis(1500));
        screen.stream.stop_capture().expect("the stream stops");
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

    /// What a writer is handed to say when its file began.
    fn says(began: &Arc<OnceLock<Instant>>) -> impl Fn() + Send + 'static {
        let began = began.clone();
        move || {
            let _ = began.set(Instant::now());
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

        let (tx, events) = mpsc::channel();
        let began = Arc::new(OnceLock::new());
        let screen = capture(&filter, (display.width() * 2, display.height() * 2), true, &file, says(&began), &tx).unwrap();
        screen.stream.start_capture().expect("the stream starts");
        std::thread::sleep(Duration::from_secs(2));
        screen.stream.stop_capture().expect("the stream stops");

        let finished = std::iter::from_fn(|| events.recv_timeout(SAVE_WAIT).ok()).any(|event| matches!(event, Event::Finished));
        assert!(finished, "the writer said the file was whole");
        assert!(began.get().is_some(), "and when it began");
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

        let (tx, events) = mpsc::channel();
        let began: [Arc<OnceLock<Instant>>; 2] = [Arc::default(), Arc::default()];
        let screen = capture(&filter, (display.width() * 2, display.height() * 2), false, &video, says(&began[0]), &tx).unwrap();
        let second = voice_part(&filter, &mic, &voice, says(&began[1]), &tx).unwrap();
        screen.stream.start_capture().expect("the stream starts");
        second.stream.start_capture().expect("the voice's stream starts");
        std::thread::sleep(Duration::from_secs(2));
        screen.stream.stop_capture().expect("the stream stops");
        second.stream.stop_capture().expect("the voice's stream stops");

        let (mut video_whole, mut voice_whole) = (false, false);
        while !(video_whole && voice_whole) {
            match events.recv_timeout(SAVE_WAIT).expect("both writers said their file was whole") {
                Event::Finished => video_whole = true,
                Event::VoiceFinished => voice_whole = true,
                Event::Failed | Event::VoiceFailed | Event::CameraFailed => panic!("a writer failed"),
                Event::StreamEnded | Event::StoppedInMacos | Event::CameraFinished | Event::VoiceClosed | Event::VoiceOpened => {}
                Event::PartClosed | Event::PartOpened | Event::CameraClosed | Event::CameraOpened => {}
            }
        }
        let gap = began[1].get().unwrap().saturating_duration_since(*began[0].get().unwrap());
        println!("{name}: {} bytes of voice, begun {} ms after the video", std::fs::metadata(&voice).unwrap().len(), gap.as_millis());
        assert!(std::fs::metadata(&voice).unwrap().len() > 1_000);
        assert!(std::fs::metadata(&video).unwrap().len() > 10_000);
    }

    /// A mute, against the real mic, as `mute` does it: the voice's stream is
    /// stopped, which ends its file, and a new stream begins the next file.
    /// Each file is whole and as long as the mic was on, so the second and a
    /// half it was muted for is in neither, and the second begins when the
    /// mic was unmuted. Ignored by default: it needs what `the_real_voice`
    /// needs.
    ///
    ///   cargo test --lib the_real_mute -- --ignored --nocapture
    #[test]
    #[ignore]
    fn the_real_mute_leaves_what_was_said_in_no_file() {
        assert_eq!(mic::access(), Access::Allowed, "the microphone is allowed for this terminal");
        let (mic, name) = mic::devices().into_iter().next().expect("a microphone");
        let content = SCShareableContent::get().expect("Screen Recording is allowed for this terminal");
        let display = content.displays().into_iter().next().expect("a screen, unlocked");
        let filter = SCContentFilter::create().with_display(&display).with_excluding_windows(&[]).build();
        let dir = tempfile::tempdir().unwrap();
        let (first, second) = (dir.path().join("take.voice.mp4"), dir.path().join("take.voice-2.mp4"));
        let (on, muted) = (Duration::from_secs(2), Duration::from_millis(1_500));

        let (tx, events) = mpsc::channel();
        let began: [Arc<OnceLock<Instant>>; 2] = [Arc::default(), Arc::default()];
        let part = |file: &Path, at: &Arc<OnceLock<Instant>>| voice_part(&filter, &mic, file, says(at), &tx).unwrap();
        let until = |wanted: fn(&Event) -> bool| std::iter::from_fn(|| events.recv_timeout(SAVE_WAIT).ok()).any(|event| wanted(&event));

        let one = part(&first, &began[0]);
        one.stream.start_capture().expect("the voice's stream starts");
        std::thread::sleep(on);

        // Mute: the stream stops and its file says it was closed on purpose.
        one.closing.store(true, Ordering::SeqCst);
        let closing = Instant::now();
        one.stream.stop_capture().expect("the first stream stops");
        assert!(until(|event| matches!(event, Event::VoiceClosed)), "the first file was closed by the mute");
        println!("closing the file took {} ms", closing.elapsed().as_millis());
        std::thread::sleep(muted);

        // Unmute: a new stream, and a new file.
        let asked = Instant::now();
        let two = part(&second, &began[1]);
        two.stream.start_capture().expect("the second stream starts");
        let started = asked.elapsed();
        std::thread::sleep(on);
        two.stream.stop_capture().expect("the second stream stops");
        assert!(until(|event| matches!(event, Event::VoiceFinished)), "the second file ended with the take");

        let seconds = |file: &Path| {
            let said = std::process::Command::new("/usr/bin/afinfo").arg(file).output().expect("afinfo");
            let said = String::from_utf8_lossy(&said.stdout).into_owned();
            said.lines().find_map(|line| line.trim().strip_prefix("estimated duration: ")?.split(' ').next()?.parse::<f64>().ok()).unwrap_or_else(|| panic!("no length in: {said}"))
        };
        let (a, b) = (seconds(&first), seconds(&second));
        let apart = began[1].get().expect("the second file began").saturating_duration_since(*began[0].get().expect("the first file began"));
        let late = began[1].get().unwrap().saturating_duration_since(asked);
        println!(
            "{name}: {a:.2} s, then muted, then {b:.2} s; the second began {} ms after the first; its stream took {} ms to start and its file began {} ms after it was asked for",
            apart.as_millis(),
            started.as_millis(),
            late.as_millis()
        );
        // Each is as long as the mic was on for, give or take a writer's start and end: what was said
        // while the mic was on is all there, and nothing of the mute is.
        assert!((a - on.as_secs_f64()).abs() < 0.3, "the first file is {a} s");
        assert!((b - on.as_secs_f64()).abs() < 0.3, "the second file is {b} s");
        // And the second sits after the mute on the first one's clock.
        assert!(apart >= on + muted - Duration::from_millis(100), "the second began {apart:?} after the first");
        // Unmuting is not a wait a person would notice before the bar says the mic is on.
        assert!(late < Duration::from_millis(600), "the second file began {late:?} after it was asked for");
    }

    /// A pause, against the real screen, as `pause` and `resume` do it: the
    /// stream is stopped, which ends its file, and a new stream of the same
    /// pick begins the next part. Each part is as long as it was recorded
    /// for, so the second and a half it was paused for is in neither; the
    /// two join into one video as long as both, its picture as it was
    /// recorded; and going on is not a wait a person would mind. Ignored by
    /// default: it needs what `the_real_screen` needs.
    ///
    ///   cargo test --lib the_real_pause -- --ignored --nocapture
    #[test]
    #[ignore]
    fn the_real_pause_leaves_what_happened_in_no_file() {
        let content = SCShareableContent::get().expect("Screen Recording is allowed for this terminal");
        let display = content.displays().into_iter().next().expect("a screen, unlocked");
        let filter = SCContentFilter::create().with_display(&display).with_excluding_windows(&[]).build();
        let size = (display.width() * 2, display.height() * 2);
        let dir = tempfile::tempdir().unwrap();
        let (first, second, whole) = (dir.path().join("take.mp4"), dir.path().join("take.part-2.mp4"), dir.path().join("take.joined.mp4"));
        let (on, paused) = (Duration::from_secs(2), Duration::from_millis(1_500));

        let (tx, events) = mpsc::channel();
        let began: [Arc<OnceLock<Instant>>; 2] = [Arc::default(), Arc::default()];
        let until = |wanted: fn(&Event) -> bool| std::iter::from_fn(|| events.recv_timeout(SAVE_WAIT).ok()).any(|event| wanted(&event));
        let begun = |at: &Arc<OnceLock<Instant>>| std::iter::repeat_with(|| std::thread::sleep(Duration::from_millis(5))).take(1_000).find_map(|()| at.get().copied()).expect("the part's file began");

        // With the computer's sound, so the parts have the two tracks a take can have.
        let one = capture(&filter, size, true, &first, says(&began[0]), &tx).unwrap();
        one.stream.start_capture().expect("the stream starts");
        let first_began = begun(&began[0]);
        std::thread::sleep(on);

        // Pause: the stream stops, and its writer says the file was closed on purpose.
        one.ends.store(ENDS_PAUSED, Ordering::SeqCst);
        let closing = Instant::now();
        one.stream.stop_capture().expect("the first stream stops");
        let first_ran = closing.saturating_duration_since(first_began);
        assert!(until(|event| matches!(event, Event::PartClosed)), "the first part was closed by the pause");
        println!("closing the part took {} ms", closing.elapsed().as_millis());
        std::thread::sleep(paused);

        // Go on: a new stream of the same pick, and a new file.
        let asked = Instant::now();
        let two = capture(&filter, size, true, &second, says(&began[1]), &tx).unwrap();
        two.stream.start_capture().expect("the second stream starts");
        let started = asked.elapsed();
        let late = begun(&began[1]).saturating_duration_since(asked);
        std::thread::sleep(on);
        let stopping = Instant::now();
        two.stream.stop_capture().expect("the second stream stops");
        let second_ran = stopping.saturating_duration_since(*began[1].get().unwrap());
        assert!(until(|event| matches!(event, Event::Finished)), "the second part ended with the take");

        // As long as each one's picture; the first a few milliseconds longer where the second needs it to start on its beat.
        let [Some((_, a)), Some((_, b))] = join::in_step(&[(first.clone(), None), (second.clone(), None)])[..] else { panic!("both parts are videos") };
        let (alone, last) = (join::length(&first).unwrap(), join::length(&second).unwrap());
        let longer = a.as_secs_f64() - alone.as_secs_f64();
        assert!((-1e-6..0.04).contains(&longer) && (b.as_secs_f64() - last.as_secs_f64()).abs() < 1e-6, "{a:?} for {alone:?}, {b:?} for {last:?}");
        println!(
            "{:.3} s recorded for {:.3} s, then paused, then {:.3} s recorded for {:.3} s; the second stream took {} ms to start and its file began {} ms after it was asked for",
            a.as_secs_f64(),
            first_ran.as_secs_f64(),
            b.as_secs_f64(),
            second_ran.as_secs_f64(),
            started.as_millis(),
            late.as_millis()
        );
        // Each part is as long as it was recorded for, give or take a frame or two at its end:
        // on a screen where nothing moves, too, which is when a writer might stop early.
        for (length, ran) in [(a, first_ran), (b, second_ran)] {
            assert!((length.as_secs_f64() - ran.as_secs_f64()).abs() < 0.25, "a part of {length:?} was recorded for {ran:?}");
        }
        assert!(late < Duration::from_secs(1), "the second part began {late:?} after it was asked for");

        let joining = Instant::now();
        let pieces = [Piece { file: first.clone(), from: Duration::ZERO, lasts: a, at: Duration::ZERO }, Piece { file: second.clone(), from: Duration::ZERO, lasts: b, at: a }];
        assert!(join::join(&pieces, &whole, Kind::Mp4), "the parts join");
        let joined = join::length(&whole).expect("the whole is a video");
        let bytes = |file: &Path| std::fs::metadata(file).unwrap().len();
        println!("joined in {} ms: {:.3} s, {} bytes from {} and {}", joining.elapsed().as_millis(), joined.as_secs_f64(), bytes(&whole), bytes(&first), bytes(&second));
        assert!((joined.as_secs_f64() - (a + b).as_secs_f64()).abs() < 0.05, "the whole is {joined:?}, its parts {a:?} and {b:?}");
        // For a look at what was written with ffprobe, which is how the render helper reads it: the
        // parts and the whole are left in the folder `DUCT_KEEP_PARTS` names. They show the screen.
        if let Some(keep) = std::env::var_os("DUCT_KEEP_PARTS").map(PathBuf::from) {
            for (file, name) in [(&first, "part-1.mp4"), (&second, "part-2.mp4"), (&whole, "whole.mp4")] {
                std::fs::copy(file, keep.join(name)).expect("the folder to keep the parts in is there");
            }
        }
    }
    /// The computer's sound switched off and on again, against the real
    /// screen, as `sound` does it: the screen goes on in a new file that
    /// takes no sound, begun before the first is ended, and then in a third
    /// that takes it again. The file written meanwhile has no sound in it at
    /// all; the three join into one video as long as the take ran, with a
    /// tone that played throughout there before and after and gone between,
    /// where the switches were. Ignored by default: it needs what
    /// `the_real_screen` needs and ffmpeg, and it plays a quiet tone.
    ///
    ///   cargo test --lib the_real_sound_switch -- --ignored --nocapture
    #[test]
    #[ignore]
    fn the_real_sound_switch_leaves_the_sound_in_no_file_while_it_is_off() {
        use std::process::Command;
        let content = SCShareableContent::get().expect("Screen Recording is allowed for this terminal");
        let display = content.displays().into_iter().next().expect("a screen, unlocked");
        let filter = SCContentFilter::create().with_display(&display).with_excluding_windows(&[]).build();
        let size = (display.width() * 2, display.height() * 2);
        let dir = tempfile::tempdir().unwrap();
        let files = [dir.path().join("take.mp4"), dir.path().join("take.part-2.mp4"), dir.path().join("take.part-3.mp4")];
        let (whole, tone) = (dir.path().join("take.joined.mp4"), dir.path().join("tone.wav"));
        let each = Duration::from_secs(3);
        let made = Command::new("ffmpeg").args(["-v", "error", "-f", "lavfi", "-i", "sine=f=660:d=20", "-af", "volume=0.25"]).arg(&tone).status().expect("ffmpeg is on the path");
        assert!(made.success(), "a tone to play");
        let mut playing = Command::new("/usr/bin/afplay").arg(&tone).spawn().unwrap();
        std::thread::sleep(Duration::from_millis(500));

        let (tx, events) = mpsc::channel();
        let began: [Arc<OnceLock<Instant>>; 3] = [Arc::default(), Arc::default(), Arc::default()];
        let until = |wanted: fn(&Event) -> bool| std::iter::from_fn(|| events.recv_timeout(SAVE_WAIT).ok()).any(|event| wanted(&event));
        let begun = |at: &Arc<OnceLock<Instant>>| std::iter::repeat_with(|| std::thread::sleep(Duration::from_millis(5))).take(1_000).find_map(|()| at.get().copied()).expect("the file began");
        // The screen goes on in file `n`, and the one before it is ended once this one has a picture.
        let go_on = |n: usize, sound: bool, before: &Screen| {
            let asked = Instant::now();
            let next = capture(&filter, size, sound, &files[n], says(&began[n]), &tx).unwrap();
            next.stream.start_capture().expect("the next stream starts");
            let late = begun(&began[n]).saturating_duration_since(asked);
            before.ends.store(ENDS_PAUSED, Ordering::SeqCst);
            before.stream.stop_capture().expect("the stream before it stops");
            assert!(until(|event| matches!(event, Event::PartClosed)), "the file before it was closed on purpose");
            println!("file {} began {} ms after it was asked for, and the switch took {} ms in all", n + 1, late.as_millis(), asked.elapsed().as_millis());
            assert!(late < Duration::from_secs(1), "the screen went on {late:?} after it was asked to");
            next
        };

        let one = capture(&filter, size, true, &files[0], says(&began[0]), &tx).unwrap();
        one.stream.start_capture().expect("the stream starts");
        let first_began = begun(&began[0]);
        std::thread::sleep(each);
        let two = go_on(1, false, &one);
        std::thread::sleep(each);
        let three = go_on(2, true, &two);
        std::thread::sleep(each);
        let stopping = Instant::now();
        three.stream.stop_capture().expect("the last stream stops");
        assert!(until(|event| matches!(event, Event::Finished)), "the last file ended with the take");
        let _ = playing.kill();
        let _ = playing.wait();
        let ran = stopping.saturating_duration_since(first_began);

        // What was written while the sound was off has no sound track at all.
        let sound_in = |file: &Path| {
            let out = Command::new("ffprobe").args(["-v", "error", "-select_streams", "a", "-show_entries", "stream=index", "-of", "csv=p=0"]).arg(file).output().expect("ffprobe is on the path");
            !String::from_utf8_lossy(&out.stdout).trim().is_empty()
        };
        assert_eq!(files.each_ref().map(|file| sound_in(file)), [true, false, true]);

        // Each file where it began, counted from the first; the one before it is there until then.
        let into = |n: usize| began[n].get().unwrap().saturating_duration_since(first_began);
        let placed: Vec<(Duration, Duration)> = join::in_step(&[(files[0].clone(), None), (files[1].clone(), Some(into(1))), (files[2].clone(), Some(into(2)))]).into_iter().map(|file| file.expect("every file is a video")).collect();
        for (n, (at, _)) in placed.iter().enumerate().skip(1) {
            let late = at.as_secs_f64() - into(n).as_secs_f64();
            assert!((-1e-3..0.04).contains(&late), "file {} is at {at:?} and began {:?} in", n + 1, into(n));
        }
        let pieces: Vec<Piece> = files.iter().zip(&placed).map(|(file, (at, lasts))| Piece { file: file.clone(), from: Duration::ZERO, lasts: *lasts, at: *at }).collect();
        let joining = Instant::now();
        assert!(join::join(&pieces, &whole, Kind::Mp4), "the files join");
        let joined = join::length(&whole).expect("the whole is a video");
        println!("joined in {} ms: {:.3} s for {:.3} s recorded", joining.elapsed().as_millis(), joined.as_secs_f64(), ran.as_secs_f64());
        assert!((joined.as_secs_f64() - ran.as_secs_f64()).abs() < 0.25, "the whole is {joined:?} and the take ran {ran:?}");

        // The tone is gone from the second file's start to the third's, and nowhere else.
        let out = Command::new("ffmpeg").args(["-v", "info", "-i"]).arg(&whole).args(["-vn", "-af", "silencedetect=noise=-50dB:d=0.3", "-f", "null", "-"]).output().unwrap();
        let log = String::from_utf8_lossy(&out.stderr);
        let said = |word: &str| -> Vec<f64> { log.lines().filter_map(|line| line.split(word).nth(1)?.split_whitespace().next()?.parse().ok()).collect() };
        let (starts, ends) = (said("silence_start: "), said("silence_end: "));
        println!("the sound is off from {starts:?} to {ends:?}; the files are at {placed:?}");
        let [from] = starts[..] else { panic!("one stretch with no sound: {starts:?}") };
        let [to] = ends[..] else { panic!("and it ends: {ends:?}") };
        assert!((from - placed[1].0.as_secs_f64()).abs() < 0.15 && (to - placed[2].0.as_secs_f64()).abs() < 0.15, "off from {from} to {to}, switched at {:?} and {:?}", placed[1].0, placed[2].0);
        assert_eq!(sound_off(&placed.iter().zip([true, false, true]).map(|((at, lasts), sound)| (*at, *lasts, sound)).collect::<Vec<_>>()), [(placed[1].0.as_millis() as i64, placed[2].0.as_millis() as i64)]);
        if let Some(keep) = std::env::var_os("DUCT_KEEP_PARTS").map(PathBuf::from) {
            std::fs::copy(&whole, keep.join("sound-switch.mp4")).expect("the folder to keep the take in is there");
        }
    }

}
