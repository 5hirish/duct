"""What the person watching a run gets to see the agent doing.

A run is mostly tool calls, and until now the app saw almost none of them.
Two families had bespoke plumbing — a data pull emitted a STEP event from the
insights runner, a sub-agent dispatch emitted one from ``deep_session`` — and
everything else (a web search, a page read, an image the content agent drew)
happened in silence. The transcript said "Working…" for ninety seconds and
then produced a brief citing a source nobody saw it open.

This is the one place that decides what surfaces. Every tool call already
passes through ``recorder_tool_hooks``; ``activity_hooks`` wraps that pair and
emits a TOOL_ACTIVITY event for the tools on the allowlist below, twice per
call — ``running`` when it starts, ``success``/``error`` when it returns.

Two rules hold the design together:

* **Allowlist, never denylist.** A tool is invisible until someone decides
  what its card says. A new internal tool (a memory read, a catalogue
  listing, a todo write) then costs nothing and leaks nothing; the failure
  mode of a denylist is the opposite one, and it is a privacy failure, not a
  cosmetic one.
* **Structured fields, never prose.** The event carries ``title``,
  ``subtitle``, ``source`` and a small ``meta`` dict. The app writes the
  sentence, in the reader's language — the old step labels were English
  built in Python (``f"{entity_id} · {date_from} → {date_to}"``) and could
  never be anything else.

The payload is deliberately small. It is the *notice* that a tool ran, not
its output: the full input and result are already recorded for the transcript
(``persistence.record_tool_use``), and a card that carried a page of fetched
JSON would put attacker-authored text in the UI and in every client's memory.

The allowlist is nearly everything. The only calls left off are the ones with
a better row of their own: ``RememberFact`` (the "Remembered" note, with undo),
the pause tools (the cards), the artifact writers (the artifact card),
``write_todos`` (the strip), the execution proposal (the change-set card) and the
audit's report builders (its step ladder). A new tool goes on the list unless
it has one of those rows; say which, in the comment above ``ACTIVITY_TOOLS``.
Add a mapper, never a bespoke per-tool STEP event.

The run's own context is a row too: ``announce_context`` records the CONTEXT
row and emits the "Read project context" notice in one call, so a runner cannot
do one without the other; a resume records the row and draws no notice.
Memory's two events are stored (``EventKind.MEMORY_RECALLED`` /
``MEMORY_WRITTEN``), so what a run recalled survives a reload.
``tests/test_tool_activity.py`` fails a runner that opens a ``DeepSession``
without ``activity_hooks``: the audit runner passed no hooks for months and
nothing failed.
"""

from __future__ import annotations

import json
import re
import logging
from collections.abc import Awaitable, Callable
from enum import StrEnum
from typing import Any
from urllib.parse import urlparse
from uuid import uuid4

from agents.core.events import AgentEvent, StepStatus

# A failed tool result has two readers. ``message`` tells the model what to do
# next ("do not retry, say what you could not fetch"); under this key is what
# the provider said, for the person. With one sentence for both, a dead
# Analytics sign-in showed a customer the model's instructions (2026-12-22).
SAID_TO_THE_PERSON = "provider_said"

logger = logging.getLogger(__name__)


class ActivityKind(StrEnum):
    """Which card the app draws. Contract with app/src/lib/agentEvents.js."""

    DATA = "data"              # a connector pull — logo, entity, window, rows
    WEB_SEARCH = "web_search"  # a query and the sources it came back with
    WEB_FETCH = "web_fetch"    # one page read, by host
    IMAGE = "image"            # an image the agent drew, shown inline
    VIDEO = "video"            # a clip the agent made, playable inline
    SLIDE = "slide"            # a rendered slide
    SUBAGENT = "subagent"      # a dispatched sub-agent
    MEMORY = "memory"          # a search of, or a read from, project memory
    CONTEXT = "context"        # project context read: business, brand, library, the run's own blocks
    ARTIFACT = "artifact"      # an existing document opened or listed
    ACTION = "action"          # something saved, published or logged on the person's behalf
    CONNECTED_TOOL = "connected_tool"  # a tool on an MCP server the user connected, or the listing of them
    # A report being written: the call's arguments so far, drawn as a frame on
    # the canvas, never a transcript row. Emitted by ``ReportDrafts``
    # (agents/insights/report_tools.py) from the argument stream, not by
    # ``activity_hooks``: BuildReport's row is its artifact card.
    DRAFT = "draft"


# Tool names. The core ones are PascalCase (the model reads them in its
# prompt); the content agent's are snake_case, which is its own convention.
FETCH_DATA_TOOL = "FetchData"
GENERATE_IMAGE_TOOL = "generate_image"
EDIT_IMAGE_TOOL = "edit_image"
GENERATE_VIDEO_TOOL = "generate_video"
RENDER_SLIDE_TOOL = "render_slide"
# Not a tool the model calls: the runner's own "I read the project context"
# notice, emitted where the run's CONTEXT row is recorded, so the person sees
# the enriched turn — business, profile, memory, connectors — was in play.
PROJECT_CONTEXT_TOOL = "ProjectContext"

# A card shows at most this many source chips; the rest become "+N".
MAX_SOURCE_CHIPS = 6
# Room for a query or a sub-agent brief on one line, not a paragraph.
TITLE_CHARS = 140
# The verifier's report, whole: its row says "All 6 figures match" and opens
# to the list, and both are read off this text by the app
# (`verifyTally` in app/src/lib/transcript.js). It is the one sub-agent whose
# answer rides in full: a check of the person's own figures, written for them.
# Every other answer stays one line.
REPORT_CHARS = 4000
# `VERIFY_SUBAGENT_NAME` in agents/insights/subagents/verify.py, restated
# because core imports no agent; tests/test_tool_activity.py holds the two equal.
VERIFY_SUBAGENT = "verify"


def _text(value: Any) -> str:
    return str(value or "").strip()


def _envelope(result: Any) -> dict[str, Any]:
    """The tool's return as a dict, or ``{}``.

    Tools here return a JSON string, or, where the model can see pictures,
    content blocks: the images and the same JSON as a text block. A result
    that is already a dict (a test, a future tool) is taken as-is; anything
    else (a bare string, an over-cap preview) yields ``{}`` and the mapper
    falls back to the call's own arguments.

    Content blocks used to yield ``{}`` too, so every render and every image
    on a vision model read as failed and its row turned red, though it had
    worked (2026-11-27, once OpenAI runs began seeing their slides).
    """
    if isinstance(result, dict):
        return result
    if isinstance(result, str):
        try:
            parsed = json.loads(result)
        except (ValueError, TypeError):
            return {}
        return parsed if isinstance(parsed, dict) else {}
    if isinstance(result, list):
        for block in reversed(result):
            text = block.get("text") if isinstance(block, dict) and block.get("type") == "text" else None
            env = _envelope(text) if isinstance(text, str) else {}
            if env:
                return env
    return {}


def _row_count(data: Any) -> int | None:
    """How many rows a fetch came back with, best effort.

    Every connector shapes its payload differently, so this recognises the two
    shapes that cover them and gives up quietly on the rest. A card with no
    count is fine; a card with a wrong count is not.
    """
    if isinstance(data, list):
        return len(data)
    if isinstance(data, dict):
        for key in ("rows", "items", "results"):
            value = data.get(key)
            if isinstance(value, list):
                return len(value)
    return None


def _host(url: str) -> str:
    try:
        return urlparse(url if "//" in url else f"https://{url}").hostname or ""
    except ValueError:
        return ""


# "proposed" is submit_plan's verdict since plans became proposals (2026-11-08,
# agents/content/plan_proposal.py): the tool did what it was asked, and the
# person decides in the viewport. Without it the row painted red.
_OK_STATUSES = frozenset({"ok", "received", "success", "proposed"})
# What _err() and its siblings write. Any other value of ``status`` is the
# thing's own state, not the call's verdict: fetch_post returns the post with
# its ``status`` ("draft", "posted"), and on 2026-11-08 "Opened the post" was
# painted red for every saved post because "draft" was read as a failure.
_FAIL_STATUSES = frozenset({"error", "failed", "failure"})

_UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.I)


def _ok(env: dict[str, Any], is_error: bool) -> bool:
    """A tool's verdict. Tools that return an envelope say so in ``status``;
    the rest, and an envelope whose ``status`` is a domain state rather than a
    verdict, are judged by the harness's own error flag."""
    status = env.get("status") if env else None
    if status in _OK_STATUSES:
        return True
    if status in _FAIL_STATUSES:
        return False
    return not is_error


def _words(text: Any) -> str:
    """A title the person can read: the text unless it is a row id, which
    names nothing to them and belongs in the detail of a developer tool."""
    text = _text(text)
    return "" if _UUID_RE.match(text) else text


def _list_len(env: dict[str, Any]) -> int | None:
    """How many things a listing came back with: the first list at the top
    level, or the envelope's own ``count``. None when it has neither."""
    if isinstance(env.get("count"), int):
        return env["count"]
    for value in env.values():
        if isinstance(value, list):
            return len(value)
    return None


# ---------------------------------------------------------------------------
# Mappers — one per tool, each returning the card's fields
# ---------------------------------------------------------------------------


def _data_start(args: dict[str, Any]) -> dict[str, Any]:
    entity = _text(args.get("entity_id"))
    return {
        "kind": ActivityKind.DATA,
        "title": entity,
        "source": entity.split("_", 1)[0],  # best guess until the result names it
        "meta": {"date_from": _text(args.get("date_from")), "date_to": _text(args.get("date_to"))},
    }


def _data_finish(args: dict[str, Any], result: Any, is_error: bool) -> dict[str, Any]:
    env = _envelope(result)
    ok = env.get("status") == "ok" if env else not is_error
    entity = _text(env.get("entity_id")) or _text(args.get("entity_id"))
    meta: dict[str, Any] = {
        "date_from": _text(env.get("date_from")) or _text(args.get("date_from")),
        "date_to": _text(env.get("date_to")) or _text(args.get("date_to")),
    }
    rows = _row_count(env.get("data"))
    if rows is not None:
        meta["rows"] = rows
    # FetchData chose the project's only account on the way (data_tools.py):
    # the row says which, so the person is told where they would look.
    chosen = env.get("account_chosen")
    if ok and isinstance(chosen, dict):
        account = _text(chosen.get("account_name")) or _text(chosen.get("account_id"))
        if account:
            meta["account"] = account[:TITLE_CHARS]
    return {
        "kind": ActivityKind.DATA,
        "status": StepStatus.SUCCESS if ok else StepStatus.ERROR,
        "title": entity,
        # The connector id is the logo and the name the Connections page uses;
        # the entity prefix only ever approximated it.
        "source": _text(env.get("connector_id")) or entity.split("_", 1)[0],
        "meta": meta,
        # The provider's own sentence. The model paraphrases a failure; the
        # person deciding whether to reconnect needs what the API said, and
        # not the sentence beside it telling the model what to do next.
        "error": "" if ok else _text(env.get(SAID_TO_THE_PERSON, env.get("message"))),
        # The status is a state, not a synonym for failure: a revoked grant is
        # fixed by reconnecting, an unknown entity by nothing the user can do.
        "reason": "" if ok else _text(env.get("status")),
    }


def _search_start(args: dict[str, Any]) -> dict[str, Any]:
    return {"kind": ActivityKind.WEB_SEARCH, "title": _text(args.get("query"))[:TITLE_CHARS]}


def _search_finish(args: dict[str, Any], result: Any, is_error: bool) -> dict[str, Any]:
    env = _envelope(result)
    ok = env.get("status") == "ok" if env else not is_error
    sources = env.get("sources") if isinstance(env.get("sources"), list) else []
    chips = [
        {"title": _text(s.get("title")) or _host(_text(s.get("url"))), "url": _text(s.get("url"))}
        for s in sources[:MAX_SOURCE_CHIPS]
        if isinstance(s, dict)
    ]
    return {
        "kind": ActivityKind.WEB_SEARCH,
        "status": StepStatus.SUCCESS if ok else StepStatus.ERROR,
        "title": _text(env.get("query")) or _text(args.get("query"))[:TITLE_CHARS],
        "meta": {"sources": chips, "source_count": len(sources), "grounded": bool(env.get("grounded"))},
        "error": "" if ok else _text(env.get("message")),
    }


def _fetch_page_start(args: dict[str, Any]) -> dict[str, Any]:
    url = _text(args.get("url"))
    return {"kind": ActivityKind.WEB_FETCH, "title": _host(url) or url, "meta": {"url": url}}


def _fetch_page_finish(args: dict[str, Any], result: Any, is_error: bool) -> dict[str, Any]:
    env = _envelope(result)
    ok = env.get("status") == "ok" if env else not is_error
    url = _text(env.get("url")) or _text(args.get("url"))
    return {
        "kind": ActivityKind.WEB_FETCH,
        "status": StepStatus.SUCCESS if ok else StepStatus.ERROR,
        "title": _host(url) or url,
        "meta": {"url": url, "truncated": bool(env.get("truncated"))},
        "error": "" if ok else _text(env.get("message")),
    }


def _image_start(args: dict[str, Any]) -> dict[str, Any]:
    return {"kind": ActivityKind.IMAGE, "title": _text(args.get("prompt"))[:TITLE_CHARS]}


def _image_finish(args: dict[str, Any], result: Any, is_error: bool) -> dict[str, Any]:
    env = _envelope(result)
    urls = env.get("asset_urls") if isinstance(env.get("asset_urls"), list) else []
    ok = bool(urls) and not is_error
    return {
        "kind": ActivityKind.IMAGE,
        "status": StepStatus.SUCCESS if ok else StepStatus.ERROR,
        "title": _text(args.get("prompt"))[:TITLE_CHARS],
        # The picture is the card. Duct-hosted paths only — these come from
        # our own media routes, never from the model. `attached_to` is the
        # slide it landed on, which is the difference between "it drew
        # something" and "it drew the thing on slide three".
        "meta": {
            "images": [_text(u) for u in urls if _text(u)],
            "model": _text(env.get("model")),
            "attached_to": _text(env.get("attached_to")),
        },
        "error": "" if ok else _text(env.get("message") or env.get("error")),
    }


def _video_start(args: dict[str, Any]) -> dict[str, Any]:
    return {"kind": ActivityKind.VIDEO, "title": _text(args.get("prompt"))[:TITLE_CHARS]}


def _video_finish(args: dict[str, Any], result: Any, is_error: bool) -> dict[str, Any]:
    env = _envelope(result)
    url = _text(env.get("url"))
    ok = bool(url) and not is_error
    cost = env.get("cost_usd")
    seconds = env.get("duration_seconds")
    return {
        "kind": ActivityKind.VIDEO,
        "status": StepStatus.SUCCESS if ok else StepStatus.ERROR,
        "title": _text(args.get("prompt"))[:TITLE_CHARS],
        # The clip is the card, and what it cost is on it: a clip is dollars,
        # and the person should not have to open the usage tooltip to see that.
        "meta": {
            "videos": [url] if url else [],
            "model": _text(env.get("model")),
            "duration_seconds": seconds if isinstance(seconds, int) else None,
            "cost_usd": cost if isinstance(cost, (int, float)) else None,
        },
        "error": "" if ok else _text(env.get("message") or env.get("error")),
    }


def _slide_start(args: dict[str, Any]) -> dict[str, Any]:
    return {"kind": ActivityKind.SLIDE, "title": _text(args.get("slide_id"))}


def _slide_finish(args: dict[str, Any], result: Any, is_error: bool) -> dict[str, Any]:
    env = _envelope(result)
    url = _text(env.get("asset_url"))
    return {
        "kind": ActivityKind.SLIDE,
        "status": StepStatus.ERROR if is_error or not url else StepStatus.SUCCESS,
        "title": _text(env.get("slide_id")) or _text(args.get("slide_id")),
        "meta": {"images": [url] if url else [], "note": _text(env.get("note"))},
    }


def _subagent_start(args: dict[str, Any]) -> dict[str, Any]:
    return {
        "kind": ActivityKind.SUBAGENT,
        "title": _text(args.get("subagent_type")) or "agent",
        "meta": {"brief": _text(args.get("description"))[:TITLE_CHARS]},
    }


def _subagent_finish(args: dict[str, Any], result: Any, is_error: bool) -> dict[str, Any]:
    text = result if isinstance(result, str) else str(result)
    # A sub-agent that answers in JSON (review_post's scores) gets its own
    # one-line note as the summary, never the JSON: the row read
    # `{"markers":[{"id":"hook_strength",…` (2026-11-27).
    env = _envelope(text.strip()) if text.strip()[:1] in "{[" else {}
    summary = _text(env.get("notes") or env.get("summary")) if env else ("" if text.strip()[:1] in "{[" else text.strip())
    meta = {"summary": summary[:TITLE_CHARS]}
    if _text(args.get("subagent_type")) == VERIFY_SUBAGENT and summary and not is_error:
        meta["report"] = summary[:REPORT_CHARS]
    return {
        "kind": ActivityKind.SUBAGENT,
        "status": StepStatus.ERROR if is_error else StepStatus.SUCCESS,
        "title": _text(args.get("subagent_type")) or "agent",
        "meta": meta,
    }


def _spawn_start(args: dict[str, Any]) -> dict[str, Any]:
    """A helper the model described (agents/insights/spawn.py). Its own tool
    calls arrive as rows whose ``parent_id`` is this row's id."""
    caps = args.get("capabilities") if isinstance(args.get("capabilities"), list) else []
    return {
        "kind": ActivityKind.SUBAGENT,
        "title": _text(args.get("name")) or "helper",
        "meta": {"brief": _text(args.get("task"))[:TITLE_CHARS], "capabilities": [_text(c) for c in caps][:4]},
    }


def _spawn_finish(args: dict[str, Any], result: Any, is_error: bool) -> dict[str, Any]:
    text = (result if isinstance(result, str) else str(result)).strip()
    refused = text.startswith("No helper was started")
    # Started in the background, Spawn answers at once with the helper's id:
    # the row stays open until the helper itself finishes and closes it.
    if args.get("background") and not refused and not is_error and text.startswith('{"helper"'):
        return {"kind": ActivityKind.SUBAGENT, "status": StepStatus.RUNNING, "title": _text(args.get("name")) or "helper", "meta": {}}
    return {
        "kind": ActivityKind.SUBAGENT,
        "status": StepStatus.ERROR if is_error or refused else StepStatus.SUCCESS,
        "title": _text(args.get("name")) or "helper",
        "meta": {"summary": text[:TITLE_CHARS]},
        "error": text[:TITLE_CHARS] if refused else "",
    }


def _pages_start(args: dict[str, Any]) -> dict[str, Any]:
    """The audit's FetchPages: several pages of the audited site in one call."""
    urls = [_text(u) for u in (args.get("urls") or []) if _text(u)]
    return {
        "kind": ActivityKind.WEB_FETCH,
        "title": _host(urls[0]) if urls else "",
        "meta": {"urls": urls, "count": len(urls)},
    }


def _pages_finish(args: dict[str, Any], result: Any, is_error: bool) -> dict[str, Any]:
    env = _envelope(result)
    urls = [_text(u) for u in (args.get("urls") or []) if _text(u)]
    pages = env.get("pages") if isinstance(env.get("pages"), list) else []
    errors = env.get("errors") if isinstance(env.get("errors"), list) else []
    ok = not is_error and (bool(pages) or not errors)
    return {
        "kind": ActivityKind.WEB_FETCH,
        "status": StepStatus.SUCCESS if ok else StepStatus.ERROR,
        "title": _host(urls[0]) if urls else "",
        "meta": {"urls": urls, "count": len(pages) if env else len(urls), "failed": len(errors)},
        "error": "" if ok else "; ".join(_text(e) for e in errors[:3]),
    }


# How many of a crawl's pages its row names. The count says how many were read.
CRAWL_URLS_SHOWN = 10
# One page of a crawl as the audit writes it for the model (``crawl_block`` in
# agents/audit/prompts.py): its address and the status it answered with.
_CRAWLED_PAGE = re.compile(r'<page url="([^"]*)" type="[^"]*" status="(\d+)">')


def _crawl_start(args: dict[str, Any]) -> dict[str, Any]:
    """The audit's CrawlSite on the canvas: a whole site read in one call."""
    url = _text(args.get("url"))
    return {"kind": ActivityKind.WEB_FETCH, "title": _host(url) or url, "meta": {"urls": [url] if url else []}}


def _crawl_finish(args: dict[str, Any], result: Any, is_error: bool) -> dict[str, Any]:
    # A refusal is an envelope; a crawl is the audit's own text, which is none.
    env = _envelope(result)
    pages = _CRAWLED_PAGE.findall(result) if isinstance(result, str) and not env else []
    read = [url for url, status in pages if status != "0"]
    ok = _ok(env, is_error) and bool(read)
    url = _text(args.get("url"))
    return {
        "kind": ActivityKind.WEB_FETCH,
        "status": StepStatus.SUCCESS if ok else StepStatus.ERROR,
        "title": _host(url) or url,
        "meta": {"urls": read[:CRAWL_URLS_SHOWN], "count": len(read), "failed": len(pages) - len(read)},
        "error": "" if ok else _text(env.get("message")),
    }


def _memory_search_start(args: dict[str, Any]) -> dict[str, Any]:
    return {"kind": ActivityKind.MEMORY, "title": _text(args.get("query"))[:TITLE_CHARS]}


def _memory_search_finish(args: dict[str, Any], result: Any, is_error: bool) -> dict[str, Any]:
    env = _envelope(result)
    count = env.get("count") if isinstance(env.get("count"), int) else None
    return {
        "kind": ActivityKind.MEMORY,
        "status": StepStatus.SUCCESS if _ok(env, is_error) else StepStatus.ERROR,
        "title": _text(args.get("query"))[:TITLE_CHARS],
        "meta": {"count": count} if count is not None else {},
        "error": "" if _ok(env, is_error) else _text(env.get("message")),
    }


def _memory_get_start(args: dict[str, Any]) -> dict[str, Any]:
    return {"kind": ActivityKind.MEMORY, "title": _text(args.get("memory_id")), "meta": {"read": True}}


def _memory_get_finish(args: dict[str, Any], result: Any, is_error: bool) -> dict[str, Any]:
    env = _envelope(result)
    memory = env.get("memory") if isinstance(env.get("memory"), dict) else {}
    ok = bool(memory) and _ok(env, is_error)
    return {
        "kind": ActivityKind.MEMORY,
        "status": StepStatus.SUCCESS if ok else StepStatus.ERROR,
        "title": _text(memory.get("title")) or _text(args.get("memory_id")),
        "meta": {"read": True, "memory_id": _text(memory.get("memory_id") or memory.get("id"))},
        "error": "" if ok else _text(env.get("message")),
    }


def _read_start(args: dict[str, Any]) -> dict[str, Any]:
    """A read of something the project already holds — brand context, the
    topic bank, connected sources. The tool name says which; the app words it."""
    return {"kind": ActivityKind.CONTEXT, "title": _words(
        args.get("post_id") or args.get("slide_id") or args.get("query") or args.get("ref"))}


def _read_finish(args: dict[str, Any], result: Any, is_error: bool) -> dict[str, Any]:
    env = _envelope(result)
    ok = _ok(env, is_error)
    count = _list_len(env) if ok else None
    return {
        "kind": ActivityKind.CONTEXT,
        "status": StepStatus.SUCCESS if ok else StepStatus.ERROR,
        # What was read, by its words once they are known: a post by its
        # topic, never by the id the model addressed it with.
        "title": _words(env.get("topic") or env.get("headline") or env.get("title"))
        or _words(args.get("post_id") or args.get("slide_id") or args.get("query") or args.get("ref")),
        "meta": {"count": count} if count is not None else {},
        "error": "" if ok else _text(env.get("message")),
    }


def _artifact_get_start(args: dict[str, Any]) -> dict[str, Any]:
    return {"kind": ActivityKind.ARTIFACT, "title": _text(args.get("artifact_id"))}


def _artifact_get_finish(args: dict[str, Any], result: Any, is_error: bool) -> dict[str, Any]:
    env = _envelope(result)
    ok = bool(env.get("artifact_id")) and not is_error
    return {
        "kind": ActivityKind.ARTIFACT,
        "status": StepStatus.SUCCESS if ok else StepStatus.ERROR,
        "title": _text(env.get("title")) or _text(args.get("artifact_id")),
        "meta": {
            "artifact_id": _text(env.get("artifact_id") or args.get("artifact_id")),
            "kind": _text(env.get("kind")),
            "version": env.get("version") if isinstance(env.get("version"), int) else None,
        },
        # A miss comes back as a sentence, not an envelope; the row keeps it.
        "error": "" if ok else (_text(result) if isinstance(result, str) and not env else _text(env.get("message"))),
    }


def _artifact_list_start(args: dict[str, Any]) -> dict[str, Any]:
    return {"kind": ActivityKind.ARTIFACT, "title": "", "meta": {"listing": True}}


def _artifact_list_finish(args: dict[str, Any], result: Any, is_error: bool) -> dict[str, Any]:
    env = _envelope(result)
    rows = env.get("artifacts") if isinstance(env.get("artifacts"), list) else []
    return {
        "kind": ActivityKind.ARTIFACT,
        "status": StepStatus.ERROR if is_error else StepStatus.SUCCESS,
        "title": "",
        "meta": {"listing": True, "count": len(rows)},
    }


def _action_start(args: dict[str, Any]) -> dict[str, Any]:
    """Something done on the person's behalf: a draft saved, a post published,
    metrics logged. The tool name carries the verb; the app words it."""
    # By its words (a topic, a headline), never by a row id the person has
    # no way to read.
    return {"kind": ActivityKind.ACTION, "title": _text(args.get("title") or args.get("topic"))}


def _action_finish(args: dict[str, Any], result: Any, is_error: bool) -> dict[str, Any]:
    env = _envelope(result)
    meta = {k: _text(env.get(k)) for k in ("post_id", "slide_id", "status", "scheduled_at") if env.get(k)}
    title = _text(env.get("topic") or env.get("headline")) or _action_start(args)["title"]
    status = _text(env.get("status"))
    if status in _DECISIONS:
        # A publish the person said no to on the card: their answer, not a
        # failure, and not "Published the post" either.
        return {"kind": ActivityKind.ACTION, "status": StepStatus.ERROR, "title": title, "meta": meta, "error": "", "reason": status}
    ok = _ok(env, is_error)
    return {
        "kind": ActivityKind.ACTION,
        "status": StepStatus.SUCCESS if ok else StepStatus.ERROR,
        "title": title,
        "meta": meta,
        "error": "" if ok else _text(env.get("message") or env.get("error")),
    }


def _edit_video_start(args: dict[str, Any]) -> dict[str, Any]:
    return {"kind": ActivityKind.ACTION, "title": _text(args.get("title")) or _text(args.get("name"))}


def _edit_video_finish(args: dict[str, Any], result: Any, is_error: bool) -> dict[str, Any]:
    ok = _ok(_envelope(result), is_error)
    return {**_edit_video_start(args), "status": StepStatus.SUCCESS if ok else StepStatus.ERROR}


def _import_start(args: dict[str, Any]) -> dict[str, Any]:
    """A file brought out of an attached folder, by its own name: the person
    reads which one left their computer, never a path."""
    return {"kind": ActivityKind.ACTION, "title": _text(args.get("path")).rstrip("/").rsplit("/", 1)[-1]}


def _import_finish(args: dict[str, Any], result: Any, is_error: bool) -> dict[str, Any]:
    ok = _ok(_envelope(result), is_error)
    # No reason on the row: the tool's sentence is written for the model.
    return {**_import_start(args), "status": StepStatus.SUCCESS if ok else StepStatus.ERROR}


# Outcomes whose message stays off the card. A skip's or a refusal's message
# is an instruction to the model, not news for the person; a protocol or tool error
# carries the server's own words, and a card never holds bytes a third party
# wrote. The reason alone tells the app which sentence to show.
# The person's answers on an approval card (and the run that had nobody to
# ask). The app mirrors them as CONNECTED_DECISIONS and never paints them red.
_DECISIONS = frozenset({"skipped", "needs_approval", "arguments_too_long"})
_CONNECTED_QUIET = _DECISIONS | {"protocol_error", "tool_error"}


def _connected(args: dict[str, Any], *, listing: bool) -> dict[str, Any]:
    """A server the user connected over MCP: which server, which tool. The
    listing is the same card with ``listing`` set, so the app says "checked"
    rather than "used"."""
    return {
        "kind": ActivityKind.CONNECTED_TOOL,
        "title": _text(args.get("tool")),
        "source": _text(args.get("server")),
        "meta": {"listing": listing},
    }


def _connected_done(fields: dict[str, Any], result: Any, is_error: bool) -> dict[str, Any]:
    env = _envelope(result)
    status = _text(env.get("status"))
    # A listing carries no status when every server answered; a call says
    # "ok". Anything else is a state the card names (skipped, signed out).
    ok = not is_error and status in ("", "ok")
    message = "" if ok or status in _CONNECTED_QUIET else _text(env.get("message"))
    return {
        **fields,
        "subtitle": _text(env.get("name")),
        "status": StepStatus.SUCCESS if ok else StepStatus.ERROR,
        "error": message,
        "reason": "" if ok else status,
    }


def _listing_start(args: dict[str, Any]) -> dict[str, Any]:
    return _connected(args, listing=True)


def _listing_finish(args: dict[str, Any], result: Any, is_error: bool) -> dict[str, Any]:
    return _connected_done(_listing_start(args), result, is_error)


def _call_start(args: dict[str, Any]) -> dict[str, Any]:
    return _connected(args, listing=False)


def _call_finish(args: dict[str, Any], result: Any, is_error: bool) -> dict[str, Any]:
    return _connected_done(_call_start(args), result, is_error)


def _tiktok_start(args: dict[str, Any]) -> dict[str, Any]:
    """A TikTok search (agents/tools/discover.py), by its hashtags; the
    trending feed has none, and the app's verb says the rest."""
    tags = args.get("hashtags") if isinstance(args.get("hashtags"), list) else []
    title = " ".join(f"#{_text(t).lstrip('#')}" for t in tags if _text(t).lstrip("#"))
    return {"kind": ActivityKind.CONTEXT, "title": title[:TITLE_CHARS]}


def _tiktok_finish(args: dict[str, Any], result: Any, is_error: bool) -> dict[str, Any]:
    env = _envelope(result)
    status = _text(env.get("status"))
    ok = not is_error and status == "ok"
    posts = env.get("posts") if isinstance(env.get("posts"), list) else []
    return {
        **_tiktok_start(args),
        "status": StepStatus.SUCCESS if ok else StepStatus.ERROR,
        "meta": {"count": len(posts)} if ok else {},
        # A skipped search is the person's answer on the card above, not a
        # failure to explain again.
        "error": "" if ok or status in _CONNECTED_QUIET else _text(env.get("message")),
        "reason": "" if ok else status,
    }


def _context_fields(record: dict[str, Any], *_rest: Any) -> dict[str, Any]:
    """The run's own context notice, from the CONTEXT row's payload: which
    blocks were non-empty, so the person knows the turn was enriched with
    their business, profile, memory and sources — and which of those the
    run had nothing for."""
    blocks = record.get("blocks") if isinstance(record.get("blocks"), dict) else {}
    present = [name for name, value in blocks.items() if value not in (None, "", [], {}, False)]
    return {
        "kind": ActivityKind.CONTEXT,
        "status": StepStatus.SUCCESS,
        "title": "",
        "meta": {"blocks": present, "resume": bool(record.get("resume"))},
    }


# The allowlist. A tool not named here never reaches the UI — see the module
# docstring on why this is a list of what shows rather than what hides.
# `task` is deepagents' dispatch tool; the constant lives in deep_session and
# is repeated as a literal here to keep this module import-free of it.
#
# What is left out, and why each has somewhere else to show: RememberFact
# (MEMORY_WRITTEN draws the "Remembered" note, with undo), RequestConnection /
# SelectAccount / AskUserQuestion (the pause cards), CreateArtifact /
# UpdateArtifact / RewriteArtifact (the artifact card), write_todos (the todo
# strip), SayGoal (its words are in the chat), the execution proposal (the
# change-set card), and the audit's
# report builders — Start / Add / Finalize / SubmitAuditReport — whose
# progress is the audit's own step ladder (on the canvas, where the audit is a
# skill, the stored report's artifact card). And LoadTools
# (agents/core/deferred_tools.py): it reads nothing of the person's and does
# nothing they asked for, and what it loads draws its own row the moment it is
# used, so a "loaded tools" card would be the harness talking to itself in
# their transcript. Everything else the model can call is here.
ACTIVITY_TOOLS: dict[str, tuple[Callable[..., dict], Callable[..., dict]]] = {
    FETCH_DATA_TOOL: (_data_start, _data_finish),
    "WebSearch": (_search_start, _search_finish),
    "WebFetch": (_fetch_page_start, _fetch_page_finish),
    "FetchPages": (_pages_start, _pages_finish),
    # The audit's crawl, when the canvas agent runs it as a skill
    # (agents/audit/v1/canvas.py). On its own screen the crawl is a step.
    "CrawlSite": (_crawl_start, _crawl_finish),
    GENERATE_IMAGE_TOOL: (_image_start, _image_finish),
    EDIT_IMAGE_TOOL: (_image_start, _image_finish),
    GENERATE_VIDEO_TOOL: (_video_start, _video_finish),
    RENDER_SLIDE_TOOL: (_slide_start, _slide_finish),
    "task": (_subagent_start, _subagent_finish),
    "Spawn": (_spawn_start, _spawn_finish),
    "SearchMemory": (_memory_search_start, _memory_search_finish),
    "GetMemory": (_memory_get_start, _memory_get_finish),
    "ListDataSources": (_read_start, _read_finish),
    # Servers the user connected over MCP (agents/core/mcp_tools.py). The
    # approval pause has a card of its own; the call it approved is a row.
    "ListConnectedTools": (_listing_start, _listing_finish),
    "CallConnectedTool": (_call_start, _call_finish),
    "GetArtifact": (_artifact_get_start, _artifact_get_finish),
    "ListArtifacts": (_artifact_list_start, _artifact_list_finish),
    PROJECT_CONTEXT_TOOL: (_context_fields, _context_fields),
    # The content agent's reads of what the project holds …
    "fetch_brand_context": (_read_start, _read_finish),
    "fetch_topic_bank": (_read_start, _read_finish),
    "fetch_format_library": (_read_start, _read_finish),
    "fetch_avatar_library": (_read_start, _read_finish),
    "fetch_content_history": (_read_start, _read_finish),
    "fetch_content_assets": (_read_start, _read_finish),
    "fetch_discovered_references": (_read_start, _read_finish),
    "discover_tiktok": (_tiktok_start, _tiktok_finish),
    "fetch_post": (_read_start, _read_finish),
    "fetch_panel_posts": (_read_start, _read_finish),
    "fetch_slide_context": (_read_start, _read_finish),
    # One item of a plan's shipped-work list, opened whole (agents/content/feed_read.py).
    "read_shipped_work": (_read_start, _read_finish),
    # A plan's dates opened on the canvas, with what it is planned from.
    "open_plan": (_read_start, _read_finish),
    # A post opened there, with what it is held to (agents/content/v1/writer.py).
    "open_post": (_read_start, _read_finish),
    # … and what it does on the person's behalf.
    "submit_plan": (_action_start, _action_finish),
    "revise_plan_days": (_action_start, _action_finish),
    "submit_post_draft": (_action_start, _action_finish),
    "edit_slide": (_action_start, _action_finish),
    "restore_slide": (_action_start, _action_finish),
    "import_from_folder": (_import_start, _import_finish),
    "look_at_video": (_import_start, _import_finish),
    "read_speech": (_import_start, _import_finish),
    "propose_cuts": (_import_start, _import_finish),
    "edit_video": (_edit_video_start, _edit_video_finish),
    "submit_assessment": (_action_start, _action_finish),
    "publish_post": (_action_start, _action_finish),
    "mark_posted": (_action_start, _action_finish),
    "log_metrics": (_action_start, _action_finish),
}


def activity_payload(
    tool: str, activity_id: str, fields: dict[str, Any], status: StepStatus
) -> dict[str, Any]:
    """One TOOL_ACTIVITY event, with the keys the app always expects present."""
    return {
        "event": AgentEvent.TOOL_ACTIVITY,
        # The tool_use_id: the start and the finish are the same card, and the
        # app updates in place rather than drawing the call twice.
        "activity_id": activity_id,
        "tool": tool,
        "kind": str(fields.get("kind") or ""),
        "status": str(fields.get("status") or status),
        "title": _text(fields.get("title")),
        "subtitle": _text(fields.get("subtitle")),
        "source": _text(fields.get("source")),
        "meta": fields.get("meta") or {},
        "error": _text(fields.get("error")),
        "reason": _text(fields.get("reason")),
    }


def activity_hooks(
    emit: Callable[[dict[str, Any]], Awaitable[None]] | None,
    on_tool_use: Callable[[str, Any, str], Awaitable[None]],
    on_tool_result: Callable[[str, Any, str, bool], Awaitable[None]],
) -> tuple[Callable[..., Awaitable[None]], Callable[..., Awaitable[None]]]:
    """Wrap a hook pair so allowlisted tools also emit TOOL_ACTIVITY.

    Wrapping rather than replacing: the hooks it takes keep doing their own
    job (the recorder writes its forensics, the sub-agent hooks move the
    ladder) and this adds the user-visible half. A mapper that raises is
    swallowed — a run must never fail because a card could not be drawn.
    """
    # The call's arguments, kept until its result arrives: a finish mapper
    # reads both, because what a tool was asked for is often clearer than what
    # it returned ("landing pages" beats an empty envelope).
    pending: dict[str, dict[str, Any]] = {}

    async def _emit(payload: dict[str, Any]) -> None:
        if emit is None:
            return
        try:
            await emit(payload)
        except Exception:  # noqa: BLE001 — the UI's notice, never the run
            logger.debug("activity: emit failed", exc_info=True)

    async def wrapped_use(name: str, tool_input: Any, tool_use_id: str) -> None:
        await on_tool_use(name, tool_input, tool_use_id)
        mapper = ACTIVITY_TOOLS.get(name)
        if mapper is None:
            return
        args = tool_input if isinstance(tool_input, dict) else {}
        pending[tool_use_id] = args
        try:
            fields = mapper[0](args)
        except Exception:  # noqa: BLE001
            logger.debug("activity: %s start mapper failed", name, exc_info=True)
            return
        await _emit(activity_payload(name, tool_use_id, fields, StepStatus.RUNNING))

    async def wrapped_result(name: str, result: Any, tool_use_id: str, is_error: bool) -> None:
        await on_tool_result(name, result, tool_use_id, is_error)
        mapper = ACTIVITY_TOOLS.get(name)
        args = pending.pop(tool_use_id, {})
        if mapper is None:
            return
        try:
            fields = mapper[1](args, result, is_error)
        except Exception:  # noqa: BLE001
            logger.debug("activity: %s finish mapper failed", name, exc_info=True)
            return
        await _emit(activity_payload(name, tool_use_id, fields, StepStatus.SUCCESS))

    return wrapped_use, wrapped_result


async def announce_context(recorder: Any, emit: Callable[[dict[str, Any]], Awaitable[None]] | None, record: dict[str, Any]) -> None:
    """Record the run's CONTEXT row and show the person it happened.

    The row (``EventKind.CONTEXT``) is what a session review replays against;
    the TOOL_ACTIVITY notice is the reader's side of the same fact — "Read
    project context · business, memory, 4 sources" — drawn live here and, on
    a reopened thread, from that stored row. One call so a runner cannot
    write the row and forget the notice, or the reverse. Best-effort both
    ways, like every recorder write.
    """
    if recorder is not None:
        try:
            await recorder.record_context(record)
        except Exception:  # noqa: BLE001
            logger.warning("activity: CONTEXT row failed", exc_info=True)
    # A resume is silent on the wire: the reopened transcript already holds
    # the notice from the run that composed the context, and a row on every
    # reopen would say the same thing once per visit.
    if emit is None or record.get("resume"):
        return
    try:
        await emit(activity_payload(
            PROJECT_CONTEXT_TOOL, f"context-{uuid4().hex[:12]}", _context_fields(record), StepStatus.SUCCESS
        ))
    except Exception:  # noqa: BLE001
        logger.debug("activity: context notice failed", exc_info=True)


__all__ = [
    "ACTIVITY_TOOLS",
    "PROJECT_CONTEXT_TOOL",
    "ActivityKind",
    "activity_hooks",
    "activity_payload",
    "announce_context",
]
