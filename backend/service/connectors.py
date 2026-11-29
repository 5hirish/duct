"""Connector registry, auth context, and adapter protocol.

A ``list_accounts`` row has a canonical half the browser reads and a native
half it never does: ``account_id`` / ``account_name`` name the thing being
**picked** (the GA4 property, the GTM container, not its parent account, which
several rows share), and the optional ``entity_url`` / ``entity_detail`` /
``entity_meta`` (built with ``entity_facts``) are what the picker renders as a
favicon, a disambiguating line and short chips. Vocabulary is server-side too
(``ConnectorMeta.entity_noun``), so adding a connector stays one registration,
not a registration plus a frontend table edit.

``ConnectorMeta.server_only_keys`` names credential keys **no request may
write**, and both routes that take credentials from a body refuse them. It
exists for the GitHub App (``service/github/app.py``): Duct's private key mints
a token for any installation id it is handed, so an id a browser could store
is someone else's repository. The four Google connectors' ``refresh_token`` is
server-only for the same reason (issue #456): ``POST
/api/user/connectors/connect-link`` names the user, the OAuth callback parks
the grant, and ``POST /api/user/connectors/claim`` stores it merged over the
row (``service/connector_store.store_oauth_grant``, so a reconnect keeps the
MCC id). **No Google token reaches a client**, in a redirect, a response or
browser storage, and every reader resolves from stored rows.
``ConnectorMeta.settings_keys`` is the opposite list: non-secret keys the user
may change on a stored row (``PATCH /api/user/connectors/{id}``), today only
the Ads ``login_customer_id``.

A new reporting connector is an ``Endpoint`` and an ``ApiError`` subclass over
``service/rest.py``, with a request-shape test (``tests/fakes.py``).
"""

from __future__ import annotations

import logging
from dataclasses import dataclass, field
from typing import Any, Protocol, runtime_checkable
from collections.abc import Callable, Mapping

logger = logging.getLogger(__name__)

# Capability tokens for optional connector features
CAP_ACCOUNTS = "accounts"
CAP_CAMPAIGN_REPORT = "campaign_report"


@dataclass(frozen=True)
class ConnectorMeta:
    """Product-facing connector catalog entry."""

    id: str
    label: str
    oauth_scope: str | None
    capabilities: frozenset[str]
    #: What this connector can do, for the connectors that cannot be asked.
    #: An OAuth connector's real answer is derived per credential from the
    #: scopes it was GRANTED (``service/connector_scopes.access_for``), because
    #: two users of the same connector can hold different permissions. Manual
    #: connectors have no scope to derive from — a Stripe restricted key or a
    #: Meta System User token carries its permissions out of band — so they
    #: declare it here. Read-only is the default because most of them are.
    access: frozenset[str] = frozenset({"read"})
    #: What this connector calls the thing a project gets mapped to, singular
    #: and plural. Search Console has *properties*, Tag Manager has
    #: *containers*, Ads has *accounts* — and a picker that says "Account" over
    #: a list of domain names reads as a bug, because the word is simply wrong.
    #:
    #: Here rather than in the browser because it belongs with the connector it
    #: describes: a new connector is one registration, not a registration plus
    #: an edit to a lookup table in the frontend that nothing would fail without.
    #: "account" is the default because it is the honest generic, and a
    #: connector with nothing to pick never shows the picker at all.
    entity_noun: str = "account"
    entity_noun_plural: str = "accounts"
    #: Credential keys only Duct itself may write. A connector whose server
    #: holds signing authority — the GitHub App's private key mints a token
    #: for any installation id it is handed — stores the grant it verified
    #: under one of these, and a browser that could write the same key could
    #: name someone else's grant. Every route that accepts credentials from a
    #: request refuses them (:func:`server_only_keys_in`). A Google
    #: connector's refresh token is one too: only its OAuth callback has it,
    #: so no token a browser holds can be planted on an account.
    server_only_keys: frozenset[str] = frozenset()
    #: Non-secret keys in the stored blob that the user may read and change
    #: after connecting, without connecting again — the Google Ads manager
    #: (MCC) id. An allow-list rather than "anything not server-only" because
    #: some blob keys are neither secret nor the user's to edit: a GitHub App
    #: row's ``repo`` is what GitHub granted, and renaming it would read a
    #: repository the grant never covered.
    settings_keys: frozenset[str] = frozenset()
    #: True when each stored row already IS the thing a project reads: a GitHub
    #: row is one repository, so a project picks a row and there is nothing
    #: inside it to pick. The browser then shows one picker over the rows
    #: instead of an account picker over repositories with a repository picker
    #: under it that changed nothing a read used (the bound row decides).
    entity_per_row: bool = False
    #: The account a per-row entity belongs to, from its id: GitHub's owner in
    #: ``owner/name``. Lets the dialog say "5hirish · 2 repositories" rather
    #: than list a row per repository that grows with every grant.
    entity_group_of: Callable[[str], str] | None = None
    #: A provider-side grant with fixed permissions: a row whose blob holds
    #: ``grant_key`` was granted exactly ``grant_scopes``. The GitHub App asks
    #: for four read permissions and nothing else, so its rows can show them
    #: in the same permission block as an OAuth connector's scopes.
    grant_key: str | None = None
    grant_scopes: tuple[str, ...] = ()


@dataclass(frozen=True)
class ConnectorAuthContext:
    """User/session credentials and hints (not server env secrets)."""

    connector_id: str
    refresh_token: str | None = None
    extras: Mapping[str, str] = field(default_factory=dict)


@runtime_checkable
class ConnectorAdapter(Protocol):
    """Strategy for connector-specific interactive operations."""

    def list_accounts(self, auth: ConnectorAuthContext) -> list[dict[str, Any]]:
        """Return account rows for UIs; raises ValueError for bad auth, RuntimeError for upstream.

        Rows carry two layers, and the split is what lets one picker render
        every connector:

        * **Canonical.** ``account_id`` (the exact string the API needs) and
          ``account_name`` (what to call it), plus the optional presentation
          keys below. The browser reads only these.
        * **Native.** Whatever else the platform returned — ``site_url``,
          ``property_id``, ``container_id``. Callers that already know which
          connector they are holding still use them; the picker never does.

        The optional presentation keys, all safe to omit:

        ``entity_url``
            A real https URL for the thing, when the thing *is* a place on the
            web. Drives the favicon in the picker, so it is a Search Console
            property or a Tag Manager container's site — not a link to the
            provider's console, which would put the same Google favicon on
            every row and say nothing.
        ``entity_detail``
            One short line under the name, for what the name alone leaves
            ambiguous. A Search Console domain property and a URL-prefix
            property for the same site display identically without it.
        ``entity_meta``
            Short facts, from :func:`entity_facts`. Rendered as chips, so each
            value has to survive being read without its label — a currency, a
            region, an id.
        """
        ...


def entity_facts(*pairs: tuple[str, Any]) -> list[dict[str, str]]:
    """Label/value facts for one entity row, empties dropped.

    A helper rather than a literal in each adapter because the empties are the
    point: every one of these fields is optional upstream, and a chip reading
    "Currency: " is worse than no chip. Written as pairs so an adapter declares
    what it has in one line and never assembles the shape by hand.
    """
    return [
        {"label": str(label), "value": str(value).strip()}
        for label, value in pairs
        if value is not None and str(value).strip()
    ]


CONNECTOR_REGISTRY: dict[str, tuple[ConnectorMeta, ConnectorAdapter]] = {}

# Modules whose import registers a connector. Registration is an import side
# effect, which used to mean the registry was only complete for a process that
# had imported the right routes — true for the running server, false for an
# agent tool, a test, or a script. load_connectors() makes it complete for
# everyone.
_ADAPTER_MODULES: tuple[str, ...] = (
    "service.google.ads",
    "service.google.ga4",
    "service.google.gsc",
    "service.google.gtm",
    "service.apple.ads.fetch",
    "service.meta.ads.fetch",
    "service.openai.ads.fetch",
    "service.revenuecat.fetch",
    "service.stripe.fetch",
    "service.mixpanel.fetch",
    "service.clarity.fetch",
    "service.growthbook.fetch",
    "service.github.fetch",
    "service.rss.fetch",
)

_loaded = False


def load_connectors() -> None:
    """Import every adapter module once, so the registry is complete.

    Idempotent and best-effort per module: one connector whose optional
    dependency is missing must not hide the other eight.
    """
    global _loaded
    if _loaded:
        return
    _loaded = True
    import importlib

    for module in _ADAPTER_MODULES:
        try:
            importlib.import_module(module)
        except Exception:  # noqa: BLE001
            logger.warning("connectors: adapter %s failed to load", module, exc_info=True)


def register_connector(meta: ConnectorMeta, adapter: ConnectorAdapter) -> None:
    CONNECTOR_REGISTRY[meta.id] = (meta, adapter)


def registry() -> dict[str, tuple[ConnectorMeta, ConnectorAdapter]]:
    """The registry, guaranteed populated. Prefer this over reading
    CONNECTOR_REGISTRY directly outside a request that already booted."""
    load_connectors()
    return CONNECTOR_REGISTRY


def get_connector(connector_id: str) -> tuple[ConnectorMeta, ConnectorAdapter]:
    """Return metadata and adapter, or raise KeyError if unknown."""
    load_connectors()
    return CONNECTOR_REGISTRY[connector_id]


def server_only_keys_in(connector_id: str, credentials: Mapping[str, Any]) -> list[str]:
    """Keys in a request's ``credentials`` that only Duct may write, sorted.

    Empty for an unknown connector: the caller's own allow-list refuses those.
    """
    entry = registry().get(connector_id)
    if entry is None:
        return []
    return sorted(entry[0].server_only_keys & set(credentials or {}))


def normalize_connector_id(connector_id: str) -> str:
    """Normalize path or form values: ``google-ads`` → ``google_ads``."""
    return connector_id.strip().lower().replace("-", "_")
