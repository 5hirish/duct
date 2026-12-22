"""Google Tag Manager connector: container listing, reading one container, and
registry registration.

GTM is deploy-shaped: workspace edits are invisible to production until a
container version is created and published, and a publish changes the live
site for every visitor. The write scopes are requested up front (own consent,
own refresh token — separate from the other Google connectors) so the same
token later serves the staged-execution GTM executors.

Reading a container (``fetch_gtm_container``) is a snapshot, not a report: the
API keeps no history to ask about, so it takes no dates. Until 2026-12-22 there
was no read at all: Duct could change a variable and, asked to list them, had
to say it could not see them.
"""

from __future__ import annotations

import re
from collections.abc import Iterable
from typing import Any

from google.oauth2.credentials import Credentials

from config import get_configs
from service.connectors import (
    CAP_ACCOUNTS,
    ConnectorAuthContext,
    ConnectorMeta,
    entity_facts,
    register_connector,
)
from service.google.constants import (
    GOOGLE_SERVER_ONLY_KEYS,
    GTM_CONNECTOR_ID,
)

_TOKEN_URI = "https://oauth2.googleapis.com/token"
# Publishing takes two of these, not one. Tag Manager publishes a *version*,
# and saving a workspace as a version (`workspaces.create_version`) accepts only
# `edit.containerversions`; `publish` covers the `versions.publish` call that
# follows. The list went out without the version scope until 2026-12-06, though
# Google's reference names it as the only scope `create_version` accepts.
GTM_SCOPES = (
    "https://www.googleapis.com/auth/tagmanager.readonly",
    "https://www.googleapis.com/auth/tagmanager.edit.containers",
    "https://www.googleapis.com/auth/tagmanager.edit.containerversions",
    "https://www.googleapis.com/auth/tagmanager.publish",
)


def build_gtm_service(creds: dict[str, Any], *, scopes: Iterable[str] = GTM_SCOPES):
    """Tag Manager v2 client from an execution-style creds dict. ``scopes`` is
    what the token is refreshed for: a read asks for the read scope alone, so
    it works for someone who declined the write ones."""
    from googleapiclient.discovery import build

    for key in ("client_id", "client_secret", "refresh_token"):
        if not (creds.get(key) or "").strip():
            raise ValueError(f"Missing GTM credential: {key}")
    credentials = Credentials(
        None,
        refresh_token=creds["refresh_token"],
        token_uri=_TOKEN_URI,
        client_id=creds["client_id"],
        client_secret=creds["client_secret"],
        scopes=list(scopes),
    )
    return build("tagmanager", "v2", credentials=credentials, cache_discovery=False)


# ---------------------------------------------------------------------------
# Reading one container
# ---------------------------------------------------------------------------

# Triggers Tag Manager fires on without listing them among the container's own.
_BUILT_IN_TRIGGERS = {
    "2147479553": "All Pages",
    "2147479572": "Consent Initialization - All Pages",
    "2147479573": "Initialization - All Pages",
}
_KINDS = {"tag": "tagId", "trigger": "triggerId", "variable": "variableId"}
# Where an item is kept, never what it does: these differ between a workspace
# and the version published from it for the same, unedited item.
_BOOKKEEPING = frozenset({"path", "workspaceId", "fingerprint", "tagManagerUrl", "parentFolderId"})
# Every visitor downloads a web container whole, so its settings are no secret.
# Any other kind (a server's, an app's) is where vendors' API tokens are kept,
# under whatever name the vendor chose, so only the settings' names are read.
_PUBLIC_CONTEXTS = frozenset({"web", "amp"})
# And in a web container, what someone put there by mistake: hidden by what a
# setting is called and by its shape. A second line, not the first.
_SECRET_NAME = re.compile(
    r"secret|token|pass(w|phrase|$)|pwd|credential|bearer|cookie|signature|auth(?!or(?!i))|[a-z0-9][_ -]?key$", re.I)
_KEY_SHAPED = re.compile(r"(?=[A-Za-z0-9_\-]*\d)(?=[A-Za-z0-9_\-]*[A-Za-z])[A-Za-z0-9_\-]{24,}")
_HIDDEN = "[hidden]"
_CONDITIONS = ("filter", "customEventFilter", "autoEventFilter")
MAX_SETTINGS_CHARS = 400
# Google allows a project 25 calls in 100 seconds, and one read makes seven.
_RETRIES = 3


def default_workspace(workspaces: list[dict[str, Any]]) -> dict[str, Any]:
    """The workspace Duct reads and stages in: Tag Manager's own default."""
    return next((w for w in workspaces if w.get("name", "").lower() == "default workspace"), workspaces[0])


def fetch_gtm_container(
    container_path: str, *, refresh_token: str, client_id: str, client_secret: str,
) -> dict[str, Any]:
    """Every tag, trigger and variable in the container's workspace, each held
    against the published version. Raises what Google raised."""
    from googleapiclient.errors import HttpError

    containers = build_gtm_service(
        {"refresh_token": refresh_token, "client_id": client_id, "client_secret": client_secret},
        scopes=GTM_SCOPES[:1],
    ).accounts().containers()
    contexts = containers.get(path=container_path).execute(num_retries=_RETRIES).get("usageContext", [])
    public = bool(contexts) and set(contexts) <= _PUBLIC_CONTEXTS
    workspaces = containers.workspaces().list(parent=container_path).execute(num_retries=_RETRIES).get("workspace", [])
    if not workspaces:
        raise ValueError("This container has no workspace to read")
    workspace = default_workspace(workspaces)

    def every(collection: Any, key: str) -> list[dict[str, Any]]:
        found: list[dict[str, Any]] = []
        page = ""
        while True:
            asked = {"parent": workspace["path"], **({"pageToken": page} if page else {})}
            response = collection.list(**asked).execute(num_retries=_RETRIES)
            found += response.get(key, [])
            page = response.get("nextPageToken", "")
            if not page:
                return found

    inside = containers.workspaces()
    items = {
        "tag": every(inside.tags(), "tag"),
        "trigger": every(inside.triggers(), "trigger"),
        "variable": every(inside.variables(), "variable"),
    }
    built_in = every(inside.built_in_variables(), "builtInVariable")
    try:
        live = containers.versions().live(parent=container_path).execute(num_retries=_RETRIES)
    except HttpError as exc:
        if exc.resp.status != 404:
            raise
        live = {}  # nothing was ever published

    triggers = _BUILT_IN_TRIGGERS | {t["triggerId"]: t.get("name", "") for t in [*live.get("trigger", []), *items["trigger"]]}
    rows: list[dict[str, Any]] = []
    for kind, id_key in _KINDS.items():
        published = {item[id_key]: item for item in live.get(kind, [])}
        for item in items[kind]:
            was = published.pop(item[id_key], None)
            state = "draft" if was is None else "live" if _same(item, was) else "edited"
            rows.append(_row(kind, item, state, triggers, public=public))
        rows += [_row(kind, item, "deleted", triggers, public=public) for item in published.values()]
    published_built_in = {b.get("type") for b in live.get("builtInVariable", [])}
    rows += [
        {"kind": "built-in variable", "name": b.get("name", ""), "type": b.get("type", ""),
         "state": "live" if b.get("type") in published_built_in else "draft"}
        for b in built_in
    ]
    return {
        "rows": rows,
        "summary": {
            "container_for": contexts,
            **({} if public else {"settings_note": "Only the names of settings are read: this kind of container can hold API tokens."}),
            "workspace": workspace.get("name", ""),
            "workspace_path": workspace["path"],
            "other_workspaces": [w.get("name", "") for w in workspaces if w is not workspace],
            "live_version": {"id": live.get("containerVersionId", ""), "name": live.get("name", "")} if live else None,
            "not_live_as_shown": sum(row["state"] != "live" for row in rows),
        },
    }


def _same(item: dict[str, Any], published: dict[str, Any]) -> bool:
    def content(x: dict[str, Any]) -> dict[str, Any]:
        return {k: v for k, v in x.items() if k not in _BOOKKEEPING}

    return content(item) == content(published)


def _row(kind: str, item: dict[str, Any], state: str, triggers: dict[str, str], *, public: bool) -> dict[str, Any]:
    row: dict[str, Any] = {"kind": kind, "name": item.get("name", ""), "type": item.get("type", ""), "state": state}
    if kind == "tag":
        for field, key in (("fires_on", "firingTriggerId"), ("blocked_by", "blockingTriggerId")):
            row[field] = ", ".join(triggers.get(i) or f"trigger {i}" for i in item.get(key, []))
        row["paused"] = bool(item.get("paused"))
    if not public:
        row["settings"] = ", ".join(p.get("key", "") for p in item.get("parameter", []))
        return row
    if kind != "tag" and _SECRET_NAME.search(row["name"]):
        # A constant called "Meta access token" keeps it under a setting called
        # "value". A tag is named for its vendor, so its own settings decide.
        row["settings"] = _HIDDEN
        return row
    conditions = [_condition(c) for key in _CONDITIONS for c in item.get(key, [])]
    said = "; ".join([*conditions, *(s for p in item.get("parameter", []) if (s := _setting(p)))])
    row["settings"] = said if len(said) <= MAX_SETTINGS_CHARS else said[: MAX_SETTINGS_CHARS - 1] + "…"
    return row


def _plain(value: Any) -> str:
    """One value on one line, with anything shaped like a key hidden."""
    from service.memory import redact_secrets

    return _KEY_SHAPED.sub(_HIDDEN, redact_secrets(" ".join(str(value or "").split())))


def _value(parameter: dict[str, Any]) -> str:
    """A setting as it is read: a list of its parts, a map as its pairs."""
    if parameter.get("list"):
        return "[" + ", ".join(_value(p) for p in parameter["list"]) + "]"
    if parts := parameter.get("map"):
        plain = not any(p.get("list") or p.get("map") for p in parts)
        # In a settings table one part names the setting and another holds it,
        # in no fixed order, so one telling word hides the rest of the row.
        said = [str(p.get(f) or "").strip() for p in parts for f in ("key", "value")]
        if any(_SECRET_NAME.search(word) for word in said) or "key" in (str(p.get("value")).lower() for p in parts):
            return "{" + ", ".join(f"{p.get('key', '')}={_HIDDEN}" for p in parts) + "}"
        if plain and len(parts) == 2:
            return ": ".join(_plain(p.get("value")) for p in parts)
        return "{" + ", ".join(s for p in parts if (s := _setting(p))) + "}"
    return _plain(parameter.get("value"))


def _setting(parameter: dict[str, Any]) -> str:
    key = parameter.get("key", "")
    value = _value(parameter)
    if not value or value == "[]":
        return ""
    return f"{key}={_HIDDEN if _SECRET_NAME.search(key) else value}"


def _condition(condition: dict[str, Any]) -> str:
    held = {p.get("key"): p.get("value", "") for p in condition.get("parameter", [])}
    against = "not " if str(held.get("negate", "")).lower() == "true" else ""
    compared = _HIDDEN if _SECRET_NAME.search(str(held.get("arg0", "")).strip("{ }")) else _plain(held.get("arg1"))
    return f"{_plain(held.get('arg0'))} {against}{condition.get('type', '')} {compared}".strip()


class GTMConnector:
    """Interactive GTM operations (container listing for the account picker)."""

    def list_accounts(self, auth: ConnectorAuthContext) -> list[dict[str, Any]]:
        cfg = get_configs()
        refresh_token = (auth.refresh_token or "").strip()
        client_id = cfg.google_oauth_client_id or cfg.google_ads_client_id
        client_secret = cfg.google_oauth_client_secret or cfg.google_ads_client_secret

        gaps: list[str] = []
        if not refresh_token:
            gaps.append("refresh_token")
        if not client_id:
            gaps.append("GOOGLE_OAUTH_CLIENT_ID or GOOGLE_ADS_CLIENT_ID")
        if not client_secret:
            gaps.append("GOOGLE_OAUTH_CLIENT_SECRET or GOOGLE_ADS_CLIENT_SECRET")
        if gaps:
            raise ValueError("Missing GTM credentials: " + "; ".join(gaps))

        service = build_gtm_service(
            {
                "refresh_token": refresh_token,
                "client_id": client_id,
                "client_secret": client_secret,
            }
        )
        try:
            accounts = service.accounts().list().execute().get("account", [])
        except Exception as exc:  # noqa: BLE001 — surface upstream failures as 502
            raise RuntimeError(f"GTM account listing failed: {exc}") from exc

        rows: list[dict[str, Any]] = []
        for account in accounts:
            account_id = account.get("accountId", "")
            account_name = account.get("name", "") or f"Account {account_id}"
            try:
                containers = (
                    service.accounts()
                    .containers()
                    .list(parent=f"accounts/{account_id}")
                    .execute()
                    .get("container", [])
                )
            except Exception as exc:  # noqa: BLE001 — skip unreadable accounts, keep the rest
                rows.append(
                    {
                        "account_id": account_id,
                        "account_name": account_name,
                        "entity_detail": f"Containers unavailable — {exc}",
                        "entity_meta": [],
                        "container_id": "",
                        "public_id": "",
                        "container_name": f"(containers unavailable: {exc})",
                        "path": "",
                    }
                )
                continue
            for container in containers:
                # e.g. "accounts/123/containers/456" — the executor target.
                path = container.get("path", "")
                container_id = container.get("containerId", "")
                public_id = container.get("publicId", "")
                rows.append(
                    {
                        # The canonical pair names the thing being *picked*,
                        # which for GTM is the container, not its parent
                        # account — same correction GA4 needed. Keyed on the
                        # account it produced one row per container all sharing
                        # one id, so the picker rendered N identical options
                        # and picking any of them stored the same value.
                        "account_id": path or container_id or public_id,
                        "account_name": container.get("name", "") or public_id,
                        "entity_detail": account_name,
                        "entity_meta": entity_facts(("Container", public_id)),
                        # The parent, under a name that says which it is.
                        "parent_account_id": account_id,
                        "parent_account_name": account_name,
                        "container_id": container_id,
                        "public_id": public_id,
                        "container_name": container.get("name", ""),
                        "path": path,
                    }
                )
        rows.sort(key=lambda r: (r.get("parent_account_name", "").lower(), r["account_name"].lower()))
        return rows


GTM_META = ConnectorMeta(
    id=GTM_CONNECTOR_ID,
    label="Google Tag Manager",
    oauth_scope=" ".join(GTM_SCOPES),
    capabilities=frozenset({CAP_ACCOUNTS}),
    entity_noun="container",
    entity_noun_plural="containers",
    server_only_keys=GOOGLE_SERVER_ONLY_KEYS,
)

register_connector(GTM_META, GTMConnector())
