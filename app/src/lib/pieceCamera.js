/**
 * A picture of a piece the agent designed, for the agent itself: it sees the
 * landing page, the deck or the app's first screen once, before it says it is
 * done (backend agents/artifacts/look.py, the `piece_look_requested` event).
 *
 * The piece runs where any model's page runs, in a sandboxed frame with no
 * origin under the frame policy, so this document cannot photograph it. The
 * shutter (`SHUTTER`, Duct's own script, first in the page) waits until the
 * page has drawn itself and hands its document over as markup. That markup is
 * drawn here as an SVG image and never put in this document: an image runs no
 * script and loads nothing, in any engine, so there is nothing to seal.
 *
 * The frame is laid over the window and not off to its side, because a browser
 * stops drawing a sandboxed frame nobody could see; it is clear, behind
 * everything and takes no click.
 *
 * Whatever goes wrong, an answer is posted, so the agent does not wait out its
 * clock and is told the piece went unseen.
 */

import { artboardNamed, artboardOf } from "./artboards.js";
import { MAX_PAGE_HEIGHT, RUNTIME_ARTIFACT_ID, designedArtifact } from "./designedReport.js";

// The same two as look.py, whose test reads them here.
export const MAX_PICTURES = 6;
export const MAX_SIDE = 1600;
// How much of a long page one picture holds: text on a 1280-wide page is
// still its own size, and a model shrinks anything much larger.
const SLICE = 1280;
const GAP = 24;
const SLIDE_SCALE = 0.5;

// The page has this long to draw itself once loaded: an app's charts animate
// for a second and a half.
const SETTLE_MS = 1600;
// Less than look.py waits, so a page that never draws is said to have failed.
const DRAWN_WITHIN_MS = 18_000;
const JPEG_QUALITY = 0.85;
export const DEVELOPED = "duct:still";

/**
 * Duct's script ahead of the page's own. `host` is read before the stand-in
 * host (lib/artifactExport.js) makes the page its own parent. A page that
 * shows a section once it is scrolled to, or fades one in, is told that
 * everything is in view and that this reader wants no motion, so nothing is
 * photographed half arrived.
 */
export const SHUTTER = `<script>(function () {
"use strict";
var host = window.parent;
var problem = "";
var wrong = function (e) {
  var said = String((e && e.message) || e || "an error");
  // A browser's note to itself, not the page's error.
  if (!problem && said.indexOf("ResizeObserver loop") === -1) problem = said.slice(0, 200);
};
addEventListener("error", function (e) { if (e.message) wrong(e); });
addEventListener("unhandledrejection", function (e) { wrong(e.reason); });
addEventListener("message", function (e) {
  var m = e.data || {};
  if (m.method === "notifications/message" && m.params && m.params.level === "error") wrong(m.params.data);
});
window.IntersectionObserver = class {
  constructor(seen) { this.seen = seen; }
  observe(el) {
    var self = this;
    setTimeout(function () {
      var box = el.getBoundingClientRect();
      try { self.seen([{ target: el, isIntersecting: true, intersectionRatio: 1, boundingClientRect: box, intersectionRect: box, rootBounds: null, time: performance.now() }], self); } catch (e) { wrong(e); }
    });
  }
  unobserve() {}
  disconnect() {}
  takeRecords() { return []; }
};
var media = window.matchMedia.bind(window);
window.matchMedia = function (query) { return media(String(query).replace(/\\(\\s*prefers-reduced-motion(\\s*:\\s*reduce)?\\s*\\)/g, "(min-width: 0px)")); };
window.__ductHydrate = {
  get: function (uri) { return { loading: false, error: null, asset: { url: uri, mimeType: String(uri).slice(5).split(/[;,]/)[0] } }; },
  subscribe: function () { return function () {}; },
  renderDiagram: function () { return Promise.resolve(""); },
};
var picture = function (canvas, box) {
  var img = document.createElement("img");
  try { img.src = canvas.toDataURL(); } catch (e) {}
  img.setAttribute("class", canvas.getAttribute("class") || "");
  img.setAttribute("style", (canvas.getAttribute("style") || "") + ";width:" + box.width + "px;height:" + box.height + "px");
  return img;
};
var clip = function (box) {
  var div = document.createElement("div");
  div.textContent = "video";
  div.setAttribute("style", "display:flex;align-items:center;justify-content:center;background:dimgray;color:white;width:" + box.width + "px;height:" + box.height + "px");
  return div;
};
var copy = function () {
  var html = document.documentElement;
  var out = html.cloneNode(true);
  var live = html.querySelectorAll("*"), made = out.querySelectorAll("*");
  for (var i = 0; i < live.length; i += 1) {
    var from = live[i], to = made[i], tag = from.localName;
    if (tag === "canvas") to.replaceWith(picture(from, from.getBoundingClientRect()));
    else if (tag === "video") to.replaceWith(clip(from.getBoundingClientRect()));
    else if (/^(script|noscript|template|link|meta|base|title|iframe|object|embed|audio)$/.test(tag)) to.remove();
    else if (tag === "textarea") to.textContent = from.value;
    else if (tag === "input") { if (from.type !== "file") to.setAttribute("value", from.value); to.toggleAttribute("checked", from.checked); }
    else if (tag === "option") to.toggleAttribute("selected", from.selected);
    else if (tag === "style" && from.sheet && !from.textContent.trim()) to.textContent = Array.prototype.map.call(from.sheet.cssRules, function (r) { return r.cssText; }).join("\\n");
  }
  var all = [out].concat(Array.prototype.slice.call(out.querySelectorAll("*")));
  // What HTML lets an attribute be called and XML does not ("@click", "x-on:click").
  all.forEach(function (el) {
    Array.prototype.slice.call(el.attributes).forEach(function (a) {
      if (a.name === "loading" || a.name.slice(0, 2) === "on" || (!a.namespaceURI && !/^[A-Za-z_][\\w.-]*$/.test(a.name))) el.removeAttributeNode(a);
    });
  });
  return out;
};
var shoot = function () {
  var html = document.documentElement, body = document.body;
  var css = getComputedStyle(html), own = getComputedStyle(body);
  var clear = /^(transparent|rgba\\(.*, 0\\))$/;
  var height = Math.ceil(body.getBoundingClientRect().height + (parseFloat(own.marginTop) || 0) + (parseFloat(own.marginBottom) || 0));
  host.postMessage({
    type: "${DEVELOPED}", problem: problem, height: height,
    markup: new XMLSerializer().serializeToString(copy()),
    rootClass: html.className, rootSize: css.fontSize,
    ground: clear.test(css.backgroundColor) ? (clear.test(own.backgroundColor) ? "" : own.backgroundColor) : css.backgroundColor,
    slides: Array.prototype.map.call(document.querySelectorAll("[data-slide]"), function (s) { var b = s.getBoundingClientRect(); return [b.left + scrollX, b.top + scrollY, b.width, b.height]; }),
  }, "*");
};
addEventListener("load", function () {
  document.querySelectorAll("img").forEach(function (img) { img.loading = "eager"; });
  Promise.race([document.fonts.ready, new Promise(function (r) { setTimeout(r, 4000); })]).then(function () {
    setTimeout(function () {
      try { shoot(); } catch (e) { wrong(e); host.postMessage({ type: "${DEVELOPED}", problem: problem }, "*"); }
    }, ${SETTLE_MS});
  });
});
})();</script>`;

// Every entrance is over: the copy starts its animations again when drawn.
const STILL_CSS =
  "*,*::before,*::after{animation-duration:0s!important;animation-delay:0s!important;animation-iteration-count:1!important;animation-fill-mode:both!important;transition:none!important;content-visibility:visible!important}";

const xml = (text) => String(text ?? "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
// What XML cannot hold at all, however it is written.
// eslint-disable-next-line no-control-regex
const NOT_XML = /[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g;
const px = (value, fallback) => (/^[\d.]+px$/.test(String(value)) ? value : fallback);

/** What the shutter handed over, as an SVG `width` by `height`. `:root` is the
 *  drawing itself there, so it takes the page's own class and text size. */
export function negative({ markup, rootClass, rootSize }, width, height) {
  const size = px(rootSize, "16px");
  const page = String(markup || "")
    .replace(NOT_XML, "")
    .replace(/<\/html>\s*$/, `<style>${STILL_CSS}html{display:block!important;width:${width}px!important;min-height:${height}px!important;font-size:${size}!important}</style></html>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" class="${xml(rootClass)}" style="font-size:${size}"><foreignObject x="0" y="0" width="${width}" height="${height}">${page}</foreignObject></svg>`;
}

/**
 * How a piece is laid out over the pictures: `{ pictures, drawn }`, each
 * picture `{ w, h, tiles: [{ from: [x, y, w, h], to: [x, y, w, h] }] }` and
 * `drawn` how far down the piece they reach. A page is cut into slices, a
 * phone's side by side; slides go on contact sheets, two to a row.
 */
export function contactSheets(artboard, height, slides = []) {
  const { w } = artboardNamed(artboard) || artboardNamed("desktop");
  const deck = artboard === "slides" && slides.length > 0;
  const pieces = deck
    ? slides
    : Array.from({ length: Math.max(1, Math.ceil(height / SLICE)) }, (_, i) => [0, i * SLICE, w, Math.min(SLICE, height - i * SLICE)]);
  const scale = deck ? SLIDE_SCALE : 1;
  const cell = { w: Math.round(w * scale), h: deck ? Math.round(artboardNamed("slides").h * scale) : SLICE };
  const columns = Math.max(1, Math.floor((MAX_SIDE + GAP) / (cell.w + GAP)));
  const rows = Math.max(1, Math.floor((MAX_SIDE + GAP) / (cell.h + GAP)));
  const shown = pieces.slice(0, columns * rows * MAX_PICTURES);
  const pictures = [];
  for (let at = 0; at < shown.length; at += columns * rows) {
    const tiles = shown.slice(at, at + columns * rows).map((from, i) => ({
      from,
      to: [(i % columns) * (cell.w + GAP), Math.floor(i / columns) * (cell.h + GAP), Math.round(from[2] * scale), Math.round(from[3] * scale)],
    }));
    pictures.push({ w: Math.min(MAX_SIDE, Math.max(...tiles.map(({ to }) => to[0] + to[2]))), h: Math.min(MAX_SIDE, Math.max(...tiles.map(({ to }) => to[1] + to[3]))), tiles });
  }
  const last = shown[shown.length - 1];
  return { pictures, drawn: shown.length === pieces.length ? height : Math.round(last[1] + last[3]) };
}

/** Run `html` in a frame `width` wide until its shutter hands it over. */
function exposed(html, { width, height }) {
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts");
  frame.setAttribute("aria-hidden", "true");
  frame.setAttribute("tabindex", "-1");
  frame.inert = true;
  frame.style.cssText = `position:fixed;left:0;top:0;width:${width}px;height:${height}px;border:0;opacity:0;z-index:-1;pointer-events:none`;
  return new Promise((resolve, reject) => {
    const onMessage = (e) => {
      if (e.source !== frame.contentWindow || e.data?.type !== DEVELOPED) return;
      done(() => resolve(e.data));
    };
    const timer = setTimeout(() => done(() => reject(new Error("the page did not finish loading"))), DRAWN_WITHIN_MS);
    const done = (settle) => {
      clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      frame.remove();
      settle();
    };
    window.addEventListener("message", onMessage);
    frame.srcdoc = html;
    document.body.appendChild(frame);
  });
}

async function developed(svg) {
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await image.decode();
  // WebKit says an SVG is ready before the pictures and the type inside it
  // are: drawn once to ask for them, and again below once they are in.
  const first = document.createElement("canvas").getContext("2d");
  first.drawImage(image, 0, 0);
  await new Promise((r) => setTimeout(r, 250));
  return image;
}

/** `html` (lib/artifactPage.js `wholePage`, with the shutter in it) as the
 *  pictures of it: `{ pictures: [base64 JPEG], drawn, whole, problem }`. */
export async function photograph(html, artboard) {
  const board = artboardNamed(artboard);
  const still = await exposed(html, { width: board.w, height: board.h });
  const problem = String(still.problem || "").slice(0, 200);
  const height = Math.min(MAX_PAGE_HEIGHT, Math.ceil(Number(still.height) || 0));
  if (!still.markup || height < 1) return { pictures: [], problem: problem || "the page is empty" };
  const image = await developed(negative(still, board.w, height));
  const slides = (Array.isArray(still.slides) ? still.slides : []).filter((s) => Array.isArray(s) && s.length === 4 && s.every(Number.isFinite) && s[2] > 0 && s[3] > 0);
  const { pictures, drawn } = contactSheets(artboard, height, slides);
  return {
    pictures: pictures.map(({ w, h, tiles }) => {
      const canvas = document.createElement("canvas");
      [canvas.width, canvas.height] = [w, h];
      const draw = canvas.getContext("2d");
      // Between two slides, not part of either.
      draw.fillStyle = "gray";
      draw.fillRect(0, 0, w, h);
      for (const { from, to } of tiles) {
        draw.fillStyle = "white";
        draw.fillRect(...to);
        if (still.ground) draw.fillStyle = String(still.ground);
        draw.fillRect(...to);
        draw.drawImage(image, ...from, ...to);
      }
      return canvas.toDataURL("image/jpeg", JPEG_QUALITY).split(",")[1] || "";
    }),
    drawn,
    whole: height,
    problem,
  };
}

/** The stored piece as the pictures of it. Throws when it cannot be drawn. */
export async function photographPiece(row, loadBytes) {
  const artifact = row?.meta?.artifact_id === RUNTIME_ARTIFACT_ID ? designedArtifact(row) : null;
  const artboard = artboardOf(row);
  if (!artifact || !artboard) throw new Error("not a designed piece");
  if (artifact.broken) throw new Error(artifact.broken);
  // Loaded when a piece is first looked at: none of it is for drawing a board.
  const [{ wholePage }, { appPageAlone }] = await Promise.all([import("./artifactPage"), import("./appPage")]);
  const page = artifact.app ? await appPageAlone(artifact) : row.meta.page;
  return photograph(await wholePage({ page, run: row.structured_json || {}, theme: artifact.manifest?.theme, before: SHUTTER }, loadBytes), artboard);
}

/** Answer one `piece_look_requested` event. Resolves when the answer is
 *  posted, or could not be: the tool then times out and says so. */
export async function answerPieceLook(event, { agentType, sessionId, load, post }) {
  if (!event?.look_id || !sessionId) return;
  let answer;
  try {
    answer = await photographPiece(await load(event.artifact_id));
  } catch (error) {
    answer = { pictures: [], problem: String(error?.message || error).slice(0, 200) };
  }
  await post(agentType, sessionId, event.look_id, answer).catch(() => {});
}
