"""The desktop app downloads exactly what the page says it will.

A model that runs on a person's computer is described twice. The desktop
shell pins what it fetches as constants (``desktop/src-tauri/src/local_models/
manifest.rs``): a page is remote content, so it may name a model's id and
nothing else, never an address or a hash. The backend holds the same build's
facts, generated from Hugging Face (``agents/local_facts.py``), and serves
them to the Your AI page, which shows the download's size and the maker.

Nothing ties the two at run time, on purpose. So this ties them in review: a
new revision or file in one and not the other would have the page promise a
download of one size while the shell fetched another, and the checksum the
weekly facts check verifies would no longer be the one the shell enforces.
The manifest is Rust constants, so it is read with a regex, the way
``test_editor_enum_parity.py`` reads the app's enums.

A model whose files sit in a folder of its build names that folder once
(``dir``) and its files without it; the facts name each file as Hugging Face
lists it, folder included. They are compared as the facts spell them.

A pull request that changes the manifest alone still runs this suite: the
manifest is named in ``backend.yml``'s paths, since #1008 added a model to
the shell only and ``main`` went red at the merge.
"""

from __future__ import annotations

import re
from pathlib import Path

from agents.local_facts import FACTS

SOURCE = (Path(__file__).resolve().parents[2] / "desktop" / "src-tauri" / "src" / "local_models" / "manifest.rs").read_text()

_MODEL = re.compile(r"const [A-Z0-9_]+: Model = Model \{(.*?)\n\};", re.S)
_FIELD = r'{name}: "([^"]+)"'
_FILE = re.compile(r'File \{ name: "([^"]+)", bytes: ([0-9_]+), sha256: "([0-9a-f]+)" \}')
_DIR = re.compile(r'dir: "([^"]*)"')


def _field(block: str, name: str) -> str:
    match = re.search(_FIELD.format(name=name), block)
    assert match, f"the manifest's model has no {name}"
    return match.group(1)


def _manifest() -> dict[str, dict]:
    models = {}
    for block in _MODEL.findall(SOURCE):
        folder = _DIR.search(block)
        assert folder, "the manifest's model has no dir"
        models[_field(block, "id")] = {
            "job": _field(block, "job"),
            "engine": _field(block, "engine"),
            "build": _field(block, "repo"),
            "revision": _field(block, "revision"),
            "files": {folder.group(1) + name: (int(size.replace("_", "")), sha) for name, size, sha in _FILE.findall(block)},
        }
    return models


def test_the_shell_and_the_page_know_the_same_models():
    manifest = _manifest()
    assert manifest, "no model was read from manifest.rs: its layout changed and this test must follow"
    assert set(manifest) == set(FACTS)


def test_each_model_is_the_same_build_file_for_file():
    for model_id, pinned in _manifest().items():
        fact = FACTS[model_id]
        for key in ("job", "engine", "build", "revision"):
            assert pinned[key] == fact[key], f"{model_id}: {key} differs between the shell and the backend"
        served = {file["name"]: (file["bytes"], file["sha256"]) for file in fact["files"]}
        assert pinned["files"] == served
        assert sum(size for size, _ in pinned["files"].values()) == fact["bytes"]
        # The address the page is told is the one the shell builds for itself.
        for file in fact["files"]:
            assert file["url"] == f"https://huggingface.co/{pinned['build']}/resolve/{pinned['revision']}/{file['name']}"
