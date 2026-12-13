//! One recording added from anywhere on this computer (issue #599): chosen in
//! the system's own dialog, or dropped on the window.
//!
//! A grant is a folder, and a single file in Downloads is no reason to hand
//! over Downloads. So the file is copied into the folder Duct keeps for the
//! project (`grant_home`) and worked on there, and the original is never
//! touched. On a Mac's own disk the copy is a clone: instant, and no space.
//! A file that already sits in a granted folder is used where it is.
//!
//! The page never learns where a file came from. For a drop it is told only
//! what any page is told about a dropped file (its name, size and date), and
//! sends that; the file itself is looked up on the system's drag clipboard,
//! and taken only when all three match. A page that made them up would have to
//! know them, and gets nothing but a copy in Duct's folder of something the
//! person had just dragged.

use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::Deserialize;
use serde_json::{json, Value};
use tauri::AppHandle;

use super::{grant_home, grants, guard, store, Code};

/// Names tried for a recording whose own is taken by another file.
const NAMES: usize = 100;
/// How far apart two systems may round the same file's date.
const SAME_MS: u64 = 1000;

/// A file dropped on the window, as the page's own `File` describes it.
#[derive(Debug, Clone, Deserialize)]
pub struct Dropped {
    name: String,
    size: u64,
    modified: u64,
}

fn modified_ms(meta: &std::fs::Metadata) -> Option<u64> {
    Some(meta.modified().ok()?.duration_since(UNIX_EPOCH).ok()?.as_millis() as u64)
}

impl Dropped {
    /// Whether `file` is the one that was dropped. An accent can be spelled two
    /// ways between the disk and a page (one letter, or a letter and a mark), so
    /// only the letters that have none are held to each other.
    fn is(&self, file: &Path) -> bool {
        let plain = |name: &str| {
            let mut kept = String::new();
            for c in name.chars() {
                if ('\u{300}'..='\u{36f}').contains(&c) {
                    kept.pop();
                } else if c.is_ascii() {
                    kept.push(c);
                }
            }
            kept
        };
        let Ok(meta) = std::fs::metadata(file) else { return false };
        meta.is_file()
            && meta.len() == self.size
            && modified_ms(&meta).is_some_and(|ms| ms.abs_diff(self.modified) <= SAME_MS)
            && file.file_name().and_then(|n| n.to_str()).is_some_and(|name| plain(name) == plain(&self.name))
    }
}

/// The folder this file is already in, when the person has granted it.
fn already_in(store: &grants::Store, file: &Path) -> Option<(grants::GrantView, String)> {
    store.list().into_iter().find_map(|view| {
        let root = guard::root(&store.get(&view.grant_id)?.path).ok()?;
        file.starts_with(&root).then(|| (view, guard::relative_to(&root, file)))
    })
}

/// `name`, or the first of `name 2`, `name 3`… nothing has. A file of the same
/// name, size and date is the same recording added again: `Ok(Err(path))`.
fn free_name(folder: &Path, file: &Path) -> Result<Result<PathBuf, PathBuf>, Code> {
    let stem = file.file_stem().and_then(|s| s.to_str()).ok_or(Code::Failed)?;
    let ending = file.extension().and_then(|s| s.to_str()).ok_or(Code::NotFound)?;
    let stem = stem.trim_start_matches('.');
    let stem = if stem.is_empty() { "Recording" } else { stem };
    let this = std::fs::metadata(file).map_err(|_| Code::NotFound)?;
    for n in 1..=NAMES {
        let name = if n == 1 { format!("{stem}.{ending}") } else { format!("{stem} {n}.{ending}") };
        let to = folder.join(name);
        match std::fs::metadata(&to) {
            Err(_) => return Ok(Ok(to)),
            Ok(there) if there.len() == this.len() && modified_ms(&there) == modified_ms(&this) => return Ok(Err(to)),
            Ok(_) => {}
        }
    }
    Err(Code::Exists)
}

/// Copy a recording into `folder`. It appears there whole or not at all: the
/// copy is made under a hidden name, which no listing shows, and then given
/// its own. Never over a file that is there (`create_new` holds the name).
fn copy_into(folder: &Path, file: &Path) -> Result<PathBuf, Code> {
    let to = match free_name(folder, file)? {
        Ok(to) => to,
        Err(same) => return Ok(same),
    };
    let half = folder.join(format!(".duct-adding-{}", std::process::id()));
    let done = (|| {
        std::fs::copy(file, &half)?;
        // The date is when it was recorded, and the page sorts by it.
        let made = std::fs::metadata(file)?.modified()?;
        std::fs::File::options().write(true).open(&half)?.set_modified(made)?;
        std::fs::File::options().write(true).create_new(true).open(&to)?;
        std::fs::rename(&half, &to)
    })();
    done.map(|()| to).map_err(|_| {
        let _ = std::fs::remove_file(&half);
        Code::Failed
    })
}

/// Put `file` where Duct can work on it: `{ ok, grant, path }`.
fn add(store: &grants::Store, movies: &Path, project: &str, file: &Path) -> Value {
    let added = (|| {
        let file = file.canonicalize().map_err(|_| Code::NotFound)?;
        if !file.is_file() || !crate::media::is_recording(&file) {
            return Err(Code::NotFound);
        }
        if let Some(here) = already_in(store, &file) {
            return Ok(here);
        }
        let home = grant_home(store, movies, project).map_err(|_| Code::Failed)?;
        let root = guard::root(&store.get(&home.grant_id).ok_or(Code::Failed)?.path)?;
        let copy = copy_into(&root, &file)?;
        let rel = guard::relative_to(&root, &copy);
        Ok((home, rel))
    })();
    match added {
        Ok((grant, path)) => json!({ "ok": true, "grant": grant, "path": path }),
        Err(code) => json!({ "ok": false, "code": code.as_str() }),
    }
}

/// Add one recording to a project: the one that was just dropped, or the one
/// the person picks in the system's dialog. `null` when they close it.
#[tauri::command(async)]
pub fn recording_add(app: AppHandle, project: String, dropped: Option<Dropped>) -> Value {
    use tauri::Manager;
    use tauri_plugin_dialog::DialogExt;
    let refuse = |code: Code| json!({ "ok": false, "code": code.as_str() });
    let file = match &dropped {
        Some(dropped) => match dragged().into_iter().find(|file| dropped.is(file)) {
            Some(file) => file,
            None => return refuse(Code::NotFound),
        },
        None => {
            let endings: Vec<String> = crate::media::ENDINGS.iter().flat_map(|e| [e.to_string(), e.to_uppercase()]).collect();
            let endings: Vec<&str> = endings.iter().map(String::as_str).collect();
            let Some(picked) = app.dialog().file().set_title("Add a recording to Duct").add_filter("Recordings", &endings).blocking_pick_file() else {
                return Value::Null;
            };
            match picked.into_path() {
                Ok(path) => path,
                Err(_) => return refuse(Code::Failed),
            }
        }
    };
    match (store(), app.path().video_dir()) {
        (Some(store), Ok(movies)) => add(&store, &movies, &project, &file),
        _ => refuse(Code::Failed),
    }
}

/// Whether a drop on the window can be looked up here. Only a Mac keeps what
/// was dragged where an app can read it afterwards.
pub fn can_drop() -> bool {
    cfg!(target_os = "macos")
}

#[cfg(not(target_os = "macos"))]
fn dragged() -> Vec<PathBuf> {
    Vec::new()
}

/// The files of the last drag, from the system's drag clipboard.
#[cfg(target_os = "macos")]
fn dragged() -> Vec<PathBuf> {
    #[link(name = "AppKit", kind = "framework")]
    extern "C" {
        static NSPasteboardNameDrag: &'static objc2::runtime::AnyObject;
    }
    // SAFETY: a constant AppKit exports, read and never written.
    files_on(unsafe { NSPasteboardNameDrag })
}

/// The files on the pasteboard of this name (an `NSString`).
#[cfg(target_os = "macos")]
fn files_on(name: &objc2::runtime::AnyObject) -> Vec<PathBuf> {
    use objc2::rc::{autoreleasepool, Retained};
    use objc2::runtime::AnyObject;
    use objc2::{class, msg_send};
    // A drag holds what a person could pick up; past this it is not a recording being added.
    const MOST: usize = 50;
    autoreleasepool(|_| {
        // SAFETY: documented AppKit and Foundation calls with the argument and
        // return types they declare; every object that may be nil is an `Option`.
        unsafe {
            let text = |text: &std::ffi::CStr| -> Option<Retained<AnyObject>> { msg_send![class!(NSString), stringWithUTF8String: text.as_ptr()] };
            let board: Option<Retained<AnyObject>> = msg_send![class!(NSPasteboard), pasteboardWithName: name];
            let (Some(kind), Some(board)) = (text(c"public.file-url"), board) else { return Vec::new() };
            let items: Option<Retained<AnyObject>> = msg_send![&*board, pasteboardItems];
            let Some(items) = items else { return Vec::new() };
            let count: usize = msg_send![&*items, count];
            (0..count.min(MOST))
                .filter_map(|index| {
                    let item: Retained<AnyObject> = msg_send![&*items, objectAtIndex: index];
                    let address: Option<Retained<AnyObject>> = msg_send![&*item, stringForType: &*kind];
                    let url: Option<Retained<AnyObject>> = msg_send![class!(NSURL), URLWithString: &*address?];
                    // Finder names a file by its number on the disk; this is the one with a path.
                    let file: Option<Retained<AnyObject>> = msg_send![&*url?, filePathURL];
                    let path: *const std::ffi::c_char = msg_send![&*file?, fileSystemRepresentation];
                    if path.is_null() {
                        return None;
                    }
                    use std::os::unix::ffi::OsStrExt;
                    Some(PathBuf::from(std::ffi::OsStr::from_bytes(std::ffi::CStr::from_ptr(path).to_bytes())))
                })
                .collect()
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Desk {
        _data: tempfile::TempDir,
        movies: tempfile::TempDir,
        downloads: tempfile::TempDir,
        store: grants::Store,
    }

    fn desk() -> Desk {
        let data = tempfile::tempdir().unwrap();
        let store = grants::Store::in_dir(data.path());
        Desk { _data: data, movies: tempfile::tempdir().unwrap(), downloads: tempfile::tempdir().unwrap(), store }
    }

    impl Desk {
        fn file(&self, name: &str, bytes: &[u8]) -> PathBuf {
            let file = self.downloads.path().join(name);
            std::fs::write(&file, bytes).unwrap();
            file
        }
        fn add(&self, file: &Path) -> Value {
            add(&self.store, self.movies.path(), "Solo", file)
        }
        fn home(&self, name: &str) -> PathBuf {
            self.movies.path().join("duct/Solo").join(name)
        }
    }

    fn dropped(file: &Path) -> Dropped {
        let meta = std::fs::metadata(file).unwrap();
        Dropped { name: file.file_name().unwrap().to_str().unwrap().into(), size: meta.len(), modified: modified_ms(&meta).unwrap() }
    }

    #[test]
    fn a_recording_is_copied_into_the_projects_folder_and_the_folder_it_was_in_is_not_granted() {
        let desk = desk();
        let file = desk.file("Zoom call.mp4", b"a call");
        let added = desk.add(&file);
        assert_eq!((added["ok"].as_bool(), added["path"].as_str()), (Some(true), Some("Zoom call.mp4")));
        assert_eq!(std::fs::read(desk.home("Zoom call.mp4")).unwrap(), b"a call");
        assert_eq!(std::fs::read(&file).unwrap(), b"a call");
        assert_eq!(desk.store.list().len(), 1);
        // Its date comes with it: the page shows when it was recorded.
        assert_eq!(modified_ms(&file.metadata().unwrap()), modified_ms(&desk.home("Zoom call.mp4").metadata().unwrap()));
        // Nothing half-made is left beside it.
        assert_eq!(std::fs::read_dir(desk.home("")).unwrap().count(), 1);
    }

    #[test]
    fn the_same_recording_twice_is_one_and_another_of_its_name_never_replaces_it() {
        let desk = desk();
        let file = desk.file("demo.mov", b"first");
        desk.add(&file);
        assert_eq!(desk.add(&file)["path"], "demo.mov");
        std::fs::write(&file, b"a different one").unwrap();
        assert_eq!(desk.add(&file)["path"], "demo 2.mov");
        assert_eq!(std::fs::read(desk.home("demo.mov")).unwrap(), b"first");
    }

    #[test]
    fn one_already_in_a_granted_folder_is_used_where_it_is() {
        let desk = desk();
        std::fs::create_dir(desk.downloads.path().join("takes")).unwrap();
        let file = desk.file("takes/demo.mp4", b"x");
        let grant = desk.store.grant(desk.downloads.path(), 1).unwrap();
        let added = desk.add(&file);
        assert_eq!((added["grant"]["grant_id"].as_str(), added["path"].as_str()), (Some(grant.id.as_str()), Some("takes/demo.mp4")));
        assert!(!desk.home("demo.mp4").exists());
    }

    #[test]
    fn only_a_video_or_a_sound_is_taken() {
        let desk = desk();
        for (name, bytes) in [("notes.txt", &b"private"[..]), ("id_rsa", b"key")] {
            assert_eq!(desk.add(&desk.file(name, bytes))["code"], "not_found", "{name}");
        }
        assert_eq!(desk.add(&desk.downloads.path().join("missing.mp4"))["code"], "not_found");
        assert!(desk.store.list().is_empty());
    }

    #[test]
    fn a_drop_is_taken_only_when_its_name_size_and_date_all_match() {
        let desk = desk();
        let file = desk.file("Vidéo 1.mp4", b"0123");
        let real = dropped(&file);
        assert!(real.is(&file));
        // The same accent, spelled the other way.
        assert!(Dropped { name: "Vide\u{301}o 1.mp4".into(), ..real.clone() }.is(&file));
        assert!(!Dropped { name: "other.mp4".into(), ..real.clone() }.is(&file));
        assert!(!Dropped { size: 5, ..real.clone() }.is(&file));
        assert!(!Dropped { modified: real.modified + 60_000, ..real }.is(&file));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn the_dragged_files_are_read_off_a_pasteboard() {
        use objc2::rc::{autoreleasepool, Retained};
        use objc2::runtime::AnyObject;
        use objc2::{class, msg_send};
        let desk = desk();
        let file = desk.file("Zoom call #2.mp4", b"a call");
        // A board of the test's own: the person's clipboard and drags are not touched.
        autoreleasepool(|_| unsafe {
            let board: Retained<AnyObject> = msg_send![class!(NSPasteboard), pasteboardWithUniqueName];
            let name: Retained<AnyObject> = msg_send![&*board, name];
            let path = std::ffi::CString::new(file.to_str().unwrap()).unwrap();
            let path: Retained<AnyObject> = msg_send![class!(NSString), stringWithUTF8String: path.as_ptr()];
            let url: Retained<AnyObject> = msg_send![class!(NSURL), fileURLWithPath: &*path];
            let urls: Retained<AnyObject> = msg_send![class!(NSArray), arrayWithObject: &*url];
            let _: isize = msg_send![&*board, clearContents];
            let written: bool = msg_send![&*board, writeObjects: &*urls];
            assert!(written);
            assert_eq!(files_on(&name), vec![file.clone()]);
            assert!(dropped(&file).is(&files_on(&name)[0]));
            let _: () = msg_send![&*board, releaseGlobally];
        });
    }
}
