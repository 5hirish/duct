"""Entity catalog for Google Tag Manager: what is in the container, and what is live."""

from __future__ import annotations

ENTITY_CATALOG = {
    "connector_id": "gtm",
    "schema_version": "1.0.0",
    "last_audited": "2026-12-22",
    "api_version": "tagmanager-v2",
    "audit_notes": (
        "Aligned with service/google/gtm.py's container rows, against the API's v2 discovery "
        "document: Tag, Trigger, Variable, BuiltInVariable and ContainerVersion."
    ),
    "entities": [
        {
            "entity_id": "gtm_container_contents",
            "label": "Tags, triggers and variables",
            "fetch_fn": "fetch_gtm_container",
            "description": (
                "Every tag, trigger and variable in the container's workspace as it stands now; the "
                "dates are ignored, so it cannot say what was there last month. `state` compares each "
                "with the published version: live, edited (visitors get an older copy), draft (not "
                "published) or deleted (still live until the next publish). The summary names the live "
                "version and the workspace. For a server or app container, `settings` holds names only. A tag that is live is not proof that it works."
            ),
            "fields": {
                "kind": {"type": "dimension", "values": ["tag", "trigger", "variable", "built-in variable"]},
                "name": {"type": "dimension"},
                "type": {"type": "dimension"},
                "state": {"type": "dimension", "values": ["live", "edited", "draft", "deleted"]},
                "fires_on": {"type": "dimension"},
                "blocked_by": {"type": "dimension"},
                "paused": {"type": "dimension"},
                "settings": {"type": "dimension"},
            },
            "sortable_by": ["kind", "name", "state"],
        },
    ],
}
