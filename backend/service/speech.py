"""A recording's words, each with its time, on whichever key the person has.

Editor Studio cuts on words, so a transcript is only useful here when it does
two things most speech models do not: keep the "um"s, and say when every word
starts and ends. ``SPEAKERS`` is the providers Duct offers whose speech model
does both, best first. Claude takes no audio, and OpenAI times words only on
``whisper-1``, which is deprecated and leaves the fillers out, so neither is
listed: a recording transcribed there would come back with nothing to cut.

The person's computer sends one piece of the voice at a time (an MP3 of at most
five minutes, made by the render helper), and the piece goes straight on to the
provider. It is held in memory for that one call: not stored, not logged. It
comes this way, rather than from the computer to the provider, because a key
saved to a Duct account is never handed back to a page, and the same key
already runs every chat.
"""

from __future__ import annotations

import base64
from collections.abc import Awaitable, Callable, Mapping
from dataclasses import dataclass

import httpx

from agents.engines import ProviderKeyRequired, resolve_provider_key
from agents.models import Provider

# A five-minute piece takes ten to thirty seconds; a provider that has not
# answered in three minutes is not going to.
_TIMEOUT = httpx.Timeout(180.0, connect=15.0)
#: Replaced in tests; None is the network.
_transport: httpx.AsyncBaseTransport | None = None


class SpeechError(RuntimeError):
    """A piece that was not transcribed. ``code`` is one the page has words
    for (``JobCode`` in app/src/lib/editorShell.js). The provider's own text is
    not carried: it is a stranger's, and the person needs to know which of a
    few things to fix."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


@dataclass(frozen=True)
class Word:
    text: str
    start: float
    end: float


@dataclass(frozen=True)
class Speaker:
    """One provider's way of writing down what is said."""

    provider: Provider
    label: str
    model: str
    #: List price of an hour of audio, read off the provider's pricing page on
    #: 2026-12-10. It feeds the "about" figure a person sees before they start
    #: and nothing else, so a stale one is a wrong estimate, never a wrong call.
    usd_per_hour: float
    transcribe: Callable[[httpx.AsyncClient, str, str, bytes], Awaitable[list[Word]]]


def _refused(status: int) -> SpeechError:
    if status in (401, 403):
        return SpeechError("bad_key")
    if status == 402:
        return SpeechError("no_credit")
    if status == 429:
        return SpeechError("rate_limited")
    return SpeechError("speech_failed")


def _json(response: httpx.Response) -> dict:
    if response.status_code >= 400:
        raise _refused(response.status_code)
    try:
        body = response.json()
    except ValueError as exc:
        raise SpeechError("speech_failed") from exc
    return body if isinstance(body, dict) else {}


def _seconds(value: object) -> float | None:
    """``1.25`` or Google's ``"1.250s"``."""
    try:
        return float(str(value).removesuffix("s"))
    except ValueError:
        return None


def _words(found: list[tuple[object, object, object]]) -> list[Word]:
    words = []
    for text, start, end in found:
        spoken, begins, ends = str(text or "").strip(), _seconds(start), _seconds(end)
        if spoken and begins is not None and ends is not None and ends >= begins >= 0:
            words.append(Word(spoken, begins, ends))
    return words


async def _openrouter(http: httpx.AsyncClient, key: str, model: str, mp3: bytes) -> list[Word]:
    """https://openrouter.ai/docs/guides/overview/multimodal/stt"""
    body = _json(await http.post(
        "https://openrouter.ai/api/v1/audio/transcriptions",
        headers={"Authorization": f"Bearer {key}"},
        json={
            "model": model,
            "input_audio": {"data": base64.b64encode(mp3).decode(), "format": "mp3"},
            "response_format": "verbose_json",
            "timestamp_granularities": ["word"],
        },
    ))
    return _words([(w.get("word") or w.get("text"), w.get("start"), w.get("end")) for w in body.get("words") or []])


async def _gemini(http: httpx.AsyncClient, key: str, model: str, mp3: bytes) -> list[Word]:
    """https://ai.google.dev/gemini-api/docs/transcribe. ``verbatim`` keeps the
    fillers, and ``store`` is off because Google keeps an interaction by default."""
    body = _json(await http.post(
        "https://generativelanguage.googleapis.com/v1beta/interactions",
        headers={"x-goog-api-key": key},
        json={
            "model": model,
            "store": False,
            "input": [{"type": "audio", "data": base64.b64encode(mp3).decode(), "mime_type": "audio/mp3"}],
            "generation_config": {
                "transcription_config": {"mode": {"type": "verbatim", "timestamp_granularities": ["word"]}},
            },
        },
    ))
    notes = [
        note
        for step in body.get("steps") or []
        for content in step.get("content") or []
        for note in content.get("annotations") or []
        if note.get("type") == "word_info"
    ]
    return _words([(n.get("text"), n.get("start_offset"), n.get("end_offset")) for n in notes])


async def _xai(http: httpx.AsyncClient, key: str, model: str, mp3: bytes) -> list[Word]:
    """https://docs.x.ai/developers/model-capabilities/audio/speech-to-text.
    Fillers are dropped unless asked for, and the file must be the last field."""
    body = _json(await http.post(
        "https://api.x.ai/v1/stt",
        headers={"Authorization": f"Bearer {key}"},
        data={"model": model, "filler_words": "true"},
        files={"file": ("voice.mp3", mp3, "audio/mpeg")},
    ))
    return _words([(w.get("text"), w.get("start"), w.get("end")) for w in body.get("words") or []])


# Best first. Parakeet leads because it is the one measured on real recordings
# (11 models, September 2026: the only one that kept the fillers); Gemini and
# xAI document both behaviours and have not been through that comparison.
# OpenRouter's price is the dearer of the two hosts it may pick.
SPEAKERS: tuple[Speaker, ...] = (
    Speaker(Provider.OPENROUTER, "OpenRouter", "nvidia/parakeet-tdt-0.6b-v3", 0.09, _openrouter),
    Speaker(Provider.GOOGLE_GENAI, "Google Gemini", "gemini-transcribe-1", 0.19, _gemini),
    Speaker(Provider.XAI, "xAI", "grok-voice-transcribe-2.0", 0.10, _xai),
)


def choose(user_keys: Mapping[Provider, str], stored_keys: Mapping[Provider, str]) -> tuple[Speaker, str] | None:
    """The speaker to use and the key to use it on, or None when this person
    has a key for none of them. Their own key comes before one this instance
    lends (a self-hosted Duct), whatever the order of the two providers."""
    lent = None
    for speaker in SPEAKERS:
        try:
            found = resolve_provider_key(speaker.provider, user_keys, stored_keys=stored_keys)
        except ProviderKeyRequired:
            continue
        if found.source in ("user", "stored"):
            return speaker, found.key
        lent = lent or (speaker, found.key)
    return lent


async def transcribe(speaker: Speaker, key: str, mp3: bytes) -> list[Word]:
    """One piece's words, timed from the start of the piece. Empty when nobody
    speaks in it. Raises ``SpeechError``."""
    try:
        async with httpx.AsyncClient(timeout=_TIMEOUT, transport=_transport) as http:
            return await speaker.transcribe(http, key, speaker.model, mp3)
    except httpx.HTTPError as exc:
        raise SpeechError("offline") from exc
