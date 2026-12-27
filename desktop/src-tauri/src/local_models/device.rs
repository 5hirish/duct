//! What this computer is, for the page that offers it a model.
//!
//! Four facts a person recognises: the name they gave the computer, its chip,
//! its memory, and the room left where models go. Each is asked of the system
//! directly; no program is started for any of them. What a model *needs* is
//! not here: the page compares these with what the backend says about it.

use std::path::Path;

use serde::Serialize;

/// A fact the system would not give reads as empty or zero, which no real
/// computer answers, so the page can tell "unknown" without a second shape.
#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Device {
    pub name: String,
    pub chip: String,
    pub memory_bytes: u64,
    pub free_bytes: u64,
}

/// `models` is where models are kept. It need not exist yet: the room is
/// that of the nearest folder above it that does.
pub fn describe(models: &Path) -> Device {
    Device {
        name: name().unwrap_or_default(),
        chip: chip().unwrap_or_default(),
        memory_bytes: memory_bytes().unwrap_or(0),
        free_bytes: free_bytes(models).unwrap_or(0),
    }
}

pub fn free_bytes(models: &Path) -> Option<u64> {
    models.ancestors().find_map(crate::disk::free_bytes)
}

#[cfg(target_os = "macos")]
fn chip() -> Option<String> {
    crate::macos::sysctl_text(c"machdep.cpu.brand_string")
}

#[cfg(target_os = "macos")]
fn memory_bytes() -> Option<u64> {
    crate::macos::sysctl_u64(c"hw.memsize")
}

/// The name in System Settings → General → Sharing ("Priya's MacBook Air"),
/// or the network's name for this Mac when it has none.
#[cfg(target_os = "macos")]
fn name() -> Option<String> {
    computer_name().or_else(|| crate::macos::sysctl_text(c"kern.hostname"))
}

/// Asked of the system's configuration store, the place `scutil --get
/// ComputerName` reads, without starting `scutil`.
#[cfg(target_os = "macos")]
fn computer_name() -> Option<String> {
    use std::ffi::{c_char, c_void, CStr};

    #[link(name = "SystemConfiguration", kind = "framework")]
    extern "C" {
        fn SCDynamicStoreCopyComputerName(store: *const c_void, encoding: *mut u32) -> *const c_void;
    }
    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFStringGetCString(string: *const c_void, buffer: *mut c_char, size: isize, encoding: u32) -> u8;
        fn CFRelease(object: *const c_void);
    }
    /// `kCFStringEncodingUTF8`.
    const UTF8: u32 = 0x0800_0100;
    /// macOS keeps a computer's name to 63 characters; four bytes each and the ending.
    const ROOM: usize = 256;

    let mut buffer = [0 as c_char; ROOM];
    // SAFETY: a null store means "the default one". The string that comes back
    // is ours to release, which happens on every path once it is not null, and
    // `CFStringGetCString` writes at most `ROOM` bytes, ending included.
    let copied = unsafe {
        let name = SCDynamicStoreCopyComputerName(std::ptr::null(), std::ptr::null_mut());
        if name.is_null() {
            return None;
        }
        let copied = CFStringGetCString(name, buffer.as_mut_ptr(), ROOM as isize, UTF8);
        CFRelease(name);
        copied
    };
    if copied == 0 {
        return None;
    }
    // SAFETY: `CFStringGetCString` said it wrote a C string into `buffer`.
    let text = unsafe { CStr::from_ptr(buffer.as_ptr()) }.to_str().ok()?.trim();
    (!text.is_empty()).then(|| text.to_string())
}

// Models run on a Mac only (`engine.rs`), so nothing reads these elsewhere yet.
#[cfg(not(target_os = "macos"))]
fn name() -> Option<String> {
    None
}

#[cfg(not(target_os = "macos"))]
fn chip() -> Option<String> {
    None
}

#[cfg(not(target_os = "macos"))]
fn memory_bytes() -> Option<u64> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_room_for_models_is_that_of_the_folder_they_will_go_in() {
        let data = tempfile::tempdir().unwrap();
        let not_made_yet = data.path().join("models/parakeet-v3/abc");
        assert!(free_bytes(&not_made_yet).is_some_and(|free| free > 0));
        assert_eq!(free_bytes(&not_made_yet), crate::disk::free_bytes(data.path()));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn this_mac_says_what_it_is() {
        let device = describe(&std::env::temp_dir());
        assert!(!device.name.is_empty());
        assert!(!device.chip.is_empty());
        // Every Mac this runs on has at least 4 GB, and none has a terabyte.
        assert!((4 << 30..1 << 40).contains(&device.memory_bytes), "{}", device.memory_bytes);
        assert!(device.free_bytes > 0);
        #[cfg(target_arch = "aarch64")]
        assert!(device.chip.starts_with("Apple "), "{}", device.chip);
    }

    #[test]
    fn the_page_reads_it_in_its_own_spelling() {
        let device = Device { name: "Priya\u{2019}s MacBook Air".into(), chip: "Apple M1".into(), memory_bytes: 8 << 30, free_bytes: 41_000_000_000 };
        assert_eq!(
            serde_json::to_value(&device).unwrap(),
            serde_json::json!({ "name": "Priya\u{2019}s MacBook Air", "chip": "Apple M1", "memoryBytes": 8_589_934_592u64, "freeBytes": 41_000_000_000u64 })
        );
    }
}
