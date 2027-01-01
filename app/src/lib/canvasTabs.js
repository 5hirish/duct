/**
 * The canvas's open sessions (components/canvas/, /canvas).
 *
 * A tab is a conversation, and which ones are open is the browser's business:
 * nothing here is stored on the server, no table knows a tab exists, and a
 * second device opens its own set. The conversations themselves are the
 * insights agent's and live where they always did.
 *
 * Pure on purpose: every function takes a state and returns the next one, so
 * the rules (never zero tabs, one tab per conversation, a cap) are tested
 * without a browser. Only `readTabs` and `writeTabs` touch storage.
 *
 * A tab is `{ key, conversationId, prompt, ask, postId, docId, about }`. `key` is the tab's own id and
 * never changes, because the workspace mounted under it must not remount when
 * the session it started is given a conversation id. A tab with neither a
 * conversation nor a prompt is blank: it shows the start screen and has
 * spent nothing. A blank one opened from another screen (lib/canvasLinks.js)
 * carries the words already typed (`ask`) and the post or the document they
 * are about (`postId` or `docId`, and its name in `about`), which stay with
 * the tab once it has started.
 */

const KEY = "duct:canvas_tabs";
/** More open sessions than this is a list, not a row of tabs. */
export const MAX_TABS = 8;
const TITLE_CHARS = 48;

export const TabStatus = Object.freeze({
  NEEDS_YOU: "needs_you",
  WORKING: "working",
  IDLE: "",
});

function newKey() {
  try {
    return crypto.randomUUID();
  } catch {
    return `t_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  }
}

function blank() {
  return { key: newKey(), conversationId: "", prompt: "", ask: "", postId: "", docId: "", about: "" };
}

/** One blank tab: the canvas is never without a place to type. */
export function initialTabs() {
  const tab = blank();
  return { tabs: [tab], active: tab.key };
}

/** Whatever was stored, made safe to draw: known fields, a cap, an active
 *  tab that exists, never empty. */
export function normalizeTabs(raw) {
  const tabs = (Array.isArray(raw?.tabs) ? raw.tabs : [])
    .filter((t) => t && typeof t.key === "string" && t.key)
    .map((t) => ({
      key: t.key,
      conversationId: typeof t.conversationId === "string" ? t.conversationId : "",
      prompt: typeof t.prompt === "string" ? t.prompt : "",
      ask: typeof t.ask === "string" ? t.ask : "",
      postId: typeof t.postId === "string" ? t.postId : "",
      docId: typeof t.docId === "string" ? t.docId : "",
      about: typeof t.about === "string" ? t.about : "",
    }))
    .slice(0, MAX_TABS);
  if (tabs.length === 0) return initialTabs();
  const active = tabs.some((t) => t.key === raw?.active) ? raw.active : tabs[0].key;
  return { tabs, active };
}

export function isBlank(tab) {
  return !tab?.conversationId && !tab?.prompt;
}

/** Blank with nothing typed for the person either: free to be filled. */
function isSpare(tab) {
  return isBlank(tab) && !tab.ask && !tab.postId && !tab.docId;
}

export function activeTab(state) {
  return state.tabs.find((t) => t.key === state.active) || state.tabs[0];
}

export function canOpenMore(state) {
  return state.tabs.length < MAX_TABS;
}

export function selectTab(state, key) {
  return state.tabs.some((t) => t.key === key) ? { ...state, active: key } : state;
}

/** A new blank tab, or the blank one already open: two empty start screens
 *  are one too many. */
export function openBlank(state) {
  const existing = state.tabs.find(isSpare);
  if (existing) return { ...state, active: existing.key };
  if (!canOpenMore(state)) return state;
  const tab = blank();
  return { tabs: [...state.tabs, tab], active: tab.key };
}

/**
 * Where /canvas lands. The address names the thread on screen (`?c=`), so a
 * reload stays on it; a bare /canvas, the sidebar's link, is the canvas home
 * (the blank tab with what to pick up), with the open tabs kept in the strip.
 * It used to reopen the last tab, so the sidebar never reached home.
 */
export function landOn(state, thread) {
  return thread ? openConversation(state, thread) : openBlank(state);
}

/** A stored conversation in a tab: the one it already has, the blank one if
 *  there is one to fill, otherwise a new tab. */
export function openConversation(state, conversationId) {
  if (!conversationId) return state;
  const open = state.tabs.find((t) => t.conversationId === conversationId);
  if (open) return { ...state, active: open.key };
  const spare = state.tabs.find(isSpare);
  if (spare) {
    return {
      tabs: state.tabs.map((t) => (t.key === spare.key ? { ...t, conversationId } : t)),
      active: spare.key,
    };
  }
  if (!canOpenMore(state)) return state;
  const tab = { ...blank(), conversationId };
  return { tabs: [...state.tabs, tab], active: tab.key };
}

/**
 * A tab opened from another screen, with the request typed and waiting: the
 * tab already on that post, the same request left unsent, the blank tab, or a
 * new one. At the cap the oldest tab in the background makes room, because
 * the person just pressed a button and nothing happening is not an answer;
 * closing a tab never stops its run and the session stays in the list.
 * With `start` the request was sent where it was typed, so its tab is a
 * session from the first render: the blank tab, or a new one.
 */
export function openRequest(state, { ask = "", postId = "", docId = "", start = false }) {
  // Sent on the screen it came from (`sendToCanvas` in lib/canvasLinks.js):
  // the tab opens running, and the same words sent again are a second run.
  // Home's box used to reopen the earlier chat for a question asked twice.
  const sent = start ? ask.trim() : "";
  const request = sent ? { prompt: sent, postId, docId } : { ask, postId, docId };
  // A post has one chat; a document is asked about afresh each time.
  const open = sent ? null : state.tabs.find((t) => (postId ? t.postId === postId : isBlank(t) && !t.postId && t.docId === docId && t.ask === ask));
  if (open) return { ...state, active: open.key };
  const spare = state.tabs.find(isSpare);
  if (spare) {
    return { tabs: state.tabs.map((t) => (t.key === spare.key ? { ...t, ...request } : t)), active: spare.key };
  }
  const tab = { ...blank(), ...request };
  const oldest = state.tabs.find((t) => t.key !== state.active);
  const kept = canOpenMore(state) ? state.tabs : state.tabs.filter((t) => t !== oldest);
  return { tabs: [...kept, tab], active: tab.key };
}

/** The post or document a blank tab is about was read: its name is the tab's until it has another. */
export function nameTab(state, id, about) {
  const tab = state.tabs.find((t) => t.postId === id || (isBlank(t) && t.docId === id));
  if (!tab || !about || tab.about === about) return state;
  return { ...state, tabs: state.tabs.map((t) => (t === tab ? { ...t, about } : t)) };
}

/** The first message typed on a blank tab: the session it starts. */
export function startTab(state, key, prompt) {
  const text = (prompt || "").trim();
  if (!text) return state;
  return {
    ...state,
    tabs: state.tabs.map((t) => (t.key === key && isBlank(t) ? { ...t, prompt: text } : t)),
  };
}

/** The session a tab started now has a conversation: remember it, so a
 *  reload reopens the thread instead of asking the question again. */
export function adoptConversation(state, key, conversationId) {
  if (!conversationId) return state;
  const tab = state.tabs.find((t) => t.key === key);
  if (!tab || tab.conversationId === conversationId) return state;
  return {
    ...state,
    tabs: state.tabs.map((t) => (t.key === key ? { ...t, conversationId } : t)),
  };
}

/** Close a tab. The neighbour on its right takes over, else the one on its
 *  left; closing the last leaves a blank one. Closing never stops a run. */
export function closeTab(state, key) {
  const index = state.tabs.findIndex((t) => t.key === key);
  if (index < 0) return state;
  const tabs = state.tabs.filter((t) => t.key !== key);
  if (tabs.length === 0) return initialTabs();
  if (state.active !== key) return { tabs, active: state.active };
  return { tabs, active: (tabs[index] || tabs[index - 1]).key };
}

/** What the workspace under a tab is mounted with. A stored conversation is
 *  resumed by id and never re-asked; a fresh one starts from its prompt. */
export function tabSession(tab) {
  return tab.conversationId
    ? { conversationId: tab.conversationId, initialPrompt: "" }
    : { conversationId: "", initialPrompt: tab.prompt };
}

/**
 * A tab's name: the conversation's stored title, else the question that
 * started it, clipped. Empty for a blank tab; the strip has the words for
 * that, in the reader's language.
 */
export function tabTitle(tab, conversations = []) {
  const stored = tab.conversationId
    ? conversations.find((c) => c.id === tab.conversationId)?.title
    : "";
  const text = (stored || tab.prompt || tab.ask || tab.about || "").replace(/\s+/g, " ").trim();
  return text.length > TITLE_CHARS ? `${text.slice(0, TITLE_CHARS - 1).trimEnd()}…` : text;
}

/**
 * Whether a tab is waiting on the person, working, or neither.
 *
 * `live` is what the mounted workspace reports about itself (the active tab);
 * it wins because it is this second's truth. Every other tab is read from the
 * conversation list's `run_status`, the same field the desk's "Needs you"
 * reads (lib/desk.js).
 */
export function tabStatus(tab, { live = null, conversations = [] } = {}) {
  if (live) {
    if (live.needsYou) return TabStatus.NEEDS_YOU;
    return live.working ? TabStatus.WORKING : TabStatus.IDLE;
  }
  if (!tab.conversationId) return TabStatus.IDLE;
  const status = conversations.find((c) => c.id === tab.conversationId)?.run_status;
  if (status === "paused" || status === "failed") return TabStatus.NEEDS_YOU;
  return status === "running" ? TabStatus.WORKING : TabStatus.IDLE;
}

/** Stored conversations not already in a tab, newest first, for the start
 *  screen's "pick up where you left off". */
export function recentToOpen(state, conversations = [], limit = 5) {
  const open = new Set(state.tabs.map((t) => t.conversationId).filter(Boolean));
  return conversations
    .filter((c) => c?.id && c.status !== "archived" && !open.has(c.id))
    .slice(0, limit);
}

function storageKey(projectId) {
  return `${KEY}:${projectId || "none"}`;
}

/** The project's open tabs. Call from an effect: the server has no storage,
 *  and the first render must match it. */
export function readTabs(projectId) {
  try {
    const raw = localStorage.getItem(storageKey(projectId));
    return normalizeTabs(raw ? JSON.parse(raw) : null);
  } catch {
    return initialTabs();
  }
}

export function writeTabs(projectId, state) {
  try {
    localStorage.setItem(storageKey(projectId), JSON.stringify(state));
  } catch {
    /* a private window: the tabs last as long as the page does */
  }
}
