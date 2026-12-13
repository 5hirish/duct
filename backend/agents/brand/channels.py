"""Channel seam for the Content agent.

A post is one row whatever it is bound for: ``caption`` is its words,
``slides`` its pictures (optional for a text post), ``replies`` the author's
own follow-ups under it. What differs between platforms is rules, not shape,
and the rules live here, in one table, so the agent's writer, the publish path
and the app read the same numbers: how long the words may be, where the feed
folds them, whether the platform takes a post with no media, and how many of
the replies go out with it.

What a channel takes is the platform's; what goes out on it also depends on
the scheduler the post goes through (how many replies it publishes, whether it
reports the numbers, whether it strips links), and that half is the
scheduler's ``PublisherSpec`` (service/publishers/base.py), which
``channel_payload`` folds in.

A post's *primary channel* (platforms[0]) picks the playbook the agent drafts
with. Three have one: TikTok (visual), and X and LinkedIn (text). Any other
channel falls back to the TikTok playbook with ``supported=False`` so the UI
and the prompt can say no dedicated agent exists yet.

``RULES`` holds each platform's limit, fold, replies that publish, media and
metrics support; the writer, both publish paths, the review and the app (via
``post.channel``) all read it. A new channel is a row there, never a column.
"""

from __future__ import annotations

import re
from dataclasses import asdict, dataclass
from enum import StrEnum
from typing import TYPE_CHECKING

from utils.strings import titleize

if TYPE_CHECKING:
    from service.publishers.base import PublisherSpec


class Platform(StrEnum):
    """Publishing channels a post can target.

    The values began as PostBridge's wire names — which is why it reads
    'twitter' rather than 'x' — and are Duct's own list now: each scheduler's
    adapter translates its vendor's spelling to these (Zernio's
    'googlebusiness' is 'google_business' here). Mirrored for the UI in
    app/src/lib/contentEnums.js.

    Lives here rather than in agents/models.py because a publishing channel is
    not a model — and because the label map below is the thing that consumes it.
    """

    TIKTOK          = "tiktok"
    INSTAGRAM       = "instagram"
    YOUTUBE         = "youtube"
    LINKEDIN        = "linkedin"
    TWITTER         = "twitter"
    FACEBOOK        = "facebook"
    THREADS         = "threads"
    BLUESKY         = "bluesky"
    PINTEREST       = "pinterest"
    GOOGLE_BUSINESS = "google_business"
    # The brand's own site: a long-form article, published by hand or through
    # the site's own tooling. WordPress is the one with a shape of its own.
    BLOG            = "blog"
    WORDPRESS       = "wordpress"


class Playbook(StrEnum):
    """The prompt families the agent can draft with. Each supported channel
    maps to one; a channel without one borrows TikTok's."""

    TIKTOK   = "tiktok"
    TWITTER  = "twitter"
    LINKEDIN = "linkedin"


@dataclass(frozen=True)
class ChannelRules:
    """What a platform accepts, as far as drafting and publishing care.

    ``max_chars`` is the platform's own ceiling on one post's words — X's is
    for a standard account, the one every account has. Counted by
    ``characters``, which is exact for the Latin text these playbooks write;
    X also weighs CJK and a few older emoji double and every URL as 23.

    ``fold_chars`` is where the feed cuts to "see more" (0: it does not), so
    the preview can show the reader's first screen. ``requires_media``: the
    platform rejects a post without a picture or video.
    """

    label:               str
    max_chars:           int
    fold_chars:          int = 0
    requires_media:      bool = False
    hashtags:            bool = True    # does the playbook expect them at all
    # The deliverable is an article (title, sections, 800+ words), not a post:
    # written as text, never as slides, whatever playbook stands in.
    long_form:           bool = False


# Keyed by the enum so a Platform without rules is a visible hole (the unit
# test asserts the table is total). Labels are spelled out because "TikTok"
# and "Twitter / X" don't fall out of titleize. StrEnum keys match plain
# strings, so rules_for() can index it with a bare channel id.
RULES: dict[Platform, ChannelRules] = {
    Platform.TIKTOK:          ChannelRules("TikTok", 4000, requires_media=True),
    Platform.INSTAGRAM:       ChannelRules("Instagram", 2200, fold_chars=125, requires_media=True),
    Platform.YOUTUBE:         ChannelRules("YouTube", 5000, requires_media=True),
    Platform.LINKEDIN:        ChannelRules("LinkedIn", 3000, fold_chars=210, hashtags=False),
    Platform.TWITTER:         ChannelRules("Twitter / X", 280, hashtags=False),
    Platform.FACEBOOK:        ChannelRules("Facebook", 63206),
    Platform.THREADS:         ChannelRules("Threads", 500),
    Platform.BLUESKY:         ChannelRules("Bluesky", 300),
    Platform.PINTEREST:       ChannelRules("Pinterest", 500, requires_media=True),
    Platform.GOOGLE_BUSINESS: ChannelRules("Google Business", 1500),
    Platform.BLOG:            ChannelRules("Blog", 60000, hashtags=False, long_form=True),
    Platform.WORDPRESS:       ChannelRules("WordPress", 60000, hashtags=False, long_form=True),
}

# The channels the Accounts tab offers, in its order: the ones Duct plans and
# writes for today. A platform in RULES but not here can still be published
# through a scheduler that holds it, but nobody is asked to switch it on.
OFFERED: tuple[str, ...] = (
    Platform.TIKTOK, Platform.INSTAGRAM, Platform.YOUTUBE, Platform.FACEBOOK,
    Platform.TWITTER, Platform.LINKEDIN, Platform.BLOG, Platform.WORDPRESS,
)

# Channels with a dedicated, tuned playbook today, and which one each uses.
PLAYBOOKS: dict[str, Playbook] = {
    Platform.TIKTOK:   Playbook.TIKTOK,
    Platform.TWITTER:  Playbook.TWITTER,
    Platform.LINKEDIN: Playbook.LINKEDIN,
}
SUPPORTED: set[str] = {str(p) for p in PLAYBOOKS}

# The playbooks whose deliverable is words first: a text post, no slides.
TEXT_PLAYBOOKS: frozenset[str] = frozenset({Playbook.TWITTER, Playbook.LINKEDIN})

DEFAULT_CHANNEL = "tiktok"

# The ceiling for a channel id the table does not know — a stored row from a
# vendor that added a platform first reads, rather than crashing.
_UNKNOWN_MAX_CHARS = 2200


@dataclass(frozen=True)
class Channel:
    """Resolved channel for a drafting session."""

    id: str                # requested channel, e.g. "youtube"
    label: str             # display label, e.g. "YouTube"
    supported: bool        # True only when a dedicated playbook exists
    playbook: str          # the playbook whose prompt rules we actually apply
    rules: ChannelRules

    @property
    def text_first(self) -> bool:
        return self.playbook in TEXT_PLAYBOOKS or self.rules.long_form


def _normalise(channel: str | None) -> str:
    return (str(channel or "") or DEFAULT_CHANNEL).strip().lower() or DEFAULT_CHANNEL


def primary_channel(platforms: list | None) -> str:
    """The post's primary channel — first platform, or the default."""
    if isinstance(platforms, list) and platforms:
        first = platforms[0]
        return getattr(first, "value", first) or DEFAULT_CHANNEL
    return DEFAULT_CHANNEL


# The site crawl names channels by the host it found a profile on
# (agents/audit/draft._SOCIAL_HOSTS), which calls X "x"; posts call it
# "twitter".
_ALIASES: dict[str, str] = {"x": Platform.TWITTER}


def brand_platforms(active_channels: list | None) -> list[str]:
    """The brand's active channels as Platform values, in their order, minus
    anything Duct cannot post to. Where a plan or a draft looks for "the
    brand's channels" — the crawl found the profiles, so start from those."""
    out: list[str] = []
    for raw in active_channels or []:
        if not isinstance(raw, str):
            continue
        cid = _ALIASES.get(raw.strip().lower(), raw.strip().lower())
        if cid in RULES and cid not in out:
            out.append(str(Platform(cid)))
    return out


def rules_for(channel: str | None) -> ChannelRules:
    cid = _normalise(channel)
    return RULES.get(cid) or ChannelRules(titleize(cid), _UNKNOWN_MAX_CHARS)


def resolve(channel: str | None) -> Channel:
    """Resolve a requested channel to its playbook and rules.

    Unknown / not-yet-supported channels fall back to the TikTok playbook with
    supported=False (callers surface a "no dedicated agent yet" note).
    """
    cid = _normalise(channel)
    rules = rules_for(cid)
    return Channel(
        id=cid,
        label=rules.label,
        supported=cid in SUPPORTED,
        playbook=str(PLAYBOOKS.get(cid, Playbook.TIKTOK)),
        rules=rules,
    )


def channel_payload(channel: str | None, spec: PublisherSpec | None = None) -> dict:
    """The channel as the app reads it: id, playbook, the rules the preview
    counts against, and what the post's scheduler does there (``spec``; with
    none connected, nothing publishes and nothing syncs). Sent with every post
    so the app never keeps its own copy of a character limit."""
    ch = resolve(channel)
    return {
        "id": ch.id, "supported": ch.supported, "playbook": ch.playbook,
        "text_first": ch.text_first, **asdict(ch.rules),
        "publisher": spec.id if spec else "",
        "publishable_replies": spec.replies_for(ch.id) if spec else 0,
        "synced_metrics": spec.reports_metrics(ch.id) if spec else False,
        "strips_links": spec.strips_links_on(ch.id) if spec else False,
    }


# What PostBridge strips from a tweet: full URLs, www. hosts, and bare domains
# like foo.com or foo.io/path (its own docs). Its exact pattern is not
# published, so the bare-domain half names the endings people actually link
# to, and a word such as "Node.js" or "e.g." is never taken for a link.
_LINK_TLDS = (
    "com", "net", "org", "io", "ai", "co", "app", "dev", "xyz", "me", "so", "sh",
    "gg", "ly", "tv", "fm", "to", "us", "uk", "eu", "de", "fr", "es", "in", "ca",
    "au", "info", "biz", "tech", "site", "online", "store", "blog", "page", "link",
)
_LINK = re.compile(
    r"(?i)(?:https?://|\bwww\.)\S+"
    r"|\b[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*"
    r"\.(?:" + "|".join(_LINK_TLDS) + r")\b(?:/\S*)?"
)


def links_in(text: str) -> list[str]:
    return [m.group(0).rstrip(".,;:!?)\"'") for m in _LINK.finditer(text or "")]


def characters(text: str) -> int:
    """How long ``text`` is, as the preview's counter shows it: a browser
    counts in UTF-16, where most emoji are two, as they are on X."""
    return len(text.encode("utf-16-le", "surrogatepass")) // 2


def lengths(channel: str | None, caption: str, replies: list[str] | None = None) -> dict[str, str]:
    """Each part of a post and its length, for the agent to quote. Without it
    a model asked how long its post is makes one up: it told a person 237
    characters for a post of 274 (2026-12-10)."""
    most = rules_for(channel).max_chars
    parts = {"caption": caption or "", **{f"reply {i}": r or "" for i, r in enumerate(replies or [], start=1)}}
    return {part: f"{characters(text)} of {most} characters" for part, text in parts.items()}


def copy_problems(
    channel: str | None, caption: str, replies: list[str] | None = None, *, strips_links: bool = False,
) -> list[str]:
    """What is wrong with a post's words for its channel, as sentences a model
    or a person can act on. Empty when it fits. The limits are the platform's
    own, so an over-length post is not a style note: it does not publish.
    ``strips_links``: the post's scheduler deletes every link from the post
    itself on this channel and says nothing, so a link there is a problem and
    the reply, which keeps its links, is where one goes."""
    rules = rules_for(channel)
    out: list[str] = []
    caption = caption or ""
    if (n := characters(caption)) > rules.max_chars:
        out.append(f"The post is {n} characters; {rules.label} allows {rules.max_chars}.")
    if strips_links and (found := links_in(caption)):
        out.append(
            f"{rules.label} loses every link in the post itself on the way out "
            f"({', '.join(found)}), bare domains included. Put the link in the reply, "
            "where it is kept."
        )
    for i, reply in enumerate(replies or [], start=1):
        reply = reply or ""
        if not reply.strip():
            out.append(f"Reply {i} is empty.")
        elif (n := characters(reply)) > rules.max_chars:
            out.append(f"Reply {i} is {n} characters; {rules.label} allows {rules.max_chars}.")
    return out
