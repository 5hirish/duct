"""The Google Ads read fetchers hand real GAQL to a real client shape.

``FakeAdsClient`` answers ``search_stream`` with ``GoogleAdsRow`` protos built
by the installed library, so the row-walking code (``r.metrics.cost_micros``,
enum names, aggregation across date segments) runs against the real message
types. ``test_vendor_contracts.py`` already proves every GAQL field exists in
the API version; this proves each fetcher sends the query it documents, to
the customer id it was given, and reads the answer back correctly.
"""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from service.google import fetch
from tests.fakes import FakeAdsClient

_CREDS = {"client_id": "cid", "client_secret": "sec", "refresh_token": "rt"}


@pytest.fixture
def ads(monkeypatch):
    """A fake behind ``GoogleAdsClient.load_from_dict``; ``loaded`` is the
    config dict the fetcher built for it."""
    client = FakeAdsClient()
    client.loaded: list[dict] = []

    def load_from_dict(config):
        client.loaded.append(dict(config))
        return client

    monkeypatch.setattr(fetch, "GoogleAdsClient", SimpleNamespace(load_from_dict=load_from_dict))
    return client


def _campaign_row(client, **overrides):
    fields = {
        "campaign.id": 11, "campaign.name": "Brand", "campaign.status": "ENABLED",
        "campaign.advertising_channel_type": "SEARCH",
        "metrics.clicks": 10, "metrics.impressions": 200, "metrics.cost_micros": 5_000_000,
        "metrics.conversions": 2.0, "metrics.conversions_value": 40.0,
    }
    fields.update(overrides)
    return client.row(**fields)


def test_campaigns_queries_both_windows_and_aggregates_date_segments(ads):
    # Two segments of the same campaign, as the API returns them per day.
    ads.rows = [_campaign_row(ads), _campaign_row(ads, **{"metrics.clicks": 5, "metrics.cost_micros": 1_000_000})]

    payload = fetch.fetch_campaigns(
        "123-456-7890", "cid", "sec", "rt", "2026-09-01", "2026-09-14",
        login_customer_id="999-888-7777",
    )

    assert ads.loaded == [{**_CREDS, "use_proto_plus": True, "login_customer_id": "9998887777"}]
    current, previous = ads.queries
    assert current.customer_id == previous.customer_id == "1234567890"
    assert "FROM campaign" in current.query
    assert "BETWEEN '2026-09-01' AND '2026-09-14'" in current.query
    assert "BETWEEN '2026-08-18' AND '2026-08-31'" in previous.query
    assert "campaign.status != 'REMOVED'" in current.query

    (row,) = payload["rows"]
    assert row["campaign_id"] == "11"
    assert row["status"] == "ENABLED"
    assert row["channel_type"] == "SEARCH"
    assert row["clicks"] == 15
    assert row["spend"] == 6.0
    assert row["cost_per_conversion"] == pytest.approx(6.0 / 4.0)
    assert row["previous"]["spend"] == 6.0  # same fake rows answer the previous window
    assert payload["source_metadata"]["window_previous"] == "2026-08-18 to 2026-08-31"
    assert payload["source_metadata"]["account_id"] == "123-456-7890"


def test_campaigns_carry_the_budget_they_are_set_to(ads):
    """Asked to raise a budget by 1, the agent had no budget to add to and
    asked the person what theirs was (2026-12-31). A setting, so the same on
    every row of a campaign and never summed."""
    budget = {"campaign_budget.amount_micros": 15_000_000}
    ads.rows = [
        _campaign_row(ads, **budget),
        _campaign_row(ads, **budget),
        _campaign_row(ads, **{"campaign.id": 12, "campaign.name": "Total budget"}),
    ]

    payload = fetch.fetch_campaigns("1234567890", "cid", "sec", "rt", "2026-09-01", "2026-09-14")

    assert "campaign_budget.amount_micros" in ads.queries[0].query
    by_id = {row["campaign_id"]: row for row in payload["rows"]}
    assert (by_id["11"]["daily_budget"], by_id["11"]["budget_shared"]) == (15.0, False)
    assert by_id["12"]["daily_budget"] is None


def test_campaigns_omits_the_mcc_when_none_is_given(ads):
    fetch.fetch_campaigns("1234567890", "cid", "sec", "rt", "2026-09-01", "2026-09-14")
    assert "login_customer_id" not in ads.loaded[0]


def test_search_terms_reads_the_search_term_view(ads):
    ads.rows = [_campaign_row(ads, **{
        "search_term_view.search_term": "duct ai", "segments.search_term_match_type": "EXACT",
    })]

    result = fetch.fetch_search_terms("1234567890", "2026-09-01", "2026-09-14", **_CREDS)

    (query,) = ads.queries
    assert "FROM search_term_view" in query.query
    assert "ORDER BY metrics.cost_micros DESC" in query.query
    assert "LIMIT 100" in query.query
    (row,) = result["rows"]
    assert row["search_term"] == "duct ai"
    assert row["match_type"] == "EXACT"  # the enum's name, not its integer
    assert row["campaign_name"] == "Brand"
    assert row["roas"] == pytest.approx(40.0 / 5.0)
    assert result["report_type"] == "search_terms"


def test_device_performance_aggregates_per_campaign_and_device(ads):
    ads.rows = [
        _campaign_row(ads, **{"segments.device": "MOBILE"}),
        _campaign_row(ads, **{"segments.device": "MOBILE", "metrics.clicks": 1, "metrics.cost_micros": 1_000_000}),
        _campaign_row(ads, **{"segments.device": "DESKTOP", "metrics.cost_micros": 9_000_000}),
    ]

    result = fetch.fetch_device_performance("1234567890", "2026-09-01", "2026-09-14", **_CREDS)

    assert "segments.device" in ads.queries[0].query
    assert [(r["device"], r["clicks"], r["spend"]) for r in result["rows"]] == [
        ("DESKTOP", 10, 9.0), ("MOBILE", 11, 6.0),
    ]


def test_geo_performance_reads_the_geographic_view(ads):
    ads.rows = [_campaign_row(ads, **{
        "geographic_view.country_criterion_id": 2724, "geographic_view.location_type": "LOCATION_OF_PRESENCE",
    })]

    result = fetch.fetch_geo_performance("1234567890", "2026-09-01", "2026-09-14", **_CREDS)

    assert "FROM geographic_view" in ads.queries[0].query
    (row,) = result["rows"]
    assert row["country_criterion_id"] == "2724"
    assert row["location_type"] == "LOCATION_OF_PRESENCE"


def test_ad_group_performance_aggregates_per_ad_group(ads):
    ads.rows = [
        _campaign_row(ads, **{"ad_group.id": 7, "ad_group.name": "Exact", "ad_group.status": "ENABLED"}),
        _campaign_row(ads, **{"ad_group.id": 7, "ad_group.name": "Exact", "ad_group.status": "ENABLED",
                              "metrics.conversions": 1.0}),
        _campaign_row(ads, **{"ad_group.id": 8, "ad_group.name": "Broad", "ad_group.status": "PAUSED",
                              "metrics.cost_micros": 0}),
    ]

    result = fetch.fetch_ad_group_performance("1234567890", "2026-09-01", "2026-09-14", **_CREDS)

    assert "FROM ad_group" in ads.queries[0].query
    assert "ad_group.status != 'REMOVED'" in ads.queries[0].query
    exact, broad = result["rows"]
    assert (exact["ad_group_id"], exact["conversions"], exact["spend"]) == ("7", 3.0, 10.0)
    assert (broad["ad_group_id"], broad["status"], broad["cost_per_conversion"]) == ("8", "PAUSED", 0.0)


def _keyword_row(client, **overrides):
    fields = {
        "ad_group.id": 7, "ad_group.name": "Exact",
        "ad_group_criterion.criterion_id": 501, "ad_group_criterion.keyword.text": "reporting tool",
        "ad_group_criterion.keyword.match_type": "EXACT", "ad_group_criterion.status": "ENABLED",
    }
    fields.update(overrides)
    return _campaign_row(client, **fields)


def test_keyword_performance_lists_each_keyword_with_what_it_is_changed_by(ads):
    """Duct could pause a keyword and could not find one: the change is
    addressed by ad group and criterion id, and no report carried them."""
    ads.rows = [
        _keyword_row(ads, **{"metrics.cost_micros": 1_000_000, "metrics.clicks": 2}),
        _keyword_row(ads, **{
            "ad_group_criterion.criterion_id": 502, "ad_group_criterion.keyword.text": "saas metrics",
            "ad_group_criterion.keyword.match_type": "PHRASE", "metrics.cost_micros": 9_000_000,
        }),
        # The same criterion id in another ad group is another keyword.
        _keyword_row(ads, **{"ad_group.id": 8, "ad_group.name": "Broad", "ad_group_criterion.status": "PAUSED",
                             "metrics.cost_micros": 0, "metrics.clicks": 0, "metrics.impressions": 0,
                             "metrics.conversions": 0.0}),
    ]

    result = fetch.fetch_keyword_performance("123-456-7890", "2026-09-01", "2026-09-14", **_CREDS)

    (sent,) = ads.queries
    assert sent.customer_id == "1234567890"
    assert "FROM keyword_view" in sent.query
    assert "BETWEEN '2026-09-01' AND '2026-09-14'" in sent.query
    assert "ad_group_criterion.status != 'REMOVED'" in sent.query
    assert "ad_group_criterion.negative = FALSE" in sent.query
    # Filtered by date, never segmented by it: a keyword with no traffic stays.
    assert "segments.date" not in sent.query.split("FROM")[0]

    busiest, second, paused = result["rows"]
    assert (busiest["keyword"], busiest["match_type"], busiest["spend"]) == ("saas metrics", "PHRASE", 9.0)
    assert (second["ad_group_id"], second["criterion_id"], second["clicks"]) == ("7", "501", 2)
    assert (paused["ad_group_id"], paused["criterion_id"], paused["status"]) == ("8", "501", "PAUSED")
    assert (paused["ctr"], paused["cost_per_conversion"]) == (0.0, 0.0)
    assert (result["row_count"], result["keywords_read"]) == (3, 3)


def test_keyword_performance_returns_the_busiest_and_says_how_many_it_read(ads, monkeypatch):
    monkeypatch.setattr(fetch, "KEYWORD_ROW_LIMIT", 2)
    ads.rows = [
        _keyword_row(ads, **{"ad_group_criterion.criterion_id": 500 + n, "metrics.cost_micros": n * 1_000_000})
        for n in range(1, 5)
    ]

    result = fetch.fetch_keyword_performance("1234567890", "2026-09-01", "2026-09-14", **_CREDS)

    assert [row["criterion_id"] for row in result["rows"]] == ["504", "503"]
    assert (result["row_count"], result["keywords_read"]) == (2, 4)


def test_an_api_failure_surfaces_the_provider_message(ads, monkeypatch):
    from google.ads.googleads.errors import GoogleAdsException

    failure = SimpleNamespace(errors=[SimpleNamespace(message="The customer account can't be accessed")])
    exc = GoogleAdsException(None, None, failure, "req-1")
    monkeypatch.setattr(ads, "_search_stream", lambda *_: (_ for _ in ()).throw(exc))

    with pytest.raises(RuntimeError, match="can't be accessed"):
        fetch.fetch_search_terms("1234567890", "2026-09-01", "2026-09-14", **_CREDS)


def test_account_listing_names_each_customer_the_way_every_picker_reads(monkeypatch):
    """The picker and the chat's SelectAccount read ``account_id`` and
    ``account_name`` only. Ads sent its native keys alone, so every account
    listed as id "" and the chat told people to use the Toolbox (2026-12-09)."""
    from service.connectors import ConnectorAuthContext
    from service.google import ads as ads_connector

    client = FakeAdsClient()
    client.accessible = ["customers/3135020397"]
    client.rows = [client.row(**{
        "customer.id": 3135020397, "customer.descriptive_name": "Duct",
        "customer.currency_code": "EUR", "customer.manager": False,
    })]
    monkeypatch.setattr(ads_connector, "GoogleAdsClient", SimpleNamespace(load_from_dict=lambda _: client))
    monkeypatch.setattr(ads_connector, "get_configs", lambda: SimpleNamespace(
        google_oauth_client_id="c", google_oauth_client_secret="s",
        google_ads_client_id="", google_ads_client_secret="",
        google_ads_refresh_token="", google_ads_login_customer_id="",
    ))

    (row,) = ads_connector.GoogleAdsConnector().list_accounts(
        ConnectorAuthContext(connector_id="google_ads", refresh_token="r")
    )

    assert (row["account_id"], row["account_name"], row["entity_detail"]) == ("3135020397", "Duct", "313-502-0397")
    assert row["entity_meta"] == [{"label": "Currency", "value": "EUR"}]
    assert client.queries[0].customer_id == "3135020397"


def test_a_manager_is_listed_as_its_clients_each_signing_in_through_it(monkeypatch):
    """Google lists only accounts reached directly. A client run through a
    manager never appeared, and picking the manager failed every read with
    "Metrics cannot be requested for a manager account" (2026-12-09)."""
    from service.connectors import ConnectorAuthContext
    from service.google import ads as ads_connector

    client = FakeAdsClient()
    client.accessible = ["customers/6069421587", "customers/3057629945"]
    loaded: list[dict] = []
    customers = {
        "6069421587": client.row(**{"customer.id": 6069421587, "customer.descriptive_name": "Own",
                                    "customer.manager": False}),
        "3057629945": client.row(**{"customer.id": 3057629945, "customer.descriptive_name": "Agency",
                                    "customer.manager": True}),
    }
    clients = [
        client.row(**{"customer_client.id": 3135020397, "customer_client.descriptive_name": "Duct",
                      "customer_client.currency_code": "EUR", "customer_client.manager": False}),
        client.row(**{"customer_client.id": 6069421587, "customer_client.descriptive_name": "Own",
                      "customer_client.manager": False}),
        client.row(**{"customer_client.id": 1112223334, "customer_client.descriptive_name": "Sub-manager",
                      "customer_client.manager": True}),
    ]

    def search(customer_id, query):
        client.queries.append((customer_id, query))
        rows = clients if "FROM customer_client" in query else [customers[customer_id]]
        return [SimpleNamespace(results=rows)]

    monkeypatch.setattr(client, "_search_stream", search)

    def load_from_dict(config):
        loaded.append(dict(config))
        return client

    monkeypatch.setattr(ads_connector, "GoogleAdsClient", SimpleNamespace(load_from_dict=load_from_dict))
    monkeypatch.setattr(ads_connector, "get_configs", lambda: SimpleNamespace(
        google_oauth_client_id="c", google_oauth_client_secret="s",
        google_ads_client_id="", google_ads_client_secret="",
        google_ads_refresh_token="", google_ads_login_customer_id="",
    ))

    rows = ads_connector.GoogleAdsConnector().list_accounts(
        ConnectorAuthContext(connector_id="google_ads", refresh_token="r")
    )

    by_id = {r["account_id"]: r for r in rows}
    assert set(by_id) == {"6069421587", "3135020397"}  # no managers: they report nothing
    assert by_id["3135020397"]["login_customer_id"] == "3057629945"
    assert by_id["3135020397"]["entity_detail"] == "313-502-0397 · via Agency"
    assert "login_customer_id" not in by_id["6069421587"]  # reached directly
    assert loaded[-1]["login_customer_id"] == "3057629945"  # the clients asked as the manager
    assert ("3057629945", ads_connector._CLIENTS_QUERY) in client.queries
