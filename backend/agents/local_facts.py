"""Facts of the models that run on a person's computer, from Hugging Face. Generated: do not edit by hand.

``scripts/sync_local_facts.py`` writes this file (``make local-facts``), one
row for each model in its ``LOCAL_MODELS``, and the next sync overwrites
anything typed here. Its docstring says where each fact is read.
``routes/providers.py`` serves the rows to the Your AI page and the desktop
app, which downloads ``files``.

Each row: the job the model does, its name, who made it (``maker`` as
Hugging Face spells the account, ``maker_name`` as the maker does), its
licence and whether that licence is an open one, the languages it knows, the
maker's repository (``upstream``), the repository downloaded (``build``) at
one commit (``revision``), the engine that runs it, and each file with its
address at that commit, its size and its SHA-256. ``bytes`` is the whole
download.
"""

FACTS: dict[str, dict] = {
    "parakeet-v3": {
        "listed": "huggingface:nvidia/parakeet-tdt-0.6b-v3",
        "job": "transcripts",
        "name": "Parakeet v3",
        "maker": "nvidia",
        "maker_name": "NVIDIA",
        "licence": "cc-by-4.0",
        "open": True,
        "languages": ("en", "es", "fr", "de", "bg", "hr", "cs", "da", "nl", "et", "fi", "el", "hu", "it", "lv", "lt", "mt", "pl", "pt", "ro", "sk", "sl", "sv", "ru", "uk"),
        "upstream": "nvidia/parakeet-tdt-0.6b-v3",
        "build": "istupakov/parakeet-tdt-0.6b-v3-onnx",
        "engine": "parakeet-onnx-int8",
        "revision": "14bad591109f9512ad41f964d38c55b3c5d4a67e",
        "bytes": 660_162_990,
        "files": (
            {"name": "encoder-model.int8.onnx", "url": "https://huggingface.co/istupakov/parakeet-tdt-0.6b-v3-onnx/resolve/14bad591109f9512ad41f964d38c55b3c5d4a67e/encoder-model.int8.onnx", "bytes": 636_386_400, "sha256": "9aae7296cc0207f48dab8f983a8a359ec21cf7bdc224d0e70af1a817681cc441"},
            {"name": "decoder_joint-model.int8.onnx", "url": "https://huggingface.co/istupakov/parakeet-tdt-0.6b-v3-onnx/resolve/14bad591109f9512ad41f964d38c55b3c5d4a67e/decoder_joint-model.int8.onnx", "bytes": 23_543_873, "sha256": "4a4a463225c6fb65618ce2d26b4a38e825a372a170b7dcbc1cd23a3e6d6dc5b0"},
            {"name": "nemo128.onnx", "url": "https://huggingface.co/istupakov/parakeet-tdt-0.6b-v3-onnx/resolve/14bad591109f9512ad41f964d38c55b3c5d4a67e/nemo128.onnx", "bytes": 138_778, "sha256": "52a876971ab68a567d3654ae5790234601146ca2808381204e00fdc5b99a3c07"},
            {"name": "vocab.txt", "url": "https://huggingface.co/istupakov/parakeet-tdt-0.6b-v3-onnx/resolve/14bad591109f9512ad41f964d38c55b3c5d4a67e/vocab.txt", "bytes": 93_939, "sha256": "d58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d"},
        ),
    },
    "wav2vec2-base-960h": {
        "listed": "huggingface:facebook/wav2vec2-base-960h",
        "job": "word_edges",
        "name": "Wav2vec2",
        "maker": "facebook",
        "maker_name": "AI at Meta",
        "licence": "apache-2.0",
        "open": True,
        "languages": ("en",),
        "upstream": "facebook/wav2vec2-base-960h",
        "build": "Xenova/wav2vec2-base-960h",
        "engine": "wav2vec2-ctc-onnx",
        "revision": "a19f851b3d42865797e410752b4c570c871e4825",
        "bytes": 377_887_594,
        "files": (
            {"name": "onnx/model.onnx", "url": "https://huggingface.co/Xenova/wav2vec2-base-960h/resolve/a19f851b3d42865797e410752b4c570c871e4825/onnx/model.onnx", "bytes": 377_887_594, "sha256": "e46614273f03ff4b87923a965e417fa72004825522cb007c9c25633b8475490d"},
        ),
    },
}
