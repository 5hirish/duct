/**
 * The agent session, as a pure reducer.
 *
 * Every agent workspace (content, audit, insights) moves through the same
 * lifecycle: a session opens, a run works, it may park on a question, a
 * connect offer or an account pick, it becomes a chat, turns fail or succeed,
 * the stream drops and comes back. Three components each carried their own
 * copy of that state machine — the content one was the most complete, the
 * insights one the least, and every gap between them was a bug somebody had
 * already fixed elsewhere.
 *
 * So the protocol half lives here, with no React in it: `reduce(state, action)`
 * over the shared `AgentEvent` vocabulary plus a handful of local actions
 * (the user sent, a send failed, the stream is reconnecting). The hook
 * (hooks/useAgentSession.js) owns the network and the effects; the workspace
 * owns only what is specific to its agent — the events this file returns
 * unchanged are its to handle.
 *
 * Being pure is what makes it testable against recorded streams: replay a
 * fixture of SSE frames and assert the phase sequence. See
 * lib/__tests__/agentSession.test.js.
 */

import { markResolved } from "./pins";
import { msg } from "@lingui/core/macro";
import { ActivityKind, AgentEvent, ErrorCode, PAUSE_EVENTS } from "./agentEvents";
import { Phase } from "./agentPhase";
import { StepStatus } from "./agentSteps";
import { foldDraft } from "./reportDraft";
import { activityFromEvent, withChild } from "./toolActivity";

export const Action = Object.freeze({
  EVENT:          "event",          // an SSE frame
  HYDRATE:        "hydrate",        // stored transcript, before the live stream
  PAUSES:         "pauses",         // what the thread is parked on, from the state endpoint
  ATTACHED:       "attached",       // a reattached session's state: is a turn running
  USER_SENT:      "user_sent",
  SEND_FAILED:    "send_failed",
  ANSWER_SENT:    "answer_sent",
  ANSWER_FAILED:  "answer_failed",
  APPEND_MESSAGE: "append_message", // an agent-specific row (an image bubble, say)
  PIN_RESOLVED:   "pin_resolved",   // a comment pin's thread marked done (lib/pins.js)
  STOPPED:        "stopped",
  UNHALT:         "unhalt",         // a Stop that found no turn running: nothing more to ignore
  RECONNECTING:   "reconnecting",
  FAILED:         "failed",
  RESET:          "reset",
});

export const initialAgentState = Object.freeze({
  phase: Phase.STARTING,
  steps: [],
  todos: [],
  messages: [],
  // Pauses the run is parked on, oldest first; `pauses[0]` is the card on
  // screen. More than one happens when two tools pause in the same turn.
  pauses: [],
  // Cards this tab has answered (interrupt ids). A snapshot of the session
  // taken before the answer still lists them, and must not draw them again.
  answered: [],
  // The terminal error (FAILED phase). Per-turn failures are transcript rows.
  error: "",
  // Its ErrorCode, which picks the action offered (retry, open settings,
  // reconnect a connector, start fresh) — see `errorAction`.
  errorCode: "",
  errorRetryable: true,
  // A model call being retried: { attempt, max, code, until }. Status, not
  // failure; the next token clears it. `until` is when the next attempt goes
  // out, on this client's clock, so the status row can count down to it.
  retrying: null,
  // Tokens. `last` is the most recent model call on the thread the user is
  // talking to — its input size against `window` is how full the context is.
  // `total` sums every call seen this session (subagents included), which is
  // what the turn cost — in tokens and, for a priced model, in dollars. A
  // resumed thread gets both from the state route.
  usage: { last: null, total: { input: 0, output: 0, cached: 0, calls: 0, cost: null } },
  // The harness is summarising history to make room — shown in the status
  // row; the transcript gets a quiet note when it is done.
  compacting: false,
  // Text handed back to the composer: what was queued when the user stopped
  // the run. `key` changes per hand-back so the same text can be handed back
  // twice. pi's Escape does this; losing a typed message on Stop is worse
  // than losing the run.
  draft: null,
  reconnecting: false,
  isAgentTyping: false,
  // The opening run has finished at least once — after this a pause belongs
  // to a chat turn, not the pipeline, and answering it returns to CHATTING.
  opened: false,
  // On a resume the only turn is a one-line greeting whose extended thinking
  // narrates internal state; hidden until the user's first action.
  suppressThinking: false,
  // What PIPELINE_STARTED carried (channel, autonomy…), for the workspace.
  started: null,
  // The model id the thread is on, from the last run start or the state
  // route; a run that starts on a different one puts a divider in the
  // transcript, because a change of voice with no explanation reads as a
  // change of mind.
  model: "",
  // The key of the last plan notice drawn (planNotice), so it is said once.
  planNotice: "",
  // The report the agent is writing this second, from its streamed
  // arguments (lib/reportDraft.js): the canvas draws it as a frame. Not a
  // transcript row; the artifact card is that.
  reportDraft: null,
  // The run is not on the tier its owner picked, because that tier's provider
  // is out of quota: { ran, requested, detail, until }. Deliberately NOT part
  // of `retrying` and it must not borrow its clearing rules — a retry is "the
  // provider is having a moment" and clears on the next token, while this is
  // true for the whole run and for the artifact the run produces. Set on every
  // PIPELINE_STARTED, which is what makes it run-scoped: a new run either
  // reports its own step-down or clears this to null.
  tierStepDown: null,
});

// ---------------------------------------------------------------------------
// Message rows — the transcript shape AgentChat renders
// ---------------------------------------------------------------------------

export const Row = Object.freeze({
  USER:            "user",
  ASSISTANT:       "assistant",
  SEND_ERROR:      "send_error",
  ARTIFACT_CARD:   "artifact_card",
  CHANGE_SET_CARD: "change_set_card",
  MEMORY_NOTE:     "memory_note",
  MEMORY_RECALL:   "memory_recall",
  IMAGE:           "image",
  ACTIVITY:        "activity",  // one tool call, shown where it happened
  PAUSE_ANSWER:    "pause_answer",  // a card the person answered, with what they chose
  NOTICE:          "notice",  // a quiet centred line, or a divider (see Notice)
});

/**
 * What a NOTICE row is. `text` is the plain centred sentence; the other two
 * are dividers across the transcript — a fact about everything after them.
 * A compaction carries the input size before and, once the next call has
 * reported, after, so the row can say how much room it made; a model switch
 * carries the name the run started on.
 */
export const Notice = Object.freeze({
  TEXT:      "text",
  COMPACTED: "compacted",
  MODEL:     "model",
  PLAN:      "plan",
  // A turn that stopped before it finished: a status with a way on, not a sentence.
  STOPPED:   "stopped",
});

/**
 * The person's ChatGPT plan answered on another model than the one they
 * picked (a Go plan reaches GPT-6 Luna alone), as a notice row, or null when
 * it did not or this one was already said. `said` is the key of the last
 * one, so a thread says it once, not on every turn. Only the server log knew
 * until 2026-11-27, and a draft written on the smaller model read as the
 * agent's fault.
 */
export function planNotice(data, said = "") {
  const requested = data?.requested_model;
  if (!requested || requested === data.model) return null;
  const key = `${data.plan || ""}|${requested}|${data.model}`;
  if (key === said) return null;
  return {
    key,
    row: {
      role: Row.NOTICE, kind: Notice.PLAN,
      label: data.model_label || data.model, requested: data.requested_label || requested, plan: data.plan || "",
    },
  };
}

/** The assistant bubble tokens are flowing into, if one is open. */
function streamingTail(messages) {
  const last = messages[messages.length - 1];
  return last?.role === Row.ASSISTANT && last.streaming ? last : null;
}

/** A reply nothing more will be written into. Its thinking clock stops here
 *  if the first word of prose had not stopped it already. */
function closed(reply, at) {
  const thinking = at && reply.thinkingStartedAt && !reply.thinkingEndedAt;
  return { ...reply, streaming: false, ...(thinking ? { thinkingEndedAt: at } : {}) };
}

/** Close an open streaming bubble so the next row lands after it, not inside it. */
function closeStreaming(messages, at = 0) {
  const last = messages[messages.length - 1];
  if (!last?.streaming) return messages;
  return [...messages.slice(0, -1), closed(last, at)];
}

/** Only the last row can be streaming. Words go into the last row alone, so a
 *  reply another row landed under is over, whatever that row was and whether
 *  or not its case remembered to close it: a report's card did not, and
 *  "Thinking" counted above it for minutes after the turn had ended. */
function closeBuried(before, state, at) {
  const open = streamingTail(before.messages);
  if (!open || state.messages === before.messages) return state;
  const index = state.messages.lastIndexOf(open);
  if (index < 0 || index === state.messages.length - 1) return state;
  const messages = state.messages.slice();
  messages[index] = closed(open, at);
  return { ...state, messages };
}

/** Take back the last words of the streaming bubble: a model call that
 *  failed part way is sent again, and its retry says how much it had said. */
function takeBack(messages, text = 0, thinking = 0) {
  const tail = streamingTail(messages);
  if (!tail || (!text && !thinking)) return messages;
  const cut = (value, n) => (n > 0 && value ? value.slice(0, Math.max(0, value.length - n)) : value);
  return [...messages.slice(0, -1), { ...tail, text: cut(tail.text, text), thinking: cut(tail.thinking, thinking) }];
}

function appendToTail(messages, patch, at = 0) {
  const tail = streamingTail(messages);
  if (tail) return [...messages.slice(0, -1), { ...tail, ...patch(tail) }];
  // `at` is when the reply began on this client's clock — the hover
  // timestamp on the row, and the only clock a live transcript has.
  return [...messages, { role: Row.ASSISTANT, text: "", streaming: true, at: at || undefined, ...patch({ text: "", thinking: "" }) }];
}

/** Drop a trailing send-error row: a fresh send supersedes it. */
function withoutTrailingSendError(messages) {
  const last = messages[messages.length - 1];
  return last?.role === Row.SEND_ERROR ? messages.slice(0, -1) : messages;
}

/** Drop the "queued" mark from the user row with this client id (or from
 *  every queued row when the event names none). */
function releaseQueued(messages, clientId) {
  if (!messages.some((m) => m.role === Row.USER && m.queued)) return messages;
  return messages.map((m) =>
    m.role === Row.USER && m.queued && (!clientId || m.clientId === clientId) ? { ...m, queued: false } : m,
  );
}

/** The thinking clock on the streaming bubble stops at the first token of
 *  prose; without any, when the bubble closes (`closed`). */
function endThinking(messages, at) {
  const tail = streamingTail(messages);
  if (!tail?.thinkingStartedAt || tail.thinkingEndedAt) return messages;
  return [...messages.slice(0, -1), { ...tail, thinkingEndedAt: at }];
}

/** A compaction divider learns what it freed from the first thread-scoped
 *  call after it — the only honest "after" there is. */
function fillCompacted(messages, event) {
  if (event.scope && event.scope !== "thread") return messages;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i];
    if (m.role === Row.NOTICE && m.kind === Notice.COMPACTED) {
      if (m.after != null) return messages;
      const next = [...messages];
      next[i] = { ...m, after: event.input_tokens || 0 };
      return next;
    }
  }
  return messages;
}

/** A run starting on a different model than the thread was on: record the
 *  model and put a divider before whatever it says. */
function afterModelSwitch(prev, event, next) {
  const model = event.model || "";
  if (!model) return next;
  const switched = Boolean(prev.model) && model !== prev.model;
  let messages = switched
    ? [...closeStreaming(next.messages), { role: Row.NOTICE, kind: Notice.MODEL, label: event.model_label || model, model, from: prev.model }]
    : next.messages;
  const plan = planNotice(event, prev.planNotice);
  if (plan) messages = [...closeStreaming(messages), plan.row];
  return { ...next, model, messages, planNotice: plan ? plan.key : prev.planNotice || "" };
}

function upsertBy(rows, match, row) {
  const at = rows.findIndex(match);
  if (at === -1) return [...rows, row];
  const next = [...rows];
  next[at] = row;
  return next;
}

// ---------------------------------------------------------------------------
// Steps
// ---------------------------------------------------------------------------

function stepStarted(steps, event) {
  const existing = steps.find((s) => s.step_id === event.step_id);
  if (existing) {
    return steps.map((s) =>
      s.step_id === event.step_id
        ? {
            ...s,
            status: StepStatus.RUNNING,
            label: event.label || s.label,
            summary: event.summary ?? s.summary,
            // A payload-less STEP_STARTED keeps the existing payload (audit
            // sends live "N/9 categories" progress this way).
            payload: event.payload ?? s.payload,
          }
        : s,
    );
  }
  return [
    ...steps,
    {
      step_id: event.step_id,
      label: event.label || event.step_id,
      status: StepStatus.RUNNING,
      summary: event.summary || "",
      payload: event.payload ?? null,
    },
  ];
}

function stepFinished(steps, event, status) {
  return steps.map((s) =>
    s.step_id === event.step_id
      ? {
          ...s,
          status,
          summary: event.summary || event.error || s.summary,
          payload: event.payload ?? s.payload,
        }
      : s,
  );
}

function finishRunningSteps(steps) {
  return steps.map((s) => (s.status === StepStatus.RUNNING ? { ...s, status: StepStatus.SUCCESS } : s));
}

// ---------------------------------------------------------------------------
// Pauses
// ---------------------------------------------------------------------------

/** Two frames for one pause (a replay after reconnect, the same interrupt
 *  re-raised) must not stack two cards. With an interrupt id that is exact;
 *  without one (the in-process bridge) one pause per event kind is the rule. */
function samePause(a, b) {
  if (a.interrupt_id || b.interrupt_id) return a.interrupt_id === b.interrupt_id;
  return a.event === b.event;
}

function addPause(pauses, pause) {
  return upsertBy(pauses, (p) => samePause(p, pause), pause);
}

/** The transcript without the answered row for this pause. */
function withoutPauseAnswer(messages, pause) {
  if (!pause) return messages;
  return messages.filter((m) => !(m.role === Row.PAUSE_ANSWER && samePause(m.pause, pause)));
}

// ---------------------------------------------------------------------------
// Usage
// ---------------------------------------------------------------------------

/**
 * A tier step-down off PIPELINE_STARTED or MODEL_CHANGED, or null when the run got what it asked
 * for.
 *
 * Null on the happy path is the contract the chip is gated on: transparency
 * that speaks when nothing happened is the noise that teaches people to stop
 * reading the status row.
 *
 * `detail` is the backend's own sentence (`agents/tiers.describe_skip`) rather
 * than one written here — the settings page prints the same string, and two
 * wordings of one fact drift the first time a reason is added.
 *
 * `tier_retry_in` is a duration, anchored to the clock the event arrived on,
 * for the reason MODEL_RETRYING's `retry_in` already gives: a skewed server
 * clock must not produce a countdown that is already over.
 */
function readStepDown(event, at) {
  const skipped = Array.isArray(event?.tier_skipped) ? event.tier_skipped : [];
  if (!skipped.length) return null;
  const wait = typeof event.tier_retry_in === "number" ? event.tier_retry_in : 0;
  return {
    ran: String(event.tier || ""),
    requested: String(event.tier_requested || ""),
    detail: String(skipped[0]?.detail || ""),
    until: wait > 0 ? at + wait * 1000 : null,
  };
}


function usageCall(event) {
  return {
    input: event.input_tokens || 0,
    output: event.output_tokens || 0,
    cached: event.cache_read_tokens || 0,
    // Duct's budget for the thread, and the model's own window beside it.
    window: event.context_window || 0,
    modelWindow: event.model_window || 0,
    model: event.model || "",
    // null for a model the backend has no price for; the tooltip then shows
    // tokens without a dollar figure rather than a made-up one.
    cost: typeof event.cost_usd === "number" ? event.cost_usd : null,
  };
}

function addUsage(usage, event) {
  const call = usageCall(event);
  const t = usage.total;
  return {
    // A subagent's call fills its own context, not the thread's.
    last: event.scope && event.scope !== "thread" ? usage.last : call,
    total: {
      input: t.input + call.input,
      output: t.output + call.output,
      cached: t.cached + call.cached,
      calls: t.calls + 1,
      // Null until a call carries a price: a session of unpriced calls then
      // says "—" in the ring's tooltip rather than "$0", which reads as free.
      cost: call.cost == null ? t.cost : (t.cost || 0) + call.cost,
    },
  };
}

/** The state route's shape → the reducer's: last call + running total. */
function usageFromThread(thread) {
  if (!thread) return null;
  const window = thread.context_window || 0;
  const modelWindow = thread.model_window || 0;
  const last = thread.last
    ? {
        input: thread.last.input_tokens || 0,
        output: thread.last.output_tokens || 0,
        cached: thread.last.cache_read_tokens || 0,
        window,
        modelWindow,
        model: thread.model || "",
        cost: typeof thread.last.cost_usd === "number" ? thread.last.cost_usd : null,
      }
    : null;
  const t = thread.total || {};
  return {
    last,
    total: {
      input: t.input_tokens || 0,
      output: t.output_tokens || 0,
      cached: t.cache_read_tokens || 0,
      calls: t.calls || 0,
      cost: typeof t.cost_usd === "number" ? t.cost_usd : null,
    },
  };
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

function reduceEvent(state, event, at = 0) {
  switch (event.event) {
    case AgentEvent.TOKEN_USAGE:
      return { ...state, usage: addUsage(state.usage, event), messages: fillCompacted(state.messages, event) };

    case AgentEvent.CONTEXT_COMPACTING:
      return { ...state, compacting: true };

    case AgentEvent.CONTEXT_COMPACTED:
      // The gauge's last reading is of the context that was just replaced;
      // nothing true can be shown until the next call reports its size.
      return {
        ...state,
        compacting: false,
        usage: state.usage.last ? { ...state.usage, last: { ...state.usage.last, stale: true } } : state.usage,
        messages: [
          ...closeStreaming(state.messages, at),
          // `before` is the last call's input size; `after` arrives with the
          // next call (fillCompacted), and until then the row says only that
          // it happened. The summary is what the thread now opens with —
          // shown behind the divider, so the reader can see what survived.
          {
            role: Row.NOTICE,
            kind: Notice.COMPACTED,
            before: state.usage.last?.input ?? null,
            after: null,
            summary: typeof event.summary === "string" ? event.summary : "",
          },
        ],
      };

    case AgentEvent.USER_INPUT_CONSUMED:
      // The model has the message now: the "queued" mark comes off its row.
      return { ...state, messages: releaseQueued(state.messages, event.client_message_id) };

    case AgentEvent.TURN_STARTED:
      // The agent went back to work without a message (a change was applied on
      // its card). From READY that is a turn like any other; mid-run it is not news.
      return state.phase === Phase.READY ? { ...state, phase: Phase.CHATTING, isAgentTyping: true } : state;

    case AgentEvent.PIPELINE_STARTED:
      return afterModelSwitch(state, event, {
        ...state,
        started: event,
        tierStepDown: readStepDown(event, at),
        // Leave "Starting…" the instant the backend responds, before any step
        // arrives, so the working state shows immediately.
        phase: state.phase === Phase.STARTING ? Phase.PIPELINE : state.phase,
      });

    case AgentEvent.MODEL_CHANGED: {
      // Insights' posture is stepped down for the model, so it moves with it.
      const { autonomy, autonomy_configured } = event;
      return afterModelSwitch(state, event, {
        ...state,
        started: autonomy ? { ...state.started, autonomy, autonomy_configured } : state.started,
        tierStepDown: readStepDown(event, at),
      });
    }

    case AgentEvent.STEP_STARTED:
      return {
        ...state,
        steps: stepStarted(state.steps, event),
        phase: state.opened ? state.phase : Phase.PIPELINE,
      };

    case AgentEvent.STEP_FINISHED:
      return { ...state, steps: stepFinished(state.steps, event, event.status || StepStatus.SUCCESS) };

    case AgentEvent.STEP_FAILED:
      // With a step id it is a stage that failed; without one it is a whole
      // turn (a provider error mid-chat). The session is alive either way,
      // so the failure is a row in the transcript, not the FAILED phase.
      if (event.step_id) return { ...state, steps: stepFinished(state.steps, event, StepStatus.ERROR) };
      return {
        ...state,
        isAgentTyping: false,
        retrying: null,
        phase: state.phase === Phase.CHATTING ? Phase.READY : state.phase,
        messages: [
          ...closeStreaming(state.messages, at),
          {
            role: Row.SEND_ERROR,
            text: friendlyErrorMessage(event.error || TURN_FAILED, event.code),
            content: null,
            code: event.code || "",
            retryable: event.retryable ?? true,
          },
        ],
      };

    case AgentEvent.THINKING_CHUNK:
      if (state.suppressThinking || state.halted || !event.text) return state;
      return {
        ...state,
        retrying: null,
        messages: appendToTail(state.messages, (t) => ({
          thinking: (t.thinking || "") + event.text,
          // Stamped on the first chunk, on this client's clock; the row shows
          // "Thought for 6s" from it, which is measured rather than claimed.
          thinkingStartedAt: t.thinkingStartedAt || at,
        }), at),
      };

    case AgentEvent.AGENT_MESSAGE_CHUNK:
      // Words of a turn the person stopped that were already on the wire.
      if (!event.text || state.halted) return state;
      return {
        ...state,
        isAgentTyping: false,
        retrying: null,
        messages: appendToTail(endThinking(state.messages, at), (t) => ({ text: (t.text || "") + event.text }), at),
      };

    case AgentEvent.MODEL_RETRYING:
      // The provider is having a moment and the harness is waiting it out.
      // Shown in the status row, never as a failure: the turn is still alive.
      // `retry_in` is a duration; anchoring it to the clock the event arrived
      // on (not the server's) is what keeps the countdown honest.
      return {
        ...state,
        // What the failed call had already said comes off the bubble; the
        // retry's answer replaces it rather than being glued onto it.
        messages: takeBack(state.messages, event.discard_text || 0, event.discard_thinking || 0),
        retrying: {
          attempt: event.attempt || 1,
          max: event.max_attempts || event.attempt || 1,
          code: event.code || "",
          until: typeof event.retry_in === "number" ? at + event.retry_in * 1000 : null,
        },
      };

    case AgentEvent.AGENT_MESSAGE:
      return {
        ...state,
        isAgentTyping: false,
        phase: state.phase === Phase.CHATTING ? Phase.READY : state.phase,
        messages: [...closeStreaming(state.messages, at), { role: Row.ASSISTANT, text: event.text || "" }],
      };

    case AgentEvent.MESSAGE_STOP:
      // The end of a turn the person stopped. The page went READY when they
      // pressed Stop, and they may have sent the next message since, so the
      // phase is not this marker's to move.
      if (event.stopped) {
        return { ...state, halted: false, isAgentTyping: false, retrying: null, messages: closeStreaming(state.messages, at) };
      }
      return {
        ...state,
        isAgentTyping: false,
        retrying: null,
        messages: closeStreaming(state.messages, at),
        // Only a chat turn ends here. The opening run ends on PIPELINE_FINISHED,
        // and a pause that arrived just before this stays a pause.
        phase: state.phase === Phase.CHATTING ? Phase.READY : state.phase,
      };

    case AgentEvent.TODO_UPDATE:
      return { ...state, todos: event.todos || [] };

    case AgentEvent.QUESTIONS_REQUIRED:
    case AgentEvent.CONNECTION_REQUIRED:
    case AgentEvent.ACCOUNT_SELECTION_REQUIRED:
    case AgentEvent.TOOL_APPROVAL_REQUIRED:
      // A replay of a card this tab already answered (the resume re-sends
      // what the thread was parked on, and the answer can beat it here).
      if (event.replay && event.interrupt_id && (state.answered || []).includes(event.interrupt_id)) return state;
      return {
        ...state,
        isAgentTyping: false,
        retrying: null,
        pauses: addPause(state.pauses, event),
        phase: Phase.QUESTIONS,
        messages: closeStreaming(state.messages, at),
      };

    case AgentEvent.PIPELINE_FINISHED:
      return {
        ...state,
        opened: true,
        steps: finishRunningSteps(state.steps),
        isAgentTyping: false,
        retrying: null,
        messages: closeStreaming(state.messages, at),
        phase: state.pauses.length ? Phase.QUESTIONS : Phase.READY,
      };

    case AgentEvent.PIPELINE_FAILED:
      return {
        ...state,
        isAgentTyping: false,
        reconnecting: false,
        retrying: null,
        error: friendlyErrorMessage(event.error, event.code),
        errorCode: event.code || "",
        errorRetryable: event.retryable ?? true,
        phase: Phase.FAILED,
        messages: closeStreaming(state.messages, at),
      };

    case AgentEvent.TOOL_ACTIVITY: {
      if (event.kind === ActivityKind.DRAFT) return { ...state, reportDraft: foldDraft(state.reportDraft, event) };
      const activity = activityFromEvent(event);
      if (!activity?.id) return state;
      if (activity.parentId) {
        // A helper's call joins its helper's row. With no such row (an
        // event that outran it) it is dropped: the helper's answer carries
        // what it found either way.
        const at = state.messages.findIndex((m) => m.role === Row.ACTIVITY && m.activity?.id === activity.parentId);
        if (at < 0) return state;
        const messages = state.messages.slice();
        messages[at] = { ...messages[at], activity: withChild(messages[at].activity, activity) };
        return { ...state, messages };
      }
      // The same call arrives twice — running, then its verdict — and the
      // card updates in place. The streaming bubble closes first, because a
      // tool runs between sentences: the prose either side of it then stays
      // in the order it was written.
      // A helper's row keeps the calls drawn under it when its verdict lands.
      const before = state.messages.find((m) => m.role === Row.ACTIVITY && m.activity?.id === activity.id);
      const kept = before?.activity?.children;
      return {
        ...state,
        messages: upsertBy(
          closeStreaming(state.messages, at),
          (m) => m.role === Row.ACTIVITY && m.activity?.id === activity.id,
          { role: Row.ACTIVITY, activity: kept && !activity.children ? { ...activity, children: kept } : activity },
        ),
      };
    }

    case AgentEvent.ARTIFACT_UPDATED:
      return { ...state, messages: [...state.messages, { role: Row.ARTIFACT_CARD, artifact: event.artifact }] };

    case AgentEvent.MEMORY_WRITTEN: {
      if (!event.memory) return state;
      // Several writes in one turn collapse into one quiet line.
      const last = state.messages[state.messages.length - 1];
      if (last?.role === Row.MEMORY_NOTE) {
        return {
          ...state,
          messages: [...state.messages.slice(0, -1), { ...last, memories: [...last.memories, event.memory] }],
        };
      }
      return { ...state, messages: [...state.messages, { role: Row.MEMORY_NOTE, memories: [event.memory] }] };
    }

    case AgentEvent.MEMORY_RECALLED:
      if (!event.memories?.length) return state;
      return { ...state, messages: [...state.messages, { role: Row.MEMORY_RECALL, memories: event.memories }] };

    case AgentEvent.EXECUTION_PROPOSED: {
      const card = event.change_set;
      if (!card?.change_set_id) return state;
      // The card lands mid-turn, after the sentence that introduced it: close
      // the streaming bubble first so the two read in the order they were
      // written. Upsert by id — the same set arrives again on a state change,
      // and two cards for one change set is a way to approve something twice.
      return {
        ...state,
        messages: upsertBy(
          closeStreaming(state.messages, at),
          (m) => m.role === Row.CHANGE_SET_CARD && m.changeSet?.change_set_id === card.change_set_id,
          { role: Row.CHANGE_SET_CARD, changeSet: card },
        ),
      };
    }

    default:
      return state;
  }
}

// ---------------------------------------------------------------------------
// The reducer
// ---------------------------------------------------------------------------

export function reduceAgentSession(state, action) {
  return closeBuried(state, reduceAction(state, action), action.at || 0);
}

function reduceAction(state, action) {
  switch (action.type) {
    case Action.EVENT:
      return reduceEvent(state, action.event, action.at || 0);

    case Action.HYDRATE:
      return {
        ...state,
        messages: action.messages || [],
        suppressThinking: action.suppressThinking ?? state.suppressThinking,
      };

    case Action.PAUSES: {
      const answered = state.answered || [];
      const fresh = (action.pauses || []).filter((p) => !p.interrupt_id || !answered.includes(p.interrupt_id));
      const pauses = fresh.reduce(addPause, state.pauses);
      return {
        ...state,
        pauses,
        todos: action.todos?.length ? action.todos : state.todos,
        usage: usageFromThread(action.usage) || state.usage,
        model: usageFromThread(action.usage)?.last?.model || state.model,
        phase: pauses.length ? Phase.QUESTIONS : state.phase,
      };
    }

    case Action.ATTACHED:
      // A reattached stream replays only what the rows do not already hold,
      // so a session that finished while the tab was away sends nothing at
      // all, and no event ever moved the phase off STARTING: the composer
      // sat on "Connecting…" for good. The session's own state says where
      // it is. Only STARTING moves, because any frame that arrived first
      // already told the truth.
      // A running turn is the opening run until the session says it opened;
      // after that it is a follow-up, which ends on its own stop event and
      // never sends the run's finish, so PIPELINE would never be left.
      if (state.phase !== Phase.STARTING) return state;
      if (!action.running) return { ...state, phase: Phase.READY };
      return { ...state, phase: action.opened ? Phase.CHATTING : Phase.PIPELINE, isAgentTyping: true };

    case Action.USER_SENT: {
      // Sent while the agent is busy — working, thinking, or parked on a
      // card — the message is queued, not refused: the row carries a mark
      // until USER_INPUT_CONSUMED says the model has it, and the phase does
      // not move (a queued note is not a new turn). From READY it is a turn.
      const busy = state.phase === Phase.PIPELINE || state.phase === Phase.CHATTING || state.phase === Phase.QUESTIONS;
      const row = {
        role: Row.USER,
        text: action.text,
        attachments: action.attachments || [],
        at: action.at || undefined,
        clientId: action.clientId || "",
        queued: busy,
        // A comment dropped on one part of an artifact carries its address,
        // so the pin can show its thread (lib/pins.js).
        ...(action.pin ? { pin: action.pin } : {}),
      };
      return {
        ...state,
        suppressThinking: false,
        isAgentTyping: busy ? state.isAgentTyping : true,
        phase: busy ? state.phase : Phase.CHATTING,
        messages: [...withoutTrailingSendError(state.messages), row],
      };
    }

    case Action.PIN_RESOLVED: {
      const messages = markResolved(state.messages, action.threadId);
      return messages === state.messages ? state : { ...state, messages };
    }

    case Action.SEND_FAILED: {
      // A message that never reached the agent must not sit in the transcript
      // looking exactly like one that did. Pull the row and hand the text back
      // to the composer, the same move STOPPED makes with a queued message:
      // losing what someone typed is worse than any error copy, and a row that
      // reads as sent is worse than both.
      //
      // Only text comes back. `content` is an image for an attachment, which
      // no text box can hold, so that case keeps its row and the Retry button
      // on the error bubble instead — the one affordance that can resend it.
      const returnable = typeof action.content === "string" && Boolean(action.content.trim());
      const released = releaseQueued(state.messages, action.clientId);
      const kept =
        returnable && action.clientId
          ? released.filter((m) => !(m.role === Row.USER && m.clientId === action.clientId))
          : released;
      return {
        ...state,
        isAgentTyping: false,
        phase: state.phase === Phase.CHATTING ? Phase.READY : state.phase,
        draft: returnable
          ? { text: action.content, key: (state.draft?.key || 0) + 1 }
          : state.draft,
        messages: [
          ...kept,
          {
            role: Row.SEND_ERROR,
            // Through the same translator every other failure uses. Raw
            // `err.message` here was "Message failed: 500" and "Failed to
            // fetch" — a status code in the user's face, and the one string
            // that most often means "the server is not running".
            text: friendlyErrorMessage(action.error || "", action.code),
            content: returnable ? null : action.content ?? null,
            code: action.code || "",
          },
        ],
      };
    }

    case Action.ANSWER_SENT: {
      const pauses = state.pauses.filter((p) => !samePause(p, action.pause));
      const id = action.pause?.interrupt_id;
      // The card does not vanish on its answer: it stays in the transcript,
      // where it was asked, showing what was chosen. A card that disappears
      // leaves nothing to say the click landed, and a reopened thread draws
      // the same row from the stored answer (lib/agentHistory.js).
      const messages =
        action.pause && action.answers !== undefined
          ? [
              ...closeStreaming(withoutPauseAnswer(state.messages, action.pause), action.at),
              { role: Row.PAUSE_ANSWER, pause: action.pause, answers: action.answers, at: action.at || undefined },
            ]
          : state.messages;
      return {
        ...state,
        pauses,
        messages,
        answered: id ? [...(state.answered || []), id] : state.answered,
        // More cards to answer, or the run resumes: as the pipeline if it has
        // not opened yet, as a chat turn if it has.
        phase: pauses.length ? Phase.QUESTIONS : state.opened ? Phase.CHATTING : Phase.PIPELINE,
        isAgentTyping: !pauses.length && state.opened,
      };
    }

    case Action.ANSWER_FAILED:
      return {
        ...state,
        answered: (state.answered || []).filter((id) => id !== action.pause?.interrupt_id),
        isAgentTyping: false,
        pauses: [action.pause, ...state.pauses.filter((p) => !samePause(p, action.pause))],
        phase: Phase.QUESTIONS,
        messages: [
          // The answer never arrived, so the row that said it had comes out
          // and the card is back, waiting.
          ...withoutPauseAnswer(state.messages, action.pause),
          // The reason, when there is one, is already a whole sentence (the
          // hook's own, or the provider's); prefixing it made two sentences
          // with two dashes. Without one, the generic line.
          { role: Row.SEND_ERROR, text: action.error ? friendlyErrorMessage(action.error) : ANSWER_DROPPED, content: null },
        ],
      };

    case Action.APPEND_MESSAGE:
      return { ...state, messages: [...closeStreaming(state.messages), action.message] };

    case Action.STOPPED: {
      // A message still marked queued never reached the model: it comes out
      // of the transcript and back into the composer, not into the void.
      const queued = state.messages.filter((m) => m.role === Row.USER && m.queued);
      const kept = queued.length ? state.messages.filter((m) => !(m.role === Row.USER && m.queued)) : state.messages;
      const draft = queued.length
        ? { text: queued.map((m) => m.text).filter(Boolean).join("\n\n"), key: (state.draft?.key || 0) + 1 }
        : state.draft;
      return {
        ...state,
        isAgentTyping: false,
        messages: closeStreaming(kept),
        draft,
        retrying: null,
        phase: action.keepReady ? Phase.READY : Phase.FAILED,
        // Until the turn's stop marker arrives, its late words are ignored.
        halted: Boolean(action.halt),
        error: action.keepReady ? state.error : STOPPED,
        errorCode: action.keepReady ? state.errorCode : ErrorCode.CANCELLED,
        errorRetryable: true,
      };
    }

    case Action.UNHALT:
      return state.halted ? { ...state, halted: false } : state;

    case Action.RECONNECTING:
      return { ...state, reconnecting: action.value, isAgentTyping: action.value ? false : state.isAgentTyping };

    case Action.FAILED:
      return {
        ...state,
        reconnecting: false,
        isAgentTyping: false,
        retrying: null,
        error: action.error,
        errorCode: action.code || "",
        errorRetryable: true,
        phase: Phase.FAILED,
      };

    case Action.RESET:
      return { ...initialAgentState, suppressThinking: action.suppressThinking || false };

    default:
      return state;
  }
}

/** Convenience for tests and callers replaying a recorded stream. */
export function replayEvents(events, state = initialAgentState, at = 0) {
  return events.reduce((s, event) => reduceAgentSession(s, { type: Action.EVENT, event, at }), state);
}

/** What a card settles with when the person wrote instead of answering it:
 *  the same value the backend resumes the run with (`WROTE_INSTEAD` in
 *  backend/agents/core/session.py), so a reopened thread draws it the same. */
export const PASSED_ON = Object.freeze({ skipped: true, wrote_instead: true });

/**
 * The cards a sent message passed on. A message always wins: typing while a
 * card waits (a question, an offer to connect, an account pick, an approval)
 * answers it with the message, the backend passes on every card (`skipped`
 * on the message's reply) and Duct reads the message next. Before, only an
 * offer to connect gave way, and a comment sat "queued" behind a question
 * that only a click could end.
 */
export function cardsPassedOn(pauses, sent) {
  if (!sent?.skipped?.length) return [];
  return [...(pauses || [])];
}

/**
 * The card a message typed before it should pass on, or null. The other
 * order of the same rule: a message sent while the agent worked waits for
 * its next model call, and when the agent parked on a card first, the
 * message sat "Queued" above a question that ignored it, until a click
 * (2026-12-14). A user row still marked queued is one the model has not
 * read, so the card steps aside and the message is read instead. A card
 * re-raised on a reopened thread (`replay`) has no such message behind it.
 */
export function cardBehindAMessage(state) {
  const pause = state?.pauses?.[0];
  if (!pause || pause.replay) return null;
  if ((state.answered || []).includes(pause.interrupt_id)) return null;
  return state.messages?.some((m) => m.role === Row.USER && m.queued) ? pause : null;
}

export function isPauseEvent(event) {
  return PAUSE_EVENTS.includes(event?.event);
}

// ---------------------------------------------------------------------------
// Friendly errors — the code picks the copy; the text is a fallback
// ---------------------------------------------------------------------------

/** What the user can do about a failure — decides the button under it. */
export const ErrorAction = Object.freeze({
  RETRY:       "retry",        // try the same thing again
  SETTINGS:    "settings",     // the model or key is the problem
  CONNECTIONS: "connections",  // a connector needs attention
  FRESH:       "fresh",        // this conversation cannot continue; a new one can
  NONE:        "none",
});

// Every sentence below is a `msg` descriptor, not a string: this module has
// no React and no locale, so it hands the words to the component, which
// renders them with `errorText(i18n, …)`. The literal-string check cannot see
// a string in an object literal, which is how these shipped in English in
// every language until the 2026-10-25 harness review.
const STOPPED = msg`Stopped.`;
const UNKNOWN_FAILURE = msg`The run stopped without saying why. Try again.`;
/** The fallback when a turn fails without a sentence of its own. Exported for
 *  the history mapper, so a replayed failure says the same thing. */
export const TURN_FAILED = msg`That turn failed. Try again.`;
const ANSWER_DROPPED = msg`Your answer didn't go through — the network dropped it.`;

const ERROR_COPY = Object.freeze({
  [ErrorCode.RATE_LIMITED]:        { text: msg`The model provider is rate limiting us. Wait a minute, then try again.`, action: ErrorAction.RETRY },
  [ErrorCode.OVERLOADED]:          { text: msg`The model provider is overloaded right now. Try again in a moment.`, action: ErrorAction.RETRY },
  [ErrorCode.UPSTREAM_ERROR]:      { text: msg`The model provider returned an error. Try again.`, action: ErrorAction.RETRY },
  [ErrorCode.TIMEOUT]:             { text: msg`The model took too long to answer. Try again.`, action: ErrorAction.RETRY },
  [ErrorCode.NETWORK]:             { text: msg`Couldn't reach the model provider. Check your connection and try again.`, action: ErrorAction.RETRY },
  [ErrorCode.AUTH]:                { text: msg`The model provider rejected the API key. Check it under Settings → Models & providers.`, action: ErrorAction.SETTINGS },
  [ErrorCode.PERMISSION]:          { text: msg`This API key isn't allowed to use that model. Pick another under Settings → Models & providers.`, action: ErrorAction.SETTINGS },
  [ErrorCode.MODEL_NOT_FOUND]:     { text: msg`That model isn't available on this provider. Pick another under Settings → Models & providers.`, action: ErrorAction.SETTINGS },
  // The model answered that it will not. The same words get the same answer,
  // so the ways on are other words or another model: no Retry button.
  [ErrorCode.REFUSED]:             { text: msg`The model declined this request. Try wording it differently, or switch to another model under Settings → Models & providers.`, action: ErrorAction.SETTINGS },
  [ErrorCode.CONTEXT_WINDOW]:      { text: msg`This conversation no longer fits the model's context, even after summarising it. Start fresh, or pick a model with a bigger window.`, action: ErrorAction.FRESH },
  [ErrorCode.BAD_REQUEST]:         { text: msg`The model provider rejected the request. Try rephrasing.`, action: ErrorAction.NONE },
  [ErrorCode.CONNECTOR_EXPIRED]:   { text: msg`A connected account needs reconnecting before the agent can read it.`, action: ErrorAction.CONNECTIONS },
  [ErrorCode.CONNECTOR_FORBIDDEN]: { text: msg`A connected account doesn't have access to that data. Check its permissions in the Toolbox.`, action: ErrorAction.CONNECTIONS },
  // A clone's TikTok could not be read. Retrying the same link rarely helps
  // (private, deleted, taken down), so the way on is another link.
  [ErrorCode.REFERENCE_UNAVAILABLE]: { text: msg`Duct couldn't read that TikTok. Check it opens in a browser without signing in, or try another post.`, action: ErrorAction.NONE },
  [ErrorCode.CANCELLED]:           { text: STOPPED, action: ErrorAction.RETRY },
  [ErrorCode.UNKNOWN]:             { text: UNKNOWN_FAILURE, action: ErrorAction.RETRY },
});

/** The action a failure with this code deserves. No code means the old
 *  behaviour: offer a retry. */
export function errorAction(code) {
  return ERROR_COPY[code]?.action || ErrorAction.RETRY;
}

/**
 * Translate a failure into something a user can act on. With an `ErrorCode`
 * the copy comes from the table above and the text is ignored — that is what
 * makes it stable across providers. Without one, the raw text is pattern
 * matched (the backend before typed codes, a stream error from the browser),
 * and never passes through anything that looks like a traceback or a status
 * code.
 *
 * Returns a `msg` descriptor for anything said in Duct's words, and the
 * provider's own sentence as a string when it is short and plain enough to
 * show. A descriptor handed in (a fallback from the reducer or the hook) goes
 * straight back out. Render the result with `errorText`.
 */
// Said twice below — for a leaked traceback and for a message too technical to
// show — and they are the same claim: ours, logged, and worth one more try.
const SERVER_FAULT = msg`Something broke on our end. It's logged — try again in a moment.`;

export function friendlyErrorMessage(raw, code = "") {
  const known = ERROR_COPY[code];
  if (known) return known.text;
  if (raw && typeof raw === "object") return raw;
  const text = String(raw || "").trim();
  if (!text) return UNKNOWN_FAILURE;

  // Configuration gaps
  if (/ANTHROPIC_API_KEY/i.test(text)) return msg`The assistant isn't connected. Ask your admin to finish setup.`;
  if (/GEMINI_API_KEY/i.test(text)) return msg`Image generation isn't connected yet. Ask your admin to finish setup.`;
  if (/uploads.*disabled/i.test(text)) return msg`Image uploads aren't enabled in this environment.`;
  if (/POSTBRIDGE|post.?bridge.*connect/i.test(text)) return msg`Publishing isn't connected. Ask your admin to set it up.`;

  // Common transient classes
  if (/rate limit|429/i.test(text)) return msg`We're hitting a rate limit — wait a minute and try again.`;
  if (/timeout|timed.?out/i.test(text)) return msg`That took longer than expected. Try again.`;
  if (/network|connection|fetch failed|failed to fetch|ECONNREFUSED/i.test(text)) return msg`Couldn't reach the server. Check your internet and try again.`;

  // Validation
  if (/validation|invalid|missing/i.test(text) && text.length < 200) return msg`Some input wasn't valid — please review and try again.`;

  // Don't leak status codes / file paths / stack traces. The trailing form is
  // what lib/api.js itself throws ("Message failed: 500"), which the leading
  // test missed — a failed send put the bare status on screen.
  if (/^\d{3}\b/.test(text) || /failed:\s*\d{3}\b/i.test(text) || /Traceback|line \d+/i.test(text)) return SERVER_FAULT;

  // Reasonably short, doesn't look technical → pass through.
  if (text.length < 200 && !/^\w+Error:/.test(text)) return text;

  return SERVER_FAULT;
}

/**
 * The words for a failure the reducer stored: a descriptor from the tables
 * above, rendered in the interface language, or the provider's own sentence
 * as it came. Components call this rather than `i18n._` on the value, because
 * a raw sentence with a brace in it (a JSON body quoted by an upstream error)
 * is not an ICU message and must not be parsed as one.
 */
export function errorText(i18n, value) {
  if (!value) return "";
  return typeof value === "string" ? value : i18n._(value);
}
