"use client";

// Shared conversation-history rehydration: persisted agent_events rows →
// chat-bubble message objects. Used by ContentWorkspace and AuditWorkspace on
// resume.
//
// Tool traffic used to be dropped wholesale here ("forensics, not chat"),
// which was right while nothing rendered it and wrong the moment the
// transcript grew activity cards: a reopened thread lost every source the
// agent had read, so the record in the database was better than the record on
// screen. The allowlisted calls (lib/toolActivity.js) come back as the same
// rows they were live; everything else is still dropped, still forensics.

import { msg } from "@lingui/core/macro";
import { AgentEvent, ErrorCode } from "./agentEvents";
import { WHY_CHANGES_APP } from "./ownVersion";
import { Notice, Row, TURN_FAILED, friendlyErrorMessage, planNotice } from "./agentSession";
import { describeContent } from "./attachments";
import { activityCallIndex, activityFromStored, contextActivity, placeStoredActivity } from "./toolActivity";

/** A stored failure becomes the row the live client showed: the turn-failed
 *  bubble with its code (so the action under it is the right one), or, for a
 *  stop, the quiet line the transcript ends on. */
function failureRow(data) {
  const code = data?.code || "";
  if (code === ErrorCode.CANCELLED) {
    return { role: Row.NOTICE, kind: Notice.STOPPED, text: msg`Stopped here — the turn was interrupted.` };
  }
  return {
    role: Row.SEND_ERROR,
    text: friendlyErrorMessage(data?.error || TURN_FAILED, code),
    content: null,
    code,
    retryable: data?.retryable ?? true,
  };
}

// The tools whose result is a change-set card. The card was drawn live from
// EXECUTION_PROPOSED, which is not stored; without this a reopened thread lost
// every review card, and with it the only record on screen of what was decided.
const CHANGE_SET_TOOLS = new Set(["ProposeChanges", "RollbackChangeSet"]);

function changeSetFromStored(e) {
  if (!CHANGE_SET_TOOLS.has(e.data?.name) || e.data?.is_error) return null;
  let result = e.data?.result;
  if (typeof result === "string") {
    try { result = JSON.parse(result); } catch { return null; }
  }
  return result?.change_set_id ? result : null;
}

// The tools that park a run on a card that is not a question, and the pause
// each raises (backend agents/core/connector_tools.py). The card itself is
// not stored: the call it interrupted says what was asked, and the `answer`
// row after it says what the person chose.
const PAUSE_TOOLS = Object.freeze({
  RequestConnection: AgentEvent.CONNECTION_REQUIRED,
  SelectAccount: AgentEvent.ACCOUNT_SELECTION_REQUIRED,
  // Changing how an app works (#982): the call holds the lines the card showed.
  ChangeApp: AgentEvent.TOOL_APPROVAL_REQUIRED,
});

/** Whether a stored call to a pause tool showed a card at all: bringing a
 *  change back (ChangeApp's other use) asks nothing. */
const showedCard = (name, input) => name !== "ChangeApp" || (!input?.bring_back && Array.isArray(input?.what) && input.what.length > 0);

/** The pause a parked call raised, as far as the stored rows can say: the
 *  connector and the agent's reason, and for an account pick the one account
 *  that was chosen (the candidates it was chosen from were never stored).
 *  `card` is what only the card knew, stored beside its answer
 *  (`CARD_FACTS` in backend/agents/core/persistence.py): whether a
 *  connection card asked to sign in again. */
function pauseFromCall(call, answers, card = {}) {
  if (call.event === AgentEvent.TOOL_APPROVAL_REQUIRED) {
    // What Duct added to the card (the app's name, the cost) was not stored: the record is what was asked.
    return { event: call.event, why: WHY_CHANGES_APP, lines: call.input.what.filter((line) => typeof line === "string"), title: "" };
  }
  const connector_id = call.input?.connector_id || "";
  if (call.event === AgentEvent.CONNECTION_REQUIRED) {
    return { event: call.event, connector_id, reason: call.input?.reason || "", ...(card.reconnect ? { reconnect: true } : {}) };
  }
  const account_id = answers.account_id || "";
  return {
    event: call.event,
    connector_id,
    candidates: account_id ? [{ account_id, account_name: answers.account_name || "" }] : [],
  };
}

/** An answer that is a decision on a card (connect, skip, approve, an account)
 *  rather than words: it carries a flag or an account, never a sentence. */
function isDecision(answers) {
  return "account_id" in answers || Object.values(answers).some((v) => typeof v === "boolean");
}

/** The last segment of `sessionId`'s run these stored rows cover, or 0.
 *
 *  The recorder stamps every live event with the segment it belongs to and
 *  writes the same number on the rows a segment leaves. A tab that left a
 *  run behind hydrates the rows, then reattaches to the live stream from the
 *  segment after this one, so the backlog the backend buffered is not drawn
 *  on top of the replies it already produced. */
export function hydratedThroughSegment(events, sessionId) {
  if (!sessionId) return 0;
  let through = 0;
  for (const e of events || []) {
    const segment = e?.data?.segment;
    if (e?.data?.session === sessionId && Number.isInteger(segment) && segment > through) through = segment;
  }
  return through;
}

export function mapEventsToMessages(events) {
  const out = [];
  // A helper's own calls, held until its row arrives (placeStoredActivity).
  const helperCalls = new Map();
  const calls = activityCallIndex(events);
  let pendingThinking = "";
  // The model each run started on, from the CONTEXT row the runner writes
  // before its first call. A later run on a different model gets the same
  // divider the live transcript draws.
  let lastModel = "";
  let lastPlan = "";
  // What the thread is parked on as the rows go by: a question not yet
  // answered (and where its row sits), or a call that pauses on a card.
  let openQuestion = null;
  let openCall = null;
  // The row's clock is when it was written, so a reopened thread shows the
  // same "2 days ago" on hover that the live one would have.
  const stamp = (e) => (e.created_at ? { at: Date.parse(e.created_at) || undefined } : {});
  for (const e of events || []) {
    switch (e.kind) {
      case "user": {
        // A message typed while a card waited starts a new turn: the card was
        // never answered, so a later answer is not about it.
        openQuestion = null;
        openCall = null;
        const { text, attachments } = describeContent(e.data?.content);
        const pin = e.data?.pin;
        out.push({ role: "user", text, ...(attachments.length ? { attachments } : {}), ...(pin ? { pin } : {}), ...stamp(e) });
        break;
      }
      case "pin_resolved": {
        // A comment pin's thread marked done (lib/pins.js): every row of it
        // carries the mark, as the live reducer does.
        const id = e.data?.thread_id;
        for (let i = 0; i < out.length; i += 1) {
          if (out[i].pin?.thread_id === id) out[i] = { ...out[i], pin: { ...out[i].pin, resolved: true } };
        }
        break;
      }
      case "thinking":
        pendingThinking = e.data?.text || "";
        break;
      case "assistant":
        out.push({ role: "assistant", text: e.data?.text || "", thinking: pendingThinking || undefined, ...stamp(e) });
        pendingThinking = "";
        break;
      case "compacted":
        // The sizes are gone with the run; the divider says it happened and
        // keeps the summary, which is the part a reader can still use.
        if (pendingThinking) { out.push({ role: "assistant", text: "", thinking: pendingThinking }); pendingThinking = ""; }
        out.push({ role: Row.NOTICE, kind: Notice.COMPACTED, before: null, after: null, summary: e.data?.summary || "" });
        break;
      case "question": {
        const qs = (e.data?.questions || []).map((q) => q?.question).filter(Boolean).join(" · ");
        if (pendingThinking) { out.push({ role: "assistant", text: "", thinking: pendingThinking }); pendingThinking = ""; }
        if (qs) {
          // Until it is answered this is all a reopened thread can say; the
          // card itself comes back from the thread's state while it waits.
          out.push({ role: "assistant", text: `**Quick question:** ${qs}` });
          openQuestion = { index: out.length - 1, questions: e.data.questions };
        }
        break;
      }
      case "tool_use":
        if (PAUSE_TOOLS[e.data?.name] && showedCard(e.data.name, e.data.input)) {
          openCall = { id: e.data.tool_use_id || "", event: PAUSE_TOOLS[e.data.name], input: e.data.input };
        }
        break;
      case "answer": {
        const answers = e.data?.answers && typeof e.data.answers === "object" ? e.data.answers : {};
        // The same row the live transcript kept when the card was answered
        // (Row.PAUSE_ANSWER): the card, showing what was chosen. An answered
        // question takes the place of its "Quick question" line.
        if (openQuestion) {
          out[openQuestion.index] = {
            role: Row.PAUSE_ANSWER,
            pause: { event: AgentEvent.QUESTIONS_REQUIRED, questions: openQuestion.questions },
            answers,
            ...stamp(e),
          };
          openQuestion = null;
          break;
        }
        if (openCall) {
          const card = e.data?.card && typeof e.data.card === "object" ? e.data.card : {};
          out.push({ role: Row.PAUSE_ANSWER, pause: pauseFromCall(openCall, answers, card), answers, ...stamp(e) });
          openCall = null;
          break;
        }
        // A decision with no card to draw it on (an approval: the tool's own
        // row says whether it ran) is not something the person typed. It used
        // to come back as a bubble reading "true".
        if (isDecision(answers)) break;
        const ans = Object.values(answers).filter(Boolean).join(", ");
        if (ans) out.push({ role: "user", text: ans });
        break;
      }
      case "context": {
        const model = e.data?.model || "";
        if (model && lastModel && model !== lastModel) {
          out.push({ role: Row.NOTICE, kind: Notice.MODEL, label: e.data?.model_label || model, model, from: lastModel });
        }
        if (model) lastModel = model;
        const plan = planNotice(e.data, lastPlan);
        if (plan) { out.push(plan.row); lastPlan = plan.key; }
        // The same "Read project context" row the run drew live, from the
        // row it recorded at the same moment.
        const activity = contextActivity(e.data, e.seq != null ? `context-${e.seq}` : "");
        if (activity) out.push({ role: Row.ACTIVITY, activity });
        break;
      }
      case "memory_recalled":
        if (e.data?.memories?.length) out.push({ role: Row.MEMORY_RECALL, memories: e.data.memories });
        break;
      case "memory_written": {
        // Several writes in one turn collapse into one line, as they do live.
        const last = out[out.length - 1];
        if (!e.data?.memory) break;
        if (last?.role === Row.MEMORY_NOTE) last.memories = [...last.memories, e.data.memory];
        else out.push({ role: Row.MEMORY_NOTE, memories: [e.data.memory] });
        break;
      }
      case "tool_result": {
        if (openCall && openCall.id === (e.data?.tool_use_id || "")) openCall = null;
        const card = changeSetFromStored(e);
        if (card) {
          // Same upsert-by-id as live: a rollback's result replaces the card
          // it acted on rather than drawing a second one to approve.
          const at = out.findIndex((m) => m.role === Row.CHANGE_SET_CARD && m.changeSet?.change_set_id === card.change_set_id);
          if (at >= 0) out[at] = { role: Row.CHANGE_SET_CARD, changeSet: card };
          else out.push({ role: Row.CHANGE_SET_CARD, changeSet: card });
          break;
        }
        const activity = activityFromStored(e, calls);
        if (activity) {
          const placed = placeStoredActivity(out, activity, (a) => ({ role: Row.ACTIVITY, activity: a }), (m) => m.role === Row.ACTIVITY, helperCalls);
          out.length = 0;
          out.push(...placed);
        }
        break;
      }
      case "failure":
        if (pendingThinking) { out.push({ role: "assistant", text: "", thinking: pendingThinking }); pendingThinking = ""; }
        out.push(failureRow(e.data));
        break;
      default:
        break;
    }
  }
  if (pendingThinking) out.push({ role: "assistant", text: "", thinking: pendingThinking });
  return out;
}
