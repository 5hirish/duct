"""Async wrapper around google-genai for image generation + editing.

One transport for both methods: client.models.generate_content, with any
reference images attached inline as parts. The Imagen branch that used to
sit alongside it (generate_images / edit_image with RawReferenceImage +
Mask/Style/Subject refs) is gone — the imagen-4.0-* models it addressed were
retired on 2026-08-17, and every Gemini image model since (Nano Banana 2.1
is the default) is a generate_content model.

  generate_image(request) — reference images ride ahead of the prompt.
  edit_image(request, base_bytes, ...) — edit-style continuation from the
                            base image inline. NOTE: mask/style/subject refs
                            have no generate_content equivalent yet; see the
                            warning in edit_image.

The route / @tool layer reads input asset bytes from disk and passes them
in, so the client stays pure (no DB/filesystem coupling). One of three
backends behind ``service/images/client.py``; the request models it takes are
the shared ones there.
"""

from __future__ import annotations

import asyncio
import logging
from typing import Any

from agents.models import ImageModel
from service.images.client import ImageAPIError
from service.images.schema import (
    EditImageRequest,
    GenerateImageRequest,
    GeneratedImage,
)

logger = logging.getLogger(__name__)


class GeminiAPIError(ImageAPIError):
    """Raised on any Gemini SDK failure. Carries model + http_status when known."""

    label = "Gemini"


class GeminiImageClient:
    """Wraps google-genai. One instance per request is fine — the SDK's
    client is thread-safe but we don't reuse it across event loops.
    """

    def __init__(self, api_key: str) -> None:
        if not api_key:
            raise ValueError("GeminiImageClient: api_key is required")
        from google import genai  # late import — heavy module
        self._client = genai.Client(api_key=api_key)

    # ------------------------------------------------------------------
    # Public API
    # ------------------------------------------------------------------

    async def generate_image(
        self,
        request: GenerateImageRequest,
        *,
        input_bytes: bytes | None = None,
        input_bytes_list: list[bytes] | None = None,
    ) -> list[GeneratedImage]:
        """Generate images from a text prompt.

        image_size rides in image_config; person_generation and
        negative_prompt are inert (they were Imagen options). Reference image
        bytes are attached inline as parts before the prompt.

        Reference passing:
          - `input_bytes_list` (preferred): N reference images passed in
            order. The first is treated as the character/subject reference;
            subsequent images are camera/style/layout references. When
            len >= 2, the caller should also pass a contextual prefix in
            `request.prompt` describing each image's role — see the
            content agent's generate_image @tool which does this
            automatically.
          - `input_bytes` (legacy): single reference, equivalent to a
            one-element `input_bytes_list`.
        """
        # Normalise to a single list. input_bytes_list wins if provided.
        bytes_list = (
            list(input_bytes_list)
            if input_bytes_list
            else ([input_bytes] if input_bytes is not None else [])
        )
        return await asyncio.to_thread(
            self._run_gemini_generate,
            request,
            bytes_list,
        )

    async def edit_image(
        self,
        request: EditImageRequest,
        *,
        base_bytes: bytes,
        mask_bytes:    bytes | None = None,
        style_bytes:   bytes | None = None,
        subject_bytes: bytes | None = None,
    ) -> list[GeneratedImage]:
        """Edit an existing image. base_bytes is required (the input asset)."""
        # Masked / style / subject editing was an Imagen-only capability and
        # died with it — generate_content has no equivalent. The @tool layer
        # still accepts and loads these refs, so say so rather than dropping
        # them silently; restore a real path here if Google ships one.
        dropped = [
            n for n, b in (
                ("mask", mask_bytes), ("style", style_bytes), ("subject", subject_bytes),
            ) if b is not None
        ]
        if dropped:
            logger.warning(
                "edit_image: ignoring %s reference(s) — unsupported by %s; "
                "the edit runs from the base image and prompt alone",
                "/".join(dropped), request.model.value,
            )
        return await asyncio.to_thread(
            self._run_gemini_edit,
            request,
            base_bytes,
        )

    # ------------------------------------------------------------------
    # Gemini-class path — generate_content with inline image support
    # ------------------------------------------------------------------

    def _run_gemini_generate(
        self,
        request: GenerateImageRequest,
        input_bytes_list: list[bytes],
    ) -> list[GeneratedImage]:
        from google.genai import types

        # Order: reference images first, then text. Gemini reads parts
        # in order; the prompt should explicitly describe what each
        # preceding image is for. The agent's @tool wrapper handles this
        # via the contextual-prefix helper.
        image_parts = [
            types.Part.from_bytes(data=b, mime_type="image/png")
            for b in input_bytes_list
        ]
        parts: list[Any] = [*image_parts, types.Part.from_text(text=request.prompt)]

        cfg_kwargs: dict[str, Any] = {
            "response_modalities": ["IMAGE", "TEXT"],
        }
        # aspect_ratio + image_size ride in image_config for Gemini image models
        # (previously dropped — images defaulted to square and got cropped).
        img_cfg = _gemini_image_config(request)
        if img_cfg is not None:
            cfg_kwargs["image_config"] = img_cfg
        if request.thinking_level is not None:
            cfg_kwargs["thinking_config"] = types.ThinkingConfig(
                thinking_level=_thinking_level_for(request.model, request.thinking_level).value
            )

        try:
            resp = self._client.models.generate_content(
                model=request.model.value,
                contents=[types.Content(role="user", parts=parts)],
                config=types.GenerateContentConfig(**cfg_kwargs),
            )
        except Exception as exc:
            raise GeminiAPIError(str(exc), model=request.model.value) from exc

        return _extract_gemini_images(resp, request.model.value)

    def _run_gemini_edit(
        self,
        request: EditImageRequest,
        base_bytes: bytes,
    ) -> list[GeneratedImage]:
        from google.genai import types

        parts = [
            types.Part.from_bytes(data=base_bytes, mime_type="image/png"),
            types.Part.from_text(text=request.prompt),
        ]
        cfg_kwargs: dict[str, Any] = {"response_modalities": ["IMAGE", "TEXT"]}
        # Only set image_config if an aspect_ratio override was requested — an
        # edit otherwise keeps the source image's dimensions.
        img_cfg = _gemini_image_config(request)
        if img_cfg is not None:
            cfg_kwargs["image_config"] = img_cfg
        try:
            resp = self._client.models.generate_content(
                model=request.model.value,
                contents=[types.Content(role="user", parts=parts)],
                config=types.GenerateContentConfig(**cfg_kwargs),
            )
        except Exception as exc:
            raise GeminiAPIError(str(exc), model=request.model.value) from exc

        return _extract_gemini_images(resp, request.model.value)


# ---------------------------------------------------------------------------
# Module helpers
# ---------------------------------------------------------------------------


def _gemini_image_config(request: Any):
    """Build a ``types.ImageConfig`` for the Gemini image path.

    Gemini image models read aspect_ratio + image_size from
    ``GenerateContentConfig.image_config`` (NOT top-level kwargs and NOT a
    negative_prompt — negative prompting isn't a concept for these models; see
    ai.google.dev/gemini-api/docs/image-generation). Returns None when neither
    is set (e.g. an edit that should keep the source dimensions).
    """
    from google.genai import types

    kw: dict[str, Any] = {}
    ar = getattr(request, "aspect_ratio", None)
    if ar is not None:
        kw["aspect_ratio"] = ar.value
    sz = getattr(request, "image_size", None)
    if sz is not None:
        kw["image_size"] = sz.value
    return types.ImageConfig(**kw) if kw else None


def _thinking_level_for(model: ImageModel, level):
    """The level ``model`` takes nearest to ``level``, rounding a rung it does
    not have down from LOW and up from MEDIUM. Nano Banana 2.1 takes MINIMAL,
    MEDIUM and HIGH; 2 Lite only MINIMAL and HIGH (the image-generation docs,
    2026-12-05). A model not listed is sent the level as asked."""
    from service.images.schema import ThinkingLevel

    allowed = {
        ImageModel.GEMINI_NANO_BANANA_2_1: (ThinkingLevel.MINIMAL, ThinkingLevel.MEDIUM, ThinkingLevel.HIGH),
        ImageModel.GEMINI_3_1_FLASH_LITE_IMAGE: (ThinkingLevel.MINIMAL, ThinkingLevel.HIGH),
    }.get(model)
    if allowed is None or level in allowed:
        return level
    if level is ThinkingLevel.LOW:
        return ThinkingLevel.MINIMAL
    return ThinkingLevel.HIGH if ThinkingLevel.HIGH in allowed else allowed[-1]


# Role hint prepended to multi-reference Gemini-class calls. Without it,
# the model treats all images as equal context and may drift on either
# character identity or style/framing. Order matters — first image is
# always the character ref; subsequent images are style/layout.
#
# Sourced from the nomadapps tiktok-gen skill's `input_image_paths`
# guidance for slides 2-5 (character + camera/style reference combined).
_MULTI_REF_PREFIX_2 = (
    "The first image is the character reference — maintain her facial "
    "features, skin tone, hair colour and texture exactly. The second "
    "image is the framing/style reference — imitate its TikTok camera "
    "aesthetic, phone-held angle, film grain, and overall lighting quality."
)
_MULTI_REF_PREFIX_3 = (
    "The first image is the character reference — maintain her facial "
    "features, skin tone, hair colour and texture exactly. The second "
    "image is the framing/style reference — imitate its TikTok camera "
    "aesthetic, phone-held angle, film grain, and overall lighting quality. "
    "The third image is a supplementary reference — its role is described "
    "below in the prompt."
)


def build_multi_reference_prefix(num_references: int) -> str:
    """Return the role-explanation prefix the agent should prepend to its
    image prompt when passing 2+ reference images to a Gemini-class
    model. Returns an empty string for 0 or 1 references.

    Callers concatenate this with their own prompt:
        prompt = build_multi_reference_prefix(2) + "\\n\\n" + user_prompt
    """
    if num_references >= 3:
        return _MULTI_REF_PREFIX_3
    if num_references == 2:
        return _MULTI_REF_PREFIX_2
    return ""


def _extract_gemini_images(resp: Any, model: str) -> list[GeneratedImage]:
    out: list[GeneratedImage] = []
    candidates = getattr(resp, "candidates", []) or []
    for cand in candidates:
        content = getattr(cand, "content", None)
        if content is None:
            continue
        for part in getattr(content, "parts", []) or []:
            inline = getattr(part, "inline_data", None)
            if inline is None:
                continue
            data = getattr(inline, "data", None)
            mime = getattr(inline, "mime_type", "image/png") or "image/png"
            if data:
                out.append(GeneratedImage(data=data, mime_type=mime))
    if not out:
        raise GeminiAPIError("No images returned by Gemini response", model=model)
    return out
