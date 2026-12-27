//! How much room is left on a disk.
//!
//! Asked before anything large is written: a recording (`recorder/mac.rs`) and
//! a model (`local_models/`). One place, so both mean the same thing by "free":
//! what this user may still write, not what the volume has.

use std::path::Path;

/// The bytes this user can still write on the volume holding `dir`, which has
/// to exist. `None` when the system will not say.
#[cfg(unix)]
pub fn free_bytes(dir: &Path) -> Option<u64> {
    use std::os::unix::ffi::OsStrExt;
    let dir = std::ffi::CString::new(dir.as_os_str().as_bytes()).ok()?;
    // SAFETY: `dir` is a C string that outlives the call, and the kernel
    // fills the `statvfs` it is handed.
    let stat = unsafe {
        let mut stat: libc::statvfs = std::mem::zeroed();
        if libc::statvfs(dir.as_ptr(), &mut stat) != 0 {
            return None;
        }
        stat
    };
    Some(stat.f_bavail as u64 * stat.f_frsize as u64)
}

/// Nothing on Windows asks yet, so nothing there answers.
#[cfg(not(unix))]
pub fn free_bytes(_dir: &Path) -> Option<u64> {
    None
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    #[test]
    fn a_folder_that_is_there_has_room_and_one_that_is_not_has_no_answer() {
        let dir = tempfile::tempdir().unwrap();
        assert!(free_bytes(dir.path()).is_some_and(|free| free > 0));
        assert_eq!(free_bytes(&dir.path().join("not-made-yet")), None);
    }
}
