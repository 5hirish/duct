"""The audit, working inside the canvas chat.

The canvas agent loads a skill to audit a site (``agents/skills/library/
site-audit``). What the skill works with is here, and it is the audit's own,
not a second one: ``run_crawl``, the report tools of ``agents/audit/v1/tools.py``
with their check of every finding against the crawl, ``report_publisher`` with
its scoring, and the audit's adapter into the artifact store. So a report made
on the canvas is the report the SEO Audit screen makes, stored the same way.

Three things differ, because no run crawled a site before this chat began:

* **The agent crawls**, with ``CrawlSite``, and reads there what the audit's
  opening turn would have told it. Nothing is published before a site is
  known: from a crawl, or from the report a reopened chat already holds.
* **The audit keeps a desk of its own on the chat** (``SiteAudit``, on
  ``InsightsSession.audit``): the crawl, the versions of the report and the
  group they are stored in. It outlives an agent rebuilt for a moved dial, and
  a reopened chat reads it back from the store (``restore_audit``), as the
  audit's own resume does.
* **A version is stored, never streamed.** On this chat's stream an
  ``ARTIFACT_VERSION`` is a brief (``agents/insights/brief.py``): the route's
  persister would file the report as one and the app would draw it as one. So
  the report goes to the store through a persister of its own, and the chat
  hears the card of the row it became, as it does for BuildReport.

Not here, on purpose: the research pass (``agents/audit/enrichment.py``), a
model loop of its own that runs before the audit's turn. The canvas agent has
the open web already, under the rule that decides which addresses it may open
(``agents/core/web_reach.py``), so the skill has it look a competitor up in
its own turn: no second paid call, and no fetch outside that rule.

Domain code: no framework import (``bind_tool_lc`` is the binder).
"""

from __future__ import annotations

import asyncio
import json
import logging
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any
from uuid import UUID

from pydantic import BaseModel, Field

from agents.audit.crawl import EmitFn, run_crawl
from agents.audit.prompts import crawl_block, report_rules
from agents.audit.schema import SEO_TEMPLATE_ID, CrawlPlan, CrawlResult, ReportMode, VersionedReport
from agents.audit.v1.runner import report_publisher
from agents.audit.v1.tools import FETCH_PAGES_TOOL, build_audit_tools
from agents.core.artifact_tools import artifact_card
from agents.core.events import AgentEvent
from agents.core.lc import bind_tool_lc
from agents.core.third_party import NOTE
from agents.models import ModelName, Provider
from agents.registry import AgentType
from service.crawl.fetcher import SiteUnreachableError, SSRFError, validate_public_url

logger = logging.getLogger(__name__)

CRAWL_SITE_TOOL = "CrawlSite"
CRAWL_SITE_DESCRIPTION = (
    "Crawl a website for an audit: its sitemap, robots.txt and llms.txt, and its main pages and "
    "newest posts. Returns each page's signals and, last, <measured>: what Duct checked over each "
    "whole page and file. Call it first, once per site. It also sets the site that FetchPages and "
    "the report tools work on."
)
#: The audit's tools that open an address the agent wrote. The canvas runner
#: has the thread heard before either runs, so a site the person named in a
#: later message may be opened (``tool_sources_middleware``).
AUDIT_WEB_TOOLS = (CRAWL_SITE_TOOL, FETCH_PAGES_TOOL)


class CrawlSiteArgs(BaseModel):
    url: str = Field(
        description="The site's address, e.g. https://example.com. Their own site unless they named another."
    )


@dataclass
class SiteAudit:
    """What the audit keeps on one canvas chat.

    ``crawl`` is one object for the life of the chat: the audit's tools hold
    it, so a new crawl is poured into it (``turn_to``) and never swapped for
    another. ``report_versions`` is what ``report_publisher`` numbers the next
    version from, as on an audit's own session.
    """

    crawl: CrawlResult = field(default_factory=lambda: CrawlResult(plan=CrawlPlan(root_url="")))
    report_versions: list[VersionedReport] = field(default_factory=list)
    #: The stored group those versions are of, once there is one.
    group_id: UUID | None = None
    #: What writes to that group: made with the first version stored for a site.
    persister: Any = None
    #: The row the version being published became, or None when it was not stored.
    stored: Any = None

    @property
    def site(self) -> str:
        return self.crawl.plan.root_url

    def turn_to(self, crawl: CrawlResult, group_id: UUID | None, versions: list[VersionedReport]) -> None:
        """Take up one site: its crawl, and the report this chat already holds
        of it, so the next one stored is its next version."""
        for name in CrawlResult.model_fields:
            setattr(self.crawl, name, getattr(crawl, name))
        self.report_versions[:] = versions
        self.group_id, self.persister, self.stored = group_id, None, None


def audit_desk(chat: Any) -> SiteAudit:
    """The audit of this chat, made on first use. One per chat: the agent is
    built again when the person moves a dial, and the crawl it was writing
    from must still be there."""
    if chat.audit is None:
        chat.audit = SiteAudit()
    return chat.audit


def _address(url: str) -> str:
    """The address as the audit's own route reads one (``routes/audit.py``)."""
    address = (url or "").strip()
    return address if address.startswith("http") else f"https://{address}"


def _err(message: str) -> dict:
    """A refusal the agent reads and acts on. Returned, never raised: a raise
    ends the turn, and a payload lets the model correct the call."""
    return {"status": "error", "message": message}


def _held(conversation_id: UUID | None, site: str = "") -> tuple[UUID | None, list[VersionedReport]]:
    """The report this chat already stored (of ``site``, or its newest), with
    its group. Sync: call from a thread."""
    from db.session import get_session as db_session
    from service.artifact_store import stored_report_versions

    if conversation_id is None:
        return None, []
    with next(db_session()) as db:
        return stored_report_versions(db, conversation_id, site=site)


async def restore_audit(chat: Any) -> None:
    """Give a reopened chat its audit back: the site its newest stored report
    is about, and that report's versions. No crawl, as on the audit's own
    resume, so a stored finding stands until its page is fetched again
    (``agents/audit/evidence.py``). Best-effort: without it the agent crawls."""
    desk = chat.audit
    if desk is None or desk.site:
        return
    try:
        group_id, versions = await asyncio.to_thread(_held, getattr(chat, "conversation_id", None))
    except Exception:  # noqa: BLE001 — a chat that cannot read its report back still opens
        logger.warning("audit on canvas: could not read the stored report back", exc_info=True)
        return
    if versions:
        desk.turn_to(CrawlResult(plan=CrawlPlan(root_url=versions[-1].report.url)), group_id, versions)


def build_audit_skill_lc(
    chat: Any,
    project_id: UUID,
    emit: EmitFn,
    *,
    user_id: UUID | None,
    conversation_id: UUID | None,
    api_key: str,
    provider: Provider,
    model: ModelName | str,
    refuse: Callable[[str], str | None],
) -> tuple[dict[str, Any], str]:
    """Everything the audit can give a canvas chat: its tools by name, for the
    skill's own list to pick from (``agents/skills``), and the rules its report
    is held to, which the skill's steps are read with.

    ``project_id`` arrives membership-checked, as for every tool of the chat.
    ``refuse`` is the chat's rule on which addresses may be opened
    (``WebReach.refuse``). ``api_key``, ``provider`` and ``model`` are the
    run's own, for the stored report's digest: the same call the audit's own
    reports get, on the same key.
    """
    desk = audit_desk(chat)

    def _persister() -> Any:
        from service.artifact_store import ArtifactPersister

        # The audit's adapter and kind (the persister's defaults), so the row
        # is the one the SEO Audit screen stores. The agent is this chat's: it
        # is the one that wrote it, and the board lists what its chat stored.
        return ArtifactPersister(
            project_id=project_id,
            user_id=user_id,
            agent_type=str(AgentType.INSIGHTS),
            conversation_id=conversation_id,
            api_key=api_key,
            provider=provider,
            model=model,
            group_id=desk.group_id,
            # The creator's own header keys, which the route lent the chat's
            # brief persister: finding extraction bills the same person.
            lent_keys=getattr(getattr(chat, "artifact_persister", None), "lent_keys", None),
        )

    async def _keep(body: dict) -> None:
        """Where ``report_publisher`` sends a version: to the store, and never
        on to the chat's stream."""
        desk.stored = await desk.persister.store(body)

    publish, _inline = report_publisher(
        desk, desk.crawl, report_mode=ReportMode.template, template_id=SEO_TEMPLATE_ID, emit=_keep,
    )

    async def submit(args: dict) -> dict:
        if not desk.site:
            return _err(f"Nothing is published before the site is crawled. Call {CRAWL_SITE_TOOL}, then send the report.")
        if desk.persister is None:
            desk.persister = _persister()
        desk.stored = None
        published = await publish(args)
        if published.get("status") != "received":
            return published  # the audit's own refusal: what to fix and send again
        row = desk.stored
        if row is None:
            # Not on the board, so not a version: the next try takes its number.
            desk.report_versions.pop()
            return _err(
                "The report could not be saved, so it is not on the board. Send it once more; "
                "if that fails too, tell the person it was not saved."
            )
        desk.group_id = row.group_id
        card = artifact_card(row)
        try:
            await emit({"event": AgentEvent.ARTIFACT_UPDATED, "artifact": card})
        except Exception:  # noqa: BLE001 — the card is the chat's notice, the report is stored either way
            logger.debug("audit on canvas: report card emit failed", exc_info=True)
        from service.artifact_store import frame_link

        # The frame's own link, to paste where the answer names the report.
        return {**published, "version_id": row.version, "stored": card, "link": frame_link(row.title, row.group_id)}

    async def crawl_site(url: str) -> str:
        address = _address(url)
        # The chat's own rule first: checking that an address is public looks
        # its name up, and a name the agent wrote can carry words out in that
        # lookup. FetchPages keeps the same order (agents/audit/v1/tools.py).
        if why := refuse(address):
            return json.dumps(_err(why))
        try:
            validate_public_url(address)
        except SSRFError as exc:
            return json.dumps(_err(f"Not crawled: {exc}"))
        try:
            crawled = await run_crawl(address)
        except SiteUnreachableError as exc:
            return json.dumps(_err(str(exc)))
        except Exception:  # noqa: BLE001 — a crawl that broke is said, never a dead turn
            logger.warning("audit on canvas: crawl of %s failed", address, exc_info=True)
            return json.dumps(_err("The crawl failed before it read the site. Try once more, then tell the person."))
        try:
            group_id, versions = await asyncio.to_thread(_held, conversation_id, crawled.plan.root_url)
        except Exception:  # noqa: BLE001 — the crawl stands; its report starts a frame of its own
            logger.warning("audit on canvas: could not look for a stored report", exc_info=True)
            group_id, versions = None, []
        desk.turn_to(crawled, group_id, versions)
        held = (
            f"\n\nThis chat already holds a report of this site (version {versions[-1].version_id}). "
            "The one you send is its next version, in the same frame."
            if versions else ""
        )
        # Page words are strangers' words: the note first, where a result cut to size keeps it.
        return f"{NOTE}\n\n{crawl_block(desk.crawl)}{held}"

    tools = [
        bind_tool_lc(crawl_site, name=CRAWL_SITE_TOOL, description=CRAWL_SITE_DESCRIPTION, args_schema=CrawlSiteArgs),
        *build_audit_tools(desk.crawl, report_mode=ReportMode.template, on_submit_report=submit, refuse=refuse),
    ]
    return {tool.name: tool for tool in tools}, report_rules()


__all__ = [
    "AUDIT_WEB_TOOLS",
    "CRAWL_SITE_TOOL",
    "SiteAudit",
    "audit_desk",
    "build_audit_skill_lc",
    "restore_audit",
]
