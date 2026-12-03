//! Where a path inside an attached folder may point, decided against the disk.
//!
//! The backend already refuses a path with `..`, a backslash, a drive or a NUL
//! before it sends one (`backend/agents/core/device.py`). This is the second
//! check and the one that counts, because only this side can see the real
//! directory: every path is resolved with symlinks followed and must land
//! inside the folder's own canonical root, so a link the folder holds to
//! `~/.ssh` is refused like any other way out.

use std::path::{Component, Path, PathBuf};

use super::Code;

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
    let clean = clean_relative(rel)?;
    let joined = root.join(&clean);
    let resolved = joined.canonicalize().map_err(|_| Code::NotFound)?;
    if !resolved.starts_with(root) {
        return Err(Code::OutsideFolder);
    }
    Ok(resolved)
}

/// Where a new file goes. The deepest directory that already exists must be
/// inside the folder (symlinks resolved); the directories below it are made
/// one at a time, and the file itself must not exist yet, so a write can never
/// replace something, a link included.
pub fn new_file(root: &Path, rel: &str) -> Result<PathBuf, Code> {
    let clean = clean_relative(rel)?;
    let name = clean.file_name().ok_or(Code::IsDirectory)?.to_owned();
    let parent_rel = clean.parent().map(Path::to_path_buf).unwrap_or_default();

    let mut dir = root.to_path_buf();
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
            Ok(meta) if meta.is_dir() => dir = next,
            Ok(_) => return Err(Code::Exists),
            Err(_) => {
                std::fs::create_dir(&next).map_err(|_| Code::Failed)?;
                dir = next;
            }
        }
    }
    let target = dir.join(name);
    if std::fs::symlink_metadata(&target).is_ok() {
        return Err(Code::Exists);
    }
    Ok(target)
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

    #[test]
    fn a_moved_or_deleted_folder_reads_as_revoked() {
        let (dir, root) = tmp();
        drop(dir);
        assert_eq!(super::root(&root).unwrap_err(), Code::Revoked);
    }
}
