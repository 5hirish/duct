"""The publishing port: what Duct asks of a social scheduler (``base.py``)
and which schedulers exist and are connected (``registry.py``).

Import the registry from ``service.publishers.registry``, not from here: the
adapters it lists import this package's types, so naming them here would make
importing an adapter first an import cycle.

Nothing publishes by default: a project publishes through a scheduler its owner
connected, each linked account names the scheduler that holds it
(``content_social_links.publisher``), and a sent post records its own
(``content_posts.publisher``, ``publisher_post_id``), because only the scheduler
holding a queued post can change or cancel it. ``base.py`` is Duct's vocabulary
(``Publisher``, ``RemotePost``, ``RemoteStatus``, ``PublisherError``,
``PostAlreadyOut``) and every caller speaks only it; each adapter lives beside
its client (``service/post_bridge/publisher.py``, ``service/zernio/publisher.py``).
What a scheduler can do per platform is data on its ``PublisherSpec``
(``replies``, ``metrics``, ``strips_links``, ``video``), which
``channel_payload`` folds into what the app reads, so ``channels.RULES`` keeps
only the platform's own facts.

Adding a scheduler is an adapter, a spec in ``registry._SPECS``, a ``VendorKey``
and a transport fake in ``tests/fakes.py``. Adapters speak REST, not the
vendors' MCP servers: publishing runs typed checks, the approval and the
bookkeeping around a call, and settling and metrics run with no model at all.
A scheduler Duct does not support is still reachable through the MCP client
(``service/mcp/``), behind its approval card.
"""

from service.publishers.base import (
    Delivery,
    MediaRef,
    Outgoing,
    PostAlreadyOut,
    PostMetrics,
    Publisher,
    PublisherError,
    PublisherSpec,
    RemotePost,
    RemoteStatus,
    ReportedPost,
    SocialAccount,
    Target,
    UploadTicket,
    VideoDetails,
    VideoLimit,
    Visibility,
)

__all__ = [
    "Delivery",
    "MediaRef",
    "Outgoing",
    "PostAlreadyOut",
    "PostMetrics",
    "Publisher",
    "PublisherError",
    "PublisherSpec",
    "RemotePost",
    "RemoteStatus",
    "ReportedPost",
    "SocialAccount",
    "Target",
    "UploadTicket",
    "VideoDetails",
    "VideoLimit",
    "Visibility",
]
