"""Pictures and clips, made for whatever the chat is working on.

``generate_image``, ``edit_image`` and ``generate_video`` call the image and
video models themselves, on the person's own keys, so they work the same
whichever model runs the chat. They know how to make a thing, keep it in the
project's library, bill it and say why it failed. Where it goes next is not
theirs to know: a :class:`MediaHome` says that.

Content Studio's home puts a picture on a slide and makes a clip the post's
(``agents/content/tools.py``). On the canvas the same home also has a board,
where a picture or clip for no post stands by itself (``MEDIA_ADDED``) and any
report or brief can name it by id.

Framework-free: the binder in the agent that mounts them wraps these.
"""

from __future__ import annotations

import logging
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from typing import Any, Protocol
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, ValidationError, create_model
from sqlmodel import Session

from agents.core.events import AgentEvent
from agents.models import (
    DEFAULT_IMAGE_MODEL,
    AspectRatio,
    ImageModel,
    Provider,
    VideoModel,
    image_model_for,
    video_model_for,
)
from agents.tools.results import downscale_for_vision, err, image_block, ok_model, with_pictures
from models.content import ContentAsset
from service import storage

logger = logging.getLogger(__name__)

EmitFn = Callable[[dict[str, Any]], Awaitable[None]]

GENERATE_IMAGE = "generate_image"
EDIT_IMAGE = "edit_image"
GENERATE_VIDEO = "generate_video"


# ---------------------------------------------------------------------------
# The seam
# ---------------------------------------------------------------------------

class MediaKeys(Protocol):
    """Whose key and which provider, set on the session by the route
    (``agents/engines.resolve_image_run``), never read from config here."""

    image_provider: Provider | None
    image_api_key: str
    video_provider: Provider | None
    video_api_key: str
    video_model: str


@dataclass
class Placed:
    """Where a picture ended up, and what putting it there changed."""

    at: str | None = None
    note: str | None = None


class MediaHome(Protocol):
    """What a picture or a clip is for, in the chat that asked for it."""

    session_id: str
    #: A board a thing can stand on by itself, when it is for nothing else.
    has_board: bool
    #: The arguments that say where a picture goes, as pydantic fields: the
    #: first names the place, the rest narrow it. Empty for a home with none.
    image_target: dict[str, tuple]

    @property
    def post_id(self) -> UUID | None:
        """What the library files it under, if anything."""

    def open_db(self) -> Session: ...

    def refuse_image(self, target: dict) -> str | None:
        """Why a picture cannot go to ``target``, asked before it is paid for."""

    def refuse_clip(self, db: Session) -> str | None: ...

    async def place_image(self, asset: Any, picture: Any, target: dict, prompt: str) -> Placed: ...

    async def place_clip(self, asset_id: UUID) -> bool: ...


@dataclass(frozen=True)
class MediaTool:
    """One tool before a harness has it: the caller adds the words and binds it."""

    name: str
    fn: Callable[..., Awaitable[str | list[dict]]]
    args: type[BaseModel] = field(repr=False)


# ---------------------------------------------------------------------------
# What comes back
# ---------------------------------------------------------------------------

class GenerateImageResult(BaseModel):
    asset_ids: list[str]
    asset_urls: list[str]
    model: str
    attached_to: str | None = None  # where the picture was put, or null
    note: str | None = None         # what attaching changed beyond the image, for the reply


class GenerateVideoResult(BaseModel):
    asset_id: str
    url: str
    model: str
    duration_seconds: int
    aspect_ratio: str
    resolution: str
    cost_usd: float | None = None     # None when the provider reported nothing and the table has no row
    attached_to_post: str | None = None
    notes: list[str] = []             # what fit_request changed to suit the model


class EditImageResult(BaseModel):
    asset_ids: list[str]
    asset_urls: list[str]
    model: str


# The image tools' one refusal. Names every provider that would unblock the
# user, because "get a Gemini key" was the old answer and it sent people on an
# OpenAI key to Google for something their own key already does.
NO_IMAGE_KEY = (
    "Image {verb} needs an API key from a provider with an image model \u2014 "
    "Google Gemini, OpenAI, xAI or OpenRouter. Add one in Settings \u2192 Providers, "
    "then try again."
)

# The video tool's refusal, on the same principle: every key that would work.
NO_VIDEO_KEY = (
    "Video needs an API key from a provider with a video model \u2014 Google Gemini "
    "(Omni) or OpenRouter (Seedance). Add one in Settings \u2192 Providers, then try again."
)

_PROVIDER_NAMES = {Provider.GOOGLE_GENAI: "Gemini", Provider.OPENROUTER: "OpenRouter"}


def video_failure(exc: Any, provider: Provider) -> str:
    """The sentence the agent gets for a failed clip, by error code — each one
    asks for something different, and "try again" fits only two of them."""
    from service.videos import VideoErrorCode

    name = _PROVIDER_NAMES.get(provider, provider.value)
    detail = str(getattr(exc, "detail", "") or "")[:300]
    code = getattr(exc, "code", VideoErrorCode.PROVIDER)
    if code is VideoErrorCode.SAFETY:
        return (
            "The video service's safety filter refused this clip"
            + (f" ({detail})" if detail else "")
            + ". Change what the prompt or the frame shows rather than retrying it as it is."
        )
    if code is VideoErrorCode.PERSON:
        return (
            "This model won't animate a first frame that shows a realistic person. Use a frame "
            "without a realistic face (the product, hands, a stylised character) or make the clip "
            "from the prompt alone; a Gemini key's Omni model does take such frames."
        )
    if code is VideoErrorCode.TIMEOUT:
        return "The clip wasn't ready after ten minutes, so it was abandoned. Try again, or a shorter clip."
    if code is VideoErrorCode.AUTH:
        return f"The {name} key was refused for video. Check it in Settings \u2192 Providers."
    if code is VideoErrorCode.BILLING:
        return f"The {name} account behind this key is out of credit for video. Top it up, then try again."
    if code is VideoErrorCode.INVALID:
        return f"The video service rejected the request: {detail or 'no reason given'}."
    return "The video service had a problem making this clip. Try again in a moment."


def asset_bytes(asset: ContentAsset) -> bytes | None:
    """Resolve a ContentAsset to its raw bytes from the configured object store.

    Delegates to service.storage.get_bytes, which handles every URL family we
    emit: absolute R2/CDN URLs (HTTP GET), local '/uploads/...' (disk), and
    repo-bundled '/static/references/...'. Returns None when unavailable —
    callers surface a friendly error.
    """
    return storage.get_bytes(asset.url)


# ---------------------------------------------------------------------------
# What the model fills in
# ---------------------------------------------------------------------------

def _fields(model: type[BaseModel]) -> dict[str, tuple]:
    return {name: (info.annotation, info) for name, info in model.model_fields.items()}


def _argument_models(home: MediaHome) -> tuple[type[BaseModel], type[BaseModel], type[BaseModel]]:
    """The three tools' arguments. Built per chat: the home says where a
    picture can go, and a board adds a name. The image and video packages are
    imported here so no other tool pays for them."""
    from service.images.schema import EditMode, MaskMode, SubjectType
    from service.videos.schema import VideoAspectRatio, VideoResolution

    class Scene(BaseModel):
        prompt: str = Field(description="Image prompt — the scene description for this slide.")

    class Picture(BaseModel):
        model: ImageModel = Field(
            DEFAULT_IMAGE_MODEL,
            description=(
                "Optional image model id. The run uses its own provider's image "
                "model when this names one it cannot reach, so leaving the default "
                "is always safe."
            ),
        )
        aspect_ratio: AspectRatio = Field(
            AspectRatio.PORTRAIT_9_16, description="Optional aspect ratio. Defaults to 9:16 portrait.",
        )
        number_of_images: int = Field(1, ge=1, le=4, description="How many images to generate. Default 1, max 4.")
        negative_prompt: str | None = Field(None, description="Accepted but inert — no current image model supports negative prompting. Put the constraint in the prompt instead.")
        input_asset_id: str | None = Field(
            None, description="Single reference asset UUID (legacy; prefer input_asset_ids).",
        )
        input_asset_ids: list[str] = Field(
            default_factory=list,
            description=(
                "Multiple reference assets. Up to 3 UUIDs in role-order (xAI uses the first only): "
                "[character_ref, camera_or_style_ref, optional_third]. For slides 2-5 the common "
                "pattern is [slide-01 character image, cameraRef from the reference library] — "
                "first image locks face/skin/hair, second imitates TikTok framing. A role-explanation "
                "prefix is auto-prepended to your prompt when 2+ ids are passed."
            ),
        )

    generate_image = create_model(
        "GenerateImageInput", __config__=ConfigDict(extra="forbid"),
        **_fields(Scene), **home.image_target, **_fields(Picture),
    )

    class EditImageInput(BaseModel):
        model_config = ConfigDict(extra="forbid")
        prompt: str = Field(description="Edit instruction.")
        input_asset_id: str = Field(description="UUID of the source asset to edit.")
        model: ImageModel | None = Field(None, description="Optional image model id.")
        edit_mode: EditMode | None = Field(None, description="Accepted but inert — masked/mode-based editing retired with Imagen.")
        mask_asset_id: str | None = Field(None, description="Optional mask asset UUID.")
        mask_mode: MaskMode | None = Field(None, description="Optional mask mode.")
        style_asset_id: str | None = Field(None, description="Optional style reference asset UUID.")
        subject_asset_id: str | None = Field(None, description="Optional subject reference asset UUID.")
        subject_type: SubjectType | None = Field(None, description="Optional subject type.")
        aspect_ratio: AspectRatio | None = Field(None, description="Optional aspect ratio override.")
        number_of_images: int = Field(1, ge=1, le=4, description="How many images to generate (1-4).")
        negative_prompt: str | None = Field(None, description="Accepted but inert — see generate_image.")

    class GenerateVideoInput(BaseModel):
        model_config = ConfigDict(extra="forbid")
        prompt: str = Field(
            description=(
                "What happens in the clip, as one continuous shot: the subject and its action, the "
                "camera (shot size, angle, movement), the setting and light, the look, and the sound. "
                "Spoken lines go in double quotes. Sent to the video model as written."
            ),
        )
        duration_seconds: int = Field(
            8, ge=3, le=30,
            description=(
                "Clip length. Gemini Omni makes 3-15 s (3-10 s from a first to a last frame); "
                "Seedance 2.0 Mini 4-15 s; Seedance 2.5 4-30 s. "
                "Anything else is fitted to the nearest length the model makes, and the result says so."
            ),
        )
        aspect_ratio: VideoAspectRatio = Field(
            VideoAspectRatio.PORTRAIT_9_16, description="Default 9:16 portrait (TikTok, Reels, Shorts).",
        )
        resolution: VideoResolution = Field(
            VideoResolution.P720,
            description="720p by default. 1080p only on Gemini Omni (upscaled, about half again the price).",
        )
        first_frame_asset_id: str | None = Field(
            None,
            description=(
                "An image asset the clip opens on (image-to-video): one generate_image returned, or an "
                "upload from fetch_content_assets. The best way to keep the brand's look, product or "
                "character exact. Omit to make the clip from the prompt alone."
            ),
        )
        last_frame_asset_id: str | None = Field(
            None,
            description="An image the clip ends on — a before-to-after. Needs first_frame_asset_id.",
        )
        model: VideoModel | None = Field(
            None,
            description=(
                "Leave empty: the run's video model follows the user's keys and settings. Name one "
                "only when the user asked for it by name."
            ),
        )
        negative_prompt: str | None = Field(
            None, description="What to keep out of the clip (Gemini Omni only), e.g. 'text, warped hands'.",
        )

    if not home.has_board:
        return generate_image, EditImageInput, GenerateVideoInput

    # Where there is a board a picture can be for nothing else: it stands
    # there, or goes in a report, and needs a name.
    title = (str, Field(
        "", max_length=80,
        description="What it shows, in a few words: its name on the board when it is for no post.",
    ))
    on_its_own = (bool, Field(
        False,
        description=(
            "True for a clip that is not the open post's: it stands on the board and the post is left "
            "as it is. With no post open every clip is."
        ),
    ))
    return (
        create_model("GenerateImageInput", __base__=generate_image, title=title),
        create_model("EditImageInput", __base__=EditImageInput, title=title),
        create_model("GenerateVideoInput", __base__=GenerateVideoInput, title=title, on_its_own=on_its_own),
    )


# ---------------------------------------------------------------------------
# The tools
# ---------------------------------------------------------------------------

def build_media_tools(
    project_id: UUID, emit: EmitFn, keys: MediaKeys, home: MediaHome, *, vision: bool,
) -> dict[str, MediaTool]:
    """The three, by name. ``vision`` says whether the chat's model is shown
    what it made or told its address."""
    from service.videos.schema import VideoAspectRatio, VideoResolution

    image_args, edit_args, video_args = _argument_models(home)

    async def to_board(made: list[Any], title: str, replaces: str = "") -> None:
        """Stand what is for nothing else on the board, in place of the one it
        was made from (``replaces``)."""
        from service.generated_media import media_card

        for asset in made:
            await emit({
                "event": AgentEvent.MEDIA_ADDED,
                "session_id": home.session_id,
                "media": media_card(
                    getattr(asset, "asset_id", None) or asset.id, asset.url, asset.mime_type,
                    prompt=asset.prompt, model=asset.model, params={**(asset.params or {}), "title": title},
                ),
                "replaces": replaces,
            })
            replaces = ""

    async def generate_image(**args: Any) -> str | list[dict]:
        try:
            from service.images import (
                GenerateImageRequest,
                ImageAPIError,
                asset_source_for,
                image_client_for,
                persist_generated_image,
            )
            from service.google.gemini.client import build_multi_reference_prefix

            image_provider, image_key = keys.image_provider, keys.image_api_key
            if image_provider is None or not image_key:
                return err(NO_IMAGE_KEY.format(verb="generation"))

            payload = {k: v for k, v in args.items() if v not in (None, "")}
            payload.setdefault("number_of_images", min(int(payload.get("number_of_images", 1) or 1), 4))
            payload["model"] = image_model_for(image_provider, payload.get("model"))
            # Where it goes is the home's business, not the image model's.
            target = {name: payload.pop(name, None) for name in home.image_target}
            if not str(next(iter(target.values()), None) or "").strip():
                target = {}
            title = str(payload.pop("title", "") or "").strip()
            on_board = home.has_board and not target
            # Checked against what is there BEFORE paying for an image: a place
            # that does not exist is an error with the ones that do, never a
            # picture attached to nothing.
            if target and (refused := home.refuse_image(target)):
                return refused

            # Normalise single-ref legacy → list. The model may pass
            # input_asset_id, input_asset_ids, or both; merge in order.
            # Order encodes role: [character_ref, camera/style_ref].
            ref_ids_raw: list = []
            if payload.get("input_asset_id"):
                ref_ids_raw.append(payload["input_asset_id"])
            for extra in (payload.get("input_asset_ids") or []):
                if extra and extra not in ref_ids_raw:
                    ref_ids_raw.append(extra)
            if len(ref_ids_raw) > 3:
                return err(
                    "Too many reference images — max 3 (character + style + one supplementary). "
                    "Drop the least useful and call again."
                )

            # A reference id is EITHER a per-project ContentAsset UUID
            # (resolved from the DB + Railway Volume) OR a repo-bundled
            # global library URL ('/static/references/...', resolved from
            # disk — no DB row, no project scope). Classify in order so the
            # [character, camera] role ordering is preserved.
            from service.content_references import disk_path_for_public_url

            ref_plan: list[tuple[str, str]] = []   # (kind, value); kind: 'global'|'uuid'
            uuid_refs: list[str] = []
            for raw in ref_ids_raw:
                raw_s = str(raw).strip()
                if disk_path_for_public_url(raw_s) is not None:
                    ref_plan.append(("global", raw_s))
                    continue
                try:
                    parsed = UUID(raw_s)
                except ValueError:
                    return err(
                        f"invalid reference asset id {raw_s!r} — expected a content "
                        "asset UUID or a /static/references/... library URL."
                    )
                ref_plan.append(("uuid", str(parsed)))
                uuid_refs.append(str(parsed))

            # The Pydantic request carries UUIDs only (input_asset_ids is
            # typed list[UUID]); global library refs reach the client as
            # bytes via input_bytes_list below.
            payload["input_asset_ids"] = uuid_refs
            payload.pop("input_asset_id", None)
            try:
                request = GenerateImageRequest.model_validate(payload)
            except ValidationError as exc:
                return err(f"The image request was invalid: {exc}")
            # The descriptive prompt the agent passed — captured BEFORE the
            # multi-reference prefix is prepended below, so image_prompt_used
            # stays comparable to the slide's stored image_prompt for staleness.
            generating_prompt = request.prompt

            input_bytes_list: list[bytes] = []
            global_refs: list[str] = []
            with home.open_db() as db:
                for kind, value in ref_plan:
                    if kind == "global":
                        gp = disk_path_for_public_url(value)
                        if gp is None or not gp.exists():
                            return err(f"reference library file missing on disk: {value}")
                        input_bytes_list.append(gp.read_bytes())
                        global_refs.append(value)
                        continue
                    ref_uuid = UUID(value)
                    asset = db.get(ContentAsset, ref_uuid)
                    if asset is None or asset.project_id != project_id:
                        return err(f"reference asset {ref_uuid} not found for this project.")
                    ref_bytes = asset_bytes(asset)
                    if not ref_bytes:
                        logger.warning("media: reference asset bytes unavailable: %s", asset.url)
                        return err("One of the reference images couldn't be loaded — try regenerating it.")
                    input_bytes_list.append(ref_bytes)

                # Auto-prepend the role-explanation prefix when 2+ refs.
                if len(input_bytes_list) >= 2:
                    prefix = build_multi_reference_prefix(len(input_bytes_list))
                    if prefix and not request.prompt.startswith(prefix[:60]):
                        request = request.model_copy(
                            update={"prompt": f"{prefix}\n\n{request.prompt}"}
                        )

                client = image_client_for(image_provider, image_key)
                try:
                    images = await client.generate_image(
                        request,
                        input_bytes_list=input_bytes_list or None,
                    )
                except ImageAPIError as exc:
                    logger.warning("media: image generation failed: %s", exc, exc_info=True)
                    return err("Image generation failed — please try again in a moment.")

                assets = []
                for img in images:
                    asset = persist_generated_image(
                        project_id, img,
                        db=db,
                        prompt=request.prompt,
                        model=request.model.value,
                        params={
                            "aspect_ratio":      request.aspect_ratio.value,
                            "image_size":        request.image_size.value,
                            "seed":              request.seed,
                            "negative_prompt":   request.negative_prompt,
                            "input_asset_ids":   uuid_refs,
                            "input_global_refs": global_refs,
                            **({"title": title} if title else {}),
                        },
                        post_id=None if on_board else home.post_id,
                        source=asset_source_for(image_provider),
                    )
                    assets.append(asset)

            if on_board:
                await to_board(assets, title)

            # The first one goes where it was meant to, so the screen changes as
            # it arrives and no second call is needed.
            placed = Placed()
            if target and assets:
                try:
                    placed = await home.place_image(assets[0], images[0], target, generating_prompt)
                except Exception:
                    logger.exception("media: a picture was made and not placed at %s", target)

            image_blocks: list[dict] = []
            for img in images:
                b64, vmime = downscale_for_vision(img.data, img.mime_type)
                image_blocks.append(image_block(b64, vmime))
            return with_pictures(image_blocks, GenerateImageResult(
                asset_ids=[str(a.asset_id) for a in assets],
                asset_urls=[a.url for a in assets],
                model=request.model.value,
                attached_to=placed.at,
                note=placed.note,
            ), vision=vision)
        except Exception:
            logger.exception("generate_image failed")
            return err("Image generation hit a snag — please try again.")

    def load_frame(db: Session, raw_id: str | None, which: str) -> tuple[Any, str | None]:
        """A frame for the clip from one of this project's image assets."""
        from service.videos import VideoFrame

        if not raw_id:
            return None, None
        try:
            asset = db.get(ContentAsset, UUID(str(raw_id).strip()))
        except ValueError:
            return None, err(f"{which}_frame_asset_id {raw_id!r} is not an asset id.")
        if asset is None or asset.project_id != project_id:
            return None, err(f"{which} frame asset {raw_id} not found for this project.")
        mime = str(asset.mime_type or "image/png")
        if not mime.startswith("image/"):
            return None, err(f"The {which} frame has to be an image; {raw_id} is {mime}.")
        data = asset_bytes(asset)
        if not data:
            return None, err(f"The {which} frame couldn't be loaded — regenerate the image and try again.")
        url = asset.url if str(asset.url).startswith("https://") else ""
        return VideoFrame(data=data, mime_type=mime, url=url), None

    async def generate_video(**args: Any) -> str:
        try:
            from service.generated_media import persist_generated_media
            from service.images import asset_source_for
            from service.videos import GenerateVideoRequest, VideoAPIError, fit_request, video_client_for

            provider, key = keys.video_provider, keys.video_api_key
            if provider is None or not key:
                return err(NO_VIDEO_KEY)
            first_id = args.get("first_frame_asset_id")
            last_id = args.get("last_frame_asset_id")
            if last_id and not first_id:
                return err("A last frame needs a first frame: pass first_frame_asset_id too, or drop the last frame.")

            title = str(args.get("title") or "").strip()
            on_board = home.has_board and (bool(args.get("on_its_own")) or home.post_id is None)
            post_id = None if on_board else home.post_id

            model = video_model_for(provider, args.get("model") or keys.video_model or None)
            try:
                request = GenerateVideoRequest(
                    prompt=str(args.get("prompt") or "").strip(),
                    model=model,
                    duration_seconds=int(args.get("duration_seconds") or 8),
                    aspect_ratio=args.get("aspect_ratio") or VideoAspectRatio.PORTRAIT_9_16,
                    resolution=args.get("resolution") or VideoResolution.P720,
                    negative_prompt=args.get("negative_prompt") or None,
                )
            except ValidationError as exc:
                return err(f"The video request was invalid: {exc}")
            request, notes = fit_request(request, has_last_frame=bool(last_id))

            # A short session: check the post and read the frames, then let it
            # go. The wait below runs to minutes and must not hold a connection.
            with home.open_db() as db:
                if not on_board and (refused := home.refuse_clip(db)):
                    return refused
                first_frame, refused = load_frame(db, first_id, "first")
                if refused:
                    return refused
                last_frame, refused = load_frame(db, last_id, "last")
                if refused:
                    return refused
                first_url = ""
                if first_id:
                    first_url = db.get(ContentAsset, UUID(str(first_id).strip())).url

            try:
                clip = await video_client_for(provider, key).generate_video(
                    request, first_frame=first_frame, last_frame=last_frame,
                )
            except VideoAPIError as exc:
                logger.warning("media: video generation failed: %s", exc)
                return err(video_failure(exc, provider))

            # Both backends price the clip from what the provider reported.
            cost = clip.cost_usd
            params = {
                "duration_seconds": request.duration_seconds,
                "aspect_ratio": request.aspect_ratio.value,
                "resolution": request.resolution.value,
                "negative_prompt": request.negative_prompt,
                "first_frame_asset_id": str(first_id or ""),
                "last_frame_asset_id": str(last_id or ""),
                "first_frame_url": first_url,
                "cost_usd": cost,
                "provider": provider.value,
                **({"title": title} if title else {}),
            }
            with home.open_db() as db:
                asset = persist_generated_media(
                    project_id, clip.data, clip.mime_type,
                    db=db, prompt=request.prompt, model=request.model.value, params=params,
                    post_id=post_id, source=asset_source_for(provider),
                )
                asset_id, asset_url = asset.id, asset.url
                if on_board:
                    await to_board([asset], title)
            attached = not on_board and await home.place_clip(asset_id)

            if cost is not None:
                # Billed like a model call so the conversation's spend includes
                # it; `media` scope counts toward the total and never moves the
                # context gauge (see agents/core/lc._usage_scope).
                await emit({
                    "event": AgentEvent.TOKEN_USAGE,
                    "model": request.model.value,
                    "scope": "media",
                    "input_tokens": 0,
                    "output_tokens": 0,
                    "cache_read_tokens": 0,
                    "cache_creation_tokens": 0,
                    "total_tokens": 0,
                    "context_window": 0,
                    "cost_usd": cost,
                })

            logger.info(
                "media: %s s clip on %s for post %s (%s)",
                request.duration_seconds, request.model.value, post_id,
                f"${cost:.2f}" if cost is not None else "unpriced",
            )
            return ok_model(GenerateVideoResult(
                asset_id=str(asset_id),
                url=asset_url,
                model=request.model.value,
                duration_seconds=request.duration_seconds,
                aspect_ratio=request.aspect_ratio.value,
                resolution=request.resolution.value,
                cost_usd=cost,
                attached_to_post=str(post_id) if attached else None,
                notes=notes,
            ))
        except Exception:
            logger.exception("generate_video failed")
            return err("Video generation hit a snag — please try again.")

    async def edit_image(**args: Any) -> str | list[dict]:
        try:
            from service.images import (
                EditImageRequest,
                ImageAPIError,
                asset_source_for,
                image_client_for,
                persist_generated_image,
            )

            image_provider, image_key = keys.image_provider, keys.image_api_key
            if image_provider is None or not image_key:
                return err(NO_IMAGE_KEY.format(verb="editing"))

            payload = {k: v for k, v in args.items() if v not in (None, "")}
            payload.setdefault("number_of_images", min(int(payload.get("number_of_images", 1) or 1), 4))
            payload["model"] = image_model_for(image_provider, payload.get("model"))
            title = str(payload.pop("title", "") or "").strip()
            try:
                request = EditImageRequest.model_validate(payload)
            except ValidationError as exc:
                return err(f"The image edit request was invalid: {exc}")

            with home.open_db() as db:
                base_asset = db.get(ContentAsset, request.input_asset_id)
                if base_asset is None or base_asset.project_id != project_id:
                    return err(f"input_asset_id {request.input_asset_id} not found for this project.")
                # A post's picture, changed, is still that post's; one for no
                # post takes its own place on the board.
                on_board = home.has_board and base_asset.post_id is None
                title = title or str((base_asset.params or {}).get("title") or "")
                base_bytes = asset_bytes(base_asset)
                if not base_bytes:
                    return err("The image you're editing couldn't be loaded — try regenerating it.")

                def _load(ref_id: UUID | None) -> bytes | None:
                    if ref_id is None:
                        return None
                    a = db.get(ContentAsset, ref_id)
                    if a is None or a.project_id != project_id:
                        return None
                    return asset_bytes(a)

                mask_bytes    = _load(request.mask_asset_id)
                style_bytes   = _load(request.style_asset_id)
                subject_bytes = _load(request.subject_asset_id)

                client = image_client_for(image_provider, image_key)
                try:
                    images = await client.edit_image(
                        request,
                        base_bytes=base_bytes,
                        mask_bytes=mask_bytes,
                        style_bytes=style_bytes,
                        subject_bytes=subject_bytes,
                    )
                except ImageAPIError as exc:
                    logger.warning("media: image edit failed: %s", exc, exc_info=True)
                    return err("Image editing failed — please try again in a moment.")

                assets = []
                for img in images:
                    asset = persist_generated_image(
                        project_id, img,
                        db=db,
                        prompt=request.prompt,
                        model=request.model.value,
                        params={
                            "edit_mode":         request.edit_mode.value if request.edit_mode else None,
                            "input_asset_id":    str(request.input_asset_id),
                            "mask_asset_id":     str(request.mask_asset_id)    if request.mask_asset_id    else None,
                            "style_asset_id":    str(request.style_asset_id)   if request.style_asset_id   else None,
                            "subject_asset_id":  str(request.subject_asset_id) if request.subject_asset_id else None,
                            "seed":              request.seed,
                            "negative_prompt":   request.negative_prompt,
                            **({"title": title} if title else {}),
                        },
                        post_id=None if on_board else home.post_id,
                        source=asset_source_for(image_provider),
                    )
                    assets.append(asset)
            if on_board:
                await to_board(assets, title, replaces=str(request.input_asset_id))

            image_blocks: list[dict] = []
            for img in images:
                b64, vmime = downscale_for_vision(img.data, img.mime_type)
                image_blocks.append(image_block(b64, vmime))
            return with_pictures(image_blocks, EditImageResult(
                asset_ids=[str(a.asset_id) for a in assets],
                asset_urls=[a.url for a in assets],
                model=request.model.value,
            ), vision=vision)
        except Exception:
            logger.exception("edit_image failed")
            return err("Image editing hit a snag — please try again.")

    return {tool.name: tool for tool in (
        MediaTool(GENERATE_IMAGE, generate_image, image_args),
        MediaTool(GENERATE_VIDEO, generate_video, video_args),
        MediaTool(EDIT_IMAGE, edit_image, edit_args),
    )}


__all__ = [
    "EDIT_IMAGE", "GENERATE_IMAGE", "GENERATE_VIDEO", "EditImageResult", "GenerateImageResult",
    "GenerateVideoResult", "MediaHome", "MediaKeys", "MediaTool", "Placed", "asset_bytes", "build_media_tools",
]
