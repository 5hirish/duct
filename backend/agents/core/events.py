"""Canonical SSE event + step vocabulary, shared by every agent type.

One enum so the frontend speaks a single language across audit, content,
insights, and any future agent. An agent simply never emits events/steps it
doesn't support — there is no per-agent enum. Per-agent modules
(agents/audit/events.py, agents/content/events.py) re-export these names for
backwards compatibility.

IMPORTANT: the string values are a contract with the frontend
(app/src/lib/auditEvents.js, app/src/lib/contentEvents.js). Never change an
existing value; only add new members.

The one deliberate exception: ``report_chunk`` → ``artifact_chunk`` and
``report_updated`` → ``artifact_version``. "Report" was audit-specific
vocabulary sitting on a mechanism every agent uses — content streams plans and
post drafts through the same tag, and the artifact store versions all of them
alike. The Python names are gone outright — nothing in the tree referenced them, and
a deprecated alias nobody uses is just a second name to keep true. Only the
*frontend* still accepts both strings, which is what makes the migration:

    deploy the app first, then the backend.

An older app meeting a newer backend is the only broken pairing, and that
ordering removes it. Drop the frontend's legacy branches once both are out.
"""

from __future__ import annotations

import hashlib
from typing import Any

from enum import StrEnum


class AgentEvent(StrEnum):
    """Every ``event`` value emitted over any agent's SSE stream."""

    # Pipeline lifecycle
    PIPELINE_STARTED = "pipeline_started"
    PIPELINE_FINISHED = "pipeline_finished"
    PIPELINE_FAILED = "pipeline_failed"

    # Step lifecycle
    STEP_STARTED = "step_started"
    STEP_FINISHED = "step_finished"
    STEP_FAILED = "step_failed"

    # Human-in-the-loop. All three park the run on the same asyncio.Future and
    # resume through the same messages endpoint; they differ only in what the
    # UI must render to collect the answer — a question, a connect button, or
    # an account picker.
    QUESTIONS_REQUIRED = "questions_required"
    # The agent needs a connector the project has not connected. Payload carries
    # connector_id, label, why, and an authorize_url for OAuth connectors.
    # Answering with {"skipped": true} is a first-class outcome: the run
    # continues and says what it could not see.
    CONNECTION_REQUIRED = "connection_required"
    # The connector is connected but the project has not chosen WHICH account,
    # property or site. Payload carries the candidates.
    ACCOUNT_SELECTION_REQUIRED = "account_selection_required"
    # A tool on a connected MCP server that its server does not mark read-only.
    # Payload carries the server, the tool, the agent's reason and a preview of
    # the arguments; the answer is {"approved": true} or anything else, which
    # is a skip (agents/core/mcp_tools.py).
    TOOL_APPROVAL_REQUIRED = "tool_approval_required"
    SLIDE_RENDER_REQUESTED = "slide_render_requested"  # agent asks the browser to rasterize a slide
    OPENING_STILLS_REQUESTED = "opening_stills_requested"  # agent asks the browser for a clip's first two seconds as stills
    PIECE_LOOK_REQUESTED = "piece_look_requested"  # agent asks the app for a picture of a piece it designed (agents/artifacts/look.py)
    DEVICE_CALL = "device_call"  # agent asks the desktop app to do one thing in an attached folder (agents/core/device.py)

    # Progress / todos
    TODO_UPDATE = "todo_update"

    # Streaming model output
    AGENT_MESSAGE_CHUNK = "agent_message_chunk"
    AGENT_MESSAGE = "agent_message"
    MESSAGE_STOP = "message_stop"
    THINKING_CHUNK = "thinking_chunk"        # model extended-thinking delta
    ARTIFACT_CHUNK = "artifact_chunk"        # streaming token inside <duct_artifact>
    SYNTHESIS_CHUNK = "synthesis_chunk"      # insights synthesis stream; legacy alias on audit

    # Terminal payloads
    #
    # Two artifact events, deliberately distinct:
    #   ARTIFACT_VERSION — a new *version* of the session's primary artifact,
    #     carrying the full payload + version_id + label. The artifact store
    #     intercepts it and persists the version (service/artifact_store.py).
    #   ARTIFACT_UPDATED — a compact *card* for the chat transcript, for any
    #     artifact. No payload, no version semantics.
    ARTIFACT_VERSION = "artifact_version"    # new version of the primary artifact
    PLAN_GENERATED = "plan_generated"        # content: 30-day plan
    POST_DRAFT_UPDATED = "post_draft_updated"  # content: a post draft
    MEDIA_ADDED = "media_added"              # a picture or clip of its own, for no post (the canvas board)
    VIDEO_ADDED = "video_added"              # a video in an attached folder: one cut there, or a cut list waiting (the canvas board)
    ARTIFACT_UPDATED = "artifact_updated"    # generic artifact created/revised (card in chat)
    PROJECT_DRAFT = "project_draft"          # onboarding: fields learned about the site, each with provenance
    # Staged execution: a change-set card for the chat UI. Emitted when the
    # agent proposes a set AND when its state changes (auto-applied, rolled
    # back) — the UI upserts by change_set_id.
    EXECUTION_PROPOSED = "execution_proposed"

    # One tool call the person is allowed to watch — a connector pull, a web
    # search, an image the agent drew. Emitted twice per call (running, then
    # success/error) and upserted by ``activity_id`` in the UI. The allowlist
    # and the per-tool card fields are in ``agents/core/activity.py``; a tool
    # that is not on it never reaches the client at all.
    TOOL_ACTIVITY = "tool_activity"

    # Memory (project_memories). MEMORY_WRITTEN carries the entries a turn
    # stored — the quiet "Remembered: …" line, with undo. MEMORY_RECALLED
    # carries the ids a turn was primed with, which the UI renders as chips
    # linking back to the source.
    MEMORY_WRITTEN = "memory_written"
    MEMORY_RECALLED = "memory_recalled"

    # The model call failed and is being retried — status, not an error. The
    # payload carries attempt / max_attempts / code so the UI can say
    # "Reconnecting to the model (2/4)" in the status row and go back to
    # "Working" when the next token arrives. A failure that has run out of
    # attempts arrives as STEP_FAILED / PIPELINE_FAILED with its ``code``
    # (agents/core/errors.py).
    MODEL_RETRYING = "model_retrying"

    # One model call's token bill, emitted as each call completes: input /
    # output / cached tokens plus the model's context window, so the UI can
    # show how full the context is and what a turn cost. The UI keeps the
    # running total; a resumed thread reads its last usage from the state route.
    TOKEN_USAGE = "token_usage"
    # The harness is summarising old history to make room, and then did. The
    # summariser's own tokens never reach the transcript — the first is what
    # the status row shows instead, the second leaves a quiet note behind.
    CONTEXT_COMPACTING = "context_compacting"
    CONTEXT_COMPACTED = "context_compacted"

    # A message the user sent while a turn was running has now been handed to
    # the model — steered in at a model-call boundary, or dequeued for the next
    # turn. Carries the client_message_id the client stamped on it, so the
    # "queued" mark on that row can come off.
    USER_INPUT_CONSUMED = "user_input_consumed"

    # A turn nobody typed has begun: the person approved a card while the agent
    # was idle, or something they sent missed the last turn. The client has no
    # send of its own to mark the thread as working, so this is that mark. The
    # turn ends like any other, on its stop event.
    TURN_STARTED = "turn_started"

    # The person moved the composer's tier or thinking, and the turn about to
    # run is the first on the new choice (agents/core/dials.py). Carries what
    # PIPELINE_STARTED says about the model: provider, model, model_label, and
    # the tier fields when the pick had to step down.
    MODEL_CHANGED = "model_changed"


class EventKind(StrEnum):
    """Persisted conversation-event categories — the ``kind`` column on
    agent_events. Distinct from AgentEvent (the live SSE vocabulary): a small,
    stable set describing *what a stored turn is*, written by ConversationRecorder
    and replayed on resume.

    Kept a plain str enum — the DB column stays a free-text String, never a DB
    enum, so adding a kind needs no migration (see models/content/conversation.py).

    Contract with the frontend chat UI (served via routes/agents.py). Never
    change an existing value; only add members.
    """

    USER = "user"
    ASSISTANT = "assistant"
    THINKING = "thinking"
    QUESTION = "question"
    ANSWER = "answer"
    TOOL_USE = "tool_use"        # one per tool call: name + full input
    TOOL_RESULT = "tool_result"  # paired by tool_use_id: output + is_error
    # A comment pin's thread marked done: {thread_id}. The comment itself is
    # the USER row with a ``pin`` beside its content (agents/core/pins.py).
    PIN_RESOLVED = "pin_resolved"
    # A turn or run that did not finish: {code, retryable, error}. Stored so a
    # reloaded transcript shows why the last reply is missing, with the same
    # code the live client acted on. A stop is a failure with code "cancelled".
    FAILURE = "failure"
    # What the model was actually given for a run: the composed opening turn
    # and the blocks it was built from (business context, the user's profile,
    # the memory digest, the connector list), the model, and a fingerprint of
    # the system prompt. The USER row holds only the sentence the person
    # typed; without this, a session could not be reviewed or replayed
    # because the half of the input that shaped the answer was never written
    # down. One per run_session; a resumed thread records its own.
    CONTEXT = "context"
    # The thread's history was summarised in place: {summary}. Stored so a
    # reopened transcript draws the same divider the live one did, with the
    # summary behind it, where a gap in the conversation would otherwise be.
    COMPACTED = "compacted"
    # What memory gave the run and what the run gave memory: {memories} the
    # digest recalled for the turn, {memory} one entry a tool wrote. Stored so
    # a reopened thread shows the same "Recalled" and "Remembered" rows the
    # live one drew; before this they vanished on reload for every agent.
    MEMORY_RECALLED = "memory_recalled"
    MEMORY_WRITTEN = "memory_written"
    # The person's verdict on a plan the agent proposed: {decision (accepted |
    # rejected), proposal_id, plan_id, name}. Written by the accept and reject
    # routes, not the stream, and read by memory consolidation, so a plan only
    # proposed is never remembered as made. The chat draws nothing for it.
    PLAN_DECISION = "plan_decision"
    # What a plan from shipped work read: the read step's digest (items as
    # chips, what was left out, whether it was worth a plan). Stored so a
    # reopened thread draws the same card, including "nothing new".
    FEED = "feed"


class RunStatus(StrEnum):
    """What a conversation's run is doing — the ``run_status`` column on
    agent_conversations, derived from the event stream by ConversationRecorder
    so every agent reports it the same way without a hook in each runner.

    Contract with the frontend (thread lists and the desk badge). Never change
    an existing value; only add members.
    """

    IDLE = "idle"            # waiting for the user's next message
    RUNNING = "running"      # a turn is in flight
    PAUSED = "paused"        # parked on a question, a connect offer, an account pick
    FAILED = "failed"        # the last turn ended in a failure (see run_error)
    CANCELLED = "cancelled"  # the session closed while a turn was running


class StepStatus(StrEnum):
    """Lifecycle status carried on the ``status`` field of STEP_* events.

    Contract with the frontend (app/src/lib/agentSteps.js). Use ERROR for the
    failed state everywhere — audit historically used "error", content "failed";
    "error" is canonical.
    """

    RUNNING = "running"
    SUCCESS = "success"
    ERROR = "error"


class AgentStep(StrEnum):
    """Every ``step_id`` value used in STEP_STARTED / STEP_FINISHED events.

    Steps are agent-workflow stages; each agent uses the subset it needs.
    """

    # Audit
    RESOLVE_URL = "resolve_url"
    FETCH_SITEMAP = "fetch_sitemap"
    CRAWL_PAGES = "crawl_pages"
    # Onboarding only: the files the user added beside the site, read on the
    # run's model before competitor research so the research knows the names.
    READ_DOCUMENTS = "read_documents"
    SYNTHESIZE_AUDIT = "synthesize_audit"

    # Content
    LOAD_PROJECT = "load_project"
    LOAD_HISTORY = "load_history"
    LOAD_LIBRARIES = "load_libraries"
    SYNTHESIZE_PLAN = "synthesize_plan"
    LOAD_TOPIC = "load_topic"
    WRITE_COPY = "write_copy"
    BUILD_HTML = "build_html"
    WRITE_META = "write_meta"
    DISPATCH_SUBAGENT = "dispatch_subagent"
    # A clone's two waits before its opening turn: the scrape (or the saved
    # reference) with its pictures, then the model reading why it worked.
    READ_REFERENCE = "read_reference"
    DIAGNOSE_REFERENCE = "diagnose_reference"
    # A plan from shipped work: the repository and Duct's record, read and
    # filtered before the model starts. Its STEP_FINISHED payload is the
    # digest the app draws (agents/content/feed.FeedDigest.payload).
    READ_WORK = "read_work"

    # Insights
    COLLECT_SOURCE_DATA = "collect_source_data"
    NORMALIZE_CONNECTOR_OUTPUTS = "normalize_connector_outputs"
    SUPPLEMENTARY_FETCH = "supplementary_fetch"
    SYNTHESIZE_REPORT = "synthesize_report"
    ASSEMBLE_REPORT = "assemble_report"

    # Shared
    ENRICHING = "enriching"


STEP_LABELS: dict[AgentStep, str] = {
    # Audit
    AgentStep.RESOLVE_URL: "Resolving website",
    AgentStep.FETCH_SITEMAP: "Fetching sitemap",
    AgentStep.CRAWL_PAGES: "Crawling pages",
    AgentStep.READ_DOCUMENTS: "Reading your documents",
    AgentStep.SYNTHESIZE_AUDIT: "AI synthesis",
    # Content
    AgentStep.LOAD_PROJECT: "Loading project",
    AgentStep.LOAD_HISTORY: "Loading post history",
    AgentStep.LOAD_LIBRARIES: "Loading format + avatar libraries",
    AgentStep.SYNTHESIZE_PLAN: "Synthesizing 30-day plan",
    AgentStep.LOAD_TOPIC: "Loading topic + brand context",
    AgentStep.WRITE_COPY: "Writing slide copy",
    AgentStep.BUILD_HTML: "Building slide HTML",
    AgentStep.WRITE_META: "Writing post metadata",
    AgentStep.DISPATCH_SUBAGENT: "Sub-agent",
    AgentStep.READ_REFERENCE: "Reading the TikTok",
    AgentStep.DIAGNOSE_REFERENCE: "Working out why it worked",
    AgentStep.READ_WORK: "Reading what you shipped",
    # Insights
    AgentStep.COLLECT_SOURCE_DATA: "Collecting source data",
    AgentStep.NORMALIZE_CONNECTOR_OUTPUTS: "Normalizing connector outputs",
    AgentStep.SUPPLEMENTARY_FETCH: "Fetching supplementary data",
    AgentStep.SYNTHESIZE_REPORT: "Synthesizing report",
    AgentStep.ASSEMBLE_REPORT: "Assembling report",
    # Shared
    AgentStep.ENRICHING: "Researching competitors",
}


# ---------------------------------------------------------------------------
# AG-UI alignment (agents/core/ports — the "events out" port)
# ---------------------------------------------------------------------------
#
# AG-UI (https://docs.ag-ui.com) is the emerging standard for agent→frontend
# event streams: ~30 typed events over SSE/WebSocket. Duct's vocabulary predates
# it and largely agrees with it — STEP_STARTED/STEP_FINISHED are already
# name-for-name identical.
#
# We map rather than rename, deliberately:
#
#   * Renaming `agent_message_chunk` → `text_message_content` would break every
#     consumer to buy nothing. The wire value is an internal contract; what has
#     to be portable is the *meaning*, and a mapping carries that exactly.
#   * Roughly half of Duct's events are domain events (artifacts, memory,
#     staged execution) that no protocol will ever cover. AG-UI's answer for
#     those is `Custom` — so "aligning" them would mean flattening real meaning
#     into a generic envelope. Contorting domain events to fit a standard is the
#     same mistake as contorting them to fit an SDK.
#
# This table is the whole adapter. A future AG-UI endpoint is a ~30-line
# translation over it, not a refactor. Keep it exhaustive: the boundary test in
# tests/test_harness_boundaries.py fails if an AgentEvent is missing here.

AG_UI_EVENT: dict[AgentEvent, str] = {
    # Lifecycle — exact matches
    AgentEvent.PIPELINE_STARTED:      "RunStarted",
    AgentEvent.PIPELINE_FINISHED:     "RunFinished",
    AgentEvent.PIPELINE_FAILED:       "RunError",
    AgentEvent.STEP_STARTED:          "StepStarted",
    AgentEvent.STEP_FINISHED:         "StepFinished",
    # AG-UI has no StepFailed; failure rides in the payload's `status` field
    # (StepStatus.ERROR), which is how AG-UI models step outcomes too.
    AgentEvent.STEP_FAILED:           "StepFinished",

    # Streaming text + reasoning
    AgentEvent.AGENT_MESSAGE_CHUNK:   "TextMessageContent",
    AgentEvent.AGENT_MESSAGE:         "TextMessageChunk",
    AgentEvent.MESSAGE_STOP:          "TextMessageEnd",
    AgentEvent.THINKING_CHUNK:        "ReasoningMessageContent",
    AgentEvent.SYNTHESIS_CHUNK:       "TextMessageContent",

    # Progress. Todos are an activity feed in AG-UI's model, and TodoWrite
    # always ships the full list, so the snapshot form is the right one.
    AgentEvent.TODO_UPDATE:           "ActivitySnapshot",

    # Domain events — Custom is AG-UI's escape hatch and the honest answer.
    AgentEvent.QUESTIONS_REQUIRED:    "Custom",
    AgentEvent.CONNECTION_REQUIRED:   "Custom",
    AgentEvent.ACCOUNT_SELECTION_REQUIRED: "Custom",
    AgentEvent.TOOL_APPROVAL_REQUIRED: "Custom",
    AgentEvent.SLIDE_RENDER_REQUESTED: "Custom",
    AgentEvent.OPENING_STILLS_REQUESTED: "Custom",
    AgentEvent.PIECE_LOOK_REQUESTED: "Custom",
    AgentEvent.DEVICE_CALL: "Custom",
    AgentEvent.ARTIFACT_CHUNK:        "Custom",
    AgentEvent.ARTIFACT_VERSION:      "Custom",
    AgentEvent.ARTIFACT_UPDATED:      "Custom",
    AgentEvent.PROJECT_DRAFT:         "Custom",
    AgentEvent.PLAN_GENERATED:        "Custom",
    AgentEvent.POST_DRAFT_UPDATED:    "Custom",
    AgentEvent.MEDIA_ADDED:           "Custom",
    AgentEvent.VIDEO_ADDED:           "Custom",
    AgentEvent.EXECUTION_PROPOSED:    "Custom",
    # A tool call the person may watch. AG-UI's ToolCall* events are the
    # model's raw traffic — every call, with its whole input and output; this
    # is the curated half (an allowlist, structured card fields, no payload),
    # so it is a Custom event beside them rather than a second spelling of one.
    AgentEvent.TOOL_ACTIVITY:         "Custom",
    AgentEvent.MEMORY_WRITTEN:        "Custom",
    AgentEvent.MEMORY_RECALLED:       "Custom",
    AgentEvent.MODEL_RETRYING:        "Custom",
    AgentEvent.TOKEN_USAGE:           "Custom",
    AgentEvent.CONTEXT_COMPACTING:    "Custom",
    AgentEvent.CONTEXT_COMPACTED:     "Custom",
    AgentEvent.USER_INPUT_CONSUMED:   "Custom",
    AgentEvent.TURN_STARTED:          "Custom",
    AgentEvent.MODEL_CHANGED:         "Custom",
}

# Persisted conversation kinds → AG-UI. Only the tool kinds have real analogues;
# the rest are message roles AG-UI carries in MessagesSnapshot rather than as
# their own events.
AG_UI_EVENT_KIND: dict[EventKind, str] = {
    EventKind.USER:        "MessagesSnapshot",
    EventKind.ASSISTANT:   "MessagesSnapshot",
    EventKind.THINKING:    "ReasoningMessageContent",
    EventKind.QUESTION:    "Custom",
    EventKind.ANSWER:      "Custom",
    EventKind.TOOL_USE:    "ToolCallStart",
    EventKind.TOOL_RESULT: "ToolCallResult",
    EventKind.FAILURE:     "RunError",
    # The run's inputs: AG-UI has RunStarted for "a run began" but no event
    # for what it was given, so this is a custom event like the pause pair.
    EventKind.CONTEXT:     "Custom",
    EventKind.COMPACTED:   "Custom",
    EventKind.MEMORY_RECALLED: "Custom",
    EventKind.MEMORY_WRITTEN:  "Custom",
    EventKind.PLAN_DECISION:   "Custom",
    EventKind.FEED:            "Custom",
    EventKind.PIN_RESOLVED:    "Custom",
}


def run_context(
    *,
    agent_type: str,
    provider: Any,
    model: Any,
    thinking: Any = None,
    system_prompt: str,
    turn: str,
    resume: bool,
    blocks: dict[str, Any],
    api_key: str = "",
) -> dict[str, Any]:
    """The CONTEXT event's payload, built the same way by every runner.

    The system prompt is stored as a fingerprint, not text: it is ~5k tokens
    of code-owned prose, identical across customers, and it lives in the
    repository (docs/engineering/agent-prompts.md renders it). A reviewer
    matches the hash to a commit; storing the text would multiply every
    thread's size by the one thing already under version control. The
    composed turn IS stored, because it is per-run and nothing else holds
    it. ``api_key`` is read only to tell which model a ChatGPT plan
    serves; nothing of it is stored."""
    from agents.models import run_model_fields

    text = system_prompt or ""
    return {
        "agent_type": agent_type,
        # The model that answered, and the pick a ChatGPT plan overrode.
        **run_model_fields(provider, model, api_key),
        "thinking": str(getattr(thinking, "value", thinking) or ""),
        "system_prompt_sha256": hashlib.sha256(text.encode("utf-8")).hexdigest() if text else "",
        "system_prompt_chars": len(text),
        "resume": bool(resume),
        "turn": turn,
        "blocks": dict(blocks),
    }
