//! The eight things an agent may do in an attached folder, and nothing else.
//!
//! Each returns the JSON the backend's `DeviceBackend` reads
//! (`backend/agents/core/device_backend.py`): `{"ok": true, ...}`, or
//! `{"ok": false, "code": ...}` with one of the codes in `Code`. No path on
//! the disk leaves here: entries and matches are named relative to the folder.
//!
//! What is deliberately missing: any way to run a program, overwriting, and
//! deleting for good. A write makes a new file; an edit changes a file Duct
//! itself made in this folder, or another only once the person said yes on a
//! card (`approved`); a file leaves only for the system Trash, where the
//! person can put it back, and only after the same yes.
//!
//! `bytes` is for the files `read` refuses: a picture or a clip the person asked
//! Duct to use. It hands over one piece at a time, as base64, because an answer
//! travels as JSON and the backend takes no answer over 1 MB.
//!
//! `save` is the other way: a picture or a clip Duct made, put in the folder as a
//! new file so it can be cut together with what is there. Only a media file, only
//! under a name that is free, and the pieces after the first only onto the end of
//! the file Duct itself began.
//!
//! Every walk is bounded, because a folder can be someone's whole home
//! directory: entries listed, files visited, bytes read and matches returned
//! all stop at a cap and say `truncated`. Symlinks are not followed while
//! walking, so a search never leaves the folder through one.
//! Walks go in name order, so the same folder answers the same way twice:
//! the disk's own order differs between file systems (it did between this
//! laptop and CI), and an agent comparing two searches should not see a
//! difference that is only the disk's.

use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

use base64::engine::general_purpose::STANDARD;
use base64::Engine as _;
use serde_json::{json, Value};
use walkdir::WalkDir;

use super::guard;
use super::Code;

/// A file larger than this is not read whole or searched: read it in parts
/// would still mean reading it all to count lines.
pub const MAX_TEXT_BYTES: u64 = 2 * 1024 * 1024;
/// What one read hands back at most, whatever window was asked for. The
/// backend refuses an answer over 1 MB.
pub const MAX_READ_BYTES: usize = 512 * 1024;
/// A file `bytes` will not start on. The backend asks for less (100 MB for a
/// clip, 10 MB for a document its readers turn into text); this is the
/// ceiling whatever is asked.
pub const MAX_FILE_BYTES: u64 = 200 * 1024 * 1024;
/// A line longer than this is cut, as the harness's own reader does.
pub const MAX_LINE_CHARS: usize = 4000;
pub const MAX_LINES: usize = 2000;
pub const MAX_WRITE_BYTES: usize = 5 * 1024 * 1024;
pub const MAX_ENTRIES: usize = 1000;
pub const MAX_VISITED: usize = 20_000;
pub const MAX_MATCHES: usize = 500;

fn fail(code: Code) -> Value {
    json!({ "ok": false, "code": code.as_str() })
}

/// The text of a file, or why not: too large, or not text (a NUL in the first
/// 8 KB, or not UTF-8).
fn read_text(path: &Path) -> Result<String, Code> {
    let meta = std::fs::metadata(path).map_err(|_| Code::NotFound)?;
    if meta.is_dir() {
        return Err(Code::IsDirectory);
    }
    if meta.len() > MAX_TEXT_BYTES {
        return Err(Code::TooLarge);
    }
    let mut bytes = Vec::with_capacity(meta.len() as usize);
    std::fs::File::open(path)
        .and_then(|f| f.take(MAX_TEXT_BYTES + 1).read_to_end(&mut bytes))
        .map_err(|_| Code::Failed)?;
    if bytes.iter().take(8192).any(|b| *b == 0) {
        return Err(Code::NotText);
    }
    String::from_utf8(bytes).map_err(|_| Code::NotText)
}

fn cut(line: &str) -> String {
    if line.chars().count() <= MAX_LINE_CHARS {
        line.to_string()
    } else {
        line.chars().take(MAX_LINE_CHARS).collect()
    }
}

pub fn ls(root: &Path, rel: &str) -> Value {
    let dir = match guard::existing(root, rel) {
        Ok(p) => p,
        Err(code) => return fail(code),
    };
    if !dir.is_dir() {
        return fail(Code::NotFound);
    }
    let Ok(read) = std::fs::read_dir(&dir) else { return fail(Code::Failed) };
    let mut entries = Vec::new();
    let mut truncated = false;
    for entry in read.flatten() {
        if entries.len() >= MAX_ENTRIES {
            truncated = true;
            break;
        }
        let Ok(meta) = entry.metadata() else { continue };
        let mut item = json!({
            "path": guard::relative_to(root, &entry.path()),
            "is_dir": meta.is_dir(),
        });
        if meta.is_file() {
            item["size"] = json!(meta.len());
        }
        entries.push(item);
    }
    entries.sort_by(|a, b| a["path"].as_str().cmp(&b["path"].as_str()));
    json!({ "ok": true, "entries": entries, "truncated": truncated })
}

pub fn read(root: &Path, rel: &str, offset: usize, limit: usize) -> Value {
    let path = match guard::existing(root, rel) {
        Ok(p) => p,
        Err(code) => return fail(code),
    };
    let text = match read_text(&path) {
        Ok(t) => t,
        Err(code) => return fail(code),
    };
    let lines: Vec<&str> = text.lines().collect();
    let total = lines.len();
    let limit = limit.clamp(1, MAX_LINES);
    if total == 0 || offset >= total {
        return json!({ "ok": true, "content": "" });
    }
    let mut out = String::new();
    let mut end = offset;
    for line in &lines[offset..(offset + limit).min(total)] {
        let piece = cut(line);
        if !out.is_empty() && out.len() + piece.len() + 1 > MAX_READ_BYTES {
            break;
        }
        if !out.is_empty() {
            out.push('\n');
        }
        out.push_str(&piece);
        end += 1;
    }
    json!({
        "ok": true,
        "content": out,
        "start_line": offset + 1,
        "end_line": end,
        "total_lines": total,
    })
}

/// One piece of a file as it is on the disk, with the whole file's size, so the
/// backend knows how many more to ask for and can tell when it changed.
pub fn bytes(root: &Path, rel: &str, offset: u64, limit: usize) -> Value {
    let path = match guard::existing(root, rel) {
        Ok(p) => p,
        Err(code) => return fail(code),
    };
    let Ok(meta) = std::fs::metadata(&path) else { return fail(Code::NotFound) };
    if meta.is_dir() {
        return fail(Code::IsDirectory);
    }
    // A pipe or a device has no size and may never end.
    if !meta.is_file() {
        return fail(Code::Failed);
    }
    if meta.len() > MAX_FILE_BYTES {
        return fail(Code::TooLarge);
    }
    let mut piece = Vec::new();
    let read = std::fs::File::open(&path).and_then(|mut f| {
        f.seek(SeekFrom::Start(offset))?;
        f.take(limit.clamp(1, MAX_READ_BYTES) as u64).read_to_end(&mut piece)
    });
    if read.is_err() {
        return fail(Code::Failed);
    }
    json!({ "ok": true, "data": STANDARD.encode(&piece), "size": meta.len() })
}

pub fn write(root: &Path, rel: &str, content: &str) -> Result<String, Value> {
    if content.len() > MAX_WRITE_BYTES {
        return Err(fail(Code::TooLarge));
    }
    let path = guard::new_file(root, rel).map_err(fail)?;
    use std::io::Write;
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)
        .map_err(|e| if e.kind() == std::io::ErrorKind::AlreadyExists { fail(Code::Exists) } else { fail(Code::Failed) })?;
    file.write_all(content.as_bytes()).map_err(|_| fail(Code::Failed))?;
    Ok(guard::relative_to(root, &path))
}

/// The kinds of file `save` makes. A page names the file, so this is what keeps
/// "put my clip in the folder" from being a way to leave a program there.
const SAVED_EXT: [&str; 10] = ["mp4", "mov", "m4v", "webm", "mp3", "wav", "m4a", "png", "jpg", "webp"];

/// One piece of a media file Duct made. The first (`offset` 0) makes the file;
/// each later one goes on the end of it, and only while the file is one Duct
/// began here (`made`) and is exactly as long as the pieces before it.
pub fn save(root: &Path, rel: &str, made: &std::collections::BTreeSet<String>, data: &str, offset: u64) -> Result<String, Value> {
    use std::io::Write;
    let known = Path::new(rel)
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| SAVED_EXT.contains(&e.to_ascii_lowercase().as_str()));
    if !known {
        return Err(fail(Code::Failed));
    }
    let piece = STANDARD.decode(data).map_err(|_| fail(Code::Failed))?;
    if piece.is_empty() || piece.len() > MAX_READ_BYTES || offset + piece.len() as u64 > MAX_FILE_BYTES {
        return Err(fail(Code::TooLarge));
    }
    if offset == 0 {
        let path = guard::new_file(root, rel).map_err(fail)?;
        let mut file = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
            .map_err(|e| if e.kind() == std::io::ErrorKind::AlreadyExists { fail(Code::Exists) } else { fail(Code::Failed) })?;
        file.write_all(&piece).map_err(|_| fail(Code::Failed))?;
        return Ok(guard::relative_to(root, &path));
    }
    let path = guard::existing(root, rel).map_err(fail)?;
    let name = guard::relative_to(root, &path);
    if !made.contains(&name) {
        return Err(fail(Code::NotYours));
    }
    if std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0) != offset {
        return Err(fail(Code::Failed));
    }
    std::fs::OpenOptions::new()
        .append(true)
        .open(&path)
        .and_then(|mut f| f.write_all(&piece))
        .map_err(|_| fail(Code::Failed))?;
    Ok(name)
}

/// Replace text in a file. `made` is the grant's list of files Duct made;
/// any other file needs `approved`, the person's yes on the card. The text is
/// matched first, so the person is never asked about an edit that could not
/// apply.
pub fn edit(root: &Path, rel: &str, made: &std::collections::BTreeSet<String>, old: &str, new: &str, all: bool, approved: bool) -> Value {
    let path = match guard::existing(root, rel) {
        Ok(p) => p,
        Err(code) => return fail(code),
    };
    let text = match read_text(&path) {
        Ok(t) => t,
        Err(code) => return fail(code),
    };
    if old.is_empty() {
        return fail(Code::NoMatch);
    }
    let count = text.matches(old).count();
    if count == 0 || (count > 1 && !all) {
        return fail(Code::NoMatch);
    }
    if !approved && !made.contains(&guard::relative_to(root, &path)) {
        return fail(Code::NotYours);
    }
    let changed = if all { text.replace(old, new) } else { text.replacen(old, new, 1) };
    if changed.len() > MAX_WRITE_BYTES {
        return fail(Code::TooLarge);
    }
    if std::fs::write(&path, changed).is_err() {
        return fail(Code::Failed);
    }
    json!({ "ok": true, "occurrences": if all { count } else { 1 } })
}

/// Move one file to the system Trash, where the person can put it back. Only
/// a file: a folder holds more than one card can show. Called only after the
/// person approved this file on a card in the chat.
pub fn trash(root: &Path, rel: &str) -> Value {
    let path = match guard::existing(root, rel) {
        Ok(p) => p,
        Err(code) => return fail(code),
    };
    if path.is_dir() {
        return fail(Code::IsDirectory);
    }
    match move_to_trash(&path) {
        Ok(()) => json!({ "ok": true }),
        Err(_) => fail(Code::Failed),
    }
}

#[cfg(target_os = "macos")]
fn move_to_trash(path: &Path) -> Result<(), trash::Error> {
    // NSFileManager rather than the crate's default, Finder over Apple
    // Events: that asks the person to let Duct control Finder, a scarier
    // prompt than the card they just answered.
    use trash::macos::{DeleteMethod, TrashContextExtMacos};
    let mut context = trash::TrashContext::default();
    context.set_delete_method(DeleteMethod::NsFileManager);
    context.delete(path)
}

#[cfg(not(target_os = "macos"))]
fn move_to_trash(path: &Path) -> Result<(), trash::Error> {
    trash::delete(path)
}

/// Files under the folder (or a directory in it) whose path matches a glob
/// such as `**/*.csv`, relative to where the search starts. With `stat`, each
/// file also says how big it is and when it last changed (milliseconds since
/// 1970), for a page that lists them for a person. An agent's search leaves it
/// off: two numbers on every match are words a model pays to read.
pub fn glob(root: &Path, rel: &str, pattern: &str, stat: bool) -> Value {
    let base = match guard::existing(root, rel) {
        Ok(p) => p,
        Err(code) => return fail(code),
    };
    let Ok(matcher) = glob::Pattern::new(pattern.trim_start_matches('/')) else {
        return json!({ "ok": true, "matches": [] });
    };
    let options = glob::MatchOptions { case_sensitive: true, require_literal_separator: false, require_literal_leading_dot: false };
    let mut matches = Vec::new();
    let mut truncated = false;
    for (visited, entry) in WalkDir::new(&base).follow_links(false).sort_by_file_name().into_iter().flatten().enumerate() {
        if visited >= MAX_VISITED || matches.len() >= MAX_ENTRIES {
            truncated = true;
            break;
        }
        let below = guard::relative_to(&base, entry.path());
        if below.is_empty() || !matcher.matches_with(&below, options) {
            continue;
        }
        let mut item = json!({
            "path": guard::relative_to(root, entry.path()),
            "is_dir": entry.file_type().is_dir(),
        });
        if stat && entry.file_type().is_file() {
            if let Ok(meta) = entry.metadata() {
                item["size"] = json!(meta.len());
                let changed = meta.modified().ok().and_then(|at| at.duration_since(std::time::UNIX_EPOCH).ok());
                if let Some(changed) = changed {
                    item["modified"] = json!(changed.as_millis() as u64);
                }
            }
        }
        matches.push(item);
    }
    json!({ "ok": true, "matches": matches, "truncated": truncated })
}

/// Lines containing `pattern`, literally: a pattern is never a regular
/// expression here, so no search can be made to run for ever.
pub fn grep(root: &Path, rel: &str, pattern: &str, glob_filter: Option<&str>, max_count: Option<usize>) -> Value {
    let base = match guard::existing(root, rel) {
        Ok(p) => p,
        Err(code) => return fail(code),
    };
    if pattern.is_empty() {
        return json!({ "ok": true, "matches": [] });
    }
    let filter = glob_filter.and_then(|g| glob::Pattern::new(g).ok());
    let cap = max_count.unwrap_or(MAX_MATCHES).min(MAX_MATCHES);
    let mut matches = Vec::new();
    let mut truncated = false;
    'walk: for (visited, entry) in WalkDir::new(&base).follow_links(false).sort_by_file_name().into_iter().flatten().enumerate() {
        if visited >= MAX_VISITED {
            truncated = true;
            break;
        }
        if !entry.file_type().is_file() {
            continue;
        }
        if let Some(f) = &filter {
            let name = entry.file_name().to_string_lossy();
            if !f.matches(&name) && !f.matches(&guard::relative_to(&base, entry.path())) {
                continue;
            }
        }
        let Ok(text) = read_text(entry.path()) else { continue };
        for (i, line) in text.lines().enumerate() {
            if line.contains(pattern) {
                if matches.len() >= cap {
                    truncated = true;
                    break 'walk;
                }
                matches.push(json!({
                    "path": guard::relative_to(root, entry.path()),
                    "line": i + 1,
                    "text": cut(line),
                }));
            }
        }
    }
    json!({ "ok": true, "matches": matches, "truncated": truncated })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;

    fn folder() -> (tempfile::TempDir, std::path::PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        std::fs::create_dir(root.join("q3")).unwrap();
        std::fs::write(root.join("q3/signups.csv"), "week,signups\n35,790\n36,812").unwrap();
        std::fs::write(root.join("plan.md"), "signups target 900").unwrap();
        std::fs::write(root.join("logo.png"), [0x89, b'P', b'N', b'G', 0, 1, 2]).unwrap();
        (dir, root)
    }

    #[test]
    fn listing_names_entries_inside_the_folder_and_never_the_disk() {
        let (_d, root) = folder();
        let out = ls(&root, "");
        assert_eq!(out["ok"], true);
        let paths: Vec<_> = out["entries"].as_array().unwrap().iter().map(|e| e["path"].as_str().unwrap().to_string()).collect();
        assert_eq!(paths, ["logo.png", "plan.md", "q3"]);
        assert!(!out.to_string().contains(&*root.to_string_lossy()));
    }

    #[test]
    fn reading_returns_a_window_with_its_line_numbers() {
        let (_d, root) = folder();
        let out = read(&root, "q3/signups.csv", 1, 1);
        assert_eq!(out["content"], "35,790");
        assert_eq!((out["start_line"].as_u64(), out["end_line"].as_u64(), out["total_lines"].as_u64()), (Some(2), Some(2), Some(3)));
        assert_eq!(read(&root, "q3/signups.csv", 9, 5)["content"], "");
    }

    #[test]
    fn a_binary_a_folder_and_a_missing_file_are_said_by_code() {
        let (_d, root) = folder();
        assert_eq!(read(&root, "logo.png", 0, 10)["code"], "not_text");
        assert_eq!(read(&root, "q3", 0, 10)["code"], "is_directory");
        assert_eq!(read(&root, "nope.csv", 0, 10)["code"], "not_found");
        assert_eq!(read(&root, "../etc/passwd", 0, 10)["code"], "outside_folder");
    }

    #[test]
    fn a_files_bytes_come_in_pieces_that_join_into_the_file() {
        let (_d, root) = folder();
        let file: Vec<u8> = (0..MAX_READ_BYTES + 10).map(|i| (i % 251) as u8).collect();
        std::fs::write(root.join("demo.mp4"), &file).unwrap();
        let mut whole = Vec::new();
        while whole.len() < file.len() {
            // Asking for more than a piece still gets a piece.
            let out = bytes(&root, "demo.mp4", whole.len() as u64, usize::MAX);
            assert_eq!(out["size"].as_u64(), Some(file.len() as u64));
            let piece = STANDARD.decode(out["data"].as_str().unwrap()).unwrap();
            assert!(!piece.is_empty() && piece.len() <= MAX_READ_BYTES);
            whole.extend(piece);
        }
        assert!(whole == file);
        assert_eq!(bytes(&root, "demo.mp4", file.len() as u64 + 5, 10)["data"], "", "past the end is empty, not an error");
    }

    #[test]
    fn bytes_are_held_to_the_folder_like_everything_else() {
        let (_d, root) = folder();
        assert_eq!(bytes(&root, "../etc/passwd", 0, 10)["code"], "outside_folder");
        assert_eq!(bytes(&root, "q3", 0, 10)["code"], "is_directory");
        assert_eq!(bytes(&root, "nope.png", 0, 10)["code"], "not_found");
        // A file of a size nobody writes by hand, without writing it.
        std::fs::File::create(root.join("huge.mov")).unwrap().set_len(MAX_FILE_BYTES + 1).unwrap();
        assert_eq!(bytes(&root, "huge.mov", 0, 10)["code"], "too_large");
    }

    #[test]
    fn a_write_makes_a_new_file_and_an_edit_changes_only_what_duct_made() {
        let (_d, root) = folder();
        let made_rel = write(&root, "charts/q3.svg", "<svg>one</svg>").unwrap();
        assert_eq!(made_rel, "charts/q3.svg");
        assert_eq!(write(&root, "plan.md", "gone").unwrap_err()["code"], "exists");
        let made: BTreeSet<String> = [made_rel].into_iter().collect();
        assert_eq!(edit(&root, "charts/q3.svg", &made, "one", "two", false, false)["ok"], true);
        assert_eq!(std::fs::read_to_string(root.join("charts/q3.svg")).unwrap(), "<svg>two</svg>");
        assert_eq!(edit(&root, "plan.md", &made, "900", "1", false, false)["code"], "not_yours");
        assert_eq!(std::fs::read_to_string(root.join("plan.md")).unwrap(), "signups target 900");
        assert_eq!(edit(&root, "charts/q3.svg", &made, "missing", "x", false, false)["code"], "no_match");
    }

    #[test]
    fn a_file_duct_did_not_make_changes_only_with_the_persons_yes_and_only_if_the_edit_applies() {
        let (_d, root) = folder();
        let made = BTreeSet::new();
        assert_eq!(edit(&root, "plan.md", &made, "absent", "1", false, true)["code"], "no_match", "never asked about an edit that cannot apply");
        assert_eq!(edit(&root, "plan.md", &made, "absent", "1", false, false)["code"], "no_match");
        assert_eq!(edit(&root, "plan.md", &made, "900", "1000", false, true)["ok"], true);
        assert_eq!(std::fs::read_to_string(root.join("plan.md")).unwrap(), "signups target 1000");
    }

    #[test]
    fn only_a_file_inside_the_folder_goes_to_the_trash() {
        let (_d, root) = folder();
        assert_eq!(trash(&root, "q3")["code"], "is_directory");
        assert_eq!(trash(&root, "../etc/passwd")["code"], "outside_folder");
        assert_eq!(trash(&root, "nope.md")["code"], "not_found");
        assert!(root.join("q3/signups.csv").exists());
    }

    /// Puts a real file in this computer's Trash, so it runs by hand:
    /// `cargo test --lib folders -- --ignored`.
    #[test]
    #[ignore]
    fn an_approved_file_lands_in_the_trash() {
        let (_d, root) = folder();
        std::fs::write(root.join("duct-trash-test.txt"), "x").unwrap();
        assert_eq!(trash(&root, "duct-trash-test.txt")["ok"], true);
        assert!(!root.join("duct-trash-test.txt").exists());
    }

    #[test]
    fn glob_and_grep_search_inside_the_folder_literally() {
        let (_d, root) = folder();
        let csv = glob(&root, "", "**/*.csv", false);
        let paths: Vec<_> = csv["matches"].as_array().unwrap().iter().map(|m| m["path"].as_str().unwrap()).collect();
        assert_eq!(paths, ["q3/signups.csv"]);
        assert!(csv["matches"][0].get("size").is_none() && csv["matches"][0].get("modified").is_none());
        // Asked for, a file says its size and when it changed; a directory says neither.
        let dated = glob(&root, "", "**", true);
        let file = dated["matches"].as_array().unwrap().iter().find(|m| m["path"] == "q3/signups.csv").unwrap();
        assert_eq!(file["size"].as_u64(), Some(std::fs::metadata(root.join("q3/signups.csv")).unwrap().len()));
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as u64;
        assert!(now.abs_diff(file["modified"].as_u64().unwrap()) < 60_000, "{file}");
        let dir = dated["matches"].as_array().unwrap().iter().find(|m| m["path"] == "q3").unwrap();
        assert!(dir.get("size").is_none() && dir.get("modified").is_none());
        let found = grep(&root, "", "signups", None, None);
        let hits: Vec<_> = found["matches"].as_array().unwrap().iter().map(|m| (m["path"].as_str().unwrap().to_string(), m["line"].as_u64().unwrap())).collect();
        assert_eq!(hits, [("plan.md".to_string(), 1), ("q3/signups.csv".to_string(), 1)]);
        assert!(grep(&root, "", "(a+)+$", None, None)["matches"].as_array().unwrap().is_empty(), "a pattern is text, not a regex");
        assert_eq!(grep(&root, "", "signups", Some("*.csv"), None)["matches"].as_array().unwrap().len(), 1);
    }

    #[cfg(unix)]
    #[test]
    fn a_search_does_not_follow_a_link_out_of_the_folder() {
        let (_d, root) = folder();
        let outside = tempfile::tempdir().unwrap();
        std::fs::write(outside.path().join("secret.txt"), "signups password").unwrap();
        std::os::unix::fs::symlink(outside.path(), root.join("out")).unwrap();
        let found = grep(&root, "", "password", None, None);
        assert!(found["matches"].as_array().unwrap().is_empty());
    }
}
