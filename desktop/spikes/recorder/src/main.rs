//! Native recorder spike (#701). Mac only and never shipped: it answers the questions in
//! docs/engineering/2026-12-09-native-recorder-spike.md before the shell's recorder is written.
//!
//! Run from desktop/spikes/recorder with `cargo run -- <command>`. Everything it writes goes to out/.
//!
//!   access                       which permissions the host app holds now, without asking for any
//!   mics                         the microphones ScreenCaptureKit can record from
//!   sources                      every screen, window and app, with a thumbnail each (Q1: our own grid)
//!   pick [--seconds 5] [--no-mic] [--screen-only]  Apple's picker, then a short recording of what was picked (Q1)
//!   record [options]             one take: screen, computer sound and mic to one file, clicks beside it (Q2, Q3, Q5)
//!       --seconds N              how long (default 10)
//!       --display I              which screen, by its place in `sources` (default 0)
//!       --window ID              a window instead, by its id in `sources`
//!       --no-sound --no-mic      leave a track out
//!       --mic ID                 a microphone from `mics`
//!       --mov                    a .mov instead of an .mp4
//!       --split-mic              the mic through a second, tiny stream into its own file
//!                                (out/take.mic.mp4), so the take's sound track holds the computer alone
//!       --mark-at S              at S seconds, jump the pointer to the top-left corner for 0.4 s and
//!                                play out/tone.wav: a mark to find in the picture and the sound (Q5)
//!   clicks [--seconds 10] [--keys]   only the click track, to see what it needs permission for (Q3)
//!   camera [--device 0]          the camera as its own file through ffmpeg (out/camera.mov, with the
//!                                mic), beside a take with a mark at 3 s (Q4)
//!   poke [--seconds 8]           post a harmless click (button 9) and key (F19) each second, so a
//!                                `clicks` run in another process has something to hear (Q3)
//!
//! Clicks are read with a listen-only event tap (plain CoreGraphics calls at the bottom of this file).
//! `bundle.sh` wraps the binary in an app with its own identity, so macOS asks for permissions in
//! its name instead of inheriting the terminal's.

use screencapturekit::content_sharing_picker::{
    SCContentSharingPicker, SCContentSharingPickerConfiguration, SCContentSharingPickerMode, SCPickerOutcome,
};
use screencapturekit::prelude::*;
use screencapturekit::recording_output::{
    RecordingCallbacks, SCRecordingOutput, SCRecordingOutputConfiguration, SCRecordingOutputFileType,
};
use screencapturekit::screenshot_manager::{CGImageExt, ImageFormat, SCScreenshotManager};
use screencapturekit::shareable_content::SCShareableContentInfo;
use std::ffi::c_void;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

const OUT: &str = "out";

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    // `open` starts an app in /, so the bundled run is told where the spike lives.
    if let Some(dir) = std::env::var("SPIKE_DIR").ok().filter(|d| !d.is_empty()) {
        std::env::set_current_dir(dir).expect("SPIKE_DIR");
    }
    fs::create_dir_all(OUT).expect("make out/");
    let result = match args.first().map(String::as_str) {
        Some("access") => access(),
        Some("mics") => mics(),
        Some("sources") => sources(),
        Some("pick") => pick(seconds(&args, 5), !has(&args, "--no-mic"), has(&args, "--screen-only")),
        Some("record") => record(&args),
        Some("clicks") => clicks_only(seconds(&args, 10), has(&args, "--keys")),
        Some("poke") => poke(seconds(&args, 8)),
        Some("camera") => camera(&args),
        _ => {
            eprintln!("usage: cargo run -- access | mics | sources | pick | record [--seconds N] | clicks [--keys] | poke | camera");
            std::process::exit(2);
        }
    };
    if let Err(e) = result {
        eprintln!("✗ {e}");
        std::process::exit(1);
    }
}

type Res = Result<(), String>;

/// What the host app (the terminal, or the editor running it) holds today. Asks for nothing.
fn access() -> Res {
    let (screen, listen) = unsafe { (CGPreflightScreenCaptureAccess(), CGPreflightListenEventAccess()) };
    println!("Screen Recording: {screen}\nInput Monitoring: {listen}");
    Ok(())
}

fn mics() -> Res {
    for d in AudioInputDevice::list() {
        println!("{}{}  id={}", if d.is_default { "* " } else { "  " }, d.name, d.id);
    }
    Ok(())
}

/// Q1, our own grid: listing and picturing everything is what an app does when it draws its own
/// picker. Watch for any alert while this runs, and note how long the thumbnails take.
fn sources() -> Res {
    let started = Instant::now();
    let content = SCShareableContent::get().map_err(|e| format!("list: {e:?} (is Screen Recording allowed for this terminal?)"))?;
    println!("listed in {} ms", started.elapsed().as_millis());
    let dir = Path::new(OUT).join("thumbs");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;

    println!("\nScreens");
    for (i, d) in content.displays().iter().enumerate() {
        let filter = SCContentFilter::create().with_display(d).with_excluding_windows(&[]).build();
        let ms = thumbnail(&filter, d.width(), d.height(), &dir.join(format!("screen-{i}.jpg")))?;
        println!("  [{i}] display {}  {}×{} pt  thumbnail {ms} ms", d.display_id(), d.width(), d.height());
    }

    println!("\nWindows (on screen, titled, normal layer)");
    let windows: Vec<_> = content
        .windows()
        .into_iter()
        .filter(|w| w.is_on_screen() && w.window_layer() == 0 && w.title().is_some_and(|t| !t.is_empty()))
        .collect();
    let thumbs_from = Instant::now();
    for w in &windows {
        let app = w.owning_application().map(|a| a.application_name()).unwrap_or_default();
        let f = w.frame();
        let filter = SCContentFilter::create().with_window(w).build();
        let ms = thumbnail(&filter, f.size.width as u32, f.size.height as u32, &dir.join(format!("window-{}.jpg", w.window_id())))?;
        println!("  id={}  {app} · {}  thumbnail {ms} ms", w.window_id(), w.title().unwrap_or_default());
    }
    println!("  {} window thumbnails in {} ms", windows.len(), thumbs_from.elapsed().as_millis());

    println!("\nApps");
    for a in content.applications() {
        let name = a.application_name();
        if !name.is_empty() {
            println!("  {name}  ({})", a.bundle_identifier());
        }
    }
    println!("\nThumbnails in {}", dir.display());
    Ok(())
}

/// A 480-wide JPEG of what the filter shows; returns how long it took.
fn thumbnail(filter: &SCContentFilter, w: u32, h: u32, path: &Path) -> Result<u128, String> {
    let width = 480u32;
    let height = ((h.max(1) as f64) * width as f64 / (w.max(1) as f64)).round() as u32;
    let config = SCStreamConfiguration::new().with_width(width).with_height(height.max(1)).with_shows_cursor(false);
    let started = Instant::now();
    let image = SCScreenshotManager::capture_image(filter, &config).map_err(|e| format!("thumbnail: {e:?}"))?;
    image.save(&path.to_string_lossy(), ImageFormat::Jpeg(0.7)).map_err(|e| format!("save: {e:?}"))?;
    Ok(started.elapsed().as_millis())
}

/// Q1, Apple's picker: run it with Screen Recording turned off for this terminal and see whether
/// the take still records. The picker answers on the main run loop, so this pumps it while it waits.
fn pick(seconds: f64, mic: bool, screen_only: bool) -> Res {
    let mut config = SCContentSharingPickerConfiguration::new();
    // A window or app pick carries only that app's sound; a screen carries all of it.
    let modes: &[SCContentSharingPickerMode] = if screen_only {
        &[SCContentSharingPickerMode::SingleDisplay]
    } else {
        &[
            SCContentSharingPickerMode::SingleDisplay,
            SCContentSharingPickerMode::SingleWindow,
            SCContentSharingPickerMode::SingleApplication,
        ]
    };
    config.set_allowed_picker_modes(modes);
    SCContentSharingPicker::set_active(true);
    let (tx, rx) = mpsc::channel();
    SCContentSharingPicker::show(&config, move |outcome| {
        let _ = tx.send(outcome);
    });
    println!("The picker is open: choose a screen, window or app (2 minutes).");
    let deadline = Instant::now() + Duration::from_secs(120);
    let outcome = loop {
        if let Ok(o) = rx.try_recv() {
            break o;
        }
        if Instant::now() > deadline {
            return Err("no answer from the picker in 2 minutes".into());
        }
        run_main_loop(0.25);
    };
    match outcome {
        SCPickerOutcome::Picked(result) => {
            let (w, h) = result.pixel_size();
            println!("picked {:?}, {w}×{h} px", result.source());
            let opts = Take { seconds, sound: true, mic, ..Take::default() };
            take(&result.filter(), (w, h), &opts, "picked")
        }
        SCPickerOutcome::Cancelled => Err("cancelled".into()),
        SCPickerOutcome::Error(e) => Err(format!("picker: {e}")),
    }
}

#[derive(Default)]
struct Take {
    seconds: f64,
    sound: bool,
    mic: bool,
    mic_id: Option<String>,
    mov: bool,
    keys: bool,
    mark_at: Option<f64>,
    split_mic: bool,
}

/// Q2 and Q5: one take from our own filter (a screen or a window from `sources`).
fn record(args: &[String]) -> Res {
    let content = SCShareableContent::get().map_err(|e| format!("list: {e:?}"))?;
    let filter = if let Some(id) = value(args, "--window") {
        let id: u32 = id.parse().map_err(|_| "--window takes an id from `sources`")?;
        let w = content.windows().into_iter().find(|w| w.window_id() == id).ok_or("no window with that id")?;
        SCContentFilter::create().with_window(&w).build()
    } else {
        let i: usize = value(args, "--display").map_or(Ok(0), |v| v.parse()).map_err(|_| "--display takes a number")?;
        let d = content.displays().into_iter().nth(i).ok_or("no screen at that place")?;
        SCContentFilter::create().with_display(&d).with_excluding_windows(&[]).build()
    };
    let size = SCShareableContentInfo::for_filter(&filter).map(|i| i.pixel_size()).ok_or("no size for that filter")?;
    let opts = Take {
        seconds: seconds(args, 10),
        sound: !has(args, "--no-sound"),
        mic: !has(args, "--no-mic"),
        mic_id: value(args, "--mic"),
        mov: has(args, "--mov"),
        keys: false,
        mark_at: value(args, "--mark-at").and_then(|v| v.parse().ok()),
        split_mic: has(args, "--split-mic"),
    };
    take(&filter, size, &opts, "take")
}

/// Q4: ffmpeg records the camera (and the mic, so the two files share a sound to line up on) as a
/// child of this process, the way the helper would; a marked take runs beside it.
fn camera(args: &[String]) -> Res {
    use std::io::Write;
    use std::process::{Command, Stdio};
    let device = value(args, "--device").unwrap_or_else(|| "0".into());
    let file = Path::new(OUT).join("camera.mov");
    let _ = fs::remove_file(&file);
    let spawned = Instant::now();
    let mut ffmpeg = Command::new("ffmpeg")
        .args(["-loglevel", "error", "-f", "avfoundation", "-framerate", "30", "-video_size", "1280x720"])
        .args(["-i", &format!("{device}:0"), "-y"])
        .arg(&file)
        .stdin(Stdio::piped())
        .spawn()
        .map_err(|e| format!("ffmpeg: {e}"))?;
    run_main_loop(3.0); // the camera needs a moment to wake

    let content = SCShareableContent::get().map_err(|e| format!("list: {e:?}"))?;
    let d = content.displays().into_iter().next().ok_or("no screen")?;
    let filter = SCContentFilter::create().with_display(&d).with_excluding_windows(&[]).build();
    let size = SCShareableContentInfo::for_filter(&filter).map(|i| i.pixel_size()).ok_or("no size for that filter")?;
    let opts = Take { seconds: 7.0, sound: true, mic: true, mark_at: Some(3.0), ..Take::default() };
    let took = take(&filter, size, &opts, "take");

    // `q` on stdin is how ffmpeg is asked to finish the file properly.
    if let Some(mut stdin) = ffmpeg.stdin.take() {
        let _ = stdin.write_all(b"q");
    }
    let status = ffmpeg.wait().map_err(|e| e.to_string())?;
    let lead = STARTED.get().map(|s| s.duration_since(spawned).as_secs_f64()).unwrap_or(0.0);
    println!("ffmpeg ended {status}; it was started {lead:.3} s before the take's file began");
    took
}

/// Record `opts.seconds` of `filter` straight to a file with SCRecordingOutput, and the clicks
/// beside it. Prints what to run next to read the file's tracks.
fn take(filter: &SCContentFilter, (w, h): (u32, u32), opts: &Take, name: &str) -> Res {
    let ext = if opts.mov { "mov" } else { "mp4" };
    // SCRecordingOutput wants an absolute file URL.
    let file = std::path::absolute(PathBuf::from(OUT).join(format!("{name}.{ext}"))).map_err(|e| e.to_string())?;
    let _ = fs::remove_file(&file);

    let mut config = SCStreamConfiguration::new()
        .with_width(w)
        .with_height(h)
        .with_fps(30)
        .with_shows_cursor(true)
        .with_captures_audio(opts.sound)
        .with_excludes_current_process_audio(true)
        .with_captures_microphone(opts.mic && !opts.split_mic);
    if let Some(id) = &opts.mic_id {
        config = config.with_microphone_capture_device_id(id);
    }

    // The voice apart: Apple's writer mixes the mic into the take's one sound track, so a second
    // stream of the same pick, as small and slow as a stream may be, carries the mic alone into its
    // own file. Both files start on the same clock, so the gap between them is known.
    let split = opts.mic && opts.split_mic;
    let mic_file = std::path::absolute(PathBuf::from(OUT).join(format!("{name}.mic.mp4"))).map_err(|e| e.to_string())?;
    let _ = fs::remove_file(&mic_file);
    let (mic_tx, mic_rx) = mpsc::channel::<Result<(), String>>();
    let mut mic_stream = None;
    if split {
        let mut mic_config = SCStreamConfiguration::new().with_width(16).with_height(16).with_fps(1).with_shows_cursor(false).with_captures_audio(false).with_captures_microphone(true);
        if let Some(id) = &opts.mic_id {
            mic_config = mic_config.with_microphone_capture_device_id(id);
        }
        let mic_output = SCRecordingOutputConfiguration::new().with_output_url(&mic_file).with_output_file_type(SCRecordingOutputFileType::MP4);
        let (ok_tx, bad_tx) = (mic_tx.clone(), mic_tx.clone());
        let mic_callbacks = RecordingCallbacks::new()
            .on_start(|| {
                let _ = MIC_STARTED.set(Instant::now());
            })
            .on_finish(move || {
                let _ = ok_tx.send(Ok(()));
            })
            .on_fail(move |e| {
                let _ = bad_tx.send(Err(e));
            });
        let mic_recording = SCRecordingOutput::new_with_delegate(&mic_output, mic_callbacks).ok_or("no recording output for the mic")?;
        let mut second = SCStream::new(filter, &mic_config);
        second.add_output_handler(Ignore, SCStreamOutputType::Screen);
        second.add_output_handler(Ignore, SCStreamOutputType::Microphone);
        second.add_recording_output(&mic_recording).map_err(|e| format!("add the mic's recording output: {e:?}"))?;
        mic_stream = Some((second, mic_recording));
    }

    let output = SCRecordingOutputConfiguration::new().with_output_url(&file).with_output_file_type(if opts.mov {
        SCRecordingOutputFileType::MOV
    } else {
        SCRecordingOutputFileType::MP4
    });
    let (done_tx, done_rx) = mpsc::channel::<Result<(), String>>();
    let fail_tx = done_tx.clone();
    let callbacks = RecordingCallbacks::new()
        .on_start(|| {
            let _ = STARTED.set(Instant::now());
        })
        .on_finish(move || {
            let _ = done_tx.send(Ok(()));
        })
        .on_fail(move |e| {
            let _ = fail_tx.send(Err(e));
        });
    let recording = SCRecordingOutput::new_with_delegate(&output, callbacks).ok_or("no recording output (macOS 15 or later?)")?;

    let mut stream = SCStream::new(filter, &config);
    // The file comes from the recording output; these only keep the stream from dropping samples it has nowhere to send.
    stream.add_output_handler(Ignore, SCStreamOutputType::Screen);
    if opts.sound {
        stream.add_output_handler(Ignore, SCStreamOutputType::Audio);
    }
    if opts.mic && !split {
        stream.add_output_handler(Ignore, SCStreamOutputType::Microphone);
    }
    stream.add_recording_output(&recording).map_err(|e| format!("add recording output: {e:?}"))?;

    if opts.mark_at.is_some() {
        tone_file(); // made before the take, so the mark is not late
    }
    let tap = clicks_start(opts.keys);
    let _ = T0.set(Instant::now());
    stream.start_capture().map_err(|e| format!("start: {e:?}"))?;
    if let Some((second, _)) = &mic_stream {
        second.start_capture().map_err(|e| format!("start the mic's stream: {e:?}"))?;
    }
    println!("recording {w}×{h} for {} s: sound {}, mic {}. Click around.", opts.seconds, opts.sound, opts.mic);
    match opts.mark_at.filter(|at| *at < opts.seconds) {
        Some(at) => {
            run_main_loop(at);
            mark();
            run_main_loop(opts.seconds - at - MARK_HOLD);
        }
        None => run_main_loop(opts.seconds),
    }
    stream.stop_capture().map_err(|e| format!("stop: {e:?}"))?;
    if let Some((second, _)) = &mic_stream {
        second.stop_capture().map_err(|e| format!("stop the mic's stream: {e:?}"))?;
        match mic_rx.recv_timeout(Duration::from_secs(10)) {
            Ok(Ok(())) => println!("saved {}", mic_file.display()),
            Ok(Err(e)) => return Err(format!("the mic's recording failed: {e}")),
            Err(_) => return Err("the mic's recording never said it finished".into()),
        }
        if let (Some(main), Some(mic)) = (STARTED.get(), MIC_STARTED.get()) {
            let gap = if mic >= main { mic.duration_since(*main).as_secs_f64() } else { -main.duration_since(*mic).as_secs_f64() };
            println!("the mic's file began {:.3} s after the take's", gap);
        }
    }

    match done_rx.recv_timeout(Duration::from_secs(10)) {
        Ok(Ok(())) => println!("saved {}", file.display()),
        Ok(Err(e)) => return Err(format!("recording failed: {e}")),
        Err(_) => return Err("the recording never said it finished".into()),
    }
    clicks_save(tap, &PathBuf::from(OUT).join(format!("{name}.clicks.json")))?;
    println!("\nRead its tracks with:\n  ffprobe -v error -show_entries stream=index,codec_type,codec_name,channels,start_time,duration -of compact {}", file.display());
    Ok(())
}

struct Ignore;
impl SCStreamOutputTrait for Ignore {
    fn did_output_sample_buffer(&self, _sample: CMSampleBuffer, _of_type: SCStreamOutputType) {}
}

/// Q3 on its own: does a click track need a permission, and does typing?
fn clicks_only(seconds: f64, keys: bool) -> Res {
    let tap = clicks_start(keys);
    if tap.is_none() {
        return Err("no event tap: see the permission line above".into());
    }
    let _ = T0.set(Instant::now());
    let _ = STARTED.set(Instant::now());
    println!("listening for {seconds} s: click around{}", if keys { " and type" } else { "" });
    run_main_loop(seconds);
    clicks_save(tap, &PathBuf::from(OUT).join("clicks.json"))
}

// --- Clicks: a listen-only event tap -------------------------------------------------------------

/// When the stream was asked to start, and when the file says it started; clicks are kept against
/// the first and written against the second, so `t` is a time in the video.
static T0: OnceLock<Instant> = OnceLock::new();
static STARTED: OnceLock<Instant> = OnceLock::new();
static MIC_STARTED: OnceLock<Instant> = OnceLock::new();
static EVENTS: Mutex<Vec<(Instant, u32, f64, f64)>> = Mutex::new(Vec::new());

const MOUSE_DOWN: [u32; 3] = [1, 3, 25]; // left, right, other
const KEY_DOWN: u32 = 10;
/// Not an event type: the kind written for `--mark-at`'s pointer jump.
const MARK: u32 = 0xFFFF;
const MARK_HOLD: f64 = 0.4;
const MARK_AT: Point = Point { x: 3.0, y: 3.0 };

/// Jump the pointer to a corner, play a tone, hold, put the pointer back. Stamped like a click, so
/// the frame where the pointer lands says how far the click track sits from the picture.
fn mark() {
    let home = unsafe {
        let probe = CGEventCreate(std::ptr::null());
        let at = CGEventGetLocation(probe);
        CFRelease(probe);
        at
    };
    let tone = std::process::Command::new("afplay").arg(tone_file()).spawn();
    unsafe { CGWarpMouseCursorPosition(MARK_AT) };
    if let Ok(mut events) = EVENTS.lock() {
        events.push((Instant::now(), MARK, MARK_AT.x, MARK_AT.y));
    }
    run_main_loop(MARK_HOLD);
    unsafe { CGWarpMouseCursorPosition(home) };
    if let Ok(mut child) = tone {
        let _ = child.wait();
    }
}

/// A 0.3 s, 1 kHz tone, made once with ffmpeg.
fn tone_file() -> PathBuf {
    let wav = Path::new(OUT).join("tone.wav");
    if !wav.exists() {
        let _ = std::process::Command::new("ffmpeg")
            .args(["-loglevel", "error", "-f", "lavfi", "-i", "sine=frequency=1000:duration=0.3", "-ar", "48000"])
            .arg(&wav)
            .status();
    }
    wav
}

/// Post a click no app acts on (button 9) and a key with no default use (F19) once a second.
fn poke(seconds: f64) -> Res {
    let trusted = unsafe { AXIsProcessTrusted() };
    println!("Accessibility (needed to post events): {trusted}");
    let until = Instant::now() + Duration::from_secs_f64(seconds);
    let mut sent = 0;
    while Instant::now() < until {
        unsafe {
            let probe = CGEventCreate(std::ptr::null());
            let at = CGEventGetLocation(probe);
            CFRelease(probe);
            for kind in [25u32, 26] {
                // other-button down, then up
                let e = CGEventCreateMouseEvent(std::ptr::null(), kind, at, 9);
                CGEventPost(0, e);
                CFRelease(e);
            }
            for down in [true, false] {
                let e = CGEventCreateKeyboardEvent(std::ptr::null(), F19, down);
                CGEventPost(0, e);
                CFRelease(e);
            }
        }
        sent += 1;
        std::thread::sleep(Duration::from_secs(1));
    }
    println!("posted {sent} clicks and {sent} keys");
    Ok(())
}

const F19: u16 = 80;

fn clicks_start(keys: bool) -> Option<*const c_void> {
    let allowed = unsafe { CGPreflightListenEventAccess() };
    println!("Input Monitoring allowed before the tap: {allowed}");
    let mut mask: u64 = MOUSE_DOWN.iter().map(|t| 1u64 << t).sum();
    if keys {
        mask |= 1u64 << KEY_DOWN;
    }
    // Session tap, at the head, listen only: nothing is changed or delayed.
    let port = unsafe { CGEventTapCreate(1, 0, 1, mask, on_event, std::ptr::null_mut()) };
    if port.is_null() {
        println!("event tap refused (asking for Input Monitoring now)");
        unsafe { CGRequestListenEventAccess() };
        return None;
    }
    unsafe {
        let source = CFMachPortCreateRunLoopSource(std::ptr::null(), port, 0);
        CFRunLoopAddSource(CFRunLoopGetCurrent(), source, kCFRunLoopCommonModes);
    }
    println!("event tap on ({})", if keys { "clicks and keys" } else { "clicks only" });
    Some(port)
}

extern "C" fn on_event(_proxy: *const c_void, kind: u32, event: *const c_void, _info: *mut c_void) -> *const c_void {
    let at = Instant::now();
    let p = unsafe { CGEventGetLocation(event) };
    if let Ok(mut events) = EVENTS.lock() {
        events.push((at, kind, p.x, p.y));
    }
    event
}

fn clicks_save(tap: Option<*const c_void>, path: &Path) -> Res {
    if tap.is_none() {
        println!("no click track (the tap was refused)");
        return Ok(());
    }
    let t0 = *T0.get().ok_or("no start time")?;
    let started = *STARTED.get().unwrap_or(&t0);
    let lag = started.saturating_duration_since(t0).as_secs_f64();
    let events = EVENTS.lock().map_err(|_| "click list poisoned")?;
    let rows: Vec<String> = events
        .iter()
        .map(|(at, kind, x, y)| {
            // Negative for a click before the file began.
            let t = if *at >= started { at.duration_since(started).as_secs_f64() } else { -started.duration_since(*at).as_secs_f64() };
            let what = match *kind {
                KEY_DOWN => "key",
                MARK => "mark",
                _ => "click",
            };
            format!(r#"    {{ "t": {t:.3}, "kind": "{what}", "x": {x:.1}, "y": {y:.1} }}"#)
        })
        .collect();
    let json = format!(
        "{{\n  \"note\": \"t is seconds into the video; x, y are global screen points\",\n  \"start_lag\": {lag:.3},\n  \"events\": [\n{}\n  ]\n}}\n",
        rows.join(",\n")
    );
    fs::write(path, json).map_err(|e| e.to_string())?;
    println!("{} events, start lag {:.0} ms, saved {}", events.len(), lag * 1000.0, path.display());
    Ok(())
}

fn run_main_loop(seconds: f64) {
    unsafe { CFRunLoopRunInMode(kCFRunLoopDefaultMode, seconds, 0) };
}

#[repr(C)]
#[derive(Clone, Copy)]
struct Point {
    x: f64,
    y: f64,
}

type TapCallback = extern "C" fn(*const c_void, u32, *const c_void, *mut c_void) -> *const c_void;

#[cfg_attr(target_os = "macos", link(name = "CoreGraphics", kind = "framework"))]
extern "C" {
    fn CGPreflightScreenCaptureAccess() -> bool;
    fn CGPreflightListenEventAccess() -> bool;
    fn CGRequestListenEventAccess() -> bool;
    fn CGEventTapCreate(tap: u32, place: u32, options: u32, mask: u64, callback: TapCallback, info: *mut c_void) -> *const c_void;
    fn CGEventGetLocation(event: *const c_void) -> Point;
    fn CGEventCreate(source: *const c_void) -> *const c_void;
    fn CGEventCreateMouseEvent(source: *const c_void, kind: u32, at: Point, button: u32) -> *const c_void;
    fn CGEventCreateKeyboardEvent(source: *const c_void, key: u16, down: bool) -> *const c_void;
    fn CGEventPost(tap: u32, event: *const c_void);
    fn CGWarpMouseCursorPosition(at: Point) -> i32;
}

#[cfg_attr(target_os = "macos", link(name = "ApplicationServices", kind = "framework"))]
extern "C" {
    fn AXIsProcessTrusted() -> bool;
}

#[cfg_attr(target_os = "macos", link(name = "CoreFoundation", kind = "framework"))]
#[allow(non_upper_case_globals)]
extern "C" {
    static kCFRunLoopCommonModes: *const c_void;
    static kCFRunLoopDefaultMode: *const c_void;
    fn CFMachPortCreateRunLoopSource(allocator: *const c_void, port: *const c_void, order: isize) -> *const c_void;
    fn CFRunLoopGetCurrent() -> *const c_void;
    fn CFRunLoopAddSource(run_loop: *const c_void, source: *const c_void, mode: *const c_void);
    fn CFRunLoopRunInMode(mode: *const c_void, seconds: f64, return_after_source_handled: u8) -> i32;
    fn CFRelease(object: *const c_void);
}

// --- Arguments ------------------------------------------------------------------------------------

fn has(args: &[String], flag: &str) -> bool {
    args.iter().any(|a| a == flag)
}

fn value(args: &[String], flag: &str) -> Option<String> {
    args.iter().position(|a| a == flag).and_then(|i| args.get(i + 1)).cloned()
}

fn seconds(args: &[String], default: u32) -> f64 {
    value(args, "--seconds").and_then(|v| v.parse().ok()).unwrap_or(default as f64)
}
