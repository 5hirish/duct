//! The models this shell will fetch, as constants.
//!
//! The page is remote content, so it names a model by id and nothing else. No
//! address, path or hash ever comes from it: what is fetched, from where, and
//! what every file must hash to are decided here, when the app is built. A
//! page that could name an address could fill the disk from anywhere, and one
//! that could name a hash could have a file it chose loaded into this process.
//!
//! Adding a model is a row here and a release. What a person is told about it
//! (its name, what it is good at) is the backend's to say, not the shell's.

/// Where every file comes from. Redirects from it are followed only to the
/// hosts `download::allowed` names.
const HOST: &str = "https://huggingface.co";

/// One file of a model, as it must arrive.
#[derive(Debug)]
pub struct File {
    pub name: &'static str,
    pub bytes: u64,
    /// Lowercase hex.
    pub sha256: &'static str,
}

#[derive(Debug)]
pub struct Model {
    /// What the page calls it.
    pub id: &'static str,
    /// The work it does. A page offers a model by its job.
    pub job: &'static str,
    /// What runs it; `engine::load` knows each by this name.
    pub engine: &'static str,
    /// Written beside what it made, so a transcript says what heard it.
    pub label: &'static str,
    repo: &'static str,
    /// The folder of the repository its files are in, ending in a slash, or
    /// nothing. Only where they come from: on this computer every file sits
    /// in the model's own folder under its plain name.
    dir: &'static str,
    /// A commit, never a branch: the hashes below are of these exact files.
    pub revision: &'static str,
    /// The most memory the app held while this model worked, measured, not
    /// worked out: several times the download, since the weights are unpacked
    /// and the engine needs room to think. A page sets it against the
    /// computer's memory to say whether the model will run well here. Each
    /// model's row says what was measured, when and on what.
    pub memory_bytes: u64,
    /// The model that is fetched after this one, by its id: the two are one
    /// set-up to the person, so one press brings both (`Downloads::start`).
    pub brings: Option<&'static str>,
    pub files: &'static [File],
}

impl Model {
    pub fn bytes(&self) -> u64 {
        self.files.iter().map(|file| file.bytes).sum()
    }

    pub fn url(&self, file: &File) -> String {
        format!("{HOST}/{}/resolve/{}/{}{}", self.repo, self.revision, self.dir, file.name)
    }
}

/// NVIDIA's Parakeet TDT 0.6B v3, exported to ONNX with the encoder's weights
/// as 8-bit integers, which is a quarter of the full download. CC BY 4.0.
const PARAKEET_V3: Model = Model {
    id: "parakeet-v3",
    job: "transcripts",
    engine: "parakeet-onnx-int8",
    label: "parakeet-tdt-0.6b-v3 (this computer)",
    repo: "istupakov/parakeet-tdt-0.6b-v3-onnx",
    dir: "",
    revision: "14bad591109f9512ad41f964d38c55b3c5d4a67e",
    // The most memory the test process held while this model transcribed a
    // five-minute piece in windows of 20 s (`speech::WINDOW_SECONDS`): 2.16 to
    // 2.19 GB over four runs of `the_real_model_downloads_...` on an Apple M6
    // with 32 GB, 2026-12-25, rounded up to the next 100 MB. About 1.4 GB of
    // it is the model once loaded. That test fails when a run goes well past
    // this, which is when to measure and pin again.
    memory_bytes: 2_200_000_000,
    brings: Some("wav2vec2-base-960h"),
    // Smallest first, so a download that cannot finish fails before the large one starts.
    files: &[
        File { name: "vocab.txt", bytes: 93_939, sha256: "d58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d" },
        File { name: "nemo128.onnx", bytes: 138_778, sha256: "52a876971ab68a567d3654ae5790234601146ca2808381204e00fdc5b99a3c07" },
        File { name: "decoder_joint-model.int8.onnx", bytes: 23_543_873, sha256: "4a4a463225c6fb65618ce2d26b4a38e825a372a170b7dcbc1cd23a3e6d6dc5b0" },
        File { name: "encoder-model.int8.onnx", bytes: 636_386_400, sha256: "9aae7296cc0207f48dab8f983a8a359ec21cf7bdc224d0e70af1a817681cc441" },
    ],
};

/// Facebook's wav2vec 2.0 base, trained on 960 hours of read English, as
/// Xenova exported it to ONNX at full precision. Apache-2.0. It does not write
/// a transcript: given one, it says where each word's sound is (`align`). It
/// knows A to Z and the apostrophe, so it places English and nothing else.
const WAV2VEC2_BASE: Model = Model {
    id: "wav2vec2-base-960h",
    job: "word_edges",
    engine: "wav2vec2-ctc-onnx",
    label: "wav2vec2-base-960h (this computer)",
    repo: "Xenova/wav2vec2-base-960h",
    dir: "onnx/",
    revision: "a19f851b3d42865797e410752b4c570c871e4825",
    // The most memory the test process held while this model placed the 870
    // words of a five-minute piece, the longest it is handed: 1.42 GB
    // (`the_real_set_up_brings_...`, an Apple M6 with 32 GB, 2026-12-31),
    // rounded up to the next 100 MB. 0.6 GB of it is the model once loaded;
    // the rest is the table of moves, which grows with the piece. That test
    // fails when a run goes well past this: measure and pin again.
    memory_bytes: 1_500_000_000,
    brings: None,
    files: &[File { name: "model.onnx", bytes: 377_887_594, sha256: "e46614273f03ff4b87923a965e417fa72004825522cb007c9c25633b8475490d" }],
};

/// The order a page is told them in.
pub const MODELS: &[Model] = &[PARAKEET_V3, WAV2VEC2_BASE];

#[cfg(test)]
impl Model {
    /// A model no release lists, small enough for a test to write and serve.
    pub const fn for_tests(id: &'static str, revision: &'static str, files: &'static [File]) -> Model {
        Model { id, job: "tests", engine: "none", label: "tiny (tests)", repo: "tests/tiny", dir: "", revision, memory_bytes: 1 << 20, brings: None, files }
    }
}

pub fn find(id: &str) -> Option<&'static Model> {
    MODELS.iter().find(|model| model.id == id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_model_names_a_commit_and_files_that_can_be_checked() {
        let is_hex = |text: &str, len: usize| text.len() == len && text.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b));
        let mut ids = std::collections::BTreeSet::new();
        for model in MODELS {
            assert!(ids.insert(model.id), "{} is listed twice", model.id);
            // An id and a revision are folder names (`store::folder`).
            for name in [model.id, model.revision] {
                assert!(!name.is_empty() && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-'), "{name}");
            }
            assert!(is_hex(model.revision, 40), "{} must be pinned to a commit", model.id);
            // Measured, so never zero, and a model in memory is never smaller than its files.
            assert!(model.memory_bytes > model.bytes(), "{} needs a measured memory figure", model.id);
            assert!(!model.files.is_empty());
            // What it brings is a model here, another one, that brings nothing: one press, two downloads, no more.
            if let Some(next) = model.brings {
                let next = find(next).unwrap_or_else(|| panic!("{} brings a model that is not listed", model.id));
                assert!(next.id != model.id && next.brings.is_none(), "{}", model.id);
            }
            assert!(model.dir.is_empty() || (model.dir.ends_with('/') && !model.dir.starts_with('/') && !model.dir.contains("..")), "{}", model.dir);
            let mut names = std::collections::BTreeSet::new();
            for file in model.files {
                assert!(names.insert(file.name), "{} is listed twice", file.name);
                assert!(!file.name.contains(['/', '\\']) && !file.name.starts_with('.'), "{}", file.name);
                assert!(file.bytes > 0);
                assert!(is_hex(file.sha256, 64), "{}", file.name);
                let url = reqwest::Url::parse(&model.url(file)).unwrap();
                assert_eq!((url.scheme(), url.host_str()), ("https", Some("huggingface.co")));
                assert!(url.path().contains(model.revision) && url.path().ends_with(file.name));
                assert!(crate::local_models::download::allowed(&url));
            }
        }
    }

    #[test]
    fn the_transcript_model_is_the_one_the_download_page_promises() {
        let model = find("parakeet-v3").unwrap();
        assert_eq!((model.job, model.engine), ("transcripts", "parakeet-onnx-int8"));
        // 0.66 GB to fetch and 2.2 GB to run: what a person is told before they start.
        assert_eq!((model.bytes(), model.memory_bytes), (660_162_990, 2_200_000_000));
        assert_eq!(model.url(&model.files[0]), "https://huggingface.co/istupakov/parakeet-tdt-0.6b-v3-onnx/resolve/14bad591109f9512ad41f964d38c55b3c5d4a67e/vocab.txt");
        assert!(find("parakeet-v2").is_none());
    }

    #[test]
    fn setting_up_transcripts_brings_the_model_that_finds_each_words_edges() {
        let speech = find("parakeet-v3").unwrap();
        let edges = find(speech.brings.unwrap()).unwrap();
        assert_eq!((edges.id, edges.job, edges.engine), ("wav2vec2-base-960h", "word_edges", "wav2vec2-ctc-onnx"));
        // 1 GB in all: what the one button says before it is pressed.
        assert_eq!((edges.bytes(), speech.bytes() + edges.bytes()), (377_887_594, 1_038_050_584));
        // In the repository it is under `onnx/`; here it is a plain file in the model's folder.
        assert_eq!(edges.url(&edges.files[0]), "https://huggingface.co/Xenova/wav2vec2-base-960h/resolve/a19f851b3d42865797e410752b4c570c871e4825/onnx/model.onnx");
        assert_eq!(edges.files[0].name, "model.onnx");
    }
}
