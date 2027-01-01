"""Entity catalog for Google Ads supplementary analysis."""

from __future__ import annotations

ENTITY_CATALOG = {
    "connector_id": "google_ads",
    "schema_version": "1.0.0",
    "last_audited": "2026-12-31",
    "api_version": "v26",
    "audit_notes": (
        "Fields verified against the dicts service/google/fetch.py returns. "
        "api_version tracks google-ads client _DEFAULT_VERSION, which get_service() "
        "uses because no version is pinned at the call site."
    ),
    "entities": [
        {
            "entity_id": "campaign_performance",
            "label": "Campaign Performance",
            "fetch_fn": "fetch_campaign_performance",
            "description": (
                "Per-campaign spend, clicks, impressions, conversions, conversion value, "
                "ROAS, CPA, and period comparison, with each campaign's status and the "
                "daily budget it is set to now."
            ),
            "fields": {
                "campaign_name": {"type": "dimension", "label": "Campaign"},
                "status": {"type": "dimension"},
                "daily_budget": {"type": "dimension", "label": "Daily budget"},
                "spend": {"type": "metric", "unit": "currency", "agg": "sum"},
                "clicks": {"type": "metric", "unit": "count", "agg": "sum"},
                "impressions": {"type": "metric", "unit": "count", "agg": "sum"},
                "conversions": {"type": "metric", "unit": "count", "agg": "sum"},
                "conversion_value": {"type": "metric", "unit": "currency", "agg": "sum"},
                "roas": {"type": "metric", "unit": "ratio", "agg": "avg", "ratio": ["conversion_value", "spend"]},
                "cost_per_conversion": {"type": "metric", "unit": "currency", "agg": "avg", "ratio": ["spend", "conversions"]},
                "ctr": {"type": "metric", "unit": "percent", "agg": "avg", "ratio": ["clicks", "impressions"]},
                "action": {
                    "type": "classification",
                    "values": ["scale", "pause", "monitor", "refine", "refresh", "investigate"],
                },
            },
            "sortable_by": ["spend", "roas", "cost_per_conversion", "conversions"],
            "typical_row_count": "5-50 campaigns",
        },
        {
            "entity_id": "search_terms",
            "label": "Search Terms",
            "fetch_fn": "fetch_search_terms",
            "description": "Top search terms by spend with match type and efficiency metrics.",
            "fields": {
                "search_term": {"type": "dimension", "label": "Search Term"},
                "campaign_name": {"type": "dimension"},
                "match_type": {"type": "dimension", "values": ["EXACT", "PHRASE", "BROAD"]},
                "spend": {"type": "metric", "unit": "currency", "agg": "sum"},
                "clicks": {"type": "metric", "unit": "count", "agg": "sum"},
                "conversions": {"type": "metric", "unit": "count", "agg": "sum"},
                "cost_per_conversion": {"type": "metric", "unit": "currency", "agg": "avg", "ratio": ["spend", "conversions"]},
                "roas": {"type": "metric", "unit": "ratio", "agg": "avg", "ratio": ["conversion_value", "spend"]},
                "ctr": {"type": "metric", "unit": "percent", "agg": "avg", "ratio": ["clicks", "impressions"]},
            },
            "sortable_by": ["spend", "cost_per_conversion", "roas", "conversions"],
            "typical_row_count": "up to 100 terms",
        },
        {
            "entity_id": "device_performance",
            "label": "Device Performance",
            "fetch_fn": "fetch_device_performance",
            "description": "Campaign by device segmentation with efficiency signals.",
            "fields": {
                "campaign_name": {"type": "dimension"},
                "device": {"type": "dimension", "values": ["MOBILE", "DESKTOP", "TABLET"]},
                "spend": {"type": "metric", "unit": "currency", "agg": "sum"},
                "conversions": {"type": "metric", "unit": "count", "agg": "sum"},
                "roas": {"type": "metric", "unit": "ratio", "agg": "avg", "ratio": ["conversion_value", "spend"]},
                "cost_per_conversion": {"type": "metric", "unit": "currency", "agg": "avg", "ratio": ["spend", "conversions"]},
            },
        },
        {
            "entity_id": "geo_performance",
            "label": "Geographic Performance",
            "fetch_fn": "fetch_geo_performance",
            "description": "Geographic breakdown by campaign with spend and conversion efficiency.",
            "fields": {
                "campaign_name": {"type": "dimension"},
                "country_criterion_id": {"type": "dimension"},
                "spend": {"type": "metric", "unit": "currency", "agg": "sum"},
                "conversions": {"type": "metric", "unit": "count", "agg": "sum"},
                "roas": {"type": "metric", "unit": "ratio", "agg": "avg", "ratio": ["conversion_value", "spend"]},
                "cost_per_conversion": {"type": "metric", "unit": "currency", "agg": "avg", "ratio": ["spend", "conversions"]},
            },
        },
        {
            "entity_id": "ad_group_performance",
            "label": "Ad Group Performance",
            "fetch_fn": "fetch_ad_group_performance",
            "description": "Ad group level performance for deeper optimization within campaigns.",
            "fields": {
                "campaign_name": {"type": "dimension"},
                "ad_group_name": {"type": "dimension"},
                "spend": {"type": "metric", "unit": "currency", "agg": "sum"},
                "conversions": {"type": "metric", "unit": "count", "agg": "sum"},
                "roas": {"type": "metric", "unit": "ratio", "agg": "avg", "ratio": ["conversion_value", "spend"]},
                "cost_per_conversion": {"type": "metric", "unit": "currency", "agg": "avg", "ratio": ["spend", "conversions"]},
            },
        },
        {
            "entity_id": "keyword_performance",
            "label": "Keyword Performance",
            "fetch_fn": "fetch_keyword_performance",
            "description": (
                "Each keyword an ad group bids on (not what people searched: that is "
                "search_terms): text, match type, status, clicks, spend and conversions, "
                "busiest first, paused keywords included. Each row carries the "
                "ad_group_id and criterion_id a keyword is paused or enabled by."
            ),
            "fields": {
                "campaign_name": {"type": "dimension"},
                "ad_group_name": {"type": "dimension"},
                "keyword": {"type": "dimension"},
                "match_type": {"type": "dimension"},
                "status": {"type": "dimension"},
                "clicks": {"type": "metric", "unit": "count", "agg": "sum"},
                "impressions": {"type": "metric", "unit": "count", "agg": "sum"},
                "spend": {"type": "metric", "unit": "currency", "agg": "sum"},
                "conversions": {"type": "metric", "unit": "count", "agg": "sum"},
                "ctr": {"type": "metric", "unit": "percent", "agg": "avg", "ratio": ["clicks", "impressions"]},
                "cost_per_conversion": {"type": "metric", "unit": "currency", "agg": "avg", "ratio": ["spend", "conversions"]},
            },
            "sortable_by": ["spend", "clicks", "conversions"],
            "typical_row_count": "up to 100 keywords",
        },
    ],
}
