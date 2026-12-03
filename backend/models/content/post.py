"""Individual content post persistence model."""

from __future__ import annotations

from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import Column, ForeignKey, Index, Integer, String, Text, UniqueConstraint
from models.columns import json_column, utc_datetime
from sqlmodel import Field, SQLModel
from utils.dates import utcnow


# The carousel template new posts are drawn with (app/src/artifacts/carousel),
# as an artifact reference with a version range.
CAROUSEL_TEMPLATE = "duct/artifacts/carousel@^1"


class ContentPost(SQLModel, table=True):
    __tablename__ = "content_posts"
    __table_args__ = (
        UniqueConstraint("project_id", "post_dir_slug", name="uq_content_posts_project_slug"),
        Index("ix_content_posts_project_status", "project_id", "status"),
    )

    id: UUID = Field(default_factory=uuid4, primary_key=True, nullable=False)
    project_id: UUID = Field(
        sa_column=Column(
            ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
        )
    )
    plan_id: UUID | None = Field(
        default=None,
        sa_column=Column(ForeignKey("content_plans.id", ondelete="SET NULL"), nullable=True),
    )
    post_dir_slug: str = Field(sa_column=Column(String, nullable=False))

    pillar: str = Field(default="", sa_column=Column(String, nullable=False, server_default=""))
    topic: str = Field(default="", sa_column=Column(String, nullable=False, server_default=""))
    topic_id: int | None = Field(default=None, sa_column=Column(Integer, nullable=True))
    post_type: str = Field(default="slideshow", sa_column=Column(String, nullable=False, server_default="slideshow"))
    # The format this post was built with. Posts link to the format library by
    # this FK only (the legacy free-text format_style selector was removed).
    format_id: UUID | None = Field(
        default=None,
        sa_column=Column(
            ForeignKey("content_formats.id", ondelete="SET NULL"), nullable=True, index=True
        ),
    )
    avatar_id: UUID | None = Field(
        default=None,
        sa_column=Column(ForeignKey("content_avatars.id", ondelete="SET NULL"), nullable=True),
    )

    slide_count: int = Field(default=0, sa_column=Column(Integer, nullable=False, server_default="0"))
    status: str = Field(default="pending", sa_column=Column(String, nullable=False, server_default="pending"))

    # Overall layout family (full-bleed | text-only | collage | before-after |
    # editorial). Denormalised from the format so render is self-contained.
    layout: str = Field(default="full-bleed", sa_column=Column(String, nullable=False, server_default="full-bleed"))
    # Structured per-slide content authored by the agent — the SOURCE OF TRUTH.
    # slides_html below is DERIVED from this by the template renderer. Each entry
    # carries copy, the image prompt, and (once generated) image_url +
    # image_prompt_used for staleness. See agents/content/schema.py:Slide.
    slides: list = Field(
        default_factory=list,
        sa_column=Column(json_column(), nullable=False, server_default="[]"),
    )
    slides_html: str = Field(default="", sa_column=Column(Text, nullable=False, server_default=""))
    # Each slide's earlier states, keyed by slide_id, oldest first and capped
    # (agents/content/slide_versions.py), so "go back to the last one" is a
    # restore and not a regeneration. Not shown to the agent.
    slide_versions: dict = Field(
        default_factory=dict,
        sa_column=Column(json_column(), nullable=False, server_default="{}"),
    )
    # Which carousel template draws this post's slides. A post made before
    # templates has "", and the old slide engine (agents/content/templates.py)
    # still draws it, so a post that went out never redraws differently from
    # what was sent. A new post takes the current template.
    carousel_template: str = Field(
        default=CAROUSEL_TEMPLATE,
        sa_column=Column(String, nullable=False, server_default=""),
    )
    # The project's version of that template when the post was made: its
    # colours and headline typeface (agents/content/carousel_brand.py), or
    # None for the template's own look. Kept on the post, so changing the
    # brand later never redraws a post half in the old look and half in the
    # new one.
    carousel_look: dict | None = Field(
        default=None,
        sa_column=Column(json_column(), nullable=True),
    )
    # The post's words on every platform: a TikTok caption, the tweet, the
    # LinkedIn post. A text post (post_type "text") is this, with no slides.
    # Its limit is the channel's, in agents/content/channels.RULES.
    caption: str = Field(default="", sa_column=Column(Text, nullable=False, server_default=""))
    # The author's own follow-ups under the post, in order: an X reply or
    # thread, a LinkedIn or Threads first comment. How many publish with the
    # post is the channel's rule (PostBridge posts one, as first_comment, on X
    # and Threads); the rest are for the author to paste.
    replies: list = Field(
        default_factory=list,
        sa_column=Column(json_column(), nullable=False, server_default="[]"),
    )
    hashtags: list = Field(
        default_factory=list,
        sa_column=Column(json_column(), nullable=False, server_default="[]"),
    )
    # A platform's title field where it has one: a TikTok photo post, a
    # YouTube video, a LinkedIn document. Was tiktok_title.
    title: str = Field(default="", sa_column=Column(String, nullable=False, server_default=""))
    hook_type: str = Field(default="", sa_column=Column(String, nullable=False, server_default=""))
    hook_text: str = Field(default="", sa_column=Column(Text, nullable=False, server_default=""))
    hook_emotion: str = Field(default="", sa_column=Column(Text, nullable=False, server_default=""))
    save_cta: str = Field(default="", sa_column=Column(Text, nullable=False, server_default=""))
    bridge_text: str = Field(default="", sa_column=Column(Text, nullable=False, server_default=""))
    image_prompts: list = Field(
        default_factory=list,
        sa_column=Column(json_column(), nullable=False, server_default="[]"),
    )
    audio_note: str = Field(default="", sa_column=Column(Text, nullable=False, server_default=""))
    strategic_note: str = Field(default="", sa_column=Column(Text, nullable=False, server_default=""))
    visual_brief: str = Field(default="", sa_column=Column(Text, nullable=False, server_default=""))
    emotional_arc: str = Field(default="", sa_column=Column(Text, nullable=False, server_default=""))
    camera_ref_pool: str = Field(default="", sa_column=Column(String, nullable=False, server_default=""))
    platforms: list = Field(
        default_factory=list,
        sa_column=Column(json_column(), nullable=False, server_default="[]"),
    )

    posted_at: datetime | None = Field(default=None, sa_column=Column(utc_datetime(), nullable=True))
    # When the post is scheduled to publish (set via the publish flow). Drives
    # the calendar/week placement and the "scheduled" date badge.
    scheduled_at: datetime | None = Field(default=None, sa_column=Column(utc_datetime(), nullable=True))
    # Where the published post lives, on whichever platform. Was tiktok_url.
    published_url: str = Field(default="", sa_column=Column(String, nullable=False, server_default=""))
    # Provenance: "duct" when the post went out through our system (Duct publish
    # flow or a migrated MaxAura plan); "" / "external" when it appeared on the
    # account from elsewhere (TikTok Studio, PostBridge dashboard).
    published_via: str = Field(default="", sa_column=Column(String, nullable=False, server_default=""))
    # The scheduler that holds the post once Duct sent it (PublisherSpec.id:
    # "post_bridge", "zernio"), and its ids there: the post's, and the handle
    # its numbers are read by. Only that scheduler can change, cancel or
    # report on the post, so it is stored with it rather than read off
    # whichever scheduler the project uses now.
    publisher: str = Field(default="", sa_column=Column(String, nullable=False, server_default=""))
    publisher_post_id: str = Field(default="", sa_column=Column(String, nullable=False, server_default=""))
    publisher_metrics_id: str = Field(default="", sa_column=Column(String, nullable=False, server_default=""))

    perf: dict = Field(
        default_factory=dict,
        sa_column=Column(json_column(), nullable=False, server_default="{}"),
    )
    daily_perf: list = Field(
        default_factory=list,
        sa_column=Column(json_column(), nullable=False, server_default="[]"),
    )
    # The latest pre-publish review the agent scored (PublishAssessment), NULL
    # until one runs. Read through agents/content/assessment.reassess, never
    # served raw: its checks are recomputed against the post as it is now.
    last_assessment: dict | None = Field(
        default=None,
        sa_column=Column(json_column(), nullable=True),
    )
    notes: str = Field(default="", sa_column=Column(Text, nullable=False, server_default=""))
    # The TikTok this post was cloned from (issue #222): the saved
    # discovered_reference asset, its URL and author, why it worked, and the
    # clone's FIT × PROOF call. None for a post that was not cloned. Written
    # by submit_post_draft only; see agents/content/schema.clone_source.
    clone_source: dict | None = Field(default=None, sa_column=Column(json_column(), nullable=True))
    # The clip a video post publishes (issue #284): which asset, where it
    # lives, and how it was made — agents/content/video.cut_of. None until the
    # agent makes one. Every take stays a content_assets row with a video/*
    # type; this names the chosen one. Not the video_url / video_asset_id
    # columns a June branch left in one database: those names are taken there.
    video: dict | None = Field(default=None, sa_column=Column(json_column(), nullable=True))

    created_at: datetime = Field(
        default_factory=utcnow,
        sa_column=Column(utc_datetime(), nullable=False),
    )
    updated_at: datetime = Field(
        default_factory=utcnow,
        sa_column=Column(utc_datetime(), nullable=False),
    )
