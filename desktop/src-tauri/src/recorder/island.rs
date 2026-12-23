//! The bar as one shape (#914): a window with round corners that the shell
//! grows, shrinks and moves. Opening the bar's menu is the bar getting
//! taller, and shrinking it to a dot is the same window getting small, each
//! with a spring, the way the Dynamic Island changes shape.
//!
//! What a real Mac taught, which this file is built on:
//!
//! - A window can be any round shape with nothing private: the window is
//!   made see-through and its content view's layer is given corners. The web
//!   view inside stays solid and is cut to them.
//! - AppKit's own window animation neither overshoots nor keeps the time it
//!   is given, so the spring is stepped here, a frame at a time.
//! - The bar's page cannot drag its window: that takes a command, and the bar
//!   has none. So while the grip is held the window follows the pointer from
//!   here, and stops when the button is let go.
//!
//! Places are in points from the top left of the main screen, as macOS
//! measures a click, so where the bar is can be held against where a click
//! landed (`trail`, `clicks_in_video`).

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use objc2::runtime::AnyObject;
use objc2::{class, msg_send};
use serde_json::{json, Value};
use tauri::{AppHandle, LogicalPosition, LogicalSize, WebviewWindow};

use super::{bar_side, Area};

/// The bar's corners, in points. A shrunk bar is twice this tall, so it is a
/// pill; a full one keeps the same corners.
const CORNER: f64 = 16.0;

/// How far from the screen's edge the bar first sits, and the nearest a drag
/// may leave it.
const FROM_EDGE: f64 = 24.0;

/// The spring: how often it is stepped, how long it runs, how fast it swings
/// (radians a second) and how much of each swing is lost (1 would not
/// overshoot at all). Tuned by eye against the canvas design's curve.
const STEP: Duration = Duration::from_millis(8);
const SPRING_TIME: Duration = Duration::from_millis(520);
const SPRING_SPEED: f64 = 24.0;
const SPRING_LOSS: f64 = 0.72;

/// How often a held grip is followed.
const DRAG_STEP: Duration = Duration::from_millis(8);
/// A grip nobody lets go of is let go of here.
const DRAG_LONGEST: Duration = Duration::from_secs(60);

/// The most places a take remembers the bar being: beyond it the newest
/// stand in for the rest.
const TRAIL_LONGEST: usize = 4_000;

/// The file, beside Duct's other settings, that keeps where the bar was left.
const PLACE_FILE: &str = "recorder-bar.json";

/// Where the bar is pinned: the middle of the edge it grows from. A bar in
/// the lower half of the screen is pinned by its bottom and grows upward; in
/// the upper half, by its top.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Place {
    pub x: f64,
    pub y: f64,
    pub top: bool,
}

impl Place {
    /// The window's rectangle when the bar is `size` here.
    pub fn frame(self, (width, height): (f64, f64)) -> Area {
        Area { x: self.x - width / 2.0, y: if self.top { self.y } else { self.y - height }, width, height, scale: 1.0 }
    }
}

struct Bar {
    place: Place,
    size: (f64, f64),
}

static BAR: Mutex<Option<Bar>> = Mutex::new(None);

/// Each change of shape takes a turn; a spring or a drag that finds a later
/// turn has been overtaken and stops.
static TURN: AtomicU64 = AtomicU64::new(0);

/// The grip is held. The bar keeps the size it had when it was picked up, and
/// takes the size it was last asked for when it is put down.
static DRAGGING: AtomicBool = AtomicBool::new(false);

/// Where the bar has been during this take, and since when.
static TRAIL: Mutex<Vec<(Instant, Area)>> = Mutex::new(Vec::new());

/// A spring from `from` to `to`, `seconds` after it was let go: past `to`
/// first, then back to it.
pub fn spring(from: f64, to: f64, seconds: f64) -> f64 {
    let swing = SPRING_SPEED * (1.0 - SPRING_LOSS * SPRING_LOSS).sqrt();
    let fade = (-SPRING_LOSS * SPRING_SPEED * seconds).exp();
    let left = fade * ((swing * seconds).cos() + (SPRING_LOSS * SPRING_SPEED / swing) * (swing * seconds).sin());
    to + (from - to) * left
}

/// Where the bar opens on `screen` (the part of it free of the menu bar and
/// the Dock): where it was left, if that is still on this screen, or bottom
/// centre.
pub fn first_place(screen: Area, left_at: Option<Place>) -> Place {
    let on_screen = |place: &Place| place.x >= screen.x && place.x <= screen.x + screen.width && place.y >= screen.y && place.y <= screen.y + screen.height;
    left_at.filter(on_screen).unwrap_or(Place { x: screen.x + screen.width / 2.0, y: screen.y + screen.height - FROM_EDGE, top: false })
}

/// Where a bar of `size` whose rectangle was dragged to `frame` is pinned
/// from now on: kept on `screen`, and by the edge it is nearer.
pub fn place_after_drag(frame: Area, screen: Area) -> Place {
    let x = (frame.x + frame.width / 2.0).clamp(screen.x + frame.width / 2.0 + FROM_EDGE, (screen.x + screen.width - frame.width / 2.0 - FROM_EDGE).max(screen.x + frame.width / 2.0 + FROM_EDGE));
    let top = frame.y + frame.height / 2.0 < screen.y + screen.height / 2.0;
    let highest = screen.y + FROM_EDGE;
    let lowest = (screen.y + screen.height - FROM_EDGE).max(highest + frame.height);
    let y = if top { frame.y.clamp(highest, lowest - frame.height) } else { (frame.y + frame.height).clamp(highest + frame.height, lowest) };
    Place { x, y, top }
}

fn place_from(value: &Value) -> Option<Place> {
    Some(Place { x: value.get("x")?.as_f64()?, y: value.get("y")?.as_f64()?, top: value.get("top")?.as_bool()? }).filter(|place| place.x.is_finite() && place.y.is_finite())
}

fn place_file() -> Option<std::path::PathBuf> {
    crate::telemetry::default_data_dir().map(|dir| dir.join(PLACE_FILE))
}

/// Where the bar was left last time, if it was ever moved.
fn left_at() -> Option<Place> {
    let text = std::fs::read_to_string(place_file()?).ok()?;
    place_from(&serde_json::from_str(&text).ok()?)
}

fn remember(place: Place) {
    if let Some(file) = place_file() {
        let _ = std::fs::write(file, json!({ "x": place.x, "y": place.y, "top": place.top }).to_string());
    }
}

/// The part of the screen under `at` that windows may use, in points; the
/// main screen's when `at` is on none.
fn screen_at(app: &AppHandle, at: Option<Place>) -> Option<Area> {
    let scaled = |monitor: tauri::Monitor| {
        let (area, scale) = (monitor.work_area(), monitor.scale_factor());
        Area { x: f64::from(area.position.x) / scale, y: f64::from(area.position.y) / scale, width: f64::from(area.size.width) / scale, height: f64::from(area.size.height) / scale, scale: 1.0 }
    };
    let under = at.and_then(|place| {
        app.available_monitors().ok()?.into_iter().map(scaled).find(|screen| place.x >= screen.x && place.x <= screen.x + screen.width && place.y >= screen.y && place.y <= screen.y + screen.height)
    });
    under.or_else(|| app.primary_monitor().ok().flatten().map(scaled))
}

/// Put the window at `frame`, now. On the main thread.
fn put(window: &WebviewWindow, frame: Area) {
    let _ = window.set_size(LogicalSize::new(frame.width, frame.height));
    let _ = window.set_position(LogicalPosition::new(frame.x, frame.y));
    if let Ok(ns_window) = window.ns_window() {
        // SAFETY: Tauri's own live `NSWindow`; the shadow is drawn from the
        // window's shape, so it is asked to draw it again now that changed.
        let _: () = unsafe { msg_send![ns_window.cast::<AnyObject>(), invalidateShadow] };
    }
}

fn note(frame: Area) {
    if let Ok(mut trail) = TRAIL.lock() {
        if trail.len() >= TRAIL_LONGEST {
            trail.remove(0);
        }
        trail.push((Instant::now(), frame));
    }
}

/// A rectangle that holds both: where the bar might be while it goes from
/// one to the other.
fn both(a: Area, b: Area) -> Area {
    let (x, y) = (a.x.min(b.x), a.y.min(b.y));
    Area { x, y, width: (a.x + a.width).max(b.x + b.width) - x, height: (a.y + a.height).max(b.y + b.height) - y, scale: 1.0 }
}

/// Whether the person has asked macOS for less motion: then the bar changes
/// shape at once.
fn calm() -> bool {
    // SAFETY: a getter on the shared workspace that returns a `BOOL`.
    unsafe {
        let workspace: *mut AnyObject = msg_send![class!(NSWorkspace), sharedWorkspace];
        msg_send![workspace, accessibilityDisplayShouldReduceMotion]
    }
}

/// Whether the main mouse button is down, anywhere.
fn held() -> bool {
    // SAFETY: a class method that returns an `NSUInteger`, one bit a button.
    let down: usize = unsafe { msg_send![class!(NSEvent), pressedMouseButtons] };
    down & 1 == 1
}

/// Give the bar's window its shape, and put it where it starts, at `size`.
/// On any thread; the window is shaped on the main one. A new take's bar
/// starts a new trail.
pub fn open(app: &AppHandle, window: &WebviewWindow, size: (f64, f64)) {
    let was = left_at();
    let place = screen_at(app, was).map_or(Place { x: 0.0, y: 0.0, top: true }, |screen| first_place(screen, was));
    TURN.fetch_add(1, Ordering::SeqCst);
    if let Ok(mut trail) = TRAIL.lock() {
        trail.clear();
    }
    if let Ok(mut bar) = BAR.lock() {
        *bar = Some(Bar { place, size });
    }
    let frame = place.frame(size);
    note(frame);
    let shaped = window.clone();
    let _ = app.run_on_main_thread(move || {
        if let Ok(ns_window) = shaped.ns_window() {
            // SAFETY: Tauri's own live `NSWindow` and its content view, on
            // the main thread. All four are public AppKit: a window that is
            // not opaque with a clear ground, and a layer with corners that
            // cuts what is inside it.
            unsafe {
                let ns_window = ns_window.cast::<AnyObject>();
                let clear: *mut AnyObject = msg_send![class!(NSColor), clearColor];
                let _: () = msg_send![ns_window, setOpaque: false];
                let _: () = msg_send![ns_window, setBackgroundColor: clear];
                let view: *mut AnyObject = msg_send![ns_window, contentView];
                let _: () = msg_send![view, setWantsLayer: true];
                let layer: *mut AnyObject = msg_send![view, layer];
                let _: () = msg_send![layer, setCornerRadius: CORNER];
                let _: () = msg_send![layer, setMasksToBounds: true];
            }
        }
        put(&shaped, frame);
    });
    let _ = window.eval(bar_side(place.top));
}

/// The bar is gone: forget where it was.
pub fn close() {
    TURN.fetch_add(1, Ordering::SeqCst);
    DRAGGING.store(false, Ordering::SeqCst);
    if let Ok(mut bar) = BAR.lock() {
        *bar = None;
    }
}

/// Where the bar has been during this take, oldest first.
pub fn trail() -> Vec<(Instant, Area)> {
    TRAIL.lock().map(|trail| trail.clone()).unwrap_or_default()
}

/// Bring the bar to `size`, with a spring, staying pinned where it is.
pub fn resize(app: &AppHandle, window: &WebviewWindow, size: (f64, f64)) {
    let Ok(mut bar) = BAR.lock() else {
        return;
    };
    let Some(bar) = bar.as_mut() else {
        return;
    };
    if bar.size == size {
        return;
    }
    let (from, place) = (bar.size, bar.place);
    bar.size = size;
    if DRAGGING.load(Ordering::SeqCst) {
        return; // the hand that holds it puts it down at this size
    }
    let turn = TURN.fetch_add(1, Ordering::SeqCst) + 1;
    // While it changes it may be anywhere between the two, so a click in
    // either is on the bar; once it settles, only where it ended.
    note(both(place.frame(from), place.frame(size)));
    let (app, window) = (app.clone(), window.clone());
    std::thread::spawn(move || {
        let began = Instant::now();
        let still = calm();
        loop {
            let done = still || began.elapsed() >= SPRING_TIME;
            let seconds = began.elapsed().as_secs_f64();
            let now = if done { size } else { (spring(from.0, size.0, seconds).max(1.0), spring(from.1, size.1, seconds).max(1.0)) };
            if TURN.load(Ordering::SeqCst) != turn {
                return; // a later change has the window now
            }
            let moved = window.clone();
            let _ = app.run_on_main_thread(move || put(&moved, place.frame(now)));
            if done {
                note(place.frame(size));
                return;
            }
            std::thread::sleep(STEP);
        }
    });
}

/// The grip is held: move the bar with the pointer until the button is let
/// go, then pin it by the nearer edge and remember the place.
pub fn drag(app: &AppHandle, window: &WebviewWindow) {
    let Some((size, place)) = BAR.lock().ok().and_then(|bar| bar.as_ref().map(|bar| (bar.size, bar.place))) else {
        return;
    };
    let (Ok(scale), Ok(grabbed)) = (window.scale_factor(), app.cursor_position()) else {
        return;
    };
    if DRAGGING.swap(true, Ordering::SeqCst) {
        return; // already in hand
    }
    // A spring under way stops where it is: the hand has the window now.
    let turn = TURN.fetch_add(1, Ordering::SeqCst) + 1;
    let start = place.frame(size);
    let (app, window) = (app.clone(), window.clone());
    std::thread::spawn(move || {
        let began = Instant::now();
        let mut frame = start;
        while held() && began.elapsed() < DRAG_LONGEST && TURN.load(Ordering::SeqCst) == turn {
            if let Ok(pointer) = app.cursor_position() {
                frame = Area { x: start.x + (pointer.x - grabbed.x) / scale, y: start.y + (pointer.y - grabbed.y) / scale, ..start };
                let moved = window.clone();
                let _ = app.run_on_main_thread(move || put(&moved, frame));
            }
            std::thread::sleep(DRAG_STEP);
        }
        DRAGGING.store(false, Ordering::SeqCst);
        if TURN.load(Ordering::SeqCst) != turn {
            return; // the bar closed, or a new one opened
        }
        let middle = Place { x: frame.x + frame.width / 2.0, y: frame.y + frame.height / 2.0, top: true };
        let Some(screen) = screen_at(&app, Some(middle)) else {
            return;
        };
        let place = place_after_drag(frame, screen);
        // At the size it was last asked for, which may have changed in the hand.
        let Some(size) = BAR.lock().ok().and_then(|mut bar| {
            let bar = bar.as_mut()?;
            bar.place = place;
            Some(bar.size)
        }) else {
            return;
        };
        let settled = place.frame(size);
        let moved = window.clone();
        let _ = app.run_on_main_thread(move || put(&moved, settled));
        note(settled);
        remember(place);
        let _ = window.eval(bar_side(place.top));
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    const SCREEN: Area = Area { x: 0.0, y: 25.0, width: 1512.0, height: 900.0, scale: 1.0 };

    #[test]
    fn the_spring_starts_where_it_was_overshoots_and_settles() {
        assert_eq!(spring(78.0, 396.0, 0.0), 78.0);
        let ends = spring(78.0, 396.0, SPRING_TIME.as_secs_f64());
        assert!((ends - 396.0).abs() < 1.0, "it has all but arrived: {ends}");
        let furthest = (0..=520).map(|ms| spring(78.0, 396.0, f64::from(ms) / 1000.0)).fold(f64::MIN, f64::max);
        assert!(furthest > 400.0 && furthest < 415.0, "past the mark, and not by a lot: {furthest}");
        // Shrinking overshoots the other way, and a dot stays most of a dot.
        let smallest = (0..=520).map(|ms| spring(396.0, 78.0, f64::from(ms) / 1000.0)).fold(f64::MAX, f64::min);
        assert!(smallest < 78.0 && smallest > 60.0, "{smallest}");
    }

    #[test]
    fn the_bar_opens_bottom_centre_or_where_it_was_left() {
        let fresh = first_place(SCREEN, None);
        assert_eq!(fresh, Place { x: 756.0, y: 901.0, top: false });
        // Pinned by its bottom: it grows upward from there.
        assert_eq!(fresh.frame((396.0, 48.0)), Area { x: 558.0, y: 853.0, width: 396.0, height: 48.0, scale: 1.0 });
        let left = Place { x: 300.0, y: 60.0, top: true };
        assert_eq!(first_place(SCREEN, Some(left)), left);
        assert_eq!(left.frame((396.0, 48.0)).y, 60.0);
        // Left on a screen that is not there any more.
        assert_eq!(first_place(SCREEN, Some(Place { x: 2400.0, y: 60.0, top: true })), fresh);
    }

    #[test]
    fn a_dragged_bar_is_pinned_by_the_nearer_edge_and_kept_on_the_screen() {
        let bar = |x: f64, y: f64| Area { x, y, width: 396.0, height: 48.0, scale: 1.0 };
        // Upper half: pinned by its top, so a menu opens downward.
        assert_eq!(place_after_drag(bar(100.0, 80.0), SCREEN), Place { x: 298.0, y: 80.0, top: true });
        // Lower half: pinned by its bottom.
        assert_eq!(place_after_drag(bar(100.0, 700.0), SCREEN), Place { x: 298.0, y: 748.0, top: false });
        // Dragged off every edge, it comes back inside.
        let corner = place_after_drag(bar(-500.0, -500.0), SCREEN);
        assert_eq!(corner, Place { x: 222.0, y: 49.0, top: true });
        let far = place_after_drag(bar(5000.0, 5000.0), SCREEN);
        assert_eq!(far, Place { x: 1290.0, y: 901.0, top: false });
    }

    #[test]
    fn where_the_bar_was_left_is_read_back_or_not_at_all() {
        let place = Place { x: 300.5, y: 60.0, top: true };
        assert_eq!(place_from(&json!({ "x": 300.5, "y": 60.0, "top": true })), Some(place));
        for broken in [json!({}), json!({ "x": 300.5 }), json!({ "x": "left", "y": 60.0, "top": true }), json!([1, 2, 3]), json!(null)] {
            assert_eq!(place_from(&broken), None, "{broken}");
        }
    }

    #[test]
    fn a_bar_changing_shape_covers_both_shapes_meanwhile() {
        let place = Place { x: 756.0, y: 901.0, top: false };
        let (dot, full) = (place.frame((78.0, 32.0)), place.frame((396.0, 216.0)));
        assert_eq!(both(dot, full), full);
        let moved = Place { x: 300.0, y: 60.0, top: true }.frame((396.0, 48.0));
        assert_eq!(both(dot, moved), Area { x: 102.0, y: 60.0, width: 693.0, height: 841.0, scale: 1.0 });
    }
}
