//! Where each word of a transcript really starts and stops (issue #966).
//!
//! A speech model says what was said and roughly when: its times sit on a
//! coarse grid, and a word's end is often just the next word's start. A cut
//! placed on those times clips the start of a word or keeps the tail of the
//! one before. Forced alignment listens again with the transcript in hand: a
//! small acoustic model (wav2vec 2.0 base, trained on 960 hours of read
//! English) says which letter it hears in every 20 ms of the voice, and the
//! one path through those letters that spells the transcript says where each
//! word is.
//!
//! This is `engine/align/align.py` in Rust, step for step, because the app
//! ships no Python. The Python stays the reference. `align/tests.rs` holds
//! each step to values that script's own functions printed, and its ignored
//! test holds the whole to the script's answer on a real take: on two of them
//! (eight and 27 minutes) every word lands on Python's millisecond. Where the
//! two could differ (how a half is rounded, which of two equal paths wins)
//! this file does what numpy does, and says so.
//!
//! Only times change. No word is added, dropped, reordered or respelled, so
//! a cut list made on the transcript still names the same words.
//!
//! Two halves:
//!
//! - **The arithmetic** (everything outside `model`) is plain Rust with no
//!   model in it, so it compiles and is tested on every computer CI has.
//! - **The listening** (`model`) runs the acoustic model in the ONNX Runtime
//!   the transcripts already link, on Apple silicon only, like them
//!   (`engine.rs` says why).
//!
//! English only: the model knows the letters A to Z and the apostrophe. A
//! word with none of those (a number, a symbol, a word in another script) is
//! not searched for; it is put between its neighbours. Nobody tells this
//! file which language a voice is in, so it judges by what it heard: when
//! the words were only half recognised it moves none of them (`clear`,
//! `edges`).
//!
//! A page hands over one piece of a voice and the words heard in it
//! (`local_edges_start`); the job runs where the transcripts' jobs do
//! (`speech::Registry::start_edges`), one model in memory at a time.

use std::sync::atomic::{AtomicBool, Ordering};

use super::speech::SAMPLE_RATE;
use super::Code;

/// What the model can say of one frame: nothing (the CTC blank), a gap
/// between words, or one of 27 letters.
pub const CLASSES: usize = 29;
const BLANK: u8 = 0;
const GAP: u8 = 1;
/// The letters in the model's own order; a letter's class is its place here
/// plus two. The model has 32 outputs: the blank, three it never uses for
/// this, then the gap and these.
const LETTERS: &str = "ETAONIHSRDLUMWCFGYPBVK'XJQZ";
/// Which of the model's 32 outputs each class is.
#[cfg_attr(not(all(target_os = "macos", target_arch = "aarch64")), allow(dead_code))]
const MODEL_OUTPUTS: usize = 32;
#[cfg_attr(not(all(target_os = "macos", target_arch = "aarch64")), allow(dead_code))]
const FIRST_KEPT_OUTPUT: usize = 4;

/// The voice is heard in windows of this length: the model's attention costs
/// the square of what it is given.
const WINDOW_SECONDS: usize = 30;
/// Sound either side of a window that the model hears and whose frames are
/// thrown away, so a word at a window's edge is heard whole.
#[cfg_attr(not(all(target_os = "macos", target_arch = "aarch64")), allow(dead_code))]
const CONTEXT_SECONDS: usize = 2;
/// How far from where the speech model put a word it is looked for at first.
/// Those times are rarely two seconds out.
const BAND_SECONDS: f64 = 10.0;

/// Below this a word was barely recognised (the model's mean certainty over
/// its letters). "Um" and "uh" land here: the model was trained on people
/// reading aloud.
const LOW_SCORE: f64 = 0.2;
/// A barely recognised word that also moved this far from where the speech
/// model heard it was most likely dragged into noise: it keeps its old times.
const DRAGGED_MS: i64 = 400;
/// A barely recognised word is looked for by its sound when its confident
/// neighbours are this far apart: room for a word, not a long wait.
const SOUND_GAP_MS: std::ops::RangeInclusive<i64> = 120..=3000;
/// Loudness is measured every 10 ms, the grid the cut step uses.
const LOUDNESS_WINDOW_MS: i64 = 10;
/// Voiced stretches closer than this many loudness windows are one stretch.
const BRIDGE_WINDOWS: usize = 6;
/// The room noise is judged from this many loudness windows either side.
const NOISE_WINDOWS: usize = 300;
/// A word found by its sound gets this much either side of the sound.
const SOUND_MARGIN_MS: i64 = 20;
/// The model hears a word's last letter as a short spike, before the sound
/// stops. A word's end is stretched towards the next word by at most this.
const TAIL_MS: i64 = 250;
/// The model's one file, as the manifest names it.
#[cfg_attr(not(all(target_os = "macos", target_arch = "aarch64")), allow(dead_code))]
const MODEL_FILE: &str = "model.onnx";
/// How sure the model must be of the middle word of a voice (the median of
/// the words' scores) for any word to be moved (`clear`). Measured: two real
/// English takes of eight and 27 minutes give 0.97 and 0.97 and the system
/// voice reading English 0.99; the system voice reading Spanish, which the
/// model was never taught, gives 0.58 (Apple M6, 2026-12-31). The line is
/// drawn between, nearer the Spanish: an accent or a poor microphone should
/// still be placed, and no real voice of either kind has been tried near it.
const CLEAR_MIDDLE_SCORE: f64 = 0.8;

/// One word of a transcript, with the times the speech model gave it.
#[derive(Debug, Clone, PartialEq)]
pub struct Said {
    pub text: String,
    pub start_ms: i64,
    pub end_ms: i64,
}

/// How a word's times were arrived at.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum How {
    /// Found by its letters.
    Heard,
    /// Barely recognised and far from where it was first heard: its old times.
    Kept,
    /// Barely recognised: put on the sound between its neighbours.
    BySound,
    /// No letters the model knows: put between its neighbours.
    Between,
}

/// One word with its real edges. Same order and count as the words given.
#[derive(Debug, Clone, PartialEq)]
pub struct Placed {
    pub start_ms: i64,
    pub end_ms: i64,
    /// Where its last letter was heard, before `end_ms` was stretched towards
    /// the next word. The last word has none: nothing follows it.
    pub sound_end_ms: Option<i64>,
    /// The model's mean certainty over the word's letters, to three places;
    /// none for a word with no letters.
    pub score: Option<f64>,
    pub how: How,
}

/// Why a transcript could not be placed on a voice.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refusal {
    /// More letters than the voice has frames: not this recording's words.
    TooManyWords,
    /// No path through the voice spells the transcript.
    NoPath,
    /// Somebody stopped it.
    Stopped,
    /// Too few of the words were recognised to trust where any was put:
    /// another language, or not this voice's transcript.
    Unclear,
    /// The model could not be run. Only a build with a model in it says so.
    #[cfg_attr(not(all(target_os = "macos", target_arch = "aarch64")), allow(dead_code))]
    Broken,
}

impl Refusal {
    /// The word the page has for it. Three of these say the same thing to a
    /// person: the words stay where the transcript had them.
    pub fn code(self) -> Code {
        match self {
            Refusal::TooManyWords | Refusal::NoPath | Refusal::Unclear => Code::Unclear,
            Refusal::Stopped => Code::Cancelled,
            Refusal::Broken => Code::SpeechFailed,
        }
    }
}

/// What the model heard: for every frame, how likely each class is (natural
/// logarithms, one row of `CLASSES` per frame).
#[derive(Debug, Clone)]
pub struct Emissions {
    pub logp: Vec<f32>,
    /// A frame is 20 ms, give or take: the model drops a few samples at each
    /// end, so this is measured off its first answer and not assumed.
    pub seconds_per_frame: f64,
}

impl Emissions {
    pub fn frames(&self) -> usize {
        self.logp.len() / CLASSES
    }

    fn at(&self, frame: usize, class: u8) -> f32 {
        self.logp[frame * CLASSES + class as usize]
    }
}

/// numpy and Python round a half to the even neighbour; every rounding here
/// has to land where theirs does.
fn round(value: f64) -> i64 {
    value.round_ties_even() as i64
}

// ---------------------------------------------------------------------------
// The letters to look for
// ---------------------------------------------------------------------------

const TRIMMED: [char; 12] = ['.', ',', '?', '!', ';', ':', '"', '(', ')', '[', ']', '…'];
const ORDINALS: [(&str, &str); 10] = [
    ("1st", "FIRST"), ("2nd", "SECOND"), ("3rd", "THIRD"), ("4th", "FOURTH"), ("5th", "FIFTH"),
    ("6th", "SIXTH"), ("7th", "SEVENTH"), ("8th", "EIGHTH"), ("9th", "NINTH"), ("10th", "TENTH"),
];
const DIGITS: [&str; 10] = ["ZERO", "ONE", "TWO", "THREE", "FOUR", "FIVE", "SIX", "SEVEN", "EIGHT", "NINE"];

/// The letters the model can find for one transcript word, with a space where
/// the word is said in parts; empty when it has none. "3rd" is said THIRD and
/// "42" FOUR TWO; any longer number is left to its neighbours.
fn spoken(text: &str) -> String {
    let lower = text.trim().to_lowercase();
    let word = lower.trim_matches(TRIMMED);
    if let Some((_, said)) = ORDINALS.iter().find(|(written, _)| *written == word) {
        return (*said).to_string();
    }
    if (1..=2).contains(&word.len()) && word.bytes().all(|b| b.is_ascii_digit()) {
        return word.bytes().map(|b| DIGITS[(b - b'0') as usize]).collect::<Vec<_>>().join(" ");
    }
    let letters: String = word.replace('-', " ").to_uppercase().chars().filter(|c| c.is_ascii_uppercase() || *c == '\'' || *c == ' ').collect();
    letters.trim_matches(' ').to_string()
}

/// One sequence of classes for the whole transcript: each word's letters, a
/// gap between words and between the parts of a word. `owner[k]` is the word
/// token `k` belongs to, none for a gap.
#[derive(Debug, Default, PartialEq)]
struct Targets {
    tokens: Vec<u8>,
    owner: Vec<Option<usize>>,
}

fn targets(words: &[Said]) -> Targets {
    let mut out = Targets::default();
    for (index, word) in words.iter().enumerate() {
        let letters = spoken(&word.text);
        if letters.is_empty() {
            continue;
        }
        if !out.tokens.is_empty() {
            out.tokens.push(GAP);
            out.owner.push(None);
        }
        for letter in letters.chars() {
            match LETTERS.find(letter) {
                Some(place) => {
                    out.tokens.push(place as u8 + 2);
                    out.owner.push(Some(index));
                }
                // A space: `spoken` lets nothing else through.
                None => {
                    out.tokens.push(GAP);
                    out.owner.push(None);
                }
            }
        }
    }
    out
}

// ---------------------------------------------------------------------------
// The path: CTC Viterbi inside a band around where the words were first heard
// ---------------------------------------------------------------------------

/// The first and last frame each state of the path may sit on. The states are
/// blank, token, blank, token, ... blank.
struct Band {
    first: Vec<usize>,
    last: Vec<usize>,
}

impl Band {
    /// No band: every state may sit anywhere.
    fn whole(states: usize, frames: usize) -> Band {
        Band { first: vec![0; states], last: vec![frames.saturating_sub(1); states] }
    }
}

/// Each token may sit from `band_seconds` before its word's first time to
/// `band_seconds` after its last. Blanks and gaps take their neighbours'.
fn band(targets: &Targets, words: &[Said], frames: usize, seconds_per_frame: f64, band_seconds: f64) -> Band {
    let states = 2 * targets.tokens.len() + 1;
    let known: Vec<(usize, f64, f64)> = targets
        .owner
        .iter()
        .enumerate()
        .filter_map(|(k, owner)| owner.map(|word| (2 * k + 1, words[word].start_ms as f64, words[word].end_ms as f64)))
        .collect();
    let (Some(&(first_known, ..)), Some(&(last_known, ..))) = (known.first(), known.last()) else {
        return Band::whole(states, frames);
    };
    let mut lo = vec![0.0f64; states];
    let mut hi = vec![f64::INFINITY; states];
    // `before` is the known state at or before this one, `after` the one at or after.
    let (mut before, mut after) = (0usize, 0usize);
    for state in 0..states {
        while before + 1 < known.len() && known[before + 1].0 <= state {
            before += 1;
        }
        while after + 1 < known.len() && known[after].0 < state {
            after += 1;
        }
        if state >= first_known {
            lo[state] = known[before].1;
        }
        if state <= last_known {
            hi[state] = known[after].2;
        }
    }
    // A speech model's times are not always in order. Both are made to rise,
    // each in the direction that only widens the band.
    for state in (0..states.saturating_sub(1)).rev() {
        lo[state] = lo[state].min(lo[state + 1]);
    }
    for state in 0..states {
        if state > 0 {
            hi[state] = hi[state].max(hi[state - 1]);
        }
        hi[state] = hi[state].max(lo[state]);
    }
    let ms_per_frame = seconds_per_frame * 1000.0;
    let top = frames.saturating_sub(1) as f64;
    let band_ms = band_seconds * 1000.0;
    Band {
        first: lo.iter().map(|ms| ((ms - band_ms) / ms_per_frame).floor().clamp(0.0, top) as usize).collect(),
        last: hi.iter().map(|ms| ((ms + band_ms).min(1e15) / ms_per_frame).ceil().clamp(0.0, top) as usize).collect(),
    }
}

/// The best path: the class heard on every frame, and whether the path ran
/// into the band's edge.
struct Path {
    labels: Vec<u8>,
    /// A state sat within `margin` frames of the first or last frame the band
    /// allowed it. A word whose sound lies outside the band is crammed in
    /// just inside its edge, so this means the band cut the true path.
    edge: bool,
}

/// CTC Viterbi, the recursion of torchaudio's `forced_align`: of all the ways
/// to spell `tokens` over the frames, with blanks between and a class held
/// for as long as it is heard, the likeliest. None when no path fits the band.
///
/// The moves are kept per frame for the states the band has open, so memory
/// grows with the take's length times the band's width, not times every
/// letter of the transcript. Unbanded, the table is 1.4 GB at eighteen
/// minutes and 15 GB at an hour.
fn best_path(emissions: &Emissions, tokens: &[u8], band: &Band, margin: usize, stop: &AtomicBool) -> Result<Option<Path>, Refusal> {
    let frames = emissions.frames();
    let states = 2 * tokens.len() + 1;
    let class = |state: usize| if state % 2 == 1 { tokens[state / 2] } else { BLANK };
    // A token may be reached straight from the token before it, skipping the
    // blank between, unless the two are the same letter.
    let may_skip = |state: usize| state >= 3 && state % 2 == 1 && tokens[state / 2] != tokens[state / 2 - 1];

    // The states open at each frame: inside the band, reachable from the
    // start (two states a frame at most), and still able to reach the end.
    let mut open = Vec::with_capacity(frames);
    let mut width = 0;
    for frame in 0..frames {
        let past = band.last.partition_point(|&last| last < frame);
        let must = states.saturating_sub(2 * (frames - frame));
        let begun = band.first.partition_point(|&first| first <= frame);
        let (lo, hi) = (past.max(must).min(states), begun.min(2 * frame + 2).min(states));
        if hi <= lo {
            return Ok(None);
        }
        width = width.max(hi - lo);
        open.push((lo, hi));
    }

    const NEVER: f64 = f64::NEG_INFINITY;
    // Two cells of padding in front, so state `s` is at `s + 2` and the two
    // states below state 0 read as never reached.
    let mut alpha = vec![NEVER; states + 2];
    if open[0].0 == 0 {
        alpha[2] = emissions.at(0, BLANK) as f64;
        if open[0].1 > 1 {
            alpha[3] = emissions.at(0, class(1)) as f64;
        }
    }
    // 0 stayed, 1 came from the state before, 2 skipped a blank. A cell is
    // the state minus the frame's first open state.
    let mut moves = vec![0u8; frames * width];
    for frame in 1..frames {
        if frame % 1024 == 0 && stop.load(Ordering::Relaxed) {
            return Err(Refusal::Stopped);
        }
        let (lo, hi) = open[frame];
        // Downwards, so each state still reads the frame before in the two below it.
        for state in (lo..hi).rev() {
            let (stay, one) = (alpha[state + 2], alpha[state + 1]);
            let (mut best, mut how) = if one > stay { (one, 1) } else { (stay, 0) };
            if may_skip(state) && alpha[state] > best {
                (best, how) = (alpha[state], 2);
            }
            alpha[state + 2] = best + emissions.at(frame, class(state)) as f64;
            moves[frame * width + state - lo] = how;
        }
        // States the window has left behind can no longer be come from.
        for left in &mut alpha[open[frame - 1].0 + 2..lo + 2] {
            *left = NEVER;
        }
    }

    // The path ends on the last blank or the last token, whichever is likelier.
    let mut state = if states == 1 || alpha[states + 1] >= alpha[states] { states - 1 } else { states - 2 };
    if alpha[state + 2] == NEVER {
        return Ok(None);
    }
    let mut labels = vec![BLANK; frames];
    let mut edge = false;
    for frame in (0..frames).rev() {
        labels[frame] = class(state);
        let (first, last) = (band.first[state], band.last[state]);
        edge |= (first > 0 && frame - first <= margin) || (last < frames - 1 && last - frame <= margin);
        state -= moves[frame * width + state - open[frame].0] as usize;
    }
    Ok(Some(Path { labels, edge }))
}

/// The best path inside a band around the words' first times, the band
/// doubled until the path sits clear of its edges (a quarter of the band) or
/// covers the whole voice.
fn path(emissions: &Emissions, targets: &Targets, words: &[Said], stop: &AtomicBool) -> Result<Vec<u8>, Refusal> {
    let frames = emissions.frames();
    let states = 2 * targets.tokens.len() + 1;
    let total = frames as f64 * emissions.seconds_per_frame;
    let mut seconds = BAND_SECONDS;
    loop {
        let whole = seconds >= total;
        let limits = if whole { Band::whole(states, frames) } else { band(targets, words, frames, emissions.seconds_per_frame, seconds) };
        let margin = round(seconds / 4.0 / emissions.seconds_per_frame).max(0) as usize;
        match best_path(emissions, &targets.tokens, &limits, margin, stop)? {
            Some(found) if whole || !found.edge => return Ok(found.labels),
            _ if whole => return Err(Refusal::NoPath),
            _ => seconds *= 2.0,
        }
    }
}

/// One stretch of frames on which a token was heard, and how sure the model
/// was over it (the mean probability of the frames).
#[derive(Debug, PartialEq)]
struct Span {
    start: usize,
    end: usize,
    score: f32,
}

/// One span for each token, in order: a run of frames with the same class
/// that is not the blank. Two of the same letter in a row have a blank
/// between them on any path, so they are two runs.
fn spans(emissions: &Emissions, labels: &[u8]) -> Vec<Span> {
    let mut out = Vec::new();
    let mut start = 0;
    for frame in 1..=labels.len() {
        if frame < labels.len() && labels[frame] == labels[start] {
            continue;
        }
        if labels[start] != BLANK {
            let sum: f32 = (start..frame).map(|f| emissions.at(f, labels[f]).exp()).sum();
            out.push(Span { start, end: frame, score: sum / (frame - start) as f32 });
        }
        start = frame;
    }
    out
}

// ---------------------------------------------------------------------------
// Loudness, for the words the model barely knows
// ---------------------------------------------------------------------------

/// How loud each 10 ms of the voice is, in dB below full scale.
fn loudness(wave: &[f32]) -> Vec<f64> {
    let window = SAMPLE_RATE / 100;
    wave.chunks_exact(window)
        .map(|chunk| {
            let mean = chunk.iter().map(|s| (*s as f64) * (*s as f64)).sum::<f64>() / window as f64;
            20.0 * mean.sqrt().max(1e-9).log10()
        })
        .collect()
}

/// Above this a stretch is voice: a little over the room's noise, judged from
/// the six seconds around windows `lo..hi`, because a room's noise drifts
/// over a long take. None where the voice has ended.
fn voiced_above(db: &[f64], lo: usize, hi: usize) -> Option<f64> {
    let from = lo.saturating_sub(NOISE_WINDOWS).min(db.len());
    let mut near = db[from..(hi + NOISE_WINDOWS).min(db.len()).max(from)].to_vec();
    near.sort_by(f64::total_cmp);
    let (floor, peak) = (*near.get(near.len() / 10)?, *near.last()?);
    Some((floor + 12.0).min(floor + (peak - floor) * 0.35))
}

/// The stretches of `db` at or above `threshold`, as window ranges, with
/// stretches closer than `BRIDGE_WINDOWS` joined.
fn voiced(db: &[f64], threshold: f64) -> Vec<(usize, usize)> {
    let mut out: Vec<(usize, usize)> = Vec::new();
    let mut at = 0;
    while at < db.len() {
        if db[at] < threshold {
            at += 1;
            continue;
        }
        let mut end = at;
        while end < db.len() && db[end] >= threshold {
            end += 1;
        }
        match out.last_mut() {
            Some(last) if at - last.1 < BRIDGE_WINDOWS => last.1 = end,
            _ => out.push((at, end)),
        }
        at = end;
    }
    out
}

// ---------------------------------------------------------------------------
// The whole of it
// ---------------------------------------------------------------------------

/// Every word of `words` on its real edges in `wave` (one voice at
/// `SAMPLE_RATE`), from what the model heard in it. `stop` ends it early.
pub fn place(words: &[Said], emissions: &Emissions, wave: &[f32], stop: &AtomicBool) -> Result<Vec<Placed>, Refusal> {
    let sought = targets(words);
    if sought.tokens.len() > emissions.frames() {
        return Err(Refusal::TooManyWords);
    }
    let mut placed: Vec<Placed> = words
        .iter()
        .map(|word| Placed { start_ms: word.start_ms, end_ms: word.end_ms, sound_end_ms: None, score: None, how: How::Between })
        .collect();

    if !sought.tokens.is_empty() {
        let labels = path(emissions, &sought, words, stop)?;
        let to_ms = |frame: usize| round(frame as f64 * emissions.seconds_per_frame * 1000.0);
        // A word's first span starts it, its last ends it, and its score is the mean of them all.
        let mut seen: Vec<Option<(usize, usize, f64, usize)>> = vec![None; words.len()];
        for (span, owner) in spans(emissions, &labels).iter().zip(&sought.owner) {
            let Some(word) = *owner else { continue };
            let (start, _, sum, count) = seen[word].unwrap_or((span.start, span.end, 0.0, 0));
            seen[word] = Some((start, span.end, sum + span.score as f64, count + 1));
        }
        for (word, found) in seen.into_iter().enumerate() {
            let Some((start, end, sum, count)) = found else { continue };
            let score = (sum / count as f64 * 1000.0).round_ties_even() / 1000.0;
            placed[word] = Placed { start_ms: to_ms(start), end_ms: to_ms(end), sound_end_ms: None, score: Some(score), how: How::Heard };
        }
    }

    let low = |word: &Placed| word.score.is_some_and(|score| score < LOW_SCORE);
    let sure = |word: &Placed| word.score.is_some_and(|score| score >= LOW_SCORE);

    // Barely recognised and far from where it was first heard: dragged into
    // noise (clicks during a long wait). It keeps the speech model's times.
    for (word, said) in placed.iter_mut().zip(words) {
        if low(word) && (word.start_ms - said.start_ms).abs() > DRAGGED_MS {
            (word.start_ms, word.end_ms, word.how) = (said.start_ms, said.end_ms, How::Kept);
        }
    }

    // The model parks an "um" on a frame or two, wherever. Its real sound is
    // the voiced stretch between its confident neighbours that touches
    // neither of them: a stretch at either end is a neighbour's tail or onset.
    let db = loudness(wave);
    for index in 0..placed.len() {
        if !low(&placed[index]) || placed[index].how == How::Kept {
            continue;
        }
        let before = placed[..index].iter().rev().find(|word| sure(word)).map(|word| word.end_ms);
        let after = placed[index + 1..].iter().find(|word| sure(word)).map(|word| word.start_ms);
        let (Some(before), Some(after)) = (before, after) else { continue };
        if !SOUND_GAP_MS.contains(&(after - before)) {
            continue;
        }
        let (lo, hi) = ((before / LOUDNESS_WINDOW_MS) as usize, (after / LOUDNESS_WINDOW_MS) as usize);
        let Some(threshold) = voiced_above(&db, lo, hi) else { continue };
        let between = &db[lo.min(db.len())..hi.min(db.len())];
        let windows = ((after - before) / LOUDNESS_WINDOW_MS) as usize;
        let inner: Vec<(usize, usize)> = voiced(between, threshold).into_iter().filter(|(start, end)| *start > 0 && *end < windows).collect();
        if let (Some(first), Some(last)) = (inner.first(), inner.last()) {
            placed[index].start_ms = before + first.0 as i64 * LOUDNESS_WINDOW_MS - SOUND_MARGIN_MS;
            placed[index].end_ms = before + last.1 as i64 * LOUDNESS_WINDOW_MS + SOUND_MARGIN_MS;
            placed[index].how = How::BySound;
        }
    }

    // A word with no letters sits between the words either side that have some.
    for index in 0..placed.len() {
        if placed[index].score.is_some() {
            continue;
        }
        let before = placed[..index].iter().rev().find(|word| word.score.is_some()).map_or(0, |word| word.end_ms);
        let after = placed[index + 1..].iter().find(|word| word.score.is_some()).map_or(before, |word| word.start_ms);
        (placed[index].start_ms, placed[index].end_ms) = (before, before.max(after));
    }

    // Where the last letter was heard is kept, and the end is stretched
    // towards the next word: the cut step looks for the silence itself.
    for index in 0..placed.len().saturating_sub(1) {
        let next = placed[index + 1].start_ms;
        let end = placed[index].end_ms;
        placed[index].sound_end_ms = Some(end);
        placed[index].end_ms = end.max(next.min(end + TAIL_MS));
    }
    Ok(placed)
}

/// Whether the voice was recognised well enough to move its words: how sure
/// the model was of the middle one. In its own language it is all but
/// certain of most words. In another it can still spell a path through the
/// letters, and puts words where it half-heard them: better left where the
/// transcript had them (`CLEAR_MIDDLE_SCORE` says what was measured).
pub fn clear(placed: &[Placed]) -> bool {
    let mut scores: Vec<f64> = placed.iter().filter_map(|word| word.score).collect();
    scores.sort_by(f64::total_cmp);
    // No word with a letter the model knows (another script, or only
    // numbers): nothing was looked for, and nothing is moved.
    scores.get(scores.len() / 2).is_some_and(|middle| *middle >= CLEAR_MIDDLE_SCORE)
}

// ---------------------------------------------------------------------------
// The listening
// ---------------------------------------------------------------------------

/// A loaded model that listens. A trait, so the job that runs it is held to
/// account on computers with no model: a test hands over what one would have
/// heard.
pub trait Listen: Send {
    /// What is heard in `wave`. `told(done, of)` after each stretch of it.
    fn hear(&mut self, wave: &[f32], stop: &AtomicBool, told: &mut dyn FnMut(usize, usize)) -> Result<Emissions, Refusal>;
}

/// The words of one voice on their real edges, or the reason they stay where
/// they were. Same order and count as `words`.
pub fn edges(listener: &mut dyn Listen, words: &[Said], wave: &[f32], stop: &AtomicBool, told: &mut dyn FnMut(usize, usize)) -> Result<Vec<Placed>, Refusal> {
    let heard = listener.hear(wave, stop, told)?;
    let placed = place(words, &heard, wave, stop)?;
    if clear(&placed) { Ok(placed) } else { Err(Refusal::Unclear) }
}

/// Load the model in `folder` (`manifest`'s `wav2vec2-ctc-onnx`).
#[cfg(all(target_os = "macos", target_arch = "aarch64"))]
pub fn load(folder: &std::path::Path) -> Result<Box<dyn Listen>, Code> {
    model::load(&folder.join(MODEL_FILE)).map(|listener| Box::new(listener) as Box<dyn Listen>).ok_or(Code::SpeechFailed)
}

#[cfg(not(all(target_os = "macos", target_arch = "aarch64")))]
pub fn load(_folder: &std::path::Path) -> Result<Box<dyn Listen>, Code> {
    Err(Code::Unsupported)
}

/// The frames of one window that are kept: the window's own, without the
/// context heard either side. `from` and `until` are the samples the model
/// was given, `start` where the window itself begins, `len` the voice's
/// length, `hop` the samples per frame.
#[cfg_attr(not(all(target_os = "macos", target_arch = "aarch64")), allow(dead_code))]
fn kept_frames(from: usize, start: usize, len: usize, hop: f64, frames: usize) -> std::ops::Range<usize> {
    let window = WINDOW_SECONDS * SAMPLE_RATE;
    let first = round((start - from) as f64 / hop).max(0) as usize;
    let last = first + round((len.min(start + window) - start) as f64 / hop).max(0) as usize;
    first.min(frames)..last.min(frames)
}

/// One frame of the model's 32 outputs as the 29 classes, as natural
/// logarithms of probabilities. In single precision, as numpy does it.
#[cfg_attr(not(all(target_os = "macos", target_arch = "aarch64")), allow(dead_code))]
fn log_softmax(outputs: &[f32], into: &mut Vec<f32>) {
    let kept = || std::iter::once(outputs[0]).chain(outputs[FIRST_KEPT_OUTPUT..MODEL_OUTPUTS].iter().copied());
    let top = kept().fold(f32::NEG_INFINITY, f32::max);
    let log_sum = kept().map(|v| (v - top).exp()).sum::<f32>().ln();
    into.extend(kept().map(|v| v - top - log_sum));
}

#[cfg(all(target_os = "macos", target_arch = "aarch64"))]
pub mod model {
    //! The acoustic model, in the ONNX Runtime the transcripts link.

    use std::path::Path;
    use std::sync::atomic::{AtomicBool, Ordering};

    use ort::session::builder::GraphOptimizationLevel;
    use ort::session::Session;
    use ort::value::Tensor;

    use super::{kept_frames, log_softmax, Emissions, Listen, Refusal, CONTEXT_SECONDS, MODEL_OUTPUTS, WINDOW_SECONDS};
    use crate::local_models::speech::SAMPLE_RATE;

    /// As many threads as the transcripts' engine takes: enough to be quick,
    /// few enough that the app stays light under it.
    const THREADS: usize = 4;

    pub struct Listener {
        session: Session,
        input: String,
    }

    /// Load the model file. None when the runtime will not take it.
    pub fn load(file: &Path) -> Option<Listener> {
        let session = Session::builder()
            .ok()?
            .with_optimization_level(GraphOptimizationLevel::Level3)
            .ok()?
            .with_intra_threads(THREADS)
            .ok()?
            // The last window is shorter than the rest. A runtime that plans
            // its memory for each length it has seen holds both plans.
            .with_memory_pattern(false)
            .ok()?
            .commit_from_file(file)
            .ok()?;
        let input = session.inputs().first()?.name().to_string();
        Some(Listener { session, input })
    }

    impl Listen for Listener {
        /// What the model hears in `wave`, a window at a time. The sound goes
        /// in as it is: the model was not trained on normalised sound, and
        /// normalising moves what it hears.
        fn hear(&mut self, wave: &[f32], stop: &AtomicBool, told: &mut dyn FnMut(usize, usize)) -> Result<Emissions, Refusal> {
            let (window, context) = (WINDOW_SECONDS * SAMPLE_RATE, CONTEXT_SECONDS * SAMPLE_RATE);
            let windows = wave.len().div_ceil(window);
            let mut logp = Vec::new();
            let mut hop = None;
            let mut start = 0;
            while start < wave.len() {
                if stop.load(Ordering::Relaxed) {
                    return Err(Refusal::Stopped);
                }
                let (from, until) = (start.saturating_sub(context), wave.len().min(start + window + context));
                let sound = Tensor::from_array((vec![1i64, (until - from) as i64], wave[from..until].to_vec().into_boxed_slice())).map_err(|_| Refusal::Broken)?;
                let outputs = self.session.run(ort::inputs![self.input.as_str() => sound]).map_err(|_| Refusal::Broken)?;
                let (shape, logits) = outputs[0].try_extract_tensor::<f32>().map_err(|_| Refusal::Broken)?;
                let frames = shape.get(1).copied().unwrap_or(0) as usize;
                if frames == 0 || shape.get(2).copied() != Some(MODEL_OUTPUTS as i64) {
                    return Err(Refusal::Broken);
                }
                let hop = *hop.get_or_insert((until - from) as f64 / frames as f64);
                for frame in kept_frames(from, start, wave.len(), hop, frames) {
                    log_softmax(&logits[frame * MODEL_OUTPUTS..(frame + 1) * MODEL_OUTPUTS], &mut logp);
                }
                start += window;
                told(start / window, windows);
            }
            let hop = hop.ok_or(Refusal::Broken)?;
            Ok(Emissions { logp, seconds_per_frame: hop / SAMPLE_RATE as f64 })
        }
    }
}

#[cfg(test)]
pub(super) mod tests;
