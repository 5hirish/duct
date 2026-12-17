/**
 * The way onto the canvas from another screen: a tab with the request already
 * typed, and, where it is about one post or document, that beside it.
 *
 * Nothing starts. The person reads what Duct is about to be asked, changes it,
 * and presses Start: a button on another screen should not spend anything on
 * their key by itself.
 */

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
  const ask = (params.get("ask") || "").slice(0, 2000);
  const postId = params.get("post") || "";
  const docId = params.get("doc") || "";
  return ask || postId || docId ? { ask, postId, docId } : null;
}
