#!/usr/bin/env node
// Builds the kit an agent's app runs on, and what says which kit that is.
//
// An app the agent builds (`app.kind: "react"`, lib/reactApp.js) imports
// React, `duct/ui` (shadcn), `duct/charts` (shadcn's chart over Recharts),
// `duct/blocks` (Duct's report parts, bound to the run) and lucide icons.
// The kit is those, built once into files the app serves from its own
// origin (public/frame-kit/, gitignored), each named by its hash. Every app
// frame loads the same files, pinned by hash (SRI) and allowed by exact
// address in the frame policy, so the browser fetches each once for all the
// frames on a board while each frame stays its own sandbox.
//
//   kit-<hash>.js        React (Preact's compat layer), duct/ui, duct/blocks,
//                        duct/host, the icons; every app frame
//   charts-<hash>.js     duct/charts and recharts; only a frame that imports them
//   kit-<hash>.css       Tailwind's preflight, the frame theme
//                        (src/frame-kit/theme.css) and every class the kit uses
//   tailwind-<hash>.json what the host compiles an app's own Tailwind classes
//                        against, at draw time (lib/frameStyles.js)
//
// Measured on 2026-12-12 (Chromium, 10 frames on one page): preact/compat
// and React 19 both run Radix and Recharts with no shim; preact is 225 KB
// smaller and about 3 MB lighter per frame. Recharts adds 14 MB per open
// frame, which is why it is a file of its own.
//
// It also writes two checked-in files from what it built:
//   src/lib/frameKit.gen.js  the files, their integrity and the module names
//   backend/agents/skills/library/app/kit.md
//                            the kit's reference for the app skill, read
//                            from the components' own exports, variants and
//                            `doc`, never written by hand
//
// `--check` builds in memory and fails when either checked-in file differs
// (check:parity); `predev` and `prebuild` run it plainly, so a dev server and
// a deploy always serve the files their manifest names.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { compile } from "tailwindcss";
import { candidatesOf } from "../src/lib/frameStyles.js";

const APP = join(dirname(fileURLToPath(import.meta.url)), "..");
const KIT = join(APP, "src", "frame-kit");
const UI = join(APP, "src", "components", "ui");
const PUBLIC = join(APP, "public", "frame-kit");
const GEN = join(APP, "src", "lib", "frameKit.gen.js");
const REFERENCE = join(APP, "..", "backend", "agents", "skills", "library", "app", "kit.md");
const URL_DIR = "/frame-kit/";
const CHECK = process.argv.includes("--check");

const read = (...parts) => readFileSync(join(...parts), "utf8");
const pkg = (name) => JSON.parse(read(APP, "node_modules", name, "package.json")).version;

/** The modules an app may import, and the ones only the charts file carries. */
const MODULES = ["react", "react-dom", "react-dom/client", "react/jsx-runtime", "duct/ui", "duct/blocks", "duct/host", "lucide-react", "duct/charts", "recharts"];
const CHART_MODULES = ["duct/charts", "recharts"];

const REACT_ALIAS = {
  react: "preact/compat",
  "react-dom": "preact/compat",
  "react-dom/client": "preact/compat/client",
  "react/jsx-runtime": "preact/compat/jsx-runtime",
};

const COMMON = {
  bundle: true,
  minify: true,
  format: "iife",
  platform: "browser",
  target: "es2020",
  legalComments: "none",
  write: false,
  logLevel: "silent",
  jsx: "automatic",
  define: { "process.env.NODE_ENV": '"production"' },
  absWorkingDir: APP,
};

// The charts file takes React, and `cn`, from the core's registry, so both
// files share one React and one set of hooks.
const fromRegistry = {
  name: "from-registry",
  setup(b) {
    const names = /^(react|react-dom|react-dom\/client|react\/jsx-runtime|@\/lib\/utils)$/;
    b.onResolve({ filter: names }, (args) => ({ path: args.path, namespace: "registry" }));
    b.onLoad({ filter: /.*/, namespace: "registry" }, (args) => ({
      contents: args.path === "@/lib/utils"
        ? "module.exports = { cn: window.__duct.modules['duct/ui'].cn };"
        : `module.exports = window.__duct.modules[${JSON.stringify(args.path)}];`,
      loader: "js",
    }));
  },
};

async function bundle(entry, extra) {
  const result = await build({ ...COMMON, entryPoints: [join(KIT, entry)], ...extra });
  return result.outputFiles[0].text;
}

// --- Styles ----------------------------------------------------------------------------

function chartColours() {
  const styles = join(APP, "src", "app", "styles");
  const take = (text) => Object.fromEntries([...text.matchAll(/--(chart-[1-5]):\s*([^;]+);/g)].slice(0, 5).map((m) => [m[1], m[2].trim()]));
  const light = take(read(styles, "tokens.css"));
  const dark = take(read(styles, "theme.css").split(/\.dark\s*\{/)[1] || "");
  const rule = (set) => Object.entries(set).map(([k, v]) => `--${k}: ${v};`).join(" ");
  return `:root { ${rule(light)} }\n.dark { ${rule(dark)} }\n`;
}

/** What Tailwind compiles against: its theme, the animations shadcn uses, its variants, the frame's theme. */
function tailwindInput({ preflight }) {
  const sheets = {
    "tailwindcss/theme.css": read(APP, "node_modules", "tailwindcss", "theme.css"),
    "tailwindcss/preflight.css": read(APP, "node_modules", "tailwindcss", "preflight.css"),
    "tw-animate-css": read(APP, "node_modules", "tw-animate-css", "dist", "tw-animate.css"),
    "shadcn/tailwind.css": read(APP, "node_modules", "shadcn", "dist", "tailwind.css"),
    "duct/frame-theme.css": read(KIT, "theme.css") + chartColours(),
  };
  const input = [
    "@layer theme, base, components, utilities;",
    '@import "tailwindcss/theme.css" layer(theme);',
    preflight ? '@import "tailwindcss/preflight.css" layer(base);' : "",
    '@import "tw-animate-css";',
    '@import "shadcn/tailwind.css";',
    '@import "duct/frame-theme.css";',
    "@tailwind utilities;",
  ].filter(Boolean).join("\n");
  if (!preflight) delete sheets["tailwindcss/preflight.css"];
  return { input, sheets };
}

async function kitCss() {
  const { input, sheets } = tailwindInput({ preflight: true });
  const compiler = await compile(input, { base: APP, loadStylesheet: async (id) => ({ content: sheets[id] ?? "", base: APP, path: id }) });
  const sources = [
    ...readdirSync(UI).filter((f) => f.endsWith(".tsx")).map((f) => read(UI, f)),
    ...readdirSync(KIT).filter((f) => /\.(jsx?|tsx?)$/.test(f)).map((f) => read(KIT, f)),
    read(KIT, "ui", "extra.tsx"),
  ];
  // `Skeleton` is styled by a class of the app's own (styles/skeleton.css),
  // not by Tailwind classes, so the compiler above never sees it: without
  // this the kit's Skeleton drew nothing at all in a frame.
  return compiler.build([...new Set(sources.flatMap(candidatesOf))]) + read(APP, "src", "app", "styles", "skeleton.css");
}

// --- The reference ---------------------------------------------------------------------

/** Exported names of one module, as esbuild reads them. */
async function exportsOf(file) {
  const result = await build({ entryPoints: [file], bundle: false, format: "esm", write: false, metafile: true, logLevel: "silent", absWorkingDir: APP, outdir: "out" });
  return Object.values(result.metafile.outputs)[0].exports.filter((n) => n !== "default").sort();
}

/** The options of each `cva` variant in a source file: `{ variant: [...], size: [...] }`. */
function variantsOf(text) {
  const at = text.indexOf("variants: {");
  if (at < 0) return {};
  const groups = {};
  let depth = 0;
  let group = null;
  for (const line of text.slice(at + "variants: {".length).split("\n")) {
    const key = line.match(/^\s*(?:"([^"]+)"|([A-Za-z][\w-]*))\s*:/);
    if (key && depth === 0 && /\{\s*$/.test(line)) group = groups[key[1] || key[2]] = [];
    else if (key && depth === 1 && group) group.push(key[1] || key[2]);
    for (const ch of line.replace(/"[^"]*"|'[^']*'|`[^`]*`/g, "")) depth += ch === "{" ? 1 : ch === "}" ? -1 : 0;
    if (depth < 0) break;
  }
  return groups;
}

async function blockDocs() {
  const result = await build({
    ...COMMON, format: "esm", platform: "node", minify: false, alias: { "@": join(APP, "src"), ...REACT_ALIAS },
    stdin: { contents: 'export * from "./blocks.jsx";', resolveDir: KIT, loader: "js" },
  });
  const blocks = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`);
  return Object.entries(blocks).filter(([, v]) => typeof v === "function" && v.doc).map(([name, v]) => ({ name, ...v.doc }));
}

async function reference(icons) {
  const lines = [
    "<!-- Generated by app/scripts/build-frame-kit.mjs from the kit's own sources. Do not edit by hand. -->",
    "",
    "# The kit an app may import",
    "",
    "These, `react` and the app's own files are all a frame loads. Ordinary parts come from here; write your own only for what must be unique.",
    "",
    "## duct/blocks: bound to the run by path",
    "",
    "A path is a string into `data` (`\"pages\"`, `\"goal.value\"`); a block sorts, filters, limits and sums as it draws. Each keeps 10 rows and Show all, cards on a phone and 44px targets.",
    "",
  ];
  for (const b of await blockDocs()) {
    lines.push(`- \`<${b.name}>\`: ${b.summary}`);
    for (const [prop, says] of Object.entries(b.props)) lines.push(`  - \`${prop}\`: ${says}`);
  }
  lines.push("- `useRun()` the run, `useHost()` theme and locale, `pick(data, path)`, `format(value, kind, locale)`.", "");
  lines.push("## duct/ui: shadcn", "", "Styled with Tailwind classes, as in shadcn. `cn(...)` merges classes.", "");
  const files = ["alert-dialog", "badge", "breadcrumb", "button", "card", "checkbox", "clamp-text", "dialog", "dropdown-menu", "input", "label", "popover", "progress", "select", "separator", "sheet", "skeleton", "slider", "switch", "table", "tabs", "textarea", "tooltip"];
  for (const name of files) {
    const text = read(UI, `${name}.tsx`);
    const variants = Object.entries(variantsOf(text)).map(([g, o]) => `${g}: ${o.join(" | ")}`).join("; ");
    lines.push(`- ${(await exportsOf(join(UI, `${name}.tsx`))).join(", ")}${variants ? ` (${variants})` : ""}`);
  }
  const extra = read(KIT, "ui", "extra.tsx");
  for (const chunk of extra.split(/\n\/\/ --- /).slice(1)) {
    const names = [...chunk.matchAll(/^function (\w+)/gm)].map((m) => m[1]).filter((n) => /^[A-Z]/.test(n));
    const variants = Object.entries(variantsOf(chunk)).map(([g, o]) => `${g}: ${o.join(" | ")}`).join("; ");
    if (names.length) lines.push(`- ${names.join(", ")}${variants ? ` (${variants})` : ""}`);
  }
  lines.push("", "## duct/host: what the app reaches through Duct", "");
  lines.push("Every call goes through Duct to a tool the manifest declares in `capabilities.tools`; a page drawn alone has no host and each call fails with code `no_host`, so draw the run first.");
  lines.push("- `callTool(name, args)`: a tool's structured result; throws `HostError` (`.message`, `.code`: `not_declared`, `rate_limited`, `too_large`, `no_host`, …; `.data`: the refusal's other fields, such as `retry_after`)");
  lines.push("- `useTool(name, args)`: `{ data, error, loading, reload }`, called again when `args` change, and when Duct changed the project from the chat beside the app");
  lines.push("- `useDuctWork()`: `{ working, post }`: whether Duct is working in the chat beside the app, and the reference of the post it has open (as `read_posts` gave it) or \"\". Say so on that one thing and hold its buttons; `callTool(\"stop_duct\")` on a press stops it (needs `stop_duct`)");
  lines.push("- `useProjectChange(again)`: for an app that reads with `callTool`: `again` runs when Duct changed the project from the chat beside it. Read again there, quietly, and keep what the person had open");
  lines.push("- `useStored(key, initial)`: `[value, setValue, { loaded, saving, error }]`, state kept between visits (needs `storage`)");
  lines.push("- `storage.get(key)`, `.set(key, value)`, `.delete(key)`, `.list(prefix)`: JSON values (needs `storage`)");
  lines.push("- `db.query(sql, params)` rows as objects, `db.exec(sql, params)`, `db.batch([{ sql, params }])` in one transaction: SQLite (needs `db`)");
  lines.push("", "## duct/charts: shadcn chart, and all of Recharts", "");
  lines.push("- ChartContainer (`config={{ clicks: { label: \"Clicks\" } }}`; a series with no `color` takes Duct's next chart colour; marks use `var(--color-clicks)`), ChartTooltip, ChartTooltipContent, ChartLegend, ChartLegendContent");
  lines.push("- Every Recharts export: BarChart, Bar, LineChart, Line, AreaChart, Area, PieChart, Pie, XAxis, YAxis, CartesianGrid, ReferenceLine, Cell, LabelList, ResponsiveContainer and the rest. Loaded only when imported.", "");
  lines.push(`## lucide-react: ${icons.length} icons`, "", icons.join(", "), "");
  return lines.join("\n");
}

// --- Writing ---------------------------------------------------------------------------

const digest = (text, algo) => createHash(algo).update(text).digest(algo === "sha384" ? "base64" : "hex");
const fileOf = (stem, ext, text) => ({ path: `${URL_DIR}${stem}-${digest(text, "sha256").slice(0, 12)}.${ext}`, integrity: `sha384-${digest(text, "sha384")}`, bytes: Buffer.byteLength(text), text });

const core = await bundle("core.js", { alias: { "@": join(APP, "src"), ...REACT_ALIAS } });
const chartsJs = await bundle("charts.entry.js", { alias: { "@": join(APP, "src") }, plugins: [fromRegistry] });
const css = await kitCss();
const tailwind = JSON.stringify(tailwindInput({ preflight: false }));
const icons = (await exportsOf(join(KIT, "icons.js")));
const files = { core: fileOf("kit", "js", core), charts: fileOf("charts", "js", chartsJs), css: fileOf("kit", "css", css), tailwind: fileOf("tailwind", "json", tailwind) };

const manifest = Object.fromEntries(Object.entries(files).map(([k, f]) => [k, { path: f.path, integrity: f.integrity, bytes: f.bytes }]));
const gen = `// Generated by scripts/build-frame-kit.mjs. Do not edit by hand.
// The kit an app frame loads: each file's address on this origin, its
// integrity and its size, from preact@${pkg("preact")}, radix-ui@${pkg("radix-ui")}, recharts@${pkg("recharts")},
// lucide-react@${pkg("lucide-react")} and tailwindcss@${pkg("tailwindcss")} (all MIT).

export const FRAME_KIT = ${JSON.stringify(manifest, null, 2)};

/** What an app may import from outside itself. */
export const KIT_MODULES = ${JSON.stringify(MODULES)};

/** The modules only the charts file carries. */
export const CHART_MODULES = ${JSON.stringify(CHART_MODULES)};

/** The icons \`lucide-react\` has in a frame. */
export const KIT_ICONS = ${JSON.stringify(icons)};
`;
const ref = await reference(icons);

if (CHECK) {
  const stale = [[GEN, gen], [REFERENCE, ref]].filter(([path, text]) => !existsSync(path) || read(path) !== text);
  if (stale.length) {
    console.error(`${stale.map(([p]) => p.slice(APP.length - 3)).join(" and ")} stale: run \`node scripts/build-frame-kit.mjs\` and commit.`);
    process.exit(1);
  }
} else {
  mkdirSync(PUBLIC, { recursive: true });
  const keep = new Set(Object.values(files).map((f) => f.path.slice(URL_DIR.length)));
  for (const name of readdirSync(PUBLIC)) if (!keep.has(name)) rmSync(join(PUBLIC, name));
  for (const f of Object.values(files)) writeFileSync(join(PUBLIC, f.path.slice(URL_DIR.length)), f.text);
  writeFileSync(GEN, gen);
  writeFileSync(REFERENCE, ref);
  console.log(Object.entries(files).map(([k, f]) => `${k} ${f.bytes}`).join(", "));
}
