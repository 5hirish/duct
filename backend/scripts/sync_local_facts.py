"""Write the facts of the models that run on a person's computer from Hugging Face, or check them against it.

    python scripts/sync_local_facts.py                 # rewrite agents/local_facts.py
    python scripts/sync_local_facts.py --check         # change nothing; exit 1 on a difference
    python scripts/sync_local_facts.py --check --report FILE   # and say it in Markdown
    python scripts/sync_local_facts.py --source DIR_OR_FILE    # saved responses, offline

Some jobs can run on the person's own computer, with no key and nothing
leaving it: the desktop app downloads a model once and runs it there. The
Your AI page says what each such model is (who made it, under which licence,
which languages, how big the download), and the app needs each file's
address and hash to fetch it and to know it arrived whole. None of that is
typed here, for the reason ``sync_media_facts.py`` gives: it comes from
Hugging Face's public API, read without a key, and is written to
``agents/local_facts.py``, which is checked in.

What *is* typed is ``LOCAL_MODELS`` below: which models Duct offers, and for
each the two repositories that are it. Those are choices, not facts a feed
could hold:

* ``upstream`` is the maker's own repository. The maker, the licence and the
  languages are read from it, because a conversion's card repeats them at
  best.
* ``build`` is the repository the desktop app downloads, with the files it
  takes from it and the name of the engine that runs them. It is pinned to
  the commit this script read (``revision``), so the hashes here are of the
  bytes a person gets, and a later push there changes nothing until a sync
  is reviewed.

**The pin moves only when a file the app downloads has changed.** The build
is someone else's repository, and its newest commit is as often an edit to
its README. The desktop app pins the same ``revision``
(``tests/test_local_manifest_parity.py``) and keeps a download by it, so a
pin that followed every commit would have each person fetch the same 660 MB
again for a typo fixed upstream. So the files at the newest commit are
compared, by size and SHA-256, with the ones in the facts file: all the
same, and the row keeps its ``revision`` and its addresses; any different
(or another list of files, or another repository), and it takes the newest.

What is read, and by which rule:

* ``name`` is not in any feed, so it is worked out from the upstream
  repository's name: its first word and its version ("parakeet-tdt-0.6b-v3"
  is "Parakeet v3"). A model that rule words badly gets a name in
  ``LOCAL_MODELS`` then, with the reason.
* ``maker`` is the upstream repository's author as Hugging Face spells it,
  and ``maker_name`` that organisation's own name for itself, or the author
  again when Hugging Face has none.
* ``licence`` and ``languages`` are the upstream card's. ``open`` is a rule
  over that licence field, not a fact from the feed: True when it is one of
  ``OPEN_LICENCES``, the licences that let anyone use and build on the model,
  in business too.
* Each file's ``bytes`` and ``sha256`` are Hugging Face's own for a file it
  stores as a large file. It publishes no hash for a small one kept in git
  (a vocabulary), so that file is downloaded at the newest commit and hashed
  here, when it is under ``SMALL_FILE_BYTES``.

A model whose repositories or files Hugging Face no longer lists is a
warning and loses its row, which the check then reports. A file it lists
with no hash to hold a download to (none published, and none worked out
here) is not a fact to write down: the feed is broken, and the run stops as
``sync_model_facts.FeedBroken`` says.

``--source`` takes what Hugging Face answered, saved: a folder holding
``repos/<repository, "/" as "__">.json``, ``organizations/<author>.json``
and ``files/<repository, "/" as "__">/<file>`` for each small file, or one
JSON file holding ``repos``, ``organizations`` and ``files`` (a small file's
text, under ``<repository>/<file>``).

The exit code and ``--report`` mean what they mean in
``sync_model_facts.py``: 1 is a difference, which ``make local-facts`` fixes
and the weekly workflow reports in its issue. A new ``revision`` is a
different download (it moves for no other reason), so that diff is tried in
the desktop app before it merges.
"""

from __future__ import annotations

import hashlib
import json
import re
import sys
import urllib.error
from datetime import date
from pathlib import Path
from typing import NamedTuple

BACKEND = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND))
# The chat sync, beside this file: the fetch, the diff and the facts files'
# spelling are its own, so the three syncs cannot drift apart.
sys.path.insert(0, str(Path(__file__).resolve().parent))

import sync_model_facts as shared  # noqa: E402
from agents.local_facts import FACTS  # noqa: E402

HUGGING_FACE = "https://huggingface.co"
FEED = "Hugging Face"
FACTS_FILE = BACKEND / "agents" / "local_facts.py"
SYNC_COMMAND = "make local-facts"
# A file Hugging Face publishes no hash for is downloaded to be hashed, and
# only a small one: the weights are large files, which always carry theirs.
SMALL_FILE_BYTES = 5 * 1024 * 1024
# The licences that let anyone use, change and sell what they make with the
# model, as Hugging Face spells them. Not here on purpose: non-commercial
# (cc-by-nc-*), research-only, and a vendor's own terms.
OPEN_LICENCES = (
    "apache-2.0",
    "mit",
    "bsd-2-clause",
    "bsd-3-clause",
    "cc0-1.0",
    "cc-by-4.0",
    "cc-by-sa-4.0",
    "openrail++",
)
# A repository name's version word: "v3", "v2.1".
_VERSION = re.compile(r"v\d+(\.\d+)*")


class LocalModel(NamedTuple):
    """One model the desktop app can run. The module docstring says why
    these fields are typed and everything else is read."""

    id: str
    #: What it does, in the words ``routes/providers.py`` lists a key's jobs by.
    job: str
    upstream: str
    build: str
    files: tuple[str, ...]
    engine: str


LOCAL_MODELS: tuple[LocalModel, ...] = (
    LocalModel(
        id="parakeet-v3",
        job="transcripts",
        upstream="nvidia/parakeet-tdt-0.6b-v3",
        build="istupakov/parakeet-tdt-0.6b-v3-onnx",
        files=("encoder-model.int8.onnx", "decoder_joint-model.int8.onnx", "nemo128.onnx", "vocab.txt"),
        engine="parakeet-onnx-int8",
    ),
    # The model that places a transcript's words on where they are said
    # (#966). It comes with the transcript model's set-up and is no choice of
    # its own, so no page lists it by its job: its row is here for the same
    # reason as any other, that what the desktop app downloads is held to a
    # hash the weekly check verifies. Its one file sits in a folder of the
    # build, so it is named with it, as Hugging Face lists it.
    LocalModel(
        id="wav2vec2-base-960h",
        job="word_edges",
        upstream="facebook/wav2vec2-base-960h",
        build="Xenova/wav2vec2-base-960h",
        files=("onnx/model.onnx",),
        engine="wav2vec2-ctc-onnx",
    ),
)

FILE_HEADER = '''"""Facts of the models that run on a person's computer, from Hugging Face. Generated: do not edit by hand.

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
'''


def display_name(repository: str) -> str:
    """A repository's first word and its version: "nvidia/parakeet-tdt-0.6b-v3"
    is "Parakeet v3". The size and the architecture between them are for
    whoever picks a build, not for whoever reads a settings page."""
    words = repository.split("/")[-1].split("-")
    version = next((word for word in reversed(words) if _VERSION.fullmatch(word)), "")
    return f"{words[0].capitalize()} {version}".strip()


def _as_tuple(value: object) -> tuple[str, ...]:
    """A card writes one language as a string and several as a list."""
    if isinstance(value, str):
        return (value,)
    return tuple(str(item) for item in value or ())


def _slug(repository: str) -> str:
    return repository.replace("/", "__")


def file_url(repository: str, revision: str, name: str) -> str:
    return f"{HUGGING_FACE}/{repository}/resolve/{revision}/{name}"


def _same_download(pinned: dict | None, build: str, files: list[dict]) -> bool:
    """Whether the files at the build's newest commit are, byte for byte, the
    ones this row already pins: the same repository, the same names in the
    same order, each the same size and hash."""

    def identity(entries: object) -> list[tuple]:
        return [(entry.get("name"), entry.get("bytes"), entry.get("sha256")) for entry in entries or ()]

    if not pinned or pinned.get("build") != build or not pinned.get("revision"):
        return False
    return identity(pinned.get("files")) == identity(files)


def facts_from(feeds: dict, pinned: dict[str, dict] | None = None) -> tuple[dict[str, dict], list[str]]:
    """``(the facts file's rows, what Hugging Face does not list)``.

    ``pinned`` is the facts file as it stands. A row whose files have not
    changed keeps the ``revision`` it has there (the module docstring says
    why); with nothing pinned, as on a model's first sync, every row is at
    the build's newest commit.
    """
    repos = feeds.get("repos") or {}
    facts: dict[str, dict] = {}
    unlisted: list[str] = []
    for model in LOCAL_MODELS:
        upstream, build = repos.get(model.upstream), repos.get(model.build)
        if not upstream or not (build or {}).get("sha"):
            unlisted.append(f"{model.id}: Hugging Face does not list {model.upstream if not upstream else model.build}")
            continue
        card = upstream.get("cardData") or {}
        if model.upstream not in _as_tuple((build.get("cardData") or {}).get("base_model")):
            unlisted.append(f"{model.id}: {model.build} does not name {model.upstream} as its base model")
        listed = {entry.get("rfilename"): entry for entry in build.get("siblings") or []}
        if gone := [name for name in model.files if name not in listed]:
            unlisted.append(f"{model.id}: {model.build} no longer holds {', '.join(gone)}")
            continue
        files = []
        for name in model.files:
            digest = (listed[name].get("lfs") or {}).get("sha256")
            content = (feeds.get("files") or {}).get(f"{model.build}/{name}")
            if digest is None and content is not None:
                digest = hashlib.sha256(content).hexdigest()
            if digest is None:
                # Never a row with no hash: the app checks a download against
                # it, and the weekly issue would say to sync this in.
                raise shared.FeedBroken([
                    f"{model.id}: no hash for {name} in {model.build}: Hugging Face publishes none, and the file was not downloaded to work one out",
                ])
            files.append({"name": name, "bytes": int(listed[name].get("size") or 0), "sha256": digest})
        before = (pinned or {}).get(model.id)
        revision = before["revision"] if _same_download(before, model.build, files) else build["sha"]
        # The address after the name, where the facts file has always had it.
        files = [{"name": entry["name"], "url": file_url(model.build, revision, entry["name"]), **entry} for entry in files]
        author = upstream.get("author") or model.upstream.split("/")[0]
        licence = card.get("license")
        facts[model.id] = {
            "listed": f"huggingface:{model.upstream}",
            "job": model.job,
            "name": display_name(model.upstream),
            "maker": author,
            "maker_name": ((feeds.get("organizations") or {}).get(author) or {}).get("fullname") or author,
            "licence": licence,
            "open": licence in OPEN_LICENCES,
            "languages": _as_tuple(card.get("language")),
            "upstream": model.upstream,
            "build": model.build,
            "engine": model.engine,
            "revision": revision,
            "bytes": sum(entry["bytes"] for entry in files),
            "files": tuple(files),
        }
    return facts, unlisted


def render(facts: dict[str, dict]) -> str:
    """The text of ``agents/local_facts.py`` for these rows."""
    return FILE_HEADER + shared.rows_text(facts) + "}\n"


def report(drift: list[shared.Change], today: date) -> str:
    """This sync's part of the weekly issue. Empty when there is nothing to do."""
    if not drift:
        return ""
    return (
        f"The weekly check of the models that run on a person's computer against {FEED} "
        f"found something to do, on {today.isoformat()}.\n\n"
        "### What differs\n\n"
        f"{shared.drift_table(drift)}\n\n"
        "### To apply it\n\n"
        f"1. On a branch off `main`, run `{SYNC_COMMAND}`.\n"
        "2. A new `revision` is a different download. Read what changed in the repository, and "
        "transcribe a recording with it in the desktop app before it merges.\n"
        "3. Open a pull request with the diff, and close this issue from it.\n\n"
        "Until then nothing changes for anyone: the app downloads the commit in the facts file.\n"
    )


def _saved(source: Path) -> dict:
    """What Hugging Face answered, from a folder of saved responses or one file."""
    if source.is_file():
        feeds = json.loads(source.read_text())
        feeds["files"] = {name: text.encode() for name, text in (feeds.get("files") or {}).items()}
        return feeds
    feeds: dict = {"repos": {}, "organizations": {}, "files": {}}
    for model in LOCAL_MODELS:
        for repository in (model.upstream, model.build):
            if (path := source / "repos" / f"{_slug(repository)}.json").is_file():
                feeds["repos"][repository] = json.loads(path.read_text())
        for name in model.files:
            if (path := source / "files" / _slug(model.build) / name).is_file():
                feeds["files"][f"{model.build}/{name}"] = path.read_bytes()
    for path in sorted((source / "organizations").glob("*.json")):
        feeds["organizations"][path.stem] = json.loads(path.read_text())
    return feeds


def _unless_missing(url: str, **how) -> object:
    """The document, or None when Hugging Face has none there. A repository
    that was renamed or an author who is a person, not an organisation, is
    a fact to report, not a run that broke."""
    try:
        return shared.fetch(url, **how)
    except urllib.error.HTTPError as exc:
        if exc.code != 404:
            raise
        return None


def load(source: str | None) -> dict:
    """Both repositories of every model, each maker's own name, and the small
    files Hugging Face publishes no hash for, at the commit the rest is read at."""
    if source:
        return _saved(Path(source))
    feeds: dict = {"repos": {}, "organizations": {}, "files": {}}
    for model in LOCAL_MODELS:
        for repository in (model.upstream, model.build):
            if (answer := _unless_missing(f"{HUGGING_FACE}/api/models/{repository}?blobs=true")) is not None:
                feeds["repos"][repository] = answer
        upstream, build = feeds["repos"].get(model.upstream), feeds["repos"].get(model.build)
        if author := (upstream or {}).get("author"):
            if (answer := _unless_missing(f"{HUGGING_FACE}/api/organizations/{author}/overview")) is not None:
                feeds["organizations"][author] = answer
        for entry in (build or {}).get("siblings") or []:
            name = entry.get("rfilename")
            if name in model.files and not entry.get("lfs") and int(entry.get("size") or 0) <= SMALL_FILE_BYTES:
                if (content := _unless_missing(file_url(model.build, build["sha"], name), parse=bytes)) is not None:
                    feeds["files"][f"{model.build}/{name}"] = content
    return feeds


def main() -> int:
    args = shared.arguments(__doc__, "saved Hugging Face responses (a folder, or one JSON file), instead of fetching them")

    facts, unlisted = facts_from(load(args.source), pinned=FACTS)
    for line in unlisted:
        print(f"warning  {line}")
    drift = shared.changes(FACTS, facts, FEED)
    for change in drift:
        print(f"{'DRIFT  ' if args.check else 'changed'}  {change.line()}")

    # Compared as text when writing, for the reason sync_model_facts.py gives.
    text = render(facts)
    if not args.check and FACTS_FILE.read_text() != text:
        FACTS_FILE.write_text(text)
        print(f"\nwrote {FACTS_FILE.relative_to(BACKEND.parent)}: a new revision is a different download, so try it in the desktop app before it merges.")
    elif drift and args.check:
        print(f"\n{len(drift)} fact(s) differ from {FEED}. Run `{SYNC_COMMAND}`, read what changed in the "
              "repository, and open a pull request.")
    if args.report and (found := report(drift, date.today())):
        Path(args.report).write_text(found)
    if drift and args.check:
        return shared.EXIT_DRIFT
    if not drift:
        print(f"local facts are current: {len(facts)} model(s) match {FEED}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
