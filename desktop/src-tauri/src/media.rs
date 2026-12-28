//! Playing a recording in the window (issue #701).
//!
//! The window loads a hosted page and a recording is a file in someone's
//! folder, so the page cannot open one by itself. `recording_open` answers
//! with addresses under a scheme of the shell's own, and the handler below
//! (`answer`) reads the file for them, a piece at a time: the video element
//! asks for the pieces it needs, so a two-hour take is never held in memory
//! and nothing is copied anywhere.
//!
//! An address is a grant id and a path inside that folder, and it is worth
//! nothing more than the two of them: every piece is checked again
//! (`folders::grants`, `folders::guard`), so a folder that is taken back stops
//! playing where it is. Only a video or a sound is ever served, and the
//! answers carry no CORS header, so a script cannot fetch a recording as a
//! file. It can draw a frame it is playing, which is no more than the helper's
//! `thumbnail` job already gives it.
//!
//! A take made by Duct's own recorder is up to three files that began at
//! slightly different moments (`recorder::take_notes`). The page is told which
//! they are and how far apart, read here because `device_call` cuts a long
//! line and a take file is one line.

use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

use percent_encoding::{percent_decode_str, utf8_percent_encode, AsciiSet, NON_ALPHANUMERIC};
use serde_json::{json, Value};
use tauri::http::{header, Method, Request, Response, StatusCode};

use crate::folders::{grants, guard, Code};

pub const SCHEME: &str = "duct-media";

/// The most one answer carries. The player asks again for the rest, and a
/// piece this size is read in a few milliseconds.
const MAX_PIECE: u64 = 1024 * 1024;

/// The take file's format this reads, as `engine/lib/take.mjs` does.
const TAKE_VERSION: u64 = 1;
// A click is about 30 bytes, so this is hours of clicking.
const MAX_TAKE_BYTES: u64 = 4 * 1024 * 1024;
const MAX_GAP_MS: i64 = 600_000;
/// The most stretches a camera is listed as switched off for; `MAX_OFF` in the render helper's take.mjs.
const MAX_OFF: usize = 200;

/// Left as they are in an address; everything else is escaped.
const PLAIN: &AsciiSet = &NON_ALPHANUMERIC.remove(b'-').remove(b'_').remove(b'.').remove(b'/');

/// Whether this build's window plays a file from this scheme. A Mac's does,
/// measured for a page on https and on localhost. Windows serves a scheme
/// under another shape of address and Linux's media player does not ask the
/// window for files at all: neither was tried, so neither is claimed.
pub fn available() -> bool {
    cfg!(target_os = "macos")
}

/// What a file is, by its name. The same list as the helper's `VIDEO_EXT` and
/// `AUDIO_EXT` (`engine/lib/guard.mjs`); anything else is not served.
fn kind_of(path: &Path) -> Option<&'static str> {
    Some(match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "mp4" => "video/mp4",
        "mov" => "video/quicktime",
        "m4v" => "video/x-m4v",
        "mkv" => "video/x-matroska",
        "webm" => "video/webm",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "m4a" => "audio/mp4",
        "flac" => "audio/flac",
        "aac" => "audio/aac",
        "ogg" => "audio/ogg",
        _ => return None,
    })
}

/// The endings a recording can have: every one `kind_of` knows.
pub const ENDINGS: [&str; 11] = ["mp4", "mov", "m4v", "mkv", "webm", "mp3", "wav", "m4a", "flac", "aac", "ogg"];

/// Whether a file is a recording, by its name.
pub fn is_recording(path: &Path) -> bool {
    kind_of(path).is_some()
}

/// A recording in a granted folder: where it is now, and what kind it is.
fn recording(store: &grants::Store, grant_id: &str, rel: &str) -> Result<(PathBuf, &'static str), Code> {
    let grant = store.get(grant_id).ok_or(Code::Revoked)?;
    let file = guard::existing(&guard::root(&grant.path)?, rel)?;
    if !file.is_file() {
        return Err(Code::IsDirectory);
    }
    // Asked of the file itself, not of the name the page gave: a link called
    // `a.mp4` to something else in the folder is not a video.
    let kind = kind_of(&file).ok_or(Code::NotFound)?;
    Ok((file, kind))
}

fn address(grant_id: &str, rel: &str) -> String {
    format!("{SCHEME}://localhost/{}/{}", utf8_percent_encode(grant_id, PLAIN), utf8_percent_encode(rel, PLAIN))
}

// ---------------------------------------------------------------------------
// What to play
// ---------------------------------------------------------------------------

/// The path of a file beside another, as the page would name it.
fn beside(rel: &str, name: &str) -> String {
    match rel.rsplit_once('/') {
        Some((folder, _)) => format!("{folder}/{name}"),
        None => name.to_string(),
    }
}

/// The take file beside a video, when there is one this build understands.
/// It is a file in someone's folder, so anything odd about it means there is
/// none, and the video still plays.
fn take_beside(store: &grants::Store, grant_id: &str, rel: &str) -> Option<Value> {
    let name = rel.rsplit('/').next()?;
    let stem = name.rsplit_once('.')?.0;
    let grant = store.get(grant_id)?;
    let file = guard::existing(&guard::root(&grant.path).ok()?, &beside(rel, &format!("{stem}.take.json"))).ok()?;
    let mut text = String::new();
    std::fs::File::open(file).ok()?.take(MAX_TAKE_BYTES).read_to_string(&mut text).ok()?;
    let notes: Value = serde_json::from_str(&text).ok()?;
    (notes["version"] == TAKE_VERSION && notes["video"] == name).then_some(notes)
}

/// `{ ok, video: { url }, voice?: { url, startsAfterMs }, camera?: {…} }`:
/// the recording, and the files Duct's recorder made with it. A track whose
/// file is gone is left out, like the render leaves it out. A camera that
/// was switched off while recording also has `off`, the stretches of the
/// video it was off for (`[[fromMs, toMs]]`), so the page hides it there as
/// the render does.
pub fn open(store: &grants::Store, grant_id: &str, rel: &str) -> Value {
    if let Err(code) = recording(store, grant_id, rel) {
        return json!({ "ok": false, "code": code.as_str() });
    }
    let mut out = json!({ "ok": true, "video": { "url": address(grant_id, rel) } });
    let Some(notes) = take_beside(store, grant_id, rel) else { return out };
    for track in ["voice", "camera"] {
        let said = &notes[track];
        let (Some(name), Some(after_ms)) = (said["file"].as_str(), said["startsAfterMs"].as_i64()) else { continue };
        let path = beside(rel, name);
        // Beside the video by name, so a take file cannot point anywhere else.
        if name.contains(['/', '\\']) || after_ms.abs() > MAX_GAP_MS || recording(store, grant_id, &path).is_err() {
            continue;
        }
        out[track] = json!({ "url": address(grant_id, &path), "startsAfterMs": after_ms });
        let off = camera_off(&said["off"]);
        if track == "camera" && !off.is_empty() {
            out[track]["off"] = json!(off);
        }
    }
    out
}

/// The stretches a take file says its camera was off for, the ones that are
/// plainly a from and a later to, in milliseconds: anything else in the list
/// is passed over, as the render helper passes it over.
fn camera_off(said: &Value) -> Vec<[i64; 2]> {
    let pair = |pair: &Value| match (pair.as_array().map(Vec::as_slice), pair[0].as_i64(), pair[1].as_i64()) {
        (Some([_, _]), Some(from), Some(to)) if from >= 0 && to > from => Some([from, to]),
        _ => None,
    };
    said.as_array().map(|list| list.iter().take(MAX_OFF).filter_map(pair).collect()).unwrap_or_default()
}

/// Where to play a recording from. The path is checked like any other the
/// page names: it must be a video or a sound inside the granted folder.
#[tauri::command(async)]
pub fn recording_open(grant_id: String, path: String) -> Value {
    match store() {
        Some(store) => open(&store, &grant_id, &path),
        None => json!({ "ok": false, "code": Code::Failed.as_str() }),
    }
}

// ---------------------------------------------------------------------------
// Serving it
// ---------------------------------------------------------------------------

fn store() -> Option<grants::Store> {
    crate::telemetry::default_data_dir().map(|dir| grants::Store::in_dir(&dir))
}

/// The first and last byte of the one piece asked for, held to `MAX_PIECE`.
/// `None` for anything but one range inside the file: no range at all would
/// mean the whole recording in one answer, and no player asks that.
fn piece(range: Option<&str>, size: u64) -> Option<(u64, u64)> {
    let (from, to) = range?.strip_prefix("bytes=")?.split_once('-')?;
    let last = size.checked_sub(1)?;
    let (first, end) = match (from, to) {
        ("", tail) => (size.saturating_sub(tail.parse::<u64>().ok().filter(|n| *n > 0)?), last),
        (from, "") => (from.parse().ok()?, last),
        (from, to) => (from.parse().ok()?, to.parse::<u64>().ok()?.min(last)),
    };
    (first <= end).then(|| (first, end.min(first.saturating_add(MAX_PIECE - 1))))
}

fn read_piece(file: &Path, first: u64, last: u64) -> std::io::Result<Vec<u8>> {
    let mut source = std::fs::File::open(file)?;
    source.seek(SeekFrom::Start(first))?;
    let length = last - first + 1;
    let mut bytes = Vec::with_capacity(length as usize);
    source.take(length).read_to_end(&mut bytes)?;
    // Shorter than promised: the file was cut down while it played.
    if bytes.len() as u64 != length {
        return Err(std::io::ErrorKind::UnexpectedEof.into());
    }
    Ok(bytes)
}

fn refuse(status: StatusCode) -> Response<Vec<u8>> {
    let mut response = Response::new(Vec::new());
    *response.status_mut() = status;
    response
}

/// One piece of one recording, or a refusal with nothing in it.
pub fn answer(store: Option<&grants::Store>, request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    if request.method() != Method::GET {
        return refuse(StatusCode::METHOD_NOT_ALLOWED);
    }
    let asked = request.uri().path().trim_start_matches('/').split_once('/');
    let (Some(store), Some((grant_id, rel))) = (store, asked) else {
        return refuse(StatusCode::NOT_FOUND);
    };
    let Ok(rel) = percent_decode_str(rel).decode_utf8() else {
        return refuse(StatusCode::NOT_FOUND);
    };
    // One answer for every refusal: which it was is not the page's to learn here.
    let Ok((file, kind)) = recording(store, grant_id, &rel) else {
        return refuse(StatusCode::NOT_FOUND);
    };
    let Ok(size) = std::fs::metadata(&file).map(|meta| meta.len()) else {
        return refuse(StatusCode::NOT_FOUND);
    };
    let range = request.headers().get(header::RANGE).and_then(|value| value.to_str().ok());
    let Some((first, last)) = piece(range, size) else {
        let mut response = refuse(StatusCode::RANGE_NOT_SATISFIABLE);
        if let Ok(value) = format!("bytes */{size}").parse() {
            response.headers_mut().insert(header::CONTENT_RANGE, value);
        }
        return response;
    };
    let Ok(bytes) = read_piece(&file, first, last) else {
        return refuse(StatusCode::NOT_FOUND);
    };
    Response::builder()
        .status(StatusCode::PARTIAL_CONTENT)
        .header(header::CONTENT_TYPE, kind)
        .header(header::CONTENT_LENGTH, bytes.len())
        .header(header::CONTENT_RANGE, format!("bytes {first}-{last}/{size}"))
        .header(header::ACCEPT_RANGES, "bytes")
        // No copy of a recording in the window's cache.
        .header(header::CACHE_CONTROL, "no-store")
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .body(bytes)
        .unwrap_or_else(|_| refuse(StatusCode::INTERNAL_SERVER_ERROR))
}

/// The scheme's handler: off the main thread, because it reads a disk.
pub fn serve(request: Request<Vec<u8>>, responder: tauri::UriSchemeResponder) {
    tauri::async_runtime::spawn_blocking(move || responder.respond(answer(store().as_ref(), &request)));
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Desk {
        _data: tempfile::TempDir,
        folder: tempfile::TempDir,
        store: grants::Store,
        grant: String,
    }

    fn desk() -> Desk {
        let data = tempfile::tempdir().unwrap();
        let folder = tempfile::tempdir().unwrap();
        let store = grants::Store::in_dir(data.path());
        let grant = store.grant(folder.path(), 1).unwrap().id;
        Desk { _data: data, folder, store, grant }
    }

    impl Desk {
        fn put(&self, name: &str, bytes: &[u8]) {
            let file = self.folder.path().join(name);
            std::fs::create_dir_all(file.parent().unwrap()).unwrap();
            std::fs::write(file, bytes).unwrap();
        }

        fn ask(&self, url: &str, range: Option<&str>) -> Response<Vec<u8>> {
            let mut request = Request::builder().uri(url);
            if let Some(range) = range {
                request = request.header(header::RANGE, range);
            }
            answer(Some(&self.store), &request.body(Vec::new()).unwrap())
        }
    }

    #[test]
    fn every_ending_offered_in_the_dialog_is_one_that_plays() {
        assert!(ENDINGS.iter().all(|ending| is_recording(Path::new(&format!("a.{ending}")))));
        assert!(!is_recording(Path::new("a.txt")) && !is_recording(Path::new("mp4")));
    }

    #[test]
    fn a_piece_is_one_range_inside_the_file_and_never_the_whole_of_it() {
        assert_eq!(piece(Some("bytes=0-1"), 10), Some((0, 1)));
        assert_eq!(piece(Some("bytes=4-"), 10), Some((4, 9)));
        assert_eq!(piece(Some("bytes=-3"), 10), Some((7, 9)));
        assert_eq!(piece(Some("bytes=-30"), 10), Some((0, 9)));
        assert_eq!(piece(Some("bytes=8-400"), 10), Some((8, 9)));
        assert_eq!(piece(Some("bytes=0-"), u64::MAX), Some((0, MAX_PIECE - 1)));
        for bad in ["bytes=10-", "bytes=5-4", "bytes=-0", "bytes=-", "bytes=0-1,4-5", "lines=0-1", "bytes=a-b", "bytes=-1-2"] {
            assert_eq!(piece(Some(bad), 10), None, "{bad}");
        }
        assert_eq!(piece(None, 10), None);
        assert_eq!(piece(Some("bytes=0-"), 0), None);
    }

    #[test]
    fn a_recording_is_served_a_piece_at_a_time_under_the_address_it_was_given() {
        let desk = desk();
        // The name macOS gives a recording, and one that means something in a URL.
        let name = "takes/2026-12-09 at 23.18.57 #1 100%?.mp4";
        desk.put(name, b"0123456789");
        let opened = open(&desk.store, &desk.grant, name);
        assert_eq!(opened["ok"], true);
        assert!(opened.get("voice").is_none());
        let url = opened["video"]["url"].as_str().unwrap();
        let got = desk.ask(url, Some("bytes=2-5"));
        assert_eq!(got.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(got.body(), b"2345");
        assert_eq!(got.headers()[header::CONTENT_RANGE], "bytes 2-5/10");
        assert_eq!(got.headers()[header::CONTENT_TYPE], "video/mp4");
        assert_eq!(got.headers()[header::CACHE_CONTROL], "no-store");
        // Without this header a page's script is refused the bytes.
        assert!(!got.headers().contains_key(header::ACCESS_CONTROL_ALLOW_ORIGIN));
        assert_eq!(desk.ask(url, None).status(), StatusCode::RANGE_NOT_SATISFIABLE);
    }

    #[test]
    fn nothing_but_a_recording_in_a_granted_folder_is_served() {
        let desk = desk();
        desk.put("a.mp4", b"0123");
        desk.put("notes.txt", b"private");
        let whole = Some("bytes=0-");
        let at = |rel: &str| format!("{SCHEME}://localhost/{}/{rel}", desk.grant);
        assert_eq!(desk.ask(&at("a.mp4"), whole).status(), StatusCode::PARTIAL_CONTENT);
        for bad in ["notes.txt", "missing.mp4", "", "%2e%2e/a.mp4", "..%2fa.mp4", "%ff.mp4", "a%00.mp4"] {
            assert_eq!(desk.ask(&at(bad), whole).status(), StatusCode::NOT_FOUND, "{bad}");
        }
        assert_eq!(desk.ask(&format!("{SCHEME}://localhost/made-up/a.mp4"), whole).status(), StatusCode::NOT_FOUND);
        assert_eq!(open(&desk.store, &desk.grant, "notes.txt")["code"], "not_found");
        // Taking the folder back stops a player that is already running.
        desk.store.revoke(&desk.grant).unwrap();
        assert_eq!(desk.ask(&at("a.mp4"), whole).status(), StatusCode::NOT_FOUND);
        assert_eq!(open(&desk.store, &desk.grant, "a.mp4")["code"], "revoked");
    }

    #[cfg(unix)]
    #[test]
    fn a_link_is_followed_to_what_it_is_and_never_out_of_the_folder() {
        let desk = desk();
        let outside = tempfile::tempdir().unwrap();
        std::fs::write(outside.path().join("theirs.mp4"), b"x").unwrap();
        desk.put("notes.txt", b"private");
        std::os::unix::fs::symlink(outside.path().join("theirs.mp4"), desk.folder.path().join("out.mp4")).unwrap();
        std::os::unix::fs::symlink(desk.folder.path().join("notes.txt"), desk.folder.path().join("dressed.mp4")).unwrap();
        assert_eq!(open(&desk.store, &desk.grant, "out.mp4")["code"], "outside_folder");
        assert_eq!(open(&desk.store, &desk.grant, "dressed.mp4")["code"], "not_found");
    }

    #[test]
    fn a_take_from_the_recorder_opens_with_its_voice_and_camera() {
        let desk = desk();
        for name in ["takes/a.mp4", "takes/a.voice.mp4", "takes/a.camera.mov"] {
            desk.put(name, b"0123");
        }
        // Written by the recorder's own function, with more clicks than `device_call` would read whole.
        let clicks = (0..2000).map(|n| json!({ "ms": n, "x": 10, "y": 20 })).collect();
        let notes = crate::recorder::take_notes("takes/a.mp4", &[("takes/a.voice.mp4", 103), ("takes/a.voice-2.mp4", 9_000)], Some(("takes/a.camera.mov", -1014, &[])), Some(clicks), &[5_000], &[], &[]);
        desk.put("takes/a.take.json", notes.to_string().as_bytes());
        let opened = open(&desk.store, &desk.grant, "takes/a.mp4");
        assert_eq!(opened["voice"]["startsAfterMs"], 103);
        assert_eq!(opened["camera"]["startsAfterMs"], -1014);
        assert!(opened["camera"].get("off").is_none() && opened["voice"].get("off").is_none());
        let camera = desk.ask(opened["camera"]["url"].as_str().unwrap(), Some("bytes=0-1"));
        assert_eq!(camera.headers()[header::CONTENT_TYPE], "video/quicktime");

        // A camera that was switched off says for which stretches, the ones that are plainly a from and a later to.
        let mut switched = crate::recorder::take_notes("takes/a.mp4", &[("takes/a.voice.mp4", 103)], Some(("takes/a.camera.mov", -1014, &[(8_000, 21_500)])), None, &[], &[], &[]);
        switched["camera"]["off"].as_array_mut().unwrap().extend([json!([30_000, 29_000]), json!("soon"), json!([1, 2, 3]), json!([-4, 9]), json!([40_000, 41_000])]);
        switched["voice"]["off"] = json!([[1, 2]]);
        std::fs::write(desk.folder.path().join("takes/a.take.json"), switched.to_string()).unwrap();
        let opened = open(&desk.store, &desk.grant, "takes/a.mp4");
        assert_eq!(opened["camera"]["off"], json!([[8_000, 21_500], [40_000, 41_000]]));
        assert!(opened["voice"].get("off").is_none());

        // A track whose file went is left out, and the rest still plays.
        std::fs::remove_file(desk.folder.path().join("takes/a.camera.mov")).unwrap();
        let without = open(&desk.store, &desk.grant, "takes/a.mp4");
        assert!(without.get("camera").is_none() && without.get("voice").is_some());
    }

    #[test]
    fn a_take_file_that_cannot_be_trusted_is_no_take_file() {
        let desk = desk();
        desk.put("takes/a.mp4", b"0123");
        desk.put("other.mp4", b"0123");
        let plays_alone = |notes: &str| {
            desk.put("takes/a.take.json", notes.as_bytes());
            let opened = open(&desk.store, &desk.grant, "takes/a.mp4");
            assert_eq!(opened["ok"], true, "{notes}");
            assert!(opened.get("voice").is_none(), "{notes}");
        };
        plays_alone("not json");
        plays_alone(r#"{"version":2,"video":"a.mp4","voice":{"file":"a.mp4","startsAfterMs":0}}"#);
        plays_alone(r#"{"version":1,"video":"b.mp4","voice":{"file":"a.mp4","startsAfterMs":0}}"#);
        plays_alone(r#"{"version":1,"video":"a.mp4","voice":{"file":"../other.mp4","startsAfterMs":0}}"#);
        plays_alone(r#"{"version":1,"video":"a.mp4","voice":{"file":"a.mp4","startsAfterMs":900000000}}"#);
        plays_alone(r#"{"version":1,"video":"a.mp4","voice":{"file":"a.mp4"}}"#);
    }
}
