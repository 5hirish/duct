/**
 * Comment pins: a comment a person drops on one part of an artifact.
 *
 * A pin is a chat message with an address (backend/agents/core/pins.py): the
 * artifact, the block of its layout, the JSON Pointer that block draws from,
 * and where on the block the click landed. Nothing here stores anything: a
 * thread is read off the transcript the session already keeps. The comment is
 * a user row carrying `pin`; the reply is the assistant rows after it, up to
 * the person's next message; a resolve marks every row of the thread.
 *
 * Pure functions, so the reducer, the history reader and the layer share one
 * reading and vitest covers it without a browser.
 */

// The transcript's row roles (Row in lib/agentSession.js, which imports this
// module, so the two strings are written here rather than imported).
const USER = "user";
const ASSISTANT = "assistant";

/** The JSON Pointer a layout block draws from: its `when`, else its first binding. */
export function blockPointer(block) {
  if (!block || typeof block !== "object") return "";
  const own = block.when?.["@path"];
  if (typeof own === "string") return own;
  for (const [key, value] of Object.entries(block)) {
    if (key === "children") continue;
    const path = value && typeof value === "object" ? value["@path"] : undefined;
    if (typeof path === "string") return path;
  }
  return "";
}

/** A thread id the backend accepts: short, opaque, unique enough per conversation. */
export function newThreadId(now = Date.now(), random = Math.random) {
  return `pin-${now.toString(36)}-${Math.floor(random() * 1e9).toString(36)}`;
}

/** Where on a block a click landed, as fractions, so a pin survives a resize. */
export function placeOn(rect, clientX, clientY) {
  const clamp = (n) => Math.round(Math.min(1, Math.max(0, n)) * 1000) / 1000;
  const width = rect.width || 1;
  const height = rect.height || 1;
  return { x: clamp((clientX - rect.left) / width), y: clamp((clientY - rect.top) / height) };
}

/**
 * The threads in a transcript, in the order they were opened.
 *
 * A pinned user row opens or continues its thread; the assistant rows after
 * it are that thread's reply, until the person writes again. An unpinned
 * message in between ends the reply, so an answer to a chat question is never
 * filed under a pin.
 */
export function pinThreads(messages) {
  const threads = new Map();
  let open = null;
  for (const row of messages || []) {
    if (row?.role === USER) {
      const pin = row.pin;
      if (!pin?.thread_id) {
        open = null;
        continue;
      }
      let thread = threads.get(pin.thread_id);
      if (!thread) {
        thread = { id: pin.thread_id, pin, messages: [], resolved: false };
        threads.set(pin.thread_id, thread);
      }
      thread.resolved = thread.resolved || Boolean(pin.resolved);
      thread.messages.push({ role: USER, text: row.text || "", at: row.at, queued: Boolean(row.queued) });
      open = thread;
      continue;
    }
    if (open && row?.role === ASSISTANT && (row.text || row.streaming)) {
      const last = open.messages[open.messages.length - 1];
      if (last?.role === ASSISTANT) {
        last.text = row.text || last.text;
        last.streaming = Boolean(row.streaming);
      } else {
        open.messages.push({ role: ASSISTANT, text: row.text || "", at: row.at, streaming: Boolean(row.streaming) });
      }
    }
  }
  for (const thread of threads.values()) {
    const last = thread.messages[thread.messages.length - 1];
    thread.waiting = last?.role === USER || Boolean(last?.streaming);
  }
  return [...threads.values()];
}

/** The open threads on one artifact. */
export function threadsOn(messages, artifactId) {
  return pinThreads(messages).filter((t) => !t.resolved && t.pin.artifact_id === artifactId);
}

/** Every row of a thread marked resolved, so the reducer and a reload agree. */
export function markResolved(messages, threadId) {
  let changed = false;
  const out = (messages || []).map((row) => {
    if (row?.pin?.thread_id !== threadId || row.pin.resolved) return row;
    changed = true;
    return { ...row, pin: { ...row.pin, resolved: true } };
  });
  return changed ? out : messages;
}

/** The address the backend takes: every field it bounds, nothing else. */
export function pinPayload(pin) {
  const out = {
    thread_id: pin.thread_id,
    artifact_id: String(pin.artifact_id || "").slice(0, 96),
    block: String(pin.block || "").slice(0, 64),
    pointer: String(pin.pointer || "").slice(0, 200),
    label: String(pin.label || "").slice(0, 120),
    title: String(pin.title || "").slice(0, 160),
  };
  if (Number.isFinite(pin.x)) out.x = pin.x;
  if (Number.isFinite(pin.y)) out.y = pin.y;
  return out;
}
