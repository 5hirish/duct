"""Reads behind a vendor's one-tool gateway.

Some vendors serve their whole API as one MCP tool: PostHog's ``exec`` takes
``call <tool> {json}``. The gateway carries no ``readOnlyHint`` of its own,
since it runs writes too, so every call through it asked for approval, a
project lookup and a count included. Here, for a vendor Duct has read, is
which of the inner tools only read. Names, not the vendor's annotations: so
a read here never runs unasked by default, only once the person has allowed
reads from that server in the project (``store.READS_ALLOWED``); a write
always asks.
"""

from __future__ import annotations

import re

# PostHog: `call <name> {json}`. Reads are the lookups (`*-get`, `*-list`,
# `*-retrieve`), HogQL (`execute-sql`, read-only by PostHog's design), the
# schema and docs, and the project switch, which changes what the next read
# looks at and writes nothing.
_POSTHOG_CALL = re.compile(r"^\s*call\s+([a-z0-9][a-z0-9-]*)\b", re.IGNORECASE)
_POSTHOG_READS = re.compile(
    r"^(?:.+-(?:get|get-all|list|retrieve|search)|execute-sql|query-.+|read-data-schema|docs-search"
    r"|switch-project|switch-organization|projects-get|organizations-get)$"
)

GATEWAYS = {
    # preset id -> its gateway tool
    "posthog": "exec",
}


def gateway_read(preset_id: str, tool: str, args: dict) -> str:
    """The inner call a gateway call makes when it only reads, else "".

    "" means "ask": an unknown preset, a tool that is not the gateway, a
    command that is not a single call, or an inner tool not known to read.
    """
    if GATEWAYS.get(preset_id) != tool:
        return ""
    command = str((args or {}).get("command") or "")
    found = _POSTHOG_CALL.match(command)
    if not found:
        return ""
    name = found.group(1).lower()
    return name if _POSTHOG_READS.match(name) else ""
