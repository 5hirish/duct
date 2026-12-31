"""The generated facts of the models that run on a person's computer, held offline.

``agents/local_facts.py`` is written by ``scripts/sync_local_facts.py`` from
Hugging Face, and ``/models/catalogue`` serves it to the Your AI page and to
the desktop app, which downloads the files it names. The weekly workflow
compares the file with Hugging Face; these tests hold what needs no network:
the file is the sync's own output for the models the script names, every
file in it can be fetched and checked, and each fact is read by the rule the
script states.
"""

from __future__ import annotations

import hashlib
import importlib.util
import json
import re
import sys
from datetime import date
from pathlib import Path

import pytest

from agents.local_facts import FACTS
from service import speech

SCRIPT = Path(__file__).resolve().parent.parent / "scripts" / "sync_local_facts.py"
spec = importlib.util.spec_from_file_location("sync_local_facts", SCRIPT)
sync = importlib.util.module_from_spec(spec)
sys.modules["sync_local_facts"] = sync
spec.loader.exec_module(sync)

PARAKEET = next(model for model in sync.LOCAL_MODELS if model.id == "parakeet-v3")
REVISION = "0123456789abcdef0123456789abcdef01234567"
VOCABULARY = "<blk> 0\n▁the 1\n"
WEIGHTS_SHA = "a" * 64


def _the_other_models() -> dict:
    """Every other model the script names, as Hugging Face lists one whose
    files all carry a hash. The rules below are read on Parakeet; a feed that
    held it alone would have the sync report the others as gone."""
    repos = {}
    for model in sync.LOCAL_MODELS:
        if model.id == PARAKEET.id:
            continue
        repos[model.upstream] = {"author": model.upstream.split("/")[0], "sha": "e" * 40, "cardData": {"license": "apache-2.0", "language": "en"}}
        repos[model.build] = {
            "author": "someone",
            "sha": REVISION,
            "cardData": {"base_model": model.upstream},
            "siblings": [{"rfilename": name, "size": 1_000_000, "lfs": {"sha256": WEIGHTS_SHA}} for name in model.files],
        }
    return repos


def _feeds(*, licence: str = "cc-by-4.0", language: object = ("en", "es"), base: object = None) -> dict:
    """Hugging Face's shape, cut down: the maker's card, the build's files
    (large ones with a hash, the vocabulary without), the maker's name."""
    weights = [name for name in PARAKEET.files if name != "vocab.txt"]
    return {
        "repos": {
            **_the_other_models(),
            PARAKEET.upstream: {"author": "nvidia", "sha": "f" * 40, "cardData": {"license": licence, "language": language}},
            PARAKEET.build: {
                "author": "someone",
                "sha": REVISION,
                "cardData": {"license": "mit", "base_model": [PARAKEET.upstream] if base is None else base},
                "siblings": [
                    {"rfilename": "README.md", "size": 2_000},
                    *({"rfilename": name, "size": 1_000_000, "lfs": {"sha256": WEIGHTS_SHA}} for name in weights),
                    {"rfilename": "vocab.txt", "size": len(VOCABULARY.encode())},
                ],
            },
        },
        "organizations": {"nvidia": {"name": "nvidia", "fullname": "NVIDIA"}},
        "files": {f"{PARAKEET.build}/vocab.txt": VOCABULARY.encode()},
    }


def test_the_facts_file_is_exactly_what_the_sync_writes():
    """Byte for byte, as ``test_model_facts.py`` holds its file."""
    assert sync.FACTS_FILE.read_text() == sync.render(FACTS), f"run `{sync.SYNC_COMMAND}`"


def test_the_facts_file_holds_the_models_the_script_names_as_it_names_them():
    """The two repositories, the files and the engine are typed in the script
    and copied into the file, so a change to one without a sync shows here
    rather than as an app downloading the old build."""
    assert set(FACTS) == {model.id for model in sync.LOCAL_MODELS}, f"run `{sync.SYNC_COMMAND}`"
    for model in sync.LOCAL_MODELS:
        row = FACTS[model.id]
        assert (row["job"], row["upstream"], row["build"], row["engine"]) == (model.job, model.upstream, model.build, model.engine)
        assert tuple(entry["name"] for entry in row["files"]) == model.files, f"run `{sync.SYNC_COMMAND}`"


def test_every_file_can_be_fetched_at_one_commit_and_checked():
    """What the desktop app relies on: an address that cannot move under it,
    and a hash to hold the download to."""
    for row in FACTS.values():
        assert re.fullmatch(r"[0-9a-f]{40}", row["revision"])
        assert row["bytes"] == sum(entry["bytes"] for entry in row["files"]) > 0
        for entry in row["files"]:
            assert entry["url"] == sync.file_url(row["build"], row["revision"], entry["name"])
            assert re.fullmatch(r"[0-9a-f]{64}", entry["sha256"]), entry["name"]


def test_the_maker_the_licence_and_the_languages_come_from_the_makers_own_repository():
    facts, unlisted = sync.facts_from(_feeds())

    row = facts[PARAKEET.id]
    assert unlisted == []
    # The maker's card, not the conversion's (which says MIT here).
    assert (row["maker"], row["maker_name"], row["licence"], row["open"]) == ("nvidia", "NVIDIA", "cc-by-4.0", True)
    assert row["languages"] == ("en", "es")
    assert (row["name"], row["listed"]) == ("Parakeet v3", f"huggingface:{PARAKEET.upstream}")


def test_open_is_a_rule_over_the_licence_field():
    for licence, is_open in (("apache-2.0", True), ("mit", True), ("cc-by-nc-4.0", False), ("other", False), (None, False)):
        facts, _ = sync.facts_from(_feeds(licence=licence))
        assert facts[PARAKEET.id]["open"] is is_open, licence


def test_a_name_is_the_repositorys_first_word_and_its_version():
    assert sync.display_name("nvidia/parakeet-tdt-0.6b-v3") == "Parakeet v3"
    assert sync.display_name("someone/canary-1b-v2.1") == "Canary v2.1"
    assert sync.display_name("someone/moonshine") == "Moonshine"


def test_a_card_with_one_language_and_a_maker_with_no_organisation_still_read():
    feeds = _feeds(language="en")
    feeds["organizations"] = {}

    row = sync.facts_from(feeds)[0][PARAKEET.id]
    assert row["languages"] == ("en",) and row["maker_name"] == "nvidia"


def test_a_file_takes_hugging_faces_hash_or_the_hash_of_what_was_downloaded():
    row = sync.facts_from(_feeds())[0][PARAKEET.id]

    files = {entry["name"]: entry for entry in row["files"]}
    assert files["nemo128.onnx"]["sha256"] == WEIGHTS_SHA
    assert files["vocab.txt"]["sha256"] == hashlib.sha256(VOCABULARY.encode()).hexdigest()
    assert files["vocab.txt"]["url"] == f"https://huggingface.co/{PARAKEET.build}/resolve/{REVISION}/vocab.txt"
    assert row["revision"] == REVISION
    assert row["bytes"] == 3 * 1_000_000 + len(VOCABULARY.encode())


def test_what_hugging_face_no_longer_lists_is_a_warning_never_a_guess():
    # A file gone from the build: no row, because the app could not run it.
    feeds = _feeds()
    feeds["repos"][PARAKEET.build]["siblings"] = feeds["repos"][PARAKEET.build]["siblings"][:-1]
    facts, unlisted = sync.facts_from(feeds)
    assert PARAKEET.id not in facts and unlisted == [f"{PARAKEET.id}: {PARAKEET.build} no longer holds vocab.txt"]

    # A repository gone.
    feeds = _feeds()
    del feeds["repos"][PARAKEET.upstream]
    facts, unlisted = sync.facts_from(feeds)
    assert PARAKEET.id not in facts and unlisted == [f"{PARAKEET.id}: Hugging Face does not list {PARAKEET.upstream}"]

    # A build that is not a conversion of the maker's model.
    _, unlisted = sync.facts_from(_feeds(base="someone-else/another-model"))
    assert unlisted == [f"{PARAKEET.id}: {PARAKEET.build} does not name {PARAKEET.upstream} as its base model"]


def test_a_file_with_no_hash_is_a_broken_feed_and_never_a_row():
    """The app holds a download to its hash, so a row without one is a file
    nobody can check, and reported as drift it would be synced in."""
    feeds = _feeds()
    feeds["files"] = {}  # the vocabulary: no hash published, and not downloaded

    with pytest.raises(sync.shared.FeedBroken) as broken:
        sync.facts_from(feeds)
    assert "no hash for vocab.txt" in broken.value.problems[0]
    # A message, so the run prints it and ends non-zero.
    assert isinstance(broken.value.code, str) and broken.value.code


# --- the pin moves only when a downloaded file has ------------------------------

NEWER = "c" * 40


def _pinned() -> dict[str, dict]:
    """The facts file after a sync at ``REVISION``."""
    return sync.facts_from(_feeds())[0]


def _later(change=lambda build: None) -> dict:
    """Hugging Face after another commit to the build, ``change`` made to it."""
    feeds = _feeds()
    build = feeds["repos"][PARAKEET.build]
    build["sha"] = NEWER
    change(build)
    return feeds


def _sibling(build: dict, name: str) -> dict:
    return next(entry for entry in build["siblings"] if entry["rfilename"] == name)


def test_a_commit_that_changes_no_downloaded_file_leaves_the_pin_and_is_not_drift():
    """Someone else's README edit must not have every person download the
    model again, which is what a new revision means to the desktop app."""
    pinned = _pinned()

    def readme(build):
        _sibling(build, "README.md")["size"] = 9_999
        build["siblings"].append({"rfilename": "notes/benchmarks.md", "size": 400})

    now, unlisted = sync.facts_from(_later(readme), pinned)
    assert unlisted == [] and now == pinned
    assert now[PARAKEET.id]["revision"] == REVISION
    assert all(f"/resolve/{REVISION}/" in entry["url"] for entry in now[PARAKEET.id]["files"])
    assert sync.shared.changes(pinned, now, sync.FEED) == []


@pytest.mark.parametrize("change", [
    lambda build: _sibling(build, "nemo128.onnx")["lfs"].update(sha256="b" * 64),
    lambda build: _sibling(build, "nemo128.onnx").update(size=1_000_001),
], ids=["another hash", "another size"])
def test_a_commit_that_changes_a_downloaded_file_moves_the_pin_and_every_address(change):
    pinned = _pinned()

    row = sync.facts_from(_later(change), pinned)[0][PARAKEET.id]
    assert row["revision"] == NEWER
    assert [entry["url"] for entry in row["files"]] == [sync.file_url(PARAKEET.build, NEWER, name) for name in PARAKEET.files]
    moved = {found.fact for found in sync.shared.changes(pinned, {PARAKEET.id: row}, sync.FEED)}
    assert "revision" in moved and "files" in moved


def test_a_small_file_that_changed_moves_the_pin_by_the_hash_worked_out_here():
    feeds = _later()
    feeds["files"][f"{PARAKEET.build}/vocab.txt"] = (VOCABULARY + "▁new 2\n").encode()
    _sibling(feeds["repos"][PARAKEET.build], "vocab.txt")["size"] = len(feeds["files"][f"{PARAKEET.build}/vocab.txt"])

    assert sync.facts_from(feeds, _pinned())[0][PARAKEET.id]["revision"] == NEWER


def test_a_row_pinned_to_another_build_or_to_nothing_takes_the_newest_commit():
    pinned = _pinned()
    elsewhere = {PARAKEET.id: {**pinned[PARAKEET.id], "build": "someone/an-earlier-conversion"}}
    fewer = {PARAKEET.id: {**pinned[PARAKEET.id], "files": pinned[PARAKEET.id]["files"][:-1]}}

    for before in (elsewhere, fewer, {}, None):
        assert sync.facts_from(_later(), before)[0][PARAKEET.id]["revision"] == NEWER


def _hugging_face_now(revision: str) -> dict:
    """What Hugging Face would answer for the facts file as checked in, its
    build at ``revision``: every fact the same, so only the commit differs."""
    repos, organizations = {}, {}
    for row in FACTS.values():
        repos[row["upstream"]] = {
            "author": row["maker"], "sha": "f" * 40,
            "cardData": {"license": row["licence"], "language": list(row["languages"])},
        }
        repos[row["build"]] = {
            "sha": revision,
            "cardData": {"base_model": [row["upstream"]]},
            "siblings": [
                {"rfilename": "README.md", "size": 2_000},
                *({"rfilename": entry["name"], "size": entry["bytes"], "lfs": {"sha256": entry["sha256"]}} for entry in row["files"]),
            ],
        }
        organizations[row["maker"]] = {"fullname": row["maker_name"]}
    return {"repos": repos, "organizations": organizations, "files": {}}


def _check(monkeypatch, tmp_path, feeds: dict) -> tuple[int, Path]:
    source, issue = tmp_path / "feeds.json", tmp_path / "issue.md"
    source.write_text(json.dumps(feeds))
    monkeypatch.setattr(sys, "argv", [SCRIPT.name, "--check", "--source", str(source), "--report", str(issue)])
    return sync.main(), issue


def test_the_weekly_check_is_quiet_about_a_commit_that_changed_no_file(monkeypatch, tmp_path):
    """The whole run, on the file as checked in: no drift, no issue."""
    code, issue = _check(monkeypatch, tmp_path, _hugging_face_now(NEWER))
    assert code == 0 and not issue.exists()


def test_the_weekly_check_reports_a_changed_file_with_the_commit_it_moved_to(monkeypatch, tmp_path):
    feeds = _hugging_face_now(NEWER)
    first = next(iter(FACTS.values()))
    _sibling(feeds["repos"][first["build"]], first["files"][0]["name"])["lfs"]["sha256"] = "b" * 64

    code, issue = _check(monkeypatch, tmp_path, feeds)
    assert code == sync.shared.EXIT_DRIFT
    assert f"| revision | `{first['revision']}` | `{NEWER}` |" in issue.read_text()


def test_the_weekly_check_breaks_without_an_issue_on_a_file_with_no_hash(monkeypatch, tmp_path):
    """No report and a non-zero exit is what the workflow reads as a check
    that broke: the run goes red, and no issue says to sync."""
    feeds = _hugging_face_now(NEWER)
    first = next(iter(FACTS.values()))
    del _sibling(feeds["repos"][first["build"]], first["files"][-1]["name"])["lfs"]

    with pytest.raises(sync.shared.FeedBroken):
        _check(monkeypatch, tmp_path, feeds)
    assert not (tmp_path / "issue.md").exists()


def test_a_new_commit_reaches_the_issue_with_both_revisions_and_the_command():
    now, _ = sync.facts_from(_feeds())
    before = {**now, PARAKEET.id: {**now[PARAKEET.id], "revision": "b" * 40}}

    [change] = sync.shared.changes(before, now, sync.FEED)
    issue = sync.report([change], date(2027, 1, 4))
    assert f"| `{PARAKEET.id}` | revision | `{'b' * 40}` | `{REVISION}` |" in issue
    assert "On Hugging Face" in issue and f"`{sync.SYNC_COMMAND}`" in issue
    assert sync.report([], date(2027, 1, 4)) == ""


def test_saved_responses_read_the_same_from_a_folder_and_from_one_file(tmp_path):
    feeds = _feeds()
    bundle = tmp_path / "feeds.json"
    bundle.write_text(json.dumps({**feeds, "files": {name: content.decode() for name, content in feeds["files"].items()}}))
    folder = tmp_path / "saved"
    for repository, answer in feeds["repos"].items():
        path = folder / "repos" / f"{repository.replace('/', '__')}.json"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(answer))
    (folder / "organizations").mkdir()
    (folder / "organizations" / "nvidia.json").write_text(json.dumps(feeds["organizations"]["nvidia"]))
    vocabulary = folder / "files" / PARAKEET.build.replace("/", "__") / "vocab.txt"
    vocabulary.parent.mkdir(parents=True)
    vocabulary.write_bytes(VOCABULARY.encode())

    assert sync.facts_from(sync.load(str(folder))) == sync.facts_from(sync.load(str(bundle))) == sync.facts_from(feeds)


# --- what the page and the desktop app are served --------------------------------


def test_the_catalogue_serves_each_local_model_with_its_files():
    from routes.providers import models_catalogue

    catalogue = models_catalogue()
    json.dumps(catalogue)  # tuples and all, it reaches the page as JSON
    assert [local["id"] for local in catalogue["local_models"]] == list(FACTS)
    for local in catalogue["local_models"]:
        row = FACTS[local["id"]]
        assert set(local) == {
            "id", "job", "name", "maker", "maker_name", "licence", "open", "languages",
            "language_count", "bytes", "revision", "engine", "files",
        }
        assert (local["job"], local["name"], local["maker_name"], local["open"]) == (row["job"], row["name"], row["maker_name"], row["open"])
        assert local["language_count"] == len(local["languages"]) == len(row["languages"])
        assert local["files"] == [dict(entry) for entry in row["files"]]
        assert all(set(entry) == {"name", "url", "bytes", "sha256"} for entry in local["files"])


def test_a_speaker_is_open_when_its_model_is_one_run_locally_under_an_open_licence():
    """The licence of a hosted speaker's model is in no catalogue; the one
    read from the maker's repository for the same model is, so that is the
    only thing ``open`` is ever said on."""
    from routes.providers import models_catalogue

    open_upstreams = {row["upstream"] for row in FACTS.values() if row["open"]}
    speakers = models_catalogue()["speech_models"]
    assert {row["id"] for row in speakers if row["open"]} == open_upstreams & {speaker.model for speaker in speech.SPEAKERS}
    assert any(row["open"] for row in speakers) and not all(row["open"] for row in speakers)
