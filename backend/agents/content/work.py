"""Reading what happened in a project, as one function: ``read_work``.

``feed.py`` owns the rules (what counts, what is left out, the gate) and the
sources each own their read (``feed_mcp.py``, ``feed_more.py``). This module
owns the order they are read in and nothing else, so two callers get one
digest:

* a plan from shipped work (``ContentRunner._read_work_step``), which works
  out its window from the plans the project already has and shows the read as
  a step;
* the Daily brief (``service/app_host/ideas.py``, #910), which reads the last
  seven days with no session and no stream.

It lived inside the runner's step until the brief became the second caller.
What a caller decides stays with the caller: the window, the refs already
told, and what to show while it reads.

No agent framework here. Every read is sync (a connector call, a database
query) and runs on a thread, so a caller's event loop stays free.
"""

from __future__ import annotations

import asyncio
import logging
from datetime import date
from typing import Any
from uuid import UUID

from agents.content.feed import (
    GITHUB_ENTITY, FeedDigest, FeedOptions, FeedSource, build_digest, duct_items, github_note,
)

logger = logging.getLogger(__name__)

# What ``fetch_entity`` answers when a read worked, and what a run with nobody
# signed in is given in its place.
READ_OK = "ok"
READ_NOT_CONNECTED = "not_connected"


def github_repository_facts(user_id: Any, project_id: Any) -> dict | None:
    """Whether the bound repository is public, and its open asks for help
    (service/github/work.py). None when either cannot be read: the feed then
    treats the repository as private, which only ever shows less."""
    from service.github.access import bound_read_credentials
    from service.github.work import repository_facts

    creds = bound_read_credentials(user_id, project_id)
    if creds is None:
        return None
    try:
        return repository_facts(creds)
    except Exception:  # noqa: BLE001 - the window's events are read; this is extra
        logger.warning("content: repository facts unavailable", exc_info=True)
        return None


async def read_work(
    project_id: UUID,
    user_id: UUID | None,
    options: FeedOptions,
    window: tuple[date, date],
    *,
    already: set[str],
    set_aside: dict[str, str] | None = None,
    today: date,
) -> FeedDigest:
    """Everything ``options.sources`` names, inside ``window``, filtered,
    ranked and capped (``feed.build_digest``).

    ``already`` holds refs told before, which are left out; ``set_aside`` the
    ones an earlier plan looked at and passed over, which come back marked.
    A source that cannot be read leaves a note and its status
    (``FeedDigest.source_status``); none fails the read. ``user_id`` is whose
    connections are read: with none, only Duct's own record is.
    """
    from sqlmodel import Session

    from agents.insights.fetchers import fetch_entity
    from db.session import get_engine

    status: dict[str, str] = {}
    rows, note = None, ""
    repo_facts: dict | None = None
    if FeedSource.GITHUB in options.sources:
        # A connector read is on someone's credentials; a run with no
        # user (a legacy stream route) reads Duct's record alone.
        fetched = await asyncio.to_thread(
            fetch_entity, GITHUB_ENTITY, user_id=user_id, project_id=project_id,
            date_from=window[0].isoformat(), date_to=window[1].isoformat(),
        ) if user_id is not None else {"status": READ_NOT_CONNECTED, "message": "No signed-in user."}
        status[FeedSource.GITHUB] = str(fetched.get("status") or "")
        rows, note = github_note(fetched)
        if rows is not None and fetched.get("status") == READ_OK:
            repo_facts = await asyncio.to_thread(github_repository_facts, user_id, project_id)

    def _duct() -> list:
        with Session(get_engine()) as db:
            return duct_items(db, project_id, window[0], window[1], already=already)

    duct = None
    if FeedSource.DUCT in options.sources:
        duct = await asyncio.to_thread(_duct)
        status[FeedSource.DUCT] = READ_OK
    extra = None
    if user_id is not None and ({FeedSource.LINEAR, FeedSource.NOTION} & set(options.sources)):
        from agents.content.feed_mcp import read_mcp_feeds

        # Linear and Notion through the user's own trusted connections,
        # read by code like GitHub so the gate still decides (#565).
        extra = await read_mcp_feeds(
            user_id, options.sources, window, disclosure=options.disclosure, already=already,
            notion_database=options.notion_database, today=today,
        )
    more = None
    if user_id is not None and ({FeedSource.RSS, FeedSource.MILESTONES} & set(options.sources)):
        from agents.content.feed_more import read_published_and_milestones

        # The project's own feeds and its milestones (#564), read by code too.
        more = await read_published_and_milestones(
            user_id, project_id, options.sources, window, already=already,
        )
        status.update(more.source_status)
    digest = build_digest(options, window, github_rows=rows, github_note_text=note, duct=duct,
                          already=already, extra=[e for e in (extra, more) if e is not None],
                          github_repo=repo_facts, set_aside=set_aside)
    digest.source_status = status
    return digest


__all__ = ["READ_NOT_CONNECTED", "READ_OK", "github_repository_facts", "read_work"]
