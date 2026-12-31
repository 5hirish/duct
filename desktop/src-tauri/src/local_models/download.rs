//! Fetching a model: one at a time, gone on with after a stop, checked before it is used.
//!
//! Each file arrives as `<name>.part`, hashed as it is written. A piece
//! already here is gone on from (an HTTP `Range` request), so a dropped
//! connection or a closed app costs what had not arrived and no more. A file
//! takes its name only when its size and SHA-256 are the manifest's; one that
//! does not match is thrown away, never kept beside the good ones. A file
//! that has its name already is hashed again before the model is marked
//! ready: its name says somebody checked it, not that this app did.
//!
//! A line that drops or a host that is busy is tried again a few times
//! without being asked (`RESUME_AFTER`). A host that answers and will not
//! serve the file is not: asking again changes nothing, and the page is told
//! `unavailable` so nobody is sent to look at their own connection.
//!
//! Redirects are followed only to hosts on a short list, over https: the
//! manifest names where a file starts, and this names how far from there a
//! server may send us.
//!
//! The page asks how far along it is (`status`); nothing is pushed to it.
//!
//! A model may bring another (`manifest::Model::brings`): to the person the
//! two are one set-up, so when the first is whole the second starts by
//! itself, and says it came that way (`chained`) so the page can show one
//! download and not two.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Duration;

use reqwest::StatusCode;
use sha2::{Digest, Sha256};

use super::manifest::{self, File, Model};
use super::{device, store, Code};

/// Where a redirect may lead: these hosts and any name under them. Hugging
/// Face hands a large file to a storage host that differs by region and has
/// changed before (`us.aws.cdn.hf.co` on 2026-12-25; `cdn-lfs.huggingface.co`
/// and `cas-bridge.xethub.hf.co` earlier), so the list is by ending.
const ALLOWED_HOSTS: [&str; 2] = ["huggingface.co", "hf.co"];
/// A file is one hop away, two at most. More is a loop.
const MAX_REDIRECTS: usize = 5;
const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
/// How long nothing may arrive before the connection counts as lost. Not a
/// limit on the whole download, which takes as long as the line needs.
const READ_TIMEOUT: Duration = Duration::from_secs(30);
/// Kept free beyond what the model needs: a disk filled to the last byte
/// breaks the system around it.
pub const ROOM_TO_SPARE: u64 = 1 << 30;
/// How much of a piece is read at once to hash it again.
const HASH_PIECE: usize = 1 << 20;
/// How long `stop` waits for a stopped download to let go of its files.
const LET_GO: Duration = Duration::from_secs(2);
const LET_GO_STEP: Duration = Duration::from_millis(10);
/// How often a file goes on by itself after the line or the host let it down,
/// and how long it waits before each try: a router is back in seconds, and a
/// person watching should see it move again before they press anything. A try
/// that brought something starts the count over, so a line that drops every
/// minute still finishes; one that has brought nothing after the last of
/// these is a failure the person is told about.
const RESUME_AFTER: [Duration; 3] = [Duration::from_secs(1), Duration::from_secs(4), Duration::from_secs(15)];

pub fn allowed(url: &reqwest::Url) -> bool {
    let known = |host: &str| ALLOWED_HOSTS.iter().any(|end| host == *end || host.strip_suffix(end).is_some_and(|rest| rest.ends_with('.')));
    url.scheme() == "https" && url.domain().is_some_and(known)
}

/// Whether the disk has room for what is still to come, with some to spare.
/// A disk that will not say how full it is gets the benefit of the doubt.
pub fn has_room(free: Option<u64>, still_to_come: u64) -> bool {
    free.is_none_or(|free| free >= still_to_come.saturating_add(ROOM_TO_SPARE))
}

fn client() -> Result<reqwest::Client, Code> {
    reqwest::Client::builder()
        .user_agent(concat!("duct-desktop/", env!("CARGO_PKG_VERSION")))
        .https_only(true)
        .connect_timeout(CONNECT_TIMEOUT)
        .read_timeout(READ_TIMEOUT)
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() > MAX_REDIRECTS || !allowed(attempt.url()) {
                attempt.error("a redirect to a host that is not on the list")
            } else {
                attempt.follow()
            }
        }))
        .build()
        // Nothing was asked of anybody yet, so this is not the line's doing.
        .map_err(|_| Code::Failed)
}

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|p| p.into_inner())
}

/// How one try at a file ended, when it did not bring the file.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Ended {
    /// Trying again would end the same way.
    ForGood(Code),
    /// The line or the host may be better in a moment. The code is what the
    /// page is told if it never is.
    ForNow(Code),
}

impl Ended {
    fn code(self) -> Code {
        match self {
            Ended::ForGood(code) | Ended::ForNow(code) => code,
        }
    }
}

/// What a file that could not be made or written says. Only a full disk is
/// `no_space`, because that word tells a person to make room: a folder that
/// may not be written, or a disk that failed, is not cured by deleting things.
fn file_code(error: &std::io::Error) -> Code {
    use std::io::ErrorKind::{QuotaExceeded, StorageFull};
    if matches!(error.kind(), StorageFull | QuotaExceeded) {
        Code::NoSpace
    } else {
        Code::Failed
    }
}

fn cannot_write(error: std::io::Error) -> Ended {
    Ended::ForGood(file_code(&error))
}

/// What an answer that carries none of the file means. `None` for the three
/// that are about the file itself: `200` is all of it, `206` a piece of it,
/// and `416` says the piece asked for is not one the host has.
///
/// A host that is busy (`429`, `5xx`) or lost the request (`408`, `425`) may
/// serve it in a moment. Any other answer is the host's last word: the file
/// was moved or taken down, or it wants a sign-in (`401`, `403`, `404`, `410`,
/// `451`). Both are `unavailable`, since the host did answer.
fn refusal(status: StatusCode) -> Option<Ended> {
    const ASK_AGAIN: [StatusCode; 3] = [StatusCode::REQUEST_TIMEOUT, StatusCode::TOO_EARLY, StatusCode::TOO_MANY_REQUESTS];
    match status {
        StatusCode::OK | StatusCode::PARTIAL_CONTENT | StatusCode::RANGE_NOT_SATISFIABLE => None,
        busy if busy.is_server_error() || ASK_AGAIN.contains(&busy) => Some(Ended::ForNow(Code::Unavailable)),
        _ => Some(Ended::ForGood(Code::Unavailable)),
    }
}

/// Where the bytes of a `206` begin: the first number in
/// `Content-Range: bytes 12-46/47`.
fn begins_at(content_range: &str) -> Option<u64> {
    content_range.trim().strip_prefix("bytes")?.split_once('-')?.0.trim().parse().ok()
}

/// Ask for a file from byte `from` on. `Ok` is an answer about the file
/// (`refusal` says which those are).
async fn ask(client: &reqwest::Client, url: &str, from: u64) -> Result<reqwest::Response, Ended> {
    let mut request = client.get(url);
    if from > 0 {
        request = request.header(reqwest::header::RANGE, format!("bytes={from}-"));
    }
    let response = request.send().await.map_err(|error| {
        // Sent somewhere this app does not follow, or to an address that is
        // not one: the host's doing, and the same the next time. Everything
        // else is the line: no answer, or one that stopped half-way.
        if error.is_redirect() || error.is_builder() {
            Ended::ForGood(Code::Unavailable)
        } else {
            Ended::ForNow(Code::Offline)
        }
    })?;
    match refusal(response.status()) {
        Some(ended) => Err(ended),
        None => Ok(response),
    }
}

/// Wait before a file is tried again, off the async threads. Stopping the
/// download drops this wait with the rest of its task.
async fn pause(wait: Duration) {
    let _ = tauri::async_runtime::spawn_blocking(move || std::thread::sleep(wait)).await;
}

/// Where a model stands, as the page is told.
#[derive(Debug, PartialEq)]
pub struct Status {
    pub state: &'static str,
    pub done_bytes: u64,
    pub error: Option<Code>,
}

/// Held by a download for as long as it may write. Let go when its task ends
/// or is dropped, so a new download never writes a piece an old one still holds.
struct Writing(Arc<AtomicBool>);

impl Drop for Writing {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

struct Active {
    id: &'static str,
    done: Arc<AtomicU64>,
    task: tauri::async_runtime::JoinHandle<()>,
    /// Which start this is, so a download that was stopped cannot settle the one after it.
    serial: u64,
    /// Started by the model before it, not by a press of its own.
    chained: bool,
}

#[derive(Default)]
struct Inner {
    active: Option<Active>,
    /// Why each model's last download ended, when it did not finish.
    failed: HashMap<&'static str, Code>,
    started: u64,
}

#[derive(Default)]
pub struct Downloads {
    inner: Mutex<Inner>,
    writing: Arc<AtomicBool>,
    /// Held while a download is started and while a model is removed, so the
    /// two happen one after the other (`stop_and`).
    starting: Mutex<()>,
}

pub static DOWNLOADS: LazyLock<Arc<Downloads>> = LazyLock::new(Default::default);

impl Downloads {
    /// Read from the disk each time, so a model removed by hand reads as
    /// absent and one finished by an earlier run of the app as ready.
    pub fn status(&self, root: &Path, model: &Model) -> Status {
        let inner = lock(&self.inner);
        if let Some(active) = inner.active.as_ref().filter(|active| active.id == model.id) {
            return Status { state: "downloading", done_bytes: active.done.load(Ordering::Relaxed), error: None };
        }
        let folder = store::folder(root, model);
        if store::is_ready(&folder, model) {
            return Status { state: "ready", done_bytes: model.bytes(), error: None };
        }
        let done_bytes = store::bytes_here(&folder, model);
        match inner.failed.get(model.id) {
            Some(code) => Status { state: "failed", done_bytes, error: Some(*code) },
            None => Status { state: "absent", done_bytes, error: None },
        }
    }

    /// Start fetching a model, or go on with one that was stopped. Asking
    /// again while it runs, or once it is here, changes nothing. A model that
    /// brings another starts that one when its own last file has matched.
    pub fn start(self: &Arc<Self>, root: &Path, model: &'static Model) -> Result<(), Code> {
        self.begin(root, model, false)
    }

    fn begin(self: &Arc<Self>, root: &Path, model: &'static Model, chained: bool) -> Result<(), Code> {
        let free = device::free_bytes(&store::folder(root, model));
        let (this, root_then) = (self.clone(), root.to_path_buf());
        let then = move || {
            let Some(next) = model.brings.and_then(manifest::find) else { return };
            // Nobody pressed anything for this one, so nobody is answered:
            // why it could not start is kept for whoever asks next.
            if let Err(code) = this.begin(&root_then, next, true) {
                lock(&this.inner).failed.insert(next.id, code);
            }
        };
        self.start_then(root, model, client()?, |file| model.url(file), free, &RESUME_AFTER, chained, then)
    }

    /// Whether this model is arriving because the one before it finished.
    pub fn chained(&self, id: &str) -> bool {
        lock(&self.inner).active.as_ref().is_some_and(|active| active.id == id && active.chained)
    }

    #[cfg(test)]
    fn start_with(
        self: &Arc<Self>,
        root: &Path,
        model: &'static Model,
        client: reqwest::Client,
        url: impl Fn(&File) -> String + Send + Sync + 'static,
        free: Option<u64>,
        resume_after: &'static [Duration],
    ) -> Result<(), Code> {
        self.start_then(root, model, client, url, free, resume_after, false, || {})
    }

    /// `then` runs once, after every file matched and this download has let
    /// go of the folder: never after a stop or a failure, and never for a
    /// model that was whole already.
    #[allow(clippy::too_many_arguments)]
    fn start_then(
        self: &Arc<Self>,
        root: &Path,
        model: &'static Model,
        client: reqwest::Client,
        url: impl Fn(&File) -> String + Send + Sync + 'static,
        free: Option<u64>,
        resume_after: &'static [Duration],
        chained: bool,
        then: impl FnOnce() + Send + 'static,
    ) -> Result<(), Code> {
        let _one_at_a_time = lock(&self.starting);
        let mut inner = lock(&self.inner);
        match &inner.active {
            Some(active) if active.id == model.id => return Ok(()),
            Some(_) => return Err(Code::Busy),
            None => {}
        }
        let folder = store::folder(root, model);
        if store::is_ready(&folder, model) {
            return Ok(());
        }
        let here = store::bytes_here(&folder, model);
        if !has_room(free, model.bytes() - here) {
            return Err(Code::NoSpace);
        }
        // A download stopped a moment ago may not have let go yet.
        if self.writing.swap(true, Ordering::SeqCst) {
            return Err(Code::Busy);
        }
        let writing = Writing(self.writing.clone());
        inner.failed.remove(model.id);
        inner.started += 1;
        let serial = inner.started;
        let done = Arc::new(AtomicU64::new(here));
        let (this, root, counted) = (self.clone(), root.to_path_buf(), done.clone());
        let task = tauri::async_runtime::spawn(async move {
            let outcome = fetch_all(&client, model, &url, &root, &counted, resume_after).await;
            let whole = outcome.is_ok();
            this.settle(serial, model.id, outcome);
            // Let go first: what `then` starts writes too.
            drop(writing);
            if whole {
                then();
            }
        });
        inner.active = Some(Active { id: model.id, done, task, serial, chained });
        Ok(())
    }

    fn settle(&self, serial: u64, id: &'static str, outcome: Result<(), Code>) {
        let mut inner = lock(&self.inner);
        if inner.active.as_ref().is_some_and(|active| active.serial == serial) {
            inner.active = None;
            if let Err(code) = outcome {
                inner.failed.insert(id, code);
            }
        }
    }

    /// Stop a download. What arrived stays, so the next start goes on from
    /// it. True when there was one to stop.
    pub fn cancel(&self, id: &str) -> bool {
        let mut inner = lock(&self.inner);
        if inner.active.as_ref().is_none_or(|active| active.id != id) {
            return false;
        }
        if let Some(active) = inner.active.take() {
            active.task.abort();
        }
        true
    }

    /// Stop this model's download and wait until it has let go of its files,
    /// so they can be removed. False when it has not after `LET_GO`.
    pub fn stop(&self, id: &str) -> bool {
        self.cancel(id);
        let deadline = std::time::Instant::now() + LET_GO;
        loop {
            // A download still running is another model's: only one writes at
            // a time, so this model's files are nobody's.
            if lock(&self.inner).active.is_some() || !self.writing.load(Ordering::SeqCst) {
                return true;
            }
            if std::time::Instant::now() >= deadline {
                return false;
            }
            std::thread::sleep(LET_GO_STEP);
        }
    }

    /// Stop this model's download and then do `then` to its files, with no
    /// download able to start until both are done. Without that, one started
    /// between the two (a second window, a page that asks twice) would write
    /// into a folder that is being deleted under it. False when the download
    /// has not let go, and `then` is not run, or when `then` says false.
    pub fn stop_and(&self, id: &str, then: impl FnOnce() -> bool) -> bool {
        let _no_start = lock(&self.starting);
        self.stop(id) && then()
    }

    /// Forget why a model's last download failed: it was removed, so it is absent.
    pub fn forget(&self, id: &str) {
        lock(&self.inner).failed.remove(id);
    }
}

/// Every file the model still lacks, then the mark that makes it one.
async fn fetch_all(
    client: &reqwest::Client,
    model: &Model,
    url: &(impl Fn(&File) -> String + Sync),
    root: &Path,
    done: &AtomicU64,
    resume_after: &[Duration],
) -> Result<(), Code> {
    let folder = store::folder(root, model);
    std::fs::create_dir_all(&folder).map_err(|error| file_code(&error))?;
    for file in model.files {
        // A file that has its name was checked by whoever gave it the name.
        // That was an earlier run of this app, or it was not: the mark below
        // is this run's word, so this run reads it. One that is not the
        // manifest's goes, and is fetched like any that is missing. If it
        // will not go, the model is not marked.
        if store::arrived(&folder, file) && !is_the_file(&folder, file).await {
            std::fs::remove_file(folder.join(file.name)).map_err(|error| file_code(&error))?;
            done.fetch_sub(file.bytes, Ordering::Relaxed);
        }
        if !store::arrived(&folder, file) {
            fetch_patiently(client, &url(file), &folder, file, done, resume_after).await?;
        }
    }
    store::mark_ready(&folder, model).map_err(|error| file_code(&error))?;
    store::forget_other_revisions(root, model);
    Ok(())
}

/// Whether the file under this name is the one the manifest names.
async fn is_the_file(folder: &Path, file: &File) -> bool {
    hash_of(folder.join(file.name), file.bytes).await.is_some_and(|hash| hex(&hash.finalize()) == file.sha256)
}

/// One file, gone on with by itself when the line or the host lets it down:
/// after each wait in `resume_after`, from what has arrived. The waits start
/// over whenever a try brought something.
async fn fetch_patiently(client: &reqwest::Client, url: &str, folder: &Path, file: &File, done: &AtomicU64, resume_after: &[Duration]) -> Result<(), Code> {
    let mut waits = resume_after.iter();
    loop {
        let before = done.load(Ordering::Relaxed);
        let ended = match fetch(client, url, folder, file, done).await {
            Ok(()) => return Ok(()),
            Err(ended) => ended,
        };
        let Ended::ForNow(code) = ended else {
            return Err(ended.code());
        };
        if done.load(Ordering::Relaxed) > before {
            waits = resume_after.iter();
        }
        let Some(wait) = waits.next() else {
            return Err(code);
        };
        pause(*wait).await;
    }
}

/// One try at one file: go on from the piece that is here, check it, give it
/// its name. `done` already counts the piece; it follows every byte written
/// or thrown away.
async fn fetch(client: &reqwest::Client, url: &str, folder: &Path, file: &File, done: &AtomicU64) -> Result<(), Ended> {
    let path = store::part(folder, file);
    let throw_away = |counted: u64| {
        let _ = std::fs::remove_file(&path);
        done.fetch_sub(counted, Ordering::Relaxed);
    };
    // A piece is a file that is here. A link under its name is somewhere
    // else to have these bytes written: it goes, and is never followed.
    if std::fs::symlink_metadata(&path).is_ok_and(|meta| !meta.is_file()) {
        let _ = std::fs::remove_file(&path);
    }
    let mut have = std::fs::metadata(&path).map(|meta| meta.len()).unwrap_or(0);
    // More than the whole file is not a piece of it.
    if have > file.bytes {
        throw_away(file.bytes);
        have = 0;
    }
    // The hash has to cover the piece too, so the piece is read once. One
    // that cannot be read is no use to go on from.
    let mut hash = match hash_of(path.clone(), have).await {
        Some(hash) => hash,
        None => {
            throw_away(have);
            have = 0;
            Sha256::new()
        }
    };
    let mut out = std::fs::OpenOptions::new().create(true).append(true).open(&path).map_err(cannot_write)?;

    if have < file.bytes {
        let mut response = ask(client, url, have).await?;
        // Only the rest of this piece can be gone on from: a `206` that
        // begins at the byte the piece ends on. A host may answer a range
        // with another one, and those bytes written after the piece would
        // only be found out by the hash, after the whole file had arrived.
        let begins = response.headers().get(reqwest::header::CONTENT_RANGE).and_then(|value| value.to_str().ok()).and_then(begins_at);
        let goes_on = have > 0 && response.status() == StatusCode::PARTIAL_CONTENT && begins == Some(have);
        if !goes_on {
            if have > 0 {
                out.set_len(0).map_err(cannot_write)?;
                done.fetch_sub(have, Ordering::Relaxed);
                have = 0;
                hash = Sha256::new();
            }
            // A server that does not do ranges sent the whole file, and it is
            // read from here. Anything else was an answer about a piece: the
            // whole file is asked for, once.
            if response.status() != StatusCode::OK {
                response = ask(client, url, 0).await?;
                if response.status() != StatusCode::OK {
                    return Err(Ended::ForGood(Code::Unavailable));
                }
            }
        }
        while let Some(piece) = response.chunk().await.map_err(|_| Ended::ForNow(Code::Offline))? {
            // Never a byte more than the manifest says, whatever the server sends.
            if have + piece.len() as u64 > file.bytes {
                drop(out);
                throw_away(have);
                return Err(Ended::ForGood(Code::Checksum));
            }
            out.write_all(&piece).map_err(cannot_write)?;
            hash.update(&piece);
            have += piece.len() as u64;
            done.fetch_add(piece.len() as u64, Ordering::Relaxed);
        }
    }
    // The connection closed early without saying so. What arrived is kept.
    if have < file.bytes {
        return Err(Ended::ForNow(Code::Offline));
    }
    out.sync_all().map_err(cannot_write)?;
    drop(out);
    if hex(&hash.finalize()) != file.sha256 {
        throw_away(have);
        return Err(Ended::ForGood(Code::Checksum));
    }
    std::fs::rename(&path, folder.join(file.name)).map_err(cannot_write)
}

/// The hash of the first `bytes` of a piece, read off the async threads: it
/// can be most of a gigabyte. `None` when the piece cannot be read that far.
async fn hash_of(path: PathBuf, bytes: u64) -> Option<Sha256> {
    if bytes == 0 {
        return Some(Sha256::new());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let mut piece = std::fs::File::open(path).ok()?.take(bytes);
        let mut hash = Sha256::new();
        let mut buffer = vec![0u8; HASH_PIECE];
        let mut read = 0u64;
        loop {
            match piece.read(&mut buffer).ok()? {
                0 => break,
                n => {
                    hash.update(&buffer[..n]);
                    read += n as u64;
                }
            }
        }
        (read == bytes).then_some(hash)
    })
    .await
    .ok()?
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;
    use std::io::{BufRead, BufReader};
    use std::net::TcpListener;

    /// What a test server does with a request: `Finish` sends the body, and
    /// the rest say where it stops short of that.
    #[derive(Clone, Copy, PartialEq)]
    enum Then {
        Finish,
        /// Close the connection after this many bytes, having promised the whole body.
        Drop(usize),
        /// Send this many bytes, then nothing more, and keep the connection open.
        Stall(usize),
        /// Answer with this status and no file, every time.
        Refuse(u16),
        /// Answer `503` to this many requests, then send the body.
        Busy(usize),
        /// Answer a `Range` with the bytes from one further on, and say so.
        OneByteOn,
    }

    /// One file served on this computer. `ranges` is whether it honours
    /// `Range`; `asked` is the `Range` each request carried, in order.
    struct Server {
        url: String,
        asked: Arc<Mutex<Vec<Option<u64>>>>,
    }

    fn serve(body: &[u8], ranges: bool, then: Then) -> Server {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/file", listener.local_addr().unwrap());
        let asked = Arc::new(Mutex::new(Vec::new()));
        let (body, seen) = (body.to_vec(), asked.clone());
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { continue };
                let mut from = None;
                let mut lines = BufReader::new(stream.try_clone().unwrap()).lines();
                while let Some(Ok(line)) = lines.next() {
                    if line.is_empty() {
                        break;
                    }
                    if let Some(range) = line.to_ascii_lowercase().strip_prefix("range: bytes=") {
                        from = range.trim_end_matches('-').parse::<u64>().ok();
                    }
                }
                let earlier = {
                    let mut seen = lock(&seen);
                    seen.push(from);
                    seen.len() - 1
                };
                let refused = match then {
                    Then::Refuse(status) => Some(status),
                    Then::Busy(times) if earlier < times => Some(503),
                    _ => None,
                };
                if let Some(status) = refused {
                    let _ = stream.write_all(format!("HTTP/1.1 {status} No\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").as_bytes());
                    continue;
                }
                let further = if then == Then::OneByteOn && from.is_some() { 1 } else { 0 };
                let start = if ranges { from.unwrap_or(0) as usize + further } else { 0 };
                let rest = &body[start.min(body.len())..];
                let head = if ranges && from.is_some() {
                    format!("HTTP/1.1 206 Partial Content\r\nContent-Range: bytes {start}-{}/{}\r\n", body.len().saturating_sub(1), body.len())
                } else {
                    "HTTP/1.1 200 OK\r\n".to_string()
                };
                let _ = stream.write_all(format!("{head}Content-Length: {}\r\nConnection: close\r\n\r\n", rest.len()).as_bytes());
                match then {
                    Then::Finish | Then::Busy(_) | Then::OneByteOn | Then::Refuse(_) => {
                        let _ = stream.write_all(rest);
                    }
                    Then::Drop(after) => {
                        let _ = stream.write_all(&rest[..after.min(rest.len())]);
                    }
                    Then::Stall(after) => {
                        let _ = stream.write_all(&rest[..after.min(rest.len())]);
                        let _ = stream.flush();
                        // Held open for longer than any test waits.
                        std::thread::spawn(move || {
                            std::thread::sleep(Duration::from_secs(600));
                            drop(stream);
                        });
                    }
                }
            }
        });
        Server { url, asked }
    }

    fn plain_client() -> reqwest::Client {
        // No proxy: the server is on this computer.
        reqwest::Client::builder().no_proxy().build().unwrap()
    }

    fn file_of(name: &'static str, body: &[u8]) -> File {
        File { name, bytes: body.len() as u64, sha256: Box::leak(hex(&Sha256::digest(body)).into_boxed_str()) }
    }

    /// A model of the files given, with a real hash for each.
    pub fn model_of(id: &'static str, revision: &'static str, files: &[(&'static str, &[u8])]) -> &'static Model {
        let files: Vec<File> = files.iter().map(|(name, body)| file_of(name, body)).collect();
        Box::leak(Box::new(Model::for_tests(id, revision, Box::leak(files.into_boxed_slice()))))
    }

    /// One try at a file, and the word the page would be told if it were the last.
    fn fetch_now(server: &Server, folder: &Path, file: &File, done: &AtomicU64) -> Result<(), Code> {
        tauri::async_runtime::block_on(fetch(&plain_client(), &server.url, folder, file, done)).map_err(Ended::code)
    }

    /// No going on by itself: what one try does is what the test sees.
    const ONE_TRY: &[Duration] = &[];
    /// Three more tries, close enough together for a test.
    const THREE_MORE: &[Duration] = &[Duration::from_millis(5); 3];

    fn wait_until(what: &str, mut is: impl FnMut() -> bool) {
        let deadline = std::time::Instant::now() + Duration::from_secs(10);
        while !is() {
            assert!(std::time::Instant::now() < deadline, "waited too long for {what}");
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    const BODY: &[u8] = b"the weights of a very small model, thirty-eight";

    #[test]
    fn only_https_at_hugging_face_and_its_own_hosts_is_followed() {
        let allowed = |url: &str| allowed(&reqwest::Url::parse(url).unwrap());
        for url in [
            "https://huggingface.co/a/b/resolve/c/vocab.txt",
            "https://us.aws.cdn.hf.co/xet-bridge-us/abc?Signature=x",
            "https://cdn-lfs.huggingface.co/repos/abc",
            "https://cas-bridge.xethub.hf.co/abc",
        ] {
            assert!(allowed(url), "{url}");
        }
        for url in [
            "http://huggingface.co/a/b/resolve/c/vocab.txt",
            "https://nothuggingface.co/a",
            "https://evilhf.co/a",
            "https://huggingface.co.example.com/a",
            "https://hf.co@example.com/a",
            "https://127.0.0.1/a",
            "https://[::1]/a",
            "file:///etc/passwd",
        ] {
            assert!(!allowed(url), "{url}");
        }
    }

    #[test]
    fn a_download_needs_what_is_still_to_come_and_a_gigabyte_to_spare() {
        let model = 660_162_990;
        assert!(has_room(Some(model + ROOM_TO_SPARE), model));
        assert!(!has_room(Some(model + ROOM_TO_SPARE - 1), model));
        // Most of it is already here: only the rest has to fit.
        assert!(has_room(Some(ROOM_TO_SPARE + 10), 10));
        assert!(!has_room(Some(0), 0));
        assert!(has_room(None, model));
        assert!(!has_room(Some(u64::MAX - 1), u64::MAX));
    }

    #[test]
    fn a_file_arrives_is_checked_and_only_then_takes_its_name() {
        let dir = tempfile::tempdir().unwrap();
        let file = file_of("encoder.onnx", BODY);
        let server = serve(BODY, true, Then::Finish);
        let done = AtomicU64::new(0);
        assert_eq!(fetch_now(&server, dir.path(), &file, &done), Ok(()));
        assert_eq!(std::fs::read(dir.path().join("encoder.onnx")).unwrap(), BODY);
        assert!(!store::part(dir.path(), &file).exists());
        assert_eq!(done.load(Ordering::Relaxed), BODY.len() as u64);
        assert_eq!(*lock(&server.asked), [None]);
    }

    #[test]
    fn a_piece_already_here_is_gone_on_from_and_not_fetched_again() {
        let dir = tempfile::tempdir().unwrap();
        let file = file_of("encoder.onnx", BODY);
        std::fs::write(store::part(dir.path(), &file), &BODY[..10]).unwrap();
        let server = serve(BODY, true, Then::Finish);
        let done = AtomicU64::new(10);
        assert_eq!(fetch_now(&server, dir.path(), &file, &done), Ok(()));
        assert_eq!(*lock(&server.asked), [Some(10)]);
        assert_eq!(std::fs::read(dir.path().join("encoder.onnx")).unwrap(), BODY);
        assert_eq!(done.load(Ordering::Relaxed), BODY.len() as u64);

        // All of it was here and only the check was left: nothing is asked for.
        let whole = tempfile::tempdir().unwrap();
        std::fs::write(store::part(whole.path(), &file), BODY).unwrap();
        let nobody = serve(b"", true, Then::Finish);
        assert_eq!(fetch_now(&nobody, whole.path(), &file, &AtomicU64::new(BODY.len() as u64)), Ok(()));
        assert!(lock(&nobody.asked).is_empty());
        assert_eq!(std::fs::read(whole.path().join("encoder.onnx")).unwrap(), BODY);
    }

    #[test]
    fn a_server_that_sends_the_whole_file_again_starts_the_piece_over() {
        let dir = tempfile::tempdir().unwrap();
        let file = file_of("encoder.onnx", BODY);
        std::fs::write(store::part(dir.path(), &file), &BODY[..10]).unwrap();
        let server = serve(BODY, false, Then::Finish);
        let done = AtomicU64::new(10);
        assert_eq!(fetch_now(&server, dir.path(), &file, &done), Ok(()));
        assert_eq!(*lock(&server.asked), [Some(10)]);
        // Not the ten bytes twice.
        assert_eq!(std::fs::read(dir.path().join("encoder.onnx")).unwrap(), BODY);
        assert_eq!(done.load(Ordering::Relaxed), BODY.len() as u64);
    }

    #[test]
    fn a_connection_that_drops_keeps_what_arrived_for_the_next_try() {
        let dir = tempfile::tempdir().unwrap();
        let file = file_of("encoder.onnx", BODY);
        let done = AtomicU64::new(0);
        assert_eq!(fetch_now(&serve(BODY, true, Then::Drop(12)), dir.path(), &file, &done), Err(Code::Offline));
        let part = store::part(dir.path(), &file);
        assert_eq!(std::fs::read(&part).unwrap(), &BODY[..12]);
        assert!(!dir.path().join("encoder.onnx").exists());
        assert_eq!(done.load(Ordering::Relaxed), 12);

        let server = serve(BODY, true, Then::Finish);
        assert_eq!(fetch_now(&server, dir.path(), &file, &done), Ok(()));
        assert_eq!(*lock(&server.asked), [Some(12)]);
        assert_eq!(std::fs::read(dir.path().join("encoder.onnx")).unwrap(), BODY);

        // Nobody answering at all is the same word.
        let gone = Server { url: "http://127.0.0.1:1/file".into(), asked: Default::default() };
        assert_eq!(fetch_now(&gone, tempfile::tempdir().unwrap().path(), &file, &AtomicU64::new(0)), Err(Code::Offline));
    }

    #[test]
    fn a_file_that_is_not_the_one_the_manifest_names_is_thrown_away() {
        let file = file_of("encoder.onnx", BODY);
        let mut other = BODY.to_vec();
        other[20] ^= 1;

        // The right size and the wrong bytes.
        let dir = tempfile::tempdir().unwrap();
        let done = AtomicU64::new(0);
        assert_eq!(fetch_now(&serve(&other, true, Then::Finish), dir.path(), &file, &done), Err(Code::Checksum));
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);
        assert_eq!(done.load(Ordering::Relaxed), 0);

        // A piece from somewhere else, gone on from: the whole is wrong, and goes.
        std::fs::write(store::part(dir.path(), &file), &other[..30]).unwrap();
        let done = AtomicU64::new(30);
        assert_eq!(fetch_now(&serve(BODY, true, Then::Finish), dir.path(), &file, &done), Err(Code::Checksum));
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);
        assert_eq!(done.load(Ordering::Relaxed), 0);

        // More than the file: nothing past its size is written.
        let mut longer = BODY.to_vec();
        longer.extend_from_slice(&[7; 4096]);
        assert_eq!(fetch_now(&serve(&longer, true, Then::Finish), dir.path(), &file, &done), Err(Code::Checksum));
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);
        std::fs::write(store::part(dir.path(), &file), &longer).unwrap();
        let done = AtomicU64::new(file.bytes);
        assert_eq!(fetch_now(&serve(BODY, true, Then::Finish), dir.path(), &file, &done), Ok(()));
        assert_eq!(std::fs::read(dir.path().join("encoder.onnx")).unwrap(), BODY);
        assert_eq!(done.load(Ordering::Relaxed), file.bytes);
    }

    #[cfg(unix)]
    #[test]
    fn a_link_where_a_piece_would_be_is_removed_and_not_written_through() {
        let dir = tempfile::tempdir().unwrap();
        let elsewhere = tempfile::tempdir().unwrap();
        let theirs = elsewhere.path().join("notes.txt");
        std::fs::write(&theirs, "hers").unwrap();
        let file = file_of("encoder.onnx", BODY);
        std::os::unix::fs::symlink(&theirs, store::part(dir.path(), &file)).unwrap();
        let server = serve(BODY, true, Then::Finish);
        let done = AtomicU64::new(0);
        assert_eq!(fetch_now(&server, dir.path(), &file, &done), Ok(()));
        // Fetched from the first byte, into a file of its own.
        assert_eq!(*lock(&server.asked), [None]);
        assert_eq!(std::fs::read(dir.path().join("encoder.onnx")).unwrap(), BODY);
        assert!(std::fs::symlink_metadata(dir.path().join("encoder.onnx")).unwrap().is_file());
        assert_eq!(std::fs::read_to_string(&theirs).unwrap(), "hers");
    }

    #[test]
    fn a_model_downloads_once_becomes_ready_and_replaces_its_older_revision() {
        let data = tempfile::tempdir().unwrap();
        let root = store::root(data.path());
        let model = model_of("tiny-a", "0000000000000000000000000000000000000002", &[("vocab.txt", b"vocab"), ("encoder.onnx", BODY)]);
        let older = root.join("tiny-a/0000000000000000000000000000000000000001");
        std::fs::create_dir_all(&older).unwrap();
        std::fs::write(older.join("encoder.onnx"), "old").unwrap();

        let downloads = Arc::new(Downloads::default());
        assert_eq!(downloads.status(&root, model), Status { state: "absent", done_bytes: 0, error: None });
        // No room is said before anything is written.
        let nobody = serve(b"", true, Then::Finish);
        let address = nobody.url.clone();
        assert_eq!(downloads.start_with(&root, model, plain_client(), move |_| address.clone(), Some(ROOM_TO_SPARE), ONE_TRY), Err(Code::NoSpace));
        assert!(lock(&nobody.asked).is_empty());
        assert!(!store::folder(&root, model).exists());

        let servers = [serve(b"vocab", true, Then::Finish), serve(BODY, true, Then::Finish)];
        let urls: HashMap<&str, String> = [("vocab.txt", servers[0].url.clone()), ("encoder.onnx", servers[1].url.clone())].into();
        let source = move |file: &File| urls[file.name].clone();
        assert_eq!(downloads.start_with(&root, model, plain_client(), source.clone(), None, ONE_TRY), Ok(()));
        wait_until("the model to be ready", || downloads.status(&root, model).state == "ready");
        assert_eq!(downloads.status(&root, model), Status { state: "ready", done_bytes: model.bytes(), error: None });
        let folder = store::folder(&root, model);
        assert_eq!(std::fs::read(folder.join("encoder.onnx")).unwrap(), BODY);
        assert_eq!(std::fs::read_to_string(folder.join("ready")).unwrap(), model.revision);
        assert!(!older.exists());

        // Asked for again: it is here, so nothing is fetched.
        assert_eq!(downloads.start_with(&root, model, plain_client(), source, None, ONE_TRY), Ok(()));
        assert_eq!(lock(&servers[1].asked).len(), 1);
        assert!(lock(&downloads.inner).active.is_none());
        // A new `Downloads` is the app started again: the disk is what says ready.
        assert_eq!(Downloads::default().status(&root, model).state, "ready");
    }

    #[test]
    fn a_model_that_brings_another_starts_it_once_whole_and_only_then() {
        let data = tempfile::tempdir().unwrap();
        let root = store::root(data.path());
        let first = model_of("tiny-first", "0000000000000000000000000000000000000001", &[("encoder.onnx", BODY)]);
        let second = model_of("tiny-second", "0000000000000000000000000000000000000001", &[("model.onnx", b"edges")]);
        let downloads = Arc::new(Downloads::default());
        let brought = serve(b"edges", true, Then::Finish);

        // What `begin` does for a model with `brings`, with the servers a test can stand up.
        let bring = |from: &Server| {
            let (this, root_then, address) = (downloads.clone(), root.clone(), brought.url.clone());
            let then = move || {
                // The first has let go by now, or this would be answered `busy`.
                assert_eq!(this.start_then(&root_then, second, plain_client(), move |_| address.clone(), None, ONE_TRY, true, || {}), Ok(()));
            };
            let address = from.url.clone();
            downloads.start_then(&root, first, plain_client(), move |_| address.clone(), None, ONE_TRY, false, then)
        };

        // The first does not finish: nothing is brought.
        let dropping = serve(BODY, true, Then::Drop(12));
        assert_eq!(bring(&dropping), Ok(()));
        wait_until("the first to fail", || downloads.status(&root, first).state == "failed");
        assert!(lock(&brought.asked).is_empty());
        assert_eq!(downloads.status(&root, second).state, "absent");

        // It finishes: the second starts by itself, and says it came that way while it runs.
        let whole = serve(BODY, true, Then::Finish);
        assert_eq!(bring(&whole), Ok(()));
        assert!(!downloads.chained(first.id));
        wait_until("both to be ready", || downloads.status(&root, second).state == "ready");
        assert_eq!(downloads.status(&root, first).state, "ready");
        assert_eq!(lock(&brought.asked).len(), 1);
        // Done, it is a model like any other.
        assert!(!downloads.chained(second.id));

        // Asked for again when it is whole already: nothing is brought a second time.
        assert_eq!(bring(&whole), Ok(()));
        std::thread::sleep(Duration::from_millis(50));
        assert_eq!(lock(&brought.asked).len(), 1);
    }

    #[test]
    fn a_download_says_whether_a_press_or_the_model_before_it_started_it() {
        let data = tempfile::tempdir().unwrap();
        let root = store::root(data.path());
        let model = model_of("tiny-chained", "0000000000000000000000000000000000000001", &[("model.onnx", BODY)]);
        let downloads = Arc::new(Downloads::default());
        let slow = serve(BODY, true, Then::Stall(8));
        let address = slow.url.clone();
        assert_eq!(downloads.start_then(&root, model, plain_client(), move |_| address.clone(), None, ONE_TRY, true, || {}), Ok(()));
        assert!(downloads.chained(model.id) && !downloads.chained("another"));
        assert!(downloads.cancel(model.id));
        assert!(!downloads.chained(model.id));
    }

    #[test]
    fn a_download_that_fails_says_why_and_the_next_start_goes_on_from_it() {
        let data = tempfile::tempdir().unwrap();
        let root = store::root(data.path());
        let model = model_of("tiny-b", "0000000000000000000000000000000000000001", &[("encoder.onnx", BODY)]);
        let downloads = Arc::new(Downloads::default());

        let dropping = serve(BODY, true, Then::Drop(12));
        let address = dropping.url.clone();
        assert_eq!(downloads.start_with(&root, model, plain_client(), move |_| address.clone(), None, ONE_TRY), Ok(()));
        wait_until("the download to fail", || downloads.status(&root, model).state == "failed");
        assert_eq!(downloads.status(&root, model), Status { state: "failed", done_bytes: 12, error: Some(Code::Offline) });

        let whole = serve(BODY, true, Then::Finish);
        let address = whole.url.clone();
        assert_eq!(downloads.start_with(&root, model, plain_client(), move |_| address.clone(), None, ONE_TRY), Ok(()));
        wait_until("the model to be ready", || downloads.status(&root, model).state == "ready");
        assert_eq!(*lock(&whole.asked), [Some(12)]);
    }

    #[test]
    fn one_download_at_a_time_and_a_stopped_one_keeps_its_piece() {
        let data = tempfile::tempdir().unwrap();
        let root = store::root(data.path());
        let model = model_of("tiny-c", "0000000000000000000000000000000000000001", &[("encoder.onnx", BODY)]);
        let other = model_of("tiny-d", "0000000000000000000000000000000000000001", &[("encoder.onnx", BODY)]);
        let downloads = Arc::new(Downloads::default());

        let stalling = serve(BODY, true, Then::Stall(12));
        let address = stalling.url.clone();
        let source = move |_: &File| address.clone();
        assert_eq!(downloads.start_with(&root, model, plain_client(), source.clone(), None, ONE_TRY), Ok(()));
        wait_until("twelve bytes", || downloads.status(&root, model).done_bytes == 12);
        assert_eq!(downloads.status(&root, model).state, "downloading");
        // The same model again changes nothing; another has to wait.
        assert_eq!(downloads.start_with(&root, model, plain_client(), source.clone(), None, ONE_TRY), Ok(()));
        assert_eq!(lock(&stalling.asked).len(), 1);
        assert_eq!(downloads.start_with(&root, other, plain_client(), source, None, ONE_TRY), Err(Code::Busy));
        assert!(!downloads.cancel(other.id));

        assert!(downloads.stop(model.id));
        assert!(!downloads.writing.load(Ordering::SeqCst));
        assert_eq!(downloads.status(&root, model), Status { state: "absent", done_bytes: 12, error: None });
        assert!(!downloads.cancel(model.id));

        let whole = serve(BODY, true, Then::Finish);
        let address = whole.url.clone();
        assert_eq!(downloads.start_with(&root, model, plain_client(), move |_| address.clone(), None, ONE_TRY), Ok(()));
        wait_until("the model to be ready", || downloads.status(&root, model).state == "ready");
        assert_eq!(*lock(&whole.asked), [Some(12)]);
    }

    #[test]
    fn only_a_full_disk_says_there_is_no_room() {
        use std::io::{Error, ErrorKind};
        assert_eq!(file_code(&Error::from(ErrorKind::StorageFull)), Code::NoSpace);
        assert_eq!(file_code(&Error::from(ErrorKind::QuotaExceeded)), Code::NoSpace);
        for other in [ErrorKind::PermissionDenied, ErrorKind::NotFound, ErrorKind::ReadOnlyFilesystem, ErrorKind::Other] {
            assert_eq!(file_code(&Error::from(other)), Code::Failed, "{other:?}");
        }
        // A folder that is not there to write in: the general word, before anything is asked for.
        let dir = tempfile::tempdir().unwrap();
        let file = file_of("encoder.onnx", BODY);
        let server = serve(BODY, true, Then::Finish);
        assert_eq!(fetch_now(&server, &dir.path().join("gone"), &file, &AtomicU64::new(0)), Err(Code::Failed));
        assert!(lock(&server.asked).is_empty());
    }

    #[test]
    fn an_answer_is_about_the_file_or_a_reason_to_ask_again_or_the_hosts_last_word() {
        let said = |status: u16| refusal(StatusCode::from_u16(status).unwrap());
        for about_the_file in [200, 206, 416] {
            assert_eq!(said(about_the_file), None, "{about_the_file}");
        }
        for busy in [408, 425, 429, 500, 502, 503, 504] {
            assert_eq!(said(busy), Some(Ended::ForNow(Code::Unavailable)), "{busy}");
        }
        for last_word in [401, 403, 404, 410, 451, 400, 204, 304] {
            assert_eq!(said(last_word), Some(Ended::ForGood(Code::Unavailable)), "{last_word}");
        }

        assert_eq!(begins_at("bytes 12-46/47"), Some(12));
        assert_eq!(begins_at(" bytes 0-46/* "), Some(0));
        for not_a_range in ["bytes */47", "", "12-46/47", "items 12-46/47", "bytes x-46/47", "bytes -5/47"] {
            assert_eq!(begins_at(not_a_range), None, "{not_a_range}");
        }
    }

    #[test]
    fn a_host_that_will_not_serve_the_file_is_unavailable_and_is_not_asked_again() {
        let data = tempfile::tempdir().unwrap();
        let root = store::root(data.path());
        let model = model_of("tiny-e", "0000000000000000000000000000000000000001", &[("encoder.onnx", BODY)]);
        let downloads = Arc::new(Downloads::default());

        let taken_down = serve(BODY, true, Then::Refuse(404));
        let address = taken_down.url.clone();
        assert_eq!(downloads.start_with(&root, model, plain_client(), move |_| address.clone(), None, THREE_MORE), Ok(()));
        wait_until("the download to fail", || downloads.status(&root, model).state == "failed");
        assert_eq!(downloads.status(&root, model), Status { state: "failed", done_bytes: 0, error: Some(Code::Unavailable) });
        // There were three more tries to be had, and none was used.
        assert_eq!(lock(&taken_down.asked).len(), 1);

        let file = file_of("encoder.onnx", BODY);
        for status in [401, 403, 410, 451] {
            let dir = tempfile::tempdir().unwrap();
            assert_eq!(fetch_now(&serve(BODY, true, Then::Refuse(status)), dir.path(), &file, &AtomicU64::new(0)), Err(Code::Unavailable), "{status}");
        }
    }

    #[test]
    fn a_line_that_drops_is_gone_on_with_by_itself_from_what_arrived() {
        let data = tempfile::tempdir().unwrap();
        let root = store::root(data.path());
        let model = model_of("tiny-f", "0000000000000000000000000000000000000001", &[("encoder.onnx", BODY)]);
        let downloads = Arc::new(Downloads::default());

        // Twelve bytes a connection, so the file takes four. One wait is all
        // there is, and it is enough: every try brought something, which
        // starts the count over.
        let dropping = serve(BODY, true, Then::Drop(12));
        let address = dropping.url.clone();
        assert_eq!(downloads.start_with(&root, model, plain_client(), move |_| address.clone(), None, &THREE_MORE[..1]), Ok(()));
        // What the page is shown never falls back while it goes on.
        let mut shown = 0;
        wait_until("the model to be ready", || {
            let status = downloads.status(&root, model);
            assert!(status.done_bytes >= shown, "{} after {shown}", status.done_bytes);
            shown = status.done_bytes;
            status.state == "ready"
        });
        assert_eq!(*lock(&dropping.asked), [None, Some(12), Some(24), Some(36)]);
        assert_eq!(std::fs::read(store::folder(&root, model).join("encoder.onnx")).unwrap(), BODY);
    }

    #[test]
    fn a_busy_host_is_asked_again_a_few_times_and_then_given_up_on() {
        let data = tempfile::tempdir().unwrap();
        let root = store::root(data.path());
        let downloads = Arc::new(Downloads::default());
        let fails_as = |model: &'static Model, address: String, code: Code| {
            assert_eq!(downloads.start_with(&root, model, plain_client(), move |_| address.clone(), None, THREE_MORE), Ok(()));
            wait_until("the download to fail", || downloads.status(&root, model).state == "failed");
            assert_eq!(downloads.status(&root, model), Status { state: "failed", done_bytes: 0, error: Some(code) });
        };

        // Busy twice, then itself again: nobody had to press anything.
        let model = model_of("tiny-g", "0000000000000000000000000000000000000001", &[("encoder.onnx", BODY)]);
        let busy = serve(BODY, true, Then::Busy(2));
        let address = busy.url.clone();
        assert_eq!(downloads.start_with(&root, model, plain_client(), move |_| address.clone(), None, THREE_MORE), Ok(()));
        wait_until("the model to be ready", || downloads.status(&root, model).state == "ready");
        assert_eq!(*lock(&busy.asked), [None, None, None]);

        // Busy every time: the first try and three more, and then the page is
        // told it is the host, not her connection.
        let never = serve(BODY, true, Then::Refuse(503));
        fails_as(model_of("tiny-h", "0000000000000000000000000000000000000001", &[("encoder.onnx", BODY)]), never.url.clone(), Code::Unavailable);
        assert_eq!(lock(&never.asked).len(), 1 + THREE_MORE.len());

        // Nobody answering at all is tried as often, and is her connection.
        fails_as(model_of("tiny-i", "0000000000000000000000000000000000000001", &[("encoder.onnx", BODY)]), "http://127.0.0.1:1/file".into(), Code::Offline);
    }

    #[test]
    fn a_download_stopped_while_it_waits_to_try_again_does_not_try_again() {
        const A_LONG_WAIT: &[Duration] = &[Duration::from_secs(600)];
        let data = tempfile::tempdir().unwrap();
        let root = store::root(data.path());
        let model = model_of("tiny-j", "0000000000000000000000000000000000000001", &[("encoder.onnx", BODY)]);
        let downloads = Arc::new(Downloads::default());

        let busy = serve(BODY, true, Then::Refuse(503));
        let address = busy.url.clone();
        assert_eq!(downloads.start_with(&root, model, plain_client(), move |_| address.clone(), None, A_LONG_WAIT), Ok(()));
        wait_until("the first try", || lock(&busy.asked).len() == 1);
        assert_eq!(downloads.status(&root, model).state, "downloading");

        // Stopped in the wait: it lets go at once, not when the wait is over.
        assert!(downloads.stop(model.id));
        assert_eq!(downloads.status(&root, model), Status { state: "absent", done_bytes: 0, error: None });
        let whole = serve(BODY, true, Then::Finish);
        let address = whole.url.clone();
        assert_eq!(downloads.start_with(&root, model, plain_client(), move |_| address.clone(), None, ONE_TRY), Ok(()));
        wait_until("the model to be ready", || downloads.status(&root, model).state == "ready");
        assert_eq!(lock(&busy.asked).len(), 1);
    }

    #[test]
    fn a_piece_answered_from_another_byte_is_started_over_not_joined_on() {
        let file = file_of("encoder.onnx", BODY);

        // Asked from byte 10 and answered from byte 11: joined on, the file
        // would be a byte short of itself and only the hash would say so.
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(store::part(dir.path(), &file), &BODY[..10]).unwrap();
        let server = serve(BODY, true, Then::OneByteOn);
        let done = AtomicU64::new(10);
        assert_eq!(fetch_now(&server, dir.path(), &file, &done), Ok(()));
        assert_eq!(*lock(&server.asked), [Some(10), None]);
        assert_eq!(std::fs::read(dir.path().join("encoder.onnx")).unwrap(), BODY);
        assert_eq!(done.load(Ordering::Relaxed), BODY.len() as u64);

        // A host that says the piece is not one it has: the piece goes, so the
        // next start is not refused for the same reason for ever.
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(store::part(dir.path(), &file), &BODY[..10]).unwrap();
        let server = serve(BODY, true, Then::Refuse(416));
        let done = AtomicU64::new(10);
        assert_eq!(fetch_now(&server, dir.path(), &file, &done), Err(Code::Unavailable));
        assert_eq!(*lock(&server.asked), [Some(10), None]);
        assert_eq!(std::fs::metadata(store::part(dir.path(), &file)).unwrap().len(), 0);
        assert_eq!(done.load(Ordering::Relaxed), 0);
    }

    #[test]
    fn a_file_that_has_its_name_is_hashed_again_before_the_model_is_marked() {
        let data = tempfile::tempdir().unwrap();
        let root = store::root(data.path());
        let model = model_of("tiny-k", "0000000000000000000000000000000000000001", &[("vocab.txt", b"vocab"), ("encoder.onnx", BODY)]);
        let folder = store::folder(&root, model);
        std::fs::create_dir_all(&folder).unwrap();
        // One file an earlier run left, and one of the right name and size
        // that somebody else put there.
        let mut planted = BODY.to_vec();
        planted[20] ^= 1;
        std::fs::write(folder.join("vocab.txt"), "vocab").unwrap();
        std::fs::write(folder.join("encoder.onnx"), &planted).unwrap();
        let downloads = Arc::new(Downloads::default());
        assert_eq!(downloads.status(&root, model), Status { state: "absent", done_bytes: model.bytes(), error: None });

        // With nowhere to fetch the real one from, the planted one still goes
        // and the model is not marked.
        let taken_down = serve(BODY, true, Then::Refuse(404));
        let address = taken_down.url.clone();
        assert_eq!(downloads.start_with(&root, model, plain_client(), move |_| address.clone(), None, ONE_TRY), Ok(()));
        wait_until("the download to fail", || downloads.status(&root, model).state == "failed");
        assert_eq!(downloads.status(&root, model), Status { state: "failed", done_bytes: 5, error: Some(Code::Unavailable) });
        assert!(!folder.join("encoder.onnx").exists() && !folder.join("ready").exists());

        std::fs::write(folder.join("encoder.onnx"), &planted).unwrap();
        let servers = [serve(b"vocab", true, Then::Finish), serve(BODY, true, Then::Finish)];
        let urls: HashMap<&str, String> = [("vocab.txt", servers[0].url.clone()), ("encoder.onnx", servers[1].url.clone())].into();
        assert_eq!(downloads.start_with(&root, model, plain_client(), move |file| urls[file.name].clone(), None, ONE_TRY), Ok(()));
        wait_until("the model to be ready", || downloads.status(&root, model).state == "ready");
        // The file that matched was read, not fetched; the other was fetched.
        assert!(lock(&servers[0].asked).is_empty());
        assert_eq!(*lock(&servers[1].asked), [None]);
        assert_eq!(std::fs::read(folder.join("encoder.onnx")).unwrap(), BODY);
    }

    #[test]
    fn no_download_starts_while_a_model_is_being_removed() {
        let data = tempfile::tempdir().unwrap();
        let root = store::root(data.path());
        let model = model_of("tiny-l", "0000000000000000000000000000000000000001", &[("encoder.onnx", BODY)]);
        let downloads = Arc::new(Downloads::default());
        let whole = serve(BODY, true, Then::Finish);

        let started = Arc::new(AtomicBool::new(false));
        let mut starter = None;
        let removed = downloads.stop_and(model.id, || {
            // The page asks for the model while its folder is being deleted.
            let (downloads, root, has_started, address) = (downloads.clone(), root.clone(), started.clone(), whole.url.clone());
            starter = Some(std::thread::spawn(move || {
                let outcome = downloads.start_with(&root, model, plain_client(), move |_| address.clone(), None, ONE_TRY);
                has_started.store(true, Ordering::SeqCst);
                outcome
            }));
            std::thread::sleep(Duration::from_millis(100));
            assert!(!started.load(Ordering::SeqCst), "a download started under a model being removed");
            assert!(lock(&whole.asked).is_empty());
            true
        });
        assert!(removed);
        // It starts once the removing is done, and fetches the model afresh.
        assert_eq!(starter.unwrap().join().unwrap(), Ok(()));
        wait_until("the model to be ready", || downloads.status(&root, model).state == "ready");
        // What the files' owner says is what `stop_and` says.
        assert!(!downloads.stop_and(model.id, || false));
    }
}
