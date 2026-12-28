"""Which stored pictures stand for a post, by id.

``publishing.cover_urls`` answers the same question for a card, as one address.
An app in a sandboxed frame can load no address: it asks its host for a file by
the asset's id (``duct://assets/<id>``), and a person saying yes to a carousel
needs every slide of it. The rule is ``cover_urls``'s, slide by slide:

* a slide is its latest composed render, which is the slide as it goes out;
* else the photo it shows, or each cell's, with the words still to be drawn;
* else nothing, and its headline and line say what will be there;
* a post with no structured slides (older rows) is the images linked to it, but
  a text post is its words alone.

A video is its chosen cut and the still it opens on. Only assets of the post's
own project are ever named, whatever id or address a slide holds.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass
from typing import Any
from uuid import UUID

from sqlalchemy import or_, select
from sqlmodel import Session

from agents.content.publishing import SLIDE_RENDER, render_size
from agents.content.schema import TEXT_POST_TYPE
from agents.content.video import VIDEO_POST_TYPE
from models.content import ContentAsset
from service.publishers.base import DEFAULT_FRAME

# What a post with no structured slides publishes (``cover_urls``).
_LINKED_TYPES = ("generated", "upload")


@dataclass(frozen=True)
class SlideShown:
    # One when composed or a single photo, one a cell on a collage, none yet.
    pictures: tuple[UUID, ...]
    # The picture is the finished slide, its words already on it.
    composed: bool
    headline: str
    line: str


@dataclass(frozen=True)
class PostPictures:
    slides: tuple[SlideShown, ...] = ()
    video: UUID | None = None
    still: UUID | None = None

    @property
    def cover(self) -> UUID | None:
        """What a row shows for the post: the video's still, else the first
        picture any slide has."""
        return self.still or next((s.pictures[0] for s in self.slides if s.pictures), None)


def _uuid(value: Any) -> UUID | None:
    try:
        return UUID(str(value))
    except ValueError:
        return None


def _slides_of(post: Any) -> list[dict]:
    return [s for s in post.slides if isinstance(s, dict)] if isinstance(post.slides, list) else []


def _cells(slide: dict) -> list[dict]:
    """What a slide draws its photos from: its cells, or the slide itself."""
    items = slide.get("items")
    return [i for i in items if isinstance(i, dict)] if isinstance(items, list) and items else [slide]


def _video_of(post: Any) -> dict:
    return post.video if post.post_type == VIDEO_POST_TYPE and isinstance(post.video, dict) else {}


def _named(posts: Iterable[Any]) -> tuple[set[UUID], set[str]]:
    """Every asset the posts point at, by id and by address."""
    ids: set[UUID | None] = set()
    urls: set[str] = set()
    for post in posts:
        for cell in [c for s in _slides_of(post) for c in _cells(s)]:
            ids.add(_uuid(cell.get("image_asset_id")))
            urls.add(str(cell.get("image_url") or ""))
        video = _video_of(post)
        ids.add(_uuid(video.get("asset_id")))
        urls.add(str(video.get("first_frame_url") or ""))
    return ids - {None}, urls - {""}


def pictures_of(db: Session, project_id: UUID, posts: Iterable[Any]) -> dict[UUID, PostPictures]:
    """The pictures of each post. Rows with ``id``, ``post_type``, ``slides``
    and ``video``, all of ``project_id``."""
    posts = list(posts)
    if not posts:
        return {}
    ids, urls = _named(posts)
    assets = db.execute(
        select(
            ContentAsset.id, ContentAsset.post_id, ContentAsset.asset_type, ContentAsset.url, ContentAsset.mime_type, ContentAsset.params,
        )
        .where(
            ContentAsset.project_id == project_id,
            or_(ContentAsset.post_id.in_([p.id for p in posts]), ContentAsset.id.in_(ids), ContentAsset.url.in_(urls)),
        )
        .order_by(ContentAsset.created_at, ContentAsset.id)
    ).all()
    videos = {a.id for a in assets if (a.mime_type or "").startswith("video/")}
    images = {a.id for a in assets if a.url} - videos
    # Oldest first, so the latest of two wins.
    by_url = {a.url: a.id for a in assets if a.id in images}
    renders: dict[tuple[UUID, str], UUID] = {}
    linked: dict[UUID, list[UUID]] = {}
    for a in assets:
        if a.id not in images or a.post_id is None:
            continue
        slide_id = (a.params or {}).get("slide_id")
        if a.asset_type == SLIDE_RENDER and slide_id:
            if render_size(a) == DEFAULT_FRAME:
                renders[(a.post_id, str(slide_id))] = a.id
        elif a.asset_type in _LINKED_TYPES:
            linked.setdefault(a.post_id, []).append(a.id)

    def photo(cell: dict) -> UUID | None:
        # The address is what every screen draws. The id is a second way to
        # the same file, and with no address the slide shows no picture.
        url = str(cell.get("image_url") or "")
        if not url:
            return None
        own = _uuid(cell.get("image_asset_id"))
        return by_url.get(url) or (own if own in images else None)

    def slide_of(post: Any, slide: dict) -> SlideShown:
        cells = _cells(slide)
        labels = " · ".join(str(c.get("label") or "").strip() for c in cells if c is not slide and c.get("label"))
        render = renders.get((post.id, str(slide.get("slide_id") or "")))
        return SlideShown(
            pictures=(render,) if render else tuple(p for c in cells if (p := photo(c)) is not None),
            composed=render is not None,
            headline=str(slide.get("headline") or ""),
            line=str(slide.get("subtext") or labels),
        )

    out = {}
    for post in posts:
        if post.post_type == VIDEO_POST_TYPE:
            video = _video_of(post)
            cut = _uuid(video.get("asset_id"))
            out[post.id] = PostPictures(
                video=cut if cut in videos else None, still=by_url.get(str(video.get("first_frame_url") or "")),
            )
            continue
        slides = tuple(slide_of(post, s) for s in _slides_of(post))
        if not slides and post.post_type != TEXT_POST_TYPE:
            # Sent as they are, so there is nothing left to draw on them. A
            # text post sends none (``publishing.is_text_only``).
            slides = tuple(SlideShown((a,), True, "", "") for a in linked.get(post.id, []))
        out[post.id] = PostPictures(slides)
    return out


__all__ = ["PostPictures", "SlideShown", "pictures_of"]
