"""Audit synthesis on the LangChain 1.x agent stack (V1, the only engine).

On the ``create_agent`` rung, built through ``build_session_agent``
(``agents/core/deep_session.py``) and driven by the shared ``DeepSession``: the
audit is a tool loop with no planning, sub-agents or scratch space to spend.

What is reused rather than reimplemented — the reason this file is short:

* ``agents/core/lc.py`` — the LangChain adapter: ``resolve_chat_model`` (model
  transport) and ``stream_agent`` (the stream → ``AgentEvent`` translation, built
  on the framework-neutral ``<duct_artifact>`` parser). Both lived here until
  insights became the second V1 runner that needed them.
* ``agents/core/session.py::bridge_ask_user_question`` — already engine-agnostic:
  it emits QUESTIONS_REQUIRED and awaits an asyncio.Future resolved by the
  messages route. A LangChain tool can await that directly, so mid-run questions
  need **no** new plumbing and the SSE contract is unchanged.
* ``agents/core/events.py::AgentEvent`` — the frontend contract, shared by every
  runner, so the UI cannot tell which runner served a run.
* ``agents/audit/v1/tools.py`` — the crawl and report tools.

Why the ask-user bridge instead of LangGraph ``interrupt()``: the bridge keeps a
live coroutine and needs no checkpointer, and keeps the messages route
untouched. ``interrupt()`` is the upgrade path when
a run must survive a process restart or move between instances — the primitives
are already proven in ``tests/test_deepagents_harness.py``.
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Awaitable
from typing import Any, Callable
from uuid import UUID

from agents.audit.schema import CrawlResult
from agents.audit.evidence import hold_to_crawl
from agents.audit.scoring import calibrate
from agents.audit.v1.tools import build_audit_tools
from agents.core.artifact_tools import build_artifact_tools_lc
from agents.core.events import AgentEvent, run_context
from agents.registry import AgentType
from agents.core.connector_tools import build_connector_tools_lc
from agents.core.activity import activity_hooks, announce_context
from agents.core.deep_session import (
    DeepSession,
    RunLimits,
    build_session_agent,
    fallback_chain,
    recorder_tool_hooks,
)
from agents.core.dials import NextRun, Rebuilt, moving
from agents.core.lc import billed, build_ask_user_tool, resolve_chat_model
from agents.core.mcp_tools import build_mcp_tools_lc
from agents.core.memory_tools import build_memory_tools_lc
from agents.core.web_tools import build_web_tools_lc
from agents.core.quota import credential_identity
from agents.core.session import BaseAgentSession, make_future_pause
from agents.tools.execution_tools import build_execution_tools_lc
from agents.models import ModelName, Provider
from service.crawl.fetcher import SiteUnreachableError

logger = logging.getLogger(__name__)


def _record_version(session: Any, report: Any, version_id: int) -> None:
    """Keep the session's version list in step with what was published.

    The next version's number is read off this list, so a session that never
    records one numbers every revision 1 — invisible until V1 could revise a
    report at all, which it now can. It is also what the route rehydrates on
    resume and what the UI's version picker reads.
    """
    if session is None:
        return
    from agents.audit.schema import VersionedReport

    session.report_versions.append(VersionedReport(
        version_id=version_id,
        label=report.update_label,
        report=report,
        created_at=report.generated_at,
    ))

# Prune old tool results once the conversation passes this many TOKENS — the
# unit ClearToolUsesEdit counts in. It was 40, read as a count of tool calls,
# which would have meant "always": from the first call on, only the 12 newest
# results surviving, an in-depth audit (six Search Console / GA4 reads, then
# nine categories and a finish) quoting "[cleared]" in its summary, and every
# call rewriting the prompt early and missing the provider cache. It never
# fired only because the audit's graph mounted no middleware at all until
# build_session_agent; neither value applied before that.
#
# An opening in-depth audit stays under this, so nothing it read is cleared
# while it writes the report. Long follow-up chats, where every FetchPages adds
# up to ~12k tokens, are what it catches. Below insights' 120k for that reason,
# and it must stay under deepagents' summarization floor — RunLimits refuses
# otherwise.
TOOL_RESULT_PRUNE_TRIGGER = 100_000

# One audit is a long single turn (nine categories, a tool call each) followed
# by short chat turns. The recursion ceiling derives from the model-call guard
# rather than being picked by hand — see RunLimits.
LIMITS = RunLimits(
    model_calls_per_run=40,
    model_calls_per_thread=200,
    tool_calls_per_run=60,
    tool_calls_per_thread=300,
    tool_result_prune_trigger=TOOL_RESULT_PRUNE_TRIGGER,
    tool_results_kept=12,
)

# Connector knowledge packs in the system prompt. Static per configuration,
# never per request, because the system prompt is the cached prefix. Search
# Console is the audit's own source; Ads, GA4 and GTM join when the execution
# tools mount, since those are the accounts it can propose changes to and each
# pack holds the platform facts a proposal must not get wrong.
AUDIT_KNOWLEDGE_PACKS: tuple[str, ...] = ("gsc",)
EXECUTION_KNOWLEDGE_PACKS: tuple[str, ...] = ("google_ads", "ga4", "gtm")


def system_prompt_for(report_mode: str, template_id: str, *, with_data: bool, execution: bool, connected_tools: bool = False,
) -> str:
    """The audit's system prompt for one configuration of its tools.

    ``execution`` must match whether ``build_execution_tools_lc`` mounted
    anything (it does for a membership-checked project with a user), or the
    prompt carries packs for tools that are not there. ``connected_tools`` the
    same for the person's MCP tools.
    """
    from agents.audit.prompts import build_unified_system_prompt

    packs = AUDIT_KNOWLEDGE_PACKS + (EXECUTION_KNOWLEDGE_PACKS if execution else ())
    return build_unified_system_prompt(
        report_mode=report_mode, template_id=template_id,
        knowledge_packs=packs, with_data=with_data, connected_tools=connected_tools,
    )


def _host(url: str) -> str:
    from urllib.parse import urlparse

    return urlparse(url or "").netloc.lower().removeprefix("www.")


def own_site_redirect(root_url: str) -> Callable[[str], str | None]:
    """WebFetch's answer for a page of the audited site: use FetchPages, which
    returns the SEO signals (status, canonical, headings, schema) that a
    readable-text fetch strips."""
    site = _host(root_url)

    def redirect(url: str) -> str | None:
        if site and _host(url) == site:
            return (
                f"Use FetchPages(['{url}']) instead of WebFetch for pages on the audited "
                "site: it returns structured SEO signals and the full body text."
            )
        return None

    return redirect


def _stored_crawl_summary(session: Any) -> Any:
    """The crawl strip of the newest stored version that has one. A resumed
    chat runs on a crawl stub with no pages, so a revision carries it forward
    rather than publishing a report without it."""
    for version in reversed(getattr(session, "report_versions", None) or []):
        data = getattr(version.report, "structured_data", None)
        if data is not None and data.crawl_summary is not None:
            return data.crawl_summary
    return None


def report_publisher(
    session: Any,
    crawl_result: CrawlResult,
    *,
    report_mode: str,
    template_id: str,
    emit: Callable,
    on_report: Callable[[Any], None] | None = None,
) -> tuple[Callable, Callable]:
    """The two ways a report arrives (the report tools, and an inline
    ``<duct_artifact>`` in freehand mode), validated and published as the next
    numbered version. One copy for the opening run and a resumed chat, which
    each had their own and drifted, and for the canvas agent running the audit
    as a skill (``agents/audit/v1/canvas.py``): there ``session`` is the
    audit's desk on that chat and ``emit`` stores the version.

    A validation failure is returned to the model, not raised, so a malformed
    report is retried rather than fatal.
    """
    from datetime import datetime, timezone

    from agents.audit.events import AuditEvent
    from agents.audit.schema import AuditReport, StructuredAuditData

    async def submit(args: dict) -> dict:
        try:
            structured = StructuredAuditData.model_validate(args)
        except Exception as exc:  # noqa: BLE001 — reported back to the model
            return {
                "status": "validation_error",
                "message": f"Report validation failed — fix these issues and resubmit: {exc}",
            }
        # Nothing the crawl contradicts is published, whichever tool sent it.
        taken_out = hold_to_crawl(structured.categories, crawl_result)
        structured.top_priorities = [p for p in structured.top_priorities if p.finding_id not in taken_out]
        # Scores, counts and crawl figures follow from the findings and the
        # crawl, never from the model's own tally (agents/audit/scoring.py).
        calibrate(structured, crawl_result)
        if structured.crawl_summary is None:
            structured.crawl_summary = _stored_crawl_summary(session)
        version_id = len(getattr(session, "report_versions", []) or []) + 1
        label = "Initial audit" if version_id == 1 else f"Update {version_id}"
        report = AuditReport(
            url=crawl_result.plan.root_url,
            generated_at=datetime.now(timezone.utc).isoformat(timespec="seconds"),
            update_label=label,
            executive_summary=" · ".join(structured.key_signals) if structured.key_signals else "",
            report_mode=report_mode,
            template_id=template_id,
            structured_data=structured,
        )
        if on_report is not None:
            on_report(report)
        _record_version(session, report, version_id)
        # The label rides on the event: the version pill reads it, and the
        # artifact store names the stored version from it ("Version N" without).
        await emit({
            "event": AuditEvent.ARTIFACT_VERSION,
            "version_id": version_id,
            "label": label,
            "payload": report.model_dump(),
        })
        published: dict = {"status": "received", "version_id": version_id}
        if taken_out:
            logger.info("audit-v1: taken out before publishing, the crawl says otherwise: %s", taken_out)
            published["taken_out"] = taken_out
            published["then"] = "Those findings are not in the published report: the crawl shows otherwise. Do not repeat them in chat."
        return published

    async def on_artifact_close(raw: str, turn_text: str) -> None:
        """Freehand mode delivers the report inline rather than via tools."""
        import json as _json
        try:
            await submit(_json.loads(raw))
        except Exception:  # noqa: BLE001 — a malformed inline payload is not fatal
            logger.warning("audit-v1: could not parse inline <duct_artifact> payload", exc_info=True)

    return submit, on_artifact_close


def mounts_connected_data(project_id: Any, *, crawl_depth: str) -> bool:
    """Whether a first audit run reads Search Console and GA4.

    In-depth project audits only. The quick audit (a light crawl) is a crawl
    because its whole point is speed, and a run with no project has no
    connections to resolve.
    """
    from agents.audit.schema import CrawlDepth

    return project_id is not None and crawl_depth != CrawlDepth.LIGHT


def connected_tools(
    session: BaseAgentSession | None, session_id: str, emit: Callable | None, *, user_id: UUID | None, with_data: bool,
) -> list:
    """The tools this person connected over MCP, as insights and Content have
    them: an SEO suite's volumes and links are what a crawl cannot see.

    On the runs that read connected data and no others, so never on the quick
    audit or an audit with no project. A call that needs a yes
    waits on the session's own pause, which is how every card in an audit
    waits. Built before the prompt, which says they are there only when they are.
    """
    if not with_data or user_id is None or session is None or emit is None:
        return []
    return build_mcp_tools_lc(
        user_id, pause=make_future_pause(session, session_id, emit, log_prefix="audit-v1"), log_prefix="audit-v1",
    )


def build_audit_agent(
    *,
    crawl_result: CrawlResult,
    llm: Any,
    system_prompt: str,
    session: BaseAgentSession | None = None,
    session_id: str = "",
    emit: Callable | None = None,
    report_mode: str = "template",
    on_submit_report: Callable | None = None,
    on_category_added: Callable | None = None,
    project_id=None,          # UUID | None — mounts the memory tools when set
    user_id=None,             # UUID | None — attribution for memory writes
    conversation_id=None,     # UUID | None — provenance for memory writes
    on_memory: Callable | None = None,      # async (entry: dict) -> None
    on_artifact: Callable | None = None,    # async (card: dict) -> None
    on_change_set: Callable | None = None,  # async (change_set: dict) -> None
    remember: bool = True,    # False = a session the user asked not to be remembered
    with_data: bool = False,  # True = in-depth project audit: FetchData + connector notes
    connected: list | None = None,  # connected_tools(...): the person's own tools, over MCP
    fallbacks: list[Any] | None = None,  # deep_session.fallback_chain, or none for a test's fake
    identity: str = "",       # quota.credential_identity of the key, for a final 429
    provider: Provider | None = None,
    model: ModelName | str | None = None,  # picks the provider's built-in search, if any
    gemini_api_key: str = "",  # backs Duct's own WebSearch where there is no built-in
):
    """Assemble the audit agent: crawl/report tools plus optional mid-run questions."""
    tools = build_audit_tools(
        crawl_result,
        report_mode=report_mode,
        on_submit_report=on_submit_report,
        on_category_added=on_category_added,
    )
    # The open web, for what the crawl cannot answer: a competitor's page, a
    # SERP, a source the user names. The same tools and search choice as the
    # research pass (agents/core/web_tools.py). The audited site's own pages
    # go to FetchPages instead, which keeps their SEO signals.
    tools += build_web_tools_lc(
        provider, model, gemini_api_key,
        fetch_redirect=own_site_redirect(crawl_result.plan.root_url),
    )
    # project_id arrives already membership-checked (routes/agents.py stamps it
    # on the session only after verifying the caller belongs to the project).
    # An unremembered session gets no memory tools: the agent cannot write what
    # it cannot reach.
    if remember:
        tools += build_memory_tools_lc(
            project_id,
            user_id=user_id,
            conversation_id=conversation_id,
            agent_type="audit_seo",
            on_memory=on_memory,
        )
    # The project library and the staged-execution tools: both no-op without a
    # membership-checked project, so an ephemeral run mounts
    # neither and the same call is safe on every path.
    tools += build_artifact_tools_lc(
        project_id,
        user_id=user_id,
        conversation_id=conversation_id,
        agent_type="audit_seo",
        on_artifact=on_artifact,
    )
    tools += build_execution_tools_lc(
        user_id=user_id,
        project_id=project_id,
        conversation_id=conversation_id,
        agent_type="audit_seo",
        on_change_set=on_change_set,
        log_prefix="audit-v1",
    )
    if session is not None and emit is not None:
        tools.append(build_ask_user_tool(session, session_id, emit))
    # The same ListDataSources / RequestConnection the insights agent has, so
    # the audit can ask for Search Console at the one moment the request has
    # a reason attached — a finding it could verify with real clicks. A run
    # with no membership-checked project gets the read-only tool or nothing;
    # the binder already makes that call.
    tools += build_connector_tools_lc(
        project_id,
        user_id=user_id,
        session=session,
        session_id=session_id,
        emit=emit,
        log_prefix="audit-v1",
    )

    # The insights agent's data tools, so findings can be ranked by real clicks
    # and impressions instead of by crawl signals alone. Off for the quick
    # audit, which exists to be fast, and meaningless without a project to
    # resolve connections from.
    if with_data and project_id is not None and user_id is not None:
        from agents.insights.data_tools import build_data_tools_lc

        tools += build_data_tools_lc(project_id, user_id=user_id, log_prefix="audit-v1")

    tools += connected or []

    # The shared assembly, so LIMITS are enforced rather than declared and the
    # prefix is cached. Checkpointed there: without a saver the graph has no
    # memory between turns, so follow-up chat would re-ask the model to audit
    # a site it just audited, and a resumed conversation would start blank
    # beside its own transcript.
    return build_session_agent(
        llm=llm,
        tools=tools,
        system_prompt=system_prompt,
        limits=LIMITS,
        session=session,
        fallbacks=fallbacks,
        identity=identity,
        provider=provider,
        model=model if provider is not None else None,
    )


def _mounts_execution(wiring: dict) -> bool:
    """Whether build_execution_tools_lc mounts anything for this wiring: it
    needs both a membership-checked project and a user."""
    return wiring["project_id"] is not None and wiring["user_id"] is not None


# ---------------------------------------------------------------------------
# Pipeline runner — drop-in for ClaudeAuditRunner
# ---------------------------------------------------------------------------

class LangChainAuditRunner:
    """Full SEO audit pipeline on the LangChain stack (V1 engine).

    Mirrors ``ClaudeAuditRunner.run_pipeline``'s signature so ``routes/audit.py``
    selects an engine and changes nothing else. V3 remains the default.

    Engine-neutral pieces are imported from the V3 module rather than copied:
    ``run_crawl`` is plain HTTP crawling and ``create_audit_session`` /
    ``get_session`` are the shared registry. Only synthesis differs.
    """

    def __init__(
        self,
        api_key: str,
        provider: Provider = Provider.ANTHROPIC,
        model: ModelName = ModelName.CLAUDE_SONNET,
        temperature: float = 1.0,
        gemini_api_key: str = "",
        thinking: str = "",
    ) -> None:
        self.provider = provider
        self.model = model
        self._api_key = api_key
        self._temperature = temperature
        # A Duct level ("quick" … "exhaustive"), or "" for the provider's own
        # default (agents/thinking.py). The request decides it
        # (AuditRequest.thinking_level); every model of the run carries it,
        # the fallback's included, so a fallen-back audit thinks as hard.
        self.thinking = thinking
        # Backs Duct's own WebSearch when the run's provider has no usable
        # built-in one; without it the research pass degrades to local signals.
        self._gemini_api_key = gemini_api_key

    def _resilience(self, *, cache_key: str = "") -> dict:
        """What the shared middleware needs from this run's credential.

        The same one-step fallback and quota attribution insights and content
        get, so a provider outage nine categories into an audit falls back
        instead of ending the report, and a final 429 cools this key down for
        the next run rather than every customer's. ``cache_key`` is the one
        the primary model carries, so the fallback stays on the same prefix.
        The model and the search key also pick which web search the agent
        mounts (agents/core/web_tools.py).
        """
        return {
            "fallbacks": fallback_chain(
                self.provider, self.model, self._api_key, self._temperature,
                thinking=self.thinking, cache_key=cache_key,
            ),
            "identity": credential_identity(self._api_key),
            "provider": self.provider,
            "model": self.model,
            "gemini_api_key": self._gemini_api_key,
        }

    async def run_pipeline(
        self,
        session_id: str,
        url: str,
        business_context: Any,
        emit: Callable,
        max_blog_posts: int = 5,
        crawl_depth: str = "deep",
        chat_idle_timeout: float = 1800.0,
        user_preferences: Any = None,
        report_mode: str = "freehand",
        template_id: str = "seo_v1",
        extra_context: str | Awaitable[str] = "",
        crawl_id: str | None = None,
        draft_project: bool = False,
        document_ids: list[str] | None = None,
    ) -> Any:
        """Crawl, research, write the report, then stay for questions.

        ``extra_context`` (the project's memory) may be handed over while it is
        still being read: it is needed only when the opening turn is written,
        and the crawl before that takes longer.
        """
        # Imported lazily only to keep the module import graph shallow; nothing
        # here pulls in another engine.
        from agents.audit.events import AuditEvent as _E, AuditStep, STEP_LABELS, StepStatus
        from agents.audit.prompts import build_audit_user_prompt, recovery_nudge
        from agents.audit.schema import CrawlDepth
        from agents.audit.crawl import crawl_step_payload, run_crawl, sitemap_step_payload
        from agents.audit.scoring import CATEGORY_WEIGHTS
        from agents.core.session import get_session

        session = get_session(session_id)
        if session:
            session.report_mode = report_mode
            session.template_id = template_id

        await emit({
            "event": _E.STEP_STARTED,
            "step_id": AuditStep.FETCH_SITEMAP,
            "label": STEP_LABELS[AuditStep.FETCH_SITEMAP],
            "status": "running",
        })
        # Onboarding crawls while the user is still connecting a provider
        # (agents/audit/prefetch.py). A live prefetch skips the fetch here; the
        # step still opens and closes so the ladder in the UI reads the same.
        from agents.audit.prefetch import take_crawl

        owner_id = str(getattr(session, "user_id", "") or "") or None
        crawl_result = await take_crawl(crawl_id, owner_id=owner_id) if crawl_id else None
        try:
            if crawl_result is None:
                crawl_result = await run_crawl(
                    url,
                    max_blog_posts=max_blog_posts,
                    light=(crawl_depth == CrawlDepth.LIGHT),
                    emit=emit,
                )
        except SiteUnreachableError as exc:
            # The step closes as an error so the UI stops spinning; the route
            # turns the raise into PIPELINE_FAILED with this message.
            await emit({
                "event": _E.STEP_FINISHED,
                "step_id": AuditStep.FETCH_SITEMAP,
                "label": STEP_LABELS[AuditStep.FETCH_SITEMAP],
                "status": StepStatus.ERROR,
                "error": str(exc),
            })
            raise
        await emit({
            "event": _E.STEP_FINISHED,
            "step_id": AuditStep.FETCH_SITEMAP,
            "label": STEP_LABELS[AuditStep.FETCH_SITEMAP],
            "status": "success",
            "payload": sitemap_step_payload(crawl_result),
        })
        # The pages are fetched inside run_crawl, so this step opens and closes
        # at once: it exists for its panel, one row of signals per page.
        for event in (_E.STEP_STARTED, _E.STEP_FINISHED):
            await emit({
                "event": event,
                "step_id": AuditStep.CRAWL_PAGES,
                "label": STEP_LABELS[AuditStep.CRAWL_PAGES],
                "status": StepStatus.RUNNING if event == _E.STEP_STARTED else StepStatus.SUCCESS,
                **({"payload": crawl_step_payload(crawl_result)} if event == _E.STEP_FINISHED else {}),
            })

        if draft_project:
            # Layer 1 of the project draft: what the crawl says with no model
            # in the loop. Emitted now so the app has a project before
            # synthesis, and seeded into the business context so the research
            # pass has a name to look for when the user typed none.
            from agents.audit.draft import crawl_draft, seed_business_context

            await emit({"event": _E.PROJECT_DRAFT, **crawl_draft(crawl_result)})
            business_context = seed_business_context(business_context, crawl_result)

        # Research the competitive landscape before synthesis. Skipped when
        # there is no business context at all, which leaves the pass nothing
        # to look for — unless
        # the run is drafting a project, which is exactly the case with no
        # context yet and the one that needs the competitors most.
        # One model for the whole run: synthesis and the research pass share it,
        # so a test's fake reaches both and production builds one client.
        # Keyed on the thread so OpenAI serves every call of the loop from
        # the machine that holds its prefix (see resolve_chat_model).
        llm = resolve_chat_model(
            self.provider, self.model, self._api_key, self._temperature,
            thinking=self.thinking, cache_key=session_id,
        )

        # The files the user added beside the site. Read before research so
        # the competitors a deck names are the ones the research looks up.
        from agents.audit.documents import take_documents

        documents = take_documents(document_ids, owner_id=owner_id) if document_ids else []
        if documents:
            from agents.audit.draft import document_draft, seed_business_context_from_documents

            await emit({
                "event": _E.STEP_STARTED,
                "step_id": AuditStep.READ_DOCUMENTS,
                "label": STEP_LABELS[AuditStep.READ_DOCUMENTS],
                "status": StepStatus.RUNNING,
            })
            with billed(emit):
                from_documents = await document_draft(llm, documents)
            if from_documents and draft_project:
                await emit({"event": _E.PROJECT_DRAFT, **from_documents})
            business_context = seed_business_context_from_documents(business_context, from_documents)
            await emit({
                "event": _E.STEP_FINISHED,
                "step_id": AuditStep.READ_DOCUMENTS,
                "label": STEP_LABELS[AuditStep.READ_DOCUMENTS],
                # A call that read nothing usable is not a failed audit; the
                # step closes either way and the draft is the site's alone.
                "status": StepStatus.SUCCESS,
                "payload": {"documents": len(documents), "drafted": bool(from_documents)},
            })

        research_context = None
        wants_research = draft_project or bool(
            business_context.competitors
            or business_context.industry
            or business_context.business_description
            or business_context.business_name
        )
        if wants_research:
            from agents.audit.enrichment import enrich_context

            await emit({
                "event": _E.STEP_STARTED,
                "step_id": AuditStep.ENRICHING,
                "label": STEP_LABELS[AuditStep.ENRICHING],
                "status": StepStatus.RUNNING,
            })
            with billed(emit):
                research_context = await enrich_context(
                    root_url=url,
                    business_context=business_context,
                    crawl_result=crawl_result,
                    api_key=self._api_key,
                    provider=self.provider,
                    model=self.model,
                    llm=llm,
                    gemini_api_key=self._gemini_api_key,
                )
            await emit({
                "event": _E.STEP_FINISHED,
                "step_id": AuditStep.ENRICHING,
                "label": STEP_LABELS[AuditStep.ENRICHING],
                "status": StepStatus.SUCCESS,
                "payload": {
                    "competitors": [
                        {
                            "domain":          c.domain,
                            "positioning":     c.positioning,
                            "content_pillars": c.content_pillars,
                            "differentiators": c.differentiators,
                        }
                        for c in research_context.competitors
                    ],
                    "content_gaps":     research_context.content_gaps,
                    "enrichment_notes": research_context.enrichment_notes,
                    # Why it found nothing, when it found nothing. On the chip
                    # and in the log; never in the prompt.
                    "degraded_reason":  research_context.degraded_reason,
                },
            })

        if draft_project:
            # Layer 2: classified into the option lists on the run's own
            # model, competitors from the pass above. Best-effort — a draft
            # that fails is a form the user fills later, never a failed audit.
            from agents.audit.draft import infer_project_draft

            with billed(emit):
                inferred = await infer_project_draft(llm, crawl_result, research_context)
            if inferred:
                await emit({"event": _E.PROJECT_DRAFT, **inferred})

        report_holder: dict[str, Any] = {"report": None}
        _on_submit, _on_artifact_close = report_publisher(
            session, crawl_result,
            report_mode=report_mode, template_id=template_id, emit=emit,
            on_report=lambda report: report_holder.__setitem__("report", report),
        )

        async def _on_category_added(count: int, category: dict) -> None:
            # "N/9 categories" on the synthesis row while the report is built,
            # instead of a clock alone (app/src/components/audit/AuditReport.jsx).
            await emit({
                "event": _E.STEP_STARTED,
                "step_id": AuditStep.SYNTHESIZE_AUDIT,
                "label": STEP_LABELS[AuditStep.SYNTHESIZE_AUDIT],
                "status": StepStatus.RUNNING,
                "payload": {
                    "categories_done": count,
                    "categories_total": len(CATEGORY_WEIGHTS),
                    "last_category": category.get("label") or category.get("id"),
                },
            })

        wiring = self._project_wiring(session, emit)
        with_data = mounts_connected_data(
            wiring["project_id"], crawl_depth=crawl_depth,
        )
        connected = await asyncio.to_thread(
            connected_tools, session, session_id, emit, user_id=wiring["user_id"], with_data=with_data,
        )
        system_prompt = system_prompt_for(
            report_mode, template_id, with_data=with_data, execution=_mounts_execution(wiring),
            connected_tools=bool(connected),
        )

        def _build(chat_model: Any) -> Any:
            return build_audit_agent(
                crawl_result=crawl_result,
                llm=chat_model,
                system_prompt=system_prompt,
                session=session,
                session_id=session_id,
                emit=emit,
                report_mode=report_mode,
                on_submit_report=_on_submit,
                on_category_added=_on_category_added,
                with_data=with_data,
                connected=connected,
                **wiring,
                **self._resilience(cache_key=session_id),
            )

        agent = _build(llm)

        await emit({
            "event": _E.STEP_STARTED,
            "step_id": AuditStep.SYNTHESIZE_AUDIT,
            "label": STEP_LABELS[AuditStep.SYNTHESIZE_AUDIT],
            "status": "running",
        })

        # Whether the model reasoned during synthesis, for the finished row's
        # "reasoned" mark. Read off the stream the loop emits, not asked of
        # the provider: a model with no dial reasons or does not.
        reasoned = False

        async def _emit_noting_thinking(event: dict) -> None:
            nonlocal reasoned
            if event.get("event") == AgentEvent.THINKING_CHUNK:
                reasoned = True
            await emit(event)

        nudged = False

        async def _nudge_if_no_report(pauses: list[dict]) -> list[dict]:
            """One recovery message when the opening turn ends without a
            report: on a large crawl the model can spend the turn analysing and
            stop before publishing. Never on a parked turn, never twice."""
            nonlocal nudged
            if pauses or nudged or report_holder["report"] is not None:
                return pauses
            nudged = True
            logger.warning("audit-v1: turn ended with no report for session %s — one recovery nudge", session_id)
            return await loop.turn(recovery_nudge(report_mode))

        loop = self._session_loop(
            agent, llm, session, _emit_noting_thinking, session_id,
            on_artifact_close=_on_artifact_close,
            # PIPELINE_FINISHED is the route's to emit once it has the report in
            # hand; DeepSession would otherwise send it as soon as synthesis
            # ends, and the UI would leave "working" before the report exists.
            announce_finish=False,
            after_turn=_nudge_if_no_report,
            rebuild=self._rebuilder(_build, system_prompt, session_id),
        )
        # The profile, resolved server-side. Until this call passed it, the
        # whole operator block was unreachable in v1: the runner took
        # `user_preferences` and never handed it to the prompt, so role, style
        # and depth reached the model in no run at all.
        from agents.preferences import UserPreferences
        from service.profile import resolve as resolve_profile

        # Off the event loop: it reads the database, and every other session's
        # stream waits behind it otherwise.
        profile = await asyncio.to_thread(
            resolve_profile, UUID(owner_id) if owner_id else None, user_preferences
        )
        if not isinstance(extra_context, str):
            extra_context = await extra_context
        # The saved row wins over whatever this browser happens to be holding.
        # `resolve` already falls back to the request payload when there is no
        # row, so overwriting is safe in both directions.
        prefs = (user_preferences or UserPreferences()).model_copy(
            update={
                "role": profile.role,
                "communication_style": profile.communication_style,
                "report_depth": profile.report_depth,
            }
        )
        # The whole profile, not three fields off it. Passing the parts is how
        # `display_name` went missing: it was never one of the parts anyone
        # remembered to pass.
        opening = build_audit_user_prompt(
            crawl_result,
            business_context,
            prefs,
            research_context=research_context,
            extra_context=extra_context,
            profile=profile,
        )
        # The CONTEXT row a review replays against, and the reader's notice
        # that the turn was enriched — the same call insights and content
        # make, so an audit thread is no longer the one that cannot be audited.
        await announce_context(
            getattr(session, "recorder", None),
            emit,
            run_context(
                agent_type=str(AgentType.SEO_AUDIT),
                provider=self.provider,
                model=self.model,
                thinking=self.thinking,
                api_key=self._api_key,
                system_prompt=system_prompt,
                turn=opening,
                resume=False,
                blocks={
                    "business_context": business_context,
                    "research_context": research_context,
                    "memory": extra_context,
                    "profile": profile,
                    "crawl_pages": len(getattr(crawl_result, "pages", None) or []),
                },
            ),
        )
        await loop.turn(opening)

        await emit({
            "event": _E.STEP_FINISHED,
            "step_id": AuditStep.SYNTHESIZE_AUDIT,
            "label": STEP_LABELS[AuditStep.SYNTHESIZE_AUDIT],
            "status": "success",
            "payload": {"reasoned": reasoned},
        })
        # Synthesis is over; the session stays open for follow-up questions on
        # the same thread until the user goes quiet. Without this the audit
        # answered once and every later message hit a closed session.
        if report_holder["report"] is not None:
            await emit({"event": _E.PIPELINE_FINISHED, "status": StepStatus.SUCCESS})
            await loop.chat_loop(chat_idle_timeout)
        return report_holder["report"]

    def _rebuilder(self, build: Callable[[Any], Any], system_prompt: str, session_id: str) -> Callable:
        """This audit's agent on another model, for a person who moved the
        composer's dials. ``build`` is the run's own assembly, so the report
        tools, the crawl and the connected data are the ones the chat has."""

        async def _rebuild(following: NextRun) -> Rebuilt:
            with moving(self):
                run = following.run
                self.provider, self.model, self._api_key = run.provider, run.model, run.api_key
                self.thinking = following.dials.thinking
                llm = resolve_chat_model(
                    self.provider, self.model, self._api_key, self._temperature,
                    thinking=self.thinking, cache_key=session_id,
                )
                return Rebuilt(
                    agent=build(llm), provider=self.provider, model=self.model, summariser=llm,
                    system_prompt=system_prompt, thinking=self.thinking, api_key=self._api_key,
                )

        return _rebuild

    def _session_loop(
        self,
        agent: Any,
        llm: Any,
        session: Any,
        emit: Callable,
        session_id: str,
        *,
        on_artifact_close: Callable,
        announce_finish: bool,
        after_turn: Callable | None = None,
        rebuild: Callable | None = None,
    ) -> DeepSession:
        """The audit's window onto its durable thread.

        Everything multi-turn — the chat loop, a resumed thread's parked
        question, one emergency compaction when the request outgrows the
        window — is DeepSession's, shared with content and insights. The audit
        used to have none of it: its runner streamed one turn and returned.
        """
        # The same tool hooks as the other two runners, and for the same two
        # reasons: the recorder writes the transcript's forensics, and
        # `activity_hooks` turns an allowlisted call into the card the chat
        # shows. The audit passed neither, so a page it read or a search it
        # ran left no trace in the thread and none on screen.
        on_tool_use, on_tool_result = activity_hooks(
            emit, *recorder_tool_hooks(getattr(session, "recorder", None))
        )
        # The thread is the conversation, as for insights and content: a
        # session id is minted per open, so keyed on it every resume started
        # an empty checkpoint beside its own transcript, and a turn cut by a
        # redeploy could not be continued. The session id is only the key
        # for a run with nothing persisted (a local-only project).
        loop = DeepSession(
            agent,
            session=session,
            emit=emit,
            thread_id=str(getattr(session, "conversation_id", None) or session_id),
            limits=LIMITS,
            provider=self.provider,
            model=self.model,
            log_prefix="audit-v1",
            summariser=llm,
            on_artifact_close=on_artifact_close,
            on_tool_use=on_tool_use,
            on_tool_result=on_tool_result,
            after_turn=after_turn,
            rebuild=rebuild,
        )
        loop.opened = not announce_finish
        return loop

    def _project_wiring(self, session: Any, emit: Callable) -> dict:
        """Project-scoped tool wiring, read off the session.

        routes/agents.py stamps artifact_project_id only after verifying
        membership, so its presence *is* the authorisation: no project means an
        ephemeral run, and every binder below returns nothing.
        """
        project_id = getattr(session, "artifact_project_id", None)
        remember = project_id is not None and not getattr(session, "memory_off", False)

        async def on_memory(entry: dict) -> None:
            # The quiet "Remembered: …" line under the turn, with undo.
            await emit({"event": AgentEvent.MEMORY_WRITTEN, "memory": entry})

        async def on_artifact(card: dict) -> None:
            # A compact chip in chat that opens the artifact viewer.
            await emit({"event": AgentEvent.ARTIFACT_UPDATED, "artifact": card})

        async def on_change_set(card: dict) -> None:
            # Change-set card in chat; the UI upserts by change_set_id.
            await emit({"event": AgentEvent.EXECUTION_PROPOSED, "change_set": card})

        return {
            "project_id": project_id,
            "user_id": getattr(session, "user_id", None),
            "conversation_id": getattr(session, "conversation_id", None),
            "remember": remember,
            "on_memory": on_memory,
            "on_artifact": on_artifact,
            "on_change_set": on_change_set,
        }

    async def run_resume(
        self,
        session_id: str,
        url: str,
        emit: Callable,
        chat_idle_timeout: float = 1800.0,
        user_preferences: Any = None,
        report_mode: str = "freehand",
        template_id: str = "seo_v1",
    ) -> None:
        """Continue a persisted audit conversation — chat only, no re-crawl.

        The caller (routes/agents.py) rehydrates the report versions from the
        artifact store and sets the resume primer before calling. The crawl
        stub carries only root_url, which is all FetchPages' same-origin check
        and the working-report context need.
        """
        from agents.audit.crawl import run_crawl  # noqa: F401 — kept symmetric with run_pipeline
        from agents.audit.events import AuditEvent as _E, StepStatus
        from agents.audit.schema import CrawlPlan
        from agents.core.session import get_session

        session = get_session(session_id)
        if session:
            session.report_mode = report_mode
            session.template_id = template_id
        crawl_result = CrawlResult(plan=CrawlPlan(root_url=url))
        # A revision published during chat is a new numbered version.
        _on_submit, _on_artifact_close = report_publisher(
            session, crawl_result,
            report_mode=report_mode, template_id=template_id, emit=emit,
        )

        # Keyed on the thread so OpenAI serves every call of the loop from
        # the machine that holds its prefix (see resolve_chat_model).
        llm = resolve_chat_model(
            self.provider, self.model, self._api_key, self._temperature,
            thinking=self.thinking, cache_key=session_id,
        )
        wiring = self._project_wiring(session, emit)
        # A resumed thread is a project conversation in the app, so follow-up
        # questions can reach the data whichever depth the first run was.
        with_data = wiring["project_id"] is not None
        connected = await asyncio.to_thread(
            connected_tools, session, session_id, emit, user_id=wiring["user_id"], with_data=with_data,
        )
        system_prompt = system_prompt_for(
            report_mode, template_id, with_data=with_data, execution=_mounts_execution(wiring),
            connected_tools=bool(connected),
        )

        def _build(chat_model: Any) -> Any:
            return build_audit_agent(
                crawl_result=crawl_result,
                llm=chat_model,
                system_prompt=system_prompt,
                session=session,
                session_id=session_id,
                emit=emit,
                report_mode=report_mode,
                on_submit_report=_on_submit,
                with_data=with_data,
                connected=connected,
                **wiring,
                **self._resilience(cache_key=session_id),
            )

        agent = _build(llm)
        loop = self._session_loop(
            agent, llm, session, emit, session_id,
            on_artifact_close=_on_artifact_close,
            announce_finish=True,
            rebuild=self._rebuilder(_build, system_prompt, session_id),
        )
        # A resumed thread reads its primer (the report summary and the
        # memory digest the route composed) on its first message.
        await announce_context(
            getattr(session, "recorder", None),
            emit,
            run_context(
                agent_type=str(AgentType.SEO_AUDIT),
                provider=self.provider,
                model=self.model,
                thinking=self.thinking,
                api_key=self._api_key,
                system_prompt=system_prompt,
                turn="",
                resume=True,
                blocks={"resume_primer": getattr(session, "resume_primer", "") or ""},
            ),
        )
        # The stored report first, so the reopened workspace has something to
        # show before anything else arrives; without it the app reads the
        # PIPELINE_FINISHED below as a run that produced no report. ``replay``
        # keeps the artifact store and the recorder from saving it again.
        versions = getattr(session, "report_versions", None) or []
        if versions:
            latest = versions[-1]
            await emit({
                "event": _E.ARTIFACT_VERSION,
                "version_id": latest.version_id,
                "label": latest.label,
                "payload": latest.report.model_dump(),
                "replay": True,
            })
        # resume=True: a thread parked on a question re-raises it, one cut
        # mid-run continues from its checkpoint, an idle one just waits.
        await loop.open("", resume=True)
        await emit({"event": _E.PIPELINE_FINISHED, "status": StepStatus.SUCCESS})
        await loop.chat_loop(chat_idle_timeout)
