"""Gemini Omni on the Gemini API: start an interaction, poll it, decode the clip.

Omni replaced Veo on the Gemini API (every Veo id shut down 2026-10-22,
issue #492) and is a different API, not a new model id on the old one.
``POST /v1beta/interactions`` with ``background: true`` answers at once with
an id and ``status: in_progress``; ``GET /v1beta/interactions/{id}`` reports
``completed`` with the clip in the ``model_output`` step. Checked live on
2026-12-05: a 3 s 360p clip took about 12 s, an 8 s 720p clip from two frames
about 27 s.

What the request carries, and how it differs from Veo's:

* **Frames are inputs**, not config: one image is image-to-video, two are a
  first and a last frame, in that order, with ``task: image_to_video``.
* **Length, shape and size** ride in ``response_format`` (``"8s"``,
  ``"9:16"``, ``"720p"``); ``service/videos/caps.py`` has already fitted them.
* **No negative prompt field.** Google's guidance is to write it into the
  prompt, so it goes on the end as "Avoid: …".
* **Sound is always generated**; there is no flag to send.

The bill is the interaction's own ``usage``: video output tokens, thought
tokens and input tokens, priced from ``VIDEO_TOKEN_PRICE``, so the cost a
clip records is what Google charged rather than a per-second estimate.

Raw httpx rather than the ``google-genai`` SDK, as in
``service/openrouter/videos.py``: an injectable ``transport`` lets the
offline suite assert on the request that would have gone over the wire.

**Every clip is fetched by URI.** Google returns a clip inline only up to
4 MB, and size does not follow length: a 3 s 720p clip measured 2.7 MB, so a
15 s or 1080p one would come back without its bytes after it was billed. With
``delivery: "uri"`` the step carries a Files API download link instead; the
file is polled until ``ACTIVE``, then downloaded with the same key. An inline
clip is still read, in case Google sends one anyway. The key is only ever sent
to the API's own host.
"""

from __future__ import annotations

import asyncio
import base64
import binascii
import logging
import re
from collections.abc import Awaitable, Callable
from typing import Any
from urllib.parse import urlsplit

import httpx

from agents.models import VIDEO_TOKEN_PRICE, VideoModel
from service.videos.client import VideoAPIError, VideoErrorCode
from service.videos.schema import GeneratedVideo, GenerateVideoRequest, VideoFrame

logger = logging.getLogger(__name__)

GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta"
POLL_SECONDS = 5.0
# Measured clips finish in under a minute; ten leaves room for a busy hour.
DEADLINE_SECONDS = 600.0
_REQUEST_TIMEOUT_SECONDS = 120.0

_IN_PROGRESS = "in_progress"
_DONE = "completed"
_FILE_ACTIVE = "ACTIVE"
_FILE_FAILED = "FAILED"
_FILE_NAME = re.compile(r"/files/([A-Za-z0-9_-]+)")

_SAFETY_WORDS = ("safety", "responsible ai", "violat", "policy", "blocked", "filtered", "sensitive", "prohibited")


class GeminiOmniError(VideoAPIError):
    label = "Gemini Omni"


def _code_for(status: int | None, message: str) -> VideoErrorCode:
    text = (message or "").lower()
    if any(word in text for word in _SAFETY_WORDS):
        return VideoErrorCode.SAFETY
    if status in (401, 403):
        return VideoErrorCode.AUTH
    if status == 402:
        return VideoErrorCode.BILLING
    if status is not None and 400 <= status < 500 and status != 429:
        return VideoErrorCode.INVALID
    return VideoErrorCode.PROVIDER


def _message(payload: Any, fallback: str) -> str:
    if isinstance(payload, dict):
        error = payload.get("error")
        if isinstance(error, dict):
            return str(error.get("message") or fallback)
        if error:
            return str(error)
    return fallback


def _image(frame: VideoFrame) -> dict[str, str]:
    return {
        "type": "image",
        "data": base64.b64encode(frame.data).decode("ascii"),
        "mime_type": frame.mime_type,
    }


def cost_usd(model: VideoModel, usage: Any) -> float | None:
    """What an interaction cost, from its ``usage``, or None when unpriced."""
    price = VIDEO_TOKEN_PRICE.get(model)
    if price is None or not isinstance(usage, dict):
        return None

    def tokens(key: str) -> int:
        value = usage.get(key)
        return int(value) if isinstance(value, (int, float)) else 0

    video = sum(
        int(row.get("tokens") or 0)
        for row in usage.get("output_tokens_by_modality") or []
        if isinstance(row, dict) and row.get("modality") == "video"
    )
    text = max(0, tokens("total_output_tokens") - video) + tokens("total_thought_tokens")
    total = (
        tokens("total_input_tokens") * price.input
        + video * price.video_output
        + text * price.text_output
    )
    return round(total / 1_000_000, 4)


def _video_part(interaction: dict[str, Any]) -> dict[str, Any] | None:
    """The first video in the interaction's output: inline ``data`` or a ``uri``."""
    for step in interaction.get("steps") or []:
        if not isinstance(step, dict) or step.get("type") != "model_output":
            continue
        for part in step.get("content") or []:
            if isinstance(part, dict) and part.get("type") == "video" and (part.get("data") or part.get("uri")):
                return part
    return None


def _inline(part: dict[str, Any]) -> bytes | None:
    try:
        return base64.b64decode(part["data"])
    except (binascii.Error, ValueError, TypeError):
        return None


class GeminiOmniClient:
    """One instance per clip. ``transport`` and ``sleep`` exist for tests."""

    def __init__(
        self,
        api_key: str,
        *,
        base_url: str = GEMINI_BASE_URL,
        transport: httpx.AsyncBaseTransport | None = None,
        poll_seconds: float = POLL_SECONDS,
        deadline_seconds: float = DEADLINE_SECONDS,
        sleep: Callable[[float], Awaitable[None]] = asyncio.sleep,
    ) -> None:
        if not api_key:
            raise ValueError("GeminiOmniClient: api_key is required")
        self._client = httpx.AsyncClient(
            base_url=base_url,
            headers={"x-goog-api-key": api_key},
            timeout=_REQUEST_TIMEOUT_SECONDS,
            transport=transport,
        )
        self._poll_seconds = poll_seconds
        self._deadline_seconds = deadline_seconds
        self._sleep = sleep

    @staticmethod
    def body(
        request: GenerateVideoRequest,
        *,
        first_frame: VideoFrame | None = None,
        last_frame: VideoFrame | None = None,
    ) -> dict[str, Any]:
        """The create body. Public so a test can read it without a transport."""
        prompt = request.prompt
        if request.negative_prompt:
            prompt = f"{prompt.rstrip()}\n\nAvoid: {request.negative_prompt.strip()}"
        frames = [_image(frame) for frame in (first_frame, last_frame) if frame is not None]
        body: dict[str, Any] = {
            "model": request.model.value,
            "input": [*frames, {"type": "text", "text": prompt}] if frames else prompt,
            "response_format": {
                "type": "video",
                "duration": f"{request.duration_seconds}s",
                "aspect_ratio": request.aspect_ratio.value,
                "resolution": request.resolution.value,
                "delivery": "uri",
            },
            "background": True,
        }
        if frames:
            # Without it Omni may treat a frame as a loose reference rather
            # than the shot the clip opens (and ends) on.
            body["generation_config"] = {"video_config": {"task": "image_to_video"}}
        return body

    async def generate_video(
        self,
        request: GenerateVideoRequest,
        *,
        first_frame: VideoFrame | None = None,
        last_frame: VideoFrame | None = None,
    ) -> GeneratedVideo:
        model = request.model.value
        try:
            interaction = await self._json("POST", "/interactions", model, json=self.body(
                request, first_frame=first_frame, last_frame=last_frame,
            ))
            interaction_id = str(interaction.get("id") or "")
            if not interaction_id:
                raise GeminiOmniError("the create answered with no interaction id", model=model)

            waited = 0.0
            while str(interaction.get("status") or "") == _IN_PROGRESS:
                waited = await self._wait(waited, f"interaction {interaction_id}", model)
                interaction = await self._json("GET", f"/interactions/{interaction_id}", model)

            status = str(interaction.get("status") or "")
            if status != _DONE:
                message = _message(interaction, f"the interaction ended {status or 'without a status'}")
                raise GeminiOmniError(message, model=model, code=_code_for(None, message))

            part = _video_part(interaction)
            if part is None:
                raise GeminiOmniError("the interaction completed with no video in its output", model=model)
            data = _inline(part) if part.get("data") else await self._download(str(part["uri"]), waited, model)
            if not data:
                raise GeminiOmniError("the clip could not be read", model=model)
        finally:
            await self._client.aclose()

        mime = str(part.get("mime_type") or "video/mp4")
        return GeneratedVideo(
            data=data,
            mime_type=mime if mime.startswith("video/") else "video/mp4",
            cost_usd=cost_usd(request.model, interaction.get("usage")),
        )

    async def _wait(self, waited: float, what: str, model: str) -> float:
        """Sleep one poll, or raise TIMEOUT once the whole clip is past its deadline."""
        if waited >= self._deadline_seconds:
            raise GeminiOmniError(
                f"no clip after {int(waited)} s ({what})", model=model, code=VideoErrorCode.TIMEOUT,
            )
        await self._sleep(self._poll_seconds)
        return waited + self._poll_seconds

    async def _download(self, uri: str, waited: float, model: str) -> bytes:
        """Wait for the clip's file to be ``ACTIVE``, then fetch its bytes."""
        if urlsplit(uri).netloc != self._client.base_url.netloc.decode():
            # The client sends the user's key on every request: never to a
            # host that is not the API's own.
            raise GeminiOmniError(f"the clip's link points off the Gemini API ({urlsplit(uri).netloc})", model=model)
        match = _FILE_NAME.search(urlsplit(uri).path)
        if match is None:
            raise GeminiOmniError(f"the clip's link names no file ({uri})", model=model)
        name = match.group(1)
        while True:
            state = str((await self._json("GET", f"/files/{name}", model)).get("state") or "")
            if state == _FILE_ACTIVE:
                break
            if state == _FILE_FAILED:
                raise GeminiOmniError(f"Google could not prepare the clip's file ({name})", model=model)
            waited = await self._wait(waited, f"file {name}", model)
        try:
            resp = await self._client.get(uri, follow_redirects=True)
        except httpx.HTTPError as exc:
            raise GeminiOmniError(str(exc), model=model) from exc
        if resp.status_code >= 400:
            raise GeminiOmniError(
                f"the clip's download failed ({resp.status_code})", model=model,
                code=_code_for(resp.status_code, ""), http_status=resp.status_code,
            )
        return resp.content

    async def _json(self, method: str, path: str, model: str, **kwargs: Any) -> dict[str, Any]:
        try:
            resp = await self._client.request(method, path, **kwargs)
        except httpx.HTTPError as exc:
            raise GeminiOmniError(str(exc), model=model) from exc
        try:
            payload = resp.json()
        except ValueError:
            payload = {}
        if resp.status_code >= 400:
            message = _message(payload, resp.text[:500])
            raise GeminiOmniError(
                message, model=model, code=_code_for(resp.status_code, message),
                http_status=resp.status_code,
            )
        return payload if isinstance(payload, dict) else {}
