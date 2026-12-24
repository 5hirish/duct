// Apps that ship with Duct: how their source becomes data, and the rules it is held to.
//
// An app Duct ships (Daily brief is the first, #910) is written as ordinary
// files in src/shipped-apps/<key>/: its React source, flat, and an app.json
// with its title, icon, manifest and the run it opens on. Nothing imports
// those files. scripts/build-shipped-apps.mjs reads them and writes them out
// twice, from the two functions here:
//
//   - backend/service/app_host/_shipped.py (`shippedPython`), which the
//     backend stores as the project's copy of the app, a new version whenever
//     the source changes;
//   - src/lib/shippedApps.gen.js (`shippedModule`), so /preview, the fixtures
//     and the tests draw the app from the same source the backend ships.
//
// Both are checked in and held by `check:parity`: change an app, run
// `npm run shipped-apps:build`, commit both.
//
// A shipped app runs in the same sandbox as one the agent built and is held
// to the same rules. The backend is the authority (`check_app` and
// `check_capabilities` in backend/agents/artifacts/app.py); `shippedProblems`
// repeats the ones that can be read off the source, so a slip fails the app's
// own build and tests before it reaches a backend test.
//
// Plain module, no imports: the build script and vitest hand in what they need.

/** The file every shipped app starts from, and the one beside its source that is not source. */
export const SHIPPED_ENTRY = "App.jsx";
export const SHIPPED_MANIFEST = "app.json";

/** The backend's limits (app.py MAX_FILES, MAX_SOURCE_CHARS, OPEN_ROWS, MAX_REASON). */
export const MAX_FILES = 6;
export const MAX_SOURCE_CHARS = 80_000;
export const OPEN_ROWS = 10;
export const MAX_REASON_CHARS = 90;
/** A run's verdict is what the person will find, in a line (the app skill: 12 words or fewer). */
export const MAX_VERDICT_WORDS = 12;

const APP_FILE = /^[A-Za-z][A-Za-z0-9_-]{0,40}\.(jsx|tsx|js|ts)$/;
const KEY = /^[a-z][a-z0-9-]{0,40}$/;
/** What an app may import beside its own files (app.py `_PROVIDED`). */
const PROVIDED = new Set(["react", "react-dom", "react-dom/client", "react/jsx-runtime", "duct/ui", "duct/charts", "duct/blocks", "duct/host", "lucide-react", "recharts"]);
/** Tools that need no reason: the app's own store (catalogue.py USES_STORAGE). */
const NO_REASON = new Set(["storage", "db"]);

// The backend's patterns, kept in its order (page.py `_OUTSIDE`, app.py
// `_STORAGE`, `_ROWS`, `_SLICE`, `_SLICE_AT`, `_IMPORT`, `_CALLED`,
// `_HOST_IMPORT`, `_CHAIN`). They read comments too, as the backend's do.
const OUTSIDE = [
  /\b(?:src|href|action|poster|data)\s*=\s*["']?\s*(?:https?:)?\/\//i,
  /url\(\s*["']?\s*(?:https?:)?\/\//i,
  /@import\s+["']?\s*(?:https?:)?\/\//i,
  /\bimport\s*(?:\(|[^;]*?from)\s*["']\s*(?:https?:)?\/\//,
  /\b(?:fetch|importScripts|EventSource|WebSocket|sendBeacon)\s*\(/,
  /\bXMLHttpRequest\b/,
];
const STORAGE = /\b(?:localStorage|sessionStorage|indexedDB|document\.cookie)\b/;
const ROWS = /<(?:tr|li)\b|role\s*=\s*["'](?:row|listitem)["']/;
const SLICE = /\.slice\(\s*0\s*,/;
const SLICE_AT = /\.slice\(\s*0\s*,\s*(\d+)\s*\)/g;
const IMPORT = /^\s*(?:import|export)\b[^;'"]*?\bfrom\s*(["'])([^"']+)\1|^\s*import\s*(["'])([^"']+)\3|\bimport\s*\(\s*(["'])([^"']+)\5|\brequire\s*\(\s*(["'])([^"']+)\7/gm;
const CALLED = /\b(?:callTool|useTool)\(\s*["']([^"']+)["']/g;
const HOST_IMPORT = /import\s*\{([^}]*)\}\s*from\s*["']duct\/host["']/g;
const STORES = { storage: "storage", useStored: "storage", db: "db" };
const CHAIN = /(?<![.\w$])data\??\.([A-Za-z_]\w*)/g;

const own = (spec, names) => spec.startsWith("./") && names.some((name) => name === spec.slice(2) || name.replace(/\.(jsx|tsx|js|ts)$/, "") === spec.slice(2));

/**
 * Everything wrong with one shipped app, as lines; none when it can ship.
 * `app` is `{ key, title, icon, manifest, run, app: { entry, files } }`.
 */
export function shippedProblems(app) {
  const problems = [];
  const at = app?.key || "app";
  const files = app?.app?.files && typeof app.app.files === "object" ? app.app.files : {};
  const names = Object.keys(files);
  const tools = Array.isArray(app?.manifest?.capabilities?.tools) ? app.manifest.capabilities.tools : [];
  const reasons = app?.manifest?.capabilities?.reasons || {};
  const run = app?.run && typeof app.run === "object" ? app.run : {};

  if (!KEY.test(app?.key || "")) problems.push(`${at}: key is lower-case words joined by hyphens`);
  for (const field of ["title", "icon"]) if (typeof app?.[field] !== "string" || !app[field]) problems.push(`${at}: ${SHIPPED_MANIFEST} needs ${field}`);
  if (typeof run.title !== "string" || !run.title || typeof run.verdict !== "string" || !run.verdict) problems.push(`${at}: run needs a title and a verdict`);
  else if (run.verdict.trim().split(/\s+/).length > MAX_VERDICT_WORDS) problems.push(`${at}: the verdict is ${MAX_VERDICT_WORDS} words or fewer`);
  if (!Array.isArray(app?.manifest?.display) || !app.manifest.display.includes("page")) problems.push(`${at}: manifest.display holds "page"`);

  if (!names.length || names.length > MAX_FILES) problems.push(`${at}: ${names.length} files, 1 to ${MAX_FILES}`);
  if (app?.app?.entry !== SHIPPED_ENTRY || !(SHIPPED_ENTRY in files)) problems.push(`${at}: the entry is ${SHIPPED_ENTRY}`);
  for (const name of names) if (!APP_FILE.test(name) || typeof files[name] !== "string") problems.push(`${at}/${name}: not a script file of the app`);
  const size = names.reduce((sum, name) => sum + String(files[name]).length, 0);
  if (size > MAX_SOURCE_CHARS) problems.push(`${at}: ${size} characters in all, at most ${MAX_SOURCE_CHARS}`);

  const every = names.map((name) => files[name]).join("\n");
  if (ROWS.test(every) && every.includes(".map(") && !SLICE.test(every)) problems.push(`${at}: renders its rows with no limit; open on at most ${OPEN_ROWS}`);
  const declared = new Set(tools);
  const called = new Set();
  for (const name of names) {
    const text = String(files[name]);
    const outside = OUTSIDE.map((pattern) => text.match(pattern)).find(Boolean);
    if (outside) problems.push(`${at}/${name}: loads or calls something outside the app (${outside[0].trim()})`);
    if (STORAGE.test(text)) problems.push(`${at}/${name}: ${text.match(STORAGE)[0]} is not there in Duct's frame`);
    for (const [, limit] of text.matchAll(SLICE_AT)) if (Number(limit) > OPEN_ROWS) problems.push(`${at}/${name}: opens on ${limit} rows; at most ${OPEN_ROWS}`);
    for (const found of text.matchAll(IMPORT)) {
      const spec = found[2] || found[4] || found[6] || found[8];
      if (!PROVIDED.has(spec) && !own(spec, names)) problems.push(`${at}/${name}: imports ${spec}; only react, the kit and the app's own files`);
    }
    for (const [, field] of text.matchAll(CHAIN)) if (!(field in run) && field !== "window") problems.push(`${at}/${name}: reads data.${field}, which the run does not hold`);
    const imported = [...text.matchAll(HOST_IMPORT)].flatMap(([, list]) => list.split(",").map((part) => part.split(" as ")[0].trim()));
    for (const [used, tool] of Object.entries(STORES)) if (imported.includes(used)) called.add(tool);
    for (const [, tool] of text.matchAll(CALLED)) called.add(tool);
  }
  for (const tool of called) if (!declared.has(tool)) problems.push(`${at}: calls ${tool}, which manifest.capabilities.tools does not declare`);
  // Declared and never called is refused here too: the Access list would show a row for nothing.
  for (const tool of declared) if (!called.has(tool)) problems.push(`${at}: declares ${tool} and never calls it`);
  for (const tool of declared) {
    const reason = typeof reasons[tool] === "string" ? reasons[tool].trim() : "";
    if (!NO_REASON.has(tool) && !(reason.length > 0 && reason.length <= MAX_REASON_CHARS)) problems.push(`${at}: reasons.${tool} is one sentence of up to ${MAX_REASON_CHARS} characters`);
  }
  for (const tool of Object.keys(reasons)) if (!declared.has(tool)) problems.push(`${at}: reasons.${tool} is not among the tools`);
  return problems;
}

const hex = (code, width) => code.toString(16).padStart(width, "0");

/** A string as a Python literal of plain ASCII: quotes, backslashes, control characters and every character past ASCII escaped. */
function pythonString(text) {
  let out = '"';
  for (const char of text) {
    const code = char.codePointAt(0);
    if (char === '"' || char === "\\") out += `\\${char}`;
    else if (char === "\n") out += "\\n";
    else if (char === "\r") out += "\\r";
    else if (char === "\t") out += "\\t";
    else if (code < 0x20 || code === 0x7f) out += `\\x${hex(code, 2)}`;
    else if (code < 0x7f) out += char;
    // `\U` for a character outside the first plane: a pair of `\u` escapes is two lone halves in Python, not the character.
    else out += code > 0xffff ? `\\U${hex(code, 8)}` : `\\u${hex(code, 4)}`;
  }
  return `${out}"`;
}

const INDENT = "    ";

/**
 * A JSON value as a Python literal: dictionaries with their keys sorted and
 * one entry a line, so the same apps always give the same bytes and a change
 * to one file is a one-line diff.
 */
export function pythonLiteral(value, depth = 0) {
  if (value === null || value === undefined) return "None";
  if (value === true) return "True";
  if (value === false) return "False";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("a number that is not finite has no Python literal here");
    return String(value);
  }
  if (typeof value === "string") return pythonString(value);
  const pad = INDENT.repeat(depth + 1);
  const close = INDENT.repeat(depth);
  if (Array.isArray(value)) {
    if (!value.length) return "[]";
    return `[\n${value.map((item) => `${pad}${pythonLiteral(item, depth + 1)},\n`).join("")}${close}]`;
  }
  const keys = Object.keys(value).sort();
  if (!keys.length) return "{}";
  return `{\n${keys.map((key) => `${pad}${pythonString(key)}: ${pythonLiteral(value[key], depth + 1)},\n`).join("")}${close}}`;
}

const byKey = (apps) => Object.fromEntries([...apps].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)).map((app) => [app.key, app]));

/** backend/service/app_host/_shipped.py, whole. */
export function shippedPython(apps) {
  return [
    '"""Generated by app/scripts/build-shipped-apps.mjs from app/src/shipped-apps/. Do not edit.',
    "",
    "The apps that ship with Duct, as data: each one's title, icon, manifest, the run",
    "it opens on and its React source. Change an app's files there, run",
    "`npm --prefix app run shipped-apps:build`, and commit this file with them.",
    '"""',
    "",
    "# ruff: noqa",
    "",
    `SHIPPED: dict[str, dict] = ${pythonLiteral(byKey(apps))}`,
    "",
  ].join("\n");
}

/** src/lib/shippedApps.gen.js, whole: the same apps for the app's own previews, fixtures and tests. */
export function shippedModule(apps) {
  return [
    "// Generated by scripts/build-shipped-apps.mjs from src/shipped-apps/. Do not edit.",
    "//",
    "// The apps that ship with Duct, as the backend stores them",
    "// (backend/service/app_host/_shipped.py holds the same data): for /preview,",
    "// the fixtures and the tests, which draw the real app and not a sketch of it.",
    "",
    `export const SHIPPED_APPS = ${JSON.stringify(byKey(apps), null, 2)};`,
    "",
  ].join("\n");
}
