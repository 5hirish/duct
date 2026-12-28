"""The generated picture, video and transcript facts, held offline.

``agents/media_facts.py`` is written by ``scripts/sync_media_facts.py`` from
OpenRouter's public catalogues, and ``/models/catalogue`` serves it to the
Your AI page. The weekly workflow compares the file with the live feeds;
these tests hold what needs no network: the file is the sync's own output
and covers the catalogue, each fact is read by the rule the script states,
and the page gets the facts under the keys it reads.
"""

from __future__ import annotations

import importlib.util
import json
import sys
from datetime import date
from pathlib import Path

import pytest

from agents.media_facts import IMAGE_FACTS, SPEECH_FACTS, VIDEO_FACTS
from agents.models import ImageModel, VideoModel
from service import speech

SCRIPT = Path(__file__).resolve().parent.parent / "scripts" / "sync_media_facts.py"
spec = importlib.util.spec_from_file_location("sync_media_facts", SCRIPT)
sync = importlib.util.module_from_spec(spec)
sys.modules["sync_media_facts"] = sync
spec.loader.exec_module(sync)

GROK = ImageModel.GROK_IMAGINE_IMAGE_2.value
FLUX = ImageModel.OR_FLUX_2_PRO.value
LITE = ImageModel.GEMINI_3_1_FLASH_LITE_IMAGE.value
FLARE = ImageModel.GPT_IMAGE_2_5_FLARE.value
OLD_GPT = ImageModel.GPT_IMAGE_2.value
RECRAFT = ImageModel.OR_RECRAFT_V4_VECTOR.value
SEEDREAM = ImageModel.OR_SEEDREAM_5_PRO.value
OMNI = VideoModel.GEMINI_OMNI_1_2_FLASH.value
SEEDANCE = VideoModel.OR_SEEDANCE_2_0_MINI.value
PARAKEET = "nvidia/parakeet-tdt-0.6b-v3"


def _picture(slug: str, name: str, *, sizes=(), references=(0, 4), formats=(), backgrounds=()) -> dict:
    parameters: dict = {"aspect_ratio": {"type": "enum", "values": ["1:1", "16:9"]}}
    for key, values in (("resolution", sizes), ("output_format", formats), ("background", backgrounds)):
        if values:
            parameters[key] = {"type": "enum", "values": list(values)}
    if references:
        parameters["input_references"] = {"type": "range", "min": references[0], "max": references[1]}
    return {"id": slug, "name": name, "supported_parameters": parameters}


def _host(slug: str, *lines: tuple) -> dict:
    """One host and what it bills: ``(billable, unit, USD)`` each."""
    return {"provider_slug": slug, "pricing": [{"billable": b, "unit": u, "cost_usd": usd} for b, u, usd in lines]}


# The feeds' shapes, cut down to one model for each way a fact is read.
FEEDS = {
    "images": {"data": [
        _picture("x-ai/grok-imagine-image-2.0", "xAI: Grok Imagine Image 2.0", sizes=("1K", "2K"), references=(0, 5)),
        _picture("black-forest-labs/flux.2-pro", "Black Forest Labs: FLUX.2 Pro", references=(0, 8), formats=("png", "jpeg")),
        _picture("google/gemini-3.1-flash-lite-image", "Google: Nano Banana 2 Lite (Gemini 3.1 Flash Lite Image)", sizes=("1K",)),
        _picture("openai/gpt-image-2.5-flare", "OpenAI: GPT Image 2.5 Flare", backgrounds=("auto", "transparent", "opaque")),
        _picture("openai/gpt-image-2", "OpenAI: GPT Image 2", backgrounds=("auto", "opaque")),
        _picture("recraft/recraft-v4-styles-vector", "Recraft: Recraft V4 Styles Vector", references=(1, 10), formats=("svg",)),
        _picture("bytedance-seed/seedream-5-0-pro", "ByteDance Seed: Seedream 5.0 Pro", references=()),
    ]},
    "image_endpoints": {
        # Its own host charges by quality and size; a reseller undercuts it.
        "x-ai/grok-imagine-image-2.0": [
            _host("bargain-host", ("output_image", "image", 0.01)),
            _host("xai", ("input_image", "image", 0.01), ("output_image", "image", 0.06),
                  ("output_image", "image", 0.04), ("output_image", "image", 0.08)),
        ],
        "black-forest-labs/flux.2-pro": [_host("black-forest-labs", ("output_image", "megapixel", 0.03))],
        "google/gemini-3.1-flash-lite-image": [
            _host("google-vertex/global", ("output_image", "token", 3e-05)),
            _host("google-ai-studio", ("output_image", "token", 3e-05)),
        ],
        "openai/gpt-image-2.5-flare": [_host("openai", ("input_text", "token", 5e-06), ("output_image", "token", 3e-05))],
        "openai/gpt-image-2": [_host("openai", ("output_image", "token", 3e-05))],
        "recraft/recraft-v4-styles-vector": [
            _host("recraft", ("output_image", "image", 0.05), ("input_reference", "request", 0.005)),
        ],
        # Its maker hosts nothing here: two resellers, and the cheaper is read.
        "bytedance-seed/seedream-5-0-pro": [
            _host("host-a", ("output_image", "image", 0.07)),
            _host("host-b", ("output_image", "image", 0.05), ("input_reference", "request", 0.002)),
        ],
    },
    "videos": {"data": [
        {"id": "google/gemini-omni-1.2-flash", "name": "Google: Gemini Omni 1.2 Flash",
         "pricing_skus": {"duration_seconds_with_audio": "0.104256", "duration_seconds_with_audio_720p": "0.069504"}},
        {"id": "bytedance/seedance-2.0-mini", "name": "ByteDance: Seedance 2.0 Mini",
         "pricing_skus": {"video_tokens": "0.0000035", "video_tokens_with_video_input": "0.0000021"}},
    ]},
    "transcripts": {"data": [{"id": PARAKEET, "name": "NVIDIA: Parakeet TDT 0.6B v3"}]},
    # OpenRouter's chat catalogue speaks first on open weights, where it lists the model.
    "models": {"data": [
        {"id": "black-forest-labs/flux.2-pro", "is_open_weight": True},
        {"id": "google/gemini-omni-1.2-flash", "is_open_weight": False},
    ]},
    "models_dev": {
        "openai": {"models": {"gpt-image-2": {"status": "deprecated", "open_weights": False}}},
        "google": {"models": {"gemini-omni-1.2-flash": {"open_weights": True}}},
        "openrouter": {"models": {"bytedance/seedance-2.0-mini": {"status": "deprecated", "open_weights": True}}},
    },
}


def _tables() -> dict[str, dict[str, dict]]:
    return {sync.IMAGES: IMAGE_FACTS, sync.VIDEOS: VIDEO_FACTS, sync.SPEECH: SPEECH_FACTS}


def test_the_facts_file_is_exactly_what_the_sync_writes():
    """Byte for byte, as ``test_model_facts.py`` holds its file: a row typed
    into the generated file, or a change to the generator that was never run,
    fails here."""
    assert sync.FACTS_FILE.read_text() == sync.render(_tables()), f"run `{sync.SYNC_COMMAND}`"


def test_the_facts_file_holds_every_picture_and_video_model_and_nothing_else():
    """The page shows a model's facts from its row, so a model added without a
    sync would be listed with nothing said about it, and a row left behind is
    drift the weekly check reports a week late."""
    assert set(IMAGE_FACTS) == {model.value for model in ImageModel}, f"run `{sync.SYNC_COMMAND}`"
    assert set(VIDEO_FACTS) == {model.value for model in VideoModel}, f"run `{sync.SYNC_COMMAND}`"
    assert set(SPEECH_FACTS) <= {speaker.model for speaker in speech.SPEAKERS}


def test_the_sync_reads_the_speakers_the_code_runs():
    """It reads ``service/speech.py`` as source, to run without the backend
    installed; this is what keeps that reading true."""
    assert sync.speaker_models() == tuple(speaker.model for speaker in speech.SPEAKERS)


def test_a_name_loses_its_vendor_and_its_second_name():
    assert sync.display_name("Google: Nano Banana 2 Lite (Gemini 3.1 Flash Lite Image)") == "Nano Banana 2 Lite"
    assert sync.display_name("ByteDance Seed: Seedream 5.0 Pro") == "Seedream 5.0 Pro"
    assert sync.display_name("FLUX.2 Pro") == "FLUX.2 Pro"


def test_a_picture_price_is_the_makers_own_host_in_the_feeds_unit():
    images = sync.facts_from(FEEDS)[0][sync.IMAGES]

    # By the picture, and the range is one host's: the reseller's $0.01 is not the low end.
    assert images[GROK]["price"] == {"unit": "image", "usd": 0.04, "usd_max": 0.08, "reference_usd": None}
    assert images[FLUX]["price"] == {"unit": "megapixel", "usd": 0.03, "usd_max": None, "reference_usd": None}
    # Two hosts of the maker's at one rate: one figure, no range.
    assert images[LITE]["price"] == {"unit": "token", "usd": 3e-05, "usd_max": None, "reference_usd": None}
    # No host of the maker's: the cheapest, and its optional reference is not priced.
    assert images[SEEDREAM]["price"] == {"unit": "image", "usd": 0.05, "usd_max": None, "reference_usd": None}


def test_a_model_billed_by_the_token_gets_no_price_per_picture():
    """The rule the page is built on: no feed states how many tokens a
    picture is, so nothing here turns a token rate into one."""
    images = sync.facts_from(FEEDS)[0][sync.IMAGES]

    for model in (LITE, FLARE, OLD_GPT):
        assert images[model]["price"]["unit"] == "token" and images[model]["price"]["usd"] < 0.001


def test_a_reference_is_priced_only_when_the_model_cannot_run_without_one():
    images = sync.facts_from(FEEDS)[0][sync.IMAGES]

    recraft = images[RECRAFT]
    assert (recraft["references_min"], recraft["references_max"]) == (1, 10)
    assert recraft["price"] == {"unit": "image", "usd": 0.05, "usd_max": None, "reference_usd": 0.005}
    assert (images[GROK]["references_min"], images[GROK]["references_max"]) == (0, 5)
    # A model that takes none says so with None, not with a zero.
    assert (images[SEEDREAM]["references_min"], images[SEEDREAM]["references_max"]) == (None, None)


def test_sizes_vectors_and_transparency_are_read_from_the_parameters():
    images = sync.facts_from(FEEDS)[0][sync.IMAGES]

    assert images[GROK]["sizes"] == ("1K", "2K") and images[FLUX]["sizes"] == ()
    # SVG and nothing else: a model that can also answer PNG is not a vector model.
    assert images[RECRAFT]["vector"] is True and images[FLUX]["vector"] is False
    assert images[FLARE]["transparent"] is True and images[OLD_GPT]["transparent"] is False
    assert images[LITE]["name"] == "Nano Banana 2 Lite"


def test_retired_and_open_come_from_the_entry_that_speaks_for_the_model():
    tables, _ = sync.facts_from(FEEDS)
    images, videos = tables[sync.IMAGES], tables[sync.VIDEOS]

    # Its maker's entry on models.dev says deprecated.
    assert images[OLD_GPT]["retired"] is True and images[FLARE]["retired"] is False
    # Reached through OpenRouter, so OpenRouter retiring its route counts too.
    assert videos[SEEDANCE]["retired"] is True
    # OpenRouter's own catalogue first; models.dev where it is silent; else closed.
    assert images[FLUX]["open"] is True
    assert videos[OMNI]["open"] is False and videos[SEEDANCE]["open"] is True
    assert images[GROK]["open"] is False


def test_a_video_model_has_its_unit_and_a_speaker_its_name():
    tables, _ = sync.facts_from(FEEDS)

    assert tables[sync.VIDEOS][OMNI] == {
        "listed": "openrouter:google/gemini-omni-1.2-flash", "name": "Gemini Omni 1.2 Flash",
        "price_unit": "second", "retired": False, "open": False,
    }
    assert tables[sync.VIDEOS][SEEDANCE]["price_unit"] == "token"
    assert tables[sync.SPEECH] == {PARAKEET: {"listed": f"openrouter:{PARAKEET}", "name": "Parakeet TDT 0.6B v3"}}


def test_a_model_the_feed_does_not_list_is_a_warning_and_has_no_row():
    """A newer model can reach Duct before the catalogue has it, and a
    speaker's id is never matched to a differently named model there."""
    tables, unlisted = sync.facts_from(FEEDS)

    said = "\n".join(unlisted)
    missing = [model.value for model in ImageModel if model.value not in tables[sync.IMAGES]]
    assert missing and all(f"{model}: not in OpenRouter's picture catalogue" in said for model in missing)
    assert VideoModel.OR_SEEDANCE_2_5.value not in tables[sync.VIDEOS]
    assert "gemini-transcribe-1: not in OpenRouter's transcript catalogue (google/gemini-transcribe-1)" in said
    # Feeds that answer nothing at all: every model is reported, none invented.
    nothing, all_unlisted = sync.facts_from({})
    assert nothing == {sync.IMAGES: {}, sync.VIDEOS: {}, sync.SPEECH: {}}
    assert len(all_unlisted) == len(ImageModel) + len(VideoModel) + len(speech.SPEAKERS)


def test_a_feed_that_lists_no_model_is_broken_whichever_way_it_came_to():
    """An outage that answers 200 with an empty list, a list under another
    name, and rows whose id was renamed all read the same: no rows."""
    assert sync.empty_feeds(FEEDS) == []
    for name in sync.CATALOGUES:
        url = sync.FEEDS[name]
        for answer in ({"data": []}, {}, {"models": FEEDS[name]["data"]}, {"data": [{"slug": row["id"]} for row in FEEDS[name]["data"]]}):
            assert sync.empty_feeds({**FEEDS, name: answer}) == [f"{url} lists no model"], (name, answer)
    for answer in ({}, [], {"openai": {"models": {}}}, {"error": "try later"}):
        assert sync.empty_feeds({**FEEDS, sync.MODELS_DEV: answer}) == [f"{sync.FEEDS[sync.MODELS_DEV]} lists no model"], answer
    assert len(sync.empty_feeds({})) == len(sync.FEEDS)


@pytest.mark.parametrize("flags", [("--check",), ()], ids=["the weekly check", "a sync"])
def test_a_broken_feed_stops_the_run_with_no_issue_and_the_facts_file_as_it_was(monkeypatch, tmp_path, flags):
    """Reported as drift, the issue would say to run the sync, and the sync
    would write empty tables: the page would lose every picture model's facts.
    No report and a non-zero exit is what the workflow keeps red."""
    source, issue, facts_file = tmp_path / "feeds.json", tmp_path / "issue.md", tmp_path / "media_facts.py"
    source.write_text(json.dumps({**FEEDS, "images": {"data": []}}))
    facts_file.write_text(sync.FACTS_FILE.read_text())
    monkeypatch.setattr(sync, "FACTS_FILE", facts_file)
    report = ["--report", str(issue)] if flags else []
    monkeypatch.setattr(sys, "argv", [SCRIPT.name, *flags, "--source", str(source), *report])

    with pytest.raises(sync.shared.FeedBroken) as broken:
        sync.main()
    assert broken.value.problems == [f"{sync.FEEDS['images']} lists no model"]
    assert isinstance(broken.value.code, str), "a message: Python prints it and exits 1"
    assert not issue.exists() and facts_file.read_text() == sync.render(
        {sync.IMAGES: IMAGE_FACTS, sync.VIDEOS: VIDEO_FACTS, sync.SPEECH: SPEECH_FACTS}
    )


def test_a_changed_fact_reaches_the_issue_with_both_figures_and_the_command():
    now, _ = sync.facts_from(FEEDS)
    before = {**now, sync.IMAGES: {**now[sync.IMAGES], GROK: {**now[sync.IMAGES][GROK], "sizes": ("1K",)}}}

    [change] = sync.changes(before, now)
    assert change.line() == (
        f"{GROK}: sizes ('1K',) here, ('1K', '2K') on OpenRouter (openrouter:x-ai/grok-imagine-image-2.0)"
    )
    issue = sync.report([change], date(2027, 1, 4))
    assert f"| `{GROK}` | sizes | `('1K',)` | `('1K', '2K')` |" in issue and f"`{sync.SYNC_COMMAND}`" in issue
    # Empty, not a heading over nothing: that is how the workflow reads "nothing to do".
    assert sync.changes(now, now) == [] and sync.report([], date(2027, 1, 4)) == ""


def test_saved_responses_read_the_same_from_a_folder_and_from_one_file(tmp_path):
    """``--source`` takes either, and the endpoints answer arrives bare or
    wrapped in ``data``."""
    bundle = tmp_path / "feeds.json"
    bundle.write_text(json.dumps(FEEDS))
    folder = tmp_path / "saved"
    (folder / sync.ENDPOINTS).mkdir(parents=True)
    for name in sync.FEEDS:
        (folder / f"{name}.json").write_text(json.dumps(FEEDS[name]))
    for index, (slug, hosts) in enumerate(FEEDS[sync.ENDPOINTS].items()):
        answer = {"id": slug, "endpoints": hosts}
        (folder / sync.ENDPOINTS / f"{slug.replace('/', '__')}.json").write_text(json.dumps({"data": answer} if index % 2 else answer))

    assert sync.facts_from(sync.load(str(folder))) == sync.facts_from(sync.load(str(bundle))) == sync.facts_from(FEEDS)


# --- what the page is served ---------------------------------------------------


def test_the_catalogue_serves_each_picture_model_with_its_facts():
    from routes.providers import models_catalogue

    catalogue = models_catalogue()
    json.dumps(catalogue)  # every fact reaches the page as JSON
    rows = {row["id"]: row for row in catalogue["image_models"]}
    for model in ImageModel:
        row, facts = rows[model.value], IMAGE_FACTS[model.value]
        # The name a person reads is the feed's, not one typed beside the enum.
        assert row["label"] == row["name"] == facts["name"]
        assert row["sizes"] == list(facts["sizes"])
        assert (row["transparent"], row["vector"], row["open"], row["retired"], row["price"]) == (
            facts["transparent"], facts["vector"], facts["open"], facts["retired"], facts["price"],
        )
    recraft, lite = rows[RECRAFT], rows[LITE]
    assert recraft["references"] == {"min": 1, "max": 10} and recraft["vector"] is True
    assert set(recraft["price"]) == {"unit", "usd", "usd_max", "reference_usd"}
    assert lite["price"]["unit"] == "token"


def test_the_catalogue_serves_video_and_speech_models_with_theirs():
    from routes.providers import models_catalogue

    catalogue = models_catalogue()
    for row in catalogue["video_models"]:
        facts = VIDEO_FACTS[row["id"]]
        assert (row["name"], row["label"], row["open"], row["retired"], row["price_unit"]) == (
            facts["name"], facts["name"], facts["open"], facts["retired"], facts["price_unit"],
        )
    speakers = catalogue["speech_models"]
    assert [row["id"] for row in speakers] == [speaker.model for speaker in speech.SPEAKERS]
    assert all(set(row) == {"id", "provider", "label", "name", "usd_per_hour", "measured", "open"} for row in speakers)
    by_id = {row["id"]: row for row in speakers}
    # Named by the feed where it lists the model, by its own id read aloud
    # otherwise: a model's name, never the name of the account it runs on.
    assert by_id[PARAKEET]["name"] == SPEECH_FACTS[PARAKEET]["name"]
    assert by_id["gemini-transcribe-1"]["name"] == "Gemini Transcribe 1"
    assert by_id["grok-voice-transcribe-2.0"]["name"] == "Grok Voice Transcribe 2.0"
    assert all(row["name"] != row["label"] for row in speakers)
    # The one Duct measured on real recordings, and no other.
    assert [row["id"] for row in speakers if row["measured"]] == [PARAKEET]


def test_a_model_no_feed_names_is_named_by_its_id_read_aloud():
    """Computed, not typed: the vendor in front goes, each word is
    capitalised, and a version is left exactly as the id writes it."""
    from routes.providers import _id_read_aloud

    assert _id_read_aloud("gemini-transcribe-1") == "Gemini Transcribe 1"
    assert _id_read_aloud("grok-voice-transcribe-2.0") == "Grok Voice Transcribe 2.0"
    assert _id_read_aloud("nvidia/parakeet-tdt-0.6b-v3") == "Parakeet Tdt 0.6b v3"


def test_a_run_and_the_catalogue_call_a_picture_or_video_model_the_same_name():
    """One name per model: the label a run's events carry is the feed's name
    the page lists, so no name typed beside the enum can drift from it."""
    from agents.models import MODEL_LABELS, model_label

    for model_id, facts in (*IMAGE_FACTS.items(), *VIDEO_FACTS.items()):
        assert MODEL_LABELS[model_id] == facts["name"]
    assert model_label(ImageModel.GROK_IMAGINE_IMAGE_2) == IMAGE_FACTS[GROK]["name"]


def test_a_model_no_feed_lists_is_served_with_nothing_said_about_it():
    """Unknown is None, never False: "not transparent" is a claim too."""
    from routes.providers import _image_facts, _listed_label, _video_facts

    assert _image_facts("a-model-nobody-lists") == {
        "name": None, "sizes": [], "references": None, "transparent": None,
        "vector": None, "price": None, "open": None, "retired": None,
    }
    assert _video_facts("a-model-nobody-lists") == {"name": None, "open": None, "retired": None, "price_unit": None}
    assert _listed_label("a-model-nobody-lists", IMAGE_FACTS) == "a-model-nobody-lists"
