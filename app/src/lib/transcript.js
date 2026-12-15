/**
 * How a transcript's rows are arranged for reading. Pure: no React, no clock.
 *
 * The reducer keeps one row per thing that happened, and must: hydration,
 * replay and the streaming tail all index into that list. What a reader wants
 * is coarser. Seven tool calls in a row are one act ("it read four sources"),
 * and once the answer is on the page nobody needs the seven lines above it,
 * only a way back to them. So the arranging is done here, at render:
 *
 * - a run of activity and recall rows becomes one **burst**;
 * - a burst is **settled** once something follows it or the run has stopped,
 *   which is when the chat folds it to one line (`workspace/WorkBurst`);
 * - the reasoning of the reply right after a settled burst joins it, so there
 *   is one place to look for how the answer was reached;
 * - a pull that stopped to have the account chosen and then went through is
 *   one row saying so, not a red failure above a success;
 * - what Duct did to the thread while the agent worked (a memory written, the
 *   history compacted, the model switched) is a **note** in the burst it
 *   happened in, not a row of its own: the work stays one line, and a
 *   compaction between two runs of tool calls no longer cuts them into two
 *   bursts. A note with no work beside it is drawn as its own row, as before.
 *
 * - a model switch is drawn once something ran on the new model: opening a
 *   thread picks a model without running it, and that is not news.
 *
 * `burstFacts` is what the folded line says, as facts and counts. The words
 * are the component's, because this module runs under plain Node in tests
 * (the `lib/desk.js` rule: return codes and facts, never a sentence).
 */

import { ActivityKind } from "./agentEvents";
import { Notice, Row } from "./agentSession";
import { StepStatus } from "./agentSteps";
import { CONNECTED_DECISIONS } from "./toolActivity";

// A burst of this many rows or more folds once settled. One row is already
// one line; folding it would only add a click.
export const FOLD_MIN = 2;

// The verifier sub-agent (backend `agents/insights/subagents/verify.py`).
export const VERIFY_SUBAGENT = "verify";

// A pull that found several accounts and none chosen: a question for the
// person, answered on the card below it, not a failure of the source.
export const NEEDS_ACCOUNT = "needs_account";

const BURST_ROLES = new Set([Row.ACTIVITY, Row.MEMORY_RECALL]);
// Notices that are facts about the work, kept with it (see the header).
const NOTE_NOTICES = new Set([Notice.COMPACTED, Notice.MODEL]);

/** Whether a row is a note: something Duct did to the thread mid-work. */
export function isNote(msg) {
  if (msg?.role === Row.MEMORY_NOTE) return Boolean(msg.memories?.length);
  return msg?.role === Row.NOTICE && NOTE_NOTICES.has(msg.kind);
}

// One object per recall row and per merged pull, kept across arrangements:
// the chat arranges on every streamed token, and a burst is "the same burst"
// to its memo only while it holds the same entry objects.
const recallEntries = new WeakMap();
const mergedPulls = new WeakMap();
const noteEntries = new WeakMap();

function noteEntry(msg, index) {
  let entry = noteEntries.get(msg);
  if (!entry) {
    entry = { id: `note-${index}`, note: msg };
    noteEntries.set(msg, entry);
  }
  return entry;
}

function recallEntry(msg, index) {
  let entry = recallEntries.get(msg);
  if (!entry) {
    entry = { id: `recall-${index}`, recall: msg.memories || [] };
    recallEntries.set(msg, entry);
  }
  return entry;
}

function isPull(entry) {
  return entry?.kind === ActivityKind.DATA;
}

/** True for a row the person decided (a skip, a held approval) or that is
 *  waiting on their choice of account: neither is a failure to paint red. */
export function isQuietOutcome(activity) {
  return CONNECTED_DECISIONS.has(activity?.reason) || activity?.reason === NEEDS_ACCOUNT;
}

/** A row that failed, as a reader means it. */
export function isFailure(activity) {
  return activity?.status === StepStatus.ERROR && !isQuietOutcome(activity);
}

/**
 * "Asked which account, then pulled" as one row.
 *
 * Before Duct chose a lone account by itself, a first pull came back
 * `needs_account`, the account was chosen, and the same pull ran again. Stored
 * threads still hold that pair, and a project with several accounts still
 * produces it. The first row is dropped and the second says an account was
 * chosen on the way (`meta.account_step`).
 */
function settleAccountSteps(entries) {
  let out = null;
  entries.forEach((entry, i) => {
    const waited = isPull(entry) && entry.reason === NEEDS_ACCOUNT;
    const laterIndex = waited
      ? entries.findIndex((e, j) => j > i && isPull(e) && e.source === entry.source && e.status === StepStatus.SUCCESS)
      : -1;
    if (laterIndex === -1) return;
    out = out || [...entries];
    out[i] = null;
    const later = entries[laterIndex];
    if (later.meta?.account || later.meta?.account_step) return;
    let merged = mergedPulls.get(later);
    if (!merged) {
      merged = { ...later, meta: { ...later.meta, account_step: true } };
      mergedPulls.set(later, merged);
    }
    out[laterIndex] = merged;
  });
  return out ? out.filter(Boolean) : entries;
}

/** The reasoning of the reply after a burst, once it is over. While it is
 *  still being thought the reply shows it live, with its clock. */
function finishedReasoning(next) {
  if (next?.role !== Row.ASSISTANT || !next.thinking) return null;
  if (next.streaming && !next.text) return null;
  return { text: next.thinking, startedAt: next.thinkingStartedAt || null, endedAt: next.thinkingEndedAt || null };
}

const isSwitch = (msg) => msg?.role === Row.NOTICE && msg.kind === Notice.MODEL;

/**
 * The positions of the switches to leave out.
 *
 * A thread opened on another model than it last ran on says so at once, and
 * said it again on every reload, under a finished answer. Only the last switch
 * before some work is a fact about the work, and only when it ends on another
 * model than the last work ran on (`from` the first of them).
 */
function idleSwitches(messages) {
  const idle = new Set();
  let held = [];
  messages.forEach((msg, i) => {
    if (isSwitch(msg)) held.push(i);
    else if (msg?.role !== Row.NOTICE && held.length) {
      const last = held.pop();
      const from = messages[held.length ? held[0] : last].from;
      held.forEach((at) => idle.add(at));
      if (from && from === messages[last].model) idle.add(last);
      held = [];
    }
  });
  held.forEach((at) => idle.add(at));
  return idle;
}

/**
 * The reducer's rows → what the chat draws, in order: a row as it was, or
 * `{ burst, key, entries, settled, reasoning }`. A reply whose reasoning went
 * into the burst before it comes back as `{ ...row, reasoningShown: true }`,
 * cached so its memo holds.
 *
 * `working` is whether the agent is mid-turn: the last burst of a running
 * turn stays open, row by row, because that is what is happening now.
 */
export function arrangeTranscript(messages, { working = false } = {}) {
  const grouped = [];
  // Notes seen before any work, waiting to learn whether work follows them.
  let waiting = [];
  const flush = () => {
    waiting.forEach(({ msg }) => grouped.push(msg));
    waiting = [];
  };
  const idle = idleSwitches(messages || []);
  (messages || []).forEach((msg, index) => {
    if (idle.has(index)) return;
    const last = grouped[grouped.length - 1];
    if (isNote(msg)) {
      if (last?.burst && !waiting.length) last.entries.push(noteEntry(msg, index));
      else waiting.push({ msg, index });
      return;
    }
    if (!BURST_ROLES.has(msg?.role)) {
      flush();
      grouped.push(msg);
      return;
    }
    const entry = msg.role === Row.ACTIVITY ? msg.activity : recallEntry(msg, index);
    if (!entry) return;
    const notes = waiting.map(({ msg: note, index: at }) => noteEntry(note, at));
    waiting = [];
    if (last?.burst) last.entries.push(...notes, entry);
    else grouped.push({ burst: true, entries: [...notes, entry] });
  });
  flush();

  const out = [];
  grouped.forEach((item, i) => {
    if (!item.burst) {
      const before = out[out.length - 1];
      out.push(before?.burst && before.reasoning ? withReasoningShown(item) : item);
      return;
    }
    const entries = settleAccountSteps(item.entries);
    const settled = i < grouped.length - 1 || !working;
    out.push({
      burst: true,
      key: entries[0]?.id || `burst-${i}`,
      entries,
      settled,
      reasoning: settled ? finishedReasoning(grouped[i + 1]) : null,
    });
  });
  return out;
}

const shownRows = new WeakMap();

function withReasoningShown(row) {
  let shown = shownRows.get(row);
  if (!shown) {
    shown = { ...row, reasoningShown: true };
    shownRows.set(row, shown);
  }
  return shown;
}

function windowOf(entry) {
  const from = entry.meta?.date_from || "";
  const to = entry.meta?.date_to || "";
  return from ? `${from}|${to}` : "";
}

/**
 * What a folded burst can say in one line.
 *
 *   sources  connector ids read, each once, in the order they were read
 *   window   { from, to } when every pull that has a window has the same one
 *   tally    the verifier's count (`verifyTally`), or null
 *   failed   how many rows failed
 *   steps    how many rows of work there are (notes are not steps)
 *   tools    the connected tools' servers used, each once
 *   remembered  how many memories the burst wrote
 *   model    the model the burst switched to, or ""
 */
export function burstFacts(entries) {
  const sources = [];
  const tools = [];
  const windows = new Set();
  let failed = 0;
  let tally = null;
  let remembered = 0;
  let model = "";
  let steps = 0;
  for (const entry of entries || []) {
    if (entry.note) {
      if (entry.note.role === Row.MEMORY_NOTE) remembered += entry.note.memories.length;
      if (entry.note.kind === Notice.MODEL) model = entry.note.label || entry.note.model || model;
      continue;
    }
    steps += 1;
    if (entry.recall) continue;
    if (entry.kind === ActivityKind.CONNECTED_TOOL && !entry.meta?.listing) {
      const server = entry.subtitle || entry.source;
      if (server && !tools.includes(server)) tools.push(server);
    }
    if (isFailure(entry)) failed += 1;
    if (isPull(entry) && entry.status !== StepStatus.ERROR) {
      if (entry.source && !sources.includes(entry.source)) sources.push(entry.source);
      const key = windowOf(entry);
      if (key) windows.add(key);
    }
    if (entry.kind === ActivityKind.SUBAGENT && entry.title === VERIFY_SUBAGENT && entry.status === StepStatus.SUCCESS) {
      tally = verifyTally(entry.meta?.report || entry.meta?.summary || "") || tally;
    }
  }
  let window = null;
  if (windows.size === 1) {
    const [from, to] = [...windows][0].split("|");
    window = { from, to };
  }
  return { sources, window, tally, failed, steps, tools, remembered, model };
}

/** What makes two steps the same act on a folded line, so "Checked
 *  connected tools · Checked connected tools" is said once. */
export function stepKey(entry) {
  if (entry.kind === ActivityKind.CONNECTED_TOOL) return entry.meta?.listing ? "tools:listing" : `tools:${entry.subtitle || entry.source}`;
  if (entry.kind === ActivityKind.DATA) return `data:${entry.source}`;
  return `${entry.kind}:${entry.tool || ""}:${entry.title || ""}`;
}

/** The steps a folded line names: work only, each act once, in order. */
export function namedSteps(entries, limit) {
  const seen = new Set();
  const out = [];
  for (const entry of entries || []) {
    if (entry.note || entry.recall) continue;
    const key = stepKey(entry);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(entry);
    if (out.length >= limit) break;
  }
  return out;
}

const TRUST_LIST = /trust these numbers/i;
const GAP_LIST = /could not verify/i;
const BULLET = /^\s*(?:[-*•]|\d+[.)])\s+(.*\S)\s*$/;
const EMPTY_ITEM = /^[*_`\s]*(?:none|nothing|n\/a|no gaps?)\b/i;

/**
 * The verifier ends on two lists, "Trust these numbers" and "Could not
 * verify" (its prompt asks for exactly those). This counts them:
 * `{ matched, unchecked }`, or null when the report has no first list to
 * count, in which case the row says the report's own first line instead.
 */
export function verifyTally(report) {
  let section = "";
  let matched = 0;
  let unchecked = 0;
  for (const line of String(report || "").split(/\r?\n/)) {
    if (TRUST_LIST.test(line)) {
      section = "trust";
      continue;
    }
    if (GAP_LIST.test(line)) {
      section = "gaps";
      continue;
    }
    const item = BULLET.exec(line);
    if (!item || EMPTY_ITEM.test(item[1])) continue;
    if (section === "trust") matched += 1;
    if (section === "gaps") unchecked += 1;
  }
  return matched ? { matched, unchecked } : null;
}

const HEADING = /^\s{0,3}#{1,6}\s+/;

/** A model's markdown as one plain line: its first line of substance, with
 *  the marks (`###`, `**`, a bullet) taken off. A row is one line of words. */
export function plainLine(markdown) {
  const lines = String(markdown || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const first = lines.find((line) => !HEADING.test(line)) || lines[0] || "";
  return first
    .replace(HEADING, "")
    .replace(/^(?:[-*•]|\d+[.)])\s+/, "")
    .replace(/(\*\*|__|\*|`)/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
