"""Image generation and editing across providers.

Four backends behind one interface — Gemini (``service/google/gemini``),
OpenAI (``service/openai/images``), xAI (``service/xai/images``) and
OpenRouter (``service/openrouter/images``) — chosen per run by
``agents.engines.resolve_image_run`` from the image-capable keys the user
brought, in ``agents/models.IMAGE_PROVIDER_ORDER`` (the gateway last: a
first-party key for the same model is one hop fewer). The request/response models, the persistence helper and the size
translations live here because none of them belongs to one provider.

Outputs are persisted to the configured object store under
projects/{project_id}/generated/ and recorded as ContentAsset rows. The
agent's @tool wrappers return both the inline image (so a vision-capable
model can see the layout) and the stable public URL (so slides_html can
reference it).

The conversation runs on the user's chat key; the pictures run on whatever
image key they brought, so images are a second provider inside a content run,
and not a fixed one. ``routes/content.py`` resolves the image run once per
session and stashes provider and key on it; the tools spend that or decline,
and the decline names every provider that would unblock the user. The agent's
tool schema still defaults to the Gemini model id, so ``image_model_for`` swaps
in the resolved provider's default rather than refusing.

Adding a backend means a client module, an ``ImageModel`` entry whose prefix
``provider_of`` recognises, a ``DEFAULT_IMAGE_MODELS`` row, and a branch in
``image_client_for``. ``/providers/status`` and ``/models/catalogue`` derive the
settings page's Images row from those tables, so nothing in the browser lists
a model. OpenRouter's backend is a short list (``ImageModel`` is an enum in the
tool schema, so a run cannot invent a model); adding one is an enum line plus
a ``_CAPS`` row. The ChatGPT-subscription route (``agents/core/codex.py``) is
deliberately not an image backend: OpenAI scopes subscription sign-in to Codex
products, and it is quota'd and unofficial.
"""

from service.images.client import ImageAPIError, ImageClient, image_client_for
from service.images.schema import (
    EditImageRequest,
    EditMode,
    GenerateImageRequest,
    GeneratedImage,
    ImageAsset,
    ImageSize,
    MaskMode,
    PersonGeneration,
    SubjectType,
    ThinkingLevel,
)
from service.images.storage import asset_source_for, persist_generated_image

__all__ = [
    "EditImageRequest",
    "EditMode",
    "GenerateImageRequest",
    "GeneratedImage",
    "ImageAPIError",
    "ImageAsset",
    "ImageClient",
    "ImageSize",
    "MaskMode",
    "PersonGeneration",
    "SubjectType",
    "ThinkingLevel",
    "asset_source_for",
    "image_client_for",
    "persist_generated_image",
]
