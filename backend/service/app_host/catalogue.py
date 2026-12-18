"""Every tool an app may declare, what it reaches, and how it is shown.

Plain data with no imports from the rest of Duct, so the build check
(``agents/artifacts/app.py``) and the runner (``tools.py``) read one list.
The app mirrors the ``uses`` codes in ``app/src/lib/appHost.js``: the host
draws its Access list from them, in the reader's language.

A tool's name is MCP's: what the app passes to ``tools/call``. A tool on one
of the person's MCP servers is ``mcp/<server>/<tool>``, so it can never be
mistaken for one of Duct's.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

#: How the frame groups what an app uses, one word each (appHost.js `USES`).
USES_PROJECT = "project"
USES_DATA = "data"
USES_MEMORY = "memory"
USES_WEB = "web"
USES_CHANGES = "changes"
USES_STORAGE = "storage"
USES_MCP = "mcp"


@dataclass(frozen=True)
class AppTool:
    name: str
    uses: str
    #: Changes something: kept data, or a proposal the person reviews.
    writes: bool = False
    #: Reads text a stranger wrote (a page, a search term).
    open_world: bool = False
    #: The tool on Duct's MCP server it runs as, when it is one.
    mcp_server_tool: str = ""


CATALOGUE: dict[str, AppTool] = {
    tool.name: tool
    for tool in (
        AppTool("get_project", USES_PROJECT, mcp_server_tool="get_project"),
        AppTool("list_data_sources", USES_DATA, mcp_server_tool="list_data_sources"),
        AppTool("fetch_data", USES_DATA, open_world=True, mcp_server_tool="fetch_data"),
        AppTool("read_connector_notes", USES_DATA, mcp_server_tool="read_connector_notes"),
        AppTool("search_memory", USES_MEMORY, mcp_server_tool="search_memory"),
        AppTool("web_search", USES_WEB, open_world=True),
        AppTool("web_fetch", USES_WEB, open_world=True),
        AppTool("propose_change", USES_CHANGES, writes=True),
        AppTool("storage", USES_STORAGE, writes=True),
        AppTool("db", USES_STORAGE, writes=True),
    )
}

#: What an app that calls a member's own MCP tools may not also declare: each
#: is a way for what those tools returned to reach someone else (a change set
#: every member reviews, an address on the project's site, a search query).
#: Its storage is the member's own for the same reason (store.py).
NOT_WITH_PERSONAL = frozenset({"propose_change", "web_fetch", "web_search"})

#: A tool on one of the person's MCP servers: `mcp/<server>/<tool>`.
MCP_PREFIX = "mcp/"
MCP_NAME = re.compile(r"^mcp/([a-z0-9][a-z0-9_.-]{0,40})/([A-Za-z0-9_.-]{1,64})$")
#: The most tools one app may declare: an app with more is doing too much.
MAX_DECLARED = 12
#: The most catalog entities one app may read with `fetch_data`.
MAX_ENTITIES = 8


def mcp_parts(name: str) -> tuple[str, str] | None:
    """`(server, tool)` for an MCP tool's name, or None."""
    m = MCP_NAME.match(name or "")
    return (m.group(1), m.group(2)) if m else None


def uses_of(name: str) -> str:
    """The group a declared name is shown under."""
    if mcp_parts(name):
        return USES_MCP
    tool = CATALOGUE.get(name)
    return tool.uses if tool else ""


#: What Duct reads for an app that a member can turn off for themselves
#: ("What this app can use"). Keeping its own data is not a reach into
#: anything, and a proposal asks every time, so neither has a switch.
READS = frozenset({USES_PROJECT, USES_DATA, USES_MEMORY, USES_WEB})


def permission_of(name: str) -> str:
    """What a member says yes or no to when an app calls ``name``: a tool on
    their own server by itself, Duct's reads by group, "" for the rest."""
    if mcp_parts(name):
        return name
    uses = uses_of(name)
    return uses if uses in READS else ""


def personal(tools) -> bool:
    """Whether an app calls a member's own MCP tools."""
    return any(mcp_parts(t) for t in tools)


__all__ = [
    "CATALOGUE", "MAX_DECLARED", "MAX_ENTITIES", "MCP_NAME", "MCP_PREFIX", "NOT_WITH_PERSONAL", "personal", "AppTool", "mcp_parts", "permission_of", "uses_of",
    "USES_CHANGES", "USES_DATA", "USES_MCP", "USES_MEMORY", "USES_PROJECT", "USES_STORAGE", "USES_WEB",
]
