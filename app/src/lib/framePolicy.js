// The content policy a page Duct did not write itself runs under.
//
// Briefs, HTML artifacts and the freehand audit report are documents a model
// wrote, drawn in `srcDoc` iframes. The sandbox keeps them out of the app (no
// same-origin with scripts, so no cookies, storage or DOM), and the app's own
// policy, which an `about:srcdoc` document inherits, keeps out any script
// from another origin. Neither stops a request: the app's policy sets no
// `img-src` or `connect-src`, so a model-written page could still load an
// outside image, fetch or send a beacon, with whatever the page holds in the
// address. Checked in Chromium on 2026-11-30.
//
// A model's page is read from the person's own data, and a model can be
// steered by text it reads (a crawled site, a document someone uploaded). So
// the host, not the page, sets the rule: FRAME_POLICY is written into the
// document before anything the model wrote, and a document can only add
// rules to it, never lift one. What the pages are told to be already fits
// inside it: the insights and audit prompts forbid outside assets and allow
// inline style and inline script for charts.
//
// One request a frame's own policy cannot stop is the frame navigating
// itself to another site. That is the app's `frame-src` (next.config.mjs).
// scripts/check-frame-policy.mjs holds the two together, in Chromium and in
// WebKit, against the header the running app actually sends.
//
// Plain module, no imports: `npm test` exercises it under Node.

export const FRAME_POLICY = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "img-src data: blob:",
  "font-src data:",
  "media-src data: blob:",
].join("; ");

const META = `<meta http-equiv="Content-Security-Policy" content="${FRAME_POLICY}">`;

/**
 * Where the leading doctype ends, or 0 when the document does not open with
 * one (after any whitespace and comments). A scan, not a regular expression:
 * the page is a model's, and the one-line pattern for "comments, then a
 * doctype" backtracks exponentially on a page that opens with many comments
 * and no doctype (CodeQL js/redos; 30 of them took seven seconds).
 */
function doctypeEnd(html) {
  let at = 0;
  for (;;) {
    while (at < html.length && /\s/.test(html[at])) at += 1;
    if (!html.startsWith("<!--", at)) break;
    const close = html.indexOf("-->", at + 4);
    if (close === -1) return 0;
    at = close + 3;
  }
  if (html.slice(at, at + 9).toLowerCase() !== "<!doctype") return 0;
  const end = html.indexOf(">", at);
  return end === -1 ? 0 : end + 1;
}

/**
 * `html` with FRAME_POLICY as its first element.
 *
 * Placed right after the doctype, so the page keeps standards mode; with no
 * doctype, first of all. A `<meta>` there opens the head on its own, and the
 * parser folds the document's own `<html>` and `<head>` into it, so nothing
 * the model wrote is read before the policy is in force. Anything that is not
 * a string is returned as it came.
 */
export function withFramePolicy(html) {
  if (typeof html !== "string") return html;
  const at = doctypeEnd(html);
  return html.slice(0, at) + META + html.slice(at);
}
