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
//! - The file begins a moment after capture is asked to start (23 to 683 ms
//!   in the test). Anything timed against the video is timed from the
//!   writer's own start signal, never from the ask: the voice's gap and the
//!   clicks both are.
//! - macOS measures a click and the picked area the same way, in points from
//!   the top left of the main screen, so a click maps to the video's pixels
//!   by the area alone. The area is read when the take starts: a window
//!   moved during a take puts its later clicks where it was.

use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use screencapturekit::content_sharing_picker::{
    SCContentSharingPicker, SCContentSharingPickerConfiguration, SCContentSharingPickerMode, SCPickedSource, SCPickerOutcome, SCPickerResult,
};
use screencapturekit::prelude::*;
use screencapturekit::recording_output::{RecordingCallbacks, SCRecordingOutput, SCRecordingOutputConfiguration, SCRecordingOutputFileType};
use serde_json::{json, Value};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Modifiers, Shortcut};

use super::{bar_navigation, bar_url, clicks, clicks_in_video, mic, set_phase, take_notes, tracks, Access, Area, BarNavigation, Code, Phase, Picks, Saved, StartRequest, Take, BAR_LABEL};

/// The first macOS whose writer saves a stream straight to a file.
const FIRST_MACOS: u32 = 15;

/// How long the picker may stay open before the page is told nothing was
/// picked. The picker is the person's to close; this only frees the command.
const PICK_WAIT: Duration = Duration::from_secs(10 * 60);

/// How long the writer has to finish the file once it is asked to stop.
const SAVE_WAIT: Duration = Duration::from_secs(20);

/// Less room than this in the folder and a recording is not started: a busy
/// screen writes about 240 MB a minute, and a file that runs out of disk
/// mid-sentence is worse than a clear no.
const ROOM_TO_START: u64 = 1024 * 1024 * 1024;

/// The stop bar, in points: a clock and one button, top centre, under the menu bar.
const BAR_SIZE: (f64, f64) = (168.0, 44.0);
const BAR_TOP: f64 = 44.0;

/// What the picker handed back: the filter is the permission, so it is kept
/// here and only its id goes to the page.
struct Picked {
    filter: SCContentFilter,
    size: (u32, u32),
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
    shared: Arc<Shared>,
}

impl Running {
    fn stop_streams(&self) {
        let _ = self.stream.stop_capture();
        if let Some((voice, _)) = &self.voice {
            let _ = voice.stop_capture();
        }
    }
}

struct Shared {
    /// When the writer said the file began: what the length is measured from.
    began: OnceLock<Instant>,
    /// When the voice's writer said its file began. The gap between the two
    /// is what lines the voice up with the picture.
    voice_began: OnceLock<Instant>,
    /// When Stop was asked for, by the page, the bar or the shortcut.
    asked: OnceLock<Instant>,
    done: AtomicBool,
}

static RUNNING: Mutex<Option<Running>> = Mutex::new(None);

/// Where the stop bar sits on the screen, so a click on Stop is not a zoom.
static BAR_AREA: Mutex<Option<Area>> = Mutex::new(None);

/// What the writers and the stream tell the watcher.
enum Event {
    Finished,
    Failed,
    /// The stream ended by itself: the window closed, the screen went away.
    StreamEnded,
    VoiceFinished,
    /// The voice's file stopped being written: the mic was unplugged, or
    /// macOS took it away.
    VoiceFailed,
}

/// ⌘⇧2, beside macOS's own ⌘⇧3 to 5 for screenshots.
fn stop_shortcut() -> Shortcut {
    Shortcut::new(Some(Modifiers::SUPER | Modifiers::SHIFT), tauri_plugin_global_shortcut::Code::Digit2)
}

pub fn supported() -> bool {
    os_major().is_some_and(|major| major >= FIRST_MACOS)
}

/// macOS's major version, from the kernel: `15` for 15.2.
fn os_major() -> Option<u32> {
    let mut buffer = [0u8; 32];
    let mut len = buffer.len();
    // SAFETY: the name is a C string, and the kernel writes at most `len`
    // bytes into `buffer`, setting `len` to what it wrote.
    let read = unsafe { libc::sysctlbyname(c"kern.osproductversion".as_ptr(), buffer.as_mut_ptr().cast(), &mut len, std::ptr::null_mut(), 0) };
    if read != 0 {
        return None;
    }
    let text = std::str::from_utf8(&buffer[..len.min(buffer.len())]).ok()?;
    text.trim_end_matches('\0').split('.').next()?.parse().ok()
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
            let picked = Picked { filter: result.filter(), size: result.pixel_size() };
            PICKS.lock().map_err(|_| Code::Failed)?.put(id, Instant::now(), picked);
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

/// Tells the watcher when the stream ends without being asked to.
struct Ended(mpsc::Sender<Event>);

impl SCStreamDelegateTrait for Ended {
    fn stream_did_stop(&self, _error: Option<String>) {
        let _ = self.0.send(Event::StreamEnded);
    }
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
    let mut running = RUNNING.lock().map_err(|_| Code::Failed)?;
    if running.is_some() {
        return Err(Code::Busy);
    }
    if free_bytes(&take.video.file).is_some_and(|free| free < ROOM_TO_START) {
        return Err(Code::NoSpace);
    }
    // A voice is recorded only from a mic this Mac has and macOS has allowed:
    // asked for any other way, the capture would put macOS's prompt up
    // itself, or record a take whose voice is silence.
    if let Some(mic) = &request.mic {
        if mic::access() != Access::Allowed || !mic::devices().iter().any(|(id, _)| id == mic) {
            return Err(Code::Failed);
        }
    }
    let picked = PICKS.lock().map_err(|_| Code::Failed)?.take(&request.source, Instant::now()).ok_or(Code::Failed)?;
    let area = area_of(&picked.filter);

    let shared = Arc::new(Shared { began: OnceLock::new(), voice_began: OnceLock::new(), asked: OnceLock::new(), done: AtomicBool::new(false) });
    let (tx, rx) = mpsc::channel();
    let (stream, recording) = capture(&picked.filter, picked.size, request.sound, &take.video.file, &shared, &tx)?;
    let voice = match (&request.mic, &take.voice) {
        (Some(mic), Some(target)) => Some(voice_capture(&picked.filter, mic, &target.file, &shared, &tx)?),
        _ => None,
    };
    // The meter has had the mic while the set-up was open; the take has it now.
    mic::quiet();

    // The bar first: a recording with no visible Stop is one this module
    // does not make, so no bar, no recording.
    open_bar(app).map_err(|_| Code::Failed)?;
    let live = Running { stream, _output: recording, voice, shared: shared.clone() };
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
        close_bar(app);
        return Err(Code::Failed);
    }
    let _ = app.global_shortcut().register(stop_shortcut());

    set_phase(Phase::Recording { started: Instant::now() });
    *running = Some(live);
    drop(running);

    let watch = Watch { app: app.clone(), shared, take: take.clone(), grant_id: request.grant_id.clone(), tracks: tracks(request), area, listening };
    std::thread::spawn(move || watch.until_done(&rx));
    Ok(())
}

/// Ask the recording to stop. The watcher finishes the job when the writer
/// says the file is whole.
pub fn stop(_app: &AppHandle) {
    let Ok(running) = RUNNING.lock() else {
        return;
    };
    let Some(running) = running.as_ref() else {
        return;
    };
    if running.shared.asked.set(Instant::now()).is_err() {
        return; // already asked
    }
    set_phase(Phase::Saving);
    running.stop_streams();
}

/// What the thread that waits on a recording holds: where the files are and
/// whose they are, for the moment it ends.
struct Watch {
    app: AppHandle,
    shared: Arc<Shared>,
    take: Take,
    grant_id: String,
    tracks: Vec<&'static str>,
    area: Area,
    listening: bool,
}

impl Watch {
    fn until_done(self, events: &mpsc::Receiver<Event>) {
        let mut ended_at: Option<Instant> = None;
        let (mut video_whole, mut voice_whole, mut voice_lost) = (false, self.take.voice.is_none(), false);
        let outcome = loop {
            match events.recv_timeout(Duration::from_millis(250)) {
                Ok(Event::Finished) => video_whole = true,
                // The writer says why in a sentence of its own; the disk says it in a number.
                Ok(Event::Failed) => break Err(if free_bytes(&self.take.video.file).is_some_and(|free| free < ROOM_TO_START / 16) { Code::NoSpace } else { Code::Failed }),
                Ok(Event::StreamEnded) => ended_at = ended_at.or(Some(Instant::now())),
                Ok(Event::VoiceFinished) => voice_whole = true,
                // A take that goes on without its voice is the silent
                // recording nobody asked for. The picture is brought to its
                // ending instead, and the take is told as failed.
                Ok(Event::VoiceFailed) => {
                    voice_lost = true;
                    ended_at = ended_at.or(Some(Instant::now()));
                    if let Ok(running) = RUNNING.lock() {
                        if let Some(running) = running.as_ref() {
                            running.stop_streams();
                        }
                    }
                }
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => break Err(Code::Failed),
            }
            if video_whole && (voice_whole || voice_lost) {
                break if voice_lost { Err(Code::Failed) } else { Ok(()) };
            }
            // Asked to stop, or ended by itself, and the writer has had its time.
            let since = self.shared.asked.get().copied().or(ended_at);
            if since.is_some_and(|at| at.elapsed() > SAVE_WAIT) {
                // Nobody pressed Stop, so what was being recorded went away.
                break Err(if self.shared.asked.get().is_some() { Code::Failed } else { Code::SourceGone });
            }
        };
        self.shared.done.store(true, Ordering::SeqCst);

        // Out of the registry first: dropping the stream and the writer is
        // what lets a file that did not finish cleanly close at all.
        if let Ok(mut running) = RUNNING.lock() {
            *running = None;
        }
        let _ = self.app.global_shortcut().unregister(stop_shortcut());
        close_bar(&self.app);

        let heard = if self.listening { clicks::stop() } else { Vec::new() };
        let saved = self.saved();
        if let Some(saved) = &saved {
            self.write_notes(saved, &heard);
        }
        let asked = self.shared.asked.get().is_some();
        set_phase(match (outcome, asked, saved) {
            (Ok(()), true, Some(file)) => Phase::Saved(file),
            // Finished without being asked: what was being recorded went away.
            (Ok(()), false, saved) => Phase::Failed { code: Code::SourceGone, saved },
            (Ok(()), true, None) => Phase::Failed { code: Code::Failed, saved: None },
            (Err(code), _, saved) => Phase::Failed { code, saved },
        });
    }

    /// The video as it ended up, if anything was written, with the tracks
    /// that really are on disk beside it.
    fn saved(&self) -> Option<Saved> {
        let meta = std::fs::metadata(&self.take.video.file).ok().filter(|m| m.len() > 0)?;
        let began = self.shared.began.get().copied()?;
        let end = self.shared.asked.get().copied().unwrap_or_else(Instant::now);
        let modified_ms = meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64);
        let voice = self.voice().is_some();
        let tracks = self.tracks.iter().copied().filter(|track| match *track {
            "mic" => voice,
            "clicks" => self.listening,
            _ => true,
        });
        let tracks = tracks.collect();
        Some(Saved { grant_id: self.grant_id.clone(), path: self.take.video.rel.clone(), seconds: end.saturating_duration_since(began).as_secs_f64(), tracks, modified_ms })
    }

    /// The voice's file and how long after the video it began, in
    /// milliseconds, when there is a voice on disk.
    fn voice(&self) -> Option<(&str, i64)> {
        let target = self.take.voice.as_ref()?;
        std::fs::metadata(&target.file).ok().filter(|m| m.len() > 0)?;
        let (video, voice) = (self.shared.began.get()?, self.shared.voice_began.get()?);
        let after = if voice >= video { voice.duration_since(*video).as_millis() as i64 } else { -(video.duration_since(*voice).as_millis() as i64) };
        Some((&target.rel, after))
    }

    /// The take file, beside the video. Never over a file that is there.
    fn write_notes(&self, saved: &Saved, heard: &[(Instant, f64, f64)]) {
        use std::io::Write;
        let clicks = self.listening.then(|| {
            let began = self.shared.began.get().copied();
            let since = |at: Instant| match began {
                Some(began) if at >= began => at.duration_since(began).as_millis() as i64,
                Some(began) => -(began.duration_since(at).as_millis() as i64),
                None => -1,
            };
            let heard: Vec<(i64, f64, f64)> = heard.iter().map(|(at, x, y)| (since(*at), *x, *y)).collect();
            let bar = BAR_AREA.lock().ok().and_then(|bar| *bar);
            clicks_in_video(&heard, (saved.seconds * 1000.0) as i64, self.area, bar)
        });
        let notes = take_notes(&self.take.video.rel, self.voice(), clicks);
        if let Ok(mut file) = std::fs::OpenOptions::new().write(true).create_new(true).open(&self.take.notes.file) {
            let _ = file.write_all(notes.to_string().as_bytes());
        }
    }
}

/// The stop bar: the shell's own window, on top of everything and on every
/// desktop, and left out of the picture (`content_protected`). It holds no
/// permission to call a command: Stop is a link, and the guard here turns
/// that one address into `stop` and refuses every other (`bar_navigation`).
fn open_bar(app: &AppHandle) -> tauri::Result<()> {
    close_bar(app);
    let stopper = app.clone();
    let page = bar_url().parse().map_err(|_| tauri::Error::InvalidWebviewUrl("the stop bar's address"))?;
    let mut builder = WebviewWindowBuilder::new(app, BAR_LABEL, WebviewUrl::CustomProtocol(page))
        .title("Duct")
        .inner_size(BAR_SIZE.0, BAR_SIZE.1)
        .resizable(false)
        .decorations(false)
        .always_on_top(true)
        .visible_on_all_workspaces(true)
        .skip_taskbar(true)
        .content_protected(true)
        .focused(false)
        // One click stops, even while another app is in front.
        .accept_first_mouse(true)
        .on_navigation(move |url| match bar_navigation(url) {
            BarNavigation::Page => true,
            BarNavigation::Stop => {
                let app = stopper.clone();
                std::thread::spawn(move || stop(&app));
                false
            }
            BarNavigation::Refuse => false,
        });
    if let Ok(Some(monitor)) = app.primary_monitor() {
        let width = monitor.size().width as f64 / monitor.scale_factor();
        let x = (width - BAR_SIZE.0) / 2.0;
        builder = builder.position(x, BAR_TOP);
        if let Ok(mut bar) = BAR_AREA.lock() {
            *bar = Some(Area { x, y: BAR_TOP, width: BAR_SIZE.0, height: BAR_SIZE.1, scale: 1.0 });
        }
    }
    builder.build()?;
    Ok(())
}

fn close_bar(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(BAR_LABEL) {
        let _ = window.destroy();
    }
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

/// For the app's quit: wait, briefly, for a recording that was just asked to
/// stop, so the file gets its ending.
pub fn settle() {
    let shared = RUNNING.lock().ok().and_then(|running| running.as_ref().map(|r| r.shared.clone()));
    let Some(shared) = shared else {
        return;
    };
    let until = Instant::now() + SAVE_WAIT;
    while !shared.done.load(Ordering::SeqCst) && Instant::now() < until {
        std::thread::sleep(Duration::from_millis(50));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn this_mac_is_new_enough_to_ask() {
        // Whatever the answer, the kernel gave one that reads as a number.
        assert!(os_major().is_some_and(|major| major >= 12));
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

        let shared = Arc::new(Shared { began: OnceLock::new(), voice_began: OnceLock::new(), asked: OnceLock::new(), done: AtomicBool::new(false) });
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

        let shared = Arc::new(Shared { began: OnceLock::new(), voice_began: OnceLock::new(), asked: OnceLock::new(), done: AtomicBool::new(false) });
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
                Event::Failed | Event::VoiceFailed => panic!("a writer failed"),
                Event::StreamEnded => {}
            }
        }
        let gap = shared.voice_began.get().unwrap().saturating_duration_since(*shared.began.get().unwrap());
        println!("{name}: {} bytes of voice, begun {} ms after the video", std::fs::metadata(&voice).unwrap().len(), gap.as_millis());
        assert!(std::fs::metadata(&voice).unwrap().len() > 1_000);
        assert!(std::fs::metadata(&video).unwrap().len() > 10_000);
    }
}
