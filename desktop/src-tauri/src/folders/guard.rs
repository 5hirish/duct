//! Where a path inside an attached folder may point, decided against the disk.
//!
//! The backend already refuses a path with `..`, a backslash, a drive or a NUL
//! before it sends one (`backend/agents/core/device.py`). This is the second
//! check and the one that counts, because only this side can see the real
//! directory: every path is resolved with symlinks followed and must land
//! inside the folder's own canonical root, so a link the folder holds to
//! `~/.ssh` is refused like any other way out.
//!
//! One place inside a folder is still not the folder's: the app's own data
//! folder (`app_folder`). A person may attach a folder that holds it, her
//! home folder say, and that is not her handing a page the models this
//! process loads, the database, or the list of grants itself.

use std::path::{Component, Path, PathBuf};

use walkdir::WalkDir;

use super::Code;

/// The app's own data folder as it is on disk, links followed, so it compares
/// with a resolved path. `None` when it is not there, and then nothing is in
/// it to reach. It is there whenever a grant is: the grants are a file in it.
fn app_folder() -> Option<PathBuf> {
    crate::telemetry::default_data_dir().and_then(|dir| dir.canonicalize().ok())
}

/// Whether a resolved path is the app's own folder or something in it. Asked
/// of a path the disk gave, never of one as it was spelled: on a Mac
/// `AI.GETDUCT.DESKTOP` names the same folder, and only the disk says so.
fn is_the_apps(path: &Path, app: Option<&Path>) -> bool {
    app.is_some_and(|app| path.starts_with(app))
}

/// A relative path from the agent, as clean components. Refuses anything that
/// could name a place outside the folder by its spelling alone.
pub fn clean_relative(rel: &str) -> Result<PathBuf, Code> {
    if rel.contains('\0') || rel.contains('\\') {
        return Err(Code::OutsideFolder);
    }
    let mut out = PathBuf::new();
    for part in rel.split('/') {
        match part {
            "" | "." => continue,
            ".." => return Err(Code::OutsideFolder),
            _ => {}
        }
        // A drive ("C:") or any component the platform reads as a root or a
        // prefix is a way out on Windows even with forward slashes.
        let mut comps = Path::new(part).components();
        match (comps.next(), comps.next()) {
            (Some(Component::Normal(_)), None) if !part.contains(':') => out.push(part),
            _ => return Err(Code::OutsideFolder),
        }
    }
    Ok(out)
}

/// The folder's root as it is on disk now. A folder that was moved or deleted
/// since it was granted is not there any more, which is the person's doing and
/// reads as revoked rather than as an error.
pub fn root(granted: &Path) -> Result<PathBuf, Code> {
    let canonical = granted.canonicalize().map_err(|_| Code::Revoked)?;
    if !canonical.is_dir() {
        return Err(Code::Revoked);
    }
    Ok(canonical)
}

/// An existing file or directory inside the folder, symlinks resolved.
pub fn existing(root: &Path, rel: &str) -> Result<PathBuf, Code> {
    existing_but(root, rel, app_folder().as_deref())
}

/// `existing`, with the app's own folder named by the caller. The app's
/// folder reads as outside the attached one, the word a link out of it gets:
/// to the agent it is a place the folder does not reach.
fn existing_but(root: &Path, rel: &str, app: Option<&Path>) -> Result<PathBuf, Code> {
    let clean = clean_relative(rel)?;
    let joined = root.join(&clean);
    let resolved = joined.canonicalize().map_err(|_| Code::NotFound)?;
    if !resolved.starts_with(root) || is_the_apps(&resolved, app) {
        return Err(Code::OutsideFolder);
    }
    Ok(resolved)
}

/// Where a new file goes. The deepest directory that already exists must be
/// inside the folder (symlinks resolved); the directories below it are made
/// one at a time, and the file itself must not exist yet, so a write can never
/// replace something, a link included.
pub fn new_file(root: &Path, rel: &str) -> Result<PathBuf, Code> {
    new_file_but(root, rel, app_folder().as_deref())
}

/// `new_file`, with the app's own folder named by the caller. Nothing is
/// made in it or on the way into it: each directory is checked before the
/// next is made.
fn new_file_but(root: &Path, rel: &str, app: Option<&Path>) -> Result<PathBuf, Code> {
    let clean = clean_relative(rel)?;
    let name = clean.file_name().ok_or(Code::IsDirectory)?.to_owned();
    let parent_rel = clean.parent().map(Path::to_path_buf).unwrap_or_default();

    let mut dir = root.to_path_buf();
    if is_the_apps(&dir, app) {
        return Err(Code::OutsideFolder);
    }
    for part in parent_rel.components() {
        let next = dir.join(part);
        match std::fs::symlink_metadata(&next) {
            Ok(meta) if meta.file_type().is_symlink() => {
                let resolved = next.canonicalize().map_err(|_| Code::NotFound)?;
                if !resolved.starts_with(root) || !resolved.is_dir() {
                    return Err(Code::OutsideFolder);
                }
                dir = resolved;
            }
            // Asked of the disk even though it is no link: the name as it was
            // spelled may differ from the folder's own in its capitals.
            Ok(meta) if meta.is_dir() => dir = next.canonicalize().map_err(|_| Code::NotFound)?,
            Ok(_) => return Err(Code::Exists),
            Err(_) => {
                std::fs::create_dir(&next).map_err(|_| Code::Failed)?;
                dir = next;
            }
        }
        if is_the_apps(&dir, app) {
            return Err(Code::OutsideFolder);
        }
    }
    let target = dir.join(name);
    if std::fs::symlink_metadata(&target).is_ok() {
        return Err(Code::Exists);
    }
    Ok(target)
}

/// Everything under `base`, a path `existing` gave: in name order, so the
/// same folder answers the same way twice, never through a link, and never
/// into the app's own folder.
pub fn walk(base: &Path) -> impl Iterator<Item = walkdir::DirEntry> {
    walk_but(base, app_folder())
}

fn walk_but(base: &Path, app: Option<PathBuf>) -> impl Iterator<Item = walkdir::DirEntry> {
    WalkDir::new(base).follow_links(false).sort_by_file_name().into_iter().filter_entry(move |entry| !is_the_apps(entry.path(), app.as_deref())).flatten()
}

/// The path relative to the folder, with `/` separators, as the agent names it.
pub fn relative_to(root: &Path, path: &Path) -> String {
    path.strip_prefix(root)
        .unwrap_or(path)
        .components()
        .filter_map(|c| match c {
            Component::Normal(part) => part.to_str(),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("/")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp() -> (tempfile::TempDir, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        (dir, root)
    }

    #[test]
    fn a_relative_path_is_cleaned_and_a_way_out_is_refused() {
        assert_eq!(clean_relative("q3//./signups.csv").unwrap(), PathBuf::from("q3/signups.csv"));
        assert_eq!(clean_relative("").unwrap(), PathBuf::new());
        for bad in ["../x", "a/../../x", "a\\b", "C:/Windows", "a\0b", "c:"] {
            assert_eq!(clean_relative(bad).unwrap_err(), Code::OutsideFolder, "{bad}");
        }
    }

    #[test]
    fn an_existing_path_must_resolve_inside_the_folder() {
        let (_d, root) = tmp();
        std::fs::create_dir(root.join("q3")).unwrap();
        std::fs::write(root.join("q3/a.csv"), "x").unwrap();
        assert_eq!(existing(&root, "q3/a.csv").unwrap(), root.join("q3/a.csv"));
        assert_eq!(existing(&root, "missing.csv").unwrap_err(), Code::NotFound);
    }

    #[cfg(unix)]
    #[test]
    fn a_symlink_out_of_the_folder_is_refused_for_reading_and_writing() {
        let (_d, root) = tmp();
        let (_o, outside) = tmp();
        std::fs::write(outside.join("secret"), "s").unwrap();
        std::os::unix::fs::symlink(&outside, root.join("escape")).unwrap();
        std::os::unix::fs::symlink(outside.join("secret"), root.join("link")).unwrap();
        assert_eq!(existing(&root, "escape/secret").unwrap_err(), Code::OutsideFolder);
        assert_eq!(existing(&root, "link").unwrap_err(), Code::OutsideFolder);
        assert_eq!(new_file(&root, "escape/new.txt").unwrap_err(), Code::OutsideFolder);
        assert!(!outside.join("new.txt").exists());
    }

    #[test]
    fn a_new_file_never_replaces_one_and_makes_its_directories() {
        let (_d, root) = tmp();
        std::fs::write(root.join("theirs.csv"), "keep").unwrap();
        assert_eq!(new_file(&root, "theirs.csv").unwrap_err(), Code::Exists);
        let made = new_file(&root, "charts/q3/chart.svg").unwrap();
        assert_eq!(made, root.join("charts/q3/chart.svg"));
        assert!(root.join("charts/q3").is_dir());
        assert_eq!(new_file(&root, "charts").unwrap_err(), Code::Exists);
    }

    /// A home folder with the app's own folder in it, as a person's has.
    fn home_with_the_app_in_it() -> (tempfile::TempDir, PathBuf, PathBuf) {
        let (dir, home) = tmp();
        let app = home.join("Library/Duct");
        std::fs::create_dir_all(app.join("models/tiny")).unwrap();
        std::fs::write(app.join("folders.json"), "[]").unwrap();
        std::fs::write(app.join("models/tiny/vocab.txt"), "vocab").unwrap();
        std::fs::write(home.join("Library/notes.txt"), "hers").unwrap();
        (dir, home, app)
    }

    #[test]
    fn the_apps_own_folder_is_not_reached_through_a_folder_that_holds_it() {
        let (_d, home, app) = home_with_the_app_in_it();
        let apps = Some(app.as_path());
        // Beside it, everything is hers as before.
        assert_eq!(existing_but(&home, "Library/notes.txt", apps).unwrap(), home.join("Library/notes.txt"));
        assert_eq!(new_file_but(&home, "Library/new.txt", apps).unwrap(), home.join("Library/new.txt"));
        // The folder, what is in it, and a new file anywhere under it.
        for path in ["Library/Duct", "Library/Duct/folders.json", "Library/Duct/models/tiny/vocab.txt"] {
            assert_eq!(existing_but(&home, path, apps).unwrap_err(), Code::OutsideFolder, "{path}");
            // Only this check refuses it: with no app folder named, it is a file like any other.
            assert!(existing_but(&home, path, None).is_ok(), "{path}");
        }
        for path in ["Library/Duct/ready", "Library/Duct/models/tiny/encoder.onnx", "Library/Duct/models/other/revision/vocab.txt"] {
            assert_eq!(new_file_but(&home, path, apps).unwrap_err(), Code::OutsideFolder, "{path}");
        }
        // Refused before anything was made on the way.
        assert!(!app.join("models/other").exists());
        // A folder attached inside it, or the folder itself, reaches nothing.
        assert_eq!(existing_but(&app, "folders.json", apps).unwrap_err(), Code::OutsideFolder);
        assert_eq!(new_file_but(&app, "planted.txt", apps).unwrap_err(), Code::OutsideFolder);
        assert_eq!(new_file_but(&app.join("models"), "tiny/ready", apps).unwrap_err(), Code::OutsideFolder);

        // On a disk that takes `DUCT` for `Duct` (a Mac's does), so does this.
        if home.join("library/DUCT").exists() {
            assert_eq!(existing_but(&home, "library/DUCT/folders.json", apps).unwrap_err(), Code::OutsideFolder);
            assert_eq!(new_file_but(&home, "library/DUCT/models/TINY/ready", apps).unwrap_err(), Code::OutsideFolder);
            assert!(!app.join("models/tiny/ready").exists());
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_link_into_the_apps_own_folder_is_no_way_in() {
        let (_d, home, app) = home_with_the_app_in_it();
        let apps = Some(app.as_path());
        std::os::unix::fs::symlink(&app, home.join("shortcut")).unwrap();
        std::os::unix::fs::symlink(app.join("folders.json"), home.join("grants")).unwrap();
        assert_eq!(existing_but(&home, "shortcut/folders.json", apps).unwrap_err(), Code::OutsideFolder);
        assert_eq!(existing_but(&home, "grants", apps).unwrap_err(), Code::OutsideFolder);
        assert_eq!(new_file_but(&home, "shortcut/models/tiny/ready", apps).unwrap_err(), Code::OutsideFolder);
        assert!(!app.join("models/tiny/ready").exists());
    }

    #[test]
    fn a_walk_goes_everywhere_in_the_folder_but_into_the_apps_own() {
        let (_d, home, app) = home_with_the_app_in_it();
        let seen = |app: Option<PathBuf>| walk_but(&home, app).map(|entry| relative_to(&home, entry.path())).filter(|path| !path.is_empty()).collect::<Vec<_>>();
        assert_eq!(seen(Some(app.clone())), ["Library", "Library/notes.txt"]);
        assert_eq!(seen(None).len(), 7, "with no app folder named, all of it is walked");
    }

    #[test]
    fn a_moved_or_deleted_folder_reads_as_revoked() {
        let (dir, root) = tmp();
        drop(dir);
        assert_eq!(super::root(&root).unwrap_err(), Code::Revoked);
    }
}
