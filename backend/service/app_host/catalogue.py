"""Every tool an app may declare, what it reaches, and how it is shown.

Plain data with no imports from the rest of Duct, so the build check
(``agents/artifacts/app.py``) and the runner (``tools.py``) read one list.
The app mirrors the ``uses`` codes in ``app/src/lib/appHost.js``: the host
draws its Access list from them, in the reader's language.

A tool's name is MCP's: what the app passes to ``tools/call``. A tool on one
of the person's MCP servers is ``mcp/<server>/<tool>``, so it can never be
mistaken for one of Duct's.

Most tools run on the server (``tools.py``). One marked ``host_side`` runs in
the browser, in the page that holds the frame, because what it does is the
page's to do (``ask_duct`` opens Canvas with a request typed and sends
nothing; ``open_duct`` opens one of Duct's own pages from a short list;
``publish_post`` opens Duct's own publish dialog for one post). The
server never runs one: the page tells it once one has run, and the server
keeps that it happened, and for ``open_duct`` which kind of page, and nothing
else it was given (``tools._told``). It is declared and given a reason like
any other, so the person can read what the app may do.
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
#: Hands the person a request to send to Duct themselves (``ask_duct``).
USES_ASK = "ask"
#: Takes the person to one of Duct's own pages when they press (``open_duct``).
USES_OPEN = "open"
#: Opens Duct's publish dialog when they press (``publish_post``). Not
#: ``USES_OPEN``: a page opened is nothing to answer for, and this is one press
#: away from a social account.
USES_PUBLISH = "publish"
#: Turns a draft down and teaches project memory why (``skip_draft``).
USES_SKIP = "skip"
#: Cancels a scheduled post's booking (``take_back``).
USES_UNSCHEDULE = "unschedule"
#: Stops Duct in the chat beside the app when they press (``stop_duct``), on
#: the app's own page. Not a switch: it only ever ends work the person started.
USES_STOP = "stop"
#: Puts back the words a draft had before Duct changed them (``restore_words``).
USES_RESTORE = "restore"

#: What ``open_duct`` can open, and nothing else: the app names a kind, never
#: an address, and the page that holds the frame knows where each one is
#: (``app/src/lib/appHost.js``, which holds the same list).
OPEN_POST = "post"                       # a post's own page, by the reference read_plans or read_posts gave
OPEN_POST_TO_CHANGE = "post_to_change"   # the same post open for changing, whatever became of it: a draft's page is that already, a failed one's is not
OPEN_PLAN_FROM_WORK = "plan_from_work"   # the plan board with "From your work" open
OPEN_PLANNER = "planner"                 # the Planner app
OPEN_KINDS = frozenset({OPEN_POST, OPEN_POST_TO_CHANGE, OPEN_PLAN_FROM_WORK, OPEN_PLANNER})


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
    #: Run by the page that holds the frame, never by the server.
    host_side: bool = False


CATALOGUE: dict[str, AppTool] = {
    tool.name: tool
    for tool in (
        AppTool("get_project", USES_PROJECT, mcp_server_tool="get_project"),
        AppTool("list_data_sources", USES_DATA, mcp_server_tool="list_data_sources"),
        AppTool("fetch_data", USES_DATA, open_world=True, mcp_server_tool="fetch_data"),
        AppTool("read_connector_notes", USES_DATA, mcp_server_tool="read_connector_notes"),
        AppTool("search_memory", USES_MEMORY, mcp_server_tool="search_memory"),
        # What is worth posting today, from the week's work (``ideas.py``): it
        # reads the project's sources, and the titles in them are strangers'.
        AppTool("post_ideas", USES_DATA, open_world=True),
        AppTool("web_search", USES_WEB, open_world=True),
        AppTool("web_fetch", USES_WEB, open_world=True),
        # A site's twelve free homepage checks (``site_check.py``): it opens a
        # public page, and the title and headings it reports are the site's.
        AppTool("site_check", USES_WEB, open_world=True),
        # The newest full audit stored in the project for its own site, in
        # brief (``site_check.py``). The project's, so a member allows it
        # apart from the page ``site_check`` opens; its sentences are a model's.
        AppTool("audit_summary", USES_PROJECT),
        # The content plans and where each post stands (``plans.py``). The
        # project's rows alone, and no model; a post planned from shipped work
        # carries the title of a pull request or an issue, which anyone may have written.
        AppTool("read_plans", USES_PROJECT, open_world=True),
        # The posts: what waits for a yes, what is going out, what went out
        # (``posts.py``). It reads the project's posts, and asks the project's
        # own scheduler what became of ones past their time, on the owner's key;
        # no model. Not a write: what it asks is Duct's to choose, never the
        # app's, and Content Studio's list asks the same. The sentence saying why
        # one did not go out is the scheduler's.
        AppTool("read_posts", USES_PROJECT, open_world=True),
        # The two answers to a post that publish nothing (``posts.py``). They
        # act at once, on the project everyone in it shares, and do different
        # things, so each waits for a yes of its own (``ACTS``).
        AppTool("skip_draft", USES_SKIP, writes=True),
        AppTool("take_back", USES_UNSCHEDULE, writes=True),
        # The third: a draft's words as they were before Duct changed them
        # from a chat (``posts.py``, ``service/post_words.py``). It writes a
        # post everyone in the project sees, at once, so it too waits for a yes.
        AppTool("restore_words", USES_RESTORE, writes=True),
        AppTool("propose_change", USES_CHANGES, writes=True),
        AppTool("storage", USES_STORAGE, writes=True),
        AppTool("db", USES_STORAGE, writes=True),
        AppTool("ask_duct", USES_ASK, host_side=True),
        AppTool("open_duct", USES_OPEN, host_side=True),
        # Not a write of the app's: it opens the dialog, and the person's own
        # press in it is what publishes.
        AppTool("publish_post", USES_PUBLISH, host_side=True),
        # Stop, on the thing Duct is working on in the chat beside the app
        # (#981). The page stops its own chat's turn; the app is told only
        # whether anything was running.
        AppTool("stop_duct", USES_STOP, host_side=True),
    )
}

#: What an app that calls a member's own MCP tools may not also declare: each
#: is a way for what those tools returned to reach someone else (a change set
#: every member reviews, an address on the project's site, a search query).
#: Its storage is the member's own for the same reason (store.py).
#: ``site_check`` is here on both counts: the site it names is an address the
#: app chose (a host, which a name server on the other side reads), and what
#: it finds is kept for the whole project, under that host. ``skip_draft``,
#: ``take_back`` and ``restore_words`` are here because they change the posts every member sees:
#: which one, and the reason kept in project memory, would be chosen on what
#: one member's own tools returned.
NOT_WITH_PERSONAL = frozenset({
    "propose_change", "restore_words", "site_check", "skip_draft", "take_back", "web_fetch", "web_search",
})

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
#: anything, a proposal asks every time, a request handed to the person
#: (``USES_ASK``) is sent only if they send it, and a page or a dialog of Duct's
#: opens only when they press (``USES_OPEN``, ``USES_PUBLISH``), so none of
#: those has a switch.
READS = frozenset({USES_PROJECT, USES_DATA, USES_MEMORY, USES_WEB})
#: What an app changes at once, with nothing for the person to read first. None
#: runs until the member has said yes to it for this app, as with a tool on
#: their own server: the app's code was written by a model, and a page's check
#: that something was pressed must not be all that stands before a write.
ACTS = frozenset({USES_SKIP, USES_UNSCHEDULE, USES_RESTORE})


def permission_of(name: str) -> str:
    """What a member says yes or no to when an app calls ``name``: a tool on
    their own server by itself, Duct's reads and what an app does at once by
    group, "" for the rest."""
    if mcp_parts(name):
        return name
    uses = uses_of(name)
    return uses if uses in READS | ACTS else ""


def personal(tools) -> bool:
    """Whether an app calls a member's own MCP tools."""
    return any(mcp_parts(t) for t in tools)


def host_side(name: str) -> bool:
    """Whether ``name`` is a tool the page runs and the server refuses."""
    tool = CATALOGUE.get(name)
    return bool(tool and tool.host_side)


__all__ = [
    "CATALOGUE", "MAX_DECLARED", "MAX_ENTITIES", "MCP_NAME", "MCP_PREFIX", "NOT_WITH_PERSONAL", "OPEN_KINDS", "OPEN_PLANNER", "OPEN_PLAN_FROM_WORK", "OPEN_POST",
    "OPEN_POST_TO_CHANGE", "personal", "AppTool", "host_side", "mcp_parts", "permission_of", "uses_of",
    "USES_ASK", "USES_CHANGES", "USES_DATA", "USES_MCP", "USES_MEMORY", "USES_OPEN", "USES_PROJECT", "USES_PUBLISH",
    "USES_RESTORE", "USES_SKIP", "USES_STOP", "USES_STORAGE", "USES_UNSCHEDULE", "USES_WEB",
]
