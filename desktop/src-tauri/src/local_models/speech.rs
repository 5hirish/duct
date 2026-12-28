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
//!   the stretch its middle falls in: the rule `ownedWords` has in
//!   `app/src/lib/editorSpeech.js` and `engine/transcribe/openrouter-stt.mjs`.
//! - **One piece at a time.** The model uses every core; a second would only
//!   make both slower. The loaded model is kept for a while after a piece, so
//!   the next piece of the same recording does not load it again.

use std::collections::HashMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Duration;

use serde::Serialize;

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
const OVERLAP_SECONDS: usize = 2;
/// The longest piece taken: twice the five minutes the helper cuts to. It
/// bounds the decoded voice held in memory (38 MB).
const MAX_SECONDS: usize = 600;
/// An MP3 of that length at the highest rate the format has is 24 MB.
const MAX_FILE_BYTES: u64 = 32 << 20;
const PIECE_ENDING: &str = "mp3";
/// How long a loaded model stays in memory after the last piece. A recording's
/// pieces come seconds apart; a person's next recording, minutes.
const KEEP_LOADED: Duration = Duration::from_secs(90);
/// Finished jobs kept so a page that asks late still gets its words.
const MAX_FINISHED: usize = 8;

/// A word and when it is said, in seconds from the start of the piece.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Word {
    pub text: String,
    pub start: f64,
    pub end: f64,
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
pub fn owned(window: &Window, heard: Vec<Heard>) -> Vec<Word> {
    let seconds = |samples: usize| samples as f64 / SAMPLE_RATE as f64;
    let (begins, own_start, own_end) = (seconds(window.start), seconds(window.own_start), seconds(window.own_end));
    heard
        .into_iter()
        .filter(|word| !word.text.trim().is_empty())
        .filter_map(|word| {
            let start = begins + f64::from(word.start.max(0.0));
            let end = (begins + f64::from(word.end)).max(start);
            let middle = (start + end) / 2.0;
            let kept = middle >= own_start && (middle < own_end || window.last);
            kept.then(|| Word { text: word.text, start: to_millisecond(start), end: to_millisecond(end) })
        })
        .collect()
}

/// The voice in an MP3 file as samples, decoded by `ffmpeg`. The file is
/// named after `-i` as its own argument and is an absolute path, so no name
/// can be read as a flag. Before this runs on Windows it needs the flag that
/// keeps a console window from opening (`CREATE_NO_WINDOW` in `editor/helper.rs`).
pub fn decode(ffmpeg: &Path, file: &Path) -> Result<Vec<f32>, Code> {
    if !file.extension().is_some_and(|ending| ending.eq_ignore_ascii_case(PIECE_ENDING)) {
        return Err(Code::SpeechFailed);
    }
    // A regular file of a believable size: not a pipe that never ends.
    if !std::fs::metadata(file).is_ok_and(|meta| meta.is_file() && meta.len() <= MAX_FILE_BYTES) {
        return Err(Code::SpeechFailed);
    }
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
    let mut bytes = Vec::new();
    let read = child.stdout.take().map(|out| out.take(most as u64 + 1).read_to_end(&mut bytes));
    if bytes.len() > most {
        let _ = child.kill();
    }
    let ended = child.wait();
    if !matches!(read, Some(Ok(_))) || bytes.len() > most || !ended.is_ok_and(|status| status.success()) {
        return Err(Code::SpeechFailed);
    }
    Ok(bytes.chunks_exact(SAMPLE_BYTES).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect())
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

struct Progress {
    state: State,
    done: usize,
    total: usize,
    words: Vec<Word>,
    error: Option<Code>,
}

struct Job {
    /// Written beside the words, so a transcript says what heard it.
    label: &'static str,
    cancelled: AtomicBool,
    progress: Mutex<Progress>,
    /// Order of starting, to know which finished job is the oldest.
    serial: u64,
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

/// The model in memory, between pieces.
#[derive(Default)]
struct Kept {
    engine: Option<(PathBuf, Box<dyn Engine>)>,
    /// Counts every time one is put back, so only the last wait lets it go.
    uses: u64,
}

struct Shared {
    jobs: Mutex<HashMap<String, Arc<Job>>>,
    kept: Mutex<Kept>,
    started: AtomicU64,
    keep_loaded: Duration,
}

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|p| p.into_inner())
}

#[derive(Clone)]
pub struct Registry(Arc<Shared>);

pub static SPEECH: LazyLock<Registry> = LazyLock::new(|| Registry::keeping(KEEP_LOADED));

impl Registry {
    fn keeping(keep_loaded: Duration) -> Self {
        Registry(Arc::new(Shared { jobs: Mutex::default(), kept: Mutex::default(), started: AtomicU64::new(0), keep_loaded }))
    }

    /// Whether a piece is being transcribed now.
    pub fn busy(&self) -> bool {
        lock(&self.0.jobs).values().any(|job| lock(&job.progress).state == State::Running)
    }

    /// Transcribe one piece on a thread of its own. `voice` gives its samples
    /// and `load` the model in `folder`, called only when it is not the one in
    /// memory. `Err` is `busy` while another piece is being heard.
    pub fn start(
        &self,
        label: &'static str,
        folder: &Path,
        voice: impl FnOnce() -> Result<Vec<f32>, Code> + Send + 'static,
        load: impl FnOnce(&Path) -> Result<Box<dyn Engine>, Code> + Send + 'static,
    ) -> Result<String, Code> {
        let id = new_id()?;
        let job = {
            let mut jobs = lock(&self.0.jobs);
            if jobs.values().any(|job| lock(&job.progress).state == State::Running) {
                return Err(Code::Busy);
            }
            let job = Arc::new(Job {
                label,
                cancelled: AtomicBool::new(false),
                progress: Mutex::new(Progress { state: State::Running, done: 0, total: 0, words: Vec::new(), error: None }),
                serial: self.0.started.fetch_add(1, Ordering::Relaxed),
            });
            jobs.insert(id.clone(), job.clone());
            forget_old(&mut jobs);
            job
        };
        let (shared, folder) = (self.0.clone(), folder.to_path_buf());
        std::thread::spawn(move || {
            // A panic inside the model must not leave the job running for
            // ever, which would answer `busy` to every piece after it.
            let outcome = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| hear(&shared, &job, &folder, voice, load))).unwrap_or(Err(Code::SpeechFailed));
            let mut progress = lock(&job.progress);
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
        });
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

    /// Stop a job. It ends before its next window; the window being heard is
    /// finished first, a few seconds at most. True when there was one running.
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
        Registry::keeping(KEEP_LOADED)
    }

    #[cfg(test)]
    fn loaded(&self) -> bool {
        lock(&self.0.kept).engine.is_some()
    }
}

/// The whole of one job, on its own thread.
fn hear(
    shared: &Arc<Shared>,
    job: &Job,
    folder: &Path,
    voice: impl FnOnce() -> Result<Vec<f32>, Code>,
    load: impl FnOnce(&Path) -> Result<Box<dyn Engine>, Code>,
) -> Result<Vec<Word>, Code> {
    let stopped = || job.cancelled.load(Ordering::SeqCst).then_some(Code::Cancelled).map_or(Ok(()), Err);
    let samples = voice()?;
    let windows = plan(samples.len());
    lock(&job.progress).total = windows.len();
    stopped()?;
    // Nothing to hear is no reason to load 0.6 GB.
    if windows.is_empty() {
        return Ok(Vec::new());
    }

    let in_memory = lock(&shared.kept).engine.take().filter(|(kept, _)| kept == folder).map(|(_, engine)| engine);
    let mut engine = match in_memory {
        Some(engine) => engine,
        None => load(folder)?,
    };
    let mut words = Vec::new();
    let mut heard = || -> Result<(), Code> {
        for window in &windows {
            stopped()?;
            words.extend(owned(window, engine.transcribe(&samples[window.start..window.end])?));
            lock(&job.progress).done += 1;
        }
        Ok(())
    };
    let outcome = heard();
    keep(shared, folder, engine);
    outcome.map(|()| words)
}

/// Put the model back for the next piece, and let it go if none comes.
fn keep(shared: &Arc<Shared>, folder: &Path, engine: Box<dyn Engine>) {
    let uses = {
        let mut kept = lock(&shared.kept);
        kept.engine = Some((folder.to_path_buf(), engine));
        kept.uses += 1;
        kept.uses
    };
    let shared = shared.clone();
    std::thread::spawn(move || {
        std::thread::sleep(shared.keep_loaded);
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

    fn heard(text: &str, start: f32, end: f32) -> Heard {
        Heard { text: text.into(), start, end }
    }

    fn word(text: &str, start: f64, end: f64) -> Word {
        Word { text: text.into(), start, end }
    }

    /// An engine that says one word a second, named for when it starts in the
    /// window it was handed, and waits to be told to go on when `gate` is set.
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
            Ok((0..samples.len() / SECOND).map(|at| heard(&format!("w{at}"), at as f32 + 0.25, at as f32 + 0.75)).collect())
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
    fn a_word_belongs_to_the_window_its_middle_falls_in() {
        let windows = plan(130 * SECOND);
        let (first, second, last) = (windows[0], windows[1], windows[6]);
        // The first window hears 0-22 s. A word across the edge at 20 s, said
        // 19.8-20.4: its middle is 20.1, so it is the second window's.
        assert_eq!(owned(&first, vec![heard("before", 19.0, 19.6), heard("across", 19.8, 20.4), heard("after", 20.5, 21.0)]), [word("before", 19.0, 19.6)]);
        // The second hears 18-42 s, so the same word is 1.8-2.4 s into it.
        assert_eq!(
            owned(&second, vec![heard("before", 1.0, 1.6), heard("across", 1.8, 2.4), heard("after", 2.5, 3.0)]),
            [word("across", 19.8, 20.4), word("after", 20.5, 21.0)]
        );
        // The last window keeps what runs past its end: nobody comes after it.
        // It owns 120-130 s and hears from 118 s.
        assert_eq!(owned(&last, vec![heard("end", 11.9, 12.4)]), [word("end", 129.9, 130.4)]);
        assert!(!second.last && owned(&second, vec![heard("late", 23.9, 24.4)]).is_empty());
    }

    #[test]
    fn fillers_are_kept_and_only_a_word_with_no_text_is_dropped() {
        let window = plan(10 * SECOND)[0];
        let words = owned(&window, vec![heard("Um,", 0.08, 0.4), heard("", 0.4, 0.5), heard("  ", 0.5, 0.6), heard("uh", 0.64, 0.96), heard("so", 1.2, 1.1), heard("yeah.", -0.1, 0.2)]);
        assert_eq!(words, [word("Um,", 0.08, 0.4), word("uh", 0.64, 0.96), word("so", 1.2, 1.2), word("yeah.", 0.0, 0.2)]);
        // Times are whole milliseconds, whatever a 32-bit float made of them.
        assert_eq!(owned(&window, vec![heard("a", 0.48, 0.56)]), [word("a", 0.48, 0.56)]);
        assert_eq!(serde_json::to_value(&words[0]).unwrap(), serde_json::json!({ "text": "Um,", "start": 0.08, "end": 0.4 }));
    }

    #[test]
    fn a_piece_is_heard_window_by_window_and_its_words_come_back_once_each() {
        let registry = Registry::keeping(KEEP_LOADED);
        let loads = Arc::new(AtomicU64::new(0));
        let id = registry.start("tiny (tests)", Path::new("/models/tiny"), || Ok(vec![0.0; 125 * SECOND]), clock(&loads)).unwrap();
        let view = wait_for(&registry, &id);
        assert_eq!((view.state, view.done, view.total, view.model, view.error), ("done", 7, 7, Some("tiny (tests)"), None));
        let words = view.words.unwrap();
        // One word a second for 125 seconds, each once, in order, timed on the piece.
        assert_eq!(words.len(), 125);
        assert!(words.windows(2).all(|pair| pair[0].start < pair[1].start));
        assert_eq!(words[0], word("w0", 0.25, 0.75));
        // The fourth window starts at 58 s, so its third word is the piece's 60th second.
        assert_eq!(words[60], word("w2", 60.25, 60.75));
        assert_eq!(words[124], word("w6", 124.25, 124.75));

        // The model stayed in memory: the next piece does not load it again.
        assert!(registry.loaded());
        let again = registry.start("tiny (tests)", Path::new("/models/tiny"), || Ok(vec![0.0; SECOND]), clock(&loads)).unwrap();
        assert_eq!(wait_for(&registry, &again).state, "done");
        assert_eq!(loads.load(Ordering::SeqCst), 1);
        // Another model's folder is another model.
        let other = registry.start("tiny (tests)", Path::new("/models/other"), || Ok(vec![0.0; SECOND]), clock(&loads)).unwrap();
        assert_eq!(wait_for(&registry, &other).state, "done");
        assert_eq!(loads.load(Ordering::SeqCst), 2);
        registry.unload();
        assert!(!registry.loaded());
    }

    #[test]
    fn a_voice_with_nothing_in_it_is_done_with_no_words() {
        let registry = Registry::keeping(KEEP_LOADED);
        let loads = Arc::new(AtomicU64::new(0));
        let id = registry.start("tiny (tests)", Path::new("/models/tiny"), || Ok(Vec::new()), clock(&loads)).unwrap();
        let view = wait_for(&registry, &id);
        assert_eq!((view.state, view.done, view.total, view.words), ("done", 0, 0, Some(Vec::new())));
        // Nothing to hear was no reason to load the model.
        assert_eq!(loads.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn one_piece_at_a_time_and_a_stopped_one_ends_before_its_next_window() {
        let registry = Registry::keeping(KEEP_LOADED);
        let (go, gate) = mpsc::channel();
        let loads = Arc::new(AtomicU64::new(0));
        let gated = move |_: &Path| Ok(Box::new(Clock { gate: Some(gate), fail: false }) as Box<dyn Engine>);
        let id = registry.start("tiny (tests)", Path::new("/models/tiny"), || Ok(vec![0.0; 125 * SECOND]), gated).unwrap();
        assert!(registry.busy());
        assert_eq!(registry.start("tiny (tests)", Path::new("/models/tiny"), || Ok(Vec::new()), clock(&loads)).unwrap_err(), Code::Busy);
        let running = registry.view(&id);
        assert_eq!((running.state, running.words, running.error), ("running", None, None));

        go.send(()).unwrap();
        while registry.view(&id).done < 1 {
            std::thread::sleep(Duration::from_millis(2));
        }
        assert!(registry.cancel(&id));
        // The window being heard is let finish; the one after is never started.
        go.send(()).unwrap();
        let view = wait_for(&registry, &id);
        assert_eq!((view.state, view.words, view.error), ("cancelled", None, Some("cancelled")));
        assert!(view.done < view.total);
        assert!(!registry.cancel(&id));
        assert!(!registry.busy());
        // Stopping did not cost the loaded model.
        assert!(registry.loaded());
    }

    #[test]
    fn a_piece_that_cannot_be_heard_says_so_and_frees_the_way_for_the_next() {
        let registry = Registry::keeping(KEEP_LOADED);
        let loads = Arc::new(AtomicU64::new(0));
        let no_voice = registry.start("tiny (tests)", Path::new("/models/tiny"), || Err(Code::SpeechFailed), clock(&loads)).unwrap();
        let view = wait_for(&registry, &no_voice);
        assert_eq!((view.state, view.words, view.error), ("failed", None, Some("speech_failed")));
        assert_eq!(loads.load(Ordering::SeqCst), 0);

        let no_model = registry.start("tiny (tests)", Path::new("/models/tiny"), || Ok(vec![0.0; SECOND]), |_| Err(Code::NotReady)).unwrap();
        assert_eq!(wait_for(&registry, &no_model).error, Some("not_ready"));

        let failing = |_: &Path| Ok(Box::new(Clock { gate: None, fail: true }) as Box<dyn Engine>);
        let fails = registry.start("tiny (tests)", Path::new("/models/tiny"), || Ok(vec![0.0; SECOND]), failing).unwrap();
        assert_eq!(wait_for(&registry, &fails).error, Some("speech_failed"));

        struct Panics;
        impl Engine for Panics {
            fn transcribe(&mut self, _: &[f32]) -> Result<Vec<Heard>, Code> {
                panic!("a model that fell over (this panic is the test)");
            }
        }
        let falls = registry.start("tiny (tests)", Path::new("/models/falls"), || Ok(vec![0.0; SECOND]), |_| Ok(Box::new(Panics) as Box<dyn Engine>)).unwrap();
        assert_eq!(wait_for(&registry, &falls).error, Some("speech_failed"));
        assert!(!registry.busy());

        assert_eq!(registry.view("never-started").state, "unknown");
        assert!(!registry.cancel("never-started"));
    }

    #[test]
    fn a_loaded_model_is_let_go_when_no_piece_follows() {
        let registry = Registry::keeping(Duration::from_millis(400));
        let loads = Arc::new(AtomicU64::new(0));
        let hear_one = || {
            let id = registry.start("tiny (tests)", Path::new("/models/tiny"), || Ok(vec![0.0; SECOND]), clock(&loads)).unwrap();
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
        let registry = Registry::keeping(KEEP_LOADED);
        let loads = Arc::new(AtomicU64::new(0));
        let ids: Vec<String> = (0..MAX_FINISHED + 3)
            .map(|_| {
                let id = registry.start("tiny (tests)", Path::new("/models/tiny"), || Ok(Vec::new()), clock(&loads)).unwrap();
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
}
