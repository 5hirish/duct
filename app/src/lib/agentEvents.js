/**
 * The SSE vocabulary every agent speaks — mirror of backend
 * agents/core/events.py `AgentEvent`. One enum backend-side, so one here: the
 * per-agent files (auditEvents, contentEvents, insightsEvents) re-export this
 * and add only their own step ids and labels.
 *
 * Never change an existing value; only add members. The legacy names at the
 * bottom are wire values the backend no longer emits, kept so an app deployed
 * ahead of the backend keeps rendering (deploy order is app, then backend).
 */
export const AgentEvent = Object.freeze({
  PIPELINE_STARTED:    "pipeline_started",
  PIPELINE_FINISHED:   "pipeline_finished",
  PIPELINE_FAILED:     "pipeline_failed",

  STEP_STARTED:        "step_started",
  STEP_FINISHED:       "step_finished",
  STEP_FAILED:         "step_failed",

  // Pauses. Each parks the run until the user answers through the same
  // endpoint; they differ only in the card the UI renders.
  QUESTIONS_REQUIRED:         "questions_required",
  CONNECTION_REQUIRED:        "connection_required",
  ACCOUNT_SELECTION_REQUIRED: "account_selection_required",
  // A tool on an MCP server the user connected that its server does not mark
  // read-only. Answered `{ approved: true }` to run it, anything else skips.
  TOOL_APPROVAL_REQUIRED:     "tool_approval_required",
  SLIDE_RENDER_REQUESTED:     "slide_render_requested",
  // The agent asks to see a video post's first two seconds: the browser
  // samples the clip and posts the stills back (lib/clipCapture.js).
  OPENING_STILLS_REQUESTED:   "opening_stills_requested",
  // The agent asks to see a piece it designed: the app draws the stored version
  // and posts the pictures back (lib/pieceCamera.js).
  PIECE_LOOK_REQUESTED:       "piece_look_requested",
  // The agent asks the desktop app to do one thing in a folder attached to
  // the chat (backend agents/core/device.py; answered by lib/deviceBridge.js).
  DEVICE_CALL:                "device_call",

  TODO_UPDATE:         "todo_update",

  AGENT_MESSAGE_CHUNK: "agent_message_chunk",
  AGENT_MESSAGE:       "agent_message",
  MESSAGE_STOP:        "message_stop",
  THINKING_CHUNK:      "thinking_chunk",
  ARTIFACT_CHUNK:      "artifact_chunk",
  SYNTHESIS_CHUNK:     "synthesis_chunk",

  ARTIFACT_VERSION:    "artifact_version",
  PLAN_GENERATED:      "plan_generated",
  POST_DRAFT_UPDATED:  "post_draft_updated",
  // A picture or clip that is for no post: it stands on the canvas's board.
  MEDIA_ADDED:         "media_added",
  VIDEO_ADDED:         "video_added",
  ARTIFACT_UPDATED:    "artifact_updated",
  PROJECT_DRAFT:       "project_draft",
  EXECUTION_PROPOSED:  "execution_proposed",

  // One tool call the person is allowed to watch, twice: running, then the
  // verdict. Upserted by `activity_id`. The backend allowlists which tools
  // reach here at all (agents/core/activity.py) — silence is the default.
  TOOL_ACTIVITY:       "tool_activity",

  MEMORY_WRITTEN:      "memory_written",
  MEMORY_RECALLED:     "memory_recalled",

  // A model call failed and is being retried: status, not an error. Carries
  // attempt / max_attempts / code; the next token clears it.
  MODEL_RETRYING:      "model_retrying",
  // One model call's token bill (input/output/cached, the model's context
  // window, scope thread|subagent|helper|check|compaction). The reducer keeps the running total.
  TOKEN_USAGE:         "token_usage",
  // The harness is summarising old history to make room, then did.
  CONTEXT_COMPACTING:  "context_compacting",
  CONTEXT_COMPACTED:   "context_compacted",
  // A message sent mid-turn has reached the model; names the row's client id.
  USER_INPUT_CONSUMED: "user_input_consumed",
  // A turn nobody typed has begun: the person applied a change on its card,
  // and the agent is picking up from there.
  TURN_STARTED:        "turn_started",
  // The person moved the composer's tier or thinking: the turn about to run is
  // the first on the new choice. Carries what PIPELINE_STARTED says about the
  // model (provider, model, model_label, and a tier that stepped down).
  MODEL_CHANGED:       "model_changed",

  LEGACY_REPORT_UPDATED: "report_updated",
  LEGACY_REPORT_CHUNK:   "report_chunk",
});

/**
 * Which card an activity draws — mirror of backend `ActivityKind`.
 *
 * The kind picks the renderer, never the tool name: two tools draw an image
 * (`generate_image`, `edit_image`) and one day a third will, and a switch on
 * tool names is how that ends up as three near-identical branches.
 */
export const ActivityKind = Object.freeze({
  DATA:       "data",
  WEB_SEARCH: "web_search",
  WEB_FETCH:  "web_fetch",
  IMAGE:      "image",
  VIDEO:      "video",
  SLIDE:      "slide",
  SUBAGENT:   "subagent",
  MEMORY:     "memory",
  CONTEXT:    "context",
  ARTIFACT:   "artifact",
  ACTION:     "action",
  // A tool on an MCP server the user connected, or the listing of them.
  CONNECTED_TOOL: "connected_tool",
  // A report being written: its arguments so far, drawn as a frame on the
  // canvas (lib/reportDraft.js), never a transcript row.
  DRAFT: "draft",
});

/** The events that park a run. `pending` in the session state is one of these. */
export const PAUSE_EVENTS = Object.freeze([
  AgentEvent.QUESTIONS_REQUIRED,
  AgentEvent.CONNECTION_REQUIRED,
  AgentEvent.ACCOUNT_SELECTION_REQUIRED,
  AgentEvent.TOOL_APPROVAL_REQUIRED,
]);

/**
 * Why a turn or a run failed — mirror of backend agents/core/errors.py
 * `ErrorCode`. The code, not the message text, picks the copy and the action
 * offered (lib/agentSession.js `errorCopy`). Never change a value.
 */
export const ErrorCode = Object.freeze({
  RATE_LIMITED:        "rate_limited",
  OVERLOADED:          "overloaded",
  UPSTREAM_ERROR:      "upstream_error",
  TIMEOUT:             "timeout",
  NETWORK:             "network",
  AUTH:                "auth",
  PERMISSION:          "permission",
  CONTEXT_WINDOW:      "context_window",
  BAD_REQUEST:         "bad_request",
  MODEL_NOT_FOUND:     "model_not_found",
  REFUSED:             "refused",
  CONNECTOR_EXPIRED:   "connector_expired",
  CONNECTOR_FORBIDDEN: "connector_forbidden",
  REFERENCE_UNAVAILABLE: "reference_unavailable",
  CANCELLED:           "cancelled",
  UNKNOWN:             "unknown",
});
