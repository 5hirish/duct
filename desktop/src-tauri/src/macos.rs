//! Which macOS this is, and whether a release opens on it. Also the kernel's
//! own facts about this Mac (`sysctl_text`, `sysctl_u64`), for whoever needs
//! one (`local_models::device` reads the chip and the memory).
//!
//! The updater compares version numbers and nothing else. Without this, a
//! release that raised `minimumSystemVersion` would be installed over a
//! working app on a Mac that macOS then refuses to start it on. The release's
//! `latest.json` says what it needs (`minimum_macos`, written by
//! `.github/scripts/build-updater-manifest.mjs`).

// Only the updater asks, and a build without it still compiles this.
#![cfg_attr(not(feature = "updater"), allow(dead_code))]

/// The longest of the kernel's texts read here is a chip's name, under 64 bytes.
#[cfg(target_os = "macos")]
const SYSCTL_TEXT_ROOM: usize = 128;

/// One of the kernel's named texts, as `sysctl -n <name>` prints it.
#[cfg(target_os = "macos")]
pub fn sysctl_text(name: &std::ffi::CStr) -> Option<String> {
    let mut buffer = [0u8; SYSCTL_TEXT_ROOM];
    let mut len = buffer.len();
    // SAFETY: the name is a C string, and the kernel writes at most `len`
    // bytes into `buffer`, setting `len` to what it wrote.
    let read = unsafe { libc::sysctlbyname(name.as_ptr(), buffer.as_mut_ptr().cast(), &mut len, std::ptr::null_mut(), 0) };
    if read != 0 {
        return None;
    }
    let text = std::str::from_utf8(&buffer[..len.min(buffer.len())]).ok()?.trim_end_matches('\0').trim();
    (!text.is_empty()).then(|| text.to_string())
}

/// One of the kernel's named 64-bit numbers. `None` for a name that is not one.
#[cfg(target_os = "macos")]
pub fn sysctl_u64(name: &std::ffi::CStr) -> Option<u64> {
    let mut value = 0u64;
    let mut len = std::mem::size_of::<u64>();
    // SAFETY: as above, with a `u64` for the kernel to write into.
    let read = unsafe { libc::sysctlbyname(name.as_ptr(), std::ptr::from_mut(&mut value).cast(), &mut len, std::ptr::null_mut(), 0) };
    (read == 0 && len == std::mem::size_of::<u64>()).then_some(value)
}

/// macOS's version as major and minor, from the kernel: `(15, 2)`.
#[cfg(target_os = "macos")]
pub fn version() -> Option<(u32, u32)> {
    parse(&sysctl_text(c"kern.osproductversion")?)
}

#[cfg(not(target_os = "macos"))]
pub fn version() -> Option<(u32, u32)> {
    None
}

fn parse(text: &str) -> Option<(u32, u32)> {
    let mut parts = text.trim().split('.');
    let major = parts.next()?.parse().ok()?;
    let minor = parts.next().map_or(Some(0), |part| part.parse().ok())?;
    Some((major, minor))
}

/// Whether a release opens on this computer, by what its manifest says.
pub fn opens_here(manifest: &serde_json::Value) -> bool {
    opens_on(manifest, version())
}

/// A release that names no minimum, or a version nobody can read, is offered:
/// every release before 0.10.0 names none, and a Mac that stops hearing about
/// updates over a typo is worse than the case this is for.
fn opens_on(manifest: &serde_json::Value, here: Option<(u32, u32)>) -> bool {
    let needs = manifest.get("minimum_macos").and_then(|v| v.as_str()).and_then(parse);
    match (needs, here) {
        (Some(needs), Some(here)) => here >= needs,
        _ => true,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_release_is_offered_only_where_it_opens() {
        let needs_13 = json!({ "version": "0.10.0", "minimum_macos": "13.0" });
        assert!(!opens_on(&needs_13, Some((12, 7))));
        assert!(opens_on(&needs_13, Some((13, 0))));
        assert!(opens_on(&needs_13, Some((27, 2))));
        assert!(!opens_on(&json!({ "minimum_macos": "14.4" }), Some((14, 3))));
        assert!(opens_on(&json!({ "minimum_macos": "14" }), Some((14, 0))));
    }

    #[test]
    fn a_release_with_no_minimum_and_every_other_system_are_offered_it() {
        assert!(opens_on(&json!({ "version": "0.8.1" }), Some((12, 0))));
        assert!(opens_on(&json!({ "minimum_macos": "soon" }), Some((12, 0))));
        assert!(opens_on(&json!({ "minimum_macos": 13 }), Some((12, 0))));
        // Windows and Linux: there is no macOS to compare with.
        assert!(opens_on(&json!({ "minimum_macos": "13.0" }), None));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn this_mac_says_which_macos_it_is() {
        assert!(version().is_some_and(|(major, _)| major >= 12));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn the_kernel_answers_for_a_name_it_has_and_not_for_one_it_has_not() {
        assert!(sysctl_text(c"kern.ostype").is_some_and(|kind| kind == "Darwin"));
        assert!(sysctl_u64(c"hw.memsize").is_some_and(|bytes| bytes >= 1 << 30));
        assert_eq!(sysctl_text(c"duct.no_such_name"), None);
        assert_eq!(sysctl_u64(c"duct.no_such_name"), None);
        // A text is not a number: the sizes differ, so it is not read as one.
        assert_eq!(sysctl_u64(c"kern.ostype"), None);
    }
}
