/**
 * The way onto the canvas from another screen: a tab with the request already
 * typed, and, where it is about one post or document, that beside it.
 *
 * From a link, nothing starts. The person reads what Duct is about to be
 * asked, changes it, and presses Start: a button on another screen should not
 * spend anything on their key by itself, and an address somebody pasted them
 * even less.
 *
 * A question they sent themselves is the exception (`sendToCanvas`): Home's
 * box and its ask buttons have always started a run, and sending there was
 * their Start. So has the ads question under the free website check, a
 * button that reads the question it asks. Home is a door onto the canvas and has no chat of its own:
 * until 2026-12-31 its box opened the older insights session, which ran other
 * instructions and could never make a board. The question crosses in this
 * browser tab's own storage, never in the address, so no link can start a run.
 */

const SENT_KEY = "duct:canvas_sent";
const ASK_CHARS = 2000;

/** `ask` is the text typed for them; `postId` the post it is about, `docId` the document. */
export function canvasHref({ ask = "", postId = "", docId = "" } = {}) {
  const params = new URLSearchParams();
  if (ask) params.set("ask", ask);
  if (postId) params.set("post", postId);
  if (docId) params.set("doc", docId);
  const q = params.toString();
  return q ? `/canvas?${q}` : "/canvas";
}

/** What such a link carries, or null for a plain visit. */
export function fromCanvasHref(params) {
  const ask = (params.get("ask") || "").slice(0, ASK_CHARS);
  const postId = params.get("post") || "";
  const docId = params.get("doc") || "";
  return ask || postId || docId ? { ask, postId, docId } : null;
}

/**
 * Hand the canvas a question the person just sent, and say where to go. The
 * canvas takes it once (`takeSent`) and its tab opens already running. Where
 * the browser keeps nothing, it arrives typed and waits for Start instead.
 */
export function sendToCanvas(question) {
  const ask = (question || "").trim().slice(0, ASK_CHARS);
  if (!ask) return canvasHref();
  try {
    sessionStorage.setItem(SENT_KEY, ask);
    return canvasHref();
  } catch {
    return canvasHref({ ask });
  }
}

/** The question handed over, once: a reload or a way back finds nothing. */
export function takeSent() {
  try {
    const ask = sessionStorage.getItem(SENT_KEY) || "";
    if (ask) sessionStorage.removeItem(SENT_KEY);
    return ask;
  } catch {
    return "";
  }
}

/**
 * A stored conversation on the canvas, in its own tab, and with `artifactId`
 * one of its documents open over the board. Every list on Home opens a thread
 * here: reopened anywhere else it would run as another agent with no board.
 */
export function canvasThreadHref(conversationId, artifactId = "") {
  const params = new URLSearchParams({ c: conversationId });
  if (artifactId) params.set("a", artifactId);
  return `/canvas?${params}`;
}
