//! The Rust aligner against the Python one.
//!
//! `golden.json` is what `engine/align/align.py`'s own functions answer on
//! inputs both sides build from one formula (`golden.py`, beside this file,
//! writes it). The formula gives what the model "heard" in quarters, so every
//! sum on either side is exact and the many equal paths are settled the same
//! way or the test fails. The rules that come after the path (a word kept on
//! its old times, a word put on its sound) are tested here on voices built by
//! hand, and the whole of it on a real take by `the_real_aligner_...` below.

use std::sync::atomic::AtomicBool;

use serde_json::Value;

use super::*;

fn golden() -> Value {
    serde_json::from_str(include_str!("golden.json")).unwrap()
}

/// What `golden.py`'s `emis` builds: every class of every frame, in quarters.
fn formula(frames: usize, shift: usize, seconds_per_frame: f64) -> Emissions {
    let logp = (0..frames).flat_map(|t| (0..CLASSES).map(move |c| -(((t * 31 + c * 17 + t * c + shift) % 23) as f32) / 4.0)).collect();
    Emissions { logp, seconds_per_frame }
}

fn said(words: &[(&str, i64, i64)]) -> Vec<Said> {
    words.iter().map(|(text, start_ms, end_ms)| Said { text: text.to_string(), start_ms: *start_ms, end_ms: *end_ms }).collect()
}

fn numbers(value: &Value) -> Vec<usize> {
    value.as_array().unwrap().iter().map(|n| n.as_u64().unwrap() as usize).collect()
}

fn tokens_of(value: &Value) -> Targets {
    Targets {
        tokens: numbers(&value["targets"]).into_iter().map(|n| n as u8).collect(),
        owner: value["owner"].as_array().unwrap().iter().map(|n| usize::try_from(n.as_i64().unwrap()).ok()).collect(),
    }
}

/// Nobody stops these.
static GO: AtomicBool = AtomicBool::new(false);

#[test]
fn a_word_is_looked_for_by_the_letters_python_looks_for() {
    for (written, letters) in golden()["spoken"].as_object().unwrap() {
        assert_eq!(spoken(written), letters.as_str().unwrap(), "{written:?}");
    }
}

#[test]
fn the_best_path_is_the_one_python_finds_tie_for_tie() {
    for case in golden()["paths"].as_array().unwrap() {
        let name = case["name"].as_str().unwrap();
        let words: Vec<Said> = case["words"].as_array().unwrap().iter().map(|w| Said { text: w.as_str().unwrap().into(), start_ms: 0, end_ms: 0 }).collect();
        let sought = targets(&words);
        assert_eq!(sought, tokens_of(case), "{name}: the letters and whose they are");

        let frames = case["frames"].as_u64().unwrap() as usize;
        let heard = formula(frames, case["shift"].as_u64().unwrap() as usize, 0.02);
        let found = best_path(&heard, &sought.tokens, &Band::whole(2 * sought.tokens.len() + 1, frames), 0, &GO).unwrap().unwrap();
        assert_eq!(found.labels.iter().map(|l| *l as usize).collect::<Vec<_>>(), numbers(&case["labels"]), "{name}: the class on every frame");
        assert!(!found.edge, "{name}: no band, so no edge to run into");

        let ours = spans(&heard, &found.labels);
        let theirs = case["spans"].as_array().unwrap();
        assert_eq!(ours.len(), sought.tokens.len(), "{name}: one span a token");
        assert_eq!(ours.len(), theirs.len(), "{name}");
        for (span, expected) in ours.iter().zip(theirs) {
            assert_eq!((span.start, span.end), (expected[0].as_u64().unwrap() as usize, expected[1].as_u64().unwrap() as usize), "{name}");
            assert!((span.score as f64 - expected[2].as_f64().unwrap()).abs() < 1e-5, "{name}: {span:?} against {expected}");
        }
    }
}

#[test]
fn a_band_is_the_one_python_draws_and_the_path_inside_it_the_same() {
    let golden = golden();
    let band_cases = &golden["band"];
    let words: Vec<Said> = band_cases["caps"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| Said { text: c["text"].as_str().unwrap().into(), start_ms: c["startMs"].as_i64().unwrap(), end_ms: c["endMs"].as_i64().unwrap() })
        .collect();
    let sought = targets(&words);
    assert_eq!(sought, tokens_of(band_cases));
    for case in band_cases["cases"].as_array().unwrap() {
        let (frames, seconds_per_frame) = (case["frames"].as_u64().unwrap() as usize, case["spf"].as_f64().unwrap());
        let limits = band(&sought, &words, frames, seconds_per_frame, case["band"].as_f64().unwrap());
        assert_eq!(limits.first, numbers(&case["first"]), "first frames at ±{} s", case["band"]);
        assert_eq!(limits.last, numbers(&case["last"]), "last frames at ±{} s", case["band"]);

        let heard = formula(frames, case["shift"].as_u64().unwrap() as usize, seconds_per_frame);
        let found = best_path(&heard, &sought.tokens, &limits, case["margin"].as_u64().unwrap() as usize, &GO).unwrap().unwrap();
        assert_eq!(found.labels.iter().map(|l| *l as usize).collect::<Vec<_>>(), numbers(&case["labels"]), "at ±{} s", case["band"]);
        assert_eq!(found.edge, case["edge"].as_bool().unwrap(), "at ±{} s", case["band"]);
        // Every state stays inside its band.
        let mut token = 0;
        for (frame, label) in found.labels.iter().enumerate() {
            if *label != BLANK && (frame == 0 || found.labels[frame - 1] != *label) {
                let state = 2 * token + 1;
                assert!(limits.first[state] <= frame && frame <= limits.last[state], "token {token} on frame {frame}");
                token += 1;
            }
        }
    }
}

#[test]
fn a_band_no_path_fits_is_none_and_words_with_no_letters_draw_no_band() {
    // Five letters said to be over within two frames, and no band either side:
    // by the third frame every letter's time has passed and only two could have been said.
    let words = said(&[("hello", 0, 20)]);
    let sought = targets(&words);
    let heard = formula(400, 1, 0.02);
    let tight = band(&sought, &words, 400, 0.02, 0.0);
    assert_eq!((tight.first[1], tight.last[1], tight.last[9], tight.last[10]), (0, 1, 1, 399));
    assert!(best_path(&heard, &sought.tokens, &tight, 1, &GO).unwrap().is_none());
    // With room either side there is one.
    let roomy = band(&sought, &words, 400, 0.02, 1.0);
    assert!(best_path(&heard, &sought.tokens, &roomy, 1, &GO).unwrap().is_some());

    let none = targets(&said(&[("2026", 0, 500), ("$5", 500, 900)]));
    assert!(none.tokens.is_empty());
    let whole = band(&none, &[], 50, 0.02, 10.0);
    assert_eq!((whole.first, whole.last), (vec![0], vec![49]));
}

#[test]
fn loudness_and_voiced_stretches_are_measured_as_python_measures_them() {
    let golden = golden();
    let voiced_case = &golden["voiced"];
    let db: Vec<f64> = voiced_case["db"].as_array().unwrap().iter().map(|v| v.as_f64().unwrap()).collect();
    let ours: Vec<Vec<usize>> = voiced(&db, voiced_case["th"].as_f64().unwrap()).into_iter().map(|(a, b)| vec![a, b]).collect();
    let theirs: Vec<Vec<usize>> = voiced_case["blobs"].as_array().unwrap().iter().map(numbers).collect();
    assert_eq!(ours, theirs);

    // golden.py's wave: a tone that grows over two seconds.
    let wave: Vec<f32> = (0..SAMPLE_RATE * 2).map(|n| ((n as f64 / 7.0).sin() * (0.5 * n as f64 / (SAMPLE_RATE * 2 - 1) as f64)) as f32).collect();
    let ours = loudness(&wave);
    let expected = &golden["loudness"];
    assert_eq!(ours.len(), expected["count"].as_u64().unwrap() as usize);
    for (ours, theirs) in ours.iter().zip(expected["first"].as_array().unwrap()) {
        assert!((ours - theirs.as_f64().unwrap()).abs() < 1e-3, "{ours} against {theirs}");
    }
    assert!((ours.last().unwrap() - expected["last"].as_f64().unwrap()).abs() < 1e-3);
    // Silence is quiet, never minus infinity.
    assert_eq!(loudness(&vec![0.0; 320]), [-180.0, -180.0]);
}

#[test]
fn the_noise_floor_is_judged_near_the_word_and_a_voice_that_ended_has_none() {
    let mut db = vec![-60.0; 100];
    db[50] = -10.0;
    // A tenth of the way up the sorted loudness is the floor; 35% of the way to the peak, or 12 dB over it, whichever is lower.
    assert_eq!(voiced_above(&db, 40, 60), Some(-48.0));
    db[50] = -40.0;
    assert_eq!(voiced_above(&db, 40, 60), Some(-53.0));
    assert_eq!(voiced_above(&db, 500, 520), None);
    assert_eq!(voiced_above(&[], 0, 10), None);
}

// ---------------------------------------------------------------------------
// The rules after the path, on voices built by hand
// ---------------------------------------------------------------------------

/// What the model would hear if it were certain: one class a frame, at the
/// probability given, written as "letter:frames" runs ("-" is the blank,
/// "|" the gap). A frame is 20 ms.
pub fn certain(runs: &[(char, usize, f32)]) -> Emissions {
    let mut logp = Vec::new();
    for (letter, frames, probability) in runs {
        let class = match letter {
            '-' => BLANK as usize,
            '|' => GAP as usize,
            other => LETTERS.find(*other).unwrap() + 2,
        };
        for _ in 0..*frames {
            let mut row = [-30.0f32; CLASSES];
            row[class] = probability.ln();
            logp.extend_from_slice(&row);
        }
    }
    Emissions { logp, seconds_per_frame: 0.02 }
}

pub fn silence(emissions: &Emissions) -> Vec<f32> {
    vec![0.0; emissions.frames() * SAMPLE_RATE / 50]
}

/// A tone from `from_ms` to `until_ms` in an otherwise silent voice.
fn tone(wave: &mut [f32], from_ms: usize, until_ms: usize) {
    for n in from_ms * SAMPLE_RATE / 1000..until_ms * SAMPLE_RATE / 1000 {
        wave[n] = 0.3 * (n as f32 / 5.0).sin();
    }
}

#[test]
fn a_word_starts_on_its_first_letter_and_its_end_is_stretched_towards_the_next() {
    // "hi all": H on frames 10..12, I on 12..15, a gap, then A L L from frame 40, with a blank between the two Ls.
    let heard = certain(&[('-', 10, 0.9), ('H', 2, 0.8), ('I', 3, 0.6), ('-', 20, 0.9), ('|', 5, 0.9), ('A', 2, 0.9), ('L', 1, 0.9), ('-', 1, 0.9), ('L', 2, 0.9), ('-', 14, 0.9)]);
    let words = said(&[("Hi,", 150, 420), ("all.", 700, 1000)]);
    let placed = place(&words, &heard, &silence(&heard), &GO).unwrap();
    // "hi" was heard from 200 to 300 ms. The next word starts at 800, more
    // than a quarter of a second on, so its end stretches by exactly that.
    assert_eq!(placed[0], Placed { start_ms: 200, end_ms: 550, sound_end_ms: Some(300), score: Some(0.7), how: How::Heard });
    // The last word has nothing to stretch towards, and no sound end is said for it.
    assert_eq!(placed[1], Placed { start_ms: 800, end_ms: 920, sound_end_ms: None, score: Some(0.9), how: How::Heard });

    // A next word closer than a quarter second stops the stretch at its start.
    let close = certain(&[('-', 10, 0.9), ('H', 2, 0.9), ('I', 3, 0.9), ('|', 4, 0.9), ('A', 2, 0.9), ('L', 1, 0.9), ('-', 1, 0.9), ('L', 2, 0.9), ('-', 5, 0.9)]);
    let placed = place(&words, &close, &silence(&close), &GO).unwrap();
    assert_eq!((placed[0].end_ms, placed[0].sound_end_ms, placed[1].start_ms), (380, Some(300), 380));
}

#[test]
fn a_word_with_no_letters_sits_between_the_words_either_side() {
    let heard = certain(&[('-', 5, 0.9), ('S', 2, 0.9), ('O', 3, 0.9), ('-', 30, 0.9), ('|', 2, 0.9), ('A', 2, 0.9), ('L', 1, 0.9), ('-', 1, 0.9), ('L', 2, 0.9), ('-', 5, 0.9)]);
    let words = said(&[("$5", 0, 40), ("so", 100, 200), ("2026", 300, 600), ("all", 800, 1000), ("…", 1000, 1010)]);
    let placed = place(&words, &heard, &silence(&heard), &GO).unwrap();
    // Before any word with letters: from the start to that word.
    assert_eq!((placed[0].start_ms, placed[0].end_ms, placed[0].how, placed[0].score), (0, 100, How::Between, None));
    assert_eq!((placed[1].start_ms, placed[1].sound_end_ms), (100, Some(200)));
    // Between "so" (stretched to 450 only after this) and "all": the whole gap.
    assert_eq!((placed[2].start_ms, placed[2].end_ms, placed[2].how), (200, 840, How::Between));
    assert_eq!(placed[3].start_ms, 840);
    // After the last word with letters: no room, on its end.
    assert_eq!((placed[4].start_ms, placed[4].end_ms, placed[4].how), (960, 960, How::Between));
    // Nothing was added, dropped or moved out of order.
    assert_eq!(placed.len(), words.len());

    // No word has letters: every one stays a word, at nought.
    let none = place(&said(&[("2026", 100, 500), ("$5", 600, 900)]), &heard, &silence(&heard), &GO).unwrap();
    assert!(none.iter().all(|word| word.how == How::Between && (word.start_ms, word.end_ms) == (0, 0)));
    assert_eq!(none[0].sound_end_ms, Some(0));
}

#[test]
fn a_barely_heard_word_far_from_where_it_was_first_heard_keeps_its_old_times() {
    // The model parks "um" on two frames at 1.6 s, barely sure; the speech model heard it at 0.5 s.
    let heard = certain(&[('-', 5, 0.9), ('S', 2, 0.9), ('O', 3, 0.9), ('-', 68, 0.9), ('|', 1, 0.9), ('U', 1, 0.05), ('M', 1, 0.05), ('|', 2, 0.9), ('A', 2, 0.9), ('L', 1, 0.9), ('-', 1, 0.9), ('L', 2, 0.9), ('-', 5, 0.9)]);
    let words = said(&[("so", 100, 200), ("um", 500, 800), ("all", 1700, 1900)]);
    let placed = place(&words, &heard, &silence(&heard), &GO).unwrap();
    assert_eq!((placed[1].start_ms, placed[1].how, placed[1].score), (500, How::Kept, Some(0.05)));
    // Its end is still stretched towards the next word, from where the speech model ended it.
    assert_eq!((placed[1].sound_end_ms, placed[1].end_ms), (Some(800), 1050));

    // Heard as surely as any word, it is moved however far.
    let sure = certain(&[('-', 5, 0.9), ('S', 2, 0.9), ('O', 3, 0.9), ('-', 68, 0.9), ('|', 1, 0.9), ('U', 1, 0.8), ('M', 1, 0.8), ('|', 2, 0.9), ('A', 2, 0.9), ('L', 1, 0.9), ('-', 1, 0.9), ('L', 2, 0.9), ('-', 5, 0.9)]);
    let placed = place(&words, &sure, &silence(&sure), &GO).unwrap();
    assert_eq!((placed[1].start_ms, placed[1].how), (1580, How::Heard));
}

#[test]
fn a_barely_heard_word_is_put_on_the_sound_between_its_neighbours() {
    // "so" ends at 200 ms and "all" starts at 1200. The model parks "um" on
    // two frames at 300 ms; its sound is the tone from 500 to 800.
    let heard = certain(&[('-', 5, 0.9), ('S', 2, 0.9), ('O', 3, 0.9), ('-', 4, 0.9), ('|', 1, 0.9), ('U', 1, 0.05), ('M', 1, 0.05), ('-', 41, 0.9), ('|', 2, 0.9), ('A', 2, 0.9), ('L', 1, 0.9), ('-', 1, 0.9), ('L', 2, 0.9), ('-', 5, 0.9)]);
    let words = said(&[("so", 100, 200), ("um", 350, 600), ("all", 1200, 1400)]);
    let mut wave = silence(&heard);
    tone(&mut wave, 500, 800);
    let placed = place(&words, &heard, &wave, &GO).unwrap();
    // The tone, with 20 ms either side.
    assert_eq!((placed[1].start_ms, placed[1].sound_end_ms, placed[1].how), (480, Some(820), How::BySound));
    assert_eq!(placed[1].end_ms, 1070);

    // A sound that runs up to a neighbour is that neighbour's, not the word's.
    let mut touching = silence(&heard);
    tone(&mut touching, 200, 500);
    let placed = place(&words, &heard, &touching, &GO).unwrap();
    assert_eq!((placed[1].start_ms, placed[1].how), (300, How::Heard));

    // No sound at all between them: it stays where the model parked it.
    let placed = place(&words, &heard, &silence(&heard), &GO).unwrap();
    assert_eq!((placed[1].start_ms, placed[1].how), (300, How::Heard));

    // Neighbours more than three seconds apart is a wait, not room for a word.
    let far = certain(&[('-', 5, 0.9), ('S', 2, 0.9), ('O', 3, 0.9), ('-', 4, 0.9), ('|', 1, 0.9), ('U', 1, 0.05), ('M', 1, 0.05), ('-', 200, 0.9), ('|', 2, 0.9), ('A', 2, 0.9), ('L', 1, 0.9), ('-', 1, 0.9), ('L', 2, 0.9), ('-', 5, 0.9)]);
    let mut wave = silence(&far);
    tone(&mut wave, 500, 800);
    let placed = place(&words, &far, &wave, &GO).unwrap();
    assert_eq!((placed[1].start_ms, placed[1].how), (300, How::Heard));
}

#[test]
fn a_word_far_from_where_it_was_first_heard_is_found_by_widening_the_band() {
    // The speech model put both words in the first second; they are said 40 s in.
    let mut heard = certain(&[('-', 2000, 0.9), ('S', 2, 0.9), ('O', 3, 0.9), ('|', 4, 0.9), ('A', 2, 0.9), ('L', 1, 0.9), ('-', 1, 0.9), ('L', 2, 0.9), ('-', 500, 0.9)]);
    // Before the words every letter is all but unheard, and a little less so
    // the nearer the frame is to them: what a real voice does to a path held
    // away from its sound, which is then crammed against the band's far edge.
    for frame in 0..2000 {
        for class in 1..CLASSES {
            heard.logp[frame * CLASSES + class] = -30.0 + 0.005 * frame as f32;
        }
    }
    let words = said(&[("so", 100, 200), ("all", 400, 600)]);
    // Ten seconds either side of where they were first heard does not reach them...
    let sought = targets(&words);
    let near = band(&sought, &words, heard.frames(), 0.02, BAND_SECONDS);
    let crammed = best_path(&heard, &sought.tokens, &near, 125, &GO).unwrap().unwrap();
    assert!(crammed.edge && crammed.labels[2000..].iter().all(|label| *label == BLANK));
    // ...so the band is doubled until it does.
    let placed = place(&words, &heard, &silence(&heard), &GO).unwrap();
    assert_eq!((placed[0].start_ms, placed[0].sound_end_ms, placed[1].start_ms), (40_000, Some(40_100), 40_180));
}

#[test]
fn words_that_cannot_be_this_voices_are_refused_and_a_stop_is_heard() {
    let heard = certain(&[('-', 3, 0.9), ('S', 1, 0.9), ('O', 1, 0.9)]);
    // Seven letters and a gap in five frames.
    assert_eq!(place(&said(&[("hello", 0, 50), ("all", 50, 100)]), &heard, &silence(&heard), &GO), Err(Refusal::TooManyWords));
    // Five frames hold "so", but "all" needs a blank between its Ls: no path.
    assert_eq!(place(&said(&[("all", 0, 50), ("a", 50, 100)]), &heard, &silence(&heard), &GO), Err(Refusal::NoPath));
    // Nothing to place is nothing placed.
    assert_eq!(place(&[], &heard, &silence(&heard), &GO), Ok(vec![]));

    let long = certain(&[('-', 3000, 0.9), ('S', 2, 0.9), ('O', 3, 0.9), ('-', 100, 0.9)]);
    let stop = AtomicBool::new(true);
    assert_eq!(place(&said(&[("so", 60_000, 60_100)]), &long, &silence(&long), &stop), Err(Refusal::Stopped));
}

// ---------------------------------------------------------------------------
// The listening's arithmetic
// ---------------------------------------------------------------------------

/// A model that hears what it is told to, whatever the voice: one stretch,
/// and the stop it was handed is the only thing that ends it early.
pub struct Says(pub Result<Emissions, Refusal>);

impl Listen for Says {
    fn hear(&mut self, _: &[f32], stop: &AtomicBool, told: &mut dyn FnMut(usize, usize)) -> Result<Emissions, Refusal> {
        if stop.load(std::sync::atomic::Ordering::SeqCst) {
            return Err(Refusal::Stopped);
        }
        told(1, 1);
        self.0.clone()
    }
}

/// "so um all" with every letter heard as surely as `so`, `um` and `all` say.
pub fn so_um_all(so: f32, um: f32, all: f32) -> Emissions {
    certain(&[('-', 5, 0.9), ('S', 2, so), ('O', 3, so), ('-', 10, 0.9), ('|', 1, 0.9), ('U', 2, um), ('M', 2, um), ('-', 10, 0.9), ('|', 2, 0.9), ('A', 2, all), ('L', 1, all), ('-', 1, 0.9), ('L', 2, all), ('-', 5, 0.9)])
}

#[test]
fn no_word_is_moved_when_the_voice_was_only_half_recognised() {
    let words = said(&[("so", 80, 180), ("um", 380, 500), ("all", 700, 900)]);
    let placed = |so, um, all| {
        let heard = so_um_all(so, um, all);
        place(&words, &heard, &silence(&heard), &GO).unwrap()
    };
    // Every word sure, and one in three barely heard (an "um"): the middle word is sure.
    assert!(clear(&placed(0.9, 0.9, 0.9)));
    assert!(clear(&placed(0.9, 0.05, 0.9)));
    // Most of them half heard: not this model's language, or not this voice's words.
    assert!(!clear(&placed(0.6, 0.6, 0.9)));
    assert!(!clear(&placed(0.05, 0.05, 0.9)));
    assert!(!clear(&placed(0.05, 0.05, 0.05)));
    // On the line is enough, and just under it is not.
    assert!(clear(&placed(0.8, 0.8, 0.8)) && !clear(&placed(0.79, 0.79, 0.79)));
    // Of two, the surer one is the middle; a word with no letters is not counted either way.
    let four = said(&[("so", 80, 180), ("um", 380, 500), ("2026", 600, 650), ("all", 700, 900), ("…", 900, 910)]);
    let heard = so_um_all(0.9, 0.05, 0.9);
    let half: Vec<Placed> = place(&four, &heard, &silence(&heard), &GO).unwrap().into_iter().filter(|word| word.score != Some(0.9) || word.start_ms < 500).collect();
    assert_eq!(half.iter().filter_map(|word| word.score).collect::<Vec<_>>(), [0.9, 0.05]);
    assert!(clear(&half));
    // Nothing with a letter in it: nothing was looked for.
    assert!(!clear(&place(&said(&[("2026", 0, 100)]), &heard, &silence(&heard), &GO).unwrap()));
    assert!(!clear(&[]));
}

#[test]
fn a_voice_is_heard_then_placed_and_every_way_of_failing_has_its_word() {
    let words = said(&[("so", 80, 180), ("um", 380, 500), ("all", 700, 900)]);
    let heard = so_um_all(0.9, 0.8, 0.9);
    let wave = silence(&heard);
    let mut steps = Vec::new();
    let placed = edges(&mut Says(Ok(heard.clone())), &words, &wave, &GO, &mut |done, of| steps.push((done, of))).unwrap();
    assert_eq!(placed.iter().map(|word| word.start_ms).collect::<Vec<_>>(), [100, 420, 740]);
    assert_eq!(steps, [(1, 1)]);

    let mut quiet = |_: usize, _: usize| {};
    // Barely any of it recognised: the words are not moved, and the page is told `unclear`.
    assert_eq!(edges(&mut Says(Ok(so_um_all(0.05, 0.05, 0.9))), &words, &wave, &GO, &mut quiet), Err(Refusal::Unclear));
    // What the model could not do, and what a stop did, come through as they are.
    assert_eq!(edges(&mut Says(Err(Refusal::Broken)), &words, &wave, &GO, &mut quiet), Err(Refusal::Broken));
    let stop = AtomicBool::new(true);
    assert_eq!(edges(&mut Says(Ok(heard)), &words, &wave, &stop, &mut quiet), Err(Refusal::Stopped));

    for (refusal, word) in [(Refusal::TooManyWords, "unclear"), (Refusal::NoPath, "unclear"), (Refusal::Unclear, "unclear"), (Refusal::Stopped, "cancelled"), (Refusal::Broken, "speech_failed")] {
        assert_eq!(refusal.code().as_str(), word, "{refusal:?}");
    }
}

#[test]
fn a_windows_own_frames_are_kept_and_its_context_thrown_away() {
    let (window, context) = (WINDOW_SECONDS * SAMPLE_RATE, CONTEXT_SECONDS * SAMPLE_RATE);
    // A 70 s voice: three windows. The model gives a frame every 320 samples and drops one at the end.
    let len = 70 * SAMPLE_RATE;
    let frames_of = |samples: usize| (samples - 400) / 320 + 1;
    let hop = (window + context) as f64 / frames_of(window + context) as f64;
    // The first window has no context before it.
    assert_eq!(kept_frames(0, 0, len, hop, frames_of(window + context)), 0..1499);
    // The second has two seconds either side.
    assert_eq!(kept_frames(window - context, window, len, hop, frames_of(window + 2 * context)), 100..1599);
    // The last is ten seconds long and ends with the voice: no frame past what the model gave.
    let last = frames_of(10 * SAMPLE_RATE + context);
    assert_eq!(kept_frames(2 * window - context, 2 * window, len, hop, last), 100..last);
}

#[test]
fn the_models_outputs_become_29_classes_that_sum_to_one() {
    let outputs: Vec<f32> = (0..MODEL_OUTPUTS).map(|n| (n as f32 * 0.37).sin() * 6.0).collect();
    let mut logp = Vec::new();
    log_softmax(&outputs, &mut logp);
    assert_eq!(logp.len(), CLASSES);
    assert!((logp.iter().map(|v| v.exp()).sum::<f32>() - 1.0).abs() < 1e-5);
    // The blank is the model's first output, and the three after it are never kept.
    assert!((logp[0] - logp[1] - (outputs[0] - outputs[4])).abs() < 1e-5);
    assert!((logp[28] - logp[1] - (outputs[31] - outputs[4])).abs() < 1e-5);
}

// ---------------------------------------------------------------------------
// The real model, on a real take
// ---------------------------------------------------------------------------

/// The port against `align.py` on a real recording, word for word.
///
/// ```text
/// DUCT_ALIGN_MODEL=<model.onnx> DUCT_ALIGN_VOICE=<voice.f32> \
/// DUCT_ALIGN_WORDS=<transcript.json> DUCT_ALIGN_PYTHON=<aligned.json> \
///   cargo test --lib -- --ignored the_real_aligner --nocapture
/// ```
///
/// The model is the pinned export `engine/align/align.py` downloads (378 MB,
/// its `MODEL_URL` and `MODEL_SHA256`). The voice is the recording as 16 kHz
/// mono 32-bit floats, which is how align.py reads it
/// (`ffmpeg -i take.mp4 -map 0:a:0 -ac 1 -ar 16000 -f f32le voice.f32`); the
/// words are its transcript, and the last file is what
/// `align.py --precision full` wrote for the same two.
///
/// Give both sides the very same samples. A first run handed Python a 16-bit
/// WAV of the voice and Rust the floats: six words in 1,242 moved by a frame,
/// and a tenth of the scores by more than a hundredth, which read as a fault
/// in the port and was not one.
///
/// The bar is the issue's: both edges of 95% of words within 20 ms of
/// Python's. Measured on 2026-12-30, Apple M6: an eight-minute take (1,242
/// words) and a 27-minute one (4,312), every word on Python's millisecond
/// with Python's score, 24 times faster than the take plays, 1.3 to 1.5 GB at
/// the most.
///
/// `DUCT_ALIGN_HEARD` puts the arithmetic alone on trial: it is what Python's
/// runtime heard, as eight bytes of seconds per frame and then every frame's
/// 29 log-probabilities, little-endian
/// (`struct.pack("<d", spf) + em.astype("<f4").tobytes()` on what
/// `align.emissions` returns). No model is loaded, and every word must match
/// exactly. The two runtimes are different builds and agree on the likeliest
/// class of every frame; its probability differs by under a thousandth.
#[cfg(all(target_os = "macos", target_arch = "aarch64"))]
#[test]
#[ignore = "needs the 378 MB model, a real take and align.py's answer for it"]
fn the_real_aligner_puts_words_where_the_python_one_does() {
    use std::time::Instant;

    const WITHIN_MS: i64 = 20;
    const SHARE: f64 = 0.95;

    let file = |name: &str| std::path::PathBuf::from(std::env::var(name).unwrap_or_else(|_| panic!("set {name}")));
    let wave: Vec<f32> = std::fs::read(file("DUCT_ALIGN_VOICE")).unwrap().chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect();
    let captions = |name: &str| -> Vec<Value> {
        let doc: Value = serde_json::from_slice(&std::fs::read(file(name)).unwrap()).unwrap();
        doc["captions"].as_array().unwrap().clone()
    };
    let words: Vec<Said> = captions("DUCT_ALIGN_WORDS")
        .iter()
        .map(|c| Said { text: c["text"].as_str().unwrap().into(), start_ms: c["startMs"].as_i64().unwrap(), end_ms: c["endMs"].as_i64().unwrap() })
        .collect();
    let python = captions("DUCT_ALIGN_PYTHON");
    assert_eq!(words.len(), python.len(), "the two files are of one transcript");

    let began = Instant::now();
    // What Python's runtime heard, when given: then only the arithmetic is on trial.
    let theirs = std::env::var("DUCT_ALIGN_HEARD").ok().filter(|heard| !heard.is_empty()).map(|heard| {
        let bytes = std::fs::read(heard).unwrap();
        let floats = |bytes: &[u8]| bytes.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect::<Vec<f32>>();
        Emissions { seconds_per_frame: f64::from_le_bytes(bytes[..8].try_into().unwrap()), logp: floats(&bytes[8..]) }
    });
    let exact = theirs.is_some();
    let (heard, loaded) = match theirs {
        Some(heard) => (heard, began.elapsed()),
        None => {
            let mut listener = model::load(&file("DUCT_ALIGN_MODEL")).expect("the runtime loads the model");
            let loaded = began.elapsed();
            (listener.hear(&wave, &GO, &mut |_, _| {}).unwrap(), loaded)
        }
    };
    let listened = began.elapsed() - loaded;
    let placed = place(&words, &heard, &wave, &GO).unwrap();
    let whole = began.elapsed();
    println!(
        "{:.0} s of voice, {} words: loaded in {} ms, listened in {:.1} s, placed in {} ms ({:.0} times real time)",
        wave.len() as f64 / SAMPLE_RATE as f64,
        words.len(),
        loaded.as_millis(),
        listened.as_secs_f64(),
        (whole - loaded - listened).as_millis(),
        wave.len() as f64 / SAMPLE_RATE as f64 / whole.as_secs_f64(),
    );

    // What `clear` decides by, on a real voice in the model's own language.
    let mut scores: Vec<f64> = placed.iter().filter_map(|word| word.score).collect();
    scores.sort_by(f64::total_cmp);
    let barely = scores.iter().filter(|score| **score < LOW_SCORE).count();
    println!("recognised: the middle word's score is {}; {barely} of {} words barely (under {LOW_SCORE})", scores[scores.len() / 2], scores.len());
    assert!(clear(&placed), "a real English take must be clear enough to place");

    let (mut same, mut near, mut worst) = (0, 0, (0i64, 0usize));
    // How many words the two are as sure of, to a hundredth.
    let mut as_sure = 0;
    let mut how = [0usize; 4];
    for (index, (ours, theirs)) in placed.iter().zip(&python).enumerate() {
        how[ours.how as usize] += 1;
        let off = (ours.start_ms - theirs["startMs"].as_i64().unwrap()).abs().max((ours.end_ms - theirs["endMs"].as_i64().unwrap()).abs());
        same += usize::from(off == 0);
        as_sure += usize::from(match (ours.score, theirs["alignScore"].as_f64()) {
            (Some(ours), Some(theirs)) => (ours - theirs).abs() <= 0.01,
            (ours, theirs) => ours.is_none() && theirs.is_none(),
        });
        near += usize::from(off <= WITHIN_MS);
        if off > worst.0 {
            worst = (off, index);
        }
        // Where Python says how a word was placed, this says the same.
        let theirs_how = if theirs["alignScore"].is_null() {
            How::Between
        } else if theirs["alignFallback"].as_bool() == Some(true) {
            How::Kept
        } else if theirs["alignVoiced"].as_bool() == Some(true) {
            How::BySound
        } else {
            How::Heard
        };
        if ours.how != theirs_how || (off == 0 && ours.sound_end_ms != theirs["soundEndMs"].as_i64()) {
            println!("word {index} {:?}: {ours:?} against {theirs}", words[index].text);
        }
    }
    println!(
        "{same} of {} words on the very millisecond, {near} within {WITHIN_MS} ms; the furthest is word {} ({:?}), {} ms off",
        words.len(),
        worst.1,
        words[worst.1].text,
        worst.0
    );
    println!("as sure of {as_sure} words as Python, to a hundredth");
    println!("heard {}, kept {}, by sound {}, between {}", how[How::Heard as usize], how[How::Kept as usize], how[How::BySound as usize], how[How::Between as usize]);
    assert!(near as f64 >= SHARE * words.len() as f64, "{near} of {} within {WITHIN_MS} ms", words.len());
    if exact {
        assert_eq!((same, as_sure), (words.len(), words.len()), "from what Python heard, every word is where Python put it and as sure");
    }
}
