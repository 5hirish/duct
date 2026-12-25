//! The helper's jobs: started, followed, stopped.
//!
//! A job is one run of the helper. Its stdout is one JSON object per line
//! (`engine/helper.mjs`), read on a thread of its own into a record the page
//! asks about. Nothing here reads the plan: it goes to the helper's stdin as
//! it came, and the helper is the one that checks it.
//!
//! What comes back is passed on with one change: the folder's own path is
//! taken out of every string. The page knows a folder by its grant and its
//! name (`folders::folder_grants` lists no paths), and an ffmpeg error that
//! quoted `/Users/someone/Movies/...` would tell it the rest.

use std::collections::{HashMap, VecDeque};
use std::io::{BufRead, BufReader, Write};
use std::path::Path;
use std::process::{Child, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use serde_json::{json, Value};

use super::helper::{self, Found};

/// The jobs a page may start. `version` is the shell's own question.
pub const JOBS: [&str; 9] = ["probe", "thumbnail", "stills", "audio", "listen", "transcribe", "cut", "render", "upload"];
/// A render uses every core; two at once only make both slower.
const MAX_RUNNING: usize = 2;
/// A look at a folder's recordings: a second or two, started by opening a page
/// and never by a click. It is counted on its own, one at a time, so it can
/// neither wait behind a render nor be the reason one will not start. An agent
/// looking at moments of one video is the same size of work.
const GLANCES: [&str; 2] = ["thumbnail", "stills"];
/// Finished jobs kept so a page that asks late still gets its answer.
const MAX_FINISHED: usize = 32;
/// An hour's transcript with its cut list is about half a megabyte; a plan is far less.
const MAX_REQUEST_BYTES: usize = 4 << 20;
const MAX_LOG_LINES: usize = 40;
const MAX_LOG_CHARS: usize = 500;
/// How long a stopped job gets to end by itself before it is ended for it.
const GRACE: Duration = Duration::from_secs(3);
/// What stands in for the folder's path in anything the page is shown.
const FOLDER: &str = "<folder>";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum State {
    Running,
    Done,
    Error,
    Cancelled,
}

impl State {
    fn as_str(self) -> &'static str {
        match self {
            State::Running => "running",
            State::Done => "done",
            State::Error => "error",
            State::Cancelled => "cancelled",
        }
    }
}

struct Job {
    kind: String,
    state: State,
    /// The helper's process id, which is also its process group's.
    pid: u32,
    /// False once the helper has ended. A process id is handed out again after
    /// that, so nothing is signalled unless this is true, read under the lock.
    alive: bool,
    /// The folder's path as the helper was given it, to take out of its answers.
    root: String,
    progress: Value,
    log: VecDeque<String>,
    /// The `result` of a job that worked, or the `code`, `where` and `message` of one that did not.
    outcome: Value,
    /// Order of starting, to know which finished job is the oldest.
    serial: u64,
}

type Shared = Arc<Mutex<Job>>;

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|p| p.into_inner())
}

pub struct Registry {
    jobs: OnceLock<Mutex<HashMap<String, Shared>>>,
    started: AtomicU64,
}

pub static REGISTRY: Registry = Registry::new();

impl Registry {
    pub const fn new() -> Self {
        Registry { jobs: OnceLock::new(), started: AtomicU64::new(0) }
    }

    fn jobs(&self) -> &Mutex<HashMap<String, Shared>> {
        self.jobs.get_or_init(|| Mutex::new(HashMap::new()))
    }

    /// Start one job in `root`. `Err` is the code the page is told:
    /// `bad_request`, `too_large`, `busy` or `failed`.
    pub fn start(&self, found: &Found, root: &Path, kind: &str, request: &Value) -> Result<String, &'static str> {
        if !JOBS.contains(&kind) {
            return Err("bad_request");
        }
        let body = serde_json::to_vec(request).map_err(|_| "bad_request")?;
        if body.len() > MAX_REQUEST_BYTES {
            return Err("too_large");
        }
        let mut jobs = lock(self.jobs());
        let glance = GLANCES.contains(&kind);
        let running = jobs.values().map(|j| lock(j)).filter(|j| j.state == State::Running && GLANCES.contains(&j.kind.as_str()) == glance).count();
        if running >= if glance { 1 } else { MAX_RUNNING } {
            return Err("busy");
        }

        let mut command = helper::command(found);
        // The folder goes after `--root` as its own argument, so no folder name can be read as a flag.
        command.arg(kind).arg("--root").arg(root);
        command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
        // A group of its own, so stopping the job stops the ffmpeg the helper started as well.
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            command.process_group(0);
        }
        let id = new_id()?;
        let child = command.spawn().map_err(|_| "failed")?;
        let job = Arc::new(Mutex::new(Job {
            kind: kind.to_string(),
            state: State::Running,
            pid: child.id(),
            alive: true,
            root: root.to_string_lossy().into_owned(),
            progress: Value::Null,
            log: VecDeque::new(),
            outcome: Value::Null,
            serial: self.started.fetch_add(1, Ordering::Relaxed),
        }));
        jobs.insert(id.clone(), job.clone());
        forget_old(&mut jobs);
        drop(jobs);
        std::thread::spawn(move || follow(child, body, &job));
        Ok(id)
    }

    pub fn view(&self, id: &str) -> Value {
        let Some(job) = lock(self.jobs()).get(id).cloned() else {
            return json!({ "state": "unknown" });
        };
        let job = lock(&job);
        let mut view = json!({
            "state": job.state.as_str(),
            "job": job.kind,
            "progress": job.progress,
            "log": job.log.iter().collect::<Vec<_>>(),
        });
        match job.state {
            State::Done => view["result"] = job.outcome.clone(),
            State::Error => {
                for key in ["code", "where", "message"] {
                    view[key] = job.outcome.get(key).cloned().unwrap_or(Value::Null);
                }
            }
            State::Running | State::Cancelled => {}
        }
        view
    }

    /// Stop a running job. The record says `cancelled` at once; the helper and
    /// its ffmpeg are asked to end, and ended if they have not after `GRACE`.
    pub fn cancel(&self, id: &str) -> bool {
        let Some(shared) = lock(self.jobs()).get(id).cloned() else {
            return false;
        };
        {
            let mut job = lock(&shared);
            if job.state != State::Running {
                return false;
            }
            job.state = State::Cancelled;
            if job.alive {
                stop_group(job.pid, false);
            }
        }
        std::thread::spawn(move || {
            std::thread::sleep(GRACE);
            let job = lock(&shared);
            if job.alive {
                stop_group(job.pid, true);
            }
        });
        true
    }

    pub fn cancel_all(&self) {
        let ids: Vec<String> = lock(self.jobs()).keys().cloned().collect();
        for id in ids {
            self.cancel(&id);
        }
    }
}

/// Hand the helper its request, read its lines until it ends, then settle the record.
fn follow(mut child: Child, body: Vec<u8>, job: &Shared) {
    // The helper reads all of stdin before it writes a line, so writing first
    // cannot wait on a pipe nobody empties. It is done here and not in `start`
    // so a helper slow to wake holds up this thread and no one else.
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(&body);
    }
    if let Some(stdout) = child.stdout.take() {
        for line in BufReader::new(stdout).lines() {
            let Ok(line) = line else { break };
            if let Ok(event) = serde_json::from_str::<Value>(&line) {
                record(&mut lock(job), event);
            }
        }
    }
    {
        let mut job = lock(job);
        // A helper that stopped talking without a last word (killed, crashed,
        // out of disk) did not work. If it is somehow still there, it goes now.
        if job.state == State::Running {
            job.state = State::Error;
            job.outcome = json!({ "code": "failed", "where": null, "message": "the helper stopped without an answer" });
            stop_group(job.pid, true);
        }
        // Before the wait below, which is what frees the process id for reuse.
        job.alive = false;
    }
    let _ = child.wait();
}

/// `value` with the folder's path taken out of every string in it.
fn without_root(value: &mut Value, root: &str) {
    match value {
        Value::String(text) if text.contains(root) => *text = text.replace(root, FOLDER),
        Value::Array(items) => items.iter_mut().for_each(|item| without_root(item, root)),
        Value::Object(map) => map.values_mut().for_each(|item| without_root(item, root)),
        _ => {}
    }
}

/// One line from the helper, written into the record. A cancelled job's late
/// lines change nothing: the person already stopped it.
fn record(job: &mut Job, mut event: Value) {
    if job.state != State::Running {
        return;
    }
    if !job.root.is_empty() {
        without_root(&mut event, &job.root);
    }
    match event.get("event").and_then(Value::as_str) {
        Some("progress") => {
            job.progress = json!({ "stage": event.get("stage"), "done": event.get("done"), "total": event.get("total") });
        }
        Some("log") => {
            if let Some(message) = event.get("message").and_then(Value::as_str) {
                if job.log.len() == MAX_LOG_LINES {
                    job.log.pop_front();
                }
                job.log.push_back(message.chars().take(MAX_LOG_CHARS).collect());
            }
        }
        Some("done") => {
            job.state = State::Done;
            job.outcome = event.get("result").cloned().unwrap_or(Value::Null);
        }
        Some("error") => {
            job.state = State::Error;
            job.outcome = event;
        }
        _ => {}
    }
}

fn forget_old(jobs: &mut HashMap<String, Shared>) {
    let mut finished: Vec<(u64, String)> = jobs
        .iter()
        .filter_map(|(id, job)| {
            let job = lock(job);
            (job.state != State::Running).then(|| (job.serial, id.clone()))
        })
        .collect();
    if finished.len() <= MAX_FINISHED {
        return;
    }
    finished.sort();
    for (_, id) in finished.iter().take(finished.len() - MAX_FINISHED) {
        jobs.remove(id);
    }
}

fn new_id() -> Result<String, &'static str> {
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).map_err(|_| "failed")?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

/// End the helper and everything it started: asked first (ffmpeg closes its
/// file), told when `now`. The caller holds the job's lock and has seen `alive`.
#[cfg(unix)]
fn stop_group(pid: u32, now: bool) {
    // The helper was started as the leader of its own group, so its id names the group.
    // SAFETY: `killpg` takes two integers and touches no memory of ours.
    unsafe {
        libc::killpg(pid as libc::pid_t, if now { libc::SIGKILL } else { libc::SIGTERM });
    }
}

/// Windows has no polite stop for a program without a window, so both are the same.
#[cfg(windows)]
fn stop_group(pid: u32, _now: bool) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    // /T takes the tree: the helper and the ffmpeg under it.
    let _ = std::process::Command::new("taskkill")
        .args(["/PID", &pid.to_string(), "/T", "/F"])
        .creation_flags(CREATE_NO_WINDOW)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::process::Command;
    use std::time::{Duration, Instant};

    /// A stand-in helper: a shell script that speaks the helper's lines.
    ///
    /// Written by a shell, never by this process. Tests run side by side and
    /// each starts programs. A file this process has open for writing at the
    /// moment another test starts one is open in that new process too, until
    /// it becomes its own program, and Linux refuses to run a file anyone has
    /// open for writing ("text file busy"). Starting the script in that
    /// moment failed a test on CI once (24 Dec 2026, #933). A file only a
    /// shell ever had open is closed for good once the shell has ended.
    fn fake(dir: &Path, script: &str) -> Found {
        use std::io::Write;
        let file = dir.join("helper.sh");
        let mut shell = Command::new("/bin/sh").arg("-c").arg(r#"cat > "$0" && chmod 755 "$0""#).arg(&file).stdin(Stdio::piped()).spawn().unwrap();
        shell.stdin.take().unwrap().write_all(format!("#!/bin/sh\n{script}\n").as_bytes()).unwrap();
        assert!(shell.wait().unwrap().success(), "the stand-in helper was written");
        Found { helper: file, ffmpeg: None, ffprobe: None }
    }

    fn settle(registry: &Registry, id: &str) -> Value {
        let until = Instant::now() + Duration::from_secs(10);
        loop {
            let view = registry.view(id);
            if view["state"] != "running" || Instant::now() > until {
                return view;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    #[test]
    fn a_job_gets_its_name_its_folder_and_its_plan_and_its_answer_comes_back() {
        let dir = tempfile::tempdir().unwrap();
        let root = tempfile::tempdir().unwrap();
        let root = root.path().canonicalize().unwrap();
        let given = dir.path().join("given");
        // Echo what the helper was given, so the test sees exactly what reached it.
        let found = fake(
            dir.path(),
            &format!(
                r#"plan=$(cat)
printf '%s' "$3" > '{}'
echo '{{"event":"progress","stage":"video","done":30,"total":60}}'
echo '{{"event":"log","message":"batch 1"}}'
printf '{{"event":"done","result":{{"job":"%s","flag":"%s","plan":%s}}}}\n' "$1" "$2" "$plan""#,
                given.display()
            ),
        );
        let registry = Registry::new();
        let id = registry.start(&found, &root, "render", &json!({ "out": "final.mp4" })).unwrap();
        let view = settle(&registry, &id);
        assert_eq!(view["state"], "done");
        assert_eq!(view["job"], "render");
        assert_eq!(view["progress"], json!({ "stage": "video", "done": 30, "total": 60 }));
        assert_eq!(view["log"], json!(["batch 1"]));
        assert_eq!(view["result"], json!({ "job": "render", "flag": "--root", "plan": { "out": "final.mp4" } }));
        assert_eq!(std::fs::read_to_string(&given).unwrap(), root.to_str().unwrap());
    }

    #[test]
    fn the_folders_own_path_never_reaches_the_page() {
        let dir = tempfile::tempdir().unwrap();
        let root = tempfile::tempdir().unwrap();
        let root = root.path().canonicalize().unwrap();
        // What ffmpeg does when it fails: it names the file, by its whole path.
        let found = fake(
            dir.path(),
            r#"cat >/dev/null
printf '{"event":"log","message":"reading %s/raw/take.mp4"}\n' "$3"
printf '{"event":"error","code":"failed","where":null,"message":"%s/raw/take.mp4: Invalid data","files":["%s/a.mp4"]}\n' "$3" "$3"
exit 1"#,
        );
        let registry = Registry::new();
        let view = settle(&registry, &registry.start(&found, &root, "probe", &json!({})).unwrap());
        assert_eq!(view["state"], "error");
        assert_eq!(view["message"], "<folder>/raw/take.mp4: Invalid data");
        assert_eq!(view["log"], json!(["reading <folder>/raw/take.mp4"]));
        assert!(!view.to_string().contains(root.to_str().unwrap()), "{view}");
    }

    #[test]
    fn a_refused_plan_and_a_helper_that_dies_are_both_errors_the_page_can_show() {
        let dir = tempfile::tempdir().unwrap();
        let root = tempfile::tempdir().unwrap();
        let registry = Registry::new();
        let refusing = fake(dir.path(), r#"cat >/dev/null; echo '{"event":"error","code":"refused","where":"edit.voiceFilters","message":"no"}'; exit 1"#);
        let view = settle(&registry, &registry.start(&refusing, root.path(), "render", &json!({})).unwrap());
        assert_eq!((view["state"].as_str(), view["code"].as_str(), view["where"].as_str()), (Some("error"), Some("refused"), Some("edit.voiceFilters")));

        let dying = fake(dir.path(), "cat >/dev/null; echo 'not json'; exit 3");
        let view = settle(&registry, &registry.start(&dying, root.path(), "probe", &json!({})).unwrap());
        assert_eq!((view["state"].as_str(), view["code"].as_str()), (Some("error"), Some("failed")));
        assert_eq!(registry.view("nobody-started-this")["state"], "unknown");
    }

    #[test]
    fn only_the_helpers_jobs_start_and_never_more_than_two_at_once() {
        let dir = tempfile::tempdir().unwrap();
        let root = tempfile::tempdir().unwrap();
        let registry = Registry::new();
        let slow = fake(dir.path(), "cat >/dev/null; sleep 30");
        for job in ["version", "shell", "--root", ""] {
            assert_eq!(registry.start(&slow, root.path(), job, &json!({})).unwrap_err(), "bad_request");
        }
        let big = json!({ "note": "x".repeat(MAX_REQUEST_BYTES) });
        assert_eq!(registry.start(&slow, root.path(), "render", &big).unwrap_err(), "too_large");
        let first = registry.start(&slow, root.path(), "render", &json!({})).unwrap();
        let second = registry.start(&slow, root.path(), "audio", &json!({})).unwrap();
        assert_eq!(registry.start(&slow, root.path(), "probe", &json!({})).unwrap_err(), "busy");
        // A glance at the folder is not one of the two, and there is one of those at a time.
        let glance = registry.start(&slow, root.path(), "thumbnail", &json!({})).unwrap();
        assert_eq!(registry.start(&slow, root.path(), "thumbnail", &json!({})).unwrap_err(), "busy");
        assert!(registry.cancel(&first));
        assert!(registry.start(&slow, root.path(), "probe", &json!({})).is_ok());
        assert_eq!(registry.start(&slow, root.path(), "render", &json!({})).unwrap_err(), "busy", "a glance frees no slot for a render");
        assert!(registry.cancel(&glance));
        assert!(registry.start(&slow, root.path(), "thumbnail", &json!({})).is_ok());
        registry.cancel_all();
        assert_eq!(registry.view(&second)["state"], "cancelled");
    }

    /// The whole path with nothing faked: the compiled engine, a real ffmpeg, a
    /// real clip. Not in the default run because it needs the 110 MB helper
    /// built first; `engine/test/compiled.test.js` covers the helper alone.
    #[test]
    #[ignore = "needs a built helper: npm --prefix engine run build, then cargo test --lib -- --ignored"]
    fn the_real_helper_probes_renders_and_stops_through_the_shell() {
        let found = helper::locate().expect("a helper built into engine/dist, or named by DUCT_ENGINE_BIN");
        let info = helper::version(&found).unwrap();
        assert!(info.ffmpeg && info.jobs.iter().any(|j| j == "render"));
        let root = tempfile::tempdir().unwrap();
        let root = root.path().canonicalize().unwrap();
        std::fs::create_dir(root.join("raw")).unwrap();
        let clip = |name: &str, seconds: u32| {
            let made = std::process::Command::new(found.ffmpeg.as_ref().unwrap())
                .args(["-loglevel", "error", "-f", "lavfi", "-i", &format!("testsrc2=d={seconds}:s=640x360:r=30"), "-f", "lavfi", "-i"])
                .args([&format!("sine=f=440:d={seconds}"), "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac"])
                .arg(root.join("raw").join(name))
                .status()
                .unwrap();
            assert!(made.success());
        };
        clip("screen.mp4", 4);
        let registry = Registry::new();

        let view = settle(&registry, &registry.start(&found, &root, "probe", &json!({ "path": "raw/screen.mp4" })).unwrap());
        assert_eq!((view["state"].as_str(), view["result"]["width"].as_u64(), view["result"]["audioStreams"].as_u64()), (Some("done"), Some(640), Some(1)), "{view}");

        // A cut list goes in with its transcript and comes back as the ranges that are kept.
        let words: Vec<Value> = (0..4).map(|i| json!({ "text": format!("w{i}"), "startMs": i * 1000, "endMs": i * 1000 + 500 })).collect();
        let spec = json!({ "cuts": [{ "words": [1, 1], "text": "w1", "why": "retake" }] });
        let view = settle(&registry, &registry.start(&found, &root, "cut", &json!({ "path": "raw/screen.mp4", "captions": words, "spec": spec })).unwrap());
        assert_eq!((view["state"].as_str(), view["result"]["removed"].clone()), (Some("done"), json!([[1, "retake"]])), "{view}");
        assert!(view["result"]["ranges"].as_array().is_some_and(|r| !r.is_empty()));

        let edit = |file: &str, end: u32| json!({ "fps": 30, "sources": { "a": { "path": file } }, "ranges": [{ "source": "a", "start": 0, "end": end }] });
        let view = settle(&registry, &registry.start(&found, &root, "render", &json!({ "edit": edit("raw/screen.mp4", 3), "out": "out/final.mp4", "encoder": "draft" })).unwrap());
        assert_eq!((view["state"].as_str(), view["result"]["out"].as_str()), (Some("done"), Some("out/final.mp4")), "{view}");
        assert_eq!(view["progress"]["stage"], "join");
        assert!(root.join("out/final.mp4").metadata().unwrap().len() > 10_000);

        // What the helper refuses, the page is told in the helper's own words.
        let mut bad = edit("raw/screen.mp4", 3);
        bad["voiceFilters"] = json!(["volume=2"]);
        let view = settle(&registry, &registry.start(&found, &root, "render", &json!({ "edit": bad, "out": "out/bad.mp4" })).unwrap());
        assert_eq!((view["state"].as_str(), view["code"].as_str()), (Some("error"), Some("refused")), "{view}");
        assert!(!root.join("out/bad.mp4").exists());

        // A long render, stopped while ffmpeg is encoding: no output, and no ffmpeg left behind.
        clip("long.mp4", 240);
        let id = registry.start(&found, &root, "render", &json!({ "edit": edit("raw/long.mp4", 240), "out": "out/long.mp4", "encoder": "x264" })).unwrap();
        let until = Instant::now() + Duration::from_secs(30);
        while registry.view(&id)["progress"].is_null() && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(50));
        }
        std::thread::sleep(Duration::from_millis(1500));
        let group = lock(lock(registry.jobs()).get(&id).unwrap()).pid as libc::pid_t;
        assert!(registry.cancel(&id), "{}", registry.view(&id));
        // Signal 0 to the group asks only whether anything in it is still there.
        let gone = || unsafe { libc::killpg(group, 0) } != 0;
        let until = Instant::now() + GRACE + Duration::from_secs(10);
        while !gone() && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(50));
        }
        assert!(gone(), "the helper or its ffmpeg outlived the job");
        assert_eq!(registry.view(&id)["state"], "cancelled");
        assert!(!root.join("out/long.mp4").exists());
    }

    #[test]
    fn a_helper_that_will_not_stop_when_asked_is_stopped_anyway() {
        let dir = tempfile::tempdir().unwrap();
        let root = tempfile::tempdir().unwrap();
        let mark = dir.path().join("ready");
        let found = fake(dir.path(), &format!("trap '' TERM; cat >/dev/null; : > '{}'; while :; do sleep 1; done", mark.display()));
        let registry = Registry::new();
        let id = registry.start(&found, root.path(), "render", &json!({})).unwrap();
        let until = Instant::now() + Duration::from_secs(10);
        while !mark.exists() && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(20));
        }
        assert!(registry.cancel(&id));
        let alive = || lock(lock(registry.jobs()).get(&id).unwrap()).alive;
        let until = Instant::now() + GRACE + Duration::from_secs(10);
        while alive() && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(50));
        }
        assert!(!alive(), "a helper that ignores the request to stop was left running");
        assert_eq!(registry.view(&id)["state"], "cancelled");
    }

    #[test]
    fn stopping_a_job_ends_what_the_helper_started_too() {
        let dir = tempfile::tempdir().unwrap();
        let root = tempfile::tempdir().unwrap();
        let mark = dir.path().join("child.pid");
        // The helper starts a long child (its ffmpeg) and waits on it, as the real one does.
        let found = fake(dir.path(), &format!("cat >/dev/null; sleep 60 & echo $! > '{}'; wait", mark.display()));
        let registry = Registry::new();
        let id = registry.start(&found, root.path(), "render", &json!({})).unwrap();
        let until = Instant::now() + Duration::from_secs(10);
        while !mark.exists() && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(20));
        }
        std::thread::sleep(Duration::from_millis(50));
        let child: libc::pid_t = std::fs::read_to_string(&mark).unwrap().trim().parse().unwrap();
        assert!(registry.cancel(&id));
        assert_eq!(registry.view(&id)["state"], "cancelled");
        assert!(!registry.cancel(&id), "a job is stopped once");
        // Signal 0 asks only whether the process is still there.
        let gone = || unsafe { libc::kill(child, 0) } != 0;
        let until = Instant::now() + Duration::from_secs(10);
        while !gone() && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(20));
        }
        assert!(gone(), "the helper's child outlived the job");
        // Nothing is signalled once the helper has ended: its process id may be somebody else's by then.
        let until = Instant::now() + Duration::from_secs(10);
        let alive = || lock(lock(registry.jobs()).get(&id).unwrap()).alive;
        while alive() && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(20));
        }
        assert!(!alive());
        assert_eq!(registry.view(&id)["state"], "cancelled", "a stopped job stays stopped once the helper has gone");
    }
}
