"""A transcript runs on whichever key the person has (issue #599).

The editor asked for an OpenRouter key and nothing else, and looked for it only
on the computer: somebody with a Gemini key saved to their account was told
they had none. What is pinned here is that any provider whose speech model
times each word and keeps the fillers will do, wherever its key is kept, and
that each is asked in a way that keeps them.
"""

from __future__ import annotations

import base64
import json

import httpx
import pytest

import config
import routes.editor as editor_routes
from agents.engines import ProviderKey, ProviderKeyRequired
from agents.models import Provider
from models.auth import User
from service import speech
from service.auth import get_user_provider_keys
from tests.conftest import make_sqlite_engine
from tests.test_editor import client
from sqlmodel import Session

MP3 = b"ID3 five minutes of somebody talking"
BODY = {"mp3": base64.b64encode(MP3).decode()}
SAID = [{"text": "So", "start": 0.1, "end": 0.3}, {"text": "um,", "start": 0.5, "end": 0.8}]

# What each provider answers, and what Duct must have asked for to get the fillers and the times.
ANSWERS = {
    "openrouter.ai": {"text": "So um,", "words": [{"word": " So", "start": 0.1, "end": 0.3}, {"word": "um,", "start": 0.5, "end": 0.8}]},
    "generativelanguage.googleapis.com": {"steps": [
        {"type": "thought"},
        {"type": "model_output", "content": [{"type": "text", "text": "So um,", "annotations": [
            {"type": "word_info", "text": "So", "start_offset": "0.100s", "end_offset": "0.300s"},
            {"type": "citation", "text": "elsewhere"},
            {"type": "word_info", "text": "um,", "start_offset": "0.500s", "end_offset": "0.800s"},
        ]}]},
    ]},
    "api.x.ai": {"text": "So um,", "words": [{"text": "So", "start": 0.1, "end": 0.3}, {"text": "um,", "start": 0.5, "end": 0.8}]},
}


@pytest.fixture
def vendor(monkeypatch):
    """Every provider at once, behind one transport; ``status`` makes them refuse."""

    class Vendor:
        requests: list[httpx.Request] = []
        status = 200

        def __call__(self, request: httpx.Request) -> httpx.Response:
            self.requests.append(request)
            return httpx.Response(self.status, json=ANSWERS[request.url.host] if self.status == 200 else {"error": "their words"})

    vendor = Vendor()
    vendor.requests = []
    monkeypatch.setattr(speech, "_transport", httpx.MockTransport(vendor))
    return vendor


@pytest.fixture
def person(monkeypatch):
    """A signed-in API whose person has these keys: on this computer, and saved to the account."""
    # The hosted rule, whatever keys the machine running the tests has.
    monkeypatch.setattr(config, "allow_server_provider_keys", lambda: False)
    with Session(make_sqlite_engine()) as db:
        user = User(email="maya@example.com", name="Maya")
        db.add(user)
        db.commit()
        db.refresh(user)

        def with_keys(here: dict | None = None, saved: dict | None = None):
            api = client(db, user)
            api.app.dependency_overrides[get_user_provider_keys] = lambda: here or {}
            monkeypatch.setattr(editor_routes, "stored_keys_for", lambda _id: saved or {})
            return api

        yield with_keys


@pytest.mark.parametrize("provider,label,host", [
    (Provider.OPENROUTER, "OpenRouter", "openrouter.ai"),
    (Provider.GOOGLE_GENAI, "Google Gemini", "generativelanguage.googleapis.com"),
    (Provider.XAI, "xAI", "api.x.ai"),
])
@pytest.mark.parametrize("kept", ["here", "saved"])
def test_one_key_is_enough_whichever_it_is_and_wherever_it_is_kept(person, vendor, provider, label, host, kept):
    api = person(**{kept: {provider: "the-key"}})
    assert api.get("/api/editor/speech").json()["label"] == label
    res = api.post("/api/editor/speech", json=BODY)
    assert res.status_code == 200, res.text
    assert res.json()["words"] == SAID
    (request,) = vendor.requests
    assert request.url.host == host
    assert "the-key" in (request.headers.get("authorization") or request.headers["x-goog-api-key"])
    assert "the-key" not in str(request.url)


def test_each_provider_is_asked_to_keep_the_fillers_and_time_the_words(person, vendor):
    person({Provider.GOOGLE_GENAI: "g"}).post("/api/editor/speech", json=BODY)
    person({Provider.XAI: "x"}).post("/api/editor/speech", json=BODY)
    person({Provider.OPENROUTER: "o"}).post("/api/editor/speech", json=BODY)
    gemini, xai, openrouter = vendor.requests
    asked = json.loads(gemini.content)
    assert asked["generation_config"]["transcription_config"]["mode"] == {"type": "verbatim", "timestamp_granularities": ["word"]}
    assert asked["store"] is False, "Google keeps an interaction unless told not to"
    form = xai.content
    assert b'name="filler_words"\r\n\r\ntrue' in form
    assert form.index(b'name="file"') > form.index(b'name="filler_words"'), "xAI ignores a field after the file"
    assert json.loads(openrouter.content)["timestamp_granularities"] == ["word"]


def test_a_persons_own_key_comes_before_one_the_instance_lends(monkeypatch):
    def resolve(provider, user_keys, *, stored_keys):
        if provider in user_keys:
            return ProviderKey("mine", provider, "user")
        if provider is Provider.OPENROUTER:
            return ProviderKey("lent", provider, "env")
        raise ProviderKeyRequired(provider)

    monkeypatch.setattr(speech, "resolve_provider_key", resolve)
    speaker, key = speech.choose({Provider.XAI: "mine"}, {})
    assert (speaker.label, key) == ("xAI", "mine")
    speaker, key = speech.choose({}, {})
    assert (speaker.label, key) == ("OpenRouter", "lent")


GEMINI, XAI = (speaker.model for speaker in speech.SPEAKERS[1:])


def _saved_pick(monkeypatch, model: str) -> None:
    """Stand in for the person's row on user_model_settings."""
    from service.model_settings import ModelSettings

    monkeypatch.setattr(editor_routes, "get_model_settings", lambda _uid: ModelSettings(tiers={}, speech_model=model))


def test_the_saved_pick_transcribes_when_a_key_of_theirs_can_run_it(person, vendor, monkeypatch):
    """OpenRouter leads ``SPEAKERS``, so somebody who wants xAI's model gets it
    only if the pick outranks the order: on the card and on the call."""
    _saved_pick(monkeypatch, XAI)
    api = person({Provider.OPENROUTER: "o"}, saved={Provider.XAI: "x"})
    assert api.get("/api/editor/speech").json()["provider"] == Provider.XAI.value
    assert api.post("/api/editor/speech", json=BODY).json()["model"] == XAI
    (request,) = vendor.requests
    assert request.url.host == "api.x.ai"


def test_a_pick_with_no_key_of_theirs_falls_through_to_the_usual_order(person, vendor, monkeypatch):
    """The setting travels with the person and the keys do not: a pick this
    computer cannot pay for is a transcript on the next key, not a refusal."""
    _saved_pick(monkeypatch, GEMINI)
    api = person({Provider.OPENROUTER: "o", Provider.XAI: "x"})
    assert api.get("/api/editor/speech").json()["label"] == "OpenRouter"
    assert api.post("/api/editor/speech", json=BODY).status_code == 200
    assert vendor.requests[0].url.host == "openrouter.ai"


def test_a_pick_no_speaker_runs_is_ignored(person, vendor, monkeypatch):
    """A model dropped since it was saved, or an id that was never a speech
    model: stored as sent (``service/model_settings.py`` validates nothing)
    and read as no pick."""
    assert speech.speaker_of("whisper-1") is None and speech.speaker_of("") is None
    _saved_pick(monkeypatch, "whisper-1")
    assert person({Provider.XAI: "x"}).get("/api/editor/speech").json()["label"] == "xAI"


def test_a_pick_the_instance_would_lend_does_not_jump_the_persons_own_key(monkeypatch):
    """The pick is for the person's own keys. A picked speaker only the
    instance has a key for is no further forward than it was unpicked."""
    def resolve(provider, user_keys, *, stored_keys):
        if provider in user_keys:
            return ProviderKey("mine", provider, "user")
        if provider is Provider.OPENROUTER:
            return ProviderKey("lent", provider, "env")
        raise ProviderKeyRequired(provider)

    monkeypatch.setattr(speech, "resolve_provider_key", resolve)
    lent_pick = speech.SPEAKERS[0].model
    speaker, key = speech.choose({Provider.XAI: "mine"}, {}, preferred=lent_pick)
    assert (speaker.label, key) == ("xAI", "mine")
    # Nobody's own key at all: the lent one, as before there was a pick.
    speaker, key = speech.choose({}, {}, preferred=XAI)
    assert (speaker.label, key) == ("OpenRouter", "lent")
    # Two keys of their own: the pick, not the order.
    speaker, _ = speech.choose({Provider.GOOGLE_GENAI: "mine", Provider.XAI: "mine"}, {}, preferred=XAI)
    assert speaker.model == XAI


def test_a_person_with_no_such_key_is_told_which_would_do(person, vendor):
    api = person({Provider.ANTHROPIC: "sk-ant-api03-x"})
    ready = api.get("/api/editor/speech").json()
    assert ready["provider"] is None and ready["works_with"] == ["OpenRouter", "Google Gemini", "xAI"]
    assert api.post("/api/editor/speech", json=BODY).json()["detail"]["reason"] == "no_key"
    assert vendor.requests == []


@pytest.mark.parametrize("status,reason", [(401, "bad_key"), (403, "bad_key"), (402, "no_credit"), (429, "rate_limited"), (500, "speech_failed")])
def test_a_refusal_is_a_reason_and_never_the_providers_words(person, vendor, status, reason):
    vendor.status = status
    res = person({Provider.GOOGLE_GENAI: "g"}).post("/api/editor/speech", json=BODY)
    assert res.status_code == 502 and res.json()["detail"]["reason"] == reason
    assert "their words" not in res.text


def test_a_provider_out_of_reach_and_audio_that_is_not(person, vendor, monkeypatch):
    def down(_request):
        raise httpx.ConnectError("no route")

    api = person({Provider.XAI: "x"})
    assert api.post("/api/editor/speech", json={"mp3": "not base64!"}).status_code == 422
    monkeypatch.setattr(speech, "_transport", httpx.MockTransport(down))
    assert api.post("/api/editor/speech", json=BODY).json()["detail"]["reason"] == "offline"


def test_a_stranger_transcribes_nothing():
    with Session(make_sqlite_engine()) as db:
        api = client(db)
        assert api.post("/api/editor/speech", json=BODY).status_code in (401, 403)


def test_what_it_will_cost_is_said_before_it_is_spent(person, vendor):
    """Both steps, per minute of recording. Unknown is None and never zero: a
    page that cannot say shows no figure at all."""
    both = person({Provider.OPENROUTER: "o"}).get("/api/editor/speech").json()["usd_per_minute"]
    assert both["transcribe"] == pytest.approx(0.09 / 60)
    # Well under a cent a minute of cutting on any priced model, and not nothing.
    assert 0 < both["cuts"] < 0.05
    cannot_listen = person({Provider.ANTHROPIC: "sk-ant-api03-x"}).get("/api/editor/speech").json()["usd_per_minute"]
    assert cannot_listen["transcribe"] is None and cannot_listen["cuts"] > 0
    assert person().get("/api/editor/speech").json()["usd_per_minute"] == {"transcribe": None, "cuts": None}


def test_it_says_whether_the_cuts_can_be_marked_apart_from_what_they_cost(person, vendor):
    # A computer that makes its own transcripts needs no key, so "no price"
    # must not be the only sign that the step after the transcript cannot run.
    assert person().get("/api/editor/speech").json()["cuts_ready"] is False
    assert person({Provider.ANTHROPIC: "sk-ant-api03-x"}).get("/api/editor/speech").json()["cuts_ready"] is True
    assert person({Provider.OPENROUTER: "o"}).get("/api/editor/speech").json()["cuts_ready"] is True
    assert vendor.requests == []
