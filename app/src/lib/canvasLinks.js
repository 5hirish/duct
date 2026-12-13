/**
 * The way onto the canvas from another screen: a tab with the request already
 * typed, and, where it is about one post, that post on its board.
 *
 * Nothing starts. The person reads what Duct is about to be asked, changes it,
 * and presses Start: a button on another screen should not spend anything on
 * their key by itself.
 */

/** `ask` is the text typed for them; `postId` the post it is about. */
export function canvasHref({ ask = "", postId = "" } = {}) {
  const params = new URLSearchParams();
  if (ask) params.set("ask", ask);
  if (postId) params.set("post", postId);
  const q = params.toString();
  return q ? `/canvas?${q}` : "/canvas";
}

/** What such a link carries, or null for a plain visit. */
export function fromCanvasHref(params) {
  const ask = (params.get("ask") || "").slice(0, 2000);
  const postId = params.get("post") || "";
  return ask || postId ? { ask, postId } : null;
}
