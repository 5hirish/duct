/**
 * The surfaces a designed piece is drawn at (backend
 * agents/artifacts/artboard.py, whose names these match; a test there reads
 * this file).
 *
 * A report is read at a column's width. A landing page, a deck or an app's
 * screens is designed for a surface, so its row names one
 * (`meta.artboard`): the board gives its frame that width, and anywhere
 * narrower it is drawn whole and scaled down (components/artifacts/host/
 * Artboard.jsx), never reflowed into something nobody designed.
 *
 * `w` is the width it is laid out at; `h` is one screen of it, the guess at
 * its height until it has been drawn.
 */
export const ARTBOARDS = Object.freeze({
  phone: Object.freeze({ w: 390, h: 844 }),
  desktop: Object.freeze({ w: 1280, h: 800 }),
  slides: Object.freeze({ w: 1280, h: 720 }),
});

/** The artboard a name means, or null: a row from a newer Duct may name one
 *  this build does not have, and is drawn as a report is. */
export const artboardNamed = (name) => (Object.hasOwn(ARTBOARDS, String(name)) ? ARTBOARDS[name] : null);

/** The artboard a stored row was designed for, by name, or "". */
export const artboardOf = (row) => (artboardNamed(row?.meta?.artboard) ? row.meta.artboard : "");

/**
 * What Duct puts in a designed page so the agent writes none of it: the
 * handshake the frame waits for (lib/artifactFormat.js `UI`), and the height
 * of what is in it. The body's own box, not the document's, which is never
 * shorter than the frame and so could only ever grow it.
 */
export const ARTBOARD_BRIDGE = `<script>(function () {
"use strict";
if (parent === window) return;
var send = function (m) { parent.postMessage(Object.assign({ jsonrpc: "2.0" }, m), "*"); };
var last = 0;
var fit = function () {
  var body = document.body;
  if (!body) return;
  var css = getComputedStyle(body);
  var height = Math.ceil(body.getBoundingClientRect().height + (parseFloat(css.marginTop) || 0) + (parseFloat(css.marginBottom) || 0));
  if (height && height !== last) { last = height; send({ method: "ui/notifications/size-changed", params: { height: height } }); }
};
addEventListener("message", function (e) {
  if (e.source !== parent || !e.data) return;
  if (e.data.id === "artboard" && e.data.result) { send({ method: "ui/notifications/initialized" }); fit(); }
  else if (e.data.method === "ui/resource-teardown") send({ id: e.data.id, result: {} });
});
addEventListener("load", fit);
if (document.body) new ResizeObserver(fit).observe(document.body);
send({ id: "artboard", method: "ui/initialize", params: { appCapabilities: { availableDisplayModes: ["inline"] } } });
})();</script>`;
