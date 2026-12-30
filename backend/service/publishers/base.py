"""What Duct asks of a social scheduler, in Duct's words.

A scheduler (PostBridge, Zernio) is a connector the person brings: it holds
their social accounts, takes a post and its pictures, publishes it now or at
a time, and reports what it did and how it is doing. Each one says all of
that in its own vocabulary — PostBridge's numeric account ids and ``posted``,
Zernio's ObjectIds and ``published`` — and Content Studio used to speak
PostBridge's directly, so a second scheduler would have meant a second copy
of every publish path. This module is the one vocabulary they are translated
into, and the only one ``agents/content/publishing.py``, the routes and the
agent's tools read.

An adapter wraps one vendor's client (``service/post_bridge/publisher.py``,
``service/zernio/publisher.py``) and raises ``PublisherError`` for every way
the vendor can fail, so no caller catches a vendor exception. What a
scheduler can and cannot do differs, and is data on its ``PublisherSpec``
rather than a branch at a call site: which platforms it reports numbers for,
how many of a post's replies it publishes, whether it strips links on X, how
large a video it carries to each platform.

A file too large to pass through Duct (a finished video, hundreds of
megabytes) is sent by the person's own computer: ``upload_ticket`` answers
with where to PUT it, and the post then names it like any other media.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, field
from datetime import datetime
from enum import StrEnum
from typing import TYPE_CHECKING, Any, Protocol

if TYPE_CHECKING:
    from service.vendor_keys import VendorKey


class RemoteStatus(StrEnum):
    """Where a post stands at its scheduler. ``publishing`` is a post going
    out as we ask, and ``partial`` one that reached some accounts and not
    others: both count as out, because nothing changed in Duct reaches them."""

    DRAFT      = "draft"
    SCHEDULED  = "scheduled"
    PUBLISHING = "publishing"
    PUBLISHED  = "published"
    PARTIAL    = "partial"
    FAILED     = "failed"
    CANCELLED  = "cancelled"

    @property
    def is_out(self) -> bool:
        return self in (RemoteStatus.PUBLISHING, RemoteStatus.PUBLISHED, RemoteStatus.PARTIAL)


class PublisherError(Exception):
    """A scheduler refused, failed or could not be reached. ``status_code`` is
    the vendor's HTTP status, 0 when it never answered; ``message`` is its own
    words, for a person or the model to act on."""

    def __init__(self, message: str, *, status_code: int = 0, code: str = "") -> None:
        super().__init__(message)
        self.message = message
        self.status_code = status_code
        self.code = code

    @property
    def key_rejected(self) -> bool:
        return self.status_code in (401, 403)

    @property
    def not_found(self) -> bool:
        return self.status_code == 404

    @property
    def subtitles_refused(self) -> bool:
        """The scheduler would have taken the post, and refused it for its
        subtitle file alone: the same post without one can go."""
        return self.code == SUBTITLES_REFUSED


# What an adapter sets as ``PublisherError.code`` when its vendor refuses a
# post for its subtitle file, whatever the vendor calls that.
SUBTITLES_REFUSED = "subtitles_refused"


class PostAlreadyOut(Exception):
    """The scheduler has published the post, or is publishing it: nothing
    changed in Duct can reach it any more."""


@dataclass(frozen=True)
class SocialAccount:
    """One account the person connected at their scheduler. ``platform`` is
    Duct's channel id (``agents.brand.channels.Platform``), never the
    vendor's spelling."""

    id: str
    platform: str
    username: str
    display_name: str = ""
    avatar_url: str = ""
    needs_reconnect: bool = False


@dataclass(frozen=True)
class MediaRef:
    """A file the scheduler holds, as the post that uses it must name it."""

    id: str
    mime_type: str


@dataclass(frozen=True)
class UploadTicket:
    """Where the person's computer sends one file itself, and the name a post
    then calls it by. The URL carries its own short-lived permission, so no
    key of anybody's travels with it; ``headers`` are the ones the PUT must
    send, and nothing else may be added."""

    url: str
    ref: MediaRef
    headers: Mapping[str, str] = field(default_factory=dict)


@dataclass(frozen=True)
class VideoLimit:
    """The largest and longest video a scheduler carries to one platform."""

    max_bytes: int
    max_seconds: int


class Visibility(StrEnum):
    """Who can see a video once it is up, on the platforms that ask."""

    PRIVATE  = "private"
    UNLISTED = "unlisted"
    PUBLIC   = "public"


@dataclass(frozen=True)
class Subtitles:
    """What is said in a video, as a file the scheduler already holds, for a
    viewer to switch on and off. Named apart from a post's ``caption``, which
    is its words. ``language`` is the one spoken, as a BCP-47 code with a
    two-letter language ("en", "pt-BR"); the platform labels the track by it."""

    ref: MediaRef
    language: str


@dataclass(frozen=True)
class VideoDetails:
    """What a video post carries beside its description (the post's caption),
    for the platforms that have a place for it: a title, who may see it,
    tags, the picture shown before it plays (``thumbnail``, a file the
    scheduler already holds) and what is said in it (``subtitles``). An
    adapter sends each where its vendor has a field and drops the rest."""

    title: str = ""
    visibility: Visibility = Visibility.PRIVATE
    tags: tuple[str, ...] = ()
    thumbnail: MediaRef | None = None
    subtitles: Subtitles | None = None


@dataclass(frozen=True)
class Target:
    """One account a post goes to. ``platform`` may be "" where the caller
    does not know it; an adapter that needs it looks it up."""

    account_id: str
    platform: str = ""


# The frame a slide is drawn at for every platform, and the platforms whose
# feed shows a carousel at another. Instagram's feed is 4:5: a 9:16 slide is
# cut to it there, top and bottom, so a post drawn by a carousel template is
# also rendered at 4:5 and Instagram is sent that.
DEFAULT_FRAME = "1080x1920"
FRAME_FOR_PLATFORM: Mapping[str, str] = {"instagram": "1080x1350"}


@dataclass(frozen=True)
class Outgoing:
    """A post on its way to a scheduler: its words, the author's replies (the
    adapter publishes as many as its spec says), its media in order, and when.
    ``made_with_ai`` says its video was made by a model, which TikTok labels
    as AI-generated when the scheduler passes it on.

    ``media_by_size`` is the same post's media drawn at another frame, as
    (size, refs) pairs; an adapter whose spec says ``media_per_platform``
    sends a platform the set for its ``FRAME_FOR_PLATFORM``, and every other
    platform ``media``. ``video`` is set for a post that is one video with a
    title of its own (``VideoDetails``)."""

    caption: str
    targets: tuple[Target, ...]
    replies: tuple[str, ...] = ()
    media: tuple[MediaRef, ...] = ()
    scheduled_at: datetime | None = None
    tiktok_draft: bool = False
    made_with_ai: bool = False
    media_by_size: tuple[tuple[str, tuple[MediaRef, ...]], ...] = ()
    video: VideoDetails | None = None


@dataclass(frozen=True)
class Delivery:
    """What became of the post on one account. ``ok`` is None while it has
    not gone out yet."""

    account_id: str
    platform: str = ""
    ok: bool | None = None
    url: str = ""
    error: str = ""


@dataclass(frozen=True)
class RemotePost:
    id: str
    status: RemoteStatus
    scheduled_at: datetime | None = None
    deliveries: tuple[Delivery, ...] = ()
    warnings: tuple[str, ...] = ()

    @property
    def url(self) -> str:
        return next((d.url for d in self.deliveries if d.ok and d.url), "")

    @property
    def failure_reason(self) -> str:
        """The scheduler's own words for why the post did not go out, or ""
        when it gave none: its warnings, else what each account's attempt said."""
        words = [w for w in self.warnings if w] or [d.error for d in self.deliveries if d.ok is False]
        return " ".join(dict.fromkeys(w.strip() for w in words if w and w.strip()))


@dataclass(frozen=True)
class PostMetrics:
    """A post's numbers as the scheduler reports them. ``values`` holds perf
    keys ``service/content_metrics.METRIC_ALIASES`` knows, plus whatever else
    is worth keeping (the platform's link, the cover); ``ref`` is the
    scheduler's handle for these numbers, kept on the row so the next pull
    skips the lookup."""

    ref: str
    values: Mapping[str, Any]
    synced_at: str | None = None
    daily: tuple[Mapping[str, Any], ...] = ()


@dataclass(frozen=True)
class ReportedPost:
    """One row of the Analytics tab: a post on a connected account, whoever
    published it. ``remote_post_id`` ties it to a Duct post that went out
    through this scheduler, when the scheduler knows the link."""

    ref: str
    platform: str
    remote_post_id: str = ""
    title: str = ""
    url: str = ""
    cover_url: str = ""
    views: int = 0
    likes: int = 0
    comments: int = 0
    shares: int = 0
    posted_at: str | None = None
    synced_at: str | None = None


@dataclass(frozen=True)
class PublisherSpec:
    """A scheduler as Duct knows it: its name, the key a person brings for it,
    and what it can do. Every capability is per platform, because that is how
    the vendors differ.

    ``replies``: how many of a post's replies it publishes with the post, by
    platform (as a first comment, or a thread's tail); the rest are the
    author's to post by hand. ``metrics``: the platforms it reports numbers
    for; anywhere else they are typed in from the platform's own analytics.
    ``strips_links``: the platforms where it silently deletes every link from
    the post itself, which makes a link there a copy problem.
    ``ai_label``: the platforms where it passes on a video's AI-generated
    label (``Outgoing.made_with_ai``); anywhere else it is set in the app.
    ``video``: the platforms it takes a finished video for, sent from the
    person's computer through ``upload_ticket`` with its ``VideoDetails``, and
    the most it carries to each. A platform not listed is one it cannot take
    such a video for, so a scheduler with none is never offered one.
    ``thumbnails``: the platforms where it sets such a video's picture
    (``VideoDetails.thumbnail``); anywhere else the platform picks a frame.
    ``subtitles``: the platforms where it passes on such a video's subtitle
    file (``VideoDetails.subtitles``); anywhere else that file stays on the
    person's computer."""

    id: str
    label: str
    key: VendorKey
    dashboard_url: str
    replies: Mapping[str, int] = field(default_factory=dict)
    metrics: frozenset[str] = frozenset()
    strips_links: frozenset[str] = frozenset()
    ai_label: frozenset[str] = frozenset()
    # Set where the vendor says something about a platform's numbers that a
    # person has to act on (Zernio bills X's reads, so they are opt-in there).
    metrics_notes: Mapping[str, str] = field(default_factory=dict)
    # Whether one post can carry different media for each platform, so a
    # carousel goes to TikTok at 9:16 and to Instagram at 4:5 as one post.
    media_per_platform: bool = False
    video: Mapping[str, VideoLimit] = field(default_factory=dict)
    thumbnails: frozenset[str] = frozenset()
    subtitles: frozenset[str] = frozenset()

    def video_limit(self, platform: str) -> VideoLimit | None:
        return self.video.get(platform)

    def takes_thumbnail(self, platform: str) -> bool:
        return platform in self.thumbnails

    def takes_subtitles(self, platform: str) -> bool:
        return platform in self.subtitles

    def replies_for(self, platform: str) -> int:
        return self.replies.get(platform, 0)

    def reports_metrics(self, platform: str) -> bool:
        return platform in self.metrics

    def strips_links_on(self, platform: str) -> bool:
        return platform in self.strips_links

    def labels_ai_on(self, platform: str) -> bool:
        return platform in self.ai_label


class Publisher(Protocol):
    """One scheduler, opened on one person's key. Used as ``async with``."""

    spec: PublisherSpec

    async def __aenter__(self) -> Publisher: ...
    async def __aexit__(self, *exc: Any) -> None: ...

    async def list_accounts(self, platform: str | None = None) -> list[SocialAccount]: ...

    async def upload(self, data: bytes, *, name: str, mime_type: str) -> MediaRef: ...

    async def upload_ticket(self, *, name: str, mime_type: str, size: int) -> UploadTicket:
        """Where the person's computer PUTs a file of ``size`` bytes itself.
        Nothing is uploaded here; a refusal (too large, a type the scheduler
        does not take) raises."""
        ...

    async def create_post(self, post: Outgoing) -> RemotePost:
        """A refusal raises; a post the scheduler accepted and then failed
        comes back with ``status`` FAILED."""
        ...

    async def get_post(self, post_id: str) -> RemotePost:
        """Raises ``PublisherError`` with ``not_found`` when the scheduler no
        longer holds it."""
        ...

    async def update_words(self, remote: RemotePost, caption: str, replies: tuple[str, ...]) -> None:
        """New words for a post still scheduled (``remote`` is what
        ``get_post`` just returned), keeping its time."""
        ...

    async def delete_post(self, post_id: str) -> None:
        """Take a post off the queue. Gone already is fine; raises
        ``PostAlreadyOut`` for a post the scheduler already published."""
        ...

    async def fetch_metrics(self, post_id: str, *, platform: str, ref: str = "") -> PostMetrics | None:
        """The post's numbers, with its daily history where the scheduler
        keeps one; None while they have not synced yet."""
        ...

    async def reported_posts(self, *, refresh: bool = False) -> list[ReportedPost]:
        """Every post the scheduler reports numbers for, newest first."""
        ...
