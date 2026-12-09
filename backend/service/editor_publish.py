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
   description, tags and visibility they saw, and the row records it.

Nothing here runs without that click: no agent tool and no MCP tool reaches
``publish`` (backend/AGENTS.md, "Schedulers").
"""

from __future__ import annotations

import posixpath
from dataclasses import asdict, dataclass
from urllib.parse import urlsplit
from uuid import UUID

from sqlmodel import Session

from agents.content.channels import resolve
from agents.content.publishing import linked_accounts
from models.auth import User
from models.content.social_link import ContentSocialLink
from models.editor import EditorVideo, PublishState
from models.project import Project
from service import editor as videos
from service.publishers.base import (
    MediaRef,
    Outgoing,
    Publisher,
    PublisherError,
    PublisherSpec,
    RemotePost,
    RemoteStatus,
    Target,
    VideoDetails,
    VideoLimit,
    Visibility,
)
from service.publishers.registry import all_specs, connected_specs, publisher_for
from service.vendor_keys import VendorNotConnected

# Where a long, wide cut goes. Shorts, Reels and TikTok take a vertical clip,
# which Editor Studio does not make yet (#599, phase 3); when it does, this is
# the line that grows, and every scheduler that lists the platform follows.
LONG_VIDEO_PLATFORMS: tuple[str, ...] = ("youtube",)

# The containers the render helper writes, as the type an upload names.
_MIME = {".mp4": "video/mp4", ".mov": "video/quicktime"}


@dataclass(frozen=True)
class Destination:
    """One linked account a finished video can go to, with the most its
    scheduler carries there."""

    link_id: str
    platform: str
    platform_label: str
    username: str
    publisher: str
    publisher_label: str
    max_bytes: int
    max_seconds: int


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


async def send(
    pub: Publisher, publish: dict, target: Target, *,
    title: str, description: str, tags: list[str], visibility: Visibility,
) -> RemotePost:
    """Create the post for the file the computer sent. A refusal raises
    ``PublisherError``; a post accepted and then failed comes back FAILED."""
    media = publish["media"]
    async with pub:
        return await pub.create_post(Outgoing(
            caption=description,
            targets=(target,),
            media=(MediaRef(id=media["id"], mime_type=media["mime_type"]),),
            video=VideoDetails(title=title, visibility=visibility, tags=tuple(tags)),
        ))


async def ask_status(pub: Publisher, post_id: str) -> RemotePost | None:
    """What became of a post still going up; None when the scheduler no
    longer holds it or cannot be reached, which leaves the row as it was."""
    try:
        async with pub:
            return await pub.get_post(post_id)
    except PublisherError:
        return None


def record(
    db: Session, video: EditorVideo, user: User, remote: RemotePost, *, title: str, visibility: Visibility,
) -> EditorVideo:
    return videos.record_publish(
        db, video, user,
        state=state_of(remote), post_id=remote.id, url=remote.url, reason=remote.failure_reason,
        title=title, visibility=visibility.value,
    )


def settle(db: Session, video: EditorVideo, remote: RemotePost) -> EditorVideo:
    return videos.settle_publish(db, video, state=state_of(remote), url=remote.url, reason=remote.failure_reason)

