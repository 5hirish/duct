"""The GA4 fetchers build real Data API requests.

``fetch_ga4_landing_pages`` imported ``StringFilter`` from the types module,
but the library nests it as ``Filter.StringFilter`` — so every filtered
landing-page pull raised ``ImportError`` from the connector's first commit
until 2026-09-13, and the agent reported "Google Analytics returned an API
error". Nothing caught it because every caller was faked one layer up. This
builds the request against the real library with only the client faked.
"""

from __future__ import annotations

from service.google import ga4


class _Value:
    def __init__(self, value):
        self.value = value


class _Row:
    def __init__(self, dims, metrics):
        self.dimension_values = [_Value(d) for d in dims]
        self.metric_values = [_Value(str(m)) for m in metrics]


class _Response:
    def __init__(self, rows):
        self.rows = rows


class _FakeClient:
    requests: list = []

    def __init__(self, credentials=None):
        self.credentials = credentials

    def run_report(self, req):
        type(self).requests.append(req)
        # One canned row, shaped to whichever report asked: landing pages carry
        # a channel between the page and the source/medium, conversion paths
        # do not.
        dims = ["/pricing", "Paid Search", "google / cpc"] if len(req.dimensions) == 3 else ["/pricing", "google / cpc"]
        return _Response([_Row(dims, [12, 0.4, 0.6, 33.5, 2, 99.0])])


def test_landing_pages_returns_every_channel_tagged(monkeypatch):
    """This report was filtered to `google / cpc`, so the organic goals were
    handed paid traffic under an 'organic landing pages' guide. It is
    unfiltered now, and each row says which channel it is."""
    import google.analytics.data_v1beta as data_api

    monkeypatch.setattr(data_api, "BetaAnalyticsDataClient", _FakeClient)
    monkeypatch.setattr(ga4, "_build_credentials", lambda **_: object())
    _FakeClient.requests = []

    result = ga4.fetch_ga4_landing_pages(
        "360006549", "2026-08-14", "2026-09-12",
        refresh_token="r", client_id="c", client_secret="s",
    )

    req = _FakeClient.requests[0]
    assert req.property == "properties/360006549"
    assert not req.dimension_filter.filter.field_name  # no channel filter at all
    assert [d.name for d in req.dimensions] == ["pagePath", "sessionDefaultChannelGroup", "sessionSourceMedium"]
    assert [m.name for m in req.metrics][4] == ga4.KEY_EVENTS_METRIC
    assert result["row_count"] == 1
    assert result["rows"][0]["page_path"] == "/pricing"
    assert result["rows"][0]["conversions"] == 2.0
    assert result["rows"][0]["channel"] == "Paid Search"


def test_the_daily_report_dates_a_drop_and_writes_a_silent_day_as_zero(monkeypatch):
    import google.analytics.data_v1beta as data_api

    class _Daily(_FakeClient):
        def run_report(self, req):
            type(self).requests.append(req)
            return _Response([_Row(["20260814"], [410, 15, 119.85]), _Row(["20260816"], [398, 1, 7.99])])

    monkeypatch.setattr(data_api, "BetaAnalyticsDataClient", _Daily)
    monkeypatch.setattr(ga4, "_build_credentials", lambda **_: object())
    _Daily.requests = []

    result = ga4.fetch_ga4_daily("360006549", "2026-08-14", "2026-08-17", refresh_token="r", client_id="c", client_secret="s")

    req = _Daily.requests[0]
    assert [d.name for d in req.dimensions] == ["date"] and req.limit == ga4.DAILY_ROWS
    assert [m.name for m in req.metrics] == ["sessions", ga4.KEY_EVENTS_METRIC, "totalRevenue"]
    assert req.order_bys[0].dimension.dimension_name == "date" and not req.order_bys[0].desc
    assert [(r["date"], r["sessions"], r["conversions"]) for r in result["rows"]] == [
        ("2026-08-14", 410, 15.0), ("2026-08-15", 0, 0), ("2026-08-16", 398, 1.0),
    ], "no row past the last day GA4 sent: that is not known to be zero"


def test_conversion_paths_orders_channels_by_key_events(monkeypatch):
    import google.analytics.data_v1beta as data_api

    monkeypatch.setattr(data_api, "BetaAnalyticsDataClient", _FakeClient)
    monkeypatch.setattr(ga4, "_build_credentials", lambda **_: object())
    _FakeClient.requests = []

    result = ga4.fetch_ga4_conversion_paths(
        " 360006549 ", "2026-08-14", "2026-09-12",
        refresh_token="r", client_id="c", client_secret="s",
    )

    req = _FakeClient.requests[0]
    assert req.property == "properties/360006549"  # whitespace never reaches the resource name
    assert [d.name for d in req.dimensions] == ["sessionSourceMedium", "sessionDefaultChannelGroup"]
    assert [m.name for m in req.metrics] == [ga4.KEY_EVENTS_METRIC, "totalRevenue", "sessions", "engagedSessions"]
    assert req.order_bys[0].metric.metric_name == ga4.KEY_EVENTS_METRIC
    assert req.order_bys[0].desc is True
    assert req.limit == 100
    # The fake answers with the landing-page row shape; only the first four
    # metric cells are read here, and the dimension pair maps positionally.
    row = result["rows"][0]
    assert row["session_source_medium"] == "/pricing"
    assert row["session_default_channel_group"] == "google / cpc"
    assert (row["conversions"], row["total_revenue"], row["sessions"], row["engaged_sessions"]) == (12.0, 0.4, 0, 33)


class _CaveatedClient(_FakeClient):
    """Answers with the library's own response type, so a field this module
    misspells fails here rather than on a customer's property."""

    metadata = None

    def run_report(self, req):
        from google.analytics.data_v1beta.types import DimensionValue, MetricValue, Row, RunReportResponse

        type(self).requests.append(req)
        return RunReportResponse(
            rows=[Row(
                dimension_values=[DimensionValue(value=v) for v in ("/pricing", "Organic Search", "google / organic")],
                metric_values=[MetricValue(value=str(m)) for m in (12, 0.4, 0.6, 33.5, 2, 99.0)],
            )],
            row_count=1,
            metadata=type(self).metadata,
        )


def _pull(monkeypatch, metadata, fetch):
    import google.analytics.data_v1beta as data_api

    monkeypatch.setattr(data_api, "BetaAnalyticsDataClient", _CaveatedClient)
    monkeypatch.setattr(ga4, "_build_credentials", lambda **_: object())
    _CaveatedClient.metadata = metadata
    return fetch("360006549", "2026-08-14", "2026-09-12", refresh_token="r", client_id="c", client_secret="s")


def test_ga4s_own_caveats_ride_on_the_payload(monkeypatch):
    """GA4 thresholds, samples, rolls up and date-truncates without an error;
    the rows that come back just add up to less. A brief quoted them as the
    whole window until the report said otherwise."""
    from google.analytics.data_v1beta.types import ResponseMetaData, SamplingMetadata

    reason = ResponseMetaData.DataTruncationReason
    metadata = ResponseMetaData(
        subject_to_thresholding=True,
        data_loss_from_other_row=True,
        sampling_metadatas=[SamplingMetadata(samples_read_count=250_000, sampling_space_size=1_000_000)],
        data_truncation_reasons=[reason(
            data_truncation_type=reason.DataTruncationType.DATA_TRUNCATION_TYPE_PROPERTY,
            data_truncation_date="2026-08-20",
        )],
    )

    result = _pull(monkeypatch, metadata, ga4.fetch_ga4_landing_pages)

    notes = result["data_quality"]
    assert [n.split(":")[0] for n in notes] == ["thresholded", "sampled", "other_row", "date_truncated"]
    assert "25.0% of events (250,000 of 1,000,000)" in notes[1]
    assert "property" in notes[3] and "before 2026-08-20" in notes[3]
    # Ahead of the rows, so a payload cut for size keeps it.
    assert list(result).index("data_quality") < list(result).index("rows")
    assert _pull(monkeypatch, metadata, ga4.fetch_ga4_conversion_paths)["data_quality"] == notes


def test_a_report_ga4_raised_nothing_about_carries_no_caveat(monkeypatch):
    from google.analytics.data_v1beta.types import ResponseMetaData

    assert "data_quality" not in _pull(monkeypatch, ResponseMetaData(currency_code="USD"), ga4.fetch_ga4_landing_pages)


def test_property_listing_reads_account_summaries_from_the_admin_api(monkeypatch):
    from types import SimpleNamespace

    from service.connectors import ConnectorAuthContext
    from tests.fakes import RecordingHttp, discovery_build_offline

    http = RecordingHttp({"accountSummaries": {"accountSummaries": [
        {"displayName": "Acme", "propertySummaries": [
            {"property": "properties/2", "displayName": "Website"},
            {"property": "properties/1", "displayName": "App"},
            {"displayName": "no resource name"},
        ]},
    ]}})
    discovery_build_offline(monkeypatch, http)
    monkeypatch.setattr(ga4, "get_configs", lambda: SimpleNamespace(
        google_oauth_client_id="c", google_oauth_client_secret="s",
        google_ads_client_id="", google_ads_client_secret="",
    ))

    rows = ga4.GA4Connector().list_accounts(ConnectorAuthContext(connector_id="ga4", refresh_token="r"))

    (call,) = http.calls
    assert call.uri.startswith("https://analyticsadmin.googleapis.com/v1beta/accountSummaries?pageSize=200")
    assert [(r["account_id"], r["account_name"], r["parent_account_name"]) for r in rows] == [
        ("1", "App", "Acme"), ("2", "Website", "Acme"),
    ]


def test_weekly_users_asks_for_iso_weeks_oldest_first(monkeypatch):
    """#564: the series a best-week milestone reads. Users are not additive,
    so the catalog gives the metric no `agg` and nothing sums it."""
    import google.analytics.data_v1beta as data_api

    class _Weeks(_FakeClient):
        def run_report(self, req):
            type(self).requests.append(req)
            return _Response([_Row(["202644"], [1200]), _Row(["202645"], [1530])])

    monkeypatch.setattr(data_api, "BetaAnalyticsDataClient", _Weeks)
    monkeypatch.setattr(ga4, "_build_credentials", lambda **_: object())
    _Weeks.requests = []
    result = ga4.fetch_ga4_weekly_users("360006549", "2025-11-11", "2026-11-11",
                                        refresh_token="r", client_id="c", client_secret="s")
    req = _Weeks.requests[0]
    assert [d.name for d in req.dimensions] == ["isoYearIsoWeek"]
    assert [m.name for m in req.metrics] == ["activeUsers"]
    assert req.order_bys[0].dimension.dimension_name == "isoYearIsoWeek"
    assert result["rows"] == [{"iso_week": "202644", "active_users": 1200}, {"iso_week": "202645", "active_users": 1530}]

    from agents.insights.catalog.ga4 import ENTITY_CATALOG
    weekly = next(e for e in ENTITY_CATALOG["entities"] if e["entity_id"] == "ga4_weekly_users")
    assert "agg" not in weekly["fields"]["active_users"]
