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
import { ErrorCode } from "./agentEvents";
import { Notice, Row, TURN_FAILED, friendlyErrorMessage, planNotice } from "./agentSession";
import { describeContent } from "./attachments";
import { activityCallIndex, activityFromStored, contextActivity } from "./toolActivity";

/** A stored failure becomes the row the live client showed: the turn-failed
 *  bubble with its code (so the action under it is the right one), or, for a
 *  stop, the quiet line the transcript ends on. */
function failureRow(data) {
  const code = data?.code || "";
  if (code === ErrorCode.CANCELLED) {
    return { role: Row.NOTICE, text: msg`Stopped here — the turn was interrupted.` };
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
  const calls = activityCallIndex(events);
  let pendingThinking = "";
  // The model each run started on, from the CONTEXT row the runner writes
  // before its first call. A later run on a different model gets the same
  // divider the live transcript draws.
  let lastModel = "";
  let lastPlan = "";
  // The row's clock is when it was written, so a reopened thread shows the
  // same "2 days ago" on hover that the live one would have.
  const stamp = (e) => (e.created_at ? { at: Date.parse(e.created_at) || undefined } : {});
  for (const e of events || []) {
    switch (e.kind) {
      case "user": {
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
        if (qs) out.push({ role: "assistant", text: `**Quick question:** ${qs}` });
        break;
      }
      case "answer": {
        const ans = Object.values(e.data?.answers || {}).filter(Boolean).join(", ");
        if (ans) out.push({ role: "user", text: ans });
        break;
      }
      case "context": {
        const model = e.data?.model || "";
        if (model && lastModel && model !== lastModel) {
          out.push({ role: Row.NOTICE, kind: Notice.MODEL, label: e.data?.model_label || model, model });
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
        if (activity) out.push({ role: Row.ACTIVITY, activity });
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
