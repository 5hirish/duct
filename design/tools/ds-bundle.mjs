#!/usr/bin/env node
// The Duct Design System's components as code a canvas can mount. Until this,
// the system held tokens, a stylesheet and a picture of each component, so a
// design on the canvas could only redraw a button, and every redraw was one
// more version of it. Now the system ships the app's own components:
//
//   components/duct.js             app/src/components/ui, bundled: window.Duct.Button,
//                                  Duct.DialogContent, … plus Duct.Root (theme and
//                                  providers) and Duct.Icon (the app's lucide set, by name)
//   tokens.css                     the colours and radius, and the two font families
//   api/components/<Comp>.md       one card a component: its parts, each part's props
//                                  and their values (read from the code), an example
//   README-consuming.md            the README's "Consuming this system" section, which
//                                  names the global and indexes every card
//
//   node design/tools/ds-bundle.mjs [--readme <the system's live README.md>]
//
// --readme writes OUT/design-system/project/README.md: the live book with its
// "Consuming this system" section replaced (or added at the end). The rest of
// the book is written by hand and stays as it is.
//
// The canvas gives every board React 18; the app runs 19. Two things differ
// for these components, and the bundle bridges both rather than forking them:
// React 18 does not hand a function component its `ref` (Radix positions a
// menu from its trigger's ref), so each function component is wrapped in
// forwardRef; and it reads React from the board's window.React, never its own.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { COMPONENTS } from "./components.mjs";
import { REPO, themeCss } from "./tokens.mjs";

const req = createRequire(import.meta.url);
const esbuild = req(req.resolve("esbuild", { paths: [join(REPO, "app")] }));
const OUT = resolve(process.env.OUT || join(tmpdir(), "duct-design"));
const DS = join(OUT, "design-system", "project");
const UI = join(REPO, "app/src/components/ui");
const NS = "Duct";
const args = process.argv.slice(2);
const readmeFrom = args.includes("--readme") ? args[args.indexOf("--readme") + 1] : null;

// The app's frame is two canvas parts of its own (shell.mjs), so the sidebar's
// pieces stay out: a design imports app-sidebar instead of building one.
const SKIP_FILES = new Set(["sidebar.tsx"]);
// Props that take markup rather than a value.
const SLOTS = new Set(["actions", "help", "example", "footer", "description"]);

// --- what the bundle exports: every component app/src/components/ui exports -------
const files = readdirSync(UI).filter((f) => /\.(tsx|jsx)$/.test(f) && !SKIP_FILES.has(f)).sort();
const defaults = new Set();
const exportsOf = (file) => {
  const text = readFileSync(join(UI, file), "utf8");
  const names = new Set();
  for (const m of text.matchAll(/^export\s*\{([^}]*)\}/gm)) m[1].split(",").map((s) => s.trim()).forEach((n) => n && names.add(n));
  for (const m of text.matchAll(/^export function ([A-Za-z]\w*)/gm)) names.add(m[1]);
  // `export default function EmptyState`: imported as the module's default.
  for (const m of text.matchAll(/^export default function ([A-Za-z]\w*)/gm)) { names.add(m[1]); defaults.add(`${file}:${m[1]}`); }
  // A component is named in PascalCase; buttonVariants, useConfirm and the like are not.
  return [...names].filter((n) => /^[A-Z]/.test(n));
};
const parts = Object.fromEntries(files.map((f) => [f, exportsOf(f)]));
const owner = new Map();
for (const [f, names] of Object.entries(parts)) for (const n of names) if (!owner.has(n)) owner.set(n, f);

// Every lucide icon the app imports, so Duct.Icon offers the set the app uses.
const icons = new Set();
(function walk(dir) {
  for (const f of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, f.name);
    if (f.isDirectory()) walk(p);
    else if (/\.(jsx?|tsx?)$/.test(f.name)) {
      for (const m of readFileSync(p, "utf8").matchAll(/import\s*\{([^}]*)\}\s*from\s*"lucide-react"/g)) {
        for (const raw of m[1].split(",")) {
          const n = raw.trim().split(/\s+as\s+/)[0];
          if (/^[A-Z]\w*$/.test(n)) icons.add(n);
        }
      }
    }
  }
})(join(REPO, "app/src"));

const entry = `
import { expose, React } from "duct:react";
import { cn } from "@/lib/utils";
import { TooltipProvider } from "@/components/ui/tooltip";
import * as lucide from "duct:icons";
${files.map((f, i) => `import * as m${i} from "@/components/ui/${f.replace(/\.(tsx|jsx)$/, "")}";`).join("\n")}

const ICONS = {};
for (const [name, C] of Object.entries(lucide)) {
  ICONS[name] = C;
  if (name.endsWith("Icon") && name.length > 4) ICONS[name.slice(0, -4)] = ICONS[name.slice(0, -4)] || C;
}
const iconOf = (v) => (typeof v === "string" ? ICONS[v] || null : v);

/** The board's root: the theme, the app's type and ink, and the providers a component needs. */
function Root({ theme = "light", className, children, ...props }) {
  // An open dialog or menu portals to <body>, outside this div, so the theme
  // also goes where the app puts it: on <html>.
  React.useLayoutEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
  }, [theme]);
  return React.createElement("div", { ...props, className: cn(theme, "bg-background font-sans text-foreground antialiased", className) },
    React.createElement(TooltipProvider, { delayDuration: 200 }, children));
}

/** One of the app's lucide icons, by name: <x-import component-from-global-scope="${NS}.Icon" name="Plus">. */
function Icon({ name, size, className, ...props }) {
  const C = ICONS[name];
  if (!C) return null;
  return React.createElement(C, { "aria-hidden": props["aria-label"] ? undefined : "true", ...props, size, className });
}

const out = { Root, Icon, icons: Object.keys(ICONS).sort() };
${files.map((f, i) => parts[f].filter((n) => owner.get(n) === f).map((n) => `out.${n} = expose(m${i}.${defaults.has(`${f}:${n}`) ? "default" : n}, iconOf);`).join("\n")).join("\n")}
out.Root = expose(Root, iconOf);
out.Icon = expose(Icon, iconOf);
export default out;
`;

// React from the board, bridged to the components' React 19 habits.
const REACT_BRIDGE = `
export const React = window.React;
const wrapped = new WeakMap();
const isPlainFn = (t) => typeof t === "function" && !(t.prototype && t.prototype.isReactComponent);
// A function component written for React 19 takes \`ref\` as a prop. React 18
// strips it, so the component is rendered through forwardRef and given it back.
export function bridge(type) {
  if (!isPlainFn(type)) return type;
  let w = wrapped.get(type);
  if (!w) {
    w = React.forwardRef((props, ref) => type(ref == null ? props : { ...props, ref }));
    w.displayName = type.displayName || type.name;
    wrapped.set(type, w);
  }
  return w;
}
// What a board mounts: the bridge, plus an icon named by a string where the
// component expects an icon component (EmptyState's icon="Inbox").
export function expose(type, iconOf) {
  if (!type) return type;
  const inner = bridge(type);
  const outer = React.forwardRef((props, ref) => {
    const p = "icon" in props ? { ...props, icon: iconOf(props.icon) } : props;
    return React.createElement(inner, ref == null ? p : { ...p, ref });
  });
  outer.displayName = type.displayName || type.name;
  return outer;
}
export function jsx(type, props, key) {
  const t = bridge(type);
  return key === undefined ? React.createElement(t, props) : React.createElement(t, { ...props, key });
}
export const jsxs = jsx;
export const Fragment = React.Fragment;
`;

const virtual = {
  name: "duct-virtual",
  setup(build) {
    const ns = "duct";
    build.onResolve({ filter: /^(react|react-dom|react\/jsx-runtime|react\/jsx-dev-runtime|react-dom\/client|@lingui\/react\/macro|@lingui\/core\/macro|duct:react|duct:icons)$/ }, (a) => ({ path: a.path, namespace: ns }));
    build.onLoad({ filter: /.*/, namespace: ns }, (a) => {
      const contents = {
        react: "module.exports = window.React;",
        "react-dom": "module.exports = window.ReactDOM;",
        "react-dom/client": "module.exports = window.ReactDOM;",
        "react/jsx-runtime": 'export { jsx, jsxs, Fragment } from "duct:react";',
        "react/jsx-dev-runtime": 'export { jsx, jsx as jsxDEV, Fragment } from "duct:react";',
        "duct:react": REACT_BRIDGE,
        // The components' copy is English source text; a canvas has no catalogue.
        "@lingui/react/macro": "const t = (s, ...v) => (typeof s === 'string' ? s : String.raw({ raw: s }, ...v)); export const useLingui = () => ({ t, i18n: { _: t } }); export const Trans = ({ children }) => children;",
        "@lingui/core/macro": "export const t = (s, ...v) => (typeof s === 'string' ? s : String.raw({ raw: s }, ...v));",
        "duct:icons": `export { ${[...icons].sort().join(", ")} } from "lucide-react";`,
      }[a.path];
      return { contents, loader: "js", resolveDir: join(REPO, "app") };
    });
  },
};

const built = await esbuild.build({
  stdin: { contents: entry, loader: "jsx", resolveDir: join(REPO, "app"), sourcefile: "duct-design-system.jsx" },
  bundle: true,
  write: false,
  format: "cjs",
  platform: "browser",
  target: "es2020",
  minify: true,
  legalComments: "none",
  jsx: "automatic",
  tsconfig: join(REPO, "app/tsconfig.json"),
  define: { "process.env.NODE_ENV": '"production"' },
  plugins: [virtual],
  logLevel: "error",
});

// Built lazily, on the first look-up: React is the board's, and a board's
// scripts may run before its React has arrived.
const js = `/* Duct design system: the app's components (app/src/components/ui), built by design/tools/ds-bundle.mjs. window.${NS}.<Component>. */
(function () {
  var cache;
  function load() {
    if (cache) return cache;
    var module = { exports: {} };
    (function (module, exports) {
${built.outputFiles[0].text}
    })(module, module.exports);
    return (cache = module.exports.default || module.exports);
  }
  window.${NS} = new Proxy({}, {
    get: function (_, k) { return load()[k]; },
    has: function (_, k) { return k in load(); },
    ownKeys: function () { return Reflect.ownKeys(load()); },
    getOwnPropertyDescriptor: function (_, k) { var d = Object.getOwnPropertyDescriptor(load(), k); if (d) d.configurable = true; return d; }
  });
})();
`;

mkdirSync(join(DS, "components"), { recursive: true });
writeFileSync(join(DS, "components", "duct.js"), js);
// The fonts the app hangs on next/font's classes, named here as families the
// stylesheet's Google Fonts import loads.
writeFileSync(join(DS, "tokens.css"), `${themeCss()}
:root {
  --font-dm-sans: "DM Sans";
  --font-jetbrains-mono: "JetBrains Mono";
}
`);
const exported = [...owner.keys()];
console.log(`bundle: ${exported.length} components from ${files.length} files, ${icons.size} icons, ${Math.round(js.length / 1024)} KB → ${join(DS, "components", "duct.js")}`);

// --- the cards ----------------------------------------------------------------------
mkdirSync(join(DS, "api", "components"), { recursive: true });
const index = [];
for (const c of COMPONENTS) {
  const mine = c.source.filter((s) => s.startsWith("app/src/components/ui/")).map((s) => s.split("/").pop()).filter((f) => parts[f]);
  const names = c.parts || mine.flatMap((f) => parts[f].filter((n) => owner.get(n) === f));
  const card = cardOf(c, names);
  writeFileSync(join(DS, "api", "components", `${c.name}.md`), card);
  index.push({ c, names });
}
const consuming = consumingSection(index);
writeFileSync(join(OUT, "design-system", "README-consuming.md"), consuming);
if (readmeFrom) {
  const book = readFileSync(readmeFrom, "utf8");
  const at = book.indexOf("\n## Consuming this system");
  writeFileSync(join(DS, "README.md"), `${(at >= 0 ? book.slice(0, at) : book).trimEnd()}\n\n${consuming}`);
}
console.log(`cards: ${index.length} in ${join(DS, "api", "components")}; ${index.filter((i) => i.names.length).length} mount real components`);

// --- writing a card -------------------------------------------------------------------

function cardOf(c, names) {
  const lines = [`# ${c.name}`, "", c.summary, ""];
  if (!names.length) {
    lines.push("**Not mountable.** This one is a pattern of utilities or an app-level component, not a part of `app/src/components/ui`; draw it as markup with the app's classes, after its picture in `components/" + c.name + "/preview.html`.", "");
  } else {
    lines.push(`**Mount:** ${names.map((n) => `\`${NS}.${n}\``).join(", ")}`, "");
    for (const n of names) {
      const props = propsOf(owner.get(n), n);
      if (!props.length) continue;
      lines.push(`### ${n}`, "", "| Prop | Values | Default |", "|---|---|---|");
      for (const p of props) lines.push(`| \`${kebab(p.name)}\` | ${p.values ? p.values.map((v) => `\`${v}\``).join(" · ") : p.kind || "text"} | ${p.default ? `\`${p.default}\`` : "—"} |`);
      lines.push("");
    }
    lines.push("Props are attributes, kebab-case (`default-value`). A boolean or a number goes in a hole (`open=\"{{ true }}\"`); a bare value is a string. Element content is `children`; a part's slot that takes markup (`actions`, `help`, `example`) is a child element with `dc-slot=\"actions\"`. `class` adds the app's own utility classes.", "");
  }
  if (c.example) lines.push("## Example", "", "```html", c.example.trim(), "```", "");
  lines.push(`**The rule:** \`components/${c.name}/README.md\`. **In the code:** ${c.source.map((s) => `\`${s}\``).join(", ")}.`, "");
  return lines.join("\n");
}

function consumingSection(entries) {
  const rows = entries.map(({ c, names }) => `| ${c.group} | [${c.name}](api/components/${c.name}.md) | ${names.length ? names.slice(0, 4).map((n) => `\`${NS}.${n}\``).join(", ") + (names.length > 4 ? ` +${names.length - 4}` : "") : "markup"} |`);
  return `## Consuming this system

The system's components are the app's own, from \`app/src/components/ui\`, bundled as the global \`window.${NS}\`. Mount them; never redraw one in markup. A redrawn button is a second button, and the next design copies whichever it saw last.

- **Namespace:** \`${NS.toLowerCase()}\`. **Global:** \`${NS}\` (\`${NS}.Button\`, \`${NS}.DialogContent\`).
- **Load, in this order, on a Design canvas:** \`tokens.css\`, \`components/bundle.css\`, then the script \`components/duct.js\`. React and ReactDOM come from the board (React 18).
- **Wrap the board in \`${NS}.Root\`**: it sets the theme (\`theme="light"\` or \`"dark"\`), the app's font and ink, and the providers tooltips need. Markup between components uses the app's classes (\`text-muted-foreground\`, \`gap-4\`) and tokens (\`var(--primary)\`).
- **Icons:** \`<x-import component-from-global-scope="${NS}.Icon" name="Plus"></x-import>\`, lucide by name, the ${icons.size} the app uses (\`${NS}.icons\` lists them). A component's \`icon\` prop takes the same name.
- **Overlays shown open** (a dialog, a menu): the root part with \`open="{{ true }}"\`, as each card shows.
- **Reuse first, change second, add last.** Mount the component that does the job. If one almost fits, change that component (mark it as a proposed change on the board) rather than drawing a variant beside it; a new component only when nothing does the job or the change would break Apple's HIG or the laws of UX for the screens already using it, and say which. Either way the change lands in \`app/src/components/ui\` first; the next refresh brings it here. The ladder in full: the Canon section of \`app/DESIGN.md\`.
- **The app's frame** (sidebar and top bar) is not here: on the Duct Prototype canvas every board imports the \`app-sidebar\` and \`app-header\` parts.

Each card under \`api/components/\` lists a component's parts, each part's props with the values the code allows, and an example. The rule for when to use it is the component's \`components/<Name>/README.md\`.

| Group | Component | Mount |
|---|---|---|
${rows.join("\n")}
`;
}

// --- reading props from the code -------------------------------------------------------

// A component's props: the names it destructures, their defaults, and the
// values its types or its cva() variants allow.
function propsOf(file, name) {
  const text = readFileSync(join(UI, file), "utf8");
  const at = text.search(new RegExp(`function ${name}\\s*\\(`));
  if (at < 0) return [];
  const open = text.indexOf("(", at);
  const params = balanced(text, open, "(", ")");
  const brace = params.indexOf("{");
  if (brace < 0) return [];
  const pattern = balanced(params, brace, "{", "}");
  const typeText = params.slice(brace + pattern.length);
  const variants = cvaOf(text);
  const props = [];
  for (const raw of splitTop(pattern.slice(1, -1))) {
    const t = raw.trim();
    if (!t || t.startsWith("...")) continue;
    const m = /^([A-Za-z_$][\w$]*)(?:\s*:\s*[A-Za-z_$][\w$]*)?(?:\s*=\s*([\s\S]+))?$/.exec(t);
    if (!m || ["className", "children"].includes(m[1])) continue;
    const p = { name: m[1], default: m[2]?.trim().replace(/^"(.*)"$/, "$1") };
    const union = new RegExp(`\\b${p.name}\\??\\s*:\\s*((?:\\s*\\|?\\s*(?:"[^"]*"|\\d+))+)`).exec(typeText) || new RegExp(`\\b${p.name}\\??\\s*:\\s*([A-Z]\\w*)\\b`).exec(typeText);
    const keyof = new RegExp(`\\b${p.name}\\??\\s*:\\s*keyof typeof (\\w+)`).exec(typeText);
    // A plain JS component says its values in a lookup table (WIDTHS[width])
    // or in its JSDoc (`@param align "start" | "center"`).
    const table = new RegExp(`\\b([A-Z][A-Z_]+)\\[${p.name}\\]`).exec(text);
    const doc = new RegExp(`@param\\s+${p.name}\\s+((?:"[^"]*"\\s*\\|\\s*)+"[^"]*")`).exec(text);
    if (variants[p.name]) p.values = variants[p.name];
    else if (keyof) p.values = keysOf(text, keyof[1]);
    else if (table && keysOf(text, table[1])) p.values = keysOf(text, table[1]);
    else if (doc) p.values = [...doc[1].matchAll(/"([^"]*)"/g)].map((v) => v[1]);
    else if (union && /["\d]/.test(union[1])) p.values = [...union[1].matchAll(/"([^"]*)"|(\d+)/g)].map((v) => v[1] ?? v[2]);
    else if (union && /^[A-Z]/.test(union[1])) {
      const alias = new RegExp(`type ${union[1]}\\s*=\\s*([^\\n]+)`).exec(text)?.[1];
      if (alias && /["\d]/.test(alias)) p.values = [...alias.matchAll(/"([^"]*)"|(\d+)/g)].map((v) => v[1] ?? v[2]);
    }
    if (!p.values && /^(true|false)$/.test(p.default || "")) p.kind = "boolean";
    if (!p.values && SLOTS.has(p.name)) p.kind = `markup: a child with \`dc-slot="${kebab(p.name)}"\``;
    if (!p.values && p.name === "icon") p.kind = "an icon's name (`Inbox`)";
    if (!p.values && /^on[A-Z]/.test(p.name)) p.kind = "a handler from `renderVals()`";
    props.push(p);
  }
  return props;
}

function cvaOf(text) {
  const out = {};
  for (const m of text.matchAll(/=\s*cva\(/g)) {
    const body = balanced(text, text.indexOf("(", m.index), "(", ")");
    const v = body.indexOf("variants:");
    if (v < 0) continue;
    const block = balanced(body, body.indexOf("{", v), "{", "}");
    for (const [k, inner] of topEntries(block)) if (inner.startsWith("{")) out[k] = topEntries(inner).map(([key]) => key);
  }
  return out;
}

function keysOf(text, name) {
  const at = text.search(new RegExp(`const ${name}\\s*=\\s*\\{`));
  return at < 0 ? null : topEntries(balanced(text, text.indexOf("{", at), "{", "}")).map(([k]) => k);
}

// `key: value` pairs at the top level of an object literal's text.
function topEntries(obj) {
  const inner = obj.slice(1, -1).replace(/\/\/[^\n]*/g, "");
  return splitTop(inner).map((s) => s.trim()).filter(Boolean).map((s) => {
    const m = /^("([^"]*)"|'([^']*)'|[\w$-]+)\s*:\s*([\s\S]*)$/.exec(s);
    return m ? [m[2] ?? m[3] ?? m[1], m[4].trim()] : null;
  }).filter(Boolean);
}

function splitTop(s) {
  const out = [];
  let depth = 0, quote = null, cur = "";
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (quote) { cur += ch; if (ch === quote && s[i - 1] !== "\\") quote = null; continue; }
    if (ch === '"' || ch === "'" || ch === "`") { quote = ch; cur += ch; continue; }
    if ("({[".includes(ch)) depth += 1;
    if (")}]".includes(ch)) depth -= 1;
    if (ch === "," && depth === 0) { out.push(cur); cur = ""; continue; }
    cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out;
}

function balanced(text, start, open, close) {
  let depth = 0, quote = null;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) { if (ch === quote && text[i - 1] !== "\\") quote = null; continue; }
    if (ch === '"' || ch === "'" || ch === "`") { quote = ch; continue; }
    if (ch === open) depth += 1;
    if (ch === close && (depth -= 1) === 0) return text.slice(start, i + 1);
  }
  return text.slice(start);
}

function kebab(s) {
  return s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
}

if (!existsSync(join(DS, "components", "bundle.css"))) console.log("note: no components/bundle.css here yet; design-system.mjs writes it");
