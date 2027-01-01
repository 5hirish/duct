//! Models that run on this computer (issue #935).
//!
//! The first is for transcripts: a recording's voice becomes words with times
//! here, so it costs nothing and the recording stays on the computer. The
//! second places those words on their real edges (`align`, issue #966), so a
//! cut lands between two words and not on one. The page sees what this
//! computer is, fetches a model, and hands over one piece of a voice at a
//! time. Four things hold whatever the page sends:
//!
//! - **The page names a model by id and nothing else.** What is fetched, from
//!   where and what it must hash to are constants (`manifest`). A file is
//!   used only after its SHA-256 matched (`download`, `store`).
//! - **The voice is a file in a granted folder.** The page gives a grant id
//!   and a path inside it, the pair `device_call` takes, resolved by the same
//!   guard (`folders::guard`): no absolute path, no way out through a link.
//! - **Nothing new is started or loaded.** The model runs in this process
//!   (`engine`); the voice is decoded by the ffmpeg that came with the app.
//!   No entitlement and no capability beyond the commands' own `allow-*`.
//! - **The page asks; it is never told.** A download and a transcription are
//!   started and then asked about, as `editor_job` is, so no event reaches the
//!   page and the capabilities grant none.
//!
//! On every computer but an Apple silicon Mac with macOS 13.4 or later the
//! commands are here and answer `supported: false` or `unsupported`
//! (`engine.rs` says why), so the capability files never differ.
//!
//! Like the editor's commands, none of these returns an `Err`: every outcome
//! is an answer the page has words for (`Code`).

pub mod align;
pub mod device;
pub mod download;
pub mod engine;
pub mod manifest;
pub mod speech;
pub mod store;

use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_json::{json, Value};

use crate::folders::{grants, guard};
use download::{Downloads, DOWNLOADS};
use manifest::Model;
use speech::SPEECH;

/// Why something did not happen. The page has a sentence for each of these
/// words, so a new one here needs one there.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Code {
    /// This computer cannot run models.
    Unsupported,
    UnknownModel,
    /// The model is not downloaded, or not all of it.
    NotReady,
    /// The disk has no room for it.
    NoSpace,
    /// The files' host could not be reached, or the line dropped and did not
    /// come back. What arrived is kept.
    Offline,
    /// The files' host answered and would not serve them: not this
    /// computer's connection, and not cured by trying again now.
    Unavailable,
    /// A file arrived and was not the one the manifest names. It was thrown away.
    Checksum,
    /// Something else is using what was asked for: try again in a moment.
    Busy,
    /// The grant is gone, or the path is not a file inside its folder.
    OutsideGrant,
    SpeechFailed,
    /// The voice and the words did not match well enough to move any word:
    /// they stay where the transcript had them (`align::Refusal`).
    Unclear,
    Cancelled,
    /// Anything else: the word the page keeps for what has no word of its
    /// own, such as a models folder that cannot be written.
    Failed,
}

impl Code {
    pub fn as_str(self) -> &'static str {
        match self {
            Code::Unsupported => "unsupported",
            Code::UnknownModel => "unknown_model",
            Code::NotReady => "not_ready",
            Code::NoSpace => "no_space",
            Code::Offline => "offline",
            Code::Unavailable => "unavailable",
            Code::Checksum => "checksum",
            Code::Busy => "busy",
            Code::OutsideGrant => "outside_grant",
            Code::SpeechFailed => "speech_failed",
            Code::Unclear => "unclear",
            Code::Cancelled => "cancelled",
            Code::Failed => "failed",
        }
    }
}

/// Whether this computer can run a model: `capabilities.localModels`, what
/// `local_models` says, and what every command that acts checks first.
pub fn available() -> bool {
    engine::supported()
}

fn data_dir() -> Option<PathBuf> {
    crate::telemetry::default_data_dir()
}

/// One model as the page sees it. No path and no address: where it is kept
/// and where it came from are not the page's to know.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Row {
    id: &'static str,
    job: &'static str,
    engine: &'static str,
    revision: &'static str,
    /// The download, and what it takes on disk.
    bytes: u64,
    /// The memory it takes while it works (`manifest::Model::memory_bytes`):
    /// what a page compares with the computer's own `memoryBytes`.
    memory_bytes: u64,
    /// `absent`, `downloading`, `ready` or `failed`.
    state: &'static str,
    /// How much is on this computer, of `bytes`. More than zero on an absent
    /// or failed model is a download that will go on from there.
    done_bytes: u64,
    error: Option<&'static str>,
    /// Arriving because the model before it finished, as the second half of
    /// one set-up (`manifest::Model::brings`): a page shows the two as one
    /// download. False once it is here, and for one a person asked for.
    chained: bool,
}

fn row(downloads: &Downloads, root: &Path, model: &Model) -> Row {
    let status = downloads.status(root, model);
    Row {
        id: model.id,
        job: model.job,
        engine: model.engine,
        revision: model.revision,
        bytes: model.bytes(),
        memory_bytes: model.memory_bytes,
        state: status.state,
        done_bytes: status.done_bytes,
        error: status.error.map(Code::as_str),
        chained: downloads.chained(model.id),
    }
}

#[derive(Debug, Serialize)]
pub struct Overview {
    supported: bool,
    device: device::Device,
    models: Vec<Row>,
}

/// A computer that cannot run models is offered none.
fn overview(downloads: &Downloads, data_dir: Option<&Path>, supported: bool) -> Overview {
    let root = data_dir.map(store::root);
    let models = match &root {
        Some(root) if supported => manifest::MODELS.iter().map(|model| row(downloads, root, model)).collect(),
        _ => Vec::new(),
    };
    Overview { supported, device: device::describe(root.as_deref().unwrap_or(Path::new("/"))), models }
}

/// What a command that acts on a model answers: whether it did, why not, and
/// where the model stands now.
fn answer(downloads: &Downloads, root: &Path, model: &Model, outcome: Result<(), Code>) -> Value {
    json!({ "ok": outcome.is_ok(), "code": outcome.err().map(Code::as_str), "model": row(downloads, root, model) })
}

fn refusal(code: Code) -> Value {
    json!({ "ok": false, "code": code.as_str(), "model": null })
}

fn act(id: &str, action: impl FnOnce(&Path, &'static Model) -> Result<(), Code>) -> Value {
    if !available() {
        return refusal(Code::Unsupported);
    }
    let Some(model) = manifest::find(id) else {
        return refusal(Code::UnknownModel);
    };
    // No data folder is no place to keep a model.
    let Some(root) = data_dir().map(|dir| store::root(&dir)) else {
        return refusal(Code::Unsupported);
    };
    let outcome = action(&root, model);
    answer(&DOWNLOADS, &root, model, outcome)
}

/// Remove a model from this computer: stop its download, let it go from
/// memory, delete its folder. Not while it is hearing a recording, and with
/// no download of it able to start until the folder is gone (`stop_and`).
fn remove(downloads: &Downloads, speech: &speech::Registry, root: &Path, model: &Model) -> Result<(), Code> {
    if speech.busy() {
        return Err(Code::Busy);
    }
    let gone = downloads.stop_and(model.id, || {
        speech.unload();
        store::forget(root, model)
    });
    if !gone {
        return Err(Code::Busy);
    }
    downloads.forget(model.id);
    Ok(())
}

/// The file a page means by a grant and a path inside its folder. Every way
/// of missing reads the same to the page: it is not a file it may hand over.
fn granted_file(store: &grants::Store, grant_id: &str, path: &str) -> Result<PathBuf, Code> {
    let grant = store.get(grant_id).ok_or(Code::OutsideGrant)?;
    let root = guard::root(&grant.path).map_err(|_| Code::OutsideGrant)?;
    let file = guard::existing(&root, path).map_err(|_| Code::OutsideGrant)?;
    if file.is_file() { Ok(file) } else { Err(Code::OutsideGrant) }
}

/// The jobs a model can be asked to do, as `manifest::Model::job` names them.
const JOB_TRANSCRIPTS: &str = "transcripts";
const JOB_EDGES: &str = "word_edges";

/// The most words a page may hand over to be placed, and the longest one. A
/// piece is five minutes: nobody says three thousand words in it, and no word
/// is two hundred bytes long. More is not a transcript of this piece.
const MAX_WORDS: usize = 3000;
const MAX_WORD_BYTES: usize = 200;

/// What every job on a piece needs before it starts: a model for that job
/// that is whole on this computer, the piece as a file the page may hand
/// over, and the ffmpeg that decodes it.
fn ready_for(job: &str, grant_id: &str, path: &str, model: &str) -> Result<(&'static Model, PathBuf, PathBuf, PathBuf), Code> {
    if !available() {
        return Err(Code::Unsupported);
    }
    // A model is asked only for the job it does: the page cannot have the
    // wrong engine handed a model's files.
    let model = manifest::find(model).filter(|model| model.job == job).ok_or(Code::UnknownModel)?;
    let data_dir = data_dir().ok_or(Code::Unsupported)?;
    let folder = store::folder(&store::root(&data_dir), model);
    if !store::is_ready(&folder, model) {
        return Err(Code::NotReady);
    }
    let file = granted_file(&grants::Store::in_dir(&data_dir), grant_id, path)?;
    let ffmpeg = crate::editor::helper::ffmpeg().ok_or(Code::SpeechFailed)?;
    Ok((model, folder, file, ffmpeg))
}

fn start_speech(grant_id: &str, path: &str, model: &str) -> Result<String, Code> {
    let (model, folder, file, ffmpeg) = ready_for(JOB_TRANSCRIPTS, grant_id, path, model)?;
    SPEECH.start(model.label, &folder, move |stop| speech::decode(&ffmpeg, &file, stop), |folder| engine::load(model.engine, folder))
}

/// Whether what a page sent could be the words of one piece.
fn believable(words: &[speech::Word]) -> bool {
    words.len() <= MAX_WORDS && words.iter().all(|word| word.text.len() <= MAX_WORD_BYTES)
}

fn start_edges(grant_id: &str, path: &str, model: &str, words: Vec<speech::Word>) -> Result<String, Code> {
    if !believable(&words) {
        return Err(Code::Failed);
    }
    let (model, folder, file, ffmpeg) = ready_for(JOB_EDGES, grant_id, path, model)?;
    SPEECH.start_edges(model.label, &folder, words, move |stop| speech::decode(&ffmpeg, &file, stop), align::load)
}

/// What this computer is and which models it has.
#[tauri::command(async)]
pub fn local_models() -> Overview {
    overview(&DOWNLOADS, data_dir().as_deref(), available())
}

/// Fetch a model, or go on with one that was stopped or failed. Answers at
/// once; `local_models` says how far along it is.
#[tauri::command(async)]
pub fn local_model_get(id: String) -> Value {
    act(&id, |root, model| DOWNLOADS.start(root, model))
}

/// Stop a download. What arrived stays, for the next `local_model_get`.
#[tauri::command(async)]
pub fn local_model_cancel(id: String) -> Value {
    act(&id, |_, model| {
        DOWNLOADS.cancel(model.id);
        Ok(())
    })
}

/// Take a model off this computer.
#[tauri::command(async)]
pub fn local_model_remove(id: String) -> Value {
    act(&id, |root, model| remove(&DOWNLOADS, &SPEECH, root, model))
}

/// Transcribe one piece of a voice: an MP3 in a granted folder, as the
/// editor's `audio` job leaves it. Answers at once with a job id.
#[tauri::command(async)]
pub fn local_speech_start(grant_id: String, path: String, model: String) -> Value {
    match start_speech(&grant_id, &path, &model) {
        Ok(job) => json!({ "ok": true, "code": null, "job": job }),
        Err(code) => json!({ "ok": false, "code": code.as_str(), "job": null }),
    }
}

/// Put the words heard in one piece on their real edges: the same MP3
/// `local_speech_start` takes, and its words with their times in seconds from
/// the piece's start, whoever heard them. Answers at once with a job id, and
/// `local_speech_job` and `local_speech_cancel` ask about it and stop it like
/// any other. Done, its `words` are the same words with new times; failed
/// with `unclear`, they are best left as they were.
#[tauri::command(async)]
pub fn local_edges_start(grant_id: String, path: String, model: String, words: Vec<speech::Word>) -> Value {
    match start_edges(&grant_id, &path, &model, words) {
        Ok(job) => json!({ "ok": true, "code": null, "job": job }),
        Err(code) => json!({ "ok": false, "code": code.as_str(), "job": null }),
    }
}

/// How a transcription or a placing is doing, and its words once it is done.
#[tauri::command(async)]
pub fn local_speech_job(job: String) -> speech::JobView {
    SPEECH.view(&job)
}

/// Stop a transcription. True when there was one still running to stop.
#[tauri::command(async)]
pub fn local_speech_cancel(job: String) -> bool {
    SPEECH.cancel(&job)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    #[test]
    fn every_code_is_a_word_of_its_own() {
        let codes = [
            Code::Unsupported,
            Code::UnknownModel,
            Code::NotReady,
            Code::NoSpace,
            Code::Offline,
            Code::Unavailable,
            Code::Checksum,
            Code::Busy,
            Code::OutsideGrant,
            Code::SpeechFailed,
            Code::Unclear,
            Code::Cancelled,
            Code::Failed,
        ];
        let words: std::collections::BTreeSet<&str> = codes.iter().map(|code| code.as_str()).collect();
        assert_eq!(words.len(), codes.len());
        assert!(words.iter().all(|word| word.bytes().all(|b| b.is_ascii_lowercase() || b == b'_')));
    }

    #[test]
    fn the_page_is_told_what_this_computer_is_and_what_it_has() {
        let data = tempfile::tempdir().unwrap();
        let downloads = Downloads::default();
        let seen = serde_json::to_value(overview(&downloads, Some(data.path()), true)).unwrap();
        assert_eq!(seen["supported"], true);
        assert_eq!(
            seen["models"],
            json!([{
                "id": "parakeet-v3",
                "job": "transcripts",
                "engine": "parakeet-onnx-int8",
                "revision": "14bad591109f9512ad41f964d38c55b3c5d4a67e",
                "bytes": 660_162_990u64,
                "memoryBytes": 2_200_000_000u64,
                "state": "absent",
                "doneBytes": 0,
                "error": null,
                "chained": false,
            }, {
                "id": "wav2vec2-base-960h",
                "job": "word_edges",
                "engine": "wav2vec2-ctc-onnx",
                "revision": "a19f851b3d42865797e410752b4c570c871e4825",
                "bytes": 377_887_594u64,
                "memoryBytes": 1_500_000_000u64,
                "state": "absent",
                "doneBytes": 0,
                "error": null,
                "chained": false,
            }])
        );
        // Nothing of where it is kept or where it comes from.
        let text = seen.to_string();
        assert!(!text.contains("huggingface") && !text.contains(&data.path().to_string_lossy().into_owned()), "{text}");
        let device: std::collections::BTreeSet<&str> = seen["device"].as_object().unwrap().keys().map(String::as_str).collect();
        assert_eq!(device, ["chip", "freeBytes", "memoryBytes", "name"].into());
        assert!(seen["device"]["freeBytes"].as_u64().unwrap() > 0);

        // A computer that cannot run one is offered none, and one with no data folder has none.
        let cannot = serde_json::to_value(overview(&downloads, Some(data.path()), false)).unwrap();
        assert_eq!((&cannot["supported"], &cannot["models"]), (&json!(false), &json!([])));
        assert_eq!(serde_json::to_value(overview(&downloads, None, true)).unwrap()["models"], json!([]));
    }

    #[test]
    fn an_action_answers_whether_it_happened_and_where_the_model_stands() {
        let data = tempfile::tempdir().unwrap();
        let root = store::root(data.path());
        let downloads = Downloads::default();
        let model = manifest::find("parakeet-v3").unwrap();
        let done = answer(&downloads, &root, model, Ok(()));
        assert_eq!((&done["ok"], &done["code"], &done["model"]["state"]), (&json!(true), &Value::Null, &json!("absent")));
        let refused = answer(&downloads, &root, model, Err(Code::NoSpace));
        assert_eq!((&refused["ok"], &refused["code"], &refused["model"]["id"]), (&json!(false), &json!("no_space"), &json!("parakeet-v3")));
        assert_eq!(refusal(Code::UnknownModel), json!({ "ok": false, "code": "unknown_model", "model": null }));
        // An id is looked up, never used: nothing a page sends becomes a path.
        assert_eq!(act("../../etc", |_, _| Ok(()))["code"], if available() { "unknown_model" } else { "unsupported" });
    }

    #[test]
    fn a_model_is_asked_only_for_the_job_it_does_and_only_for_words_that_could_be_a_pieces() {
        // Whatever else is wrong, the wrong model for a job is not looked for on the disk.
        let refused = if available() { Code::UnknownModel } else { Code::Unsupported };
        assert_eq!(ready_for(JOB_EDGES, "grant", "piece.mp3", "parakeet-v3").unwrap_err(), refused);
        assert_eq!(ready_for(JOB_TRANSCRIPTS, "grant", "piece.mp3", "wav2vec2-base-960h").unwrap_err(), refused);
        assert_eq!(ready_for(JOB_EDGES, "grant", "piece.mp3", "made-up").unwrap_err(), refused);
        assert_eq!(start_edges("grant", "piece.mp3", "parakeet-v3", Vec::new()).unwrap_err(), refused);

        let word = |text: &str| speech::Word { text: text.into(), start: 0.0, end: 0.1, sound_end: None };
        assert!(believable(&[]) && believable(&[word("so"), word(&"a".repeat(MAX_WORD_BYTES))]));
        assert!(!believable(&[word(&"a".repeat(MAX_WORD_BYTES + 1))]));
        assert!(believable(&vec![word("so"); MAX_WORDS]) && !believable(&vec![word("so"); MAX_WORDS + 1]));
        // Refused before anything is looked up, whatever this computer can do.
        assert_eq!(start_edges("grant", "piece.mp3", "wav2vec2-base-960h", vec![word("so"); MAX_WORDS + 1]).unwrap_err(), Code::Failed);
    }

    #[test]
    fn a_voice_is_a_file_inside_a_granted_folder_or_it_is_not_heard() {
        let data = tempfile::tempdir().unwrap();
        let folder = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(folder.path().join(".duct/voice")).unwrap();
        std::fs::write(folder.path().join(".duct/voice/piece-000.mp3"), b"ID3").unwrap();
        std::fs::write(outside.path().join("secret.mp3"), b"ID3").unwrap();
        let store = grants::Store::in_dir(data.path());
        let grant = store.grant(folder.path(), 1).unwrap();

        let found = granted_file(&store, &grant.id, ".duct/voice/piece-000.mp3").unwrap();
        assert_eq!(found, folder.path().canonicalize().unwrap().join(".duct/voice/piece-000.mp3"));

        let outside_path = outside.path().join("secret.mp3");
        for path in ["../secret.mp3", ".duct/../../secret.mp3", outside_path.to_str().unwrap(), "missing.mp3", ".duct/voice", "", "a\\b.mp3"] {
            assert_eq!(granted_file(&store, &grant.id, path).unwrap_err(), Code::OutsideGrant, "{path}");
        }
        assert_eq!(granted_file(&store, "made-up", ".duct/voice/piece-000.mp3").unwrap_err(), Code::OutsideGrant);
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(outside.path().join("secret.mp3"), folder.path().join("link.mp3")).unwrap();
            std::os::unix::fs::symlink(outside.path(), folder.path().join("way-out")).unwrap();
            assert_eq!(granted_file(&store, &grant.id, "link.mp3").unwrap_err(), Code::OutsideGrant);
            assert_eq!(granted_file(&store, &grant.id, "way-out/secret.mp3").unwrap_err(), Code::OutsideGrant);
        }
        store.revoke(&grant.id).unwrap();
        assert_eq!(granted_file(&store, &grant.id, ".duct/voice/piece-000.mp3").unwrap_err(), Code::OutsideGrant);
    }

    #[test]
    fn a_model_is_removed_whole_but_not_while_it_is_hearing_a_recording() {
        let data = tempfile::tempdir().unwrap();
        let root = store::root(data.path());
        let model = download::tests::model_of("tiny-r", "0000000000000000000000000000000000000001", &[("vocab.txt", b"vocab")]);
        let folder = store::folder(&root, model);
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join("vocab.txt"), "vocab").unwrap();
        store::mark_ready(&folder, model).unwrap();
        let downloads = Arc::new(Downloads::default());
        assert_eq!(downloads.status(&root, model).state, "ready");

        // A piece is being heard: the engine waits until the test lets it go.
        struct Waits(std::sync::mpsc::Receiver<()>);
        impl engine::Engine for Waits {
            fn transcribe(&mut self, _: &[f32]) -> Result<Vec<engine::Heard>, Code> {
                let _ = self.0.recv();
                Ok(Vec::new())
            }
        }
        let (go, gate) = std::sync::mpsc::channel();
        let hearing = speech::Registry::for_tests();
        let job = hearing.start(model.label, &folder, |_| Ok(vec![0.0; speech::SAMPLE_RATE]), move |_| Ok(Box::new(Waits(gate)) as Box<dyn engine::Engine>)).unwrap();
        while hearing.view(&job).total == 0 {
            std::thread::sleep(std::time::Duration::from_millis(2));
        }
        assert_eq!(remove(&downloads, &hearing, &root, model), Err(Code::Busy));
        assert!(folder.join("vocab.txt").is_file());

        go.send(()).unwrap();
        assert_eq!(speech::tests::wait_for(&hearing, &job).state, "done");
        assert_eq!(remove(&downloads, &hearing, &root, model), Ok(()));
        assert!(!root.join(model.id).exists());
        assert_eq!(downloads.status(&root, model), download::Status { state: "absent", done_bytes: 0, error: None });
        // Removing what is not there is not an error.
        assert_eq!(remove(&downloads, &hearing, &root, model), Ok(()));
    }

    /// The whole path against the real thing: Hugging Face, the model, a voice.
    ///
    /// ```text
    /// cargo test --lib -- --ignored the_real_model --nocapture
    /// ```
    ///
    /// A person's own copy of the model is used when they have one, and never
    /// touched. Otherwise it is fetched into a folder in the temp directory
    /// that the next run finds again, stopped once part-way to show that the
    /// second start goes on from the piece. Needs `say` and an ffmpeg that
    /// writes MP3.
    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    #[test]
    #[ignore = "downloads 0.66 GB and runs the real model"]
    fn the_real_model_downloads_goes_on_after_a_stop_and_hears_a_voice() {
        use std::process::Command;
        use std::time::{Duration, Instant};

        /// Far enough in that a stop leaves a piece worth going on from.
        const STOP_AFTER: u64 = 96 << 20;
        const A_LONG_PIECE_SECONDS: u32 = 300;
        const SAID: &str = "Um, so today I want to show you, uh, how the new dashboard works. Um, first you connect your accounts, and, uh, then the numbers show up on their own.";
        const HEARD_IN_ORDER: [&str; 7] = ["today", "show", "dashboard", "works", "connect", "accounts", "numbers"];

        let model = manifest::find("parakeet-v3").unwrap();
        let theirs = data_dir().map(|dir| store::root(&dir)).filter(|root| store::is_ready(&store::folder(root, model), model));
        let root = theirs.unwrap_or_else(|| store::root(&std::env::temp_dir().join("duct-local-models-test")));
        let folder = store::folder(&root, model);
        let downloads = Arc::new(Downloads::default());
        let wait_while_downloading = |until: &dyn Fn(&download::Status) -> bool| loop {
            let status = downloads.status(&root, model);
            if status.state != "downloading" || until(&status) {
                return status;
            }
            std::thread::sleep(Duration::from_millis(100));
        };

        if store::is_ready(&folder, model) {
            println!("download: the model is already here, nothing fetched");
        } else {
            let began = Instant::now();
            let here = downloads.status(&root, model).done_bytes;
            assert_eq!(downloads.start(&root, model), Ok(()));
            let part_way = wait_while_downloading(&|status| status.done_bytes >= here.max(STOP_AFTER));
            if part_way.state == "downloading" {
                assert!(downloads.stop(model.id));
                let stopped = downloads.status(&root, model);
                assert_eq!((stopped.state, stopped.error), ("absent", None));
                assert!(stopped.done_bytes >= part_way.done_bytes && stopped.done_bytes < model.bytes());
                println!("download: stopped at {} of {} bytes after {:.1} s; row = {}", stopped.done_bytes, model.bytes(), began.elapsed().as_secs_f64(), serde_json::to_string(&row(&downloads, &root, model)).unwrap());
                assert_eq!(downloads.start(&root, model), Ok(()));
                std::thread::sleep(Duration::from_secs(2));
                let resumed = downloads.status(&root, model);
                // Going on, not starting again: the count never fell back.
                assert!(resumed.done_bytes >= stopped.done_bytes, "started over: {resumed:?}");
                println!("download: went on from {} bytes; two seconds later row = {}", stopped.done_bytes, serde_json::to_string(&row(&downloads, &root, model)).unwrap());
            }
            let ended = wait_while_downloading(&|_| false);
            assert_eq!(ended, download::Status { state: "ready", done_bytes: model.bytes(), error: None });
            println!("download: every file matched its SHA-256 after {:.1} s in all", began.elapsed().as_secs_f64());
        }
        println!("local_models() = {}", serde_json::to_string(&overview(&downloads, root.parent(), true)).unwrap());
        println!("local_model_get() = {}", answer(&downloads, &root, model, Ok(())));

        // A voice with fillers in it, as the editor's `audio` job would leave it.
        let ffmpeg = crate::editor::helper::ffmpeg().expect("an ffmpeg to make and decode the voice");
        let granted = tempfile::tempdir().unwrap();
        let run = |program: &std::path::Path, args: &[&str]| {
            let done = Command::new(program).args(args).current_dir(granted.path()).output().unwrap();
            assert!(done.status.success(), "{program:?} {args:?}: {}", String::from_utf8_lossy(&done.stderr));
        };
        run(std::path::Path::new("/usr/bin/say"), &["-o", "said.aiff", SAID]);
        let mp3 = ["-ar", "16000", "-ac", "1", "-c:a", "libmp3lame", "-b:a", "48k"];
        run(&ffmpeg, &[&["-v", "error", "-i", "said.aiff"], &mp3[..], &["piece-000.mp3"]].concat());
        let long = A_LONG_PIECE_SECONDS.to_string();
        run(&ffmpeg, &[&["-v", "error", "-stream_loop", "-1", "-i", "piece-000.mp3", "-t", &long], &mp3[..], &["piece-001.mp3"]].concat());

        let data = tempfile::tempdir().unwrap();
        let grants = grants::Store::in_dir(data.path());
        let grant = grants.grant(granted.path(), 1).unwrap();
        let registry = speech::Registry::for_tests();
        let decode = |file: &std::path::Path| speech::decode(&ffmpeg, file, &std::sync::atomic::AtomicBool::new(false)).unwrap();
        let hear = |path: &str| {
            let file = granted_file(&grants, &grant.id, path).unwrap();
            let seconds = decode(&file).len() as f64 / speech::SAMPLE_RATE as f64;
            let ffmpeg = ffmpeg.clone();
            let began = Instant::now();
            let job = registry.start(model.label, &folder, move |stop| speech::decode(&ffmpeg, &file, stop), |folder| engine::load(model.engine, folder)).unwrap();
            let view = speech::tests::wait_for(&registry, &job);
            let took = began.elapsed().as_secs_f64();
            assert_eq!((view.state, view.error, view.done), ("done", None, view.total), "{path}");
            (view, seconds, took)
        };
        let plain = |word: &speech::Word| word.text.to_lowercase().trim_matches(|c: char| !c.is_alphanumeric()).to_string();
        // Megabytes as a disk's are counted, like the download's 0.66 GB.
        let peak_mb = || peak_bytes() as f64 / 1e6;
        let before = peak_mb();
        let began = Instant::now();
        drop(engine::load(model.engine, &folder).unwrap());
        println!("memory: {before:.0} MB before the model, {:.0} MB at most while loading it ({:.2} s)", peak_mb(), began.elapsed().as_secs_f64());

        let (short, seconds, took) = hear("piece-000.mp3");
        let words = short.words.clone().unwrap();
        println!("said:  {SAID}");
        println!("heard: {}", words.iter().map(|word| word.text.as_str()).collect::<Vec<_>>().join(" "));
        println!("words: {}", serde_json::to_string(&words).unwrap());
        println!("local_speech_job() = {}", serde_json::to_string(&speech::JobView { words: Some(words[..3.min(words.len())].to_vec()), ..short }).unwrap());
        let fillers: Vec<String> = words.iter().map(plain).filter(|word| ["um", "uh"].contains(&word.as_str())).collect();
        println!("fillers kept: {} of 4 said ({})", fillers.len(), fillers.join(", "));
        println!("short piece: {seconds:.1} s of voice in {took:.2} s, model load included: {:.0}x real time; memory at most {:.0} MB", seconds / took, peak_mb());
        let mut at = 0;
        for expected in HEARD_IN_ORDER {
            at += words[at..].iter().position(|word| plain(word) == expected).unwrap_or_else(|| panic!("{expected} was not heard in its place")) + 1;
        }
        assert!(words.windows(2).all(|pair| pair[0].start <= pair[1].start && pair[0].end <= pair[1].end));
        assert!(words.iter().all(|word| word.start <= word.end && word.end <= seconds + 0.5));

        // A whole piece of a recording, with the model already in memory.
        let (long, seconds, took) = hear("piece-001.mp3");
        let words = long.words.unwrap();
        let said_times = seconds / (decode(&granted.path().join("piece-000.mp3")).len() as f64 / speech::SAMPLE_RATE as f64);
        println!(
            "long piece: {seconds:.1} s of voice ({} windows, {} words, the sentence about {said_times:.0} times) in {took:.2} s, model in memory: {:.0}x real time; memory at most {:.0} MB",
            long.total,
            words.len(),
            seconds / took,
            peak_mb()
        );
        assert_eq!(long.total, speech::plan(A_LONG_PIECE_SECONDS as usize * speech::SAMPLE_RATE).len());
        assert!(words.windows(2).all(|pair| pair[0].start <= pair[1].start), "a word out of order where two windows meet");
        let dashboards = words.iter().filter(|word| plain(word) == "dashboard").count() as f64;
        // Each time it was said, heard once: nothing lost or doubled at a window's edge.
        assert!((dashboards - said_times).abs() <= 1.0, "dashboard heard {dashboards} times in {said_times:.1} sayings");

        // What the manifest tells a page this model needs is this number,
        // rounded up. It moves a little from run to run; well past the
        // manifest's means the figure there is stale: measure and pin again.
        let peak = peak_bytes();
        println!("memory_bytes: this run peaked at {peak} bytes; the manifest says {}", model.memory_bytes);
        assert!(peak <= model.memory_bytes + model.memory_bytes / 10, "the model took {peak} bytes; the manifest promises a page {}", model.memory_bytes);
    }

    /// The most memory this process has held so far, so a line that prints it
    /// says what the step before it took it to.
    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    fn peak_bytes() -> u64 {
        // SAFETY: `getrusage` fills the struct it is handed.
        let usage = unsafe {
            let mut usage: libc::rusage = std::mem::zeroed();
            libc::getrusage(libc::RUSAGE_SELF, &mut usage);
            usage
        };
        // Bytes on a Mac.
        usage.ru_maxrss as u64
    }

    /// One press, as a person makes it: the transcript model arrives, brings
    /// the one that finds each word's edges, and that one places a voice.
    /// What `download`'s and `speech`'s tests show with stand-ins, with the
    /// real files and the real engines:
    ///
    /// ```text
    /// cargo test --lib -- --ignored the_real_set_up --nocapture
    /// ```
    ///
    /// Both models go into a folder in the temp directory that the next run
    /// finds again. Needs `say` (it writes a file; nothing is played) and an
    /// ffmpeg that writes MP3. The placing runs first, before the transcript
    /// model is ever loaded, so the memory it prints is the placing model's own.
    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    #[test]
    #[ignore = "downloads 1 GB and runs both real models"]
    fn the_real_set_up_brings_the_model_that_places_words_and_it_leaves_another_language_alone() {
        use std::process::Command;
        use std::time::{Duration, Instant};

        const A_LONG_PIECE_SECONDS: u32 = 300;
        const SAID: &str = "Um, so today I want to show you, uh, how the new dashboard works. Um, first you connect your accounts, and, uh, then the numbers show up on their own.";
        const DICHO: &str = "Hoy quiero enseñaros cómo funciona el nuevo panel. Primero conectáis vuestras cuentas, y después los números aparecen solos, sin tener que hacer nada más.";
        const A_SPANISH_VOICE: &str = "Eddy (Spanish (Spain))";

        let speech_model = manifest::find("parakeet-v3").unwrap();
        let edges_model = manifest::find(speech_model.brings.unwrap()).unwrap();
        let root = store::root(&std::env::temp_dir().join("duct-local-models-test"));
        let (speech_folder, edges_folder) = (store::folder(&root, speech_model), store::folder(&root, edges_model));
        let downloads = Arc::new(Downloads::default());

        if store::is_ready(&speech_folder, speech_model) && store::is_ready(&edges_folder, edges_model) {
            println!("download: both models are already here, nothing fetched");
        } else {
            let began = Instant::now();
            // Pressed on the first: nobody asks for the second.
            let pressed = if store::is_ready(&speech_folder, speech_model) { edges_model } else { speech_model };
            assert_eq!(downloads.start(&root, pressed), Ok(()));
            let mut came_by_itself = false;
            loop {
                let (first, second) = (downloads.status(&root, speech_model), downloads.status(&root, edges_model));
                came_by_itself |= downloads.chained(edges_model.id);
                assert!(first.state != "failed" && second.state != "failed", "{first:?} {second:?}");
                if first.state == "ready" && second.state == "ready" {
                    break;
                }
                std::thread::sleep(Duration::from_millis(100));
            }
            assert_eq!(came_by_itself, pressed.id == speech_model.id);
            println!("download: {} bytes in all, every file matched its SHA-256, after {:.1} s; the second came by itself: {came_by_itself}", speech_model.bytes() + edges_model.bytes(), began.elapsed().as_secs_f64());
        }
        println!("local_models() = {}", serde_json::to_string(&overview(&downloads, root.parent(), true)).unwrap());

        let ffmpeg = crate::editor::helper::ffmpeg().expect("an ffmpeg to make and decode the voice");
        let granted = tempfile::tempdir().unwrap();
        let run = |program: &std::path::Path, args: &[&str]| {
            let done = Command::new(program).args(args).current_dir(granted.path()).output().unwrap();
            assert!(done.status.success(), "{program:?} {args:?}: {}", String::from_utf8_lossy(&done.stderr));
        };
        let say = std::path::Path::new("/usr/bin/say");
        let mp3 = ["-ar", "16000", "-ac", "1", "-c:a", "libmp3lame", "-b:a", "48k"];
        run(say, &["-o", "said.aiff", SAID]);
        run(&ffmpeg, &[&["-v", "error", "-i", "said.aiff"], &mp3[..], &["piece-000.mp3"]].concat());
        let long = A_LONG_PIECE_SECONDS.to_string();
        run(&ffmpeg, &[&["-v", "error", "-stream_loop", "-1", "-i", "piece-000.mp3", "-t", &long], &mp3[..], &["piece-001.mp3"]].concat());
        let spanish = Command::new(say).args(["-v", A_SPANISH_VOICE, "-o", "dicho.aiff", DICHO]).current_dir(granted.path()).output().is_ok_and(|done| done.status.success());
        if spanish {
            run(&ffmpeg, &[&["-v", "error", "-i", "dicho.aiff"], &mp3[..], &["piece-es.mp3"]].concat());
        }

        let registry = speech::Registry::for_tests();
        let no_stop = std::sync::atomic::AtomicBool::new(false);
        let seconds_of = |name: &str| speech::decode(&ffmpeg, &granted.path().join(name), &no_stop).unwrap().len() as f64 / speech::SAMPLE_RATE as f64;
        // The words of `text`, spread evenly over `seconds` from `from`: all a
        // page would know of a voice whose transcript came with no times worth the name.
        let spread = |text: &str, from: f64, seconds: f64| -> Vec<speech::Word> {
            let words: Vec<&str> = text.split_whitespace().collect();
            let each = seconds / words.len() as f64;
            words.iter().enumerate().map(|(at, word)| speech::Word { text: word.to_string(), start: from + at as f64 * each, end: from + (at + 1) as f64 * each, sound_end: None }).collect()
        };
        let place = |name: &str, said: Vec<speech::Word>| {
            let (ffmpeg, file) = (ffmpeg.clone(), granted.path().join(name));
            let began = Instant::now();
            let job = registry.start_edges(edges_model.label, &edges_folder, said, move |stop| speech::decode(&ffmpeg, &file, stop), align::load).unwrap();
            (speech::tests::wait_for(&registry, &job), began.elapsed().as_secs_f64())
        };
        let peak_mb = || peak_bytes() as f64 / 1e6;

        // The words of a short voice, known only roughly, are put where they are said.
        let short_seconds = seconds_of("piece-000.mp3");
        let before = peak_mb();
        let (short, took) = place("piece-000.mp3", spread(SAID, 0.0, short_seconds));
        assert_eq!((short.state, short.error), ("done", None));
        let placed = short.words.unwrap();
        println!("said:   {SAID}");
        println!("placed: {}", serde_json::to_string(&placed).unwrap());
        println!("short piece: {short_seconds:.1} s of voice placed in {took:.2} s, model load included; memory {before:.0} MB before, {:.0} MB at most", peak_mb());
        assert_eq!(placed.iter().map(|word| word.text.as_str()).collect::<Vec<_>>(), SAID.split_whitespace().collect::<Vec<_>>());
        assert!(placed.windows(2).all(|pair| pair[0].start <= pair[1].start && pair[0].end <= pair[1].start + 0.001), "a word out of order or over the next");
        assert!(placed.iter().all(|word| word.start <= word.end && word.end <= short_seconds + 0.5));
        // Each word but the last says where its sound ends, inside the word; the last ends with its sound.
        let heard = placed.iter().filter(|word| word.sound_end.is_some()).count();
        let tails: Vec<f64> = placed.iter().filter_map(|word| word.sound_end.map(|at| word.end - at)).collect();
        println!("sound ends: {heard} of {} words; a word's end runs {:.3} s past its sound at most", placed.len(), tails.iter().cloned().fold(0.0, f64::max));
        assert_eq!(heard, placed.len() - 1);
        assert!(placed.iter().all(|word| word.sound_end.is_none_or(|at| word.start <= at && at <= word.end)));
        // The voice pauses at each comma and full stop: a word before one ends well before the next begins.
        let pause_after = |text: &str| placed.iter().position(|word| word.text == text).map(|at| placed[at + 1].start - placed[at].end).unwrap();
        assert!(pause_after("works.") > 0.15, "no pause after the first sentence: {}", pause_after("works."));

        // A whole piece of a recording, the model in memory: how long, and
        // how much memory. Its transcript is the short piece's words said
        // again and again, each time about where they were just found.
        let long_seconds = seconds_of("piece-001.mp3");
        let times = (long_seconds / short_seconds).floor() as usize;
        let said: Vec<speech::Word> = (0..times)
            .flat_map(|at| placed.iter().map(move |word| speech::Word { text: word.text.clone(), start: word.start + at as f64 * short_seconds, end: word.end + at as f64 * short_seconds, sound_end: None }))
            .collect();
        let (long, took) = place("piece-001.mp3", said.clone());
        assert_eq!((long.state, long.error), ("done", None));
        let words = long.words.unwrap();
        assert_eq!(words.len(), said.len());
        assert!(words.windows(2).all(|pair| pair[0].start <= pair[1].start), "a word out of order in the long piece");
        let peak = peak_bytes();
        println!("long piece: {long_seconds:.1} s of voice, {} words, placed in {took:.2} s: {:.0}x real time", words.len(), long_seconds / took);
        println!("memory_bytes: this run peaked at {peak} bytes; the manifest says {}", edges_model.memory_bytes);
        assert!(peak <= edges_model.memory_bytes + edges_model.memory_bytes / 10, "placing took {peak} bytes; the manifest promises a page {}", edges_model.memory_bytes);

        // The same again from the transcript model's own words, as the app does it.
        let hear = |name: &str| {
            let (ffmpeg, file) = (ffmpeg.clone(), granted.path().join(name));
            let job = registry.start(speech_model.label, &speech_folder, move |stop| speech::decode(&ffmpeg, &file, stop), |folder| engine::load(speech_model.engine, folder)).unwrap();
            let view = speech::tests::wait_for(&registry, &job);
            assert_eq!((view.state, view.error), ("done", None), "{name}");
            view.words.unwrap()
        };
        let middle_score = |name: &str, heard: &[speech::Word]| {
            // What the job decides by: how sure the model was of the middle word.
            let wave = speech::decode(&ffmpeg, &granted.path().join(name), &no_stop).unwrap();
            let said: Vec<align::Said> = heard.iter().map(|word| align::Said { text: word.text.clone(), start_ms: (word.start * 1000.0) as i64, end_ms: (word.end * 1000.0) as i64 }).collect();
            let mut listener = align::load(&edges_folder).unwrap();
            let emissions = listener.hear(&wave, &no_stop, &mut |_, _| {}).unwrap();
            let mut scores: Vec<f64> = align::place(&said, &emissions, &wave, &no_stop).unwrap().iter().filter_map(|word| word.score).collect();
            scores.sort_by(f64::total_cmp);
            scores[scores.len() / 2]
        };
        let heard = hear("piece-000.mp3");
        let middle = middle_score("piece-000.mp3", &heard);
        let (english, _) = place("piece-000.mp3", heard.clone());
        println!("english: the middle word's score is {middle}; the job says {} ({:?})", english.state, english.error);
        assert_eq!((english.state, english.error), ("done", None));
        let moved: Vec<f64> = english.words.unwrap().iter().zip(&heard).map(|(now, was)| (now.start - was.start).abs()).collect();
        println!("english: each word's start moved by at most {:.3} s from the transcript's", moved.iter().cloned().fold(0.0, f64::max));

        if spanish {
            let heard = hear("piece-es.mp3");
            println!("dicho:  {DICHO}");
            println!("heard:  {}", heard.iter().map(|word| word.text.as_str()).collect::<Vec<_>>().join(" "));
            let middle = middle_score("piece-es.mp3", &heard);
            let (other, _) = place("piece-es.mp3", heard);
            println!("spanish: the middle word's score is {middle}; the job says {} ({:?})", other.state, other.error);
            assert_eq!((other.state, other.words, other.error), ("failed", None, Some("unclear")));
        } else {
            println!("spanish: no voice named {A_SPANISH_VOICE:?} on this Mac, so not tried");
        }
    }
}
