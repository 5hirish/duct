/**
 * Host-to-sandbox hydration utilities for `duct://assets/<uuid>` media & vectors
 * and lazy DOMPurify-sanitized Mermaid diagrams.
 *
 * Keeps zero network access inside `OwnBlock` / sealed HTML iframes: parent fetches
 * bytes as an authenticated project member and transfers cloned ArrayBuffers over
 * postMessage so each sandbox mints same-origin `blob:` URLs locally.
 */

const ASSET_URI_RE = /duct:\/\/assets\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/gi;

/** How many assets one `ai.getduct/assets/request` names; the host answers no
 *  more (hooks/useFrameMedia.js), so a page with more asks in batches. */
export const ASSETS_PER_REQUEST = 32;

/** Return unique lowercase UUIDs referenced via `duct://assets/<uuid>` in `text`. */
export function extractAssetIds(text) {
  const seen = new Set();
  const s = String(text || "");
  let m;
  ASSET_URI_RE.lastIndex = 0;
  while ((m = ASSET_URI_RE.exec(s)) !== null) {
    seen.add(m[1].toLowerCase());
  }
  return [...seen];
}

/**
 * Clone buffer payloads for one frame postMessage so cached ArrayBuffers on the
 * parent host never become detached when transferred cross-origin.
 */
export function buildTransferPayload(hydratedList) {
  const assets = {};
  const transfer = [];
  for (const item of hydratedList) {
    if (!item?.uri || !(item.buffer instanceof ArrayBuffer)) continue;
    const buffer = item.buffer.slice(0);
    transfer.push(buffer);
    let posterBuffer = null;
    if (item.posterBuffer instanceof ArrayBuffer) {
      posterBuffer = item.posterBuffer.slice(0);
      transfer.push(posterBuffer);
    }
    assets[item.uri] = {
      buffer,
      mimeType: item.mimeType || "application/octet-stream",
      posterBuffer,
      posterMime: item.posterMime || "",
      title: item.title || "",
      aspectRatio: item.aspectRatio || "",
      animated: Boolean(item.animated),
    };
  }
  return { assets, transfer };
}

let mermaidQueue = Promise.resolve();

/**
 * Render Mermaid source strictly via lazy imports and sanitize the resulting
 * SVG with DOMPurify (`svg` + `svgFilters`, blocking scripts and foreignObject).
 */
export function renderSanitizedMermaid(source, { dark = false } = {}) {
  const text = String(source || "").trim();
  if (!text) return Promise.resolve("");
  const task = mermaidQueue.then(async () => {
    const [mermaidMod, DOMPurifyMod] = await Promise.all([import("mermaid"), import("dompurify")]);
    const mermaid = mermaidMod.default;
    const DOMPurify = DOMPurifyMod.default;
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      // Keep labels as native SVG <text> instead of <foreignObject> HTML so
      // DOMPurify's pure-SVG profile preserves every node label intact.
      htmlLabels: false,
      flowchart: { htmlLabels: false },
      theme: dark ? "dark" : "neutral",
    });
    const id = `mmd-${Math.random().toString(36).slice(2)}`;
    const { svg } = await mermaid.render(id, text);
    return DOMPurify.sanitize(svg, { USE_PROFILES: { svg: true, svgFilters: true } });
  });
  mermaidQueue = task.catch(() => {});
  return task;
}

/**
 * Rewrite `src="duct://assets/..."` and `poster="duct://assets/..."` in raw HTML
 * to `data-duct-*` before `srcDoc` parsing so browsers do not emit CSP errors
 * before `HYDRATION_BOOT_SCRIPT` mints same-origin `blob:` URLs.
 */
export function prepareHydratableHtml(html) {
  return String(html || "").replace(
    /\b(src|poster)\s*=\s*(["'])(duct:\/\/assets\/[0-9a-f-]+)\2/gi,
    "data-duct-$1=$2$3$2",
  );
}

/**
 * Compact host-injected boot script for sandboxed frames (`OwnBlock` & static HTML
 * briefs). Mints sandbox-origin `blob:` URLs from transferred binary payloads,
 * hydrates `[src]`, `[poster]`, inline styles, and `[data-mermaid]` elements, and
 * guards untrusted SVG assets to `<img>` only.
 */
export const HYDRATION_BOOT_SCRIPT = `<script>(function(){
"use strict";
if (window.__ductHydrate) return;
var STORE = Object.create(null);
var FAILED = Object.create(null);
var REQUESTED = Object.create(null);
var SUBS = new Set();
var DIAGRAMS = new Map();
var COUNTER = 0;
var REDUCED = false;
try { REDUCED = matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) {}
var PREFIX = "duct://assets/";

function normUri(u) {
  return typeof u === "string" && u.slice(0, PREFIX.length).toLowerCase() === PREFIX ? u.trim().toLowerCase() : "";
}

function sendHost(msg) {
  if (parent === window) return;
  parent.postMessage(Object.assign({ jsonrpc: "2.0" }, msg), "*");
}

function notify() {
  SUBS.forEach(function (fn) { try { fn(); } catch (e) {} });
}

function requestMissing(uris) {
  var need = [];
  uris.forEach(function (u) {
    var k = normUri(u);
    if (k && !STORE[k] && !FAILED[k] && !REQUESTED[k]) {
      REQUESTED[k] = true;
      need.push(k);
    }
  });
  for (var i = 0; i < need.length; i += ${ASSETS_PER_REQUEST}) {
    sendHost({ method: "ai.getduct/assets/request", params: { uris: need.slice(i, i + ${ASSETS_PER_REQUEST}) } });
  }
}

function applyUrl(el, attr, item) {
  var tag = el.localName;
  if (attr === "src" && item.mimeType === "image/svg+xml" && tag !== "img") return;
  if (attr === "src" && tag === "img" && REDUCED && item.animated && item.posterUrl) {
    if (el.getAttribute("src") !== item.posterUrl) el.setAttribute("src", item.posterUrl);
    return;
  }
  if (attr === "src" && tag === "video") {
    if (item.posterUrl && !el.getAttribute("poster")) el.setAttribute("poster", item.posterUrl);
    if (REDUCED && el.hasAttribute("autoplay")) {
      el.removeAttribute("autoplay");
      try { el.pause(); } catch (e) {}
    }
    var targetSrc = item.posterUrl || el.getAttribute("poster") ? item.url : item.url + "#t=0.1";
    if (el.getAttribute("src") !== targetSrc) el.setAttribute("src", targetSrc);
    return;
  }
  if (el.getAttribute(attr) !== item.url) el.setAttribute(attr, item.url);
}

function scanNode(root) {
  if (!root || root.nodeType !== 1) return;
  var nodes = [root];
  if (root.querySelectorAll) {
    var inner = root.querySelectorAll("[src^='duct://'],[data-duct-src],[poster^='duct://'],[data-duct-poster],[style*='duct://'],[data-mermaid]");
    for (var i = 0; i < inner.length; i += 1) nodes.push(inner[i]);
  }
  var wanted = [];
  var themeKey = document.documentElement.classList.contains("dark") ? "dark" : "light";
  nodes.forEach(function (el) {
    ["src", "poster"].forEach(function (attr) {
      var raw = el.getAttribute && el.getAttribute(attr);
      var val = normUri(raw) || (normUri(raw) === "" && (!raw || raw.indexOf("blob:") === 0) ? normUri(el.getAttribute("data-duct-" + attr)) : "");
      if (!val) return;
      el.setAttribute("data-duct-" + attr, val);
      var item = STORE[val];
      if (item) applyUrl(el, attr, attr === "poster" && item.posterUrl ? { url: item.posterUrl, mimeType: item.mimeType } : item);
      else wanted.push(val);
    });
    if (el.getAttribute) {
      var st = el.getAttribute("style");
      if (st && st.indexOf("duct://assets/") !== -1) {
        el.setAttribute("style", st.replace(/duct:\\/\\/assets\\/[0-9a-f-]+/gi, function (u) {
          var k = normUri(u);
          if (STORE[k]) return STORE[k].url;
          wanted.push(k);
          return u;
        }));
      }
      var mmd = el.getAttribute("data-mermaid");
      var mmdState = el.getAttribute("data-mermaid-rendered");
      var mmdTheme = el.getAttribute("data-mermaid-theme");
      if (mmd && (!mmdState || (mmdState !== "pending" && mmdTheme !== themeKey))) {
        el.setAttribute("data-mermaid-rendered", "pending");
        el.setAttribute("data-mermaid-theme", themeKey);
        renderDiagram(mmd).then(function (svg) {
          var parsed = typeof DOMParser !== "undefined" ? new DOMParser().parseFromString(svg, "image/svg+xml") : null;
          var rootEl = parsed && parsed.documentElement;
          if (rootEl && rootEl.localName === "svg") {
            el.replaceChildren(document.importNode(rootEl, true));
            el.setAttribute("data-mermaid-rendered", "done");
          } else {
            el.setAttribute("data-mermaid-rendered", "error");
          }
          sendHost({ method: "ui/notifications/size-changed", params: { height: document.documentElement.scrollHeight } });
        }).catch(function () {
          el.setAttribute("data-mermaid-rendered", "error");
        });
      }
    }
  });
  if (wanted.length) requestMissing(wanted);
}

function renderDiagram(source) {
  var key = String(source || "").trim();
  if (!key) return Promise.resolve("");
  var id = "mmd-" + (++COUNTER);
  return new Promise(function (resolve, reject) {
    DIAGRAMS.set(id, { resolve: resolve, reject: reject });
    sendHost({ id: id, method: "ai.getduct/diagrams/render", params: { source: key, dark: document.documentElement.classList.contains("dark") } });
  });
}

addEventListener("message", function (e) {
  if (e.source !== parent) return;
  var msg = e.data || {};
  if (msg.id && DIAGRAMS.has(msg.id)) {
    var pending = DIAGRAMS.get(msg.id);
    DIAGRAMS.delete(msg.id);
    if (msg.error) pending.reject(new Error(msg.error.message || "Diagram failed"));
    else pending.resolve(String((msg.result && msg.result.svg) || ""));
    return;
  }
  if (msg.method === "ai.getduct/assets/hydrate" && msg.params && msg.params.assets) {
    var map = msg.params.assets;
    Object.keys(map).forEach(function (rawKey) {
      var key = normUri(rawKey);
      var spec = map[rawKey];
      if (!key || !spec) return;
      delete REQUESTED[key];
      if (spec.error || !spec.buffer) { FAILED[key] = true; return; }
      var url = URL.createObjectURL(new Blob([spec.buffer], { type: spec.mimeType || "application/octet-stream" }));
      var posterUrl = spec.posterBuffer ? URL.createObjectURL(new Blob([spec.posterBuffer], { type: spec.posterMime || "image/png" })) : "";
      STORE[key] = {
        uri: key,
        url: url,
        posterUrl: posterUrl,
        mimeType: spec.mimeType || "",
        title: spec.title || "",
        aspectRatio: spec.aspectRatio || "",
        animated: Boolean(spec.animated),
      };
    });
    if (document.body) scanNode(document.body);
    notify();
  }
});

function start() {
  if (document.body) scanNode(document.body);
  var target = document.body || document.documentElement;
  if (target && typeof MutationObserver !== "undefined") {
    new MutationObserver(function (list) {
      list.forEach(function (rec) {
        if (rec.type === "attributes" && rec.target) scanNode(rec.target);
        rec.addedNodes.forEach(function (n) { scanNode(n); });
      });
    }).observe(target, { childList: true, subtree: true, attributes: true, attributeFilter: ["src", "poster", "data-mermaid", "style"] });
  }
}

if (document.readyState === "loading") addEventListener("DOMContentLoaded", start);
else start();

window.__ductHydrate = {
  get: function (uri) {
    var k = normUri(uri);
    if (!k) return { loading: false, error: null, asset: null };
    if (STORE[k]) return { loading: false, error: null, asset: STORE[k] };
    if (FAILED[k]) return { loading: false, error: "Asset not available", asset: null };
    requestMissing([k]);
    return { loading: true, error: null, asset: null };
  },
  subscribe: function (fn) { SUBS.add(fn); return function () { SUBS.delete(fn); }; },
  renderDiagram: renderDiagram
};
})();<\/script>`;
