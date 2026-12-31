"""One call from an app, run for a member on the app's project.

``run_call`` is the whole surface: the route (``routes/app_host.py``) has
already found the app and checked membership; this checks the call was
declared, holds it to its limits and answers in MCP's ``CallToolResult``
shape (``content``, ``structuredContent``, ``isError``). A refusal is a result
with ``isError`` and a ``code``, as an MCP tool's failure is, so the app can
show it and carry on; nothing here raises to the route but a bug.

Limits, per member (``service/ratelimit.py``; the route adds one per member
and one per address over every call):

=================  ==========================  ==========================
Tool               Limit                       Why
=================  ==========================  ==========================
fetch_data         30 a minute                 each one asks a vendor API
web_search         10 in 10 minutes            billed per query, on a key
web_fetch          30 in 10 minutes            a request to someone's site
mcp/…              30 a minute                 the person's own service
propose_change     10 an hour                  each is a card to review
storage, db        60 writes a minute per app  a write is a row and a log
post_ideas         12 reads in 10 minutes      a read asks several vendors
post_ideas         6 model calls an hour       billed to the member's key
site_check         30 answers in 10 minutes    each reads what the app kept
site_check         6 fetches an hour           a request to someone's site
audit_summary      site_check's 30 answers     it reads a report the project holds
read_plans         30 answers in 10 minutes    it reads the project's plans and posts
read_posts         30 answers in 10 minutes    it reads the project's posts and plans
read_posts         a scheduler asked once a    what became of posts past their time,
                   minute, per project         ten at most, on the owner's key
skip_draft         30 in 10 minutes            each is a memory the next draft reads
take_back          10 in 10 minutes            each asks the owner's scheduler to cancel
restore_words      30 in 10 minutes            each is a press of theirs on one draft
ask_duct           30 tellings in 10 minutes   each is a press of theirs
open_duct          ask_duct's 30 tellings      the same
publish_post       ask_duct's 30 tellings      the same
stop_duct          ask_duct's 30 tellings      the same
=================  ==========================  ==========================

``post_ideas`` has two because it does two things: it reads the week on every
open with nothing kept for the day, and calls a model only when the week is
worth it (``ideas.py``). A kept answer costs neither. ``site_check`` has two
as well: every answer reads what the app kept, and only a site not yet
checked today, or one asked for again, is fetched (``site_check.py``).

A result past ``MAX_RESULT_BYTES`` is refused rather than cut, so an app never
draws half a table as if it were whole.

A member's own MCP tools and the three changes an app makes at once
(``skip_draft``, ``take_back``, ``restore_words``: ``catalogue.ACTS``) need that member's yes, per
app and one at a time (``answer_permission``, from a prompt the host draws
outside the frame; the app cannot raise it), and are refused with
``needs_consent`` until then. Duct's own reads of the project need no yes, and a
member can turn each off for themselves. A no is kept: ``turned_off`` until they
turn it on. An app that calls a member's own MCP tools keeps its storage per
member and may not declare a tool that would carry what those tools returned to
anyone else (``catalogue.NOT_WITH_PERSONAL``).

A tool the page runs itself (``catalogue.host_side``: ``ask_duct``,
``open_duct``, ``publish_post``, ``stop_duct``) is never run here. The page tells Duct after it
ran one, and ``_told`` keeps that it happened (``app.asked_duct``,
``app.opened_duct``, ``app.opened_publish``, ``app.stopped_duct``: one row per member, app and tool in
ten minutes, and a product event each time). Of ``open_duct`` it reads the
``kind`` of page and holds it to the list; every other argument, for any of
them, is dropped unread.

Writes leave an ``activity_logs`` row (``app.data_saved``), one per member,
app and tool in ten minutes: an app that saves as the person types would
otherwise fill the feed. A proposal is logged by the execution service
itself (``change_set.proposed``). A skip and a take-back are recorded as they
are from Content Studio's own screens, with a product event beside
(``posts.py``).
"""

from __future__ import annotations

import asyncio
import json
import logging
from collections.abc import Mapping
from dataclasses import dataclass, field
from datetime import date
from typing import Any
from uuid import UUID, uuid4

from sqlmodel import Session

from models.artifact import Artifact
from models.auth import McpToken, User
from models.project import Project
from service.activity import log_activity
from service.app_host import sqlite as app_sql
from service.app_host.catalogue import (
    ACTS, CATALOGUE, MAX_DECLARED, MAX_ENTITIES, NOT_WITH_PERSONAL, OPEN_KINDS, USES_DATA, USES_MEMORY, USES_PROJECT, USES_RESTORE,
    USES_SKIP, USES_UNSCHEDULE, USES_WEB, host_side, mcp_parts, permission_of, personal,
)
from service.app_host.store import (
    DB_MAX_BYTES, KV_MAX_BYTES, StaleWrite, StorageRefused, store_for,
)
from service.app_versions import allowed_entities, app_of, entities_beyond_the_app, uses_beyond_the_app
from service.mcp_server.protocol import Caller, ToolError, run_tool
from service.ratelimit import RateLimit
from utils.dates import utcnow

logger = logging.getLogger(__name__)

#: The most an answer may hold, as JSON.
MAX_RESULT_BYTES = 256_000
#: The text beside structuredContent is the JSON when it is this small, and a
#: line saying where the result is otherwise: the app reads structuredContent.
_TEXT_COPY_MAX = 16_000

_FETCH_DATA = RateLimit(limit=30, window_seconds=60.0)
_WEB_SEARCH = RateLimit(limit=10, window_seconds=600.0)
_WEB_FETCH = RateLimit(limit=30, window_seconds=600.0)
_MCP = RateLimit(limit=30, window_seconds=60.0)
_PROPOSE = RateLimit(limit=10, window_seconds=3600.0)
_WRITES = RateLimit(limit=60, window_seconds=60.0)
#: One activity row per member, app and tool in this window.
_LOGGED = RateLimit(limit=1, window_seconds=600.0)
# How often the page may tell Duct it ran a tool of its own for a member:
# each is a press of theirs, and nobody presses this often.
_TOLD = RateLimit(limit=30, window_seconds=600.0)

APP_SOURCE = "app"
# The ``activity_logs`` actions an app's calls leave. The strings are read
# back to count what apps did (#910's "brief to draft"): add one, never
# change one.
ACTION_DATA_SAVED = "app.data_saved"
ACTION_ASKED_DUCT = "app.asked_duct"
ACTION_OPENED_DUCT = "app.opened_duct"
ACTION_OPENED_PUBLISH = "app.opened_publish"
ACTION_STOPPED_DUCT = "app.stopped_duct"
ACTION_IDEAS_WRITTEN = "app.ideas_written"
# The product events beside them (``service/analytics.capture_event``), each
# with ``app``: a shipped app's key, or this for one somebody made.
EVENT_ASKED_DUCT = "app_asked_duct"
EVENT_DRAFT_SKIPPED = "app_draft_skipped"
EVENT_IDEAS_SHOWN = "app_ideas_shown"
EVENT_OPENED_DUCT = "app_opened_duct"
EVENT_OPENED_PUBLISH = "app_opened_publish"
EVENT_STOPPED_DUCT = "app_stopped_duct"
EVENT_PLAN_SHOWN = "app_plan_shown"
EVENT_POSTS_SHOWN = "app_posts_shown"
EVENT_POST_TAKEN_BACK = "app_post_taken_back"
#: A draft's words were put back as they were before Duct changed them.
EVENT_WORDS_RESTORED = "app_words_restored"
EVENT_SITE_CHECKED = "app_site_checked"
MADE_BY_A_MEMBER = "member"
APP_AGENT_TYPE = "app"
#: The scopes an app's calls to Duct's MCP server tools carry: reading the
#: project, its sources and its memory. No write scope, whatever it declared.
_APP_SCOPES = "projects data memory"
# How far the app's "today" may sit from the server's. The reader's local date
# is a day ahead or behind UTC for half the world; anything further is a wrong
# clock or a made-up day, and would mint a day's answer (a model call, a fetch
# of someone's site) per date.
TODAY_SLACK_DAYS = 1


@dataclass
class AppCall:
    """Who is calling, from which app, allowed what."""

    session: Session
    user: User
    project: Project
    app: Artifact
    tools: frozenset[str]
    entities: frozenset[str]
    #: The request's own AI keys (``service/auth.get_user_provider_keys``), for
    #: the one tool that calls a model (``post_ideas``). Secrets: never logged,
    #: never kept.
    provider_keys: Mapping[Any, str] = field(default_factory=dict, repr=False)

    @property
    def app_id(self) -> UUID:
        """The app everything it keeps and was allowed is keyed by. A member's
        own version of an app (``service/app_versions.py``) is that app here:
        it reads what the app kept under the answers the member gave the app."""
        return app_of(self.app)

    @property
    def beyond_the_app(self) -> frozenset[str]:
        """What a member's own version uses that the app did not."""
        return uses_beyond_the_app(self.app)

    @property
    def personal(self) -> bool:
        """Calls a member's own MCP tools: its storage is then theirs alone."""
        return personal(self.tools)

    def store(self):
        return store_for(self.session, self.project.id, self.app_id, viewer=self.user.id if self.personal else None)


def declared(manifest: Any) -> tuple[frozenset[str], frozenset[str]]:
    """(tools, entities) an app's stored manifest declares; nothing for a
    manifest from before apps could call anything."""
    caps = manifest.get("capabilities") if isinstance(manifest, dict) else None
    if not isinstance(caps, dict):
        return frozenset(), frozenset()
    tools = [t for t in caps.get("tools") or [] if isinstance(t, str)][:MAX_DECLARED]
    entities = [e for e in caps.get("entities") or [] if isinstance(e, str)][:MAX_ENTITIES]
    return frozenset(tools), frozenset(entities)


# -- the result shape --------------------------------------------------------------


def ok(payload: dict[str, Any]) -> dict[str, Any]:
    text = json.dumps(payload, ensure_ascii=False, default=str)
    return {
        "content": [{"type": "text", "text": text if len(text) <= _TEXT_COPY_MAX else f"A result of {len(text)} characters, in structuredContent."}],
        "structuredContent": payload,
        "isError": False,
    }


def refused(code: str, message: str, **extra: Any) -> dict[str, Any]:
    payload = {"error": message, "code": code, **extra}
    return {"content": [{"type": "text", "text": message}], "structuredContent": payload, "isError": True}


class _Refused(Exception):
    """A tool's work stopped for a reason the app is told as a code: raised
    with the refusal deep in a tool's own module (``ideas.py``,
    ``site_check.py``), and answered by that tool's entry point."""

    def __init__(self, result: dict) -> None:
        super().__init__(result["structuredContent"]["code"])
        self.result = result


def _limited(limit: RateLimit, key: str) -> dict | None:
    allowed, retry = limit.allow(key)
    if allowed:
        return None
    return refused("rate_limited", f"Too many calls; try again in {int(retry) + 1} seconds.", retry_after=int(retry) + 1)


def _cap(result: dict) -> dict:
    size = len(json.dumps(result.get("structuredContent"), ensure_ascii=False, default=str))
    if size > MAX_RESULT_BYTES:
        return refused("too_large", f"The answer was {size // 1000} KB, past the {MAX_RESULT_BYTES // 1000} KB an app may take at once. Ask for less: a shorter window, fewer rows, a summary.")
    return result


def _release(ctx: AppCall) -> None:
    """Give the database connection back before waiting on the network: a
    session holds one only inside a transaction, and takes one again when it
    is next used. Read what the call needs after this off the rows first."""
    ctx.session.commit()


def local_day(today: Any, *, server_today: date | None = None) -> date:
    """The day an answer is for (``post_ideas``, ``site_check``,
    ``read_plans``, ``read_posts``): the reader's own ``today`` when it is a date within
    ``TODAY_SLACK_DAYS`` of the server's, else the server's."""
    ours = server_today or utcnow().date()
    try:
        theirs = date.fromisoformat(today) if isinstance(today, str) else None
    except ValueError:
        theirs = None
    if theirs is None or abs((theirs - ours).days) > TODAY_SLACK_DAYS:
        return ours
    return theirs


def app_name(ctx: AppCall) -> str:
    """What a product event calls this app: the key it ships under
    ("daily-brief"), or ``MADE_BY_A_MEMBER``. Never its title, which is a
    person's words."""
    from service.app_host.shipped import shipped_key_of

    return shipped_key_of(ctx.project.id, ctx.app_id) or MADE_BY_A_MEMBER


def _logged(ctx: AppCall, tool: str, summary: str, data: dict, *, action: str = ACTION_DATA_SAVED) -> None:
    if _LOGGED.allow(f"{ctx.user.id}:{ctx.app_id}:{tool}")[0]:
        log_activity(
            ctx.session, category="project", action=action, source=APP_SOURCE,
            project_id=ctx.project.id, user_id=ctx.user.id, agent_type=APP_AGENT_TYPE,
            target_type="artifact", target_id=str(ctx.app.id), summary=summary, data={"tool": tool, "app_id": str(ctx.app_id), **data},
        )


# -- Duct's own tools, through its MCP server ----------------------------------------


@dataclass
class AppCaller(Caller):
    """A caller for Duct's MCP server tools from an app. ``inside_duct`` tells
    the data tools the answer stays in Duct's page
    (``tools_data._google_allowed``)."""

    inside_duct: bool = True


def _app_caller(ctx: AppCall) -> AppCaller:
    """This member, this project only, read scopes only, never stored."""
    token = McpToken(
        id=uuid4(), user_id=ctx.user.id, name=f"the app “{(ctx.app.title or 'App')[:60]}”", token_hash="", hint="",
        expires_at=utcnow(), scopes=_APP_SCOPES, project_ids=[str(ctx.project.id)],
    )
    return AppCaller(user=ctx.user, token=token, session=ctx.session)


def _duct_tool(ctx: AppCall, name: str, arguments: dict) -> dict:
    from service.mcp_server.tools import TOOLS

    tool = TOOLS[CATALOGUE[name].mcp_server_tool]
    args = {k: v for k, v in arguments.items() if k not in ("project_id", "context")}
    if "project_id" in tool.args.model_fields:
        # The host's project, never one the app names.
        args["project_id"] = str(ctx.project.id)
    if name == "fetch_data":
        if (limit := _limited(_FETCH_DATA, str(ctx.user.id))) is not None:
            return limit
        entity = str(args.get("entity_id") or "").strip()
        if entity not in ctx.entities:
            return refused("not_declared", f"This app did not declare the data {entity!r}; it may read {', '.join(sorted(ctx.entities)) or 'none'}.")
        # Data a member's own version reads that the app did not: their yes
        # was to named sources, so one they were never asked about is refused
        # here whatever the blanket answer says (service/app_versions.py).
        if entity in entities_beyond_the_app(ctx.app) and entity not in allowed_entities(ctx.session, ctx.project.id, ctx.app_id, ctx.user.id):
            return refused("needs_consent", "This app asks to use more of your connected data. Allow it in Duct, beside the app.", permission=USES_DATA)
    return run_tool(tool, args, _app_caller(ctx))


# -- storage -----------------------------------------------------------------------


def _storage(ctx: AppCall, arguments: dict) -> dict:
    store = ctx.store()
    op = arguments.get("op")
    key = arguments.get("key")
    if op == "get":
        value = store.kv_get(key)
        return ok({"key": key, "value": value, "found": value is not None})
    if op == "list":
        prefix = arguments.get("prefix") or ""
        keys, used = store.kv_usage()
        return ok({"keys": store.kv_list(prefix if isinstance(prefix, str) else ""), "count": keys, "bytes": used, "limit_bytes": KV_MAX_BYTES})
    if op not in ("set", "delete"):
        return refused("bad_arguments", 'storage takes op "get", "set", "delete" or "list", with a key (and a value to set).')
    if (limit := _limited(_WRITES, f"{ctx.user.id}:{ctx.app_id}")) is not None:
        return limit
    if op == "set":
        if "value" not in arguments:
            return refused("bad_arguments", "storage set needs a value.")
        size = store.kv_set(key, arguments["value"], user_id=ctx.user.id)
        _logged(ctx, "storage", f"“{ctx.app.title}” saved its data", {"op": "set"})
        ctx.session.commit()
        return ok({"key": key, "bytes": size, "saved": True})
    gone = store.kv_delete(key)
    _logged(ctx, "storage", f"“{ctx.app.title}” deleted some of its data", {"op": "delete"})
    ctx.session.commit()
    return ok({"key": key, "deleted": gone})


def _db(ctx: AppCall, arguments: dict) -> dict:
    statements = app_sql.statements_of(arguments)
    store = ctx.store()
    for attempt in (1, 2):
        blob, version = store.db_read()
        result = app_sql.run(blob, statements, max_bytes=DB_MAX_BYTES)
        if result.blob is None:
            return ok({"results": result.results})
        if attempt == 1 and (limit := _limited(_WRITES, f"{ctx.user.id}:{ctx.app_id}")) is not None:
            return limit
        try:
            store.db_write(result.blob, read_version=version, user_id=ctx.user.id)
        except StaleWrite:
            # Another member saved between the read and the write: run the
            # statements again on what they saved, once.
            ctx.session.rollback()
            continue
        _logged(ctx, "db", f"“{ctx.app.title}” saved its data", {"bytes": len(result.blob)})
        ctx.session.commit()
        return ok({"results": result.results, "bytes": len(result.blob), "limit_bytes": DB_MAX_BYTES})
    return refused("busy", "Someone else saved this app's data at the same moment; try again.")


# -- the web, by WebReach --------------------------------------------------------------


def _reach(ctx: AppCall):
    from agents.core.web_reach import WebReach

    reach = WebReach(site=ctx.project.url or "", facts=json.dumps(ctx.project.competition or {}, ensure_ascii=False))
    reach.found(store_for(ctx.session, ctx.project.id, ctx.app_id).web_found())
    return reach


def _web_fetch(ctx: AppCall, arguments: dict) -> dict:
    from agents.core.third_party import label
    from agents.core.web_tools import fetch_page_text

    url = str(arguments.get("url") or "").strip()
    if not url:
        return refused("bad_arguments", "web_fetch needs a url.")
    if (why := _reach(ctx).refuse(url)) is not None:
        return refused("not_allowed", why)
    if (limit := _limited(_WEB_FETCH, str(ctx.user.id))) is not None:
        return limit
    _release(ctx)
    payload = asyncio.run(fetch_page_text(url))
    if payload.get("status") != "ok":
        return refused("fetch_failed", str(payload.get("message") or "The page could not be read."))
    return ok(label(payload))


def _web_search(ctx: AppCall, arguments: dict) -> dict:
    from agents.core.third_party import label
    from agents.engines import web_search_key
    from service.google.gemini.search import search_web
    from service.provider_keys import stored_provider_keys

    query = str(arguments.get("query") or "").strip()[:400]
    if not query:
        return refused("bad_arguments", "web_search needs a query.")
    # The project owner's own key, as every vendor key a request spends.
    key = web_search_key({}, stored_provider_keys(ctx.session, ctx.project.user_id), billed_to_duct=False)
    if not key:
        return refused("no_search_key", "Searching needs a Google Gemini key saved by the project's owner (Settings, Your AI).")
    if (limit := _limited(_WEB_SEARCH, str(ctx.user.id))) is not None:
        return limit
    _release(ctx)
    payload = asyncio.run(search_web(key, query))
    urls = [str(s.get("url") or "") for s in payload.get("sources") or [] if isinstance(s, dict)]
    if urls:
        store_for(ctx.session, ctx.project.id, ctx.app_id).web_add(urls)
        ctx.session.commit()
    if payload.get("status") != "ok":
        return refused("search_failed", str(payload.get("message") or "The search did not answer."))
    return ok(label(payload))


# -- proposals ---------------------------------------------------------------------------


def _propose(ctx: AppCall, arguments: dict) -> dict:
    from pydantic import ValidationError

    from service.mcp_server.tools_work import ProposeArgs, propose_change_set

    if (limit := _limited(_PROPOSE, str(ctx.user.id))) is not None:
        return limit
    try:
        args = ProposeArgs.model_validate({**{k: v for k, v in arguments.items() if k != "project_id"}, "project_id": str(ctx.project.id)})
    except ValidationError as exc:
        return refused("bad_arguments", "; ".join(f"{'.'.join(map(str, e['loc']))}: {e['msg']}" for e in exc.errors()[:4]))
    try:
        card = propose_change_set(args, _app_caller(ctx), source=APP_SOURCE, agent_type=APP_AGENT_TYPE)
    except ToolError as exc:
        return refused(exc.code, str(exc))
    ctx.session.commit()
    card["next"] = "Waiting for the person to approve it in Duct. Nothing has changed yet."
    return ok(card)


# -- the person's MCP servers ---------------------------------------------------------------


def _mcp(ctx: AppCall, server: str, tool: str, arguments: dict) -> dict:
    from agents.core.mcp_tools import ConnectedTools

    if (limit := _limited(_MCP, str(ctx.user.id))) is not None:
        return limit
    _release(ctx)
    # This member's servers, the vetted read-only tools alone: no call here
    # can wait for a yes nobody is asked for (agents/core/mcp_tools.py).
    answer = asyncio.run(ConnectedTools(ctx.user.id, trusted_only=True).call(server, tool, arguments))
    if answer.get("status") != "ok":
        return refused(str(answer.get("status") or "tool_error"), str(answer.get("message") or f"{server}/{tool} did not answer."))
    return ok({k: v for k, v in answer.items() if k in ("written_by_outsiders", "server", "tool", "content", "structured")})


def answer_permission(ctx: AppCall, permission: str, allowed: bool) -> bool:
    """Keep the member's yes or no to one thing this app uses
    (``catalogue.permission_of``): from the host's prompt or from "What this
    app can use", never from the app. Only what it declared; recorded."""
    if permission not in {permission_of(t) for t in ctx.tools} - {""}:
        raise StorageRefused(f"This app does not use {permission!r}.", code="not_declared")
    changed = store_for(ctx.session, ctx.project.id, ctx.app_id).grant_set(ctx.user.id, permission, allowed)
    if changed:
        if permission in ACTS:
            said = f"{'Let' if allowed else 'Did not let'} “{ctx.app.title}” {_named(permission)}"
        else:
            said = f"{'Let' if allowed else 'Stopped'} “{ctx.app.title}” {'use' if allowed else 'using'} {_named(permission)}"
        log_activity(
            ctx.session, category="project", action="app.access_allowed" if allowed else "app.access_refused", source="user",
            project_id=ctx.project.id, user_id=ctx.user.id, target_type="artifact", target_id=str(ctx.app.id),
            summary=said,
            data={"permission": permission, "app_id": str(ctx.app_id)},
        )
    ctx.session.commit()
    return changed


def _named(permission: str) -> str:
    """A permission in a person's words: a thing the app uses, or for
    ``catalogue.ACTS`` what it does."""
    if parts := mcp_parts(permission):
        return f"{parts[1]} in {parts[0]}"
    return {
        USES_DATA: "your connected data", USES_PROJECT: "your project's details", USES_MEMORY: "project memory", USES_WEB: "the web",
        USES_SKIP: "skip a draft for you", USES_UNSCHEDULE: "take a scheduled post back to a draft",
        USES_RESTORE: "put back a draft's words from before Duct changed them",
    }[permission]


def access_of(ctx: AppCall) -> dict[str, Any]:
    """What this member answered, and the names and addresses of their own
    servers the app uses, for the prompt and the list the host draws."""
    from agents.core.mcp_tools import ConnectedTools

    uses = {p[0] for t in ctx.tools if (p := mcp_parts(t))}
    allowed = store_for(ctx.session, ctx.project.id, ctx.app_id).grants_of(ctx.user.id)
    asked = {permission_of(t) for t in ctx.tools}
    servers = asyncio.run(ConnectedTools(ctx.user.id, trusted_only=True).servers()) if uses else []
    return {
        "allowed": {name: yes for name, yes in allowed.items() if name in asked},
        "servers": {s.key: {"name": s.name, "url": s.url} for s in servers if s.key in uses},
    }


# -- what the page ran itself ------------------------------------------------------------------


def _told(ctx: AppCall, name: str, arguments: Any) -> dict:
    """The page ran a tool of its own and says so. Nothing is run here. What
    is kept is that it happened, which is the only record of a press of "Draft
    this" (#910): the request ``ask_duct`` handed the person is theirs until
    they send it, and is never read. Of ``open_duct`` the ``kind`` is read, to
    count which pages apps lead to, and must be one it can open; which post it
    was is neither read nor kept. Of ``publish_post`` nothing is read: that the
    dialog was opened from an app is the whole record, and what the person did
    in it is recorded by the publish route, as from any screen."""
    kept: dict[str, str] = {}
    if name == "open_duct":
        kind = arguments.get("kind") if isinstance(arguments, dict) else None
        if not isinstance(kind, str) or kind not in OPEN_KINDS:
            return refused("bad_arguments", f"open_duct opens one of: {', '.join(sorted(OPEN_KINDS))}.")
        kept = {"kind": kind}
        action, event, did = ACTION_OPENED_DUCT, EVENT_OPENED_DUCT, "opened a page of Duct when you pressed"
    elif name == "publish_post":
        action, event, did = ACTION_OPENED_PUBLISH, EVENT_OPENED_PUBLISH, "opened Duct's publish dialog when you pressed"
    elif name == "stop_duct":
        action, event, did = ACTION_STOPPED_DUCT, EVENT_STOPPED_DUCT, "stopped Duct when you pressed"
    else:
        action, event, did = ACTION_ASKED_DUCT, EVENT_ASKED_DUCT, "typed a request for Duct, for you to send"
    if (limit := _limited(_TOLD, str(ctx.user.id))) is not None:
        return limit
    from service.analytics import capture_event

    _logged(ctx, name, f"“{ctx.app.title}” {did}", kept, action=action)
    ctx.session.commit()
    capture_event(event, {"app": app_name(ctx), "tool": name, **kept})
    return ok({"recorded": True})


# -- the one entry point ---------------------------------------------------------------------


def run_call(ctx: AppCall, name: Any, arguments: Any) -> dict[str, Any]:
    """One ``tools/call`` from an app, answered as a ``CallToolResult``."""
    if not isinstance(name, str) or name not in ctx.tools:
        return refused("not_declared", f"This app did not declare {name!r}. It may call: {', '.join(sorted(ctx.tools)) or 'nothing'}.")
    if host_side(name):
        return _told(ctx, name, arguments)
    if arguments is None:
        arguments = {}
    if not isinstance(arguments, dict):
        return refused("bad_arguments", "arguments is a JSON object.")
    if ctx.personal and name in NOT_WITH_PERSONAL:
        # The build refuses the pair; a manifest from before the rule meets it here.
        return refused("not_allowed", f"An app that calls your own tools cannot use {name}.")
    parts = mcp_parts(name)
    if permission := permission_of(name):
        said = store_for(ctx.session, ctx.project.id, ctx.app_id).grant_of(ctx.user.id, permission)
        if said is False:
            return refused("turned_off", "You turned this off for this app. Turn it on under Access.")
        if said is None and (parts or permission in ACTS or permission in ctx.beyond_the_app):
            # The member's own connection, a change made at once, or a read
            # their own version added to the app: never by an app they have
            # not allowed, for this very thing, themselves.
            asks = _named(permission) if permission in ACTS else f"use {_named(permission)}"
            return refused("needs_consent", f"This app asks to {asks}. Allow it in Duct, beside the app.", permission=permission)
    try:
        if parts:
            return _cap(_mcp(ctx, parts[0], parts[1], arguments))
        if name not in CATALOGUE:
            return refused("not_declared", f"{name!r} is not a tool an app can call.")
        if CATALOGUE[name].mcp_server_tool:
            return _cap(_duct_tool(ctx, name, arguments))
        if name == "post_ideas":
            # A module of its own: the one tool here that calls a model.
            from service.app_host.ideas import post_ideas

            return _cap(post_ideas(ctx, arguments))
        if name == "site_check":
            # A module of its own too: it reads the audit's checks, and keeps a day.
            from service.app_host.site_check import site_check

            return _cap(site_check(ctx, arguments))
        if name == "audit_summary":
            from service.app_host.site_check import stored_audit

            return _cap(stored_audit(ctx, arguments))
        if name == "read_plans":
            from service.app_host.plans import read_plans

            return _cap(read_plans(ctx, arguments))
        if name in ("read_posts", "skip_draft", "take_back", "restore_words"):
            from service.app_host import posts

            return _cap(getattr(posts, name)(ctx, arguments))
        runner = {"storage": _storage, "db": _db, "web_fetch": _web_fetch, "web_search": _web_search, "propose_change": _propose}[name]
        return _cap(runner(ctx, arguments))
    except StorageRefused as exc:
        ctx.session.rollback()
        return refused(exc.code, str(exc))
    except app_sql.SqlRefused as exc:
        ctx.session.rollback()
        return refused(exc.code, str(exc))


__all__ = [
    "ACTION_ASKED_DUCT", "ACTION_DATA_SAVED", "ACTION_IDEAS_WRITTEN", "ACTION_OPENED_DUCT", "ACTION_OPENED_PUBLISH",
    "ACTION_STOPPED_DUCT", "EVENT_ASKED_DUCT", "EVENT_STOPPED_DUCT",
    "EVENT_DRAFT_SKIPPED", "EVENT_IDEAS_SHOWN", "EVENT_OPENED_DUCT", "EVENT_OPENED_PUBLISH", "EVENT_PLAN_SHOWN", "EVENT_POSTS_SHOWN",
    "EVENT_POST_TAKEN_BACK", "EVENT_SITE_CHECKED", "EVENT_WORDS_RESTORED", "MADE_BY_A_MEMBER", "MAX_RESULT_BYTES", "TODAY_SLACK_DAYS", "AppCall", "access_of",
    "answer_permission", "app_name", "declared", "local_day", "ok", "refused", "run_call",
]
