// An app the agent builds: React source, turned into one page a frame can run.
//
// A report is read; an app is used. When a person will explore, filter,
// compare or try a what-if, the canvas agent writes a small React app
// (`app.kind: "react"` in lib/artifactFormat.js) and its run, and the backend
// stores both (backend/agents/artifacts/app.py). Nothing was built there: the
// backend runs no JavaScript. The build happens here, at draw time, and is
// small enough to do every time:
//
//   1. Each source file is compiled by Sucrase (MIT, the transpiler
//      react-live uses for the same job): JSX to `React.createElement`, types
//      stripped, imports to `require`. Pure string work in the app's own
//      window; nothing the agent wrote runs here.
//   2. The page (`documentFor`) carries the compiled modules, the app's own
//      Tailwind classes compiled (lib/frameStyles.js) and Duct's glue, which
//      speaks MCP Apps to the host the way a page report's bridge does and
//      renders the app's default export as
//      `<App data={run} host={{ theme, locale }} />` inside the blocks'
//      `RunProvider`. The agent writes no bridge: its app is a component of
//      its run.
//   3. What the app imports comes from the kit (scripts/build-frame-kit.mjs):
//      React, `duct/ui`, `duct/charts`, `duct/blocks`, the icons. On a board
//      the page links the kit's files on this origin, by exact address and
//      hash, so the browser fetches them once for every frame; a page drawn
//      alone (a check, an export) carries the same files inline (`kit`).
//   4. The host draws that page like any page an artifact brings
//      (host/OwnBlock.jsx): a sandbox with scripts and no origin, under the
//      frame policy, which allows the kit's files and nothing else, so it
//      loads nothing more and sends nothing. What it reaches beyond its run
//      (a tool, its own storage) it asks the host for over the same bridge
//      (`duct/host`, lib/appHost.js), only as its manifest declares.
//
// A build that fails, or an app that throws, is reported as the page's own
// error (`notifications/message`, level error), which the host turns into a
// one-line fallback with the run's verdict (host/PageView.jsx).
//
// Plain module: `npm test` exercises it under Node, with the compiler handed
// in; its one import is the kit's generated manifest, which is data.

import { KIT_MISSING } from "./artifactFormat.js";
import { CHART_MODULES, FRAME_KIT, KIT_MODULES } from "./frameKit.gen.js";

/** What a manifest's `runtime` says an app is written against: React's API
 *  as the host provides it (function components and hooks). */
export const APP_RUNTIME = "react@18";

/** Where an app's files sit in its folder, and the page the host builds. */
export const APP_SOURCE_DIR = "src/";
export const APP_PAGE = "index.html";

/** A file of an app: a name with no folder, and a script extension. */
export const APP_FILE = /^[A-Za-z][A-Za-z0-9_-]{0,40}\.(jsx|tsx|js|ts)$/;

/** The modules an app may import from outside itself: the kit's. Anything
 *  else is one of its own files. */
const PROVIDED = new Set(KIT_MODULES);

/** The Sucrase transforms for one file, by its extension. */
function transformsFor(name) {
  return /\.tsx?$/.test(name) ? ["jsx", "typescript", "imports"] : ["jsx", "imports"];
}

/**
 * Compile each of an app's files. `app` is `{ entry, files: { name: source } }`
 * as the row carries it; `transform` is Sucrase's. Returns
 * `{ modules: { name: code }, problems: [string] }`: a problem names the file
 * and what is wrong, one line each.
 */
export function compileApp(app, transform) {
  const problems = [];
  const files = app && typeof app.files === "object" && app.files ? app.files : {};
  const names = Object.keys(files);
  if (!names.length) problems.push("the app has no files");
  if (!app || typeof app.entry !== "string" || !(app.entry in files)) problems.push("the app's entry is not one of its files");
  const modules = {};
  for (const name of names) {
    if (!APP_FILE.test(name) || typeof files[name] !== "string") {
      problems.push(`${name}: not a script file of the app`);
      continue;
    }
    try {
      modules[name] = transform(files[name], {
        transforms: transformsFor(name),
        jsxPragma: "React.createElement",
        jsxFragmentPragma: "React.Fragment",
        production: true,
        filePath: name,
      }).code;
    } catch (err) {
      problems.push(`${name}: ${String(err?.message || err).split("\n")[0].slice(0, 200)}`);
    }
  }
  for (const [name, code] of Object.entries(modules)) {
    for (const spec of requiredBy(code)) {
      if (!PROVIDED.has(spec) && !resolveFile(spec, names)) problems.push(`${name}: imports ${spec}, which is neither the kit nor a file of the app`);
    }
  }
  return { modules, problems };
}

/** Every module a compiled file requires, by the name it uses. */
export function requiredBy(code) {
  return [...String(code).matchAll(/\brequire\(\s*(['"])([^'"]+)\1\s*\)/g)].map((m) => m[2]);
}

/** The file a relative import names ("./Chart", "./Chart.jsx"), or null. */
export function resolveFile(spec, names) {
  if (!/^\.\//.test(spec)) return null;
  const bare = spec.slice(2);
  return names.find((n) => n === bare || n.replace(/\.(jsx|tsx|js|ts)$/, "") === bare) || null;
}

/** Whether any compiled module imports the charts, the kit's second file. */
export function needsCharts(modules) {
  return Object.values(modules).some((code) => requiredBy(code).some((spec) => CHART_MODULES.includes(spec)));
}

/** The kit's files a page may load from `origin`, by exact address: what the frame policy and `checkBundle` allow. */
export function kitSources(origin) {
  return [FRAME_KIT.core, FRAME_KIT.charts, FRAME_KIT.css].map((f) => `${origin}${f.path}`);
}

// The kit, as the page's tags: linked from the app's origin with its hash,
// or inline from the files' text for a page that is drawn alone.
function kitTags(kit, charts) {
  const files = [["css", FRAME_KIT.css], ["core", FRAME_KIT.core], ...(charts ? [["charts", FRAME_KIT.charts]] : [])];
  return files.map(([name, file]) => {
    if (kit?.texts) return name === "css" ? `<style>${String(kit.texts.css).replace(/<\/(style)/gi, "<\\/$1")}</style>` : `<script>${inert(kit.texts[name])}</script>`;
    const url = `${kit?.origin || ""}${file.path}`;
    return name === "css"
      ? `<link rel="stylesheet" href="${url}" integrity="${file.integrity}" crossorigin="anonymous">`
      : `<script src="${url}" integrity="${file.integrity}" crossorigin="anonymous"></script>`;
  });
}

// Text that would end the inline script early, made inert. Valid in every
// place it can occur in compiled code (a string, a template, a regex).
const inert = (code) => String(code).replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--");

// The page's own styles: Duct's type and the host's colours, as variables the
// app's CSS can use (`var(--color-text-primary)`, `var(--duct-brand)`). In
// Tailwind's base layer, so any class (`text-primary-foreground` on a
// button) outranks it, as it would in the app.
const BASE_CSS = `@layer base{:root{color-scheme:light;accent-color:var(--duct-primary,auto)}*,*::before,*::after{box-sizing:border-box}html,body{margin:0}body{font-family:var(--duct-font-body,"DM Sans",ui-sans-serif,system-ui,sans-serif);font-size:16px;line-height:1.5;color:var(--color-text-primary,CanvasText);background:var(--color-background-primary,Canvas);-webkit-font-smoothing:antialiased}h1,h2,h3,h4{font-family:var(--duct-font-heading,var(--duct-font-body,"DM Sans",ui-sans-serif,system-ui,sans-serif))}button,input,select,textarea{font:inherit;color:inherit}:focus-visible{outline:2px solid var(--duct-brand,Highlight);outline-offset:2px}}`;

// Duct's glue, the one script in the page Duct wrote. The handshake, the
// size and the teardown are the report skill's bridge; the rest loads the
// modules and renders the entry with the run. It answers the host's `ping`
// (MCP's own), which is how the host's watchdog tells a frame that is busy
// from one that has stopped (host/OwnBlock.jsx). What the app calls goes
// through `duct/host` in the kit. ES2020, no dependencies.
const GLUE = `
var K = window.__duct && window.__duct.modules;
var send = function (m) { parent.postMessage(Object.assign({ jsonrpc: "2.0" }, m), "*"); };
var failed = false;
var fail = function (e) { if (failed) return; failed = true; send({ method: "notifications/message", params: { level: "error", data: String((e && e.message) || e).slice(0, 300) } }); };
addEventListener("error", function (e) { fail(e.error || e.message); });
addEventListener("unhandledrejection", function (e) { fail(e.reason); });
if (!K) fail(new Error(${JSON.stringify(KIT_MISSING)}));
var R = K && K.react, D = K && K["react-dom/client"], Run = K && K["duct/blocks"].RunProvider;
var cache = {};
var load = function (name) {
  if (cache[name]) return cache[name].exports;
  var module = (cache[name] = { exports: {} });
  DEFS[name](function (spec) {
    if (Object.prototype.hasOwnProperty.call(K, spec)) return K[spec];
    var file = NAMES.find(function (n) { return n === spec.slice(2) || n.replace(/\\.(jsx|tsx|js|ts)$/, "") === spec.slice(2); });
    if (!file) throw new Error("no module " + spec);
    return load(file);
  }, module, module.exports, R);
  return module.exports;
};
var App = null;
try {
  if (!K) throw new Error(${JSON.stringify(KIT_MISSING)});
  var m = load(ENTRY);
  App = typeof m.default === "function" ? m.default : m;
  if (typeof App !== "function") throw new Error("the entry has no default export");
} catch (e) { fail(e); }
var Boundary = R && class extends R.Component {
  constructor(p) { super(p); this.state = { error: null }; }
  static getDerivedStateFromError(error) { return { error: error }; }
  componentDidCatch(error) { fail(error); }
  render() { return this.state.error ? null : this.props.children; }
};
var root = App && D.createRoot(document.getElementById("root"));
var data = null, meta = {}, ctx = {};
var paint = function () {
  var s = document.documentElement.style, v = (ctx.styles && ctx.styles.variables) || {}, t = meta["ai.getduct/theme"] || {};
  Object.keys(v).forEach(function (k) { if (v[k]) s.setProperty(k, v[k]); });
  [["--duct-primary", t.primary], ["--duct-on-primary", t.onPrimary], ["--duct-brand", t.brand || t.primary], ["--duct-secondary", t.secondary]]
    .forEach(function (p) { if (p[1]) s.setProperty(p[0], p[1]); });
  s.colorScheme = ctx.theme === "dark" ? "dark" : "light";
  document.documentElement.classList.toggle("dark", ctx.theme === "dark");
};
var draw = function () {
  if (!root || !data || failed) return;
  paint();
  var host = { theme: ctx.theme === "dark" ? "dark" : "light", locale: ctx.locale || "en", strings: STRINGS };
  root.render(R.createElement(Boundary, null, R.createElement(Run, { data: data, host: host }, R.createElement(App, { data: data, host: host }))));
};
var fit = function () { send({ method: "ui/notifications/size-changed", params: { height: document.documentElement.scrollHeight } }); };
new ResizeObserver(fit).observe(document.body);
addEventListener("message", function (e) {
  if (e.source !== parent) return;
  var msg = e.data || {};
  if (msg.id === 1 && msg.result) { ctx = msg.result.hostContext || {}; send({ method: "ui/notifications/initialized" }); }
  else if (msg.method === "ui/notifications/tool-result") { data = msg.params.structuredContent; meta = msg.params._meta || {}; draw(); }
  else if (msg.method === "ui/notifications/host-context-changed") { Object.assign(ctx, msg.params); draw(); }
  else if (msg.method === "ui/resource-teardown") send({ id: msg.id, result: {} });
  else if (msg.method === "ping" && msg.id != null) send({ id: msg.id, result: {} });
});
send({ id: 1, method: "ui/initialize", params: { appCapabilities: { availableDisplayModes: ["inline"] } } });
`;

/**
 * The page a frame runs for a compiled app. `kit` is `{ origin }` to link the
 * kit's files from the app's origin (a board), or `{ texts: { core, charts,
 * css } }` to carry them inline (a page drawn alone). `css` is the app's own
 * Tailwind classes, compiled (lib/frameStyles.js); `strings` the blocks' few
 * words in the reader's language.
 */
export function documentFor({ modules, entry, kit, css = "", title = "", strings = {} }) {
  const names = Object.keys(modules);
  const defs = names
    .map((name) => `${JSON.stringify(name)}: function (require, module, exports, React) {\n${inert(modules[name])}\n}`)
    .join(",\n");
  const escaped = String(title).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  return [
    "<!doctype html>",
    '<html lang="en"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escaped}</title>`,
    ...kitTags(kit, needsCharts(modules)).filter((tag) => !tag.startsWith("<script")),
    `<style>${BASE_CSS}${String(css).replace(/<\/(style)/gi, "<\\/$1")}</style>`,
    '</head><body><div id="root"></div>',
    ...kitTags(kit, needsCharts(modules)).filter((tag) => tag.startsWith("<script")),
    `<script>(function () {\n"use strict";\nvar ENTRY = ${JSON.stringify(entry)};\nvar NAMES = ${JSON.stringify(names)};\nvar STRINGS = ${inert(JSON.stringify(strings))};\nvar DEFS = {\n${defs}\n};\n${GLUE}\n})();</script>`,
    "</body></html>",
  ].join("\n");
}

/**
 * The app as a whole artifact folder, built: its manifest, its sources under
 * `src/`, the page the host built from them and the data schema. What
 * `checkBundle` holds it to, the same as any folder.
 */
export function appFolder({ manifest, app, schema, page }) {
  const files = { "artifact.json": JSON.stringify(manifest) };
  for (const [name, text] of Object.entries(app?.files || {})) files[`${APP_SOURCE_DIR}${name}`] = text;
  files[manifest?.app?.entry || APP_PAGE] = page;
  if (manifest?.app?.data) files[manifest.app.data] = JSON.stringify(schema);
  return files;
}

/**
 * Deterministic cache key for a compiled app bundle so switching Canvas tabs
 * or opening a frame in focused view reuses the built document without
 * re-running Sucrase and Tailwind.
 */
export function appBuildKey({ manifest, app, schema, strings = {}, origin = "" }) {
  const files = Object.entries(app?.files || {}).sort(([a], [b]) => a.localeCompare(b));
  const sortedStrings = Object.entries(strings || {}).sort(([a], [b]) => a.localeCompare(b));
  const payload = JSON.stringify([origin, manifest, app?.entry || "", files, schema, sortedStrings]);
  let hash = 0x811c9dc5;
  for (let i = 0; i < payload.length; i++) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `${(hash >>> 0).toString(16)}:${payload.length}`;
}

const MAX_COMPILED_APPS = 24;

/** Bounded LRU promise cache for compiled app pages (evicts rejected loads). */
export function createAppBuildCache(limit = MAX_COMPILED_APPS) {
  const cache = new Map();
  return {
    get(key, build) {
      if (cache.has(key)) {
        const hit = cache.get(key);
        cache.delete(key);
        cache.set(key, hit);
        return hit;
      }
      const pending = Promise.resolve().then(build);
      pending.catch(() => {
        if (cache.get(key) === pending) cache.delete(key);
      });
      cache.set(key, pending);
      if (cache.size > limit) cache.delete(cache.keys().next().value);
      return pending;
    },
    clear: () => cache.clear(),
    size: () => cache.size,
  };
}
