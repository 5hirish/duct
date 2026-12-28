"""What `/providers/status` tells the Your AI page beyond the tiles.

The page shows five things Duct does and, for each, where it runs or the one
step that sets it up. Three of those answers already existed (the tier
preview, ``images``, ``videos``). These hold the two that did not, and the
list of what each provider's key adds, to the rules the runs themselves keep:
a transcript runs on the person's own key before a lent one
(``service/speech.choose``), and a run nobody starts spends a saved key before
one an open app lends, and never a ChatGPT plan (``routes/schedule_jobs.py``).
"""
from __future__ import annotations

import itertools

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

import routes.providers as providers
import service.auth as auth_service
import service.provider_keys as provider_keys
from agents.engines import ProviderKey, ProviderKeyRequired
from agents.models import IMAGE_PROVIDER_ORDER, VIDEO_PROVIDER_ORDER, Provider
from models.auth import User
from service import speech

NONE = {"provider": None, "model": None, "source": "none"}


def test_a_key_adds_what_the_runs_can_spend_it_on():
    """Read from the tables each call resolves against, so the page's "what
    this key adds" cannot name a job the provider has no model for."""
    for provider in Provider:
        can = providers._can(provider)
        assert (providers.CAN_DRAW in can) == (provider in IMAGE_PROVIDER_ORDER)
        assert (providers.CAN_FILM in can) == (provider in VIDEO_PROVIDER_ORDER)
        assert (providers.CAN_TRANSCRIBE in can) == any(s.provider is provider for s in speech.SPEAKERS)
    # The two a person on a ChatGPT plan most often asks about.
    assert providers.CAN_TRANSCRIBE not in providers._can(Provider.ANTHROPIC)
    assert providers.CAN_TRANSCRIBE not in providers._can(Provider.OPENAI)


def test_a_transcript_runs_on_the_first_speaker_with_a_key():
    best, second = speech.SPEAKERS[0], speech.SPEAKERS[1]
    status = providers._speech_status({best.provider.value: "user", second.provider.value: "stored"})
    assert status == {"provider": best.provider.value, "model": best.model, "source": "user"}


def test_the_persons_own_key_transcribes_before_one_the_instance_lends():
    """`speech.choose`'s rule: a self-hosted instance's key is the fallback,
    whatever the order of the two providers."""
    best, second = speech.SPEAKERS[0], speech.SPEAKERS[1]
    status = providers._speech_status({best.provider.value: "env", second.provider.value: "stored"})
    assert status["provider"] == second.provider.value
    assert providers._speech_status({best.provider.value: "env"})["source"] == "env"


def test_no_speaker_key_means_no_transcript():
    assert providers._speech_status({"openai": "user", "anthropic": "stored"}) == NONE


def test_the_saved_transcript_pick_is_the_lit_card_when_a_key_of_theirs_runs_it():
    """The card the page lights is the one a run spends, so the status takes
    the pick by ``speech.choose``'s rule and no other."""
    best, _, last = speech.SPEAKERS
    sources = {best.provider.value: "user", last.provider.value: "stored"}
    assert providers._speech_status(sources)["model"] == best.model
    assert providers._speech_status(sources, last.model) == {
        "provider": last.provider.value, "model": last.model, "source": "stored",
    }


def test_a_transcript_pick_that_cannot_run_names_what_will():
    """No key for it, a key only the instance lends, or an id no speaker
    runs: each reads as no pick, never as a model that will not answer."""
    best, second, last = speech.SPEAKERS
    assert providers._speech_status({best.provider.value: "user"}, last.model)["model"] == best.model
    lent_pick = {best.provider.value: "env", second.provider.value: "stored"}
    assert providers._speech_status(lent_pick, best.model)["model"] == second.model
    assert providers._speech_status({best.provider.value: "env"}, last.model)["source"] == "env"
    assert providers._speech_status({last.provider.value: "user"}, "whisper-1")["model"] == last.model


def test_the_card_the_page_lights_is_the_speaker_a_run_spends_for_every_set_of_keys(monkeypatch):
    """The page's answer and the run's, side by side: every way each speaker's
    key can be held (none, sent by their app, saved, lent by the instance)
    with every saved pick, an id no speaker runs included."""
    held: dict[Provider, str] = {}

    def resolve(provider, _user_keys, *, stored_keys):
        source = held[provider]
        if source == speech.NO_KEY:
            raise ProviderKeyRequired(provider)
        return ProviderKey(f"{provider.value}-key", provider, source)

    monkeypatch.setattr(speech, "resolve_provider_key", resolve)
    picks = ("", "whisper-1", *(speaker.model for speaker in speech.SPEAKERS))
    ways = (speech.NO_KEY, *speech.OWN_KEY_SOURCES, "env")
    compared = 0
    for sources in itertools.product(ways, repeat=len(speech.SPEAKERS)):
        held.clear()
        held.update({speaker.provider: source for speaker, source in zip(speech.SPEAKERS, sources)})
        shown = {provider.value: source for provider, source in held.items()}
        for pick in picks:
            status = providers._speech_status(shown, pick)
            run = speech.choose({}, {}, preferred=pick)
            if run is None:
                assert status == NONE, (sources, pick)
            else:
                speaker, key = run
                assert status == {
                    "provider": speaker.provider.value, "model": speaker.model, "source": held[speaker.provider],
                }, (sources, pick)
                assert key == f"{speaker.provider.value}-key"
            compared += 1
    assert compared == len(ways) ** len(speech.SPEAKERS) * len(picks)


@pytest.fixture
def no_ollama(monkeypatch):
    monkeypatch.setattr(providers, "ollama_ready", lambda: False)


def test_a_saved_key_runs_scheduled_work_with_no_app_open(no_ollama):
    status = providers._scheduled_status({"google_genai": "stored"}, {})
    assert (status["provider"], status["source"], status["while_open"]) == ("google_genai", "stored", False)


def test_a_key_only_this_app_holds_runs_scheduled_work_while_it_is_open(no_ollama):
    """A desktop keychain key, or a web key kept for the session: lent, so the
    page must not promise a run on a closed laptop."""
    status = providers._scheduled_status({"google_genai": "user"}, {})
    assert (status["provider"], status["source"], status["while_open"]) == ("google_genai", "user", True)


def test_a_saved_key_is_preferred_to_a_lent_one(no_ollama):
    status = providers._scheduled_status({"anthropic": "user", "google_genai": "stored"}, {})
    assert (status["provider"], status["while_open"]) == ("google_genai", False)


def test_nothing_to_spend_means_scheduled_work_is_not_set_up(no_ollama):
    assert providers._scheduled_status({"openai": "none"}, {}) == {**NONE, "while_open": False}


@pytest.fixture
def client(monkeypatch, no_ollama):
    app = FastAPI()
    app.include_router(providers.router)
    app.dependency_overrides[auth_service.get_current_user_optional] = lambda: User(email="v@example.com")
    app.dependency_overrides[providers.db_session] = lambda: None
    monkeypatch.setattr(provider_keys, "stored_provider_keys", lambda _db, _uid: {})
    monkeypatch.setattr(providers, "has_stored_provider_keys", lambda _db, _uid: set())
    monkeypatch.setattr(providers, "allow_server_provider_keys", lambda: False)
    return TestClient(app, raise_server_exceptions=False)


def test_the_status_carries_every_answer_the_page_draws(client):
    body = client.get("/providers/status", headers={"X-Provider-Gemini": "AIza-mine"}).json()
    gemini = next(row for row in body["providers"] if row["id"] == "google_genai")
    assert gemini["can"] == [providers.CAN_WRITE, providers.CAN_DRAW, providers.CAN_FILM, providers.CAN_TRANSCRIBE]
    assert gemini["media"] == "user"
    assert body["speech"]["provider"] == "google_genai"
    assert (body["scheduled"]["provider"], body["scheduled"]["while_open"]) == ("google_genai", True)


def test_the_status_reads_the_saved_transcript_pick(client, monkeypatch):
    from service.model_settings import ModelSettings

    xai = speech.SPEAKERS[2]
    monkeypatch.setattr(providers, "get_model_settings", lambda _uid: ModelSettings(tiers={}, speech_model=xai.model))
    headers = {"X-Provider-Gemini": "AIza-mine", "X-Provider-xAI": "xai-mine"}
    assert client.get("/providers/status", headers=headers).json()["speech"] == {
        "provider": xai.provider.value, "model": xai.model, "source": "user",
    }


def test_a_header_key_beside_a_saved_one_still_counts_as_saved(client, monkeypatch):
    """The tile reads `user` because a header key outranks a saved one. A run
    nobody starts has no header, and the saved key is what it spends."""
    monkeypatch.setattr(providers, "has_stored_provider_keys", lambda _db, _uid: {Provider.GOOGLE_GENAI})
    body = client.get("/providers/status", headers={"X-Provider-Gemini": "AIza-mine"}).json()
    assert (body["scheduled"]["source"], body["scheduled"]["while_open"]) == ("stored", False)


def test_a_chatgpt_plan_alone_sets_up_neither(client, monkeypatch):
    """The page's headline case: chat works on the plan, and the plan can
    neither transcribe nor run with the app closed."""
    monkeypatch.setattr(providers, "is_usable_credential", lambda provider, value: bool(value))
    monkeypatch.setattr(providers, "is_plan_credential", lambda provider, value: provider is Provider.OPENAI)
    monkeypatch.setattr(providers, "plan_type_of", lambda _value: "go")
    body = client.get("/providers/status", headers={"X-Provider-OpenAI": "plan-token"}).json()
    openai = next(row for row in body["providers"] if row["id"] == "openai")
    assert openai["source"] == "subscription"
    # Connected, and still no way to make a picture: the Pictures view offers
    # this account "Add a key", never a radio.
    assert openai["media"] == "none"
    assert body["speech"] == NONE
    assert body["scheduled"] == {**NONE, "while_open": False}
