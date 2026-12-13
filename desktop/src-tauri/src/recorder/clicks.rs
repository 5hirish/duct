//! Where a person clicks during a take, so the editor can zoom there.
//!
//! **Mouse presses only.** The listener asks macOS for the three kinds of
//! mouse-down and nothing else: no key, no movement, no scroll. The page's
//! clicks screen promises a person that what they type never reaches Duct;
//! `MOUSE_DOWNS` is that promise, and a test holds it.
//!
//! A listen-only event tap: nothing is changed or delayed on its way to the
//! app that was clicked. It needs Input Monitoring, which macOS gives only in
//! System Settings. Without it the tap is made but hears nothing (found on a
//! real Mac, docs/engineering/2026-12-09-native-recorder-spike.md), so this
//! asks whether it is allowed rather than trusting the tap.

use std::ffi::c_void;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::mpsc;
use std::sync::Mutex;
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use super::MAX_CLICKS;

/// The event kinds the tap listens for: left, right and other mouse-down
/// (`kCGEventLeftMouseDown`, `RightMouseDown`, `OtherMouseDown`).
const MOUSE_DOWNS: [u32; 3] = [1, 3, 25];

/// What macOS sends a tap that it switched off, by timeout or by the person.
const TAP_DISABLED: [u32; 2] = [0xFFFF_FFFE, 0xFFFF_FFFF];

/// How often the listening thread looks up to see whether it should stop.
const LOOK_UP: f64 = 0.25;

/// How long a start waits for the listening thread to say it is listening.
const READY_WAIT: Duration = Duration::from_secs(2);

/// The pane of System Settings that holds Input Monitoring's switches.
const SETTINGS_PANE: &str = "x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent";

/// The tap's mask: one bit per kind of event it hears.
pub fn mask() -> u64 {
    MOUSE_DOWNS.iter().map(|kind| 1u64 << kind).fold(0, |all, bit| all | bit)
}

/// Whether macOS lets Duct hear clicks. Reading it never asks.
pub fn allowed() -> bool {
    // SAFETY: takes nothing, returns a bool.
    unsafe { CGPreflightListenEventAccess() }
}

/// Ask for Input Monitoring: macOS adds Duct to the list in System Settings
/// (and, the first time, says so in its own alert), and the pane is opened
/// so the switch is in front of the person. macOS has no prompt that turns
/// it on in place.
pub fn allow() {
    // SAFETY: takes nothing, returns a bool.
    unsafe { CGRequestListenEventAccess() };
    let _ = std::process::Command::new("/usr/bin/open").arg(SETTINGS_PANE).status();
}

/// What was heard: when, and where on the screen, in points.
static HEARD: Mutex<Vec<(Instant, f64, f64)>> = Mutex::new(Vec::new());

/// The tap's port, for the callback to switch it back on if macOS switched it
/// off. A plain number, so the callback never waits on a lock.
static PORT: AtomicUsize = AtomicUsize::new(0);

/// Set when the listening thread should end.
static STOPPING: AtomicBool = AtomicBool::new(false);

static LISTENING: Mutex<Option<JoinHandle<()>>> = Mutex::new(None);

extern "C" fn on_event(_proxy: *const c_void, kind: u32, event: *const c_void, _info: *mut c_void) -> *const c_void {
    if TAP_DISABLED.contains(&kind) {
        let port = PORT.load(Ordering::SeqCst);
        if port != 0 {
            // SAFETY: the port is the live tap this callback belongs to.
            unsafe { CGEventTapEnable(port as *const c_void, true) };
        }
        return event;
    }
    let at = Instant::now();
    // SAFETY: `event` is the event macOS handed this callback.
    let point = unsafe { CGEventGetLocation(event) };
    if let Ok(mut heard) = HEARD.lock() {
        // Bounded, like everything the shell keeps for a page.
        if heard.len() < MAX_CLICKS {
            heard.push((at, point.x, point.y));
        }
    }
    event
}

/// Let what waits on this thread's run loop happen, for up to `time`. For the
/// main thread while the app quits: a camera's file ends there.
pub fn turn_run_loop(time: Duration) {
    // SAFETY: runs the loop of the thread it is called on, in the default mode.
    unsafe { CFRunLoopRunInMode(kCFRunLoopDefaultMode, time.as_secs_f64(), 0) };
}

/// Start listening. False when the tap could not be made, which a take
/// carries on without: no clicks is a take with no zooms, not a failure.
pub fn start() -> bool {
    stop();
    if let Ok(mut heard) = HEARD.lock() {
        heard.clear();
    }
    STOPPING.store(false, Ordering::SeqCst);
    let (ready, listening) = mpsc::channel();
    let thread = std::thread::spawn(move || {
        // SAFETY: a session tap at the head, listen only (`options` 1), with
        // a callback that only reads; the port and its source are released
        // here, on the thread that made them, once the loop ends.
        unsafe {
            let port = CGEventTapCreate(1, 0, 1, mask(), on_event, std::ptr::null_mut());
            if port.is_null() {
                let _ = ready.send(false);
                return;
            }
            let source = CFMachPortCreateRunLoopSource(std::ptr::null(), port, 0);
            CFRunLoopAddSource(CFRunLoopGetCurrent(), source, kCFRunLoopCommonModes);
            PORT.store(port as usize, Ordering::SeqCst);
            let _ = ready.send(true);
            while !STOPPING.load(Ordering::SeqCst) {
                CFRunLoopRunInMode(kCFRunLoopDefaultMode, LOOK_UP, 0);
            }
            PORT.store(0, Ordering::SeqCst);
            CGEventTapEnable(port, false);
            CFRunLoopRemoveSource(CFRunLoopGetCurrent(), source, kCFRunLoopCommonModes);
            CFMachPortInvalidate(port);
            CFRelease(source);
            CFRelease(port);
        }
    });
    let started = listening.recv_timeout(READY_WAIT).unwrap_or(false);
    if let Ok(mut held) = LISTENING.lock() {
        *held = Some(thread);
    }
    if !started {
        stop();
    }
    started
}

/// Stop listening, and hand back what was heard.
pub fn stop() -> Vec<(Instant, f64, f64)> {
    let thread = LISTENING.lock().ok().and_then(|mut held| held.take());
    if let Some(thread) = thread {
        STOPPING.store(true, Ordering::SeqCst);
        let _ = thread.join();
    }
    HEARD.lock().map(|mut heard| std::mem::take(&mut *heard)).unwrap_or_default()
}

#[repr(C)]
#[derive(Clone, Copy)]
struct Point {
    x: f64,
    y: f64,
}

type TapCallback = extern "C" fn(*const c_void, u32, *const c_void, *mut c_void) -> *const c_void;

#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
    fn CGPreflightListenEventAccess() -> bool;
    fn CGRequestListenEventAccess() -> bool;
    fn CGEventTapCreate(tap: u32, place: u32, options: u32, mask: u64, callback: TapCallback, info: *mut c_void) -> *const c_void;
    fn CGEventTapEnable(tap: *const c_void, enable: bool);
    fn CGEventGetLocation(event: *const c_void) -> Point;
}

#[link(name = "CoreFoundation", kind = "framework")]
#[allow(non_upper_case_globals)]
extern "C" {
    static kCFRunLoopCommonModes: *const c_void;
    static kCFRunLoopDefaultMode: *const c_void;
    fn CFMachPortCreateRunLoopSource(allocator: *const c_void, port: *const c_void, order: isize) -> *const c_void;
    fn CFMachPortInvalidate(port: *const c_void);
    fn CFRunLoopGetCurrent() -> *const c_void;
    fn CFRunLoopAddSource(run_loop: *const c_void, source: *const c_void, mode: *const c_void);
    fn CFRunLoopRemoveSource(run_loop: *const c_void, source: *const c_void, mode: *const c_void);
    fn CFRunLoopRunInMode(mode: *const c_void, seconds: f64, return_after_source_handled: u8) -> i32;
    fn CFRelease(object: *const c_void);
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The promise on the clicks screen: mouse presses, and nothing from the
    /// keyboard. Key down (10), key up (11) and modifier keys (12) are not in
    /// the mask, and neither is anything but the three mouse-downs.
    #[test]
    fn the_tap_hears_mouse_presses_and_never_the_keyboard() {
        let mask = mask();
        for keyboard in [10u32, 11, 12] {
            assert_eq!(mask & (1 << keyboard), 0, "event kind {keyboard} is the keyboard");
        }
        assert_eq!(mask, (1 << 1) | (1 << 3) | (1 << 25));
    }

    /// The listener against the real mouse and keyboard: a press no app
    /// acts on (the ninth button, at a corner) is posted twice and both are
    /// heard, where they were posted; a key is pressed and is not. Ignored by default: it needs Input Monitoring for
    /// whatever runs the tests, and the pointer moves for a moment.
    ///
    ///   cargo test --lib the_real_clicks -- --ignored --nocapture
    #[test]
    #[ignore]
    fn the_real_clicks_are_heard_where_they_land() {
        assert!(allowed(), "Input Monitoring is allowed for this terminal");
        assert!(start(), "the tap is made");
        let at = Point { x: 7.0, y: 9.0 };
        for _ in 0..2 {
            // SAFETY: a mouse event made, posted and released here.
            unsafe {
                let press = CGEventCreateMouseEvent(std::ptr::null(), 25, at, 8);
                CGEventPost(0, press);
                CFRelease(press);
                let lift = CGEventCreateMouseEvent(std::ptr::null(), 26, at, 8);
                CGEventPost(0, lift);
                CFRelease(lift);
            }
            std::thread::sleep(Duration::from_millis(150));
        }
        // And a key no app uses (F19), pressed and let go: never heard.
        // SAFETY: as above.
        unsafe {
            for down in [true, false] {
                let key = CGEventCreateKeyboardEvent(std::ptr::null(), 80, down);
                CGEventPost(0, key);
                CFRelease(key);
            }
        }
        std::thread::sleep(Duration::from_millis(300));
        let heard = stop();
        println!("heard {heard:?}");
        assert_eq!(heard.len(), 2, "both presses, not the lifts, and no key");
        assert!(heard.iter().all(|(_, x, y)| (*x - at.x).abs() < 1.0 && (*y - at.y).abs() < 1.0));
    }

    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGEventCreateMouseEvent(source: *const c_void, kind: u32, at: Point, button: u32) -> *const c_void;
        fn CGEventPost(tap: u32, event: *const c_void);
        fn CGEventCreateKeyboardEvent(source: *const c_void, key: u16, down: bool) -> *const c_void;
    }

    #[test]
    fn listening_starts_and_stops_cleanly_whether_or_not_it_is_allowed() {
        // Without Input Monitoring the tap is still made and hears nothing,
        // so this runs anywhere; with it, it hears whatever is clicked.
        let _ = start();
        std::thread::sleep(Duration::from_millis(300));
        let _ = stop();
        assert!(LISTENING.lock().unwrap().is_none());
        assert_eq!(PORT.load(Ordering::SeqCst), 0, "the port is let go");
        // A second stop is harmless.
        assert!(stop().is_empty());
    }
}
