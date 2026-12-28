//! One file out of the files a paused take was written in.
//!
//! Pausing ends the file being written and resuming begins another (`pause`
//! in `mac.rs`), so what happened meanwhile is in no file. When the take is
//! stopped, its parts are put end to end here into the one video the rest of
//! Duct knows, and the camera's into the one file of the camera.
//!
//! Every picture is copied as it is, never decoded or encoded again, into a
//! new file written by Apple's writer, and **each is given its time on the
//! joined file's one clock** (`fitted`, `clock`). So the joined file says what
//! a take that was never paused says: one stretch of pictures, in order. The
//! computer's sound, where a take has it, is decoded and encoded once on the
//! way, as one track (`sound`).
//!
//! That is not how this was first written, and the reason is worth keeping.
//! Apple's exporter joins files too, by listing each part as an edit: this
//! stretch of the track is those samples. WebKit follows such a list to the
//! frame. ffmpeg, which the render helper is, does not (measured 24 Dec
//! 2026): it drops a hole between two edits, so a screen's second part,
//! which like every part begins with a hole until its first picture, sat 80
//! ms early and a camera slid a little further with every pause; and sound
//! pieced from the parts' own packets drifted up to a packet a join. A file
//! with nothing to follow is read the same by both.
//!
//! - **A piece is a stretch of one file, put at a time in the new one.** The
//!   screen's parts go in whole, one after another. A camera's file begins
//!   before the screen's part, so each of its pieces starts a little way in.
//! - **A picture cannot be left out from the middle of a file**: the ones
//!   after it are drawn from it. So a camera's pictures from before its
//!   piece starts are kept and shown for one tick of the clock each, just
//!   ahead of the piece (`fitted`): under a hundredth of a second in all, at
//!   a moment the picture jumps anyway.
//! - **The screen's parts keep one beat** (`in_step`). A screen is drawn so
//!   many times a second, and each part's pictures fall on that beat from its
//!   own first one. A part is made a few milliseconds longer so the next
//!   one's fall on the first part's beat too: ffmpeg guesses a file's frame
//!   rate from the steps between its pictures and the render helper renders
//!   at its guess, and a second part off the beat made a screen recorded at
//!   120 a second read as 240.
//! - **The parts are read, never changed.** The joined file is a new one;
//!   whoever asked decides what becomes of the parts once it is whole.

use std::ffi::{c_void, CString};
use std::os::unix::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::time::{Duration, Instant};

use objc2::rc::Retained;
use objc2::runtime::AnyObject;
use objc2::{class, msg_send, Encode, Encoding, RefEncode};

use super::camera::CMTime;

/// How long Apple's writer may go without taking anything more before it is
/// given up on. Copying samples is as fast as the disk, and a writer that
/// stops says nothing: it only stops asking.
const STALLED_AFTER: Duration = Duration::from_secs(45);

/// How long to leave a writer that is not ready for more before asking again.
const ASK_AGAIN: Duration = Duration::from_micros(500);

/// `AVAssetReaderStatusCompleted` and `AVAssetWriterStatusCompleted`.
const COMPLETED: isize = 2;

/// `kCMTimeFlags_Valid`.
const VALID: u32 = 1;

/// `kCMTimeRoundingMethod_RoundHalfAwayFromZero`.
const ROUNDED: u32 = 1;

/// `kAudioFormatMPEG4AAC`: the four letters "aac ".
const AAC: u32 = u32::from_be_bytes(*b"aac ");

/// What the joined sound is written at, in bits a second: no less than
/// speech needs and no more than Apple's encoder takes for one channel.
const SOUND_RATE: std::ops::RangeInclusive<f32> = 64_000.0..=256_000.0;

/// A stretch of time in a track, as CoreMedia writes one.
#[repr(C)]
#[derive(Clone, Copy)]
struct CMTimeRange {
    start: CMTime,
    duration: CMTime,
}

// SAFETY: the same two fields in the same order as CoreMedia's own struct.
unsafe impl Encode for CMTimeRange {
    const ENCODING: Encoding = Encoding::Struct("?", &[CMTime::ENCODING, CMTime::ENCODING]);
}

/// How a stretch of a track is a stretch of the samples in its file.
#[repr(C)]
#[derive(Clone, Copy)]
struct CMTimeMapping {
    source: CMTimeRange,
    target: CMTimeRange,
}

// SAFETY: the same two fields in the same order as CoreMedia's own struct.
unsafe impl Encode for CMTimeMapping {
    const ENCODING: Encoding = Encoding::Struct("?", &[CMTimeRange::ENCODING, CMTimeRange::ENCODING]);
}

/// When one sample is shown and decoded, as CoreMedia writes it.
#[repr(C)]
#[derive(Clone, Copy)]
struct CMSampleTimingInfo {
    lasts: CMTime,
    shown: CMTime,
    decoded: CMTime,
}

/// What a track's sound is, as CoreAudio writes it. Only how many samples a
/// second and how many channels are read.
#[repr(C)]
struct AudioStreamBasicDescription {
    rate: f64,
    format: u32,
    flags: u32,
    bytes_per_packet: u32,
    frames_per_packet: u32,
    bytes_per_frame: u32,
    channels: u32,
    bits_per_channel: u32,
    reserved: u32,
}

/// One sample, or a few, with their times: CoreMedia's `CMSampleBuffer`.
#[repr(C)]
struct Sample {
    _opaque: [u8; 0],
}

// SAFETY: only ever behind a pointer, under the name CoreMedia gives it.
unsafe impl RefEncode for Sample {
    const ENCODING_REF: Encoding = Encoding::Pointer(&Encoding::Struct("opaqueCMSampleBuffer", &[]));
}

/// What a track's samples are: CoreMedia's `CMFormatDescription`.
#[repr(C)]
struct Format {
    _opaque: [u8; 0],
}

// SAFETY: as `Sample`.
unsafe impl RefEncode for Format {
    const ENCODING_REF: Encoding = Encoding::Pointer(&Encoding::Struct("opaqueCMFormatDescription", &[]));
}

#[link(name = "AVFoundation", kind = "framework")]
extern "C" {
    static AVMediaTypeVideo: *const AnyObject;
    static AVMediaTypeAudio: *const AnyObject;
    static AVFileTypeMPEG4: *const AnyObject;
    static AVFileTypeQuickTimeMovie: *const AnyObject;
    static AVFormatIDKey: *const AnyObject;
    static AVSampleRateKey: *const AnyObject;
    static AVNumberOfChannelsKey: *const AnyObject;
    static AVEncoderBitRateKey: *const AnyObject;
}

#[link(name = "CoreMedia", kind = "framework")]
extern "C" {
    fn CMTimeMake(value: i64, timescale: i32) -> CMTime;
    fn CMTimeGetSeconds(time: CMTime) -> f64;
    fn CMTimeConvertScale(time: CMTime, timescale: i32, method: u32) -> CMTime;
    fn CMSampleBufferGetNumSamples(sample: *mut Sample) -> isize;
    fn CMSampleBufferGetPresentationTimeStamp(sample: *mut Sample) -> CMTime;
    fn CMSampleBufferGetSampleTimingInfoArray(sample: *mut Sample, room: isize, timing: *mut CMSampleTimingInfo, needed: *mut isize) -> i32;
    fn CMSampleBufferCreateCopyWithNewTiming(allocator: *const c_void, sample: *mut Sample, count: isize, timing: *const CMSampleTimingInfo, copy: *mut *mut Sample) -> i32;
    fn CMAudioFormatDescriptionGetStreamBasicDescription(format: *const Format) -> *const AudioStreamBasicDescription;
}

#[link(name = "CoreFoundation", kind = "framework")]
extern "C" {
    fn CFRelease(object: *const c_void);
}

/// The kind of file the joined one is: the kind its parts are.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    /// The screen's video, with the computer's sound when it has one.
    Mp4,
    /// The camera's.
    Mov,
}

/// A stretch of one file and where it goes in the joined one.
#[derive(Debug, Clone, PartialEq)]
pub struct Piece {
    pub file: PathBuf,
    /// How far into the file the piece starts.
    pub from: Duration,
    /// How long it is at most: a file with less after `from` gives what it has.
    pub lasts: Duration,
    /// When it starts in the joined file.
    pub at: Duration,
}

fn seconds(of: CMTime) -> Option<Duration> {
    // SAFETY: a function that only reads the value it is handed.
    Duration::try_from_secs_f64(unsafe { CMTimeGetSeconds(of) }).ok()
}

/// A time counted in ticks of a clock that has `scale` of them a second.
/// None for a time CoreMedia calls no time at all.
fn ticks(of: CMTime, scale: i32) -> Option<i64> {
    // SAFETY: a function that only makes a value of its arguments.
    (of.flags & VALID != 0 && of.timescale > 0).then(|| unsafe { CMTimeConvertScale(of, scale, ROUNDED) }.value)
}

fn ticks_in(of: Duration, scale: i32) -> i64 {
    (of.as_secs_f64() * f64::from(scale)).round() as i64
}

fn at_tick(tick: i64, scale: i32) -> CMTime {
    // SAFETY: a function that only makes a value of its two arguments.
    unsafe { CMTimeMake(tick, scale) }
}

/// A file's address, as AVFoundation takes one.
///
/// # Safety
/// Called inside an autorelease pool.
unsafe fn url(file: &Path) -> Option<Retained<AnyObject>> {
    let path = CString::new(file.as_os_str().as_bytes()).ok()?;
    let path: Option<Retained<AnyObject>> = msg_send![class!(NSString), stringWithUTF8String: path.as_ptr()];
    msg_send![class!(NSURL), fileURLWithPath: &*path?]
}

/// The first track of `kind` in a file that is open, and the time it covers.
///
/// # Safety
/// `asset` is an `AVAsset` and `kind` one of AVFoundation's media types.
unsafe fn track(asset: &AnyObject, kind: *const AnyObject) -> Option<(Retained<AnyObject>, CMTimeRange)> {
    // Read here and now, which waits for the file's index: this never runs on
    // the main thread. Apple has newer calls that answer later; the answer is
    // needed before the next line either way.
    let tracks: Retained<AnyObject> = msg_send![asset, tracksWithMediaType: kind];
    let track: Option<Retained<AnyObject>> = msg_send![&*tracks, firstObject];
    let track = track?;
    let range: CMTimeRange = msg_send![&*track, timeRange];
    Some((track, range))
}

/// # Safety
/// Called inside an autorelease pool.
unsafe fn open(file: &Path) -> Option<Retained<AnyObject>> {
    msg_send![class!(AVURLAsset), URLAssetWithURL: &*url(file)?, options: std::ptr::null::<AnyObject>()]
}

/// How long the picture in `file` is. None for a file that is not a video.
/// What the tests measure a file with: a take's parts are measured together
/// (`in_step`).
#[cfg(test)]
pub fn length(file: &Path) -> Option<Duration> {
    // SAFETY: AVFoundation's own classes with the argument and return types
    // their headers declare, inside a pool that frees what they hand back.
    objc2::rc::autoreleasepool(|_| unsafe {
        let asset = open(file)?;
        let (_, range) = track(&asset, AVMediaTypeVideo)?;
        seconds(range.duration).filter(|length| !length.is_zero())
    })
}

/// Where each of a take's screen files goes in the joined video and how long
/// it is there, in the order given. With each file comes how it follows the
/// one before: nothing for a part's first file, which starts where the part
/// before it ends, as a take goes on after a pause; and for a file the
/// screen went on in with no pause (the computer's sound was switched), how
/// long after its part's first file it began.
///
/// A part's last file is as long as its picture. Every other file lasts
/// until the next begins, and the next begins up to one step between two
/// pictures late, so that its pictures fall on the first file's beat
/// (`stepped`). None for a file that is not a video, which is no part of
/// one, and for a file that follows a part's first when that one is none.
pub fn in_step(files: &[(PathBuf, Option<Duration>)]) -> Vec<Option<(Duration, Duration)>> {
    // SAFETY: as `length`.
    objc2::rc::autoreleasepool(|_| unsafe {
        let mut scale = 0i32;
        let mut beat = 0i64;
        let mut headed = false;
        let read: Vec<Option<(i64, i64, Option<i64>)>> = files
            .iter()
            .map(|(file, into)| {
                if into.is_none() {
                    headed = false;
                } else if !headed {
                    return None;
                }
                let asset = open(file)?;
                let (video, range) = track(&asset, AVMediaTypeVideo)?;
                if scale == 0 {
                    scale = msg_send![&*video, naturalTimeScale];
                    // The shortest any picture is shown for: a whole number of the screen's beats, and usually one.
                    let shortest: CMTime = msg_send![&*video, minFrameDuration];
                    beat = ticks(shortest, scale.max(1)).unwrap_or(0);
                }
                if scale <= 0 {
                    return None;
                }
                let (in_track, _) = stretch(&video)?;
                let lasts = ticks(range.duration, scale).filter(|lasts| *lasts > 0)?;
                let picture = ticks(in_track, scale)? - ticks(range.start, scale)?;
                headed |= into.is_none();
                Some((lasts, picture, into.map(|into| ticks_in(into, scale))))
            })
            .collect();
        let videos: Vec<(i64, i64, Option<i64>)> = read.iter().flatten().copied().collect();
        let mut placed = stepped(&videos, beat).into_iter();
        let time = |ticks: i64| Duration::from_nanos((ticks as u128 * 1_000_000_000 / scale as u128) as u64);
        read.iter().map(|file| file.and_then(|_| placed.next()).map(|(at, lasts)| (time(at), time(lasts)))).collect()
    })
}

// ---------------------------------------------------------------------------
// When each picture is shown: plain numbers, no Apple in it
// ---------------------------------------------------------------------------

/// Where each file starts in the joined video and how long it is there, in
/// ticks. `files` is each one's own length, how far into it its first
/// picture is, and how far into its part it began: nothing for a part's
/// first file, which starts where the file before it ends. `beat` is the
/// step the pictures keep.
///
/// Every file after the first starts as much later, less than a beat, as
/// puts its first picture a whole number of beats after the first file's;
/// the file before it lasts until then. A file inside a part is placed from
/// its part's start every time, so what it is late by never adds up.
fn stepped(files: &[(i64, i64, Option<i64>)], beat: i64) -> Vec<(i64, i64)> {
    let first = files.first().map_or(0, |(_, picture, _)| *picture);
    let mut placed: Vec<(i64, i64)> = Vec::with_capacity(files.len());
    let mut part = 0;
    for (lasts, picture, into) in files {
        if let Some(before) = placed.last_mut() {
            // Where the one before it ends, or so far into its part: and after the one before it began, either way.
            let wanted = into.map_or(before.0 + before.1, |into| (part + into).max(before.0 + beat.max(1)));
            let off = if beat > 1 { (wanted + picture - first).rem_euclid(beat) } else { 0 };
            let at = wanted + if off == 0 { 0 } else { beat - off };
            before.1 = at - before.0;
            if into.is_none() {
                part = at;
            }
            placed.push((at, *lasts));
        } else {
            placed.push((0, *lasts));
        }
    }
    placed
}

/// One picture on its way into the joined file. Times are ticks of the
/// joined file's clock.
#[derive(Debug, Clone, Copy, PartialEq)]
struct Picture {
    /// Which piece it is from and when its own file shows it: together, the
    /// order the pictures are seen in.
    piece: usize,
    seen: i64,
    /// The latest it may be shown in the joined file: when it happened, for
    /// one inside its piece; the last tick before the piece for one from
    /// before it, and the piece's own last tick for one from after it.
    by: i64,
}

/// The pictures of one piece that go into the joined file, in the order
/// their file decodes them. `read` is when that file shows each, `moved`
/// what to add to that to put it on the joined file's clock, and the piece
/// is shown from `starts` until `ends`.
///
/// A picture from before `starts` cannot be left out, since the ones after
/// it are drawn from it: it is asked to be shown just ahead of the piece,
/// where `clock` gives it a tick. Pictures from `ends` on are left out as far
/// as nothing needs them, which is all of them after the last one that
/// belongs: one before that is needed by a picture that does, and is shown
/// for a tick at the piece's end.
fn fitted(piece: usize, read: &[i64], moved: i64, starts: i64, ends: i64) -> Vec<Picture> {
    let kept = read.iter().rposition(|seen| seen + moved < ends).map_or(0, |last| last + 1);
    read[..kept]
        .iter()
        .map(|&seen| {
            let happened = seen + moved;
            let by = if happened < starts { starts - 1 } else { happened.min(ends - 1) };
            Picture { piece, seen, by }
        })
        .collect()
}

/// When each picture is shown and decoded in the joined file, and for how
/// long it is shown, in the order they were given: every piece's, one piece
/// after another, each in the order its file decodes them. `ends` is where
/// the joined file does.
///
/// Pictures are shown one after another, a tick apart at least, in the
/// order of their pieces. That is kept from the end backwards, so a picture
/// is only ever moved earlier, by as little as makes room for the next, and
/// one inside its piece with room around it is not moved at all. None when
/// a picture would be shown before the file begins.
///
/// A picture is decoded when the one shown that many places from the start
/// is shown, less one delay for the whole file: the least that has every
/// picture decoded by the time it is shown. That is the pattern Apple's own
/// writers leave, steps as long as the steps between pictures. It matters
/// because ffmpeg guesses a file's frame rate from those steps, and the
/// render helper renders at the rate it guesses: decode times packed a tick
/// apart at a join made a screen recorded at 120 a second read as 240.
fn clock(pictures: &[Picture], ends: i64) -> Option<Vec<(i64, i64, i64)>> {
    let mut order: Vec<usize> = (0..pictures.len()).collect();
    order.sort_by_key(|&n| (pictures[n].piece, pictures[n].seen));
    let mut times = vec![(0i64, 0i64, 0i64); pictures.len()];
    let mut next = ends.max(1);
    for &n in order.iter().rev() {
        let shown = pictures[n].by.min(next - 1);
        times[n] = (shown, 0, next - shown);
        next = shown;
    }
    if next < 0 {
        return None;
    }
    // `order` is now also the order they are shown in: the n-th to be decoded takes the n-th showing's time.
    let delay = order.iter().enumerate().map(|(n, &nth)| times[nth].0 - times[n].0).max().unwrap_or(0);
    for (n, &nth) in order.iter().enumerate() {
        times[n].1 = times[nth].0 - delay;
    }
    Some(times)
}

// ---------------------------------------------------------------------------
// Reading the parts and writing the whole
// ---------------------------------------------------------------------------

/// A piece's file, open, and how its pictures go into the joined file.
struct Part {
    asset: Retained<AnyObject>,
    video: Retained<AnyObject>,
    /// How many of its pictures go in, counted in the order they are decoded.
    kept: usize,
}

/// One file's samples being read as they are in it, one after another.
struct Reading {
    reader: Retained<AnyObject>,
    output: Retained<AnyObject>,
}

impl Reading {
    /// # Safety
    /// `asset` is an open `AVAsset` and `track` one of its tracks; inside a pool.
    unsafe fn of(asset: &AnyObject, track: &AnyObject) -> Option<Self> {
        let reader: Option<Retained<AnyObject>> = msg_send![class!(AVAssetReader), assetReaderWithAsset: asset, error: std::ptr::null_mut::<*mut AnyObject>()];
        // No settings: every sample as the file has it.
        let output: Option<Retained<AnyObject>> = msg_send![class!(AVAssetReaderTrackOutput), assetReaderTrackOutputWithTrack: track, outputSettings: std::ptr::null::<AnyObject>()];
        let output = output?;
        let _: () = msg_send![&*output, setAlwaysCopiesSampleData: false];
        Self::begun(reader?, output)
    }

    /// # Safety
    /// `output` is an `AVAssetReaderOutput` made for `reader`'s asset.
    unsafe fn begun(reader: Retained<AnyObject>, output: Retained<AnyObject>) -> Option<Self> {
        let fits: bool = msg_send![&*reader, canAddOutput: &*output];
        if !fits {
            return None;
        }
        let _: () = msg_send![&*reader, addOutput: &*output];
        let reading: bool = msg_send![&*reader, startReading];
        reading.then_some(Self { reader, output })
    }

    /// The next of what is read, the caller's to release. Null at the end,
    /// or where the reading stopped: `whole` says which.
    unsafe fn next(&self) -> *mut Sample {
        msg_send![&*self.output, copyNextSampleBuffer]
    }

    /// The next sample with a picture in it: a file's reader also hands over
    /// markers with none, where a stretch of the track begins or ends.
    unsafe fn next_picture(&self) -> *mut Sample {
        loop {
            let sample = self.next();
            if sample.is_null() || CMSampleBufferGetNumSamples(sample) > 0 {
                return sample;
            }
            CFRelease(sample.cast());
        }
    }

    /// Whether everything was read, once `next` has answered null.
    unsafe fn whole(&self) -> bool {
        let status: isize = msg_send![&*self.reader, status];
        status == COMPLETED
    }
}

impl Drop for Reading {
    fn drop(&mut self) {
        // SAFETY: a reader this made. Stops one that was left part of the way; does nothing to one that is done.
        let _: () = unsafe { msg_send![&*self.reader, cancelReading] };
    }
}

/// When a sample with one picture in it is shown.
unsafe fn timing(sample: *mut Sample) -> Option<CMSampleTimingInfo> {
    let mut one = CMSampleTimingInfo { lasts: at_tick(0, 1), shown: at_tick(0, 1), decoded: at_tick(0, 1) };
    let mut needed = 0isize;
    // Room for one: a file's pictures come one to a sample, and anything else is refused, not guessed at.
    (CMSampleBufferGetSampleTimingInfoArray(sample, 1, &mut one, &mut needed) == 0 && needed == 1).then_some(one)
}

/// Every picture in a track, in the order the file decodes them: when its
/// file shows each, in ticks of `scale`.
///
/// # Safety
/// As `Reading::of`.
unsafe fn pictures(asset: &AnyObject, video: &AnyObject, scale: i32) -> Option<Vec<i64>> {
    let reading = Reading::of(asset, video)?;
    let mut read = Vec::new();
    loop {
        let sample = reading.next_picture();
        if sample.is_null() {
            return reading.whole().then_some(read);
        }
        let times = timing(sample);
        CFRelease(sample.cast());
        read.push(ticks(times?.shown, scale)?);
    }
}

/// The one stretch of a track that is samples, as (where it starts in the
/// track, where in the samples). None for a track in more stretches than
/// one: nothing Apple's recorders write, and not something to guess at.
///
/// # Safety
/// `video` is an `AVAssetTrack`.
unsafe fn stretch(video: &AnyObject) -> Option<(CMTime, CMTime)> {
    let segments: Retained<AnyObject> = msg_send![video, segments];
    let count: usize = msg_send![&*segments, count];
    let mut found = None;
    for index in 0..count {
        let segment: Retained<AnyObject> = msg_send![&*segments, objectAtIndex: index];
        let hole: bool = msg_send![&*segment, isEmpty];
        if hole {
            continue;
        }
        if found.is_some() {
            return None;
        }
        let mapping: CMTimeMapping = msg_send![&*segment, timeMapping];
        found = Some((mapping.target.start, mapping.source.start));
    }
    found
}

/// The parts' sound being read as one, and the writer's side that takes it.
struct Heard {
    reading: Reading,
    input: Retained<AnyObject>,
    done: bool,
    /// When the writer last took some.
    moved: Instant,
}

impl Heard {
    /// Hand the writer sound for as long as it takes more, up to what is
    /// heard at `until` (seconds into the joined file), or all there is.
    /// False once something has gone wrong.
    ///
    /// The two tracks are written side by side: a writer that is waiting for
    /// one of them takes no more of the other.
    unsafe fn feed(&mut self, until: Option<f64>) -> bool {
        while !self.done {
            let ready: bool = msg_send![&*self.input, isReadyForMoreMediaData];
            if !ready {
                break;
            }
            let sample = self.reading.next();
            if sample.is_null() {
                let _: () = msg_send![&*self.input, markAsFinished];
                self.done = true;
                return self.reading.whole();
            }
            let at = CMTimeGetSeconds(CMSampleBufferGetPresentationTimeStamp(sample));
            let taken: bool = msg_send![&*self.input, appendSampleBuffer: sample];
            CFRelease(sample.cast());
            if !taken {
                return false;
            }
            self.moved = Instant::now();
            if until.is_some_and(|until| at > until) {
                break;
            }
        }
        true
    }
}

/// The pieces' sound, each where it was, to be read as one and written as
/// one new track. None where no piece has any; an error where it cannot be.
///
/// Decoded and encoded once, and for a reason found by measuring: a track
/// pieced together out of the parts' own packets is an edit for each part,
/// and ffmpeg places every edit after the first up to a packet out. Five
/// parts were a tenth of a second out by the last. Laid out at its own
/// times and encoded as one track, a hole between two parts as silence, it
/// is where it was to within a sample over five parts.
///
/// # Safety
/// `parts` are the pieces' files, open, in the same order; `writer` an
/// `AVAssetWriter` that has not started; inside a pool.
unsafe fn sound(pieces: &[Piece], parts: &[Part], writer: &AnyObject) -> Result<Option<Heard>, ()> {
    let laid: Retained<AnyObject> = msg_send![class!(AVMutableComposition), composition];
    let into: Option<Retained<AnyObject>> = msg_send![&*laid, addMutableTrackWithMediaType: AVMediaTypeAudio, preferredTrackID: 0i32];
    let into = into.ok_or(())?;
    let mut settings = None;
    for (piece, part) in pieces.iter().zip(parts) {
        let Some((source, range)) = track(&part.asset, AVMediaTypeAudio) else { continue };
        let seen: CMTimeRange = msg_send![&*part.video, timeRange];
        // The stretch of the file this piece is, on the file's own clock, and the sound that falls in it.
        let from = seconds(seen.start).ok_or(())? + piece.from;
        let until = from + piece.lasts;
        let starts = seconds(range.start).ok_or(())?;
        let (begins, ends) = (starts.max(from), (starts + seconds(range.duration).ok_or(())?).min(until));
        let Some(lasts) = ends.checked_sub(begins).filter(|lasts| !lasts.is_zero()) else { continue };
        // On the sound's own clock, in whole samples: handed times finer than a sample, Apple's
        // encoder stopped a third of the way into five parts and never said why (24 Dec 2026).
        let rate: i32 = msg_send![&*source, naturalTimeScale];
        let samples = |of: Duration| at_tick(ticks_in(of, rate), rate);
        let stretch = CMTimeRange { start: samples(begins), duration: samples(lasts) };
        let put: bool = msg_send![&*into, insertTimeRange: stretch, ofTrack: &*source, atTime: samples(piece.at + (begins - from)), error: std::ptr::null_mut::<*mut AnyObject>()];
        if !put {
            return Err(());
        }
        if settings.is_none() {
            settings = Some(sound_settings(&source, writer).ok_or(())?);
        }
    }
    let Some(settings) = settings else { return Ok(None) };
    let reader: Option<Retained<AnyObject>> = msg_send![class!(AVAssetReader), assetReaderWithAsset: &*laid, error: std::ptr::null_mut::<*mut AnyObject>()];
    let tracks: Retained<AnyObject> = msg_send![class!(NSArray), arrayWithObject: &*into];
    // No settings here either: the sound decoded, as plain samples.
    let output: Option<Retained<AnyObject>> = msg_send![class!(AVAssetReaderAudioMixOutput), assetReaderAudioMixOutputWithAudioTracks: &*tracks, audioSettings: std::ptr::null::<AnyObject>()];
    let input: Retained<AnyObject> = msg_send![class!(AVAssetWriterInput), assetWriterInputWithMediaType: AVMediaTypeAudio, outputSettings: &*settings];
    let _: () = msg_send![&*input, setExpectsMediaDataInRealTime: false];
    let fits: bool = msg_send![writer, canAddInput: &*input];
    if !fits {
        return Err(());
    }
    let _: () = msg_send![writer, addInput: &*input];
    let reading = Reading::begun(reader.ok_or(())?, output.ok_or(())?).ok_or(())?;
    Ok(Some(Heard { reading, input, done: false, moved: Instant::now() }))
}

/// What the joined sound is encoded as: AAC, as many samples a second and
/// channels as `source` has, at about its rate. The writer is asked whether
/// it takes them before it is handed them, because handed settings it does
/// not take it raises an exception, and this is Rust.
///
/// # Safety
/// `source` is an `AVAssetTrack` with sound in it, `writer` an `AVAssetWriter`.
unsafe fn sound_settings(source: &AnyObject, writer: &AnyObject) -> Option<Retained<AnyObject>> {
    let formats: Retained<AnyObject> = msg_send![source, formatDescriptions];
    let format: Option<Retained<AnyObject>> = msg_send![&*formats, firstObject];
    let format = format?;
    let is = CMAudioFormatDescriptionGetStreamBasicDescription(Retained::as_ptr(&format).cast()).as_ref()?;
    let data_rate: f32 = msg_send![source, estimatedDataRate];
    let set = |settings: &AnyObject, key: *const AnyObject, value: Retained<AnyObject>| {
        let _: () = msg_send![settings, setObject: &*value, forKey: key];
    };
    let made = |with_rate: bool| -> Option<Retained<AnyObject>> {
        let settings: Retained<AnyObject> = msg_send![class!(NSMutableDictionary), dictionary];
        set(&settings, AVFormatIDKey, msg_send![class!(NSNumber), numberWithUnsignedInt: AAC]);
        set(&settings, AVSampleRateKey, msg_send![class!(NSNumber), numberWithDouble: is.rate]);
        set(&settings, AVNumberOfChannelsKey, msg_send![class!(NSNumber), numberWithUnsignedInt: is.channels]);
        if with_rate {
            set(&settings, AVEncoderBitRateKey, msg_send![class!(NSNumber), numberWithInt: data_rate.clamp(*SOUND_RATE.start(), *SOUND_RATE.end()) as i32]);
        }
        let taken: bool = msg_send![writer, canApplyOutputSettings: &*settings, forMediaType: AVMediaTypeAudio];
        taken.then_some(settings)
    };
    // At the encoder's own rate where it will not take the parts'.
    made(true).or_else(|| made(false))
}

/// Write `pieces` into `out`, a file that is not there yet, each at its
/// time, with every picture as it was. True once the file is whole. Blocks
/// for as long as copying the files takes, so never call it on the main
/// thread.
///
/// The first piece starts where its file does, or the joined file would
/// have to show a picture before it begins.
pub fn join(pieces: &[Piece], out: &Path, kind: Kind) -> bool {
    if pieces.is_empty() || out.exists() {
        return false;
    }
    // SAFETY: AVFoundation's own classes with the argument and return types
    // their headers declare, inside a pool that frees what they hand back.
    // Every object is checked for nil before use.
    objc2::rc::autoreleasepool(|_| unsafe {
        let Some(to) = url(out) else { return false };
        let file_type = match kind {
            Kind::Mp4 => AVFileTypeMPEG4,
            Kind::Mov => AVFileTypeQuickTimeMovie,
        };
        let writer: Option<Retained<AnyObject>> = msg_send![class!(AVAssetWriter), assetWriterWithURL: &*to, fileType: file_type, error: std::ptr::null_mut::<*mut AnyObject>()];
        let Some(writer) = writer else { return false };
        let mut started = false;
        let whole = written(pieces, &writer, &mut started).is_some();
        if !whole {
            if started {
                let _: () = msg_send![&*writer, cancelWriting];
            }
            let _ = std::fs::remove_file(out);
        }
        whole
    })
}

/// # Safety
/// `writer` is an `AVAssetWriter` that has not started; inside a pool.
unsafe fn written(pieces: &[Piece], writer: &AnyObject, started: &mut bool) -> Option<()> {
    // Every file open for as long as this runs: a track is only good while its file is held.
    let mut parts = Vec::with_capacity(pieces.len());
    let mut shown = Vec::new();
    let mut scale = 0i32;
    let mut hint = None;
    for (n, piece) in pieces.iter().enumerate() {
        let asset = open(&piece.file)?;
        // A part with no picture is not a part of a video.
        let (video, range) = track(&asset, AVMediaTypeVideo)?;
        if n == 0 {
            // The joined file counts time the way its parts do, so a time in one is the same number in the other.
            scale = msg_send![&*video, naturalTimeScale];
            let formats: Retained<AnyObject> = msg_send![&*video, formatDescriptions];
            hint = msg_send![&*formats, firstObject];
        }
        if scale <= 0 {
            return None;
        }
        let (in_track, in_samples) = stretch(&video)?;
        let (starts, ends) = (ticks_in(piece.at, scale), ticks_in(piece.at + piece.lasts, scale));
        // A sample's own time, less where the samples of the track's one stretch start, is how far into that
        // stretch it is; the stretch starts a hole's length into the track, and the piece `from` into that.
        let moved = starts - ticks_in(piece.from, scale) + ticks(in_track, scale)? - ticks(range.start, scale)? - ticks(in_samples, scale)?;
        let read = pictures(&asset, &video, scale)?;
        let fit = fitted(n, &read, moved, starts, ends);
        parts.push(Part { asset, video, kept: fit.len() });
        shown.extend(fit);
    }
    let ends = pieces.iter().map(|piece| ticks_in(piece.at + piece.lasts, scale)).max()?;
    let times = clock(&shown, ends).filter(|times| !times.is_empty())?;

    let hint: Retained<AnyObject> = hint?;
    let input: Retained<AnyObject> = msg_send![class!(AVAssetWriterInput), assetWriterInputWithMediaType: AVMediaTypeVideo, outputSettings: std::ptr::null::<AnyObject>(), sourceFormatHint: Retained::as_ptr(&hint).cast::<Format>()];
    let _: () = msg_send![&*input, setExpectsMediaDataInRealTime: false];
    let _: () = msg_send![&*input, setMediaTimeScale: scale];
    let fits: bool = msg_send![writer, canAddInput: &*input];
    if !fits {
        return None;
    }
    let _: () = msg_send![writer, addInput: &*input];
    let mut heard = sound(pieces, &parts, writer).ok()?;
    *started = msg_send![writer, startWriting];
    if !*started {
        return None;
    }
    let _: () = msg_send![writer, startSessionAtSourceTime: at_tick(0, scale)];

    let mut times = times.into_iter();
    for part in &parts {
        let reading = Reading::of(&part.asset, &part.video)?;
        for _ in 0..part.kept {
            let (shown, decoded, lasts) = times.next()?;
            let sample = reading.next_picture();
            if sample.is_null() {
                return None;
            }
            let moved = CMSampleTimingInfo { lasts: at_tick(lasts, scale), shown: at_tick(shown, scale), decoded: at_tick(decoded, scale) };
            let mut copy = std::ptr::null_mut();
            // The same bytes under new times: nothing of the picture is copied.
            let made = CMSampleBufferCreateCopyWithNewTiming(std::ptr::null(), sample, 1, &moved, &mut copy);
            CFRelease(sample.cast());
            if made != 0 || copy.is_null() {
                return None;
            }
            let mut taken = ready(&input, heard.as_mut());
            if taken {
                taken = msg_send![&*input, appendSampleBuffer: copy];
            }
            CFRelease(copy.cast());
            if !taken {
                return None;
            }
            if let Some(heard) = heard.as_mut() {
                if !heard.feed(Some(shown as f64 / f64::from(scale))) {
                    return None;
                }
            }
        }
    }
    let _: () = msg_send![&*input, markAsFinished];
    if let Some(heard) = heard.as_mut() {
        // What is heard after the last picture: all of it, however long, for as long as it keeps moving.
        while !heard.done {
            if !heard.feed(None) || heard.moved.elapsed() > STALLED_AFTER {
                return None;
            }
            std::thread::sleep(ASK_AGAIN);
        }
    }
    let _: () = msg_send![writer, endSessionAtSourceTime: at_tick(ends, scale)];
    // The block only sends on a channel, from whichever thread Apple calls it.
    let (told, done) = mpsc::channel();
    let finished = block2::RcBlock::new(move || {
        let _ = told.send(());
    });
    let _: () = msg_send![writer, finishWritingWithCompletionHandler: &*finished];
    done.recv_timeout(STALLED_AFTER).ok()?;
    let status: isize = msg_send![writer, status];
    (status == COMPLETED).then_some(())
}

/// Wait until the writer takes another picture, handing it sound meanwhile:
/// it will not take more of one track while it waits for the other. False
/// when it never does, or the sound went wrong.
///
/// # Safety
/// `input` is an `AVAssetWriterInput` of a writer that is writing.
unsafe fn ready(input: &AnyObject, mut heard: Option<&mut Heard>) -> bool {
    let asked = Instant::now();
    loop {
        let ready: bool = msg_send![input, isReadyForMoreMediaData];
        if ready {
            return true;
        }
        if let Some(heard) = heard.as_mut() {
            if !heard.feed(None) {
                return false;
            }
        }
        // Given up on only when neither track has moved for that long.
        if asked.elapsed() > STALLED_AFTER && heard.as_ref().is_none_or(|heard| heard.moved.elapsed() > STALLED_AFTER) {
            return false;
        }
        std::thread::sleep(ASK_AGAIN);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Two short videos made by Apple's own encoder, as the recorder's files
    /// are: `fixtures/README.md` says how. Each is 128 by 128 at 30 frames a
    /// second, with sound; the first is one second long and the second two.
    fn parts(dir: &Path) -> [PathBuf; 2] {
        let parts = [dir.join("one.mp4"), dir.join("two.mp4")];
        std::fs::write(&parts[0], include_bytes!("fixtures/one.mp4")).unwrap();
        std::fs::write(&parts[1], include_bytes!("fixtures/two.mp4")).unwrap();
        parts
    }

    fn near(length: Option<Duration>, seconds: f64) -> bool {
        // Within a frame of a video at 30 a second.
        length.is_some_and(|length| (length.as_secs_f64() - seconds).abs() < 1.0 / 30.0)
    }

    /// The clock the tests read a file on: a millionth of a second, finer than any file's own.
    const MICROS: i32 = 1_000_000;

    /// Whether two lists of times are the same to a tick of a file's clock.
    fn alike(got: &[i64], wanted: &[i64]) -> bool {
        got.len() == wanted.len() && got.iter().zip(wanted).all(|(got, wanted)| (got - wanted).abs() <= 100)
    }

    /// What a file says of itself, read the way the join reads its parts:
    /// when each picture is shown, in microseconds on the track's own clock
    /// and in order, and how many stretches its picture and its sound are in.
    fn said(file: &Path) -> (Vec<i64>, usize, Option<usize>) {
        objc2::rc::autoreleasepool(|_| unsafe {
            let asset = open(file).expect("the file opens");
            let (video, range) = track(&asset, AVMediaTypeVideo).expect("it has a picture");
            let stretches = |track: &AnyObject| {
                let segments: Retained<AnyObject> = msg_send![track, segments];
                let count: usize = msg_send![&*segments, count];
                let samples = |index: &usize| {
                    let segment: Retained<AnyObject> = msg_send![&*segments, objectAtIndex: *index];
                    let hole: bool = msg_send![&*segment, isEmpty];
                    !hole
                };
                (0..count).filter(samples).count()
            };
            let (in_track, in_samples) = stretch(&video).expect("its picture is one stretch");
            let moved = ticks(in_track, MICROS).unwrap() - ticks(range.start, MICROS).unwrap() - ticks(in_samples, MICROS).unwrap();
            let mut shown: Vec<i64> = pictures(&asset, &video, MICROS).expect("its pictures are read").iter().map(|shown| shown + moved).collect();
            shown.sort_unstable();
            (shown, stretches(&video), track(&asset, AVMediaTypeAudio).map(|(sound, _)| stretches(&sound)))
        })
    }

    #[test]
    fn parts_put_end_to_end_make_one_video_as_long_as_all_of_them() {
        let dir = tempfile::tempdir().unwrap();
        let [one, two] = parts(dir.path());
        let lengths = [length(&one).unwrap(), length(&two).unwrap()];
        assert!(near(Some(lengths[0]), 1.0) && near(Some(lengths[1]), 2.0), "{lengths:?}");
        // Thirty pictures a second and a whole second of them: the second part is on the beat as it is.
        let text = dir.path().join("notes.mp4");
        std::fs::write(&text, b"not a video").unwrap();
        assert_eq!(in_step(&[(one.clone(), None), (text.clone(), None), (two.clone(), None)]), [Some((Duration::ZERO, lengths[0])), None, Some((lengths[0], lengths[1]))]);
        // The screen went on in the second file 600 ms into the first, with no pause: the first is there
        // until then, whatever it recorded after. A file that follows one that is no video is none either.
        let into = Duration::from_millis(600);
        assert_eq!(in_step(&[(one.clone(), None), (two.clone(), Some(into))]), [Some((Duration::ZERO, into)), Some((into, lengths[1]))]);
        assert_eq!(in_step(&[(text, None), (two.clone(), Some(into)), (one.clone(), None)]), [None, None, Some((Duration::ZERO, lengths[0]))]);

        let whole = dir.path().join("whole.mp4");
        let pieces = [
            Piece { file: one.clone(), from: Duration::ZERO, lasts: lengths[0], at: Duration::ZERO },
            Piece { file: two.clone(), from: Duration::ZERO, lasts: lengths[1], at: lengths[0] },
        ];
        assert!(join(&pieces, &whole, Kind::Mp4));
        assert!(near(length(&whole), 3.0), "{:?}", length(&whole));

        // Every picture of both, each when it was: the second part's as far after the first part's length as
        // they are after their own file's start. And one stretch of picture and one of sound, so there is
        // nothing in the file for one reader to follow and another to drop.
        let (first, second, joined) = (said(&one), said(&two), said(&whole));
        let after = lengths[0].as_micros() as i64;
        let wanted: Vec<i64> = first.0.iter().copied().chain(second.0.iter().map(|shown| shown + after)).collect();
        assert!(alike(&joined.0, &wanted), "{:?}\n{wanted:?}", joined.0);
        assert_eq!((joined.1, joined.2), (1, Some(1)));
        // The parts are read and left as they were.
        assert!(near(length(&one), 1.0) && near(length(&two), 2.0));
    }

    #[test]
    fn a_piece_may_start_part_of_the_way_in_and_stop_before_the_end() {
        let dir = tempfile::tempdir().unwrap();
        let [one, two] = parts(dir.path());
        let whole = dir.path().join("whole.mov");
        // As a camera's parts are joined: the first from its start, the second from a little way in, each
        // cut off where the screen's part ends.
        let pieces = [
            Piece { file: one.clone(), from: Duration::ZERO, lasts: Duration::from_millis(500), at: Duration::ZERO },
            Piece { file: two.clone(), from: Duration::from_millis(400), lasts: Duration::from_secs(1), at: Duration::from_millis(500) },
        ];
        assert!(join(&pieces, &whole, Kind::Mov));
        assert!(near(length(&whole), 1.5), "{:?}", length(&whole));

        let (first, second, joined) = (said(&one), said(&two), said(&whole));
        // What belongs is when it was: the first file's first half second, then the second file's
        // second from 400 ms in, moved to start at half a second.
        let wanted: Vec<i64> = first.0.iter().copied().filter(|shown| *shown < 500_000).chain(second.0.iter().filter(|shown| (400_000..1_400_000).contains(*shown)).map(|shown| shown + 100_000)).collect();
        let ahead = 499_000..500_000;
        let belongs: Vec<i64> = joined.0.iter().copied().filter(|shown| !ahead.contains(shown)).collect();
        assert!(alike(&belongs, &wanted), "{belongs:?}\n{wanted:?}");
        // The second file's pictures from before 400 ms are still there, since the ones after are drawn
        // from them: each for a tick, in the last thousandth of a second before its piece.
        let before = second.0.iter().filter(|shown| **shown < 400_000).count();
        assert!(before > 0 && joined.0.iter().filter(|shown| ahead.contains(*shown)).count() == before, "{:?}", joined.0);
        assert_eq!(joined.1, 1);

        // A first piece from part of the way in would have pictures to show before the file begins.
        let late = [Piece { file: one, from: Duration::from_millis(300), lasts: Duration::from_millis(500), at: Duration::ZERO }];
        assert!(!join(&late, &dir.path().join("late.mov"), Kind::Mov));
        assert!(!dir.path().join("late.mov").exists());
    }

    #[test]
    fn a_picture_is_shown_when_it_happened_and_only_moved_to_keep_the_order() {
        // Two parts of four pictures, ten ticks apart, the second file's own clock starting at 100.
        let first = fitted(0, &[0, 10, 20, 30], 0, 0, 40);
        let second = fitted(1, &[100, 110, 120, 130], -60, 40, 80);
        let both: Vec<Picture> = first.iter().chain(&second).copied().collect();
        let times = clock(&both, 80).unwrap();
        assert_eq!(times.iter().map(|(shown, _, _)| *shown).collect::<Vec<_>>(), [0, 10, 20, 30, 40, 50, 60, 70]);
        assert_eq!(times.iter().map(|(_, decoded, _)| *decoded).collect::<Vec<_>>(), [0, 10, 20, 30, 40, 50, 60, 70]);
        // Each lasts until the next, and the last until the end.
        assert!(times.iter().all(|(_, _, lasts)| *lasts == 10));

        // A part that begins with a hole (a still screen): its first picture is later, and the last of the
        // part before it is shown until then.
        let second = fitted(1, &[100, 110], -40, 40, 80);
        let times = clock(&first.iter().chain(&second).copied().collect::<Vec<_>>(), 80).unwrap();
        assert_eq!(times[3..], [(30, 30, 30), (60, 60, 10), (70, 70, 10)]);
    }

    #[test]
    fn a_part_is_made_a_little_longer_so_the_next_starts_on_the_beat() {
        // Parts put end to end, as a take goes on after a pause: how long each is there.
        let lengths = |parts: &[(i64, i64)], beat| stepped(&parts.iter().map(|(lasts, picture)| (*lasts, *picture, None)).collect::<Vec<_>>(), beat).into_iter().map(|(_, lasts)| lasts).collect::<Vec<_>>();
        // Pictures every 5 ticks, each part's first at its start. The first part is 1,223 long, so the
        // second's would land 2 ticks before a beat: the first part is 2 longer.
        assert_eq!(lengths(&[(1223, 0), (1220, 0)], 5), [1225, 1220]);
        assert_eq!(stepped(&[(1223, 0, None), (1220, 0, None)], 5), [(0, 1225), (1225, 1220)]);
        // The third begins with a still screen, its first picture 417 in: 3 more put it on the beat.
        assert_eq!(lengths(&[(1223, 0), (1220, 0), (900, 417)], 5), [1225, 1223, 900]);
        assert_eq!((1225 + 1223 + 417) % 5, 0);
        // The beat is counted from the first part's first picture, wherever in its part that is.
        assert_eq!(lengths(&[(1223, 3), (1220, 0)], 5), [1223, 1220]);
        // Already on the beat, one part alone, or no beat to keep: as long as they are.
        assert_eq!(lengths(&[(1220, 0), (1220, 0)], 5), [1220, 1220]);
        assert_eq!(lengths(&[(1223, 3)], 5), [1223]);
        assert_eq!(lengths(&[(1223, 3), (1220, 0)], 0), [1223, 1220]);
        assert_eq!(stepped(&[], 5), []);
    }

    #[test]
    fn a_file_the_screen_went_on_in_is_where_it_began_and_the_one_before_it_ends_there() {
        // One part in three files: the screen went on in the second 1,000 ticks into the part and in the
        // third at 2,001, each begun before the one before it was ended. A file is there until the next
        // begins, whatever it recorded after that; the last is as long as its picture.
        assert_eq!(stepped(&[(1100, 0, None), (1100, 0, Some(1000)), (700, 0, Some(2001))], 5), [(0, 1000), (1000, 1005), (2005, 700)]);
        // Late by less than a beat each, counted from the part's start: ten files on, still under a beat.
        let ten: Vec<(i64, i64, Option<i64>)> = (0..10).map(|n| (400, 0, (n > 0).then_some(n * 301))).collect();
        let placed = stepped(&ten, 5);
        assert!(placed.iter().zip(&ten).all(|((at, _), (_, _, into))| (0..5).contains(&(at - into.unwrap_or(0)))), "{placed:?}");
        // A part after a pause starts where the one before it ends, and its own files are counted from there.
        assert_eq!(stepped(&[(1000, 0, None), (500, 0, Some(800)), (900, 0, None), (300, 0, Some(600))], 5), [(0, 800), (800, 500), (1300, 600), (1900, 300)]);
        // A file that began before the one before it (the clocks said so): after it by a beat all the same.
        assert_eq!(stepped(&[(1000, 0, None), (500, 0, Some(800)), (500, 0, Some(800))], 5), [(0, 800), (800, 5), (805, 500)]);
    }

    #[test]
    fn pictures_decoded_out_of_order_stay_decodable_across_a_join() {
        // A file that decodes 0, 30, 10, 20 (the picture at 30 is drawn first, the two before it from it),
        // as an encoder that reorders writes.
        let reordered = [10, 40, 20, 30];
        let first = fitted(0, &reordered, -10, 0, 40);
        let second = fitted(1, &reordered, 30, 40, 80);
        let times = clock(&first.iter().chain(&second).copied().collect::<Vec<_>>(), 80).unwrap();
        assert_eq!(times.iter().map(|(shown, _, _)| *shown).collect::<Vec<_>>(), [0, 30, 10, 20, 40, 70, 50, 60]);
        // Decoded a step apart, as they are shown a step apart, and one step ahead: the least that has
        // the picture at 10 decoded by then.
        assert_eq!(times.iter().map(|(_, decoded, _)| *decoded).collect::<Vec<_>>(), [-10, 0, 10, 20, 30, 40, 50, 60]);

        // The same after a part that shows its pictures at uneven steps: the steps between decodings
        // are the steps between showings, never a row of single ticks.
        let plain = fitted(0, &[0, 10, 20, 35], 0, 0, 40);
        let times = clock(&plain.iter().chain(&second).copied().collect::<Vec<_>>(), 80).unwrap();
        assert_eq!(times.iter().map(|(_, decoded, _)| *decoded).collect::<Vec<_>>(), [-10, 0, 10, 25, 30, 40, 50, 60]);
        assert!(times.iter().all(|(shown, decoded, _)| decoded <= shown), "{times:?}");
    }

    #[test]
    fn a_picture_from_outside_its_piece_is_kept_for_a_tick_or_left_out() {
        // A camera's second file begins 25 ticks before its piece does. Its first three pictures are from
        // before the piece: kept, since the fourth is drawn from them, and shown in the three ticks ahead
        // of it. The first file runs on past its piece: nothing needs those, so they are left out.
        let first = fitted(0, &[0, 10, 20, 30, 40, 50], 0, 0, 40);
        assert_eq!(first.len(), 4);
        let second = fitted(1, &[0, 10, 20, 30, 40], 15, 40, 80);
        assert_eq!(second.iter().map(|picture| picture.by).collect::<Vec<_>>(), [39, 39, 39, 45, 55]);
        let times = clock(&first.iter().chain(&second).copied().collect::<Vec<_>>(), 80).unwrap();
        assert_eq!(times.iter().map(|(shown, _, _)| *shown).collect::<Vec<_>>(), [0, 10, 20, 30, 37, 38, 39, 45, 55]);

        // Reordered at the end of a piece: the picture at 40 is past the end, and the one at 30 is drawn
        // from it. It stays, for the piece's last tick, and the one it is there for is shown just before.
        let ending = fitted(0, &[0, 20, 10, 40, 30, 60, 50], 0, 0, 35);
        assert_eq!(ending.len(), 5);
        let times = clock(&ending, 35).unwrap();
        assert_eq!(times.iter().map(|(shown, _, _)| *shown).collect::<Vec<_>>(), [0, 20, 10, 34, 30]);

        // Nothing can be shown before the file begins.
        assert_eq!(clock(&fitted(0, &[0, 10], -5, 0, 40), 40), None);
        assert_eq!(clock(&[], 40), Some(vec![]));
    }

    #[test]
    fn nothing_is_joined_over_a_file_or_out_of_what_is_not_a_video() {
        let dir = tempfile::tempdir().unwrap();
        let [one, _] = parts(dir.path());
        let piece = |file: &Path| Piece { file: file.to_path_buf(), from: Duration::ZERO, lasts: Duration::from_secs(1), at: Duration::ZERO };

        // Never over a file that is there, the parts least of all.
        assert!(!join(&[piece(&one)], &one, Kind::Mp4));
        assert!(near(length(&one), 1.0));

        let text = dir.path().join("notes.mp4");
        std::fs::write(&text, b"not a video").unwrap();
        assert_eq!(length(&text), None);
        assert_eq!(length(&dir.path().join("nowhere.mp4")), None);
        let out = dir.path().join("out.mp4");
        assert!(!join(&[piece(&one), piece(&text)], &out, Kind::Mp4));
        assert!(!join(&[], &out, Kind::Mp4));
        assert!(!out.exists(), "and it leaves no half-made file");
    }
}
