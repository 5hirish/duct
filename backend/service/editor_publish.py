"""Sending a finished Editor Studio video out through a scheduler (issue #599).

The file is on the person's computer and is far too large to pass through
Duct, so it never does. Three steps, each asked for by the page:

1. ``destinations``: the accounts this project linked whose scheduler can
   carry a long video to their platform. Which scheduler can is data on its
   ``PublisherSpec.video``, so nothing here names one.
2. ``ticket``: the scheduler says where to PUT the file, on the project
   owner's key. The page hands that to the desktop shell and the person's
   computer sends the file there itself. The scheduler's name for the file is
   kept on the video row, never trusted back from the page.
3. ``publish``: a member's click. The post is created with the title,
   description, tags, visibility and picture they saw, and the row records
   it. The picture is a frame the computer took, a small JPEG, and the
   caption file is the text the render wrote beside the video: the two files
   that do pass through here, on their way to the scheduler.

Nothing here runs without that click: no agent tool and no MCP tool reaches
``publish`` (backend/AGENTS.md, "Schedulers").

Once it is up, the video's views are read back from the scheduler when the
video is read, at most once per ``VIEWS_FRESH_FOR``, and kept on its
``publish`` record with when they were read (``views_due``, ``ask_views``).
"""

from __future__ import annotations

import asyncio
import logging
import posixpath
from dataclasses import asdict, dataclass
from datetime import timedelta
from urllib.parse import urlsplit
from uuid import UUID

from sqlmodel import Session

from agents.brand.channels import resolve
from agents.content.publishing import linked_accounts
from models.auth import User
from models.content.social_link import ContentSocialLink
from models.editor import EditorVideo, PublishState
from models.project import Project
from service import editor as videos
from service.content_metrics import metric_value
from service.publishers.base import (
    MediaRef,
    Outgoing,
    Publisher,
    PublisherError,
    PublisherSpec,
    RemotePost,
    RemoteStatus,
    Subtitles,
    Target,
    VideoDetails,
    VideoLimit,
    Visibility,
)
from service.publishers.registry import all_specs, connected_specs, publisher_for, spec_for
from service.vendor_keys import VendorNotConnected
from utils.dates import parse_iso, utcnow

logger = logging.getLogger(__name__)

# Where a long, wide cut goes. Shorts, Reels and TikTok take a vertical clip,
# which Editor Studio does not make yet (#599, phase 3); when it does, this is
# the line that grows, and every scheduler that lists the platform follows.
LONG_VIDEO_PLATFORMS: tuple[str, ...] = ("youtube",)

# The containers the render helper writes, as the type an upload names.
_MIME = {".mp4": "video/mp4", ".mov": "video/quicktime"}

# A video's picture as the helper takes it (its `stills` job writes JPEG).
THUMBNAIL_MIME = "image/jpeg"
_THUMBNAIL_NAME = "thumbnail.jpg"

# A video's caption file as the helper writes it beside a render: SubRip text.
CAPTIONS_MIME = "application/x-subrip"
_CAPTIONS_NAME = "captions.srt"

# How long a video's view count is kept before its scheduler is asked again.
# The scheduler that carries a video today refreshes its own posts' numbers
# about hourly (its adapter's ``reported_posts``), so asking sooner reads the same.
VIEWS_FRESH_FOR = timedelta(hours=1)
# A read of the video waits this long for the count and then goes without it,
# so a slow scheduler never holds the page up for a number it can show later.
VIEWS_WAIT_SECONDS = 5.0


@dataclass(frozen=True)
class Destination:
    """One linked account a finished video can go to, with the most its
    scheduler carries there, and whether it sets the video's picture and
    passes on its caption file."""

    link_id: str
    platform: str
    platform_label: str
    username: str
    publisher: str
    publisher_label: str
    max_bytes: int
    max_seconds: int
    thumbnail: bool
    captions: bool


def _carries(spec: PublisherSpec) -> dict[str, VideoLimit]:
    return {p: limit for p, limit in spec.video.items() if p in LONG_VIDEO_PLATFORMS}


def carriers() -> list[str]:
    """The schedulers that can carry a long video at all, by name: what the
    page offers someone who has none connected."""
    return [spec.label for spec in all_specs() if _carries(spec)]


def _destination(link: ContentSocialLink, spec: PublisherSpec) -> Destination | None:
    channel = resolve(link.platform)
    limit = _carries(spec).get(channel.id)
    if limit is None:
        return None
    return Destination(
        link_id=str(link.id), platform=channel.id, platform_label=channel.label, username=link.username,
        publisher=spec.id, publisher_label=spec.label, max_bytes=limit.max_bytes, max_seconds=limit.max_seconds,
        thumbnail=spec.takes_thumbnail(channel.id), captions=spec.takes_subtitles(channel.id),
    )


def destinations(db: Session, project: Project) -> list[Destination]:
    connected = {spec.id: spec for spec in connected_specs(project.user_id, db)}
    found = []
    for link in linked_accounts(db, project.id):
        spec = connected.get(link.publisher)
        made = _destination(link, spec) if spec else None
        if made is not None:
            found.append(made)
    return found


def options(db: Session, project: Project) -> dict:
    """What the publish card needs before anything is sent: where the video
    can go, and what to say when it can go nowhere."""
    connected = connected_specs(project.user_id, db)
    return {
        "destinations": [asdict(d) for d in destinations(db, project)],
        "carriers": carriers(),
        "connected": [spec.label for spec in connected if _carries(spec)],
    }


def wire(publish: dict | None) -> dict | None:
    """A video's way out as the page sees it: everything but the scheduler's
    name for the file, which only this module uses."""
    return {k: v for k, v in publish.items() if k != "media"} if publish else None


def _chosen(db: Session, project: Project, link_id: str) -> Destination:
    for found in destinations(db, project):
        if found.link_id == link_id:
            return found
    raise videos.EditorConflict("no_destination", "that account cannot take this video")


def check_fits(destination: Destination, *, seconds: float, size: int) -> None:
    if seconds > destination.max_seconds:
        raise videos.EditorConflict("too_long", "the video is longer than the scheduler carries")
    if size > destination.max_bytes:
        raise videos.EditorConflict("too_large", "the file is larger than the scheduler carries")


def _open(db: Session, project: Project, publisher_id: str) -> Publisher:
    try:
        return publisher_for(project.user_id, publisher_id, db)
    except VendorNotConnected as exc:
        raise videos.EditorConflict("no_destination", str(exc)) from exc


@dataclass(frozen=True)
class Ticket:
    """What the page hands the desktop shell: where the file goes and the
    headers the PUT carries. ``host`` is the URL's, for the shell's own
    question to the person."""

    url: str
    headers: dict[str, str]
    host: str


def prepare(db: Session, project: Project, video: EditorVideo, *, link_id: str, size: int) -> tuple[Destination, str, str]:
    """Check the video can go to ``link_id`` before any scheduler is asked:
    the destination, and the file's name and type."""
    render = videos.rendered_of(video)
    destination = _chosen(db, project, link_id)
    check_fits(destination, seconds=float(render.get("seconds") or 0), size=size)
    name = posixpath.basename(render["out"])
    mime = _MIME.get(posixpath.splitext(name)[1].lower())
    if mime is None:
        raise videos.EditorConflict("unsupported", "the scheduler does not take this kind of file")
    return destination, name, mime


async def ask_ticket(pub: Publisher, *, name: str, mime: str, size: int) -> tuple[Ticket, MediaRef]:
    """Ask the scheduler where the file goes. The URL must be one a computer
    can be sent to safely: https, with a host."""
    async with pub:
        ticket = await pub.upload_ticket(name=name, mime_type=mime, size=size)
    parts = urlsplit(ticket.url)
    if parts.scheme != "https" or not parts.hostname:
        raise PublisherError("The scheduler answered with an upload address Duct will not use.", code="bad_ticket")
    return Ticket(url=ticket.url, headers=dict(ticket.headers), host=parts.hostname), ticket.ref


def open_for(db: Session, project: Project, destination: Destination) -> Publisher:
    return _open(db, project, destination.publisher)


def open_held(db: Session, project: Project, publish: dict) -> Publisher:
    """The scheduler holding a video that was sent or posted."""
    return _open(db, project, publish.get("publisher", ""))


def target_of(db: Session, publish: dict) -> Target:
    try:
        link = db.get(ContentSocialLink, UUID(str(publish.get("link_id"))))
    except ValueError:
        link = None
    if link is None:
        raise videos.EditorConflict("no_destination", "the account was unlinked since the file was sent")
    return Target(account_id=link.external_account_id, platform=resolve(link.platform).id)


_STATE = {
    RemoteStatus.PUBLISHED: PublishState.PUBLISHED,
    RemoteStatus.PARTIAL: PublishState.PUBLISHED,
    RemoteStatus.FAILED: PublishState.FAILED,
    RemoteStatus.CANCELLED: PublishState.FAILED,
}


def state_of(remote: RemotePost) -> PublishState:
    """A video is one post to one account, so it is up, failed, or on its way."""
    return _STATE.get(remote.status, PublishState.PUBLISHING)


@dataclass(frozen=True)
class CaptionFile:
    """The caption file beside a render, as the page read it off the person's
    computer, and the language the person said is spoken in it."""

    text: str
    language: str


async def _hand_over(pub: Publisher, captions: CaptionFile) -> Subtitles | None:
    """Give the scheduler the caption file, for one post. None when it would
    not take it: the video took minutes to send and still goes up, and the
    file is beside it on the person's computer to add by hand."""
    try:
        ref = await pub.upload(captions.text.encode(), name=_CAPTIONS_NAME, mime_type=CAPTIONS_MIME)
    except PublisherError as exc:
        logger.warning("editor: the scheduler did not take a caption file (%s)", exc.code or exc.status_code)
        return None
    return Subtitles(ref=ref, language=captions.language)


async def send(
    pub: Publisher, publish: dict, target: Target, *,
    title: str, description: str, tags: list[str], visibility: Visibility,
    thumbnail: bytes | None = None, captions: CaptionFile | None = None,
) -> tuple[RemotePost, str]:
    """Create the post for the file the computer sent: the post, and the
    language of the captions that went with it ("" when none did).

    ``thumbnail`` is the picture the person chose, a JPEG, and ``captions``
    the caption file of the render. Each goes to the scheduler first, for
    this post only, and is dropped where the scheduler has no place for it
    there. The video outranks its captions: a post refused for its caption
    file is asked for once more without one. Any other refusal raises
    ``PublisherError``; a post accepted and then failed comes back FAILED."""
    media = publish["media"]
    spec = spec_for(publish.get("publisher"))

    def post(cover: MediaRef | None, said: Subtitles | None) -> Outgoing:
        return Outgoing(
            caption=description,
            targets=(target,),
            media=(MediaRef(id=media["id"], mime_type=media["mime_type"]),),
            video=VideoDetails(title=title, visibility=visibility, tags=tuple(tags), thumbnail=cover, subtitles=said),
        )

    async with pub:
        cover = None
        if thumbnail and spec and spec.takes_thumbnail(target.platform):
            cover = await pub.upload(thumbnail, name=_THUMBNAIL_NAME, mime_type=THUMBNAIL_MIME)
        said = None
        if captions and spec and spec.takes_subtitles(target.platform):
            said = await _hand_over(pub, captions)
        try:
            return await pub.create_post(post(cover, said)), said.language if said else ""
        except PublisherError as exc:
            if said is None or not exc.subtitles_refused:
                raise
            logger.warning("editor: the scheduler refused a caption file; the video goes up without it")
        return await pub.create_post(post(cover, None)), ""


async def ask_status(pub: Publisher, post_id: str) -> RemotePost | None:
    """What became of a post still going up; None when the scheduler no
    longer holds it or cannot be reached, which leaves the row as it was."""
    try:
        async with pub:
            return await pub.get_post(post_id)
    except PublisherError:
        return None


def record(
    db: Session, video: EditorVideo, user: User, remote: RemotePost, *,
    title: str, visibility: Visibility, captions: str = "",
) -> EditorVideo:
    """``captions`` is the language of the caption file that went with the post, "" when none did."""
    return videos.record_publish(
        db, video, user,
        state=state_of(remote), post_id=remote.id, url=remote.url, reason=remote.failure_reason,
        title=title, visibility=visibility.value, captions=captions,
    )


def settle(db: Session, video: EditorVideo, remote: RemotePost) -> EditorVideo:
    return videos.settle_publish(db, video, state=state_of(remote), url=remote.url, reason=remote.failure_reason)


def views_due(publish: dict | None) -> bool:
    """Whether a video's views are worth asking for: it is up, its scheduler
    reports numbers for the platform, and the count on record was read longer
    than ``VIEWS_FRESH_FOR`` ago, or never."""
    if not publish or publish.get("state") != PublishState.PUBLISHED.value or not publish.get("post_id"):
        return False
    spec = spec_for(publish.get("publisher"))
    if not spec or not spec.reports_metrics(publish.get("platform", "")):
        return False
    read = parse_iso(publish.get("views_read_at"))
    return read is None or utcnow() - read >= VIEWS_FRESH_FOR


async def ask_views(pub: Publisher, publish: dict) -> int | None:
    """How often the video was watched, as its scheduler reports it. None
    where it has not synced the numbers yet, fails, answers in a shape Duct
    does not read, or takes longer than ``VIEWS_WAIT_SECONDS``: an unknown
    count is shown as nothing, never as zero."""

    async def read():
        async with pub:
            return await pub.fetch_metrics(publish["post_id"], platform=publish.get("platform", ""))

    try:
        got = await asyncio.wait_for(read(), VIEWS_WAIT_SECONDS)
    except (PublisherError, TimeoutError, ValueError):
        return None
    views = metric_value(got.values, "views") if got else None
    return int(views) if views is not None else None


def note_views(db: Session, video: EditorVideo, post_id: str, views: int | None) -> EditorVideo:
    """Keep what ``ask_views`` found, unless the video went out again while
    it asked: that count is of another post."""
    if (video.publish or {}).get("post_id") != post_id:
        return video
    return videos.record_views(db, video, views)

