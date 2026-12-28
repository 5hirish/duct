//! What turns a voice into words, inside this process.
//!
//! No second program and no library loaded from beside the app: ONNX Runtime
//! is linked into the binary, so the hardened runtime has nothing new to
//! refuse and the entitlements stay as they are.
//!
//! Apple silicon Macs only, for now. The engine is unproven on the other four
//! targets a release builds (Intel Mac, Windows, Linux on both chips), and
//! those first compile at release, where a failure costs a release. Everywhere
//! else `load` answers `unsupported` and the dependency is not built at all
//! (`Cargo.toml`). Widening is a follow-up once CI compiles those targets.
//!
//! And only on a macOS as new as the engine was built for (`MIN_MACOS`): the
//! app opens on older ones, so whether a model can run is asked of the
//! computer when the app runs (`supported`), not only of the build.

use std::path::Path;

use super::Code;

/// Whether this build has an engine in it. The `cfg` below and the one in
/// `Cargo.toml` say the same thing.
const BUILT_IN: bool = cfg!(all(target_os = "macos", target_arch = "aarch64"));

/// The oldest macOS the engine runs on. ONNX Runtime comes prebuilt (`ort-sys`
/// 2.0.0-rc.12 links ONNX Runtime 1.24.2), and every object in that library
/// says it needs 13.4: `otool -l libonnxruntime.a | grep minos`. The app's own
/// floor is 13.0 (`minimumSystemVersion` in `tauri.conf.json`). Read it again
/// when `ort` moves.
const MIN_MACOS: (u32, u32) = (13, 4);

/// Whether an engine in the build may be used on this macOS. A version
/// nobody can read is a no: loading a library on a system it was not built
/// for is not something to find out by trying.
fn runs_on(built_in: bool, macos: Option<(u32, u32)>) -> bool {
    built_in && macos.is_some_and(|here| here >= MIN_MACOS)
}

/// Whether this computer can run a model. The one answer everything gives:
/// `local_models().supported`, `capabilities.localModels` and every command
/// that acts (`local_models::available`).
pub fn supported() -> bool {
    runs_on(BUILT_IN, crate::macos::version())
}

/// One word as the engine heard it, in seconds from the start of the sound it
/// was handed. Fillers ("um", "uh") come through as the model gives them:
/// nothing here drops or rewrites a word.
///
/// There is no end. The model writes a word in pieces and says when it wrote
/// each one, never when the sound of one stopped, so these are the two times
/// it does give. Where the word ends is worked out from them in one place,
/// `speech::owned`.
#[derive(Debug, Clone, PartialEq)]
pub struct Heard {
    pub text: String,
    pub start: f32,
    /// When the last piece of it that is a sound was written: `start` again
    /// for a word in one piece. A full stop or a comma written after the
    /// word is not a sound, and may be written well into the silence.
    pub last_start: f32,
}

/// The words in what a model wrote: its pieces in order, each with the time
/// it was written.
///
/// The grouping is `group_tokens_into_words` in transcribe-rs 0.3.12
/// (`onnx/parakeet/mod.rs`), which this engine used to ask for its words: a
/// piece that begins with a space (`▁` in the vocabulary, a space once that
/// crate has read it) begins a word, any other piece goes on the end of the
/// word before it, punctuation included, and a piece that is only space is
/// passed over. It is done here because that crate ends each word when the
/// next piece is written, the next word's first as a rule, so a pause after
/// a word was counted into the word and no pause ever showed. Read that
/// function again when the crate moves.
// Only the engine below calls it, and a build without one still compiles and
// tests this: the grouping is plain text work that Linux CI can hold.
#[cfg_attr(not(all(target_os = "macos", target_arch = "aarch64")), allow(dead_code))]
pub(super) fn words(pieces: impl IntoIterator<Item = (String, f32)>) -> Vec<Heard> {
    /// What begins a word, before and after the crate has read the vocabulary.
    const WORD_STARTS: [char; 2] = [' ', '\u{2581}'];
    let mut words: Vec<Heard> = Vec::new();
    // The word being written. Its text stays empty until a piece has letters
    // to give, and a word that ends with none is not one.
    let mut open: Option<Heard> = None;
    let mut close = |word: Option<Heard>| {
        if let Some(mut word) = word {
            word.text = word.text.trim().to_string();
            if !word.text.is_empty() {
                words.push(word);
            }
        }
    };
    for (piece, at) in pieces {
        if piece.trim().is_empty() {
            continue;
        }
        if piece.starts_with(WORD_STARTS) {
            close(open.take());
        }
        let word = open.get_or_insert_with(|| Heard { text: String::new(), start: at, last_start: at });
        word.text.push_str(piece.strip_prefix(WORD_STARTS).unwrap_or(&piece));
        if piece.chars().any(char::is_alphanumeric) {
            word.last_start = at;
        }
    }
    close(open.take());
    words
}

/// A loaded model. Loading takes seconds and hundreds of megabytes, so one is
/// kept between pieces of a recording (`speech::Registry`).
pub trait Engine: Send {
    /// `samples` is one voice at `speech::SAMPLE_RATE`.
    fn transcribe(&mut self, samples: &[f32]) -> Result<Vec<Heard>, Code>;
}

/// Load the model in `folder` with the engine the manifest names for it.
#[cfg(all(target_os = "macos", target_arch = "aarch64"))]
pub fn load(engine: &str, folder: &Path) -> Result<Box<dyn Engine>, Code> {
    match engine {
        "parakeet-onnx-int8" => parakeet::load(folder),
        _ => Err(Code::Unsupported),
    }
}

#[cfg(not(all(target_os = "macos", target_arch = "aarch64")))]
pub fn load(_engine: &str, _folder: &Path) -> Result<Box<dyn Engine>, Code> {
    Err(Code::Unsupported)
}

#[cfg(all(target_os = "macos", target_arch = "aarch64"))]
mod parakeet {
    use std::path::Path;

    use transcribe_rs::onnx::parakeet::{ParakeetModel, ParakeetParams, TimestampGranularity};
    use transcribe_rs::onnx::Quantization;

    use super::{words, Code, Engine, Heard};

    struct Parakeet(ParakeetModel);

    impl Engine for Parakeet {
        fn transcribe(&mut self, samples: &[f32]) -> Result<Vec<Heard>, Code> {
            // Pieces, not the crate's words: `words` says why. A piece's
            // `end` is the next piece's start, so only its start is read.
            let params = ParakeetParams { timestamp_granularity: Some(TimestampGranularity::Token), ..Default::default() };
            let heard = self.0.transcribe_with(samples, &params).map_err(|_| Code::SpeechFailed)?;
            Ok(words(heard.segments.unwrap_or_default().into_iter().map(|piece| (piece.text, piece.start))))
        }
    }

    pub fn load(folder: &Path) -> Result<Box<dyn Engine>, Code> {
        let model = ParakeetModel::load(folder, &Quantization::Int8).map_err(|_| Code::SpeechFailed)?;
        Ok(Box::new(Parakeet(model)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_model_runs_only_where_the_build_has_an_engine_and_macos_is_new_enough() {
        for new_enough in [(13, 4), (13, 5), (13, 10), (14, 0), (15, 2), (27, 2)] {
            assert!(runs_on(true, Some(new_enough)), "{new_enough:?}");
        }
        // The app opens on these, and the engine was not built for them.
        for too_old in [(13, 3), (13, 0), (12, 7), (11, 0)] {
            assert!(!runs_on(true, Some(too_old)), "{too_old:?}");
        }
        // Nobody could say which macOS this is.
        assert!(!runs_on(true, None));
        // No engine in the build: no macOS is new enough.
        assert!(!runs_on(false, Some((27, 2))));
        assert!(!runs_on(false, None));
    }

    fn written(pieces: &[(&str, f32)]) -> Vec<Heard> {
        words(pieces.iter().map(|(piece, at)| (piece.to_string(), *at)))
    }

    fn heard(text: &str, start: f32, last_start: f32) -> Heard {
        Heard { text: text.into(), start, last_start }
    }

    #[test]
    fn pieces_are_grouped_into_words_the_way_the_crate_groups_them() {
        // "Um, so the dashboard works." as the model writes it: a space
        // begins a word, and what has none goes on the word before.
        let said = written(&[(" Um", 0.08), (",", 0.16), (" so", 0.48), (" the", 0.64), (" dash", 0.88), ("bo", 1.04), ("ard", 1.2), (" works", 1.6), (".", 1.68)]);
        assert_eq!(said, [heard("Um,", 0.08, 0.08), heard("so", 0.48, 0.48), heard("the", 0.64, 0.64), heard("dashboard", 0.88, 1.2), heard("works.", 1.6, 1.6)]);
        // The vocabulary's own mark, should a crate ever leave it in.
        assert_eq!(written(&[("\u{2581}first", 0.0), ("\u{2581}you", 0.4)]), [heard("first", 0.0, 0.0), heard("you", 0.4, 0.4)]);
        // The first piece begins a word whatever it begins with.
        assert_eq!(written(&[("con", 0.24), ("nect", 0.4), (" your", 0.72)]), [heard("connect", 0.24, 0.4), heard("your", 0.72, 0.72)]);
        assert_eq!(written(&[]), []);
    }

    #[test]
    fn a_words_last_sound_is_its_last_piece_with_a_letter_or_a_number_in_it() {
        // The full stop is written a second into the silence after "works".
        // It joins the word, and says nothing of when the word was said.
        assert_eq!(written(&[(" works", 1.6), (".", 2.64), (" Um", 6.0)]), [heard("works.", 1.6, 1.6), heard("Um", 6.0, 6.0)]);
        assert_eq!(written(&[(" 20", 0.4), ("26", 0.72), ("!", 0.8)]), [heard("2026!", 0.4, 0.72)]);
        // Nothing in it is a sound: it is still a word, said when it was written.
        assert_eq!(written(&[(" so", 0.0), (" -", 0.5), (" yes", 0.9)]), [heard("so", 0.0, 0.0), heard("-", 0.5, 0.5), heard("yes", 0.9, 0.9)]);
    }

    #[test]
    fn a_piece_that_is_only_space_is_passed_over_and_a_word_of_no_letters_is_not_one() {
        assert_eq!(written(&[(" ", 0.1), ("  ", 0.2), ("", 0.3)]), []);
        assert_eq!(written(&[(" a", 0.0), (" ", 0.3), (" b", 0.6), ("\u{2581}", 0.9)]), [heard("a", 0.0, 0.0), heard("b", 0.6, 0.6)]);
        // Space inside a piece is kept, and only the ends of a word are trimmed.
        assert_eq!(written(&[(" New", 0.0), (" York ", 0.3)]), [heard("New", 0.0, 0.0), heard("York", 0.3, 0.3)]);
    }

    #[test]
    fn this_computer_gives_one_answer_and_it_follows_from_its_build_and_its_macos() {
        assert_eq!(supported(), runs_on(BUILT_IN, crate::macos::version()));
        assert_eq!(crate::local_models::available(), supported());
        #[cfg(not(all(target_os = "macos", target_arch = "aarch64")))]
        assert!(!supported());
    }
}
