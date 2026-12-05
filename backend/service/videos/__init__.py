"""Video generation across providers: Gemini Omni on a Gemini key
(``service/google/gemini/omni``), Seedance through OpenRouter
(``service/openrouter/videos``), chosen per run by
``agents.engines.resolve_video_run``.

Mirrors ``service/images``: the request and result shapes, the capability
table and the error live here because none of them belongs to one provider.
Clips are persisted like generated images (``service/generated_media``), as
``content_assets`` rows with a ``video/*`` type.

``VideoAPIError`` carries a *code* (a filter refusal, a refused realistic face,
a timeout, no credit), because each asks the agent for something different.
``caps.py`` fits every request to what its model makes and says so in sentences
the agent relays. A ``video_model`` saved pick steers the choice.

**A clip takes minutes and costs dollars**, so ``generate_video`` holds no DB
connection while it waits, bills each clip as a ``media``-scope
``TOKEN_USAGE`` (Omni from the tokens it reports, priced by
``VIDEO_TOKEN_PRICE``; Seedance from the cost OpenRouter reports), and the
content runner caps it at three per run
(``RunLimits.per_tool_run_limits``). ``content_posts.video`` names the take that
publishes (``agents/content/video.py``), and publishing a video post sends that
file alone.
"""

from service.videos.caps import VIDEO_CAPS, VideoCaps, caps_for, fit_request
from service.videos.client import VideoAPIError, VideoClient, VideoErrorCode, video_client_for
from service.videos.schema import (
    GeneratedVideo,
    GenerateVideoRequest,
    VideoAspectRatio,
    VideoFrame,
    VideoResolution,
)

__all__ = [
    "VIDEO_CAPS",
    "GenerateVideoRequest",
    "GeneratedVideo",
    "VideoAPIError",
    "VideoAspectRatio",
    "VideoCaps",
    "VideoClient",
    "VideoErrorCode",
    "VideoFrame",
    "VideoResolution",
    "caps_for",
    "fit_request",
    "video_client_for",
]
