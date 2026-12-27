//! The microphone on a Mac: whether macOS lets Duct use it, which ones there
//! are, and how loud one is right now.
//!
//! The recording itself is not here: the voice is written by Apple's capture
//! on a stream of its own (`mac.rs`). This file is what the set-up screen
//! needs before that: the permission and the meter.
//!
//! The meter listens through AVFoundation, which Apple's Objective-C runtime
//! reaches. Nothing is read from the sound but its level: no sample is kept,
//! and listening ends when the page stops asking (`METER_IDLE`).

use std::ffi::CString;
use std::sync::mpsc;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use objc2::rc::Retained;
use objc2::runtime::{AnyObject, Bool};
use objc2::{class, msg_send};
use screencapturekit::audio_devices::AudioInputDevice;

use super::Access;

/// How long macOS's own "Duct would like to use the microphone" may stay up
/// before the command stops waiting. The answer is read again either way.
const ASK_WAIT: Duration = Duration::from_secs(120);

/// The meter stops listening this long after the page last asked. The page
/// asks several times a second while its meter shows, so this is "closed".
const METER_IDLE: Duration = Duration::from_secs(2);

/// The meter's range: a level this far below full scale, in decibels, reads
/// as silence. Speech at arm's length from a laptop sits around -30 to -15.
const METER_FLOOR_DB: f32 = -50.0;

/// The pane of System Settings that holds the microphone's switches.
const SETTINGS_PANE: &str = "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone";

#[link(name = "AVFoundation", kind = "framework")]
extern "C" {
    /// The media type that means sound, as AVFoundation spells it.
    static AVMediaTypeAudio: *const AnyObject;
}

/// Where macOS stands on Duct and the microphone.
pub fn access() -> Access {
    // SAFETY: AVFoundation's own constant, which lives as long as the process.
    access_to(unsafe { AVMediaTypeAudio })
}

/// Where macOS stands on Duct and a kind of capture device (`media`, one of
/// AVFoundation's `AVMediaType` constants): the mic's answer, and the camera's.
pub(super) fn access_to(media: *const AnyObject) -> Access {
    // SAFETY: a class method that takes the media type and returns an
    // `AVAuthorizationStatus`, an `NSInteger`.
    let status: isize = unsafe { msg_send![class!(AVCaptureDevice), authorizationStatusForMediaType: media] };
    match status {
        3 => Access::Allowed,
        0 => Access::NotYet,
        // Denied (2), or restricted by a profile (1): either way the switch is
        // not one a prompt can flip.
        _ => Access::Denied,
    }
}

/// Ask for the microphone. Never asked before: macOS puts its own question
/// up, and this waits for the answer. Refused before: macOS will not ask
/// twice, so the pane with the switch is opened instead.
pub fn allow() {
    // SAFETY: as in `access`.
    ask(unsafe { AVMediaTypeAudio }, SETTINGS_PANE);
}

/// Ask for a kind of capture device, in place or by opening `pane`.
pub(super) fn ask(media: *const AnyObject, pane: &str) {
    match access_to(media) {
        Access::Allowed => {}
        Access::NotYet => {
            let (tx, rx) = mpsc::channel();
            let answered = block2::RcBlock::new(move |granted: Bool| {
                let _ = tx.send(granted.as_bool());
            });
            // SAFETY: the completion handler takes one `BOOL`, and the block
            // is copied by AVFoundation, which calls it once.
            unsafe {
                let _: () = msg_send![class!(AVCaptureDevice), requestAccessForMediaType: media, completionHandler: &*answered];
            }
            let _ = rx.recv_timeout(ASK_WAIT);
        }
        Access::Denied => {
            let _ = std::process::Command::new("/usr/bin/open").arg(pane).status();
        }
    }
}

/// The microphones there are, as `(id, name)`, the Mac's own choice first.
pub fn devices() -> Vec<(String, String)> {
    let mut devices = AudioInputDevice::list();
    devices.sort_by_key(|device| !device.is_default);
    devices.into_iter().map(|device| (device.id, device.name)).collect()
}

/// A listening session: one microphone in, a sink that keeps nothing.
struct Meter {
    session: Retained<AnyObject>,
    output: Retained<AnyObject>,
    mic: Option<String>,
    asked: Instant,
}

// SAFETY: `AVCaptureSession` and its outputs may be used from any thread
// (Apple asks only that `startRunning` stay off the main one), and every use
// here is behind `METER`'s lock.
unsafe impl Send for Meter {}

static METER: Mutex<Option<Meter>> = Mutex::new(None);

impl Meter {
    /// Start listening to `mic`, or to the Mac's own choice.
    fn open(mic: Option<&str>) -> Option<Self> {
        // SAFETY: plain AVFoundation calls with the argument and return types
        // their headers declare; every object is checked for nil before use.
        unsafe {
            let device: Option<Retained<AnyObject>> = match mic {
                Some(id) => {
                    let id = CString::new(id).ok()?;
                    let id: Option<Retained<AnyObject>> = msg_send![class!(NSString), stringWithUTF8String: id.as_ptr()];
                    msg_send![class!(AVCaptureDevice), deviceWithUniqueID: &*id?]
                }
                None => msg_send![class!(AVCaptureDevice), defaultDeviceWithMediaType: AVMediaTypeAudio],
            };
            let input: Option<Retained<AnyObject>> = msg_send![class!(AVCaptureDeviceInput), deviceInputWithDevice: &*device?, error: std::ptr::null_mut::<*mut AnyObject>()];
            let input = input?;
            let session: Retained<AnyObject> = msg_send![class!(AVCaptureSession), new];
            let output: Retained<AnyObject> = msg_send![class!(AVCaptureAudioDataOutput), new];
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
            let _: () = msg_send![&*session, startRunning];
            Some(Self { session, output, mic: mic.map(str::to_string), asked: Instant::now() })
        }
    }

    /// The level now, 0 to 1: the loudest channel's average power, read off
    /// the connection. Nothing of the sound itself is touched.
    fn level(&self) -> f64 {
        // SAFETY: as in `open`; the arrays are read by count and index.
        let decibels = unsafe {
            let connections: Retained<AnyObject> = msg_send![&*self.output, connections];
            let connection: Option<Retained<AnyObject>> = msg_send![&*connections, firstObject];
            let Some(connection) = connection else {
                return 0.0;
            };
            let channels: Retained<AnyObject> = msg_send![&*connection, audioChannels];
            let count: usize = msg_send![&*channels, count];
            let mut loudest = f32::NEG_INFINITY;
            for index in 0..count {
                let channel: Retained<AnyObject> = msg_send![&*channels, objectAtIndex: index];
                let power: f32 = msg_send![&*channel, averagePowerLevel];
                loudest = loudest.max(power);
            }
            loudest
        };
        scale(decibels)
    }

    fn close(self) {
        // SAFETY: stops the session this value started.
        unsafe {
            let _: () = msg_send![&*self.session, stopRunning];
        }
    }
}

/// Decibels below full scale as the meter's 0 to 1.
fn scale(decibels: f32) -> f64 {
    if !decibels.is_finite() {
        return 0.0;
    }
    f64::from(((decibels - METER_FLOOR_DB) / -METER_FLOOR_DB).clamp(0.0, 1.0))
}

/// How loud `mic` is now, 0 to 1. The first ask starts listening; a thread
/// then ends it once the asks stop. Silent, and the mic untouched, where
/// macOS has not allowed it: this never causes a prompt.
pub fn level(mic: Option<&str>) -> f64 {
    if access() != Access::Allowed {
        return 0.0;
    }
    let Ok(mut meter) = METER.lock() else {
        return 0.0;
    };
    if meter.as_ref().is_some_and(|open| open.mic.as_deref() != mic) {
        if let Some(open) = meter.take() {
            open.close();
        }
    }
    if meter.is_none() {
        let Some(opened) = Meter::open(mic) else {
            return 0.0;
        };
        *meter = Some(opened);
        std::thread::spawn(close_when_idle);
    }
    let Some(open) = meter.as_mut() else {
        return 0.0;
    };
    open.asked = Instant::now();
    open.level()
}

/// Waits beside an open meter and closes it once nobody has asked for a
/// while. One of these runs per open meter and ends with it.
fn close_when_idle() {
    loop {
        std::thread::sleep(METER_IDLE / 4);
        let Ok(mut meter) = METER.lock() else {
            return;
        };
        match meter.as_ref() {
            None => return,
            Some(open) if open.asked.elapsed() > METER_IDLE => {
                if let Some(open) = meter.take() {
                    open.close();
                }
                return;
            }
            Some(_) => {}
        }
    }
}

/// Stop listening now: a recording is starting, or the app is quitting.
pub fn quiet() {
    if let Ok(mut meter) = METER.lock() {
        if let Some(open) = meter.take() {
            open.close();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_meter_reads_decibels_as_a_bar() {
        assert_eq!(scale(0.0), 1.0);
        assert_eq!(scale(METER_FLOOR_DB), 0.0);
        assert_eq!(scale(-200.0), 0.0);
        assert_eq!(scale(f32::NEG_INFINITY), 0.0);
        assert_eq!(scale(f32::NAN), 0.0);
        assert!((scale(-25.0) - 0.5).abs() < 1e-6);
        // Louder than full scale is still a full bar.
        assert_eq!(scale(6.0), 1.0);
    }

    #[test]
    fn macos_answers_about_the_mic_without_being_asked_to_prompt() {
        // Reading where the permission stands never puts a prompt up; the
        // answer is one of the three the page has words for.
        assert!(["allowed", "not_yet", "denied"].contains(&access().as_str()));
    }

    /// The meter against the real microphone: a sound is played and the
    /// meter hears it. Ignored by default: it needs a Mac with a mic, and the
    /// microphone allowed for whatever runs the tests.
    ///
    ///   cargo test --lib the_real_mic -- --ignored --nocapture
    #[test]
    #[ignore]
    fn the_real_mic_moves_the_meter() {
        assert_eq!(access(), Access::Allowed, "the microphone is allowed for this terminal");
        let named = devices();
        println!("mics: {named:?}");
        assert!(!named.is_empty());

        let quiet: f64 = (0..10).map(|_| (std::thread::sleep(Duration::from_millis(100)), level(None)).1).fold(0.0, f64::max);
        let mut sound = std::process::Command::new("/usr/bin/afplay").arg("/System/Library/Sounds/Glass.aiff").spawn().unwrap();
        let loud: f64 = (0..15).map(|_| (std::thread::sleep(Duration::from_millis(100)), level(None)).1).fold(0.0, f64::max);
        let _ = sound.wait();
        println!("quiet {quiet:.2}, with a sound {loud:.2}");
        // A noisy room can already fill the meter, so louder is not asked
        // for: only that the meter hears the mic at all.
        assert!(loud > 0.0, "the meter hears the mic");

        // A mic named by the id the device list gives, which is the id a
        // recording is started with: the meter opens the same one.
        let (id, _) = &named[0];
        let _ = level(Some(id));
        assert_eq!(METER.lock().unwrap().as_ref().and_then(|open| open.mic.clone()).as_deref(), Some(id.as_str()), "the named mic opened");

        // And it stops listening by itself once nobody asks.
        std::thread::sleep(METER_IDLE * 2);
        assert!(METER.lock().unwrap().is_none(), "the meter closed");
    }

    /// What the bar's "you're talking" rests on (`Talking`), against the
    /// real microphone: a quiet room is nobody talking, the Mac reading a
    /// sentence aloud is, and it stops being said once the room is quiet
    /// again. Ignored by default: it needs a mic that hears this Mac's
    /// speakers, at a volume a person would talk at, and it speaks aloud.
    ///
    ///   cargo test --lib the_real_talking -- --ignored --nocapture
    #[test]
    #[ignore]
    fn the_real_talking_is_heard_and_a_quiet_room_is_not() {
        use super::super::{Talking, TALKING_LEVEL, TALKING_QUIET};
        const EVERY: Duration = Duration::from_millis(125);
        assert_eq!(access(), Access::Allowed, "the microphone is allowed for this terminal");
        let mut talking = Talking::default();
        let mut read = |readings: usize| -> (Vec<f64>, Vec<bool>) {
            (0..readings).map(|_| (std::thread::sleep(EVERY), level(None)).1).map(|heard| (heard, talking.hears(heard, Instant::now()))).unzip()
        };
        let loudest = |levels: &[f64]| levels.iter().copied().fold(0.0, f64::max);

        let _ = read(8); // the meter opening
        let (room, said) = read(24);
        println!("a quiet room: loudest {:.2}, {} of {} readings at {TALKING_LEVEL} or over", loudest(&room), room.iter().filter(|heard| **heard >= TALKING_LEVEL).count(), room.len());
        assert!(said.iter().all(|said| !said), "nobody is talking in a quiet room");

        let mut voice = std::process::Command::new("/usr/bin/say").arg("I am talking now, and I go on talking, about what is on this screen, and nobody is recording a word of it.").spawn().unwrap();
        let (spoken, said) = read(40);
        let _ = voice.wait();
        println!("a voice: loudest {:.2}, {} of {} readings at {TALKING_LEVEL} or over, said after {:?} readings", loudest(&spoken), spoken.iter().filter(|heard| **heard >= TALKING_LEVEL).count(), spoken.len(), said.iter().position(|said| *said));
        assert!(said.iter().any(|said| *said), "a voice at the mic is somebody talking");

        let quiet = (TALKING_QUIET.as_millis() / EVERY.as_millis()) as usize + 16;
        let (_, said) = read(quiet);
        assert_eq!(said.last(), Some(&false), "and quiet again is nobody talking");
    }
}
