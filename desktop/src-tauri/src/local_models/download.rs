//! Fetching a model: one at a time, gone on with after a stop, checked before it is used.
//!
//! Each file arrives as `<name>.part`, hashed as it is written. A piece
//! already here is gone on from (an HTTP `Range` request), so a dropped
//! connection or a closed app costs what had not arrived and no more. A file
//! takes its name only when its size and SHA-256 are the manifest's; one that
//! does not match is thrown away, never kept beside the good ones.
//!
//! Redirects are followed only to hosts on a short list, over https: the
//! manifest names where a file starts, and this names how far from there a
//! server may send us.
//!
//! The page asks how far along it is (`status`); nothing is pushed to it.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Duration;

use reqwest::StatusCode;
use sha2::{Digest, Sha256};

use super::manifest::{File, Model};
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
        .map_err(|_| Code::Offline)
}

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|p| p.into_inner())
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
    /// again while it runs, or once it is here, changes nothing.
    pub fn start(self: &Arc<Self>, root: &Path, model: &'static Model) -> Result<(), Code> {
        let free = device::free_bytes(&store::folder(root, model));
        self.start_with(root, model, client()?, |file| model.url(file), free)
    }

    fn start_with(
        self: &Arc<Self>,
        root: &Path,
        model: &'static Model,
        client: reqwest::Client,
        url: impl Fn(&File) -> String + Send + Sync + 'static,
        free: Option<u64>,
    ) -> Result<(), Code> {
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
            let _writing = writing;
            let outcome = fetch_all(&client, model, &url, &root, &counted).await;
            this.settle(serial, model.id, outcome);
        });
        inner.active = Some(Active { id: model.id, done, task, serial });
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

    /// Forget why a model's last download failed: it was removed, so it is absent.
    pub fn forget(&self, id: &str) {
        lock(&self.inner).failed.remove(id);
    }
}

/// Every file the model still lacks, then the mark that makes it one.
async fn fetch_all(client: &reqwest::Client, model: &Model, url: &(impl Fn(&File) -> String + Sync), root: &Path, done: &AtomicU64) -> Result<(), Code> {
    let folder = store::folder(root, model);
    std::fs::create_dir_all(&folder).map_err(|_| Code::NoSpace)?;
    for file in model.files {
        if !store::arrived(&folder, file) {
            fetch(client, &url(file), &folder, file, done).await?;
        }
    }
    store::mark_ready(&folder, model).map_err(|_| Code::NoSpace)?;
    store::forget_other_revisions(root, model);
    Ok(())
}

/// One file: go on from the piece that is here, check it, give it its name.
/// `done` already counts the piece; it follows every byte written or thrown away.
async fn fetch(client: &reqwest::Client, url: &str, folder: &Path, file: &File, done: &AtomicU64) -> Result<(), Code> {
    let path = store::part(folder, file);
    let throw_away = |counted: u64| {
        let _ = std::fs::remove_file(&path);
        done.fetch_sub(counted, Ordering::Relaxed);
    };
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
    let mut out = std::fs::OpenOptions::new().create(true).append(true).open(&path).map_err(|_| Code::NoSpace)?;

    if have < file.bytes {
        let mut request = client.get(url);
        if have > 0 {
            request = request.header(reqwest::header::RANGE, format!("bytes={have}-"));
        }
        let mut response = request.send().await.map_err(|_| Code::Offline)?;
        match response.status() {
            StatusCode::PARTIAL_CONTENT if have > 0 => {}
            // A server that does not do ranges sends the whole file again.
            StatusCode::OK => {
                if have > 0 {
                    out.set_len(0).map_err(|_| Code::NoSpace)?;
                    done.fetch_sub(have, Ordering::Relaxed);
                    have = 0;
                    hash = Sha256::new();
                }
            }
            _ => return Err(Code::Offline),
        }
        while let Some(piece) = response.chunk().await.map_err(|_| Code::Offline)? {
            // Never a byte more than the manifest says, whatever the server sends.
            if have + piece.len() as u64 > file.bytes {
                drop(out);
                throw_away(have);
                return Err(Code::Checksum);
            }
            out.write_all(&piece).map_err(|_| Code::NoSpace)?;
            hash.update(&piece);
            have += piece.len() as u64;
            done.fetch_add(piece.len() as u64, Ordering::Relaxed);
        }
    }
    // The connection closed early without saying so. What arrived is kept.
    if have < file.bytes {
        return Err(Code::Offline);
    }
    out.sync_all().map_err(|_| Code::NoSpace)?;
    drop(out);
    if hex(&hash.finalize()) != file.sha256 {
        throw_away(have);
        return Err(Code::Checksum);
    }
    std::fs::rename(&path, folder.join(file.name)).map_err(|_| Code::NoSpace)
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

    /// What a test server does once it has sent `after` bytes of the body.
    #[derive(Clone, Copy, PartialEq)]
    enum Then {
        Finish,
        /// Close the connection, having promised the whole body.
        Drop(usize),
        /// Send nothing more and keep the connection open.
        Stall(usize),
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
                lock(&seen).push(from);
                let start = if ranges { from.unwrap_or(0) as usize } else { 0 };
                let rest = &body[start.min(body.len())..];
                let head = if ranges && from.is_some() {
                    format!("HTTP/1.1 206 Partial Content\r\nContent-Range: bytes {start}-{}/{}\r\n", body.len().saturating_sub(1), body.len())
                } else {
                    "HTTP/1.1 200 OK\r\n".to_string()
                };
                let _ = stream.write_all(format!("{head}Content-Length: {}\r\nConnection: close\r\n\r\n", rest.len()).as_bytes());
                match then {
                    Then::Finish => {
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

    fn fetch_now(server: &Server, folder: &Path, file: &File, done: &AtomicU64) -> Result<(), Code> {
        tauri::async_runtime::block_on(fetch(&plain_client(), &server.url, folder, file, done))
    }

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
        assert_eq!(downloads.start_with(&root, model, plain_client(), move |_| address.clone(), Some(ROOM_TO_SPARE)), Err(Code::NoSpace));
        assert!(lock(&nobody.asked).is_empty());
        assert!(!store::folder(&root, model).exists());

        let servers = [serve(b"vocab", true, Then::Finish), serve(BODY, true, Then::Finish)];
        let urls: HashMap<&str, String> = [("vocab.txt", servers[0].url.clone()), ("encoder.onnx", servers[1].url.clone())].into();
        let source = move |file: &File| urls[file.name].clone();
        assert_eq!(downloads.start_with(&root, model, plain_client(), source.clone(), None), Ok(()));
        wait_until("the model to be ready", || downloads.status(&root, model).state == "ready");
        assert_eq!(downloads.status(&root, model), Status { state: "ready", done_bytes: model.bytes(), error: None });
        let folder = store::folder(&root, model);
        assert_eq!(std::fs::read(folder.join("encoder.onnx")).unwrap(), BODY);
        assert_eq!(std::fs::read_to_string(folder.join("ready")).unwrap(), model.revision);
        assert!(!older.exists());

        // Asked for again: it is here, so nothing is fetched.
        assert_eq!(downloads.start_with(&root, model, plain_client(), source, None), Ok(()));
        assert_eq!(lock(&servers[1].asked).len(), 1);
        assert!(lock(&downloads.inner).active.is_none());
        // A new `Downloads` is the app started again: the disk is what says ready.
        assert_eq!(Downloads::default().status(&root, model).state, "ready");
    }

    #[test]
    fn a_download_that_fails_says_why_and_the_next_start_goes_on_from_it() {
        let data = tempfile::tempdir().unwrap();
        let root = store::root(data.path());
        let model = model_of("tiny-b", "0000000000000000000000000000000000000001", &[("encoder.onnx", BODY)]);
        let downloads = Arc::new(Downloads::default());

        let dropping = serve(BODY, true, Then::Drop(12));
        let address = dropping.url.clone();
        assert_eq!(downloads.start_with(&root, model, plain_client(), move |_| address.clone(), None), Ok(()));
        wait_until("the download to fail", || downloads.status(&root, model).state == "failed");
        assert_eq!(downloads.status(&root, model), Status { state: "failed", done_bytes: 12, error: Some(Code::Offline) });

        let whole = serve(BODY, true, Then::Finish);
        let address = whole.url.clone();
        assert_eq!(downloads.start_with(&root, model, plain_client(), move |_| address.clone(), None), Ok(()));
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
        assert_eq!(downloads.start_with(&root, model, plain_client(), source.clone(), None), Ok(()));
        wait_until("twelve bytes", || downloads.status(&root, model).done_bytes == 12);
        assert_eq!(downloads.status(&root, model).state, "downloading");
        // The same model again changes nothing; another has to wait.
        assert_eq!(downloads.start_with(&root, model, plain_client(), source.clone(), None), Ok(()));
        assert_eq!(lock(&stalling.asked).len(), 1);
        assert_eq!(downloads.start_with(&root, other, plain_client(), source, None), Err(Code::Busy));
        assert!(!downloads.cancel(other.id));

        assert!(downloads.stop(model.id));
        assert!(!downloads.writing.load(Ordering::SeqCst));
        assert_eq!(downloads.status(&root, model), Status { state: "absent", done_bytes: 12, error: None });
        assert!(!downloads.cancel(model.id));

        let whole = serve(BODY, true, Then::Finish);
        let address = whole.url.clone();
        assert_eq!(downloads.start_with(&root, model, plain_client(), move |_| address.clone(), None), Ok(()));
        wait_until("the model to be ready", || downloads.status(&root, model).state == "ready");
        assert_eq!(*lock(&whole.asked), [Some(12)]);
    }
}
