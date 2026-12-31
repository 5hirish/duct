//! One piece of a recording's voice, turned into words with times.
//!
//! The editor's helper cuts a voice into MP3 pieces of up to five minutes
//! (`audio` in `engine/helper.mjs`). A page hands one piece here and asks how
//! it is going (`Registry::view`); nothing is pushed to it.
//!
//! - **The piece is decoded by the app's own ffmpeg**, as an MP3 and nothing
//!   else, read from a file and nowhere else. A playlist named `.mp3` is not
//!   followed to the files it lists.
//! - **It is heard twenty seconds at a time**, each stretch with two seconds
//!   of its neighbours, so the model's memory does not grow with the recording
//!   and a word cut at an edge is whole in one of the two. A word belongs to
//!   the stretch it begins in, the rule `ownedWords` has for the pieces
//!   themselves in `app/src/lib/editorSpeech.js`. Not the one its middle
//!   falls in: that needs an end, and this model gives none (`owned`).
//! - **A word ends where its sound does**, as near as the model lets anyone
//!   know (`PIECE_SECONDS`), so the silence after it is a gap before the next
//!   word. The editor decides what comes out cleanly by those gaps.
//! - **One piece at a time.** The model uses every core; a second would only
//!   make both slower. The loaded model is kept for a while after a piece, so
//!   the next piece of the same recording does not load it again.
//! - **The same jobs place a piece's words on their real edges**
//!   (`Registry::start_edges`, `align`): another model, the same one-at-a-time
//!   and the same watch, and whichever model worked last is the one in memory.
//! - **Nothing is waited on for ever.** Decoding, loading and each stretch
//!   have a time they may take (`Limits`), and a job is stopped or given up
//!   on from outside the work (`watch`), so a program or a library that never
//!   comes back costs one job and not every job after it.

use std::collections::HashMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

use super::align::{self, Listen};
use super::engine::{Engine, Heard};
use super::Code;

/// What the models hear: one channel at this many samples a second.
pub const SAMPLE_RATE: usize = 16_000;
/// How much each window owns, and how far it reaches into each neighbour.
/// Twenty seconds because memory is what an 8 GB Mac is short of: on the same
/// five minutes of voice the process peaked at 2.5 GB with windows of 60 s,
/// 2.3 GB with 30 s and 2.2 GB with 20 s, with the same words and no slower
/// (M6, 2026-12-25). Most of it is the model itself, which no window
/// shrinks. `manifest`'s `memory_bytes` was measured at this length: measure
/// it again when this changes.
const WINDOW_SECONDS: usize = 20;
/// A word belongs to the window it begins in, so the reach has to be longer
/// than a word: one that begins in a window's last moment is heard to its
/// end, and one that begins in its first has this much said before it. Two
/// seconds is longer than any word and most drawn-out ones.
const OVERLAP_SECONDS: usize = 2;
/// How long one piece of a word is taken to sound, at the most. The model
/// says when it wrote each piece and never when its sound stopped, so a word
/// ends this long after its last piece began, or when the next word begins
/// if that is sooner. It is the long side of how long a syllable lasts, on
/// purpose. The editor takes an "um" out only where the gap on each side of
/// it is a real silence (`TIC_PAUSE_MS`, 120 ms, in
/// `backend/agents/tools/video/cuts.py`): an end set too late hides the
/// start of a pause and the "um" stays, which is the cheap mistake, and one
/// set too early invents a pause where the cut would take the end of a
/// word. A silence longer than this by `TIC_PAUSE_MS` shows however early or
/// late in a sound the model writes its piece: a little over half a second.
const PIECE_SECONDS: f64 = 0.4;
/// The longest piece taken: twice the five minutes the helper cuts to. It
/// bounds the decoded voice held in memory (38 MB).
const MAX_SECONDS: usize = 600;
/// An MP3 of that length at the highest rate the format has is 24 MB.
const MAX_FILE_BYTES: u64 = 32 << 20;
const PIECE_ENDING: &str = "mp3";
/// How long a loaded model stays in memory after the last piece. A recording's
/// pieces come seconds apart; a person's next recording, minutes.
const KEEP_LOADED: Duration = Duration::from_secs(90);
/// How long ffmpeg may take over one piece. Ten minutes of MP3 decode in under
/// a second; a minute is a disk that has stopped answering.
const DECODE_DEADLINE: Duration = Duration::from_secs(60);
/// How long the model may take to load. Seconds on a Mac with memory to
/// spare; on one with 8 GB it first has to push other things out, which is
/// slow and is not stuck.
const LOAD_DEADLINE: Duration = Duration::from_secs(120);
/// How long one window may take. Twenty seconds of voice are heard in under a
/// second (five minutes took 5.6 s on an M6), so this is a hundred times that
/// for a slow Mac that is short of memory.
const WINDOW_DEADLINE: Duration = Duration::from_secs(120);
/// How often a job is looked at for having been stopped or run out of time,
/// which is how long a stop takes to show.
const WATCH_STEP: Duration = Duration::from_millis(25);

/// The times this module waits, in one place so a test can shorten them.
#[derive(Debug, Clone, Copy)]
struct Limits {
    keep_loaded: Duration,
    decode: Duration,
    load: Duration,
    window: Duration,
}

const LIMITS: Limits = Limits { keep_loaded: KEEP_LOADED, decode: DECODE_DEADLINE, load: LOAD_DEADLINE, window: WINDOW_DEADLINE };

/// Finished jobs kept so a page that asks late still gets its words.
const MAX_FINISHED: usize = 8;

/// A word and when it is said, in seconds from the start of the piece. A page
/// hands these back to have them placed (`Registry::start_edges`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Word {
    pub text: String,
    pub start: f64,
    pub end: f64,
    /// Where the word's last sound was heard, on a word that was placed
    /// (`place`): `end` runs a little into the pause after it. None on a word
    /// a speech model timed, and on one a page hands back.
    #[serde(rename = "soundEnd", default, skip_serializing_if = "Option::is_none")]
    pub sound_end: Option<f64>,
}

/// One stretch of the voice, in samples: what is handed to the model
/// (`start..end`) and the part of it whose words are kept (`own_start..own_end`).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Window {
    pub start: usize,
    pub end: usize,
    pub own_start: usize,
    pub own_end: usize,
    pub last: bool,
}

/// The windows for a voice of `samples` samples. `planChunks` in
/// `engine/transcribe/openrouter-stt.mjs` is the same plan in seconds.
pub fn plan(samples: usize) -> Vec<Window> {
    let (own, overlap) = (WINDOW_SECONDS * SAMPLE_RATE, OVERLAP_SECONDS * SAMPLE_RATE);
    (0..samples)
        .step_by(own)
        .map(|own_start| {
            let own_end = (own_start + own).min(samples);
            Window { start: own_start.saturating_sub(overlap), end: (own_end + overlap).min(samples), own_start, own_end, last: own_end >= samples }
        })
        .collect()
}

/// A time to the millisecond: finer than the model hears, and it keeps
/// `0.47999998927116394` out of what the page stores.
fn to_millisecond(seconds: f64) -> f64 {
    (seconds * 1000.0).round() / 1000.0
}

/// The words a window keeps of what was heard in it, timed on the whole
/// piece. Nothing is taken out but a word with no text; a word's end is
/// never before its start.
///
/// A word is kept by the window it begins in. Its middle was the rule, and
/// needs an end the model never gave: with the end a guess, a word before a
/// pause had its middle in the next window as well, and came back twice.
///
/// A word ends `PIECE_SECONDS` after its last sound began, or when the next
/// word begins, or when the window's sound runs out, whichever is first. The
/// next word is the next one heard here, kept or not, so the last word a
/// window keeps is ended by the first one it leaves to its neighbour.
pub fn owned(window: &Window, heard: Vec<Heard>) -> Vec<Word> {
    let seconds = |samples: usize| samples as f64 / SAMPLE_RATE as f64;
    let (begins, ends, own_start, own_end) = (seconds(window.start), seconds(window.end), seconds(window.own_start), seconds(window.own_end));
    let on_the_piece = |at: f32| begins + f64::from(at.max(0.0));
    let heard: Vec<Heard> = heard.into_iter().filter(|word| !word.text.trim().is_empty()).collect();
    let starts: Vec<f64> = heard.iter().map(|word| on_the_piece(word.start)).collect();
    heard
        .into_iter()
        .enumerate()
        .filter_map(|(at, word)| {
            let start = starts[at];
            let sound_ends = (on_the_piece(word.last_start) + PIECE_SECONDS).min(ends);
            let end = starts.get(at + 1).map_or(sound_ends, |next| sound_ends.min(*next)).max(start);
            let kept = start >= own_start && (start < own_end || window.last);
            kept.then(|| Word { text: word.text, start: to_millisecond(start), end: to_millisecond(end), sound_end: None })
        })
        .collect()
}

/// The voice in an MP3 file as samples, decoded by `ffmpeg`. The file is
/// named after `-i` as its own argument and is an absolute path, so no name
/// can be read as a flag. Before this runs on Windows it needs the flag that
/// keeps a console window from opening (`CREATE_NO_WINDOW` in `editor/helper.rs`).
///
/// `stop` is the job's: set, the program is ended and this answers
/// `cancelled`. It is ended too when it has not finished in `DECODE_DEADLINE`.
pub fn decode(ffmpeg: &Path, file: &Path, stop: &AtomicBool) -> Result<Vec<f32>, Code> {
    decode_within(ffmpeg, file, stop, DECODE_DEADLINE)
}

fn decode_within(ffmpeg: &Path, file: &Path, stop: &AtomicBool, within: Duration) -> Result<Vec<f32>, Code> {
    if !file.extension().is_some_and(|ending| ending.eq_ignore_ascii_case(PIECE_ENDING)) {
        return Err(Code::SpeechFailed);
    }
    // A regular file of a believable size: not a pipe that never ends.
    if !std::fs::metadata(file).is_ok_and(|meta| meta.is_file() && meta.len() <= MAX_FILE_BYTES) {
        return Err(Code::SpeechFailed);
    }
    let deadline = Instant::now() + within;
    let mut child = Command::new(ffmpeg)
        .env_clear()
        // `-f mp3` and the whitelist: the file is read as MP3 sound whatever
        // it holds, and nothing it says can send ffmpeg to another file.
        .args(["-nostdin", "-v", "error", "-protocol_whitelist", "file", "-f", PIECE_ENDING, "-i"])
        .arg(file)
        .args(["-map", "0:a:0", "-vn", "-f", "f32le", "-ac", "1", "-ar"])
        .arg(SAMPLE_RATE.to_string())
        .arg("pipe:1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| Code::SpeechFailed)?;
    const SAMPLE_BYTES: usize = std::mem::size_of::<f32>();
    let most = MAX_SECONDS * SAMPLE_RATE * SAMPLE_BYTES;
    // Its sound is read on a thread of its own, so this one is free to look
    // at the clock and at `stop`: a read cannot be interrupted, but the
    // program writing can be ended, and then the read ends by itself.
    let Some(out) = child.stdout.take() else {
        end(&mut child);
        return Err(Code::SpeechFailed);
    };
    let (send, sound) = mpsc::channel();
    std::thread::spawn(move || {
        let mut bytes = Vec::new();
        let read = out.take(most as u64 + 1).read_to_end(&mut bytes);
        let _ = send.send(read.map(|_| bytes));
    });
    let given_up = || {
        if stop.load(Ordering::SeqCst) {
            Some(Code::Cancelled)
        } else if Instant::now() >= deadline {
            Some(Code::SpeechFailed)
        } else {
            None
        }
    };
    let sound = loop {
        match sound.recv_timeout(WATCH_STEP) {
            Ok(Ok(bytes)) if bytes.len() <= most => break Ok(bytes),
            // It could not be read, or it is more than the longest piece.
            Ok(_) | Err(RecvTimeoutError::Disconnected) => break Err(Code::SpeechFailed),
            Err(RecvTimeoutError::Timeout) => {
                if let Some(code) = given_up() {
                    break Err(code);
                }
            }
        }
    };
    // Then the program's own word on how it went: a decode that broke off
    // part-way has sound too, and is not the voice.
    let decoded = sound.and_then(|bytes| loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => break Ok(bytes),
            Ok(Some(_)) | Err(_) => break Err(Code::SpeechFailed),
            Ok(None) => match given_up() {
                Some(code) => break Err(code),
                None => std::thread::sleep(WATCH_STEP),
            },
        }
    });
    // Whatever went wrong, nothing is left running: ending it is also what
    // lets the thread reading its sound end.
    if decoded.is_err() {
        end(&mut child);
    }
    Ok(decoded?.chunks_exact(SAMPLE_BYTES).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect())
}

/// End a program this module started and wait until it is gone, so none is
/// left running or left for the system to clear away.
fn end(child: &mut Child) {
    let _ = child.kill();
    let _ = child.wait();
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum State {
    Running,
    Done,
    Failed,
    Cancelled,
}

impl State {
    fn as_str(self) -> &'static str {
        match self {
            State::Running => "running",
            State::Done => "done",
            State::Failed => "failed",
            State::Cancelled => "cancelled",
        }
    }
}

/// What a job is doing now, for the one thing a watcher asks: how long may
/// this take (`Limits`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Stage {
    Decoding,
    /// Waiting its turn for the model, or loading it.
    Loading,
    /// One window.
    Hearing,
}

struct Progress {
    state: State,
    stage: Stage,
    /// When this stage began, or this window.
    since: Instant,
    done: usize,
    total: usize,
    words: Vec<Word>,
    error: Option<Code>,
}

struct Job {
    /// Written beside the words, so a transcript says what heard it.
    label: &'static str,
    /// Set by the person's stop and by a watcher that gave the job up. The
    /// work reads it wherever it can end early.
    cancelled: AtomicBool,
    progress: Mutex<Progress>,
    /// Order of starting, to know which finished job is the oldest.
    serial: u64,
}

impl Job {
    fn enter(&self, stage: Stage) {
        let mut progress = lock(&self.progress);
        progress.stage = stage;
        progress.since = Instant::now();
    }

    /// Whether what it is doing has taken longer than that may take.
    fn overdue(&self, limits: &Limits) -> bool {
        let progress = lock(&self.progress);
        let may_take = match progress.stage {
            Stage::Decoding => limits.decode,
            Stage::Loading => limits.load,
            Stage::Hearing => limits.window,
        };
        progress.since.elapsed() > may_take
    }

    /// The job's last word. Only the first counts: work that comes back
    /// after it was given up on changes nothing.
    fn settle(&self, outcome: Result<Vec<Word>, Code>) {
        let mut progress = lock(&self.progress);
        if progress.state != State::Running {
            return;
        }
        match outcome {
            Ok(words) => {
                progress.words = words;
                progress.state = State::Done;
            }
            Err(Code::Cancelled) => progress.state = State::Cancelled,
            Err(code) => {
                progress.state = State::Failed;
                progress.error = Some(code);
            }
        }
    }
}

/// What `local_speech_job` answers. `words` is null until the job is done.
#[derive(Debug, Serialize, PartialEq)]
pub struct JobView {
    pub state: &'static str,
    pub done: usize,
    pub total: usize,
    pub model: Option<&'static str>,
    pub words: Option<Vec<Word>>,
    pub error: Option<&'static str>,
}

/// A model in memory: one that writes the words, or one that places them.
enum Loaded {
    Speech(Box<dyn Engine>),
    Edges(Box<dyn Listen>),
}

/// The model in memory, between pieces. One, whichever kind worked last: a
/// job that needs the other lets this one go before it loads its own.
#[derive(Default)]
struct Kept {
    engine: Option<(PathBuf, Loaded)>,
    /// Counts every time one is put back, so only the last wait lets it go.
    uses: u64,
}

struct Shared {
    jobs: Mutex<HashMap<String, Arc<Job>>>,
    kept: Mutex<Kept>,
    /// Held by whoever is loading a model or hearing with one. `Registry::start`
    /// lets one job run at a time, but a job that was stopped or given up on
    /// may still be inside the library when the next begins, and two models
    /// at once is twice the memory on a Mac that has little.
    model: Mutex<()>,
    started: AtomicU64,
    limits: Limits,
}

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|p| p.into_inner())
}

#[derive(Clone)]
pub struct Registry(Arc<Shared>);

pub static SPEECH: LazyLock<Registry> = LazyLock::new(|| Registry::with(LIMITS));

impl Registry {
    fn with(limits: Limits) -> Self {
        Registry(Arc::new(Shared { jobs: Mutex::default(), kept: Mutex::default(), model: Mutex::default(), started: AtomicU64::new(0), limits }))
    }

    /// Whether a model is in use now: a piece is being transcribed, or one
    /// that was stopped or given up on has not come back from the library
    /// yet. What `local_model_remove` asks before it deletes the files.
    pub fn busy(&self) -> bool {
        let at_work = matches!(self.0.model.try_lock(), Err(std::sync::TryLockError::WouldBlock));
        at_work || lock(&self.0.jobs).values().any(|job| lock(&job.progress).state == State::Running)
    }

    /// Transcribe one piece on a thread of its own. `voice` gives its samples,
    /// and is handed the job's stop to end early by; `load` gives the model
    /// in `folder`, and is called only when it is not the one in memory.
    /// `Err` is `busy` while another piece is being heard.
    pub fn start(
        &self,
        label: &'static str,
        folder: &Path,
        voice: impl FnOnce(&AtomicBool) -> Result<Vec<f32>, Code> + Send + 'static,
        load: impl FnOnce(&Path) -> Result<Box<dyn Engine>, Code> + Send + 'static,
    ) -> Result<String, Code> {
        let folder = folder.to_path_buf();
        self.begin(label, move |shared, job| hear(shared, job, &folder, voice, load))
    }

    /// Put the words heard in one piece on their real edges, on a thread of
    /// its own: `said` comes back with the same words in the same order and
    /// new times, or the job fails with why they stay as they were
    /// (`align::Refusal::code`). `voice` and `load` are as for `start`.
    pub fn start_edges(
        &self,
        label: &'static str,
        folder: &Path,
        said: Vec<Word>,
        voice: impl FnOnce(&AtomicBool) -> Result<Vec<f32>, Code> + Send + 'static,
        load: impl FnOnce(&Path) -> Result<Box<dyn Listen>, Code> + Send + 'static,
    ) -> Result<String, Code> {
        let folder = folder.to_path_buf();
        self.begin(label, move |shared, job| place(shared, job, &folder, said, voice, load))
    }

    /// A job of either kind: `busy` while another runs, else its id, with the
    /// work on its way.
    fn begin(&self, label: &'static str, work: impl FnOnce(&Arc<Shared>, &Job) -> Result<Vec<Word>, Code> + Send + 'static) -> Result<String, Code> {
        let id = new_id()?;
        let job = {
            let mut jobs = lock(&self.0.jobs);
            if jobs.values().any(|job| lock(&job.progress).state == State::Running) {
                return Err(Code::Busy);
            }
            let job = Arc::new(Job {
                label,
                cancelled: AtomicBool::new(false),
                progress: Mutex::new(Progress { state: State::Running, stage: Stage::Decoding, since: Instant::now(), done: 0, total: 0, words: Vec::new(), error: None }),
                serial: self.0.started.fetch_add(1, Ordering::Relaxed),
            });
            jobs.insert(id.clone(), job.clone());
            forget_old(&mut jobs);
            job
        };
        let shared = self.0.clone();
        std::thread::spawn(move || watch(shared, job, work));
        Ok(id)
    }

    /// How a job is doing. An id nobody started reads as `unknown`, as
    /// `editor_job` says it: the app was closed since, or the job is long done.
    pub fn view(&self, id: &str) -> JobView {
        let Some(job) = lock(&self.0.jobs).get(id).cloned() else {
            return JobView { state: "unknown", done: 0, total: 0, model: None, words: None, error: None };
        };
        let progress = lock(&job.progress);
        JobView {
            state: progress.state.as_str(),
            done: progress.done,
            total: progress.total,
            model: Some(job.label),
            words: (progress.state == State::Done).then(|| progress.words.clone()),
            error: match progress.state {
                State::Failed => progress.error.map(Code::as_str),
                State::Cancelled => Some(Code::Cancelled.as_str()),
                State::Running | State::Done => None,
            },
        }
    }

    /// Stop a job. It reads as cancelled within `WATCH_STEP`, whatever it was
    /// doing: a decode is ended, and a model that is loading or hearing a
    /// window finishes that with nobody waiting for it and stays in memory.
    /// True when there was one running.
    pub fn cancel(&self, id: &str) -> bool {
        let Some(job) = lock(&self.0.jobs).get(id).cloned() else {
            return false;
        };
        let running = lock(&job.progress).state == State::Running;
        if running {
            job.cancelled.store(true, Ordering::SeqCst);
        }
        running
    }

    /// Let the model in memory go now: its files are about to be removed.
    pub fn unload(&self) {
        lock(&self.0.kept).engine = None;
    }

    /// A registry of its own, so one test's piece is never another's `busy`.
    #[cfg(test)]
    pub fn for_tests() -> Self {
        Registry::with(LIMITS)
    }

    #[cfg(test)]
    fn loaded(&self) -> bool {
        lock(&self.0.kept).engine.is_some()
    }
}

/// One job from outside its work, on the job's own thread. The work runs on
/// another, because none of what it waits on can be interrupted from inside:
/// a read of a program's sound, a library loading a model, a library hearing
/// a window. This thread only waits for the work's answer, and stops waiting
/// when the person stopped the job or a stage ran out of time. The job is
/// settled then, so the next piece is not answered `busy` for as long as the
/// app stays open; the work is told (`cancelled`) and ends when it next looks.
fn watch(shared: Arc<Shared>, job: Arc<Job>, work: impl FnOnce(&Arc<Shared>, &Job) -> Result<Vec<Word>, Code> + Send + 'static) {
    let (answer, answered) = mpsc::channel();
    let limits = shared.limits;
    let worker = job.clone();
    std::thread::spawn(move || {
        // A panic inside the model is an answer like any other. Not even
        // that one arriving (`Disconnected` below) is read the same way.
        let outcome = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| work(&shared, &worker))).unwrap_or(Err(Code::SpeechFailed));
        let _ = answer.send(outcome);
    });
    let outcome = loop {
        match answered.recv_timeout(WATCH_STEP) {
            Ok(outcome) => break outcome,
            Err(RecvTimeoutError::Disconnected) => break Err(Code::SpeechFailed),
            Err(RecvTimeoutError::Timeout) if job.cancelled.load(Ordering::SeqCst) => break Err(Code::Cancelled),
            Err(RecvTimeoutError::Timeout) if job.overdue(&limits) => break Err(Code::SpeechFailed),
            Err(RecvTimeoutError::Timeout) => {}
        }
    };
    job.settle(outcome);
    // Given up on or done, the work has nothing more to do for this job.
    job.cancelled.store(true, Ordering::SeqCst);
}

/// The whole of one job's work, on its own thread.
fn hear(
    shared: &Arc<Shared>,
    job: &Job,
    folder: &Path,
    voice: impl FnOnce(&AtomicBool) -> Result<Vec<f32>, Code>,
    load: impl FnOnce(&Path) -> Result<Box<dyn Engine>, Code>,
) -> Result<Vec<Word>, Code> {
    let stopped = || job.cancelled.load(Ordering::SeqCst).then_some(Code::Cancelled).map_or(Ok(()), Err);
    let samples = voice(&job.cancelled)?;
    let windows = plan(samples.len());
    lock(&job.progress).total = windows.len();
    stopped()?;
    // Nothing to hear is no reason to load 0.6 GB.
    if windows.is_empty() {
        return Ok(Vec::new());
    }

    job.enter(Stage::Loading);
    let _one_model = lock(&shared.model);
    // The wait may have been for a job that was stopped while it loaded, and
    // this one stopped since: it loads nothing.
    stopped()?;
    // Taken out whatever it is: a model of the other kind is let go here,
    // before this one loads, so the two are never in memory together.
    let in_memory = lock(&shared.kept).engine.take();
    let mut engine = match in_memory {
        Some((kept, Loaded::Speech(engine))) if kept == folder => engine,
        _ => load(folder)?,
    };
    let mut words = Vec::new();
    let mut heard = || -> Result<(), Code> {
        for window in &windows {
            stopped()?;
            job.enter(Stage::Hearing);
            words.extend(owned(window, engine.transcribe(&samples[window.start..window.end])?));
            lock(&job.progress).done += 1;
        }
        Ok(())
    };
    let outcome = heard();
    // Whatever became of the job, the model is loaded and the next piece can
    // use it: a stop never costs a load.
    keep(shared, folder, Loaded::Speech(engine));
    outcome.map(|()| words)
}

/// A time a page sent, in seconds, as milliseconds inside the piece. A page
/// is not trusted to send a number that is one.
fn piece_ms(seconds: f64, piece_ms: i64) -> i64 {
    if seconds.is_finite() { ((seconds * 1000.0).round() as i64).clamp(0, piece_ms) } else { 0 }
}

/// The whole of one edges job's work, on its own thread: the same steps as
/// `hear`, with the other model.
fn place(
    shared: &Arc<Shared>,
    job: &Job,
    folder: &Path,
    said: Vec<Word>,
    voice: impl FnOnce(&AtomicBool) -> Result<Vec<f32>, Code>,
    load: impl FnOnce(&Path) -> Result<Box<dyn Listen>, Code>,
) -> Result<Vec<Word>, Code> {
    let stopped = || job.cancelled.load(Ordering::SeqCst).then_some(Code::Cancelled).map_or(Ok(()), Err);
    let samples = voice(&job.cancelled)?;
    stopped()?;
    // No words or no voice: nothing to place, and no reason to load 0.4 GB.
    if said.is_empty() || samples.is_empty() {
        return Ok(said);
    }
    let length_ms = (samples.len() * 1000 / SAMPLE_RATE) as i64;
    let words: Vec<align::Said> =
        said.iter().map(|word| align::Said { text: word.text.clone(), start_ms: piece_ms(word.start, length_ms), end_ms: piece_ms(word.end, length_ms) }).collect();

    job.enter(Stage::Loading);
    let _one_model = lock(&shared.model);
    stopped()?;
    let in_memory = lock(&shared.kept).engine.take();
    let mut listener = match in_memory {
        Some((kept, Loaded::Edges(listener))) if kept == folder => listener,
        _ => load(folder)?,
    };
    job.enter(Stage::Hearing);
    // Each stretch heard is a window like any other to the watcher; the
    // search through them that follows is the last one's.
    let mut told = |done: usize, of: usize| {
        job.enter(Stage::Hearing);
        let mut progress = lock(&job.progress);
        (progress.done, progress.total) = (done, of);
    };
    let outcome = align::edges(listener.as_mut(), &words, &samples, &job.cancelled, &mut told);
    keep(shared, folder, Loaded::Edges(listener));
    let placed = outcome.map_err(align::Refusal::code)?;
    // A word the model barely recognised keeps the time the page sent for it
    // (`align::How::Kept`), which can be before the word placed ahead of it,
    // or an end before its start if that is what was sent. What goes back
    // never runs backwards: the editor reads these as a transcript.
    let mut not_before = 0;
    let in_order = said.into_iter().zip(placed).map(|(word, at)| {
        let start = at.start_ms.max(not_before);
        not_before = start;
        let end = at.end_ms.max(start);
        // Where its sound ends goes back inside the word, whatever moved above:
        // the editor's helper refuses one that is not.
        let sound_end = at.sound_end_ms.map(|heard| heard.clamp(start, end) as f64 / 1000.0);
        Word { text: word.text, start: start as f64 / 1000.0, end: end as f64 / 1000.0, sound_end }
    });
    Ok(in_order.collect())
}

/// Put the model back for the next piece, and let it go if none comes.
fn keep(shared: &Arc<Shared>, folder: &Path, engine: Loaded) {
    let uses = {
        let mut kept = lock(&shared.kept);
        kept.engine = Some((folder.to_path_buf(), engine));
        kept.uses += 1;
        kept.uses
    };
    let shared = shared.clone();
    std::thread::spawn(move || {
        std::thread::sleep(shared.limits.keep_loaded);
        let mut kept = lock(&shared.kept);
        // Used again since: that use has its own wait.
        if kept.uses == uses {
            kept.engine = None;
        }
    });
}

fn forget_old(jobs: &mut HashMap<String, Arc<Job>>) {
    let mut finished: Vec<(u64, String)> = jobs.iter().filter(|(_, job)| lock(&job.progress).state != State::Running).map(|(id, job)| (job.serial, id.clone())).collect();
    if finished.len() <= MAX_FINISHED {
        return;
    }
    finished.sort();
    for (_, id) in finished.iter().take(finished.len() - MAX_FINISHED) {
        jobs.remove(id);
    }
}

fn new_id() -> Result<String, Code> {
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).map_err(|_| Code::SpeechFailed)?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;
    use std::sync::mpsc;

    const SECOND: usize = SAMPLE_RATE;

    /// A word the model wrote, with when its last sound began: `start` again
    /// for a word in one piece.
    fn heard(text: &str, start: f32, last_start: f32) -> Heard {
        Heard { text: text.into(), start, last_start }
    }

    fn word(text: &str, start: f64, end: f64) -> Word {
        Word { text: text.into(), start, end, sound_end: None }
    }

    /// An engine that says one word a second, in two pieces a quarter of a
    /// second apart, named for when it starts in the window it was handed.
    /// It waits to be told to go on when `gate` is set.
    struct Clock {
        gate: Option<mpsc::Receiver<()>>,
        fail: bool,
    }

    impl Engine for Clock {
        fn transcribe(&mut self, samples: &[f32]) -> Result<Vec<Heard>, Code> {
            if let Some(gate) = &self.gate {
                let _ = gate.recv();
            }
            if self.fail {
                return Err(Code::SpeechFailed);
            }
            Ok((0..samples.len() / SECOND).map(|at| heard(&format!("w{at}"), at as f32 + 0.25, at as f32 + 0.5)).collect())
        }
    }

    fn clock(loads: &Arc<AtomicU64>) -> impl FnOnce(&Path) -> Result<Box<dyn Engine>, Code> + Send + 'static {
        let loads = loads.clone();
        move |_| {
            loads.fetch_add(1, Ordering::SeqCst);
            Ok(Box::new(Clock { gate: None, fail: false }) as Box<dyn Engine>)
        }
    }

    pub fn wait_for(registry: &Registry, id: &str) -> JobView {
        let deadline = std::time::Instant::now() + Duration::from_secs(600);
        loop {
            let view = registry.view(id);
            if view.state != "running" {
                return view;
            }
            assert!(std::time::Instant::now() < deadline, "the job never ended");
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    fn wait_until(what: &str, is: impl Fn() -> bool) {
        let deadline = Instant::now() + Duration::from_secs(30);
        while !is() {
            assert!(Instant::now() < deadline, "waited too long for {what}");
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    fn a_second_of_voice(_: &AtomicBool) -> Result<Vec<f32>, Code> {
        Ok(vec![0.0; SECOND])
    }

    #[test]
    fn a_voice_is_planned_twenty_seconds_at_a_time_with_two_seconds_of_each_neighbour() {
        assert_eq!(plan(0), []);
        // Shorter than a window: one, with nothing either side.
        assert_eq!(plan(10 * SECOND), [Window { start: 0, end: 10 * SECOND, own_start: 0, own_end: 10 * SECOND, last: true }]);
        // Five minutes, the helper's piece: fifteen windows.
        let five = plan(300 * SECOND);
        assert_eq!(five.len(), 15);
        assert_eq!(five[0], Window { start: 0, end: 22 * SECOND, own_start: 0, own_end: 20 * SECOND, last: false });
        assert_eq!(five[2], Window { start: 38 * SECOND, end: 62 * SECOND, own_start: 40 * SECOND, own_end: 60 * SECOND, last: false });
        assert_eq!(five[14], Window { start: 278 * SECOND, end: 300 * SECOND, own_start: 280 * SECOND, own_end: 300 * SECOND, last: true });
        // What is owned covers the voice once, with no gap and nothing twice.
        for samples in [1, SECOND, 20 * SECOND, 20 * SECOND + 1, 125 * SECOND + 7, 600 * SECOND] {
            let windows = plan(samples);
            assert_eq!(windows[0].own_start, 0);
            assert!(windows.windows(2).all(|pair| pair[0].own_end == pair[1].own_start && !pair[0].last));
            let last = windows.last().unwrap();
            assert!(last.last && last.own_end == samples && last.end == samples);
            assert!(windows.iter().all(|w| w.start <= w.own_start && w.own_end <= w.end && w.end - w.start <= (WINDOW_SECONDS + 2 * OVERLAP_SECONDS) * SECOND));
        }
    }

    #[test]
    fn a_word_belongs_to_the_window_it_begins_in() {
        let windows = plan(130 * SECOND);
        let (first, second, last) = (windows[0], windows[1], windows[6]);
        // The first window hears 0-22 s and owns up to 20. A word across that
        // edge, begun at 19.8 with its last sound at 20.1, is the first's:
        // the window hears two seconds past the edge, so it heard it whole.
        assert_eq!(
            owned(&first, vec![heard("before", 19.0, 19.0), heard("across", 19.8, 20.1), heard("after", 20.5, 20.5)]),
            [word("before", 19.0, 19.4), word("across", 19.8, 20.5)]
        );
        // The second hears from 18 s, so the same words are two seconds in.
        // What begins before its own stretch is the first's, and left to it.
        assert_eq!(owned(&second, vec![heard("before", 1.0, 1.0), heard("across", 1.8, 2.1), heard("after", 2.5, 2.5)]), [word("after", 20.5, 20.9)]);
        // What begins after a window's own stretch is its neighbour's.
        assert!(!second.last && owned(&second, vec![heard("late", 22.0, 22.0), heard("later", 23.9, 23.9)]).is_empty());
        // The last window has no neighbour after it: it owns 120-130 s, hears
        // from 118 s, and keeps a word to the very end.
        assert_eq!(owned(&last, vec![heard("early", 1.5, 1.5), heard("end", 11.9, 11.9)]), [word("end", 129.9, 130.0)]);
        // Every word is owned by exactly one window, wherever it begins.
        for begins_at in [0.0_f32, 19.96, 20.0, 20.04, 39.99, 40.0, 129.99] {
            let keepers = windows.iter().filter(|window| {
                let inside = begins_at - (window.start / SECOND) as f32;
                inside >= 0.0 && !owned(window, vec![heard("word", inside, inside)]).is_empty()
            });
            assert_eq!(keepers.count(), 1, "a word that begins at {begins_at}");
        }
    }

    #[test]
    fn a_word_before_a_long_pause_is_kept_once_and_ends_long_before_the_next() {
        let windows = plan(60 * SECOND);
        // "so" is said at 19.5 s, then nothing for five seconds, then "today".
        // The first window hears up to 22 s, so "so" is the last word in it.
        let from_first = owned(&windows[0], vec![heard("so", 19.5, 19.5)]);
        // The second hears from 18 s: "so" is 1.5 s in and "today" 6.9. The
        // engine's own end for "so" used to be when "today" began, which put
        // its middle at 22.2 s, in this window: kept here too, a second time.
        let from_second = owned(&windows[1], vec![heard("so", 1.5, 1.5), heard("today", 6.9, 7.06)]);
        assert_eq!(from_first, [word("so", 19.5, 19.9)]);
        assert_eq!(from_second, [word("today", 24.9, 25.46)]);
        // The five seconds are there to be cut.
        assert_eq!(to_millisecond(from_second[0].start - from_first[0].end), 5.0);
    }

    #[test]
    fn words_said_one_after_another_touch_and_a_silence_between_two_shows() {
        let window = plan(10 * SECOND)[0];
        let words = owned(
            &window,
            vec![heard("how", 1.0, 1.0), heard("the", 1.16, 1.16), heard("dashboard", 1.32, 1.64), heard("works.", 1.96, 1.96), heard("Um,", 3.0, 3.0), heard("first", 3.2, 3.2)],
        );
        assert_eq!(
            words,
            [word("how", 1.0, 1.16), word("the", 1.16, 1.32), word("dashboard", 1.32, 1.96), word("works.", 1.96, 2.36), word("Um,", 3.0, 3.2), word("first", 3.2, 3.6)]
        );
        let gaps: Vec<f64> = words.windows(2).map(|pair| to_millisecond(pair[1].start - pair[0].end)).collect();
        // Nothing between words said in one breath, and the breath after the
        // sentence is the one gap the editor finds.
        assert_eq!(gaps, [0.0, 0.0, 0.0, 0.64, 0.0]);
    }

    #[test]
    fn the_last_word_of_a_piece_ends_with_its_sound_or_with_the_piece() {
        let window = plan(10 * SECOND)[0];
        assert!(window.last);
        // Nothing follows it, so nothing ends it but its own sound.
        assert_eq!(owned(&window, vec![heard("done", 5.0, 5.16)]), [word("done", 5.0, 5.56)]);
        // Said as the piece ends: no word is heard past the sound it is in.
        assert_eq!(owned(&window, vec![heard("end.", 9.8, 9.8)]), [word("end.", 9.8, 10.0)]);
        // Times a model should never give still make a word that ends no
        // sooner than it begins, inside the piece.
        assert_eq!(owned(&window, vec![heard("odd", 2.0, 1.0)]), [word("odd", 2.0, 2.0)]);
        assert_eq!(owned(&window, vec![heard("past", 10.5, 10.5)]), [word("past", 10.5, 10.5)]);
        assert_eq!(owned(&window, vec![heard("yeah.", -0.1, -0.1)]), [word("yeah.", 0.0, 0.4)]);
    }

    #[test]
    fn fillers_are_kept_and_only_a_word_with_no_text_is_dropped() {
        let window = plan(10 * SECOND)[0];
        let words = owned(&window, vec![heard("Um,", 0.08, 0.08), heard("", 0.3, 0.3), heard("  ", 0.35, 0.35), heard("uh", 0.64, 0.64), heard("so", 1.2, 1.2)]);
        // A word with no text ends nobody else's word either.
        assert_eq!(words, [word("Um,", 0.08, 0.48), word("uh", 0.64, 1.04), word("so", 1.2, 1.6)]);
        // Times are whole milliseconds, whatever a 32-bit float made of them.
        assert_eq!(owned(&window, vec![heard("a", 0.48, 0.56)]), [word("a", 0.48, 0.96)]);
        assert_eq!(serde_json::to_value(&words[0]).unwrap(), serde_json::json!({ "text": "Um,", "start": 0.08, "end": 0.48 }));
    }

    #[test]
    fn a_piece_is_heard_window_by_window_and_its_words_come_back_once_each() {
        let registry = Registry::for_tests();
        let loads = Arc::new(AtomicU64::new(0));
        let id = registry.start("tiny (tests)", Path::new("/models/tiny"), |_| Ok(vec![0.0; 125 * SECOND]), clock(&loads)).unwrap();
        let view = wait_for(&registry, &id);
        assert_eq!((view.state, view.done, view.total, view.model, view.error), ("done", 7, 7, Some("tiny (tests)"), None));
        let words = view.words.unwrap();
        // One word a second for 125 seconds, each once, in order, timed on the piece.
        assert_eq!(words.len(), 125);
        assert!(words.windows(2).all(|pair| pair[0].start < pair[1].start));
        assert_eq!(words[0], word("w0", 0.25, 0.9));
        // The fourth window starts at 58 s, so its third word is the piece's 60th second.
        assert_eq!(words[60], word("w2", 60.25, 60.9));
        assert_eq!(words[124], word("w6", 124.25, 124.9));

        // The model stayed in memory: the next piece does not load it again.
        assert!(registry.loaded());
        let again = registry.start("tiny (tests)", Path::new("/models/tiny"), a_second_of_voice, clock(&loads)).unwrap();
        assert_eq!(wait_for(&registry, &again).state, "done");
        assert_eq!(loads.load(Ordering::SeqCst), 1);
        // Another model's folder is another model.
        let other = registry.start("tiny (tests)", Path::new("/models/other"), a_second_of_voice, clock(&loads)).unwrap();
        assert_eq!(wait_for(&registry, &other).state, "done");
        assert_eq!(loads.load(Ordering::SeqCst), 2);
        registry.unload();
        assert!(!registry.loaded());
    }

    #[test]
    fn a_voice_with_nothing_in_it_is_done_with_no_words() {
        let registry = Registry::for_tests();
        let loads = Arc::new(AtomicU64::new(0));
        let id = registry.start("tiny (tests)", Path::new("/models/tiny"), |_| Ok(Vec::new()), clock(&loads)).unwrap();
        let view = wait_for(&registry, &id);
        assert_eq!((view.state, view.done, view.total, view.words), ("done", 0, 0, Some(Vec::new())));
        // Nothing to hear was no reason to load the model.
        assert_eq!(loads.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn one_piece_at_a_time_and_a_stopped_one_ends_before_its_next_window() {
        let registry = Registry::for_tests();
        let (go, gate) = mpsc::channel();
        let loads = Arc::new(AtomicU64::new(0));
        let gated = move |_: &Path| Ok(Box::new(Clock { gate: Some(gate), fail: false }) as Box<dyn Engine>);
        let id = registry.start("tiny (tests)", Path::new("/models/tiny"), |_| Ok(vec![0.0; 125 * SECOND]), gated).unwrap();
        assert!(registry.busy());
        assert_eq!(registry.start("tiny (tests)", Path::new("/models/tiny"), |_| Ok(Vec::new()), clock(&loads)).unwrap_err(), Code::Busy);
        let running = registry.view(&id);
        assert_eq!((running.state, running.words, running.error), ("running", None, None));

        go.send(()).unwrap();
        while registry.view(&id).done < 1 {
            std::thread::sleep(Duration::from_millis(2));
        }
        assert!(registry.cancel(&id));
        // It reads as stopped at once, whether or not a window is still being heard.
        let view = wait_for(&registry, &id);
        assert_eq!((view.state, view.words, view.error), ("cancelled", None, Some("cancelled")));
        assert!(!registry.cancel(&id));
        // A window that was being heard is let finish; the one after is never started.
        go.send(()).unwrap();
        wait_until("the model to be free", || !registry.busy());
        assert!(registry.view(&id).done < view.total);
        // Stopping did not cost the loaded model.
        assert!(registry.loaded());
    }

    #[test]
    fn a_piece_that_cannot_be_heard_says_so_and_frees_the_way_for_the_next() {
        let registry = Registry::for_tests();
        let loads = Arc::new(AtomicU64::new(0));
        let no_voice = registry.start("tiny (tests)", Path::new("/models/tiny"), |_| Err(Code::SpeechFailed), clock(&loads)).unwrap();
        let view = wait_for(&registry, &no_voice);
        assert_eq!((view.state, view.words, view.error), ("failed", None, Some("speech_failed")));
        assert_eq!(loads.load(Ordering::SeqCst), 0);

        let no_model = registry.start("tiny (tests)", Path::new("/models/tiny"), a_second_of_voice, |_| Err(Code::NotReady)).unwrap();
        assert_eq!(wait_for(&registry, &no_model).error, Some("not_ready"));

        let failing = |_: &Path| Ok(Box::new(Clock { gate: None, fail: true }) as Box<dyn Engine>);
        let fails = registry.start("tiny (tests)", Path::new("/models/tiny"), a_second_of_voice, failing).unwrap();
        assert_eq!(wait_for(&registry, &fails).error, Some("speech_failed"));

        struct Panics;
        impl Engine for Panics {
            fn transcribe(&mut self, _: &[f32]) -> Result<Vec<Heard>, Code> {
                panic!("a model that fell over (this panic is the test)");
            }
        }
        let falls = registry.start("tiny (tests)", Path::new("/models/falls"), a_second_of_voice, |_| Ok(Box::new(Panics) as Box<dyn Engine>)).unwrap();
        assert_eq!(wait_for(&registry, &falls).error, Some("speech_failed"));
        assert!(!registry.busy());

        assert_eq!(registry.view("never-started").state, "unknown");
        assert!(!registry.cancel("never-started"));
    }

    use crate::local_models::align::tests::{silence, so_um_all, Says};

    fn so_um_all_said() -> Vec<Word> {
        vec![word("So,", 0.08, 0.18), word("um", 0.38, 0.5), word("all.", 0.7, 0.9)]
    }

    /// A model that places words, hearing what `so_um_all` says. `loads` counts how often one is loaded.
    fn listener(loads: &Arc<AtomicU64>, so: f32) -> impl FnOnce(&Path) -> Result<Box<dyn Listen>, Code> + Send + 'static {
        let loads = loads.clone();
        move |_| {
            loads.fetch_add(1, Ordering::SeqCst);
            Ok(Box::new(Says(Ok(so_um_all(so, so, 0.9)))) as Box<dyn Listen>)
        }
    }

    fn the_voice_of_so_um_all(_: &AtomicBool) -> Result<Vec<f32>, Code> {
        Ok(silence(&so_um_all(0.9, 0.9, 0.9)))
    }

    #[test]
    fn a_pieces_words_come_back_the_same_words_on_their_real_edges() {
        let registry = Registry::for_tests();
        let loads = Arc::new(AtomicU64::new(0));
        let job = registry.start_edges("edges (tests)", Path::new("/models/edges"), so_um_all_said(), the_voice_of_so_um_all, listener(&loads, 0.9)).unwrap();
        let view = wait_for(&registry, &job);
        assert_eq!((view.state, view.error, view.model), ("done", None, Some("edges (tests)")));
        assert_eq!((view.done, view.total), (1, 1));
        // The words as they were written, each where its letters were heard
        // ("so" on frames 5 to 10, "um" from 21, "all" from 37, at 20 ms a
        // frame). An end is stretched to the next word when that is within a
        // quarter of a second of the last letter, and where that letter was
        // heard goes back beside it. The last word's end is its sound's.
        let heard = |text: &str, start: f64, end: f64, sound_end: f64| Word { sound_end: Some(sound_end), ..word(text, start, end) };
        let placed = view.words.unwrap();
        assert_eq!(placed, [heard("So,", 0.1, 0.42, 0.2), heard("um", 0.42, 0.74, 0.5), word("all.", 0.74, 0.86)]);
        // As a page reads them: `soundEnd` on a word that has one, and no key on one that has not.
        assert_eq!(serde_json::to_value(&placed[0]).unwrap(), serde_json::json!({ "text": "So,", "start": 0.1, "end": 0.42, "soundEnd": 0.2 }));
        assert_eq!(serde_json::to_value(&placed[2]).unwrap(), serde_json::json!({ "text": "all.", "start": 0.74, "end": 0.86 }));

        // The next piece finds the model in memory.
        let again = registry.start_edges("edges (tests)", Path::new("/models/edges"), so_um_all_said(), the_voice_of_so_um_all, listener(&loads, 0.9)).unwrap();
        assert_eq!(wait_for(&registry, &again).state, "done");
        assert_eq!(loads.load(Ordering::SeqCst), 1);

        // No words, or no voice: they come back as they went, and nothing is loaded for it.
        let fresh = Arc::new(AtomicU64::new(0));
        let none = registry.start_edges("edges (tests)", Path::new("/models/other"), Vec::new(), the_voice_of_so_um_all, listener(&fresh, 0.9)).unwrap();
        assert_eq!(wait_for(&registry, &none).words, Some(Vec::new()));
        let silent = registry.start_edges("edges (tests)", Path::new("/models/other"), so_um_all_said(), |_| Ok(Vec::new()), listener(&fresh, 0.9)).unwrap();
        assert_eq!(wait_for(&registry, &silent).words, Some(so_um_all_said()));
        assert_eq!(fresh.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn what_comes_back_never_runs_backwards() {
        // The page says "um" was at the very start and over before it began.
        // The model barely hears it, half a second from there, so it keeps
        // those times, which are before "so".
        let registry = Registry::for_tests();
        let loads = Arc::new(AtomicU64::new(0));
        let said = vec![word("So,", 0.08, 0.18), word("um", 0.01, 0.0), word("all.", 0.7, 0.9)];
        let barely_um = move |_: &Path| {
            loads.fetch_add(1, Ordering::SeqCst);
            Ok(Box::new(Says(Ok(so_um_all(0.9, 0.05, 0.9)))) as Box<dyn Listen>)
        };
        let job = registry.start_edges("edges (tests)", Path::new("/models/edges"), said, the_voice_of_so_um_all, barely_um).unwrap();
        let words = wait_for(&registry, &job).words.unwrap();
        assert_eq!(words.iter().map(|word| word.text.as_str()).collect::<Vec<_>>(), ["So,", "um", "all."]);
        // "um" would start at 0.01, before "so" at 0.1: it starts with it.
        assert_eq!((words[0].start, words[1].start, words[1].end, words[2].start), (0.1, 0.1, 0.25, 0.74));
        assert!(words.iter().all(|word| word.start <= word.end));
        // And a sound never ends outside its word, however the word was moved.
        assert!(words.iter().all(|word| word.sound_end.is_none_or(|heard| word.start <= heard && heard <= word.end)));
    }

    #[test]
    fn words_that_were_barely_recognised_fail_as_unclear_and_the_next_job_runs() {
        let registry = Registry::for_tests();
        let loads = Arc::new(AtomicU64::new(0));
        let job = registry.start_edges("edges (tests)", Path::new("/models/edges"), so_um_all_said(), the_voice_of_so_um_all, listener(&loads, 0.05)).unwrap();
        let view = wait_for(&registry, &job);
        assert_eq!((view.state, view.words, view.error), ("failed", None, Some("unclear")));
        // One at a time, as with a transcript: a second while one runs is `busy`.
        let (go, gate) = mpsc::channel::<()>();
        let waits = registry.start_edges("edges (tests)", Path::new("/models/edges"), so_um_all_said(), move |_| { let _ = gate.recv(); Ok(Vec::new()) }, listener(&loads, 0.9)).unwrap();
        assert_eq!(registry.start_edges("edges (tests)", Path::new("/models/edges"), so_um_all_said(), the_voice_of_so_um_all, listener(&loads, 0.9)), Err(Code::Busy));
        assert_eq!(registry.start("tiny (tests)", Path::new("/models/tiny"), a_second_of_voice, clock(&loads)), Err(Code::Busy));
        go.send(()).unwrap();
        assert_eq!(wait_for(&registry, &waits).state, "done");
    }

    #[test]
    fn the_model_that_writes_and_the_model_that_places_are_never_in_memory_together() {
        let registry = Registry::for_tests();
        let (speech, edges) = (Arc::new(AtomicU64::new(0)), Arc::new(AtomicU64::new(0)));
        let hear = |registry: &Registry| wait_for(registry, &registry.start("tiny (tests)", Path::new("/models/tiny"), a_second_of_voice, clock(&speech)).unwrap()).state;
        let place = |registry: &Registry| wait_for(registry, &registry.start_edges("edges (tests)", Path::new("/models/edges"), so_um_all_said(), the_voice_of_so_um_all, listener(&edges, 0.9)).unwrap()).state;
        assert_eq!((hear(&registry), hear(&registry)), ("done", "done"));
        assert_eq!((speech.load(Ordering::SeqCst), edges.load(Ordering::SeqCst)), (1, 0));
        // The other kind lets the first go, so going back loads it again.
        assert_eq!((place(&registry), place(&registry)), ("done", "done"));
        assert_eq!((speech.load(Ordering::SeqCst), edges.load(Ordering::SeqCst)), (1, 1));
        assert_eq!(hear(&registry), "done");
        assert_eq!((speech.load(Ordering::SeqCst), edges.load(Ordering::SeqCst)), (2, 1));
        assert!(registry.loaded());
    }

    #[test]
    fn a_time_a_page_sent_is_made_a_moment_inside_the_piece() {
        assert_eq!([piece_ms(0.0, 5000), piece_ms(1.2344, 5000), piece_ms(1.2346, 5000)], [0, 1234, 1235]);
        // Before the piece, after it, or not a number at all.
        assert_eq!([piece_ms(-3.0, 5000), piece_ms(9.0, 5000), piece_ms(f64::NAN, 5000), piece_ms(f64::INFINITY, 5000)], [0, 5000, 0, 0]);
    }

    #[test]
    fn a_loaded_model_is_let_go_when_no_piece_follows() {
        let registry = Registry::with(Limits { keep_loaded: Duration::from_millis(400), ..LIMITS });
        let loads = Arc::new(AtomicU64::new(0));
        let hear_one = || {
            let id = registry.start("tiny (tests)", Path::new("/models/tiny"), a_second_of_voice, clock(&loads)).unwrap();
            assert_eq!(wait_for(&registry, &id).state, "done");
        };
        hear_one();
        assert!(registry.loaded());
        // A piece inside the wait starts the wait again: the first wait ends
        // at 400 ms and finds the model used since.
        std::thread::sleep(Duration::from_millis(200));
        hear_one();
        std::thread::sleep(Duration::from_millis(250));
        assert!(registry.loaded());
        assert_eq!(loads.load(Ordering::SeqCst), 1);
        std::thread::sleep(Duration::from_millis(500));
        assert!(!registry.loaded());
    }

    #[test]
    fn only_so_many_finished_jobs_are_remembered() {
        let registry = Registry::for_tests();
        let loads = Arc::new(AtomicU64::new(0));
        let ids: Vec<String> = (0..MAX_FINISHED + 3)
            .map(|_| {
                let id = registry.start("tiny (tests)", Path::new("/models/tiny"), |_| Ok(Vec::new()), clock(&loads)).unwrap();
                wait_for(&registry, &id);
                id
            })
            .collect();
        // Forgetting happens as the next one starts, so the newest is always there.
        assert_eq!(registry.view(&ids[0]).state, "unknown");
        assert_eq!(registry.view(ids.last().unwrap()).state, "done");
        assert!(lock(&registry.0.jobs).len() <= MAX_FINISHED + 1);
    }

    #[test]
    fn only_a_real_mp3_file_of_a_believable_size_is_decoded() {
        let dir = tempfile::tempdir().unwrap();
        // None of these gets as far as starting a program: the one named does not exist.
        let no_program = Path::new("/nonexistent/ffmpeg");
        std::fs::write(dir.path().join("voice.wav"), b"RIFF").unwrap();
        let decode = |program: &Path, file: &Path| decode(program, file, &AtomicBool::new(false));
        assert_eq!(decode(no_program, &dir.path().join("voice.wav")).unwrap_err(), Code::SpeechFailed);
        assert_eq!(decode(no_program, &dir.path().join("missing.mp3")).unwrap_err(), Code::SpeechFailed);
        std::fs::create_dir(dir.path().join("folder.mp3")).unwrap();
        assert_eq!(decode(no_program, &dir.path().join("folder.mp3")).unwrap_err(), Code::SpeechFailed);
        let large = std::fs::File::create(dir.path().join("large.mp3")).unwrap();
        large.set_len(MAX_FILE_BYTES + 1).unwrap();
        assert_eq!(decode(no_program, &dir.path().join("large.mp3")).unwrap_err(), Code::SpeechFailed);
        // And a real file with no program to decode it is the same word, not a panic.
        std::fs::write(dir.path().join("piece-000.MP3"), b"ID3").unwrap();
        assert_eq!(decode(no_program, &dir.path().join("piece-000.MP3")).unwrap_err(), Code::SpeechFailed);
    }

    /// Short enough for a test to wait out, long enough that work which is
    /// not stuck never runs into them.
    const SOON: Limits = Limits { decode: Duration::from_millis(500), load: Duration::from_millis(500), window: Duration::from_millis(500), ..LIMITS };

    #[test]
    fn a_job_that_never_comes_back_is_given_up_on_and_the_next_is_not_answered_busy() {
        let registry = Registry::with(SOON);
        let loads = Arc::new(AtomicU64::new(0));

        // A voice that never comes, until it is told nobody is waiting.
        let (told, was_told) = mpsc::channel();
        let no_voice = move |stop: &AtomicBool| {
            while !stop.load(Ordering::SeqCst) {
                std::thread::sleep(Duration::from_millis(5));
            }
            let _ = told.send(());
            Err(Code::Cancelled)
        };
        let stuck = registry.start("tiny (tests)", Path::new("/models/tiny"), no_voice, clock(&loads)).unwrap();
        let view = wait_for(&registry, &stuck);
        assert_eq!((view.state, view.error), ("failed", Some("speech_failed")));
        was_told.recv_timeout(Duration::from_secs(30)).expect("the work is told it was given up on");

        // A model that never loads, until the test lets it.
        let (go, gate) = mpsc::channel::<()>();
        let never_loads = {
            let loads = loads.clone();
            move |_: &Path| {
                loads.fetch_add(1, Ordering::SeqCst);
                let _ = gate.recv();
                Ok(Box::new(Clock { gate: None, fail: false }) as Box<dyn Engine>)
            }
        };
        let loading = registry.start("tiny (tests)", Path::new("/models/tiny"), a_second_of_voice, never_loads).unwrap();
        assert_eq!(wait_for(&registry, &loading).error, Some("speech_failed"));

        // The next piece is taken, not answered `busy`. It waits its turn for
        // the model, never loading a second beside the first, and is given
        // up on in its turn.
        let next = registry.start("tiny (tests)", Path::new("/models/tiny"), a_second_of_voice, clock(&loads)).unwrap();
        assert_eq!(wait_for(&registry, &next).error, Some("speech_failed"));
        assert_eq!(loads.load(Ordering::SeqCst), 1);

        // The model comes back after all: it is kept, and hears the piece after.
        go.send(()).unwrap();
        wait_until("the model to be kept", || registry.loaded());
        let after = registry.start("tiny (tests)", Path::new("/models/tiny"), a_second_of_voice, clock(&loads)).unwrap();
        assert_eq!(wait_for(&registry, &after).state, "done");
        assert_eq!(loads.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn a_window_that_never_ends_fails_the_job_and_one_that_is_only_slow_does_not() {
        const A_WINDOW_MAY_TAKE: Duration = Duration::from_secs(1);
        let registry = Registry::with(Limits { window: A_WINDOW_MAY_TAKE, ..LIMITS });
        let (go, gate) = mpsc::channel();
        let gated = move |_: &Path| Ok(Box::new(Clock { gate: Some(gate), fail: false }) as Box<dyn Engine>);
        // Three windows. The first two each take most of what a window may,
        // and together more than it: the clock starts again with every
        // window, so a long piece is not a stuck one.
        let id = registry.start("tiny (tests)", Path::new("/models/tiny"), |_| Ok(vec![0.0; 50 * SECOND]), gated).unwrap();
        for heard in 1..=2 {
            std::thread::sleep(A_WINDOW_MAY_TAKE * 3 / 5);
            go.send(()).unwrap();
            wait_until("a window", || registry.view(&id).done == heard);
        }
        assert_eq!(registry.view(&id).state, "running");
        // The third is never let go.
        let view = wait_for(&registry, &id);
        assert_eq!((view.state, view.done, view.total, view.error), ("failed", 2, 3, Some("speech_failed")));
        drop(go);
    }

    #[test]
    fn a_job_stopped_while_its_model_loads_stops_at_once_and_the_model_is_kept() {
        let registry = Registry::for_tests();
        let (go, gate) = mpsc::channel::<()>();
        let (began, has_begun) = mpsc::channel();
        let slow = move |_: &Path| {
            let _ = began.send(());
            let _ = gate.recv();
            Ok(Box::new(Clock { gate: None, fail: false }) as Box<dyn Engine>)
        };
        let id = registry.start("tiny (tests)", Path::new("/models/tiny"), a_second_of_voice, slow).unwrap();
        has_begun.recv_timeout(Duration::from_secs(30)).expect("the model begins to load");
        assert!(registry.cancel(&id));
        let view = wait_for(&registry, &id);
        assert_eq!((view.state, view.error), ("cancelled", Some("cancelled")));
        // The load itself cannot be stopped, so the model's files are still in use.
        assert!(registry.busy() && !registry.loaded());

        go.send(()).unwrap();
        wait_until("the model to be kept", || registry.loaded());
        wait_until("the model to be free", || !registry.busy());
        assert_eq!(registry.view(&id).state, "cancelled");
    }

    /// A stand-in for ffmpeg: a shell script, written by a shell and never by
    /// this process, for the reason `editor::jobs`' stand-in helper gives
    /// (Linux will not run a file another test's new program still has open).
    #[cfg(unix)]
    fn stand_in(dir: &Path, script: &str) -> PathBuf {
        use std::io::Write;
        let file = dir.join("ffmpeg.sh");
        let mut shell = Command::new("/bin/sh").arg("-c").arg(r#"cat > "$0" && chmod 755 "$0""#).arg(&file).stdin(Stdio::piped()).spawn().unwrap();
        shell.stdin.take().unwrap().write_all(format!("#!/bin/sh\n{script}\n").as_bytes()).unwrap();
        assert!(shell.wait().unwrap().success(), "the stand-in ffmpeg was written");
        file
    }

    #[cfg(unix)]
    #[test]
    fn a_decode_that_does_not_end_is_ended_when_its_time_is_up_or_the_job_is_stopped() {
        /// Far longer than the test: only being ended gets it back.
        const NEVER: &str = "exec /bin/sleep 600";
        /// What "it did not wait for the program" means here.
        const PROMPTLY: Duration = Duration::from_secs(60);
        let dir = tempfile::tempdir().unwrap();
        let piece = dir.path().join("piece-000.mp3");
        std::fs::write(&piece, b"ID3").unwrap();
        let never = stand_in(dir.path(), NEVER);

        // `decode_within` answers only once the program is gone (`end` waits
        // for it), so an answer at all is a program that was ended.
        let began = Instant::now();
        assert_eq!(decode_within(&never, &piece, &AtomicBool::new(false), Duration::from_millis(300)).unwrap_err(), Code::SpeechFailed);
        assert!(began.elapsed() < PROMPTLY);

        let stop = Arc::new(AtomicBool::new(false));
        let person = {
            let stop = stop.clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(200));
                stop.store(true, Ordering::SeqCst);
            })
        };
        let began = Instant::now();
        assert_eq!(decode_within(&never, &piece, &stop, Duration::from_secs(600)).unwrap_err(), Code::Cancelled);
        assert!(began.elapsed() < PROMPTLY);
        person.join().unwrap();

        // The same through a job: stopped while its voice is decoded, it ends
        // the program and the next piece is free to start.
        let registry = Registry::for_tests();
        let loads = Arc::new(AtomicU64::new(0));
        let id = registry.start("tiny (tests)", Path::new("/models/tiny"), move |stop| decode(&never, &piece, stop), clock(&loads)).unwrap();
        std::thread::sleep(Duration::from_millis(100));
        assert!(registry.cancel(&id));
        assert_eq!(wait_for(&registry, &id).state, "cancelled");
        wait_until("the way to be free", || !registry.busy());
        assert_eq!(loads.load(Ordering::SeqCst), 0);
    }

    #[cfg(unix)]
    #[test]
    fn a_decode_gives_its_sound_only_when_the_program_says_it_went_well() {
        let stop = AtomicBool::new(false);
        let dir = tempfile::tempdir().unwrap();
        let piece = dir.path().join("piece-000.mp3");
        std::fs::write(&piece, b"ID3").unwrap();
        // 1.0 and -1.0 as 32-bit floats, low byte first, as ffmpeg is asked for them.
        let two_samples = stand_in(dir.path(), r"printf '\000\000\200\077\000\000\200\277'");
        assert_eq!(decode(&two_samples, &piece, &stop).unwrap(), [1.0, -1.0]);
        // Sound, and then a word that it broke off: not a voice.
        let broke_off = stand_in(dir.path(), "printf '\\000\\000\\200\\077'\nexit 3");
        assert_eq!(decode(&broke_off, &piece, &stop).unwrap_err(), Code::SpeechFailed);
        // No sound and no complaint is a voice with nothing in it.
        let silent = stand_in(dir.path(), "exit 0");
        assert_eq!(decode(&silent, &piece, &stop).unwrap(), [] as [f32; 0]);
    }
}
