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
#[derive(Debug, Clone, PartialEq)]
pub struct Heard {
    pub text: String,
    pub start: f32,
    pub end: f32,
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

    use super::{Code, Engine, Heard};

    struct Parakeet(ParakeetModel);

    impl Engine for Parakeet {
        fn transcribe(&mut self, samples: &[f32]) -> Result<Vec<Heard>, Code> {
            let params = ParakeetParams { timestamp_granularity: Some(TimestampGranularity::Word), ..Default::default() };
            let heard = self.0.transcribe_with(samples, &params).map_err(|_| Code::SpeechFailed)?;
            Ok(heard.segments.unwrap_or_default().into_iter().map(|word| Heard { text: word.text, start: word.start, end: word.end }).collect())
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

    #[test]
    fn this_computer_gives_one_answer_and_it_follows_from_its_build_and_its_macos() {
        assert_eq!(supported(), runs_on(BUILT_IN, crate::macos::version()));
        assert_eq!(crate::local_models::available(), supported());
        #[cfg(not(all(target_os = "macos", target_arch = "aarch64")))]
        assert!(!supported());
    }
}
