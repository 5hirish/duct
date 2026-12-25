//! The camera on a Mac: whether macOS lets Duct use it, which ones there are,
//! and the one file a take's camera goes into.
//!
//! The capture and the writer are AVFoundation's, reached through Apple's
//! Objective-C runtime like the mic's meter (`mic.rs`), so a camera needs
//! nothing installed and macOS asks for it in Duct's own name.
//!
//! - **The picture alone, no sound.** The voice is its own file already
//!   (`mac.rs`), and the two line up by when each began, which the take file
//!   says.
//! - **Ending a file needs the main thread.** The writer says "finished"
//!   there, and `Camera::stop` and dropping a `Camera` wait for it. So
//!   neither may be called while the main thread waits on the caller, or the
//!   camera stays on: `mac.rs` stops recordings off the main thread and keeps
//!   the main run loop turning while the app quits. It is also why no test
//!   here records: a test run blocks the main thread, and the first one that
//!   tried held a camera on for five minutes. Try a camera in the running app.
//! - **The file is QuickTime (`.mov`)**: the only kind Apple's camera writer
//!   makes. It is written in parts as it goes, so a take cut short still opens.

use std::ffi::{CStr, CString};
use std::os::unix::ffi::OsStrExt;
use std::path::Path;
use std::time::Duration;

use objc2::rc::Retained;
use objc2::runtime::{AnyObject, AnyProtocol, NSObject, NSObjectProtocol};
use objc2::{class, define_class, msg_send, AnyThread, ClassType, DefinedClass, Encode, Encoding};

use super::{mic, Access};

/// The most a "began" may come after the picture it speaks of. Anything more
/// is a clock this misread, and is not worth moving a whole track by.
const LATEST: Duration = Duration::from_secs(2);

/// The pane of System Settings that holds the camera's switches.
const SETTINGS_PANE: &str = "x-apple.systempreferences:com.apple.preference.security?Privacy_Camera";

#[link(name = "AVFoundation", kind = "framework")]
extern "C" {
    /// The media type that means picture, as AVFoundation spells it.
    static AVMediaTypeVideo: *const AnyObject;
    /// 1280 × 720: sharp at the size a camera is shown beside a screen, at
    /// about a third of what 1080p writes.
    static AVCaptureSessionPreset1280x720: *const AnyObject;
    /// In a writer's error: whether the file is whole all the same.
    static AVErrorRecordingSuccessfullyFinishedKey: *const AnyObject;
}

/// A time, as CoreMedia writes one. `join.rs` reads and makes them too.
#[repr(C)]
#[derive(Clone, Copy)]
pub(super) struct CMTime {
    pub(super) value: i64,
    pub(super) timescale: i32,
    pub(super) flags: u32,
    pub(super) epoch: i64,
}

// SAFETY: the same four fields in the same order as CoreMedia's own struct.
unsafe impl Encode for CMTime {
    const ENCODING: Encoding = Encoding::Struct("?", &[i64::ENCODING, i32::ENCODING, u32::ENCODING, i64::ENCODING]);
}

#[link(name = "CoreMedia", kind = "framework")]
extern "C" {
    fn CMClockGetTime(clock: *const AnyObject) -> CMTime;
    fn CMTimeGetSeconds(time: CMTime) -> f64;
}

/// Where macOS stands on Duct and the camera.
pub fn access() -> Access {
    // SAFETY: AVFoundation's own constant, which lives as long as the process.
    mic::access_to(unsafe { AVMediaTypeVideo })
}

/// Ask for the camera: in place the first time, and by opening the pane with
/// its switch after a refusal.
pub fn allow() {
    // SAFETY: as in `access`.
    mic::ask(unsafe { AVMediaTypeVideo }, SETTINGS_PANE);
}

/// A string of AVFoundation's as one of ours.
///
/// # Safety
/// `text` is an `NSString`.
unsafe fn text(text: &AnyObject) -> String {
    let bytes: *const std::ffi::c_char = msg_send![text, UTF8String];
    if bytes.is_null() {
        return String::new();
    }
    CStr::from_ptr(bytes).to_string_lossy().into_owned()
}

/// The cameras there are, as `(id, name)`, the Mac's own choice first.
/// Listing them asks nothing of the person and wakes no camera.
pub fn devices() -> Vec<(String, String)> {
    // `devicesWithMediaType:` and not the discovery session that replaced it:
    // that one is told which kinds to look for, and the names of two of them
    // (a plugged-in camera, an iPhone) do not exist on macOS 13, where the
    // app must still open.
    // SAFETY: class methods and properties with the types their headers
    // declare; the array is read by count and index.
    let (own, mut found) = unsafe {
        let own: Option<Retained<AnyObject>> = msg_send![class!(AVCaptureDevice), defaultDeviceWithMediaType: AVMediaTypeVideo];
        let own = own.map(|device| {
            let id: Retained<AnyObject> = msg_send![&*device, uniqueID];
            text(&id)
        });
        let devices: Retained<AnyObject> = msg_send![class!(AVCaptureDevice), devicesWithMediaType: AVMediaTypeVideo];
        let count: usize = msg_send![&*devices, count];
        let found: Vec<(String, String)> = (0..count)
            .map(|index| {
                let device: Retained<AnyObject> = msg_send![&*devices, objectAtIndex: index];
                let id: Retained<AnyObject> = msg_send![&*device, uniqueID];
                let name: Retained<AnyObject> = msg_send![&*device, localizedName];
                (text(&id), text(&name))
            })
            .collect();
        (own, found)
    };
    found.sort_by_key(|(id, _)| Some(id) != own.as_ref());
    found
}

/// What a recording tells whoever started it, from a thread of AVFoundation's.
pub struct Callbacks {
    /// The file has begun, and how long ago its first picture was taken.
    pub began: Box<dyn Fn(Duration) + Send + Sync>,
    /// The file has ended, and whether it is whole.
    pub finished: Box<dyn Fn(bool) + Send + Sync>,
}

/// What the delegate holds: whom to tell, and the clock its pictures are timed by.
struct Told {
    callbacks: Callbacks,
    clock: Option<Retained<AnyObject>>,
}

define_class!(
    // SAFETY: NSObject asks nothing of a subclass, and this type has no `Drop`.
    #[unsafe(super(NSObject))]
    #[name = "DuctCameraRecording"]
    #[ivars = Told]
    struct Recording;

    unsafe impl NSObjectProtocol for Recording {}

    // The methods of `AVCaptureFileOutputRecordingDelegate` used here, with the
    // argument types its header declares.
    impl Recording {
        // macOS 15.2 and later call this one, with the time of the first
        // picture in the file: the call itself comes a little after it.
        #[unsafe(method(captureOutput:didStartRecordingToOutputFileAtURL:startPTS:fromConnections:))]
        fn did_start_at(&self, _output: &AnyObject, _file: &AnyObject, first: CMTime, _from: &AnyObject) {
            let told = self.ivars();
            let ago = told.clock.as_ref().map_or(0.0, |clock| {
                // SAFETY: the session's own clock, kept alive here, and two
                // functions that only read what they are handed.
                unsafe { CMTimeGetSeconds(CMClockGetTime(&**clock)) - CMTimeGetSeconds(first) }
            });
            (told.callbacks.began)(Duration::try_from_secs_f64(ago).unwrap_or_default().min(LATEST));
        }

        // Before 15.2, this one: the first picture was about now.
        #[unsafe(method(captureOutput:didStartRecordingToOutputFileAtURL:fromConnections:))]
        fn did_start(&self, _output: &AnyObject, _file: &AnyObject, _from: &AnyObject) {
            (self.ivars().callbacks.began)(Duration::ZERO);
        }

        #[unsafe(method(captureOutput:didFinishRecordingToOutputFileAtURL:fromConnections:error:))]
        fn did_finish(&self, _output: &AnyObject, _file: &AnyObject, _from: &AnyObject, error: Option<&AnyObject>) {
            (self.ivars().callbacks.finished)(is_whole(error));
        }
    }
);

impl Recording {
    fn new(told: Told) -> Retained<Self> {
        let this = Self::alloc().set_ivars(told);
        // SAFETY: `NSObject`'s `init`, on an object just allocated.
        unsafe { msg_send![super(this), init] }
    }
}

/// Whether the file can be played. An error is also how the writer says a
/// recording ended for a reason of its own (no room, the camera unplugged), and
/// then it says in the error whether what it wrote is good.
fn is_whole(error: Option<&AnyObject>) -> bool {
    let Some(error) = error else {
        return true;
    };
    // SAFETY: `error` is an `NSError`; its `userInfo` is a dictionary, and the
    // value under this key, where there is one, an `NSNumber`.
    unsafe {
        let info: Retained<AnyObject> = msg_send![error, userInfo];
        let whole: Option<Retained<AnyObject>> = msg_send![&*info, objectForKey: AVErrorRecordingSuccessfullyFinishedKey];
        whole.is_some_and(|whole| msg_send![&*whole, boolValue])
    }
}

/// A camera that is awake: its light is on until this is dropped.
pub struct Camera {
    session: Retained<AnyObject>,
    output: Retained<AnyObject>,
    /// Kept here because the output does not say it keeps it: one for each
    /// file, since a take that is paused and goes on has several.
    recordings: Vec<Retained<Recording>>,
}

// SAFETY: `AVCaptureSession` and its outputs may be used from any thread
// (Apple asks only that `startRunning` stay off the main one), and a `Camera`
// is used by one at a time: it is moved from the thread that woke it into the
// recorder's lock. `Callbacks` are `Send` and `Sync` themselves.
unsafe impl Send for Camera {}

impl Camera {
    /// Wake the camera with this id. Blocks until it runs, so never call it on
    /// the main thread. None where there is no such camera, or it is refused.
    pub fn open(id: &str) -> Option<Self> {
        // SAFETY: plain AVFoundation calls with the argument and return types
        // their headers declare; every object is checked for nil before use,
        // and nothing is added to the session that it did not say it takes.
        unsafe {
            let id = CString::new(id).ok()?;
            let id: Option<Retained<AnyObject>> = msg_send![class!(NSString), stringWithUTF8String: id.as_ptr()];
            let device: Option<Retained<AnyObject>> = msg_send![class!(AVCaptureDevice), deviceWithUniqueID: &*id?];
            let input: Option<Retained<AnyObject>> = msg_send![class!(AVCaptureDeviceInput), deviceInputWithDevice: &*device?, error: std::ptr::null_mut::<*mut AnyObject>()];
            let input = input?;
            let session: Retained<AnyObject> = msg_send![class!(AVCaptureSession), new];
            let output: Retained<AnyObject> = msg_send![class!(AVCaptureMovieFileOutput), new];
            let fits: bool = msg_send![&*session, canAddInput: &*input];
            if !fits {
                return None;
            }
            let _: () = msg_send![&*session, addInput: &*input];
            let fits: bool = msg_send![&*session, canAddOutput: &*output];
            if !fits {
                return None;
            }
            let _: () = msg_send![&*session, addOutput: &*output];
            // A camera with no 720p of its own keeps the size it has.
            let fits: bool = msg_send![&*session, canSetSessionPreset: AVCaptureSessionPreset1280x720];
            if fits {
                let _: () = msg_send![&*session, setSessionPreset: AVCaptureSessionPreset1280x720];
            }
            let camera = Self { session, output, recordings: Vec::new() };
            let _: () = msg_send![&*camera.session, startRunning];
            let running: bool = msg_send![&*camera.session, isRunning];
            running.then_some(camera)
        }
    }

    /// Start writing the picture to `file`. False when the camera has nothing
    /// to give: asked then, AVFoundation would end the app with an exception.
    /// Again after `stop`, for the next part of a take that was paused: the
    /// camera stays awake between the two, and nothing of it is written.
    pub fn record(&mut self, file: &Path, callbacks: Callbacks) -> bool {
        let Ok(path) = CString::new(file.as_os_str().as_bytes()) else {
            return false;
        };
        conform();
        // SAFETY: a property of the session's, there since macOS 12.3.
        let clock: Option<Retained<AnyObject>> = unsafe { msg_send![&*self.session, synchronizationClock] };
        let recording = Recording::new(Told { callbacks, clock });
        // SAFETY: as in `open`; the delegate answers the one method its
        // protocol requires, and lives in `self` until the camera is dropped.
        unsafe {
            let connection: Option<Retained<AnyObject>> = msg_send![&*self.output, connectionWithMediaType: AVMediaTypeVideo];
            let live = connection.is_some_and(|connection| msg_send![&*connection, isActive]);
            let path: Option<Retained<AnyObject>> = msg_send![class!(NSString), stringWithUTF8String: path.as_ptr()];
            let (true, Some(path)) = (live, path) else {
                return false;
            };
            let url: Retained<AnyObject> = msg_send![class!(NSURL), fileURLWithPath: &*path];
            let _: () = msg_send![&*self.output, startRecordingToOutputFileURL: &*url, recordingDelegate: &*recording];
        }
        self.recordings.push(recording);
        true
    }

    /// Whether a file is still being written: after `stop`, until its writer
    /// has ended it. The next file can begin only once this one has.
    pub fn is_recording(&self) -> bool {
        // SAFETY: a getter that returns a `BOOL`.
        unsafe { msg_send![&*self.output, isRecording] }
    }

    /// End the file. `Callbacks::finished` says when it is whole. Waits for the
    /// main thread (see the top of this file).
    pub fn stop(&self) {
        // SAFETY: does nothing where nothing is being recorded.
        unsafe {
            let _: () = msg_send![&*self.output, stopRecording];
        }
    }
}

impl Drop for Camera {
    /// The camera's light goes off with the value that held it on. Waits for
    /// the main thread when a file was still being written.
    fn drop(&mut self) {
        // SAFETY: stops the session this value started.
        unsafe {
            let _: () = msg_send![&*self.session, stopRunning];
        }
    }
}

/// Tell the runtime the class is the delegate its methods make it, which Apple
/// may ask before it calls them. Once: the class outlives every camera.
fn conform() {
    static ONCE: std::sync::Once = std::sync::Once::new();
    ONCE.call_once(|| {
        if let Some(protocol) = AnyProtocol::get(c"AVCaptureFileOutputRecordingDelegate") {
            // SAFETY: both are the runtime's own, and adding a protocol to a
            // registered class is allowed.
            unsafe {
                let _ = objc2::ffi::class_addProtocol(std::ptr::from_ref(Recording::class()).cast_mut(), protocol);
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn macos_answers_about_the_camera_without_waking_it() {
        assert!(["allowed", "not_yet", "denied"].contains(&access().as_str()));
        // Listing them wakes none, and neither does a name that is not one.
        assert!(devices().iter().all(|(id, _)| !id.is_empty()));
        assert!(Camera::open("no such camera").is_none());
    }
}
