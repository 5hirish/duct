//! Where a model is on disk, and whether all of it is there.
//!
//! ```text
//! <data dir>/models/<id>/<revision>/
//!     vocab.txt                  a file that arrived and matched its hash
//!     encoder-model.int8.onnx.part   one still arriving, kept so it can go on
//!     ready                      the revision, written once every file matched
//! ```
//!
//! A file loses `.part` only after its hash matched (`download::fetch`), and
//! one found under its name by a later run is hashed again before the mark is
//! written (`download::fetch_all`). `ready` is what makes the folder a model:
//! status reads that and four file sizes, never 0.6 GB. So the mark is only
//! as good as the folder is private, which is why no attached folder reaches
//! into the app's own (`folders::guard`).

use std::path::{Path, PathBuf};

use super::manifest::{File, Model};

const MODELS: &str = "models";
const READY: &str = "ready";
const PART: &str = "part";

/// Every model's folder, inside the app's data folder.
pub fn root(data_dir: &Path) -> PathBuf {
    data_dir.join(MODELS)
}

/// This revision of this model. Both names are checked to be plain folder
/// names where they are written (`manifest`'s test).
pub fn folder(root: &Path, model: &Model) -> PathBuf {
    root.join(model.id).join(model.revision)
}

pub fn part(folder: &Path, file: &File) -> PathBuf {
    folder.join(format!("{}.{PART}", file.name))
}

/// The size of a file that is itself here. A link is not: what it points at
/// can be changed after it was checked, so one under a model's name counts as
/// missing and the download puts the real file in its place.
fn size(path: &Path) -> Option<u64> {
    std::fs::symlink_metadata(path).ok().filter(|meta| meta.is_file()).map(|meta| meta.len())
}

/// Whether this file is here under its own name and at its size. That is all
/// a name says: `download::fetch_all` reads the file again before it marks
/// the model.
pub fn arrived(folder: &Path, file: &File) -> bool {
    size(&folder.join(file.name)) == Some(file.bytes)
}

/// How much of the model is here, finished files and pieces of files alike.
pub fn bytes_here(folder: &Path, model: &Model) -> u64 {
    model
        .files
        .iter()
        .map(|file| if arrived(folder, file) { file.bytes } else { size(&part(folder, file)).unwrap_or(0).min(file.bytes) })
        .sum()
}

/// Whether the whole model is here and was checked.
pub fn is_ready(folder: &Path, model: &Model) -> bool {
    std::fs::read_to_string(folder.join(READY)).is_ok_and(|marked| marked.trim() == model.revision)
        && model.files.iter().all(|file| arrived(folder, file))
}

/// Say the model is whole. Called once, after the last file matched.
pub fn mark_ready(folder: &Path, model: &Model) -> std::io::Result<()> {
    std::fs::write(folder.join(READY), model.revision)
}

/// Remove every other revision of this model, once this one is ready: an
/// update to the app that moves a model must not leave the old 0.6 GB behind,
/// and must not take it away before the new one works.
pub fn forget_other_revisions(root: &Path, model: &Model) {
    let Ok(entries) = std::fs::read_dir(root.join(model.id)) else {
        return;
    };
    for entry in entries.flatten() {
        if entry.file_name() != model.revision {
            let _ = remove(&entry.path());
        }
    }
}

/// Remove a model, every revision of it. True when nothing of it is left.
pub fn forget(root: &Path, model: &Model) -> bool {
    let folder = root.join(model.id);
    remove(&folder).is_ok() || !folder.exists()
}

/// A folder and what is in it, or a single file. A link is removed, never followed.
fn remove(path: &Path) -> std::io::Result<()> {
    match std::fs::symlink_metadata(path) {
        Ok(meta) if meta.is_dir() => std::fs::remove_dir_all(path),
        Ok(_) => std::fs::remove_file(path),
        Err(_) => Ok(()),
    }
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;

    /// A model small enough to write in a test: two files of a few bytes.
    pub const TINY: Model = Model::for_tests(
        "tiny",
        "0000000000000000000000000000000000000001",
        &[
            // No hash is read here: this module goes by names and sizes.
            File { name: "vocab.txt", bytes: 5, sha256: "" },
            File { name: "encoder.onnx", bytes: 15, sha256: "" },
        ],
    );

    #[test]
    fn a_model_is_ready_only_when_it_was_marked_and_every_file_is_whole() {
        let data = tempfile::tempdir().unwrap();
        let root = root(data.path());
        let folder = folder(&root, &TINY);
        assert_eq!(folder, data.path().join("models/tiny/0000000000000000000000000000000000000001"));
        std::fs::create_dir_all(&folder).unwrap();
        assert_eq!(bytes_here(&folder, &TINY), 0);

        std::fs::write(folder.join("vocab.txt"), "vocab").unwrap();
        std::fs::write(part(&folder, &TINY.files[1]), "encoder").unwrap();
        assert_eq!(bytes_here(&folder, &TINY), 5 + 7);
        assert!(!is_ready(&folder, &TINY));

        // Whole, but nobody said its hashes matched.
        std::fs::rename(part(&folder, &TINY.files[1]), folder.join("encoder.onnx")).unwrap();
        std::fs::write(folder.join("encoder.onnx"), "encoder weights").unwrap();
        assert_eq!(bytes_here(&folder, &TINY), TINY.bytes());
        assert!(!is_ready(&folder, &TINY));

        mark_ready(&folder, &TINY).unwrap();
        assert!(is_ready(&folder, &TINY));
        // Marked for another revision, or a file cut short since: not a model.
        std::fs::write(folder.join(READY), "0000000000000000000000000000000000000002").unwrap();
        assert!(!is_ready(&folder, &TINY));
        mark_ready(&folder, &TINY).unwrap();
        std::fs::write(folder.join("encoder.onnx"), "enc").unwrap();
        assert!(!is_ready(&folder, &TINY));
    }

    #[test]
    fn an_older_revision_goes_when_asked_and_the_current_one_stays() {
        let data = tempfile::tempdir().unwrap();
        let root = root(data.path());
        let current = folder(&root, &TINY);
        let older = root.join("tiny/an-older-revision");
        let other_model = root.join("another/revision");
        for dir in [&current, &older, &other_model] {
            std::fs::create_dir_all(dir).unwrap();
            std::fs::write(dir.join("vocab.txt"), "vocab").unwrap();
        }
        forget_other_revisions(&root, &TINY);
        assert!(current.join("vocab.txt").is_file());
        assert!(!older.exists());
        assert!(other_model.join("vocab.txt").is_file());

        assert!(forget(&root, &TINY));
        assert!(!root.join("tiny").exists());
        assert!(other_model.join("vocab.txt").is_file());
        // Nothing there is still "nothing left".
        assert!(forget(&root, &TINY));
    }

    #[cfg(unix)]
    #[test]
    fn a_link_under_a_models_name_is_not_the_file() {
        let data = tempfile::tempdir().unwrap();
        let elsewhere = tempfile::tempdir().unwrap();
        let folder = folder(&root(data.path()), &TINY);
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(elsewhere.path().join("vocab.txt"), "vocab").unwrap();
        std::fs::write(elsewhere.path().join("encoder.onnx"), "encoder weights").unwrap();
        // The right names, the right sizes, and somebody else's to change.
        for file in TINY.files {
            std::os::unix::fs::symlink(elsewhere.path().join(file.name), folder.join(file.name)).unwrap();
            assert!(!arrived(&folder, file), "{}", file.name);
        }
        mark_ready(&folder, &TINY).unwrap();
        assert!(!is_ready(&folder, &TINY));
        assert_eq!(bytes_here(&folder, &TINY), 0);
    }

    #[cfg(unix)]
    #[test]
    fn removing_a_model_never_follows_a_link_out_of_it() {
        let data = tempfile::tempdir().unwrap();
        let elsewhere = tempfile::tempdir().unwrap();
        std::fs::write(elsewhere.path().join("keep.txt"), "keep").unwrap();
        let root = root(data.path());
        std::fs::create_dir_all(root.join("tiny")).unwrap();
        std::os::unix::fs::symlink(elsewhere.path(), root.join("tiny/an-older-revision")).unwrap();
        forget_other_revisions(&root, &TINY);
        assert!(!root.join("tiny/an-older-revision").exists());
        assert!(elsewhere.path().join("keep.txt").is_file());
    }
}
