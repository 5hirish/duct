"""Google Ads connector: account listing and registry registration."""

from __future__ import annotations

import logging
from typing import Any

from google.ads.googleads.client import GoogleAdsClient
from google.ads.googleads.errors import GoogleAdsException

from config import get_configs
from service.connectors import (
    CAP_ACCOUNTS,
    CAP_CAMPAIGN_REPORT,
    ConnectorAuthContext,
    ConnectorMeta,
    entity_facts,
    register_connector,
)
from service.google.constants import (
    GOOGLE_ADS_CONNECTOR_ID,
    GOOGLE_SERVER_ONLY_KEYS,
    LOGIN_CUSTOMER_ID_KEY,
)

logger = logging.getLogger(__name__)


def _norm_customer_id(customer_id: str) -> str:
    return customer_id.replace("-", "").strip()


def _dashed(customer_id: str) -> str:
    """``3135020397`` → ``313-502-0397``, the form the Ads UI shows."""
    digits = _norm_customer_id(customer_id)
    if len(digits) != 10 or not digits.isdigit():
        return digits
    return f"{digits[:3]}-{digits[3:6]}-{digits[6:]}"


def list_accessible_accounts(
    client_id: str,
    client_secret: str,
    refresh_token: str,
    login_customer_id: str = "",
) -> list[dict[str, Any]]:
    """List Google Ads customer accounts for OAuth credentials.

    ``login_customer_id`` (digits only, no dashes) should be your **manager (MCC)
    customer ID** when the signed-in user accesses child accounts through that
    MCC. Without it, ``search_stream`` often fails for sub-accounts and this
    function returns an empty list after silently skipping errors.
    """
    creds: dict[str, Any] = {
        "client_id": client_id,
        "client_secret": client_secret,
        "refresh_token": refresh_token,
        "use_proto_plus": True,
    }
    login = _norm_customer_id(login_customer_id)
    if login:
        creds["login_customer_id"] = login
    client = GoogleAdsClient.load_from_dict(creds)
    customer_service = client.get_service("CustomerService")
    google_ads_service = client.get_service("GoogleAdsService")

    try:
        response = customer_service.list_accessible_customers()
    except GoogleAdsException as exc:
        message = exc.failure.errors[0].message if exc.failure.errors else str(exc)
        raise RuntimeError(message) from exc

    resource_names = list(response.resource_names)
    if not resource_names:
        logger.warning(
            "Google Ads list_accessible_customers returned no accounts. "
            "Common causes: the Cloud project that owns the OAuth client is still on Test "
            "access (production accounts blocked — check its Google Ads API Overview page "
            "in Cloud Console), wrong Google user for OAuth, or Ads API not enabled for "
            "that project."
        )
        return []

    query = (
        "SELECT customer.id, customer.descriptive_name, customer.currency_code, "
        "customer.time_zone, customer.manager FROM customer LIMIT 1"
    )
    results: list[dict[str, Any]] = []
    for resource_name in resource_names:
        customer_id = _norm_customer_id(resource_name.split("/")[-1])
        try:
            stream = google_ads_service.search_stream(customer_id=customer_id, query=query)
            row = None
            for batch in stream:
                if batch.results:
                    row = batch.results[0]
                    break
            if row is None:
                logger.warning(
                    "Google Ads search_stream returned no rows for customer_id=%s "
                    "(check access and GOOGLE_ADS_LOGIN_CUSTOMER_ID if this is an MCC child).",
                    customer_id,
                )
                continue
            results.append(_account_row(row.customer))
        except Exception as exc:
            logger.warning(
                "Google Ads account list skipped customer_id=%s: %s. "
                "If this is a sub-account under an MCC, set GOOGLE_ADS_LOGIN_CUSTOMER_ID "
                "to the manager ID (digits only).",
                customer_id,
                exc,
            )
            continue

    if resource_names and not results:
        logger.warning(
            "list_accessible_customers returned %d resource(s) but none could be queried. "
            "Set GOOGLE_ADS_LOGIN_CUSTOMER_ID to your MCC (e.g. 9723262372) and retry.",
            len(resource_names),
        )

    # Google lists only the accounts a person reaches directly. A client run
    # through a manager (MCC) is reached through it and never listed, and the
    # manager itself refuses every metric ("Metrics cannot be requested for a
    # manager account"). So a manager stands for its clients: they are listed
    # in its place, each carrying the manager to sign in through.
    direct = {r["account_id"] for r in results if not r["manager"]}
    readable = [r for r in results if not r["manager"]]
    for manager in (r for r in results if r["manager"]):
        for client_row in _manager_clients(creds, manager["account_id"]):
            if client_row.manager or str(client_row.id) in direct:
                continue
            direct.add(str(client_row.id))
            readable.append(_account_row(client_row, via=manager))

    readable.sort(key=lambda item: item["account_name"].lower())
    return readable


_CLIENTS_QUERY = (
    "SELECT customer_client.id, customer_client.descriptive_name, "
    "customer_client.currency_code, customer_client.time_zone, customer_client.manager "
    "FROM customer_client "
    "WHERE customer_client.level = 1 AND customer_client.status = 'ENABLED'"
)


def _manager_clients(creds: dict[str, Any], manager_id: str) -> list[Any]:
    """A manager's direct, enabled clients, asked as that manager.

    Best-effort: a manager whose clients cannot be listed is left out, which
    is what it was before (it was never readable).
    """
    try:
        client = GoogleAdsClient.load_from_dict({**creds, "login_customer_id": manager_id})
        service = client.get_service("GoogleAdsService")
        return [
            row.customer_client
            for batch in service.search_stream(customer_id=manager_id, query=_CLIENTS_QUERY)
            for row in batch.results
        ]
    except Exception as exc:  # noqa: BLE001 — the direct accounts still list
        logger.warning("Google Ads: could not list the clients of manager %s: %s", manager_id, exc)
        return []


def _account_row(customer: Any, *, via: dict[str, Any] | None = None) -> dict[str, Any]:
    """One listing row from a ``customer`` or ``customer_client`` message.

    Canonical keys first (service/connectors.py): the picker and the chat's
    SelectAccount read only those. Without them every Ads account listed as
    id "" and was dropped, so the chat sent people to the Toolbox
    (2026-12-09). ``via`` is the manager a client is reached through; its id
    rides along as ``login_customer_id``, which a read of this client needs.
    """
    account = str(customer.id)
    name = customer.descriptive_name or f"Customer {_dashed(account)}"
    currency = customer.currency_code or "USD"
    # The id as the Ads UI prints it, which is how people type it.
    detail = _dashed(account) + (f" · via {via['account_name']}" if via else "")
    row = {
        "account_id": account,
        "account_name": name,
        "entity_detail": detail,
        "entity_meta": entity_facts(("Currency", currency)),
        "customer_id": account,
        "descriptive_name": name,
        "currency_code": currency,
        "time_zone": customer.time_zone or "",
        "manager": bool(customer.manager),
    }
    if via:
        row[LOGIN_CUSTOMER_ID_KEY] = via["account_id"]
    return row


class GoogleAdsConnector:
    """Interactive Google Ads operations (accounts, etc.)."""

    def list_accounts(self, auth: ConnectorAuthContext) -> list[dict[str, Any]]:
        cfg = get_configs()
        rt = (auth.refresh_token or "").strip() or cfg.google_ads_refresh_token
        cid = cfg.google_oauth_client_id or cfg.google_ads_client_id
        secret = cfg.google_oauth_client_secret or cfg.google_ads_client_secret
        gaps: list[str] = []
        if not rt:
            gaps.append("a connected Google Ads account (or GOOGLE_ADS_REFRESH_TOKEN env)")
        if not cid:
            gaps.append("GOOGLE_OAUTH_CLIENT_ID or GOOGLE_ADS_CLIENT_ID")
        if not secret:
            gaps.append("GOOGLE_OAUTH_CLIENT_SECRET or GOOGLE_ADS_CLIENT_SECRET")
        if gaps:
            raise ValueError("Missing Google Ads API credentials: " + "; ".join(gaps))
        login = (auth.extras.get("login_customer_id") or "").strip() or cfg.google_ads_login_customer_id
        return list_accessible_accounts(cid, secret, rt, login_customer_id=login)


GOOGLE_ADS_META = ConnectorMeta(
    id=GOOGLE_ADS_CONNECTOR_ID,
    label="Google Ads",
    oauth_scope="https://www.googleapis.com/auth/adwords",
    capabilities=frozenset({CAP_ACCOUNTS, CAP_CAMPAIGN_REPORT}),
    server_only_keys=GOOGLE_SERVER_ONLY_KEYS,
    settings_keys=frozenset({LOGIN_CUSTOMER_ID_KEY}),
)

register_connector(GOOGLE_ADS_META, GoogleAdsConnector())
