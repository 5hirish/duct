"""Pydantic schemas + dataclasses for the Content Studio agent.

Two groups:
  - Domain shapes — ported from nomadapps/marketing/app/src/types.ts
    (Character, Day, Avatar, AppContext → ContentBrandContext). A post's
    ``perf`` has no schema here: its keys are service/content_metrics.py's.
  - Wire shapes — request/session models the route layer uses.
  - Sub-agent output schemas — TopicCandidates, PostDraft, PlanDraft.
    Used inside writer @tools to validate JSON the orchestrator passes in.
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
from datetime import date
from enum import StrEnum
from typing import Any, Literal, get_args
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator

from agents.core.session import BaseAgentSession

from agents.content.channels import Platform
from agents.content.feed import DayBrief, DaySource, FeedOptions, SetAside
from agents.content.plan_period import MAX_PLAN_DAYS
from agents.content.voice_rules import VoiceRules
from agents.models import AspectRatio, ImageModel, Provider
from agents.preferences import UserPreferences


# ---------------------------------------------------------------------------
# Domain shapes (ports of marketing/app/src/types.ts)
# ---------------------------------------------------------------------------


class Character(BaseModel):
    """Persona narrating the 30-day plan; written into ContentPlan.character."""

    model_config = ConfigDict(extra="forbid")

    name: str = ""
    age_range: str = ""
    look: str = ""
    voice: str = ""
    notes: str = ""


class Day(BaseModel):
    """One entry in ContentPlan.days[] — an ordered content item for the month.

    Items are ordered by their position in the list; there is no day number.
    The calendar lays them out on sequential dates from the 1st of the month.

    extra="ignore": stored/legacy day objects may carry extra planning fields
    (notes, hook_text, save_cta, a legacy `day` index) that this shape doesn't
    model — tolerate and drop them rather than failing validation.
    """

    model_config = ConfigDict(extra="ignore")

    topic_id: int | str | None = None
    topic: str = ""
    pillar: str = ""
    status: Literal["pending", "draft", "posted", "discarded"] = "pending"
    post_type: Literal["slideshow", "video", "image", "text"] = "slideshow"
    post_id: UUID | None = None
    format_slug: str = ""   # which library format to build with (e.g. "ugc-carousel")
    avatar_id: UUID | None = None
    platforms: list[Platform] = Field(default_factory=lambda: [Platform.TIKTOK])
    # The bet this slot makes. Declared rather than left to extra="ignore",
    # which would drop them on the way in: the next plan grades them against
    # the post's completion and saves (agents/content/performance.py). Plain
    # strings, not enums — Gemini refuses an enum with an empty member.
    hook_type: str = Field("", description="The hook family this post bets on, e.g. curiosity_gap.")
    funnel_stage: str = Field("", description="awareness, consideration or conversion.")
    objective: str = Field("", description="The one thing this post should drive, e.g. saves, follows, clicks.")
    # The prompt asked for these for months and extra="ignore" dropped them on
    # the way in, so every plan's emotion arc and series were invented by the
    # model and lost by the schema. Declared, they reach the board and the next
    # review.
    hook_emotion: str = Field("", description="The emotion the hook opens on, e.g. curiosity, frustration, relief.")
    series: str = Field("", description="The micro-series this day belongs to, e.g. 'S2: Capsule reset, 3/4'; empty for a standalone post.")
    experiment: str = Field("", description="Set when this day is one of the plan's named test slots, e.g. 'image format test'.")
    # A re-cut (agents/content/performance.recuts): a published video that
    # lost most people in its first 3 seconds keeps its topic, and its next
    # post changes only how it opens. One post tells nothing about a topic
    # whose opening never got a viewer to second 3.
    recut_of: UUID | None = Field(
        None, description="A re-cut only: the id of the published video this day posts again with a new opening.",
    )
    opening: str = Field(
        "", max_length=200,
        description="A re-cut only: the new opening, verbatim, one of the unused openings listed for that post.",
    )

    @field_validator("recut_of", mode="before")
    @classmethod
    def _no_recut(cls, value: object) -> object:
        # A model fills every field it is shown, and "" is how most of them
        # say "not a re-cut": refusing it failed a whole plan over a blank.
        return None if isinstance(value, str) and not value.strip() else value
    # What a day planned from shipped work stands on (agents/content/feed.py):
    # the refs the feed listed, each filled with its title and link before the
    # proposal goes out. Empty for a day planned from goals.
    sources: list[DaySource] = Field(
        default_factory=list,
        description="Plans from shipped work only: the feed refs this day's story stands on. Empty otherwise.",
    )
    # What the draft run gets of the story: the plan read the pull requests,
    # the writer cannot, so the day carries what was read (feed.DayBrief).
    brief: DayBrief = Field(
        default_factory=DayBrief,
        description="Plans from shipped work only: the story its writer needs. Empty otherwise.",
    )


# The post types a plan allocates across, read off Day so there is one list.
POST_TYPES: tuple[str, ...] = get_args(Day.model_fields["post_type"].annotation)
# A text post is words first — X, LinkedIn — and is bound to a text channel,
# so it is never a type a visual plan "explores" on TikTok.
TEXT_POST_TYPE = "text"
VISUAL_POST_TYPES: tuple[str, ...] = tuple(t for t in POST_TYPES if t != TEXT_POST_TYPE)


class AvatarRefCell(BaseModel):
    model_config = ConfigDict(extra="forbid")

    asset_id: UUID | None = None
    url: str = ""
    description: str = ""


class Avatar(BaseModel):
    """Per-project on-camera persona — ports marketing types.ts Avatar."""

    model_config = ConfigDict(extra="forbid")

    name: str
    description: str = ""
    face_refs: list[AvatarRefCell] = Field(default_factory=list)
    body_refs: list[AvatarRefCell] = Field(default_factory=list)


class AppFeature(BaseModel):
    """A thing the product does that a post can show, e.g. 'onboarding', 'reports'."""

    model_config = ConfigDict(extra="forbid")

    id: str
    name: str
    description: str = ""


class ContentPillar(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    name: str
    description: str = ""
    research_hint: str | None = None


class ContentVisualAssets(BaseModel):
    model_config = ConfigDict(extra="forbid")

    logo_url: str = ""
    background_urls: list[str] = Field(default_factory=list)
    primary_color: str = ""
    secondary_color: str = ""
    style: str = ""


class ContentBrandContext(BaseModel):
    """Top-level brand snapshot the orchestrator references in every prompt."""

    model_config = ConfigDict(extra="forbid")

    project_id: UUID
    project_name: str = ""
    slug: str = ""
    tagline: str = ""
    description: str = ""
    url: str = ""
    audience: str = ""
    brand_voice: str = ""
    tone: str = ""
    value_prop: str = ""
    content_goal: str = ""
    do_say: str = ""
    do_not_say: str = ""
    # The language every plan, brief and post is written in (Brand tab); empty
    # follows the language of the brand's own description, as before.
    content_language: str = ""
    features: list[AppFeature] = Field(default_factory=list)
    pillars: list[ContentPillar] = Field(default_factory=list)
    visual: ContentVisualAssets = Field(default_factory=ContentVisualAssets)
    # Where the brand posts, as Platform values: the person's choice in the
    # Accounts tab, the crawl's list before they made one
    # (channel_config.active_platforms).
    active_channels: list[str] = Field(default_factory=list)
    # What they said about each channel they switched on: handle, bio, notes,
    # the media they want there (channel_config.ChannelProfile.words()).
    channel_profiles: dict[str, dict] = Field(default_factory=dict)
    # The project's own voice (agents/content/voice_rules.py): posts it wrote,
    # for the writer to match, and the rules a text post keeps.
    writing_samples: list[str] = Field(default_factory=list)
    voice_rules: VoiceRules = Field(default_factory=VoiceRules)


# ---------------------------------------------------------------------------
# Wire shapes — route requests, session, run mode
# ---------------------------------------------------------------------------


RunMode = Literal["plan_month", "draft_post"]


class PlanRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    project_id: UUID
    # The period the person picked: ``days`` from ``start_date`` (the Plan
    # tab's week, two weeks or 30 days), or the month from ``start_date``
    # without a length. Neither plans the month in progress
    # (plan_period.default_period).
    start_date: date | None = None
    days: int | None = Field(default=None, ge=1, le=MAX_PLAN_DAYS)
    # Set: plan from shipped work (#561), with what the setup sheet chose.
    # Absent: plan from goals, as before.
    feed: FeedOptions | None = None


class DraftPostRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    project_id: UUID
    plan_id: UUID | None = None
    day_index: int | None = None
    topic: str | None = None
    pillar: str | None = None
    channel: str | None = None   # primary platform (platforms[0]); selects the agent playbook
    # A TikTok post to model the draft on (issue #222). Stored canonical, so
    # the runner and the session only ever see a URL rebuilt from a parsed
    # handle and post id; anything else is a 422 before a session starts.
    clone_url: str | None = None

    @field_validator("clone_url")
    @classmethod
    def _clone_url_is_one_tiktok_post(cls, value: str | None) -> str | None:
        if value is None or not value.strip():
            return None
        from service.clone_reference import parse_tiktok_post_url

        return parse_tiktok_post_url(value).url


class ContentAnswerRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    answers: dict[str, str]


class ContentChatMessage(BaseModel):
    model_config = ConfigDict(extra="forbid")

    content: str | list


@dataclass(kw_only=True)
class ContentSession(BaseAgentSession):
    """Per-session state — BaseAgentSession (session_id, agent_type, queues,
    answer_future, created_at, pipeline_task) plus content-specific fields."""

    project_id: UUID
    mode: RunMode
    plan_id: UUID | None = None
    post_id: UUID | None = None
    # The composer's dials this chat was opened with: the tier it starts on
    # and how hard the model thinks (routes/content.py _runner_for). None on
    # a scheduled run, which keeps Duct's tier and the model's own effort.
    preferences: UserPreferences | None = None
    # The plan day this draft fills (with plan_id), so submit_post links the
    # post onto its slot the moment the post exists (plan_period.link_post_to_day).
    day_index: int | None = None
    # The plan the agent put forward and nobody has accepted yet
    # (agents/content/plan_proposal.py). submit_plan sets it; the accept
    # route writes it and clears it; reject clears it.
    proposal: Any = None
    # The brand's channels, read once at the opening so submit_plan can refuse
    # a day bound for a platform the brand does not post on.
    active_channels: list[str] = field(default_factory=list)
    # The channel mix the opening turn was built from (channel_mix.ChannelMix),
    # so submit_plan stores its facts on the plan for the board to show.
    channel_mix: Any = None
    # True while the opening turn is the review of the plan so far, before any
    # direction was given: a turn that ends without a plan is then correct,
    # and the recovery nudge asks for a direction instead of a plan.
    review_opening: bool = False
    # True while the opening turn asks what a new post is about ("New post"
    # names a channel and nothing else): a turn that ends without a post is
    # then correct, and no nudge drafts one on a topic nobody chose.
    awaiting_topic: bool = False
    # A new draft waiting for its check: set when submit_post_draft writes a
    # post no review has scored, cleared by submit_assessment. A turn that
    # ends with it still set gets one nudge to check the draft before the
    # person sees it (agents/content/v1/runner.py).
    draft_check_due: bool = False
    # What this session was told, as the writer needs it (claims.told_text):
    # set just before a save, None when no harness is there to say. And the
    # figures a save was already sent back for, so it is sent back once.
    told: str | None = None
    figures_raised: set[str] = field(default_factory=set)
    # The dates a plan run manages (agents/content/plan_period.py): set by the
    # runner before the opening turn, from the plan itself when the session is
    # bound to one. submit_plan holds every plan to it; 0 days means no run
    # set it (a test calling the tool directly) and nothing is enforced.
    period_start: date | None = None
    period_days: int = 0
    # A plan from shipped work: what the feed run read (feed.FeedDigest), so
    # submit_plan and revise_plan_days hold every cited ref to it. None for a
    # plan from goals, and on a resumed session, which then cites nothing new.
    feed: Any = None
    # A draft of a day planned from shipped work: that day's own sources as a
    # feed (feed.story_digest), so read_shipped_work opens what the plan read.
    story: Any = None
    # A run the scheduler started (service/schedules.py): nobody is watching,
    # so the agent mounts no question tool and decides what a person would.
    unattended: bool = False
    # The planner or the post writer inside another agent's chat
    # (agents/content/v1/planner.py, writer.py). No run opened it on a period
    # or a post, so the agent does, and the writers refuse until it has:
    # without dates a plan could cover any, twice.
    as_skill: bool = False
    # Persisted-conversation linkage (session resume / chat history). Set by the
    # route layer when a session is created; the runner re-primes from the DB when
    # resume is True. recorder persists each turn (agents/content/persistence.py).
    conversation_id: UUID | None = None
    recorder: Any = None
    resume: bool = False
    # On resume we don't run a greeting turn; the restored context (resume_primer)
    # is prepended to the user's FIRST chat message instead. needs_reprime gates
    # that one-time injection (see routes.agents.send_message).
    needs_reprime: bool = False
    resume_primer: str = ""
    todos: list[dict] = field(default_factory=list)
    # render_id -> asyncio.Future, resolved by the frontend's slide-render POST
    # (or its opening-stills POST, for see_opening). Bridges the agent's
    # render_slide tool to client-side rasterization (same pattern as
    # answer_future for AskUserQuestion).
    render_futures: dict = field(default_factory=dict)
    # see_opening: the stills already taken, by the take they came from, so a
    # second look (the review, then the loop) costs no browser round trip;
    # and when no browser last answered (time.monotonic()), so the next call
    # in the following minutes says so at once rather than waiting again.
    opening_stills: dict = field(default_factory=dict)
    stills_unanswered_at: float = 0.0
    # What this run may spend on images — a *different* provider from the one
    # driving the conversation, so it is resolved separately and can be absent
    # while the run itself is fine (the image tools then decline). Empty is not
    # "use the server's": the resolver already decided that, and the tools must
    # never reach past it to config. See routes/content.py::_attach_image_run
    # and agents/engines.resolve_image_run.
    image_provider: Provider | None = None
    image_api_key: str = ""
    # The Gemini key, when the image run resolved to Google: it also backs
    # Duct's own WebSearch on providers with no usable built-in. Empty on any
    # other image provider, so a run on an OpenAI key gets OpenAI pictures and
    # no Gemini-grounded search — the same as before images went multi-provider.
    gemini_api_key: str = ""
    # What this run may spend on video clips, resolved the same way and just as
    # absent-able (routes/content.py::_attach_video_run). ``video_model`` is the
    # resolved run's model — the user's saved pick when their key reaches it.
    video_provider: Provider | None = None
    video_api_key: str = ""
    video_model: str = ""
    # A clone run's link to its reference — asset id, URL, author, why it
    # worked — set by the runner before the opening turn. submit_post_draft
    # writes it onto the post as `clone_source` with the model's verdict, so
    # the model never types an id it could get wrong.
    clone_reference: dict | None = None
    # The channel this draft was asked for (a plan day's platform or the
    # user's pick), set by the runner. submit_post_draft files a post under it
    # when the model leaves `platforms` out — otherwise the schema default
    # would quietly make a LinkedIn draft a TikTok post.
    channel: str = ""


# ---------------------------------------------------------------------------
# Sub-agent output schemas (validated inside writer @tools)
# ---------------------------------------------------------------------------


class TopicCandidate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    topic_id: str
    title: str
    angle: str
    sources: list[str] = Field(default_factory=list)
    confidence: float = Field(default=0.5, ge=0.0, le=1.0)


class TopicCandidates(BaseModel):
    model_config = ConfigDict(extra="forbid")

    pillar_id: str
    items: list[TopicCandidate]


# ---------------------------------------------------------------------------
# Pre-flight research context — populated by enrichment.py between
# project-load and the orchestrator's first user turn. Borrowed from the
# audit agent's AuditResearchContext pattern.
# ---------------------------------------------------------------------------


class PillarHistorySignal(BaseModel):
    """Local-only signal computed from already-persisted content_posts.

    Lets the orchestrator (and downstream draft sub-agents) avoid
    repeating topics or under-using pillars without paying for web
    research.
    """

    model_config = ConfigDict(extra="forbid")

    pillar:                  str
    posts_count:             int = 0
    days_since_last_post:    int | None = None       # None = never used
    recent_topics:           list[str] = Field(default_factory=list)
    recent_hook_types:       list[str] = Field(default_factory=list)
    median_save_rate:        float | None = None     # if perf data exists


class TrendSignal(BaseModel):
    """One trending element worth riding this week. The sub-agent fills
    these from WebSearch / WebFetch results."""

    model_config = ConfigDict(extra="forbid")

    kind:        str               # "sound" | "hashtag" | "hook" | "style" | "format"
    label:       str               # human-readable name or hashtag
    why_it_works: str = ""         # 1 sentence on why this fits the audience
    evidence_url: str | None = None  # where the sub-agent saw it trending


class ContentResearchContext(BaseModel):
    """Output of the pre-flight enrichment sub-agent.

    Local signals are always populated (cheap). Trend signals + audience
    insights are populated only if the sub-agent succeeds — caller treats
    missing fields as "no enrichment available" and proceeds.
    """

    model_config = ConfigDict(extra="forbid")

    # Local signals — extracted from content_posts at no cost.
    pillar_history:           list[PillarHistorySignal] = Field(default_factory=list)
    total_posts_to_date:      int = 0
    days_since_last_post:     int | None = None

    # Sub-agent research — fill when WebSearch + WebFetch return useful results.
    trending_sounds:          list[TrendSignal] = Field(default_factory=list)
    trending_hashtags:        list[TrendSignal] = Field(default_factory=list)
    trending_hooks:           list[TrendSignal] = Field(default_factory=list)
    trending_styles:          list[TrendSignal] = Field(default_factory=list)
    audience_insights:        list[str] = Field(default_factory=list)
    # Named competitor or creator accounts: cadence, formats, hooks seen.
    competitor_notes:         list[str] = Field(default_factory=list)
    # Dates inside the period worth a post: a launch, a season, an event.
    seasonal_hooks:           list[str] = Field(default_factory=list)
    enrichment_notes:         list[str] = Field(default_factory=list)
    # Why the research pass did not contribute, when it did not. Shown on the
    # enrichment step and logged; not rendered into the prompt.
    degraded_reason:          str = ""


class ImagePrompt(BaseModel):
    """One image slot inside a slide. The runner passes `prompt` to Gemini.

    Legacy/derived shape: with the structured-slides model the orchestrator
    authors prompts on each Slide; submit_post_draft DERIVES this flat list
    from slides so the DB column + frontend keep working unchanged.
    """

    model_config = ConfigDict(extra="forbid")

    slide_id: str
    prompt: str
    aspect_ratio: AspectRatio = AspectRatio.PORTRAIT_9_16
    model: ImageModel | None = None


# ---------------------------------------------------------------------------
# Structured slide content — the source of truth the orchestrator authors.
# Python renders slides_html DETERMINISTICALLY from these via templates.py;
# the model never writes raw HTML. See agents/content/templates.py.
# ---------------------------------------------------------------------------


class SlideLayout(StrEnum):
    """Overall post layout family — picks the template set + CSS aesthetic.

    Mirrors the reference library's `layouts` axis
    (data/content/references/README.md). The orchestrator returns one per
    post; individual slides may still vary their `kind`.
    """

    FULL_BLEED   = "full-bleed"     # single photo + text overlay — the duct default
    TEXT_ONLY    = "text-only"      # dark bg, big statement, no photo (use sparingly)
    COLLAGE      = "collage"        # 2×2 educational grid + serif label
    BEFORE_AFTER = "before-after"   # do/don't split — two images, ❌/✅
    EDITORIAL    = "editorial"      # styled shoot, ivory bg, product lineup


class ContentStatus(StrEnum):
    """Lifecycle of a content post — ContentPost.status (and Day.status).

    Stored as a plain String column (values match these members); use this enum
    in code instead of bare strings. Mirrored on the frontend in
    app/src/lib/contentStatus.js.

    PENDING   — agent drafted it, but the user hasn't saved/kept it yet.
                Hidden from the board + the agent's topic-bank/history reads.
    DRAFT     — user clicked Save; now a real, kept draft.
    SCHEDULED — queued to publish.
    POSTED    — published.
    FAILED    — its scheduler didn't publish it at its scheduled time. Its reason
                is the activity log row that recorded the change
                (routes/content.py, _settle_overdue); publishing again is
                the way out.
    DISCARDED — rejected.
    """

    PENDING   = "pending"
    DRAFT     = "draft"
    SCHEDULED = "scheduled"
    POSTED    = "posted"
    FAILED    = "failed"
    DISCARDED = "discarded"


class ContentTool(StrEnum):
    """Names of the content tools as the model sees them.

    ``agents/content/tools.py`` registers each under this name, and the
    sub-agent specs pick their subsets by it. The values are the *short* names
    — the ``mcp__duct_content__`` prefix went with the Claude Agent SDK, whose
    MCP server was the thing that namespaced them. Keep in sync with the
    ``build_content_tools_lc`` registrations.
    """

    REMEMBER_FACT               = "RememberFact"
    SEARCH_MEMORY               = "SearchMemory"
    GET_MEMORY                  = "GetMemory"
    SUBMIT_PLAN                 = "submit_plan"
    REVISE_PLAN_DAYS            = "revise_plan_days"
    SUBMIT_POST_DRAFT           = "submit_post_draft"
    EDIT_SLIDE                  = "edit_slide"
    RESTORE_SLIDE               = "restore_slide"
    FETCH_BRAND_CONTEXT         = "fetch_brand_context"
    FETCH_TOPIC_BANK            = "fetch_topic_bank"
    FETCH_FORMAT_LIBRARY        = "fetch_format_library"
    FETCH_AVATAR_LIBRARY        = "fetch_avatar_library"
    FETCH_CONTENT_HISTORY       = "fetch_content_history"
    FETCH_CONTENT_ANALYTICS     = "fetch_content_analytics"
    FETCH_CONTENT_ASSETS        = "fetch_content_assets"
    FETCH_DISCOVERED_REFERENCES = "fetch_discovered_references"
    FETCH_POST                  = "fetch_post"
    FETCH_PANEL_POSTS           = "fetch_panel_posts"
    FETCH_SLIDE_CONTEXT         = "fetch_slide_context"
    READ_SHIPPED_WORK           = "read_shipped_work"
    RENDER_SLIDE                = "render_slide"
    SEE_OPENING                 = "see_opening"
    GENERATE_IMAGE              = "generate_image"
    EDIT_IMAGE                  = "edit_image"
    GENERATE_VIDEO              = "generate_video"
    SUBMIT_ASSESSMENT           = "submit_assessment"
    PUBLISH_POST                = "publish_post"
    MARK_POSTED                 = "mark_posted"
    LOG_METRICS                 = "log_metrics"


# Per-slide kind — drives which template renders the slide within a layout.
#   photo / text          — single image (or none) + overlay caption
#   collage               — 2×2 grid; one image per `items` cell
#   before-after          — do/don't split; two `items` cells (marker do/dont)
#   editorial             — single image on an ivory matte, serif typography
SlideKind = Literal["photo", "text", "collage", "before-after", "editorial", "design"]

# Caption style keys — must match a `key` in agents/content/styles.py STYLES
# (plus "hook" for the slide-1 headline). The renderer maps these to classes.
CaptionStyle = Literal[
    "hook", "cap-stroke", "cap-pill", "cap-raw", "cap-whisper", "body-neutral"
]


def literal_line_breaks(text: str) -> str:
    """Slide copy with an escaped line break made a real one.

    A model that writes JSON arguments by hand sometimes sends the two
    characters backslash and n where it meant a new line, and the slide then
    showed "\\n" to the reader (2026-11-27). Copy on a slide never wants
    those two characters, so they are read as the break they were meant as.
    """
    return text.replace("\\r\\n", "\n").replace("\\n", "\n") if isinstance(text, str) else text


class SlideItem(BaseModel):
    """One image cell inside a multi-image slide (collage grid cell, or one
    side of a before/after split). Each cell carries its own prompt + image,
    so cells are generated and go stale independently — same model as a Slide's
    own image. `image_prompt_used` anchors staleness."""

    model_config = ConfigDict(extra="ignore")

    label: str = ""                                # serif cell label / short caption

    @field_validator("label")
    @classmethod
    def _real_breaks(cls, v: str) -> str:
        return literal_line_breaks(v)
    # before-after: ❌ (dont) / ✅ (do); "" everywhere else. A plain str with a
    # validator rather than Literal["", "dont", "do"]: the writers expose this
    # model as their argument schema and Gemini rejects an enum with an empty
    # member ("enum[0]: cannot be empty", 400) — the whole tool set with it.
    marker: str = Field("", description='"dont" or "do" on a before-after cell; "" otherwise.')

    @field_validator("marker")
    @classmethod
    def _marker_is_known(cls, value: str) -> str:
        if value not in ("", "dont", "do"):
            raise ValueError('marker must be "dont", "do" or ""')
        return value
    image_prompt: str = ""
    aspect_ratio: AspectRatio = AspectRatio.PORTRAIT_9_16
    image_asset_id: UUID | None = None
    image_url: str = ""
    image_prompt_used: str = ""

    def is_image_stale(self) -> bool:
        if not self.image_url:
            return False
        return (self.image_prompt or "").strip() != (self.image_prompt_used or "").strip()


class Slide(BaseModel):
    """One structured slide. The orchestrator authors copy + an image prompt;
    the image itself is filled in later (post-approval, one slide at a time).

    Staleness: `image_url` is bound to the `image_prompt_used` that produced
    it. When `image_prompt` later differs from `image_prompt_used` AND an
    image exists, the slide's image is out of date — see `is_image_stale`.
    Pure caption edits (overlay HTML text) never invalidate the image.
    """

    model_config = ConfigDict(extra="ignore")

    slide_id: str                                  # "slide-01"
    kind: SlideKind = "photo"
    role: str = ""                                 # hook | finding | reveal | bridge | cta | body
    caption_style: CaptionStyle = "cap-stroke"
    headline: str = ""                             # main caption / hook line
    subtext: str = ""                              # optional sub-line
    # Single-image slides (photo / text / editorial) use these fields directly.
    image_prompt: str = ""
    aspect_ratio: AspectRatio = AspectRatio.PORTRAIT_9_16
    image_asset_id: UUID | None = None             # set after generation
    image_url: str = ""                            # set after generation
    image_prompt_used: str = ""                    # prompt that produced image_url (staleness anchor)
    # Multi-image slides (collage / before-after) use cells instead. collage
    # aims for 4 cells; before-after uses 2 (first marker="dont", second "do").
    items: list[SlideItem] = Field(default_factory=list)
    # kind "design": the slide laid out by the agent (agents/content/design.py).
    # Cleaned on the way in; the image fields still work, so a design slide
    # can place its own generated picture by its image_url.
    html: str = Field(default="", description=(
        "kind 'design' only: the slide's markup, inside a 1080×1920 canvas. No scripts."))
    css: str = Field(default="", description=(
        "kind 'design' only: the slide's stylesheet, scoped to this slide."))

    @field_validator("html")
    @classmethod
    def _clean_html(cls, v: str) -> str:
        from agents.content.design import clean_design_html

        return clean_design_html(v)

    @field_validator("css")
    @classmethod
    def _clean_css(cls, v: str) -> str:
        from agents.content.design import clean_design_css

        return clean_design_css(v)

    @field_validator("headline", "subtext")
    @classmethod
    def _real_breaks(cls, v: str) -> str:
        return literal_line_breaks(v)

    def is_image_stale(self) -> bool:
        """True when a generated image no longer matches the current prompt."""
        if not self.image_url:
            return False
        return (self.image_prompt or "").strip() != (self.image_prompt_used or "").strip()


# ---------------------------------------------------------------------------
# Cloning a reference (issue #222)
# ---------------------------------------------------------------------------


class CloneFit(StrEnum):
    """Whether the reference's subject already lives in one of the pillars."""

    IN_NICHE     = "in_niche"
    OUT_OF_NICHE = "out_of_niche"


class CloneProof(StrEnum):
    """Whether the reference clearly outperformed."""

    PROVEN = "proven"
    WEAK   = "weak"


class CloneApproach(StrEnum):
    """How closely a clone copies its reference — FIT × PROOF, decided here.

    Derived rather than asked for, so the recorded approach cannot disagree
    with the verdict it came from. Mirrored in app/src/lib/contentEnums.js.
    """

    CLOSE          = "close"           # in niche and proven: a recipe, copy it tightly
    ADAPT          = "adapt"           # in niche, weak proof: keep the structure, fix the rest
    STRUCTURE_ONLY = "structure_only"  # out of niche: borrow the format, rebuild the substance


def clone_approach(fit: CloneFit, proof: CloneProof) -> CloneApproach:
    if fit is CloneFit.OUT_OF_NICHE:
        return CloneApproach.STRUCTURE_ONLY
    return CloneApproach.CLOSE if proof is CloneProof.PROVEN else CloneApproach.ADAPT


class CloneVerdict(BaseModel):
    """The clone's own call, carried on the PostDraft of a clone run."""

    model_config = ConfigDict(extra="forbid")

    fit: CloneFit = Field(description="in_niche when the reference's subject is one of the brand's pillars.")
    proof: CloneProof = Field(description="proven when the reference clearly outperformed for its creator's size.")
    kept: str = Field(description="Which elements of the reference you kept, and why — one or two sentences.")


def clone_source(link: dict | None, verdict: CloneVerdict | None) -> dict | None:
    """What a cloned post records about its reference, or None for any other post.

    ``link`` is the server's half (reference id, URL, author, why it worked):
    the session's on the first write, the row's own on a later one, so a
    refinement in a resumed conversation keeps the link and updates the call.
    """
    if not link:
        return None
    record = dict(link)
    if verdict is not None:
        record.update(
            fit=verdict.fit.value,
            proof=verdict.proof.value,
            approach=clone_approach(verdict.fit, verdict.proof).value,
            kept=verdict.kept.strip(),
        )
    return record


class ReferenceDiagnosis(BaseModel):
    """Why a reference worked, read by the run's own model before the clone.

    One structured call (agents/content/v1/runner.py); the kickoff turn
    carries the result as text, and ``why_it_worked`` is what the post keeps.
    Every field has a default, as ``DraftInference`` does: a provider that
    leaves one out still returns the rest, which beats no diagnosis at all.
    """

    model_config = ConfigDict(extra="ignore")

    hook: str = Field("", description="What stops the scroll in the first second, and the mechanism behind it.")
    structure: str = Field("", description="How each slide or beat pulls to the next; where the payoff and the save-worthy moment sit.")
    on_screen_text: list[str] = Field(
        default_factory=list,
        description="The text on each slide, verbatim and in order. Empty when you cannot see the slides.",
    )
    lever: str = Field("", description="The one signal it won on: saves, shares, comments, completion or reach.")
    why_it_worked: str = Field("", description="Two or three sentences naming the specific element that drove the result.")
    audience: str = Field("", description="Who this was for: the viewer it won, as specifically as the post shows.")
    creator: str = Field("", description="Who is on screen (approximate age, look, energy), or empty when nobody is.")


class PostDraft(BaseModel):
    """One draft post coming back from the draft_post sub-agent or orchestrator.

    `type` discriminator keeps PlanDraft and PostDraft distinguishable inside
    the <duct_artifact> tag.

    The orchestrator authors structured `slides` (copy + image prompts) and a
    `layout`; it does NOT write `slides_html`. submit_post_draft renders the
    HTML deterministically from `slides` via templates.py and derives the flat
    `image_prompts` list. `slides_html` is kept on the schema only so legacy
    callers / fallbacks still validate.
    """

    model_config = ConfigDict(extra="forbid")

    type: Literal["post"] = "post"
    project_id: UUID
    post_dir_slug: str
    pillar: str
    topic: str
    topic_id: str | None = None
    post_type: Literal["slideshow", "video", "image", "text"] = "slideshow"
    format_slug: str = ""   # which library format to build with (e.g. "ugc-carousel")
    layout: SlideLayout = SlideLayout.FULL_BLEED
    avatar_id: UUID | None = None
    slide_count: int = Field(default=7, ge=1, le=20)
    slides: list[Slide] = Field(default_factory=list)   # source of truth for content + images
    slides_html: str = ""                               # DERIVED by submit_post_draft (do not author)
    # The post's words on every platform: a TikTok caption, the tweet, the
    # LinkedIn post. A text post is this and nothing else required.
    caption: str = ""
    replies: list[str] = Field(
        default_factory=list,
        description=(
            "Text posts only: your own follow-ups under the post, in order — "
            "an X reply or thread, a LinkedIn first comment. Empty otherwise."
        ),
    )
    hashtags: list[str] = Field(default_factory=list)
    hook_type: str = ""
    hook_text: str = ""
    hook_emotion: str = ""              # frustration | shock | disbelief | anger | sadness
    save_cta: str = ""                  # slide-1 parenthetical naming a specific payoff slide
    title: str = ""                     # a platform's title field: TikTok photo post, YouTube, LinkedIn document
    image_prompts: list[ImagePrompt] = Field(default_factory=list)
    audio_note: str | None = None
    bridge_text: str = ""               # slide-6 bridge to what the brand made
    strategic_note: str = ""           # 1-2 sentences: why this post works in the broader strategy
    visual_brief: str = ""              # reference-study output: lighting/posture/skin/gesture arc/copy voice
    emotional_arc: str = ""             # 5-slide energy arc, one line per slide
    camera_ref_pool: str = ""           # 'selfie-talking' | 'lifestyle' | 'closeup' — which ref pool to draw from
    platforms: list[Platform] = Field(default_factory=lambda: [Platform.TIKTOK])
    clone: CloneVerdict | None = Field(
        None, description="Clone runs only: your FIT × PROOF call and what you kept. Omit otherwise.",
    )


class PlanStrategy(BaseModel):
    """The strategy a plan chose from the account's history, in its own words.

    Stored on ``ContentPlan.strategy`` and shown above the plan, so the person
    can see which type the plan is scaling, which it is testing, and the
    numbers behind both. The content mix is not here: it is the count of
    ``days`` by ``post_type``, and a second copy of it would disagree.
    """

    model_config = ConfigDict(extra="ignore")

    exploit: str = Field("", description='The post_type given the largest share; "" when there is no history to exploit.')
    exploit_evidence: str = Field("", description="The numbers that earned it, e.g. 'median completion 42% over 6 posts vs 18% for slideshow'.")
    explore: str = Field("", description='The post_type this plan tests; "" when every type already has evidence.')
    explore_evidence: str = Field("", description="Why it needs testing, e.g. 'no image posts yet' or '2 posts, too few to judge'.")
    lesson: str = Field("", description="What past posts' hooks, funnel stages and objectives changed in this plan.")
    best_times: str = Field("", description="The posting windows this plan recommends, from the account's own history.")
    experiment: str = Field("", description="The one test this plan runs, with its sample and the metric that judges it, e.g. 'four image posts, judged on saves against the video median'.")
    review_notes: str = Field("", description="What the review of the previous period changed in this plan, in one or two sentences.")

    @field_validator("exploit", "explore")
    @classmethod
    def _a_post_type_or_nothing(cls, value: str) -> str:
        value = value.strip().lower()
        if value and value not in POST_TYPES:
            raise ValueError(f"must be one of {list(POST_TYPES)} or empty")
        return value


class PlanDraft(BaseModel):
    """What submit_plan accepts — and the argument schema the model is shown.

    ``Day`` itself stays lenient because stored rows are read back through
    it; the strictness lives here, at the boundary the model writes across.
    A model probing the tool to learn its shape once persisted ``days: [{}]``
    as a real plan, which then counted as the deliverable.
    """

    model_config = ConfigDict(extra="forbid")

    type: Literal["plan"] = "plan"
    project_id: UUID
    name: str = ""
    start_date: date | None = None
    character: Character = Field(default_factory=Character)
    strategy: PlanStrategy = Field(default_factory=PlanStrategy)
    days: list[Day] = Field(
        min_length=1,
        max_length=MAX_PLAN_DAYS,
        description="The posts, in order, one per day of the plan's period; each needs a topic and a pillar.",
    )
    set_aside: list[SetAside] = Field(
        default_factory=list,
        description="Plans from shipped work only: the items you looked at and left out, each with why.",
    )

    @field_validator("days")
    @classmethod
    def _every_day_is_planned(cls, days: list[Day]) -> list[Day]:
        unplanned = [i for i, d in enumerate(days) if not d.topic.strip() or not d.pillar.strip()]
        if unplanned:
            raise ValueError(f"every day needs a non-empty topic and pillar; days at index {unplanned} do not")
        return days


# The field below is called ``date``, which inside its own class body is the
# field and not the type, so its annotation names the type by another name.
PlanDate = date


class PlanDayChange(BaseModel):
    """One day of a plan changed: its date and only the fields that change.

    What revise_plan_days takes. A field left out, or sent as null, keeps the
    day's value, so "make the 14th a carousel" is a date and a post_type. The
    whole plan re-sent for a one-day change is how days nobody mentioned got
    reworded on the way through.
    """

    model_config = ConfigDict(extra="forbid")

    date: PlanDate = Field(description="The day's date, inside the plan's period.")
    topic: str | None = None
    pillar: str | None = None
    post_type: Literal[POST_TYPES] | None = None
    format_slug: str | None = None
    platforms: list[Platform] | None = None
    hook_type: str | None = None
    funnel_stage: str | None = None
    objective: str | None = None
    hook_emotion: str | None = None
    series: str | None = None
    experiment: str | None = None
    sources: list[DaySource] | None = None
    brief: DayBrief | None = None

    def fields(self) -> dict[str, Any]:
        """What this change sets, as stored: the fields sent, without the date."""
        sent = self.model_dump(mode="json", exclude_unset=True, exclude={"date"})
        return {k: v for k, v in sent.items() if v is not None}


# ---------------------------------------------------------------------------
# Pre-publish review — deterministic checks plus six markers the reviewer
# scores. The scoring math and the marker weights are in
# agents/content/assessment.py. Every id below crosses the wire: the app words
# them (app/src/lib/contentReview.js), so the backend sends ids, never labels.
# ---------------------------------------------------------------------------


class ReviewMarker(StrEnum):
    """The six signals a carousel's reach turns on, as the reviewer scores them."""

    HOOK_STRENGTH          = "hook_strength"
    NARRATIVE_MOMENTUM     = "narrative_momentum"
    SAVE_WORTHINESS        = "save_worthiness"
    SHAREABILITY_RESONANCE = "shareability_resonance"
    VISUAL_QUALITY         = "visual_quality"
    CTA_CAPTION_FIT        = "cta_caption_fit"


class SanityCheckId(StrEnum):
    """One deterministic check each, and one way for each to fail — which is
    why the caption and the hashtags are two checks apiece: the app can say
    what is wrong from the id alone."""

    SLIDES_HAVE_IMAGES    = "slides_have_images"
    IMAGES_FRESH          = "images_fresh"
    SLIDES_HAVE_HEADLINES = "slides_have_headlines"
    CAPTION_PRESENT       = "caption_present"
    CAPTION_LENGTH        = "caption_length"
    NO_PLACEHOLDER_TEXT   = "no_placeholder_text"
    HASHTAGS_PRESENT      = "hashtags_present"
    HASHTAGS_UNIQUE       = "hashtags_unique"


class CheckSeverity(StrEnum):
    """How much a failure costs the overall: HARD ships a broken post (a slide
    with no image, no caption), SOFT ships a weaker one (no hashtags)."""

    HARD = "hard"
    SOFT = "soft"


class ReviewBand(StrEnum):
    STRONG     = "strong"
    GOOD       = "good"
    NEEDS_WORK = "needs_work"
    NOT_READY  = "not_ready"


class MarkerScore(BaseModel):
    """One marker as the reviewer scores it — and everything it may say.

    There is no weight here on purpose: this is the argument schema of
    submit_assessment, so a model cannot send one, and an extra key is dropped
    rather than trusted. The server stamps the weight (``ContentMarker``).
    """

    model_config = ConfigDict(extra="ignore")

    id: ReviewMarker
    score: int = Field(ge=0, le=100, description="0-100. 90+ exceptional, 70-89 strong, 50-69 mixed, 30-49 weak, below 30 broken.")
    verdict: str = Field("", description="One line: the judgement.")
    why: str = Field("", description="The evidence, naming slides.")
    fix: str = Field("", description="The single most valuable concrete change.")


class ContentMarker(MarkerScore):
    """A scored marker with the weight the server gave it."""

    weight: float = 0.0


# The project's audience personas the reviewer role-plays: as many as the
# project keeps (service.project_draft.MAX_DRAFT_PERSONAS).
MAX_PERSONA_REACTIONS = 3
# The openings the panel chooses between: the draft's own, then two rewrites.
# A twin ranks options far better than it predicts a level (Columbia's 2026
# mega-study: twins "sort people" but miss the average on 64% of outcomes), so
# the panel picks an opening rather than only saying yes or no to one.
MAX_HOOK_OPTIONS = 3
HOOK_MAX = 200


class PersonaVerdict(StrEnum):
    """What a persona says it would do. Three words, not a number: a model
    asked for a score hedges toward the middle, and these are read off the
    persona's own reaction rather than asked for cold."""

    YES   = "yes"
    MAYBE = "maybe"
    NO    = "no"


class Heard(StrEnum):
    """Whether a reader got the point the post set out to make, graded on what
    they said back rather than on whether they liked it: *match* the same
    point in other words, *drift* something else, *lost* nothing they could
    use, or only the opening repeated. A reader who stops, saves and still
    cannot say what the post told them is a post that will be scrolled past
    by people who do not role-play politely."""

    MATCH = "match"
    DRIFT = "drift"
    LOST  = "lost"


class PersonaReaction(BaseModel):
    """One audience persona's reaction to the post, in its own words.

    The reaction comes first and is the evidence; the five actions are the
    persona's own reading of it, in the order a feed meets a post: stop,
    comment (start a conversation), save, share (send it to someone in their
    circle), click (visit the profile, curious for more). Advisory only: it
    never moves the overall, which stays the six markers and the checks.
    """

    model_config = ConfigDict(extra="ignore")

    persona: str = Field(min_length=1, max_length=80, description="The persona's name, as the brand context lists it.")
    # Asked before anything kind: a model playing a person is more positive
    # than the person (the mega-study's twins were "pro-human" and
    # "pro-technology"), so the case against the post is written first.
    scroll_past: str = Field("", max_length=240, description="First, the honest reason they would scroll past it.")
    reaction: str = Field(min_length=1, max_length=400, description="First person, in the persona's own words: what they think seeing this in their feed. One or two sentences.")
    pick: int | None = Field(None, ge=0, lt=MAX_HOOK_OPTIONS, description="Which opening in the review's hooks would stop them, by index; 0 is the draft's own.")
    stop: PersonaVerdict = Field(description="Would they stop scrolling for it?")
    # Comment and share joined on 2026-11-27, so a review stored before reads
    # None for them, and a reply that leaves them out still saves the scores.
    comment: PersonaVerdict | None = Field(None, description="Would they comment: answer it, argue, ask, tag someone?")
    save: PersonaVerdict = Field(description="Would they save it to come back to?")
    share: PersonaVerdict | None = Field(None, description="Would they send it to someone in their circle?")
    click: PersonaVerdict = Field(description="Would they visit the profile, curious for more?")
    fix: str = Field("", max_length=240, description="The one change that would win this persona.")
    # Said back before the reviewer writes what the post meant (`meant` on the
    # review), then graded against it: the playback a cold read is judged on.
    took_away: str = Field(
        "", max_length=240,
        description="In their own words, what the post told them, as they would tell a friend; \"nothing I can use\" when that is the truth.",
    )
    heard: Heard | None = Field(None, description="Graded against the review's `meant`: match, drift or lost.")

    # The panel is advice beside the scores, so its newest fields never cost
    # the review: an over-long reason is cut, and a pick naming no opening is
    # dropped rather than refusing the six markers that came with it.
    @field_validator("scroll_past", "took_away", mode="before")
    @classmethod
    def _cut_reason(cls, value: Any) -> Any:
        return value[:240] if isinstance(value, str) else value

    @field_validator("heard", mode="before")
    @classmethod
    def _drop_stray_grade(cls, value: Any) -> Any:
        return value if value in {h.value for h in Heard} else None

    @field_validator("pick", mode="before")
    @classmethod
    def _drop_stray_pick(cls, value: Any) -> Any:
        if isinstance(value, str) and value.strip().isdigit():
            value = int(value)
        if isinstance(value, bool) or not isinstance(value, int) or not 0 <= value < MAX_HOOK_OPTIONS:
            return None
        return value


class PanelFit(StrEnum):
    """How closely the panel's order of the brand's past posts matched the
    order their real numbers put them in, as a share of the pairs it got the
    right way round. Half is what a coin gets."""

    TRACKS = "tracks"
    LOOSE  = "loose"
    CHANCE = "chance"


class PanelCheck(BaseModel):
    """The panel tested on posts whose results are known. The reviewer ranks
    their openings without the numbers; the server holds the numbers and
    scores the ranking (``agents.content.panel``), so the check cannot be
    talked into passing."""

    model_config = ConfigDict(extra="ignore")

    metric: str = Field(description="The goal measure the posts were ranked on (performance.INTENT, ENGAGEMENT or REACHED).")
    posts: int = Field(ge=0)
    pairs: int = Field(ge=0, description="Pairs of posts whose numbers differ; ties tell nothing.")
    agreed: int = Field(ge=0, description="Of those, the pairs the panel put the right way round.")
    fit: PanelFit


class SanityCheck(BaseModel):
    """One deterministic check. Advisory: a failure is shown and costs points;
    it never disables Publish. ``offenders`` names what failed — slide ids,
    ``caption``, or the repeated hashtags — so the fix can be pointed at."""

    model_config = ConfigDict(extra="ignore")

    id: SanityCheckId
    passed: bool
    severity: CheckSeverity = CheckSeverity.HARD
    offenders: list[str] = Field(default_factory=list)


class PublishAssessment(BaseModel):
    """A post's pre-publish review. Stored whole in ``content_posts.last_assessment``
    when the agent scores it; served re-read against the post as it is now
    (``assessment.reassess``), so the checks are always current.

    ``overall`` / ``content_score`` / ``band`` are None until the post has been
    scored. ``stale`` is true when the post changed after the markers were
    scored — the checks cannot be stale, the reviewer's judgement can.
    """

    model_config = ConfigDict(extra="ignore")

    overall: int | None = None
    content_score: int | None = None
    band: ReviewBand | None = None
    markers: list[ContentMarker] = Field(default_factory=list)
    checks: list[SanityCheck] = Field(default_factory=list)
    notes: str = ""
    # The audience personas' reactions, when the project has personas.
    # They go stale with the markers: both are judgements of the same post.
    personas: list[PersonaReaction] = Field(default_factory=list)
    # The same reading by someone who matches none of the personas. Personas
    # that react exactly as it does are the model's default, not the audience.
    baseline: PersonaReaction | None = None
    # The openings the panel chose between, the draft's own first.
    hooks: list[str] = Field(default_factory=list)
    # The one sentence the post set out to leave a reader with, read off the
    # post itself, written after the readers said back what they got.
    meant: str = ""
    # The panel against the brand's own results; None when it has too few
    # measured posts to be checked, or the review predates the check.
    panel_check: PanelCheck | None = None
    scored_at: str = ""
    # Digest of the slides, caption and hashtags that were scored.
    fingerprint: str = ""
    stale: bool = False


# ---------------------------------------------------------------------------
# Convenience for session construction
# ---------------------------------------------------------------------------


def make_session(
    session_id: str,
    project_id: UUID,
    mode: RunMode,
) -> ContentSession:
    """Build a ContentSession with fresh asyncio queues."""
    import time
    return ContentSession(
        session_id=session_id,
        agent_type="tiktok_studio",
        project_id=project_id,
        mode=mode,
        event_queue=asyncio.Queue(),
        chat_queue=asyncio.Queue(),
        steer_queue=asyncio.Queue(),
        answer_future=None,
        created_at=time.monotonic(),
    )


__all__ = [
    "AppFeature",
    "Avatar",
    "AvatarRefCell",
    "Character",
    "CheckSeverity",
    "CloneApproach",
    "CloneFit",
    "CloneProof",
    "CloneVerdict",
    "ContentAnswerRequest",
    "ContentBrandContext",
    "ContentChatMessage",
    "ContentMarker",
    "ContentPillar",
    "ContentResearchContext",
    "ContentSession",
    "ContentVisualAssets",
    "Day",
    "DraftPostRequest",
    "ImagePrompt",
    "MarkerScore",
    "POST_TYPES",
    "TEXT_POST_TYPE",
    "VISUAL_POST_TYPES",
    "PillarHistorySignal",
    "PlanDraft",
    "PlanRequest",
    "PlanStrategy",
    "PostDraft",
    "PublishAssessment",
    "ReferenceDiagnosis",
    "ReviewBand",
    "ReviewMarker",
    "RunMode",
    "SanityCheck",
    "SanityCheckId",
    "Slide",
    "SlideItem",
    "SlideLayout",
    "TopicCandidate",
    "TopicCandidates",
    "TrendSignal",
    "clone_approach",
    "clone_source",
    "make_session",
]
