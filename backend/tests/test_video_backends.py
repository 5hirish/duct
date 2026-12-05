"""The video seam: the model table, the fit to each model, and both backends.

Offline throughout except the two ``live`` tests at the end. Both clients are
driven through ``httpx.MockTransport``, so each test asserts on the request
that would have gone over the wire.
"""

from __future__ import annotations

import asyncio
import base64
import json
import os
import httpx
import pytest

from agents.models import (
    DEFAULT_VIDEO_MODELS,
    MODEL_LABELS,
    VIDEO_PROVIDER_ORDER,
    VIDEO_TOKEN_PRICE,
    Modality,
    Provider,
    VideoModel,
    model_emits,
    provider_of,
    video_model_for,
)
from service.videos import (
    VIDEO_CAPS,
    GenerateVideoRequest,
    VideoAPIError,
    VideoAspectRatio,
    VideoErrorCode,
    VideoFrame,
    VideoResolution,
    fit_request,
    video_client_for,
)

CLIP = b"\x00\x00\x00\x18ftypmp42" + b"\x00" * 64
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32


def _request(model=VideoModel.GEMINI_OMNI_1_2_FLASH, **kw) -> GenerateVideoRequest:
    return GenerateVideoRequest(prompt="a kettle boils, slow push-in", model=model, **kw)


async def _no_sleep(_seconds: float) -> None:
    return None


# --- the table ---------------------------------------------------------------


def test_every_video_model_has_a_provider_a_caps_row_and_a_name():
    for model in VideoModel:
        assert provider_of(model) in VIDEO_PROVIDER_ORDER, model
        assert model in VIDEO_CAPS, model
        assert MODEL_LABELS.get(model.value), model
        assert model_emits(model, Modality.VIDEO), model
    assert set(DEFAULT_VIDEO_MODELS) == set(VIDEO_PROVIDER_ORDER)


def test_every_gemini_video_model_is_priced_and_seedance_is_not_guessed():
    """Seedance's price is the one OpenRouter reports for each job; a table row
    would be an estimate standing in for an exact figure."""
    for model in VideoModel:
        assert (model in VIDEO_TOKEN_PRICE) == (provider_of(model) is Provider.GOOGLE_GENAI), model


def test_a_model_the_key_cannot_reach_becomes_that_keys_default():
    assert video_model_for(Provider.GOOGLE_GENAI, VideoModel.OR_SEEDANCE_2_5) is VideoModel.GEMINI_OMNI_1_2_FLASH
    assert video_model_for(Provider.OPENROUTER, VideoModel.OR_SEEDANCE_2_5) is VideoModel.OR_SEEDANCE_2_5
    assert video_model_for(Provider.OPENROUTER) is VideoModel.OR_SEEDANCE_2_0_MINI


@pytest.mark.parametrize("retired", ["veo-3.1-lite-generate-preview", "veo-3.1-generate-preview"])
def test_a_saved_veo_pick_lands_on_omni(retired):
    """Google shut every Veo id down on 2026-10-22 (#492): a pick that still
    names one is "a clip", not an error."""
    from agents.engines import preferred_video_model

    assert video_model_for(Provider.GOOGLE_GENAI, retired) is VideoModel.GEMINI_OMNI_1_2_FLASH
    assert preferred_video_model(retired) is None


def test_only_the_two_video_providers_have_a_backend():
    with pytest.raises(ValueError):
        video_client_for(Provider.ANTHROPIC, "sk-ant")


# --- fitting a request to a model ----------------------------------------------


def test_a_request_the_model_serves_is_sent_as_it_is():
    request = _request(duration_seconds=6)
    assert fit_request(request) == (request, [])


@pytest.mark.parametrize(
    ("asked", "model", "made"),
    [(20, VideoModel.GEMINI_OMNI_1_2_FLASH, 15), (2, VideoModel.GEMINI_OMNI_1_2_FLASH, 3),
     (20, VideoModel.OR_SEEDANCE_2_0_MINI, 15), (30, VideoModel.OR_SEEDANCE_2_5, 30)],
)
def test_a_length_is_fitted_to_the_nearest_the_model_makes(asked, model, made):
    fitted, notes = fit_request(_request(model, duration_seconds=asked))
    assert fitted.duration_seconds == made
    assert (notes == []) == (asked == made)


def test_omni_keeps_the_orientation_it_was_asked_for():
    portrait, _ = fit_request(_request(aspect_ratio=VideoAspectRatio.SQUARE_1_1))
    landscape, _ = fit_request(_request(aspect_ratio=VideoAspectRatio.LANDSCAPE_4_3))
    assert portrait.aspect_ratio is VideoAspectRatio.PORTRAIT_9_16
    assert landscape.aspect_ratio is VideoAspectRatio.LANDSCAPE_16_9


def test_omni_makes_1080p_at_any_length_and_480p_is_raised_to_720p():
    kept, notes = fit_request(_request(duration_seconds=6, resolution=VideoResolution.P1080))
    assert kept.resolution is VideoResolution.P1080 and notes == []
    raised, notes = fit_request(_request(resolution=VideoResolution.P480))
    assert raised.resolution is VideoResolution.P720 and notes


def test_a_first_to_last_frame_omni_clip_is_at_most_ten_seconds():
    fitted, notes = fit_request(_request(duration_seconds=15), has_last_frame=True)
    assert fitted.duration_seconds == 10 and notes
    kept, notes = fit_request(_request(duration_seconds=8), has_last_frame=True)
    assert kept.duration_seconds == 8 and notes == []


def test_seedance_stops_at_720p_and_takes_no_negative_prompt():
    fitted, notes = fit_request(_request(
        VideoModel.OR_SEEDANCE_2_0_MINI, resolution=VideoResolution.P1080, negative_prompt="text",
    ))
    assert fitted.resolution is VideoResolution.P720
    assert fitted.negative_prompt is None
    assert len(notes) == 2


# --- the Gemini Omni client ----------------------------------------------------


def _usage(video=46_336, thought=617, inputs=2_230) -> dict:
    """The usage block a completed interaction carried on 2026-12-05."""
    return {
        "total_input_tokens": inputs,
        "total_output_tokens": video,
        "output_tokens_by_modality": [{"modality": "video", "tokens": video}],
        "total_thought_tokens": thought,
    }


_CLIP_URI = "https://generativelanguage.googleapis.com/v1beta/files/clip123:download?alt=media"


class _Omni:
    """A fake of POST /interactions → GET /interactions/{id}, then the clip's
    file: GET /files/{name} until ACTIVE → GET its download link. ``video``
    is the output part, a URI by default as ``delivery: "uri"`` asks."""

    def __init__(self, statuses=("in_progress", "completed"), *, create_status=200,
                 create_body=None, final=None, error=None, video=None,
                 file_states=("PROCESSING", "ACTIVE"), download_status=200):
        self.requests: list[httpx.Request] = []
        self._statuses = list(statuses)
        self._create_status = create_status
        self._create_body = create_body
        self._final = final
        self._error = error
        self._video = video or {"type": "video", "mime_type": "video/mp4", "uri": _CLIP_URI}
        self._file_states = list(file_states)
        self._download_status = download_status

    def _interaction(self, status: str) -> dict:
        body: dict = {"id": "v1_abc", "status": status, "object": "interaction"}
        if status == "completed":
            body.update(self._final if self._final is not None else {
                "usage": _usage(),
                "steps": [
                    {"type": "user_input", "content": [{"type": "text", "text": "…"}]},
                    {"type": "thought", "content": [{"type": "thought", "text": "…"}]},
                    {"type": "model_output", "content": [self._video]},
                ],
            })
        elif self._error is not None:
            body["error"] = self._error
        return body

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        if request.method == "POST":
            if self._create_status >= 400:
                return httpx.Response(self._create_status, json=self._create_body or {})
            return httpx.Response(200, json=self._create_body or self._interaction("in_progress"))
        if request.url.path.endswith(":download"):
            return httpx.Response(self._download_status, content=CLIP, headers={"content-type": "video/mp4"})
        if "/files/" in request.url.path:
            state = self._file_states.pop(0) if self._file_states else "ACTIVE"
            return httpx.Response(200, json={"name": "files/clip123", "state": state})
        status = self._statuses.pop(0) if self._statuses else "completed"
        return httpx.Response(200, json=self._interaction(status))

    @property
    def created(self) -> dict:
        return json.loads(self.requests[0].content)


def _omni(fake, **kw):
    from service.google.gemini.omni import GeminiOmniClient

    return GeminiOmniClient("gm-test", transport=httpx.MockTransport(fake), sleep=_no_sleep, **kw)


def test_omni_creates_a_background_interaction_polls_it_and_prices_its_tokens():
    fake = _Omni()
    clip = asyncio.run(_omni(fake).generate_video(_request(duration_seconds=6)))

    assert clip.data == CLIP and clip.mime_type == "video/mp4"
    # 2,230 in at $1.50, 46,336 video at $12, 617 thought at $9 per million.
    assert clip.cost_usd == 0.5649
    assert [(r.method, r.url.path) for r in fake.requests] == [
        ("POST", "/v1beta/interactions"),
        ("GET", "/v1beta/interactions/v1_abc"),
        ("GET", "/v1beta/interactions/v1_abc"),
        ("GET", "/v1beta/files/clip123"),
        ("GET", "/v1beta/files/clip123"),
        ("GET", "/v1beta/files/clip123:download"),
    ]
    assert all(r.headers["x-goog-api-key"] == "gm-test" for r in fake.requests)
    body = fake.created
    assert body["model"] == "gemini-omni-1.2-flash" and body["background"] is True
    assert body["input"] == "a kettle boils, slow push-in"
    # Always by URI: a clip's size does not follow its length, and an inline
    # clip over 4 MB comes back without its bytes.
    assert body["response_format"] == {
        "type": "video", "duration": "6s", "aspect_ratio": "9:16", "resolution": "720p", "delivery": "uri",
    }
    assert "generation_config" not in body


def test_omni_sends_a_first_and_last_frame_as_images_ahead_of_the_prompt():
    from service.google.gemini.omni import GeminiOmniClient

    body = GeminiOmniClient.body(
        _request(negative_prompt="text, warped hands"),
        first_frame=VideoFrame(PNG, "image/png"),
        last_frame=VideoFrame(b"last", "image/jpeg"),
    )
    first, last, prompt = body["input"]
    assert (first["type"], first["mime_type"], base64.b64decode(first["data"])) == ("image", "image/png", PNG)
    assert (last["mime_type"], base64.b64decode(last["data"])) == ("image/jpeg", b"last")
    # Omni has no negative-prompt field; Google's advice is to say it in the prompt.
    assert prompt == {"type": "text", "text": "a kettle boils, slow push-in\n\nAvoid: text, warped hands"}
    assert body["generation_config"] == {"video_config": {"task": "image_to_video"}}


def test_a_refused_omni_interaction_is_a_safety_error_with_the_reason():
    fake = _Omni(statuses=("failed",), error={"message": "The prompt was blocked by our safety filters."})
    with pytest.raises(VideoAPIError) as excinfo:
        asyncio.run(_omni(fake).generate_video(_request()))
    assert excinfo.value.code is VideoErrorCode.SAFETY
    assert "safety filters" in excinfo.value.detail


def test_an_inline_clip_is_still_read():
    fake = _Omni(video={"type": "video", "mime_type": "video/mp4", "data": base64.b64encode(CLIP).decode()})
    clip = asyncio.run(_omni(fake).generate_video(_request()))
    assert clip.data == CLIP
    assert not any("/files/" in r.url.path for r in fake.requests)


def test_a_completed_interaction_without_a_video_says_why():
    fake = _Omni(final={"usage": _usage(), "steps": [{"type": "model_output", "content": []}]})
    with pytest.raises(VideoAPIError) as excinfo:
        asyncio.run(_omni(fake).generate_video(_request()))
    assert excinfo.value.code is VideoErrorCode.PROVIDER and "no video" in excinfo.value.detail


def test_the_key_never_follows_a_clip_link_off_the_gemini_api():
    fake = _Omni(video={"type": "video", "mime_type": "video/mp4", "uri": "https://elsewhere.example/clip.mp4"})
    with pytest.raises(VideoAPIError) as excinfo:
        asyncio.run(_omni(fake).generate_video(_request()))
    assert "off the Gemini API" in excinfo.value.detail
    assert not any(r.url.host == "elsewhere.example" for r in fake.requests)


def test_a_clip_file_that_fails_or_will_not_download_is_an_error():
    with pytest.raises(VideoAPIError) as excinfo:
        asyncio.run(_omni(_Omni(file_states=("FAILED",))).generate_video(_request()))
    assert "could not prepare" in excinfo.value.detail
    with pytest.raises(VideoAPIError) as excinfo:
        asyncio.run(_omni(_Omni(download_status=403)).generate_video(_request()))
    assert excinfo.value.code is VideoErrorCode.AUTH and excinfo.value.http_status == 403


def test_a_clip_file_that_never_turns_active_times_out():
    fake = _Omni(statuses=("completed",), file_states=["PROCESSING"] * 100)
    with pytest.raises(VideoAPIError) as excinfo:
        asyncio.run(_omni(fake, poll_seconds=10, deadline_seconds=30).generate_video(_request()))
    assert excinfo.value.code is VideoErrorCode.TIMEOUT and "file clip123" in excinfo.value.detail


def test_an_omni_clip_that_never_finishes_times_out():
    fake = _Omni(statuses=["in_progress"] * 100)
    with pytest.raises(VideoAPIError) as excinfo:
        asyncio.run(_omni(fake, poll_seconds=10, deadline_seconds=30).generate_video(_request()))
    assert excinfo.value.code is VideoErrorCode.TIMEOUT
    assert sum(1 for r in fake.requests if r.method == "GET") == 3


@pytest.mark.parametrize(
    ("status", "code"),
    [(400, VideoErrorCode.INVALID), (403, VideoErrorCode.AUTH), (429, VideoErrorCode.PROVIDER)],
)
def test_an_omni_create_failure_is_classified(status, code):
    fake = _Omni(create_status=status, create_body={"error": {"message": "nope"}})
    with pytest.raises(VideoAPIError) as excinfo:
        asyncio.run(_omni(fake).generate_video(_request()))
    assert excinfo.value.code is code and excinfo.value.http_status == status
    assert len(fake.requests) == 1


# --- the OpenRouter client ----------------------------------------------------


class _OpenRouter:
    """A fake of POST /videos → GET /videos/{id} → GET /videos/{id}/content."""

    def __init__(self, statuses=("in_progress", "completed"), *, submit_status=200,
                 submit_body=None, final=None, failure=""):
        self.requests: list[httpx.Request] = []
        self._failure = failure
        self._statuses = list(statuses)
        self._submit_status = submit_status
        self._submit_body = submit_body
        self._final = final or {"usage": {"cost": 0.3024, "is_byok": False}}

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        path = request.url.path
        if request.method == "POST":
            return httpx.Response(
                self._submit_status,
                json=self._submit_body or {"id": "job-1", "polling_url": "x", "status": "pending"},
            )
        if path.endswith("/content"):
            return httpx.Response(200, content=CLIP, headers={"content-type": "video/mp4"})
        status = self._statuses.pop(0) if self._statuses else "completed"
        body = {"id": "job-1", "status": status}
        if status == "completed":
            body.update(self._final)
        elif status == "failed":
            body["error"] = self._failure
        return httpx.Response(200, json=body)

    @property
    def submitted(self) -> dict:
        return json.loads(self.requests[0].content)


def _openrouter(fake):
    from service.openrouter.videos import OpenRouterVideoClient

    return OpenRouterVideoClient("or-test", transport=httpx.MockTransport(fake), sleep=_no_sleep)


def test_openrouter_submits_polls_downloads_and_reports_the_billed_cost():
    fake = _OpenRouter()
    clip = asyncio.run(_openrouter(fake).generate_video(
        _request(VideoModel.OR_SEEDANCE_2_0_MINI, duration_seconds=10),
        first_frame=VideoFrame(PNG, "image/png"),
    ))

    assert clip.data == CLIP and clip.cost_usd == 0.3024
    assert [(r.method, r.url.path) for r in fake.requests] == [
        ("POST", "/api/v1/videos"),
        ("GET", "/api/v1/videos/job-1"),
        ("GET", "/api/v1/videos/job-1"),
        ("GET", "/api/v1/videos/job-1/content"),
    ]
    assert fake.requests[0].headers["authorization"] == "Bearer or-test"
    body = fake.submitted
    assert {k: body[k] for k in ("model", "duration", "resolution", "aspect_ratio", "generate_audio")} == {
        "model": "bytedance/seedance-2.0-mini", "duration": 10, "resolution": "720p",
        "aspect_ratio": "9:16", "generate_audio": True,
    }
    (frame,) = body["frame_images"]
    assert frame["frame_type"] == "first_frame"
    assert frame["image_url"]["url"] == "data:image/png;base64," + base64.b64encode(PNG).decode()


def test_a_frame_with_a_public_address_is_sent_as_its_address():
    from service.openrouter.videos import OpenRouterVideoClient

    body = OpenRouterVideoClient.body(
        _request(VideoModel.OR_SEEDANCE_2_5),
        first_frame=VideoFrame(PNG, "image/png", url="https://cdn.example/a.png"),
        last_frame=VideoFrame(PNG, "image/png"),
    )
    assert [f["frame_type"] for f in body["frame_images"]] == ["first_frame", "last_frame"]
    assert body["frame_images"][0]["image_url"]["url"] == "https://cdn.example/a.png"


def test_seedance_refusing_a_realistic_face_has_its_own_code():
    """Not "try again": the agent has to change the frame, so the code says so."""
    fake = _OpenRouter(statuses=("failed",), failure="The input image may contain real person.")
    with pytest.raises(VideoAPIError) as excinfo:
        asyncio.run(_openrouter(fake).generate_video(_request(VideoModel.OR_SEEDANCE_2_0_MINI)))
    assert excinfo.value.code is VideoErrorCode.PERSON


@pytest.mark.parametrize(
    ("status", "code"),
    [(402, VideoErrorCode.BILLING), (401, VideoErrorCode.AUTH), (400, VideoErrorCode.INVALID),
     (503, VideoErrorCode.PROVIDER)],
)
def test_an_openrouter_submit_failure_is_classified(status, code):
    fake = _OpenRouter(submit_status=status, submit_body={"error": {"message": "nope"}})
    with pytest.raises(VideoAPIError) as excinfo:
        asyncio.run(_openrouter(fake).generate_video(_request(VideoModel.OR_SEEDANCE_2_5)))
    assert excinfo.value.code is code and excinfo.value.http_status == status
    assert len(fake.requests) == 1


def test_an_openrouter_job_that_never_finishes_times_out():
    from service.openrouter.videos import OpenRouterVideoClient

    fake = _OpenRouter(statuses=["in_progress"] * 100)
    client = OpenRouterVideoClient(
        "or-test", transport=httpx.MockTransport(fake), sleep=_no_sleep,
        poll_seconds=10, deadline_seconds=20,
    )
    with pytest.raises(VideoAPIError) as excinfo:
        asyncio.run(client.generate_video(_request(VideoModel.OR_SEEDANCE_2_0_MINI)))
    assert excinfo.value.code is VideoErrorCode.TIMEOUT


# --- live: one real clip per provider, a few cents each --------------------------


@pytest.mark.live
def test_live_omni_makes_a_three_second_clip():
    """Gemini Omni 1.2 Flash, 3 s at 720p: about $0.21. Catches an id, a
    request-shape or a usage-shape drift."""
    key = os.environ.get("GEMINI_API_KEY")
    if not key:
        pytest.skip("GEMINI_API_KEY not set")
    clip = asyncio.run(video_client_for(Provider.GOOGLE_GENAI, key).generate_video(
        _request(duration_seconds=3)
    ))
    assert clip.mime_type.startswith("video/") and len(clip.data) > 10_000
    assert clip.cost_usd is not None and 0.05 < clip.cost_usd < 1.0


@pytest.mark.live
def test_live_seedance_mini_makes_a_four_second_clip_from_a_data_uri_frame():
    """Seedance 2.0 Mini, 4 s at 480p (~$0.04), opened on a data-URI frame: the
    one path OpenRouter's docs do not show, which a laptop run depends on."""
    key = os.environ.get("OPENROUTER_API_KEY")
    if not key:
        pytest.skip("OPENROUTER_API_KEY not set")
    import io

    from PIL import Image

    buffer = io.BytesIO()
    Image.new("RGB", (720, 1280), (240, 200, 160)).save(buffer, format="PNG")
    clip = asyncio.run(video_client_for(Provider.OPENROUTER, key).generate_video(
        _request(VideoModel.OR_SEEDANCE_2_0_MINI, duration_seconds=4, resolution=VideoResolution.P480),
        first_frame=VideoFrame(buffer.getvalue(), "image/png"),
    ))
    assert clip.mime_type.startswith("video/") and len(clip.data) > 10_000
    assert clip.cost_usd is not None
