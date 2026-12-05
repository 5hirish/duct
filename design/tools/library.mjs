// The canvas's library: the theme every board is painted with, and the parts a
// new design is built from, on two pages of their own.
//
//   🎨 Foundations   colour, type, space and shape, drawn from the code's tokens
//                    (tokens.mjs). Every swatch is painted from duct-theme.css,
//                    the one stylesheet every board takes its colours and radius
//                    from, so a value changed there shows here and on every screen.
//   🧩 Components    four parts a design imports instead of redrawing (Button,
//                    Badge, Input, Card: their classes read from the app's own
//                    source), then every component of the design system as the
//                    app renders it, one board each, grouped as in the system.
//
//   node design/tools/library.mjs --from <live canvas.json> [--css <duct-app.css>]
//        [--previews <dir>] [--images <json>] [--link-theme <dir of live boards>]
//
// --css is the canvas's stylesheet (default OUT/boards/duct-app.css, capture.mjs's);
// it names the app's font classes and lets each board be measured. --previews is
// design-system.mjs's components/ folder (each <Name>/preview.html). --images maps
// a picture a preview shows (its src) to the canvas's /_blob/ url for it.
// --link-theme rewrites boards made before duct-theme.css existed so they link it.
// Writes OUT/library/project/: the boards, duct-theme.css and, with --from, that
// canvas.json with both pages put in after the other reference pages' first.
// layout.mjs keeps both pages: it owns only the cover and the workspace pages.

import { createRequire } from "node:module";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { COMPONENTS } from "./components.mjs";
import { HEADER, SIDEBAR } from "./shell.mjs";
import { REPO, themeCss, tokens } from "./tokens.mjs";

const req = createRequire(import.meta.url);
const OUT = resolve(process.env.OUT || join(tmpdir(), "duct-design"));
const PROJECT = join(OUT, "library", "project");
const args = process.argv.slice(2);
const opt = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : null);
const CSS = opt("--css") || join(OUT, "boards", "duct-app.css");
const PREVIEWS = opt("--previews") || join(OUT, "design-system", "project", "components");
const IMAGES = opt("--images") ? JSON.parse(readFileSync(opt("--images"), "utf8")) : {};
const UI = join(REPO, "app/src/components/ui");

const PAGES = [
  { id: "foundations", name: "🎨 Foundations · colour, type, shape" },
  { id: "components", name: "🧩 Components · import them, don't redraw them" },
];
const GAP_X = 80;
const ROW_GAP = 380; // 120 between rows, plus room for the row's title above it

if (!existsSync(CSS)) throw new Error(`no ${CSS}: pass --css <the canvas's duct-app.css>`);
const appCss = readFileSync(CSS, "utf8");
// next/font's classes carry the hashed font files; a board's root names them.
const FONT = ["dm_sans", "jetbrains_mono"].map((f) => {
  const m = new RegExp(`\\.(${f}_[A-Za-z0-9_-]+__variable)\\b`).exec(appCss);
  if (!m) throw new Error(`no ${f} font class in ${CSS}`);
  return m[1];
}).join(" ");

rmSync(PROJECT, { recursive: true, force: true });
mkdirSync(PROJECT, { recursive: true });
writeFileSync(join(PROJECT, "duct-theme.css"), themeCss());

// --- the parts a design imports --------------------------------------------------------
const button = cva("button.tsx", "buttonVariants");
const badge = cva("badge.tsx", "badgeVariants");
const inputCls = classesOf("input.tsx", "Input");
const labelCls = classesOf("label.tsx", "Label");
const card = {
  base: classesOf("card.tsx", "Card"),
  variants: objectOf("card.tsx", "CARD_VARIANTS"),
  header: classesOf("card.tsx", "CardHeader"),
  title: classesOf("card.tsx", "CardTitle"),
  description: classesOf("card.tsx", "CardDescription"),
  footer: classesOf("card.tsx", "CardFooter"),
};
// The app joins a component's classes with cn(), which is tailwind-merge: a
// later class wins over an earlier one it conflicts with (border-border over
// border-transparent). Every combination is merged here, as the app would.
const { twMerge } = req(req.resolve("tailwind-merge", { paths: [join(REPO, "app")] }));
const combos = (base, a, b = { "": "" }) =>
  Object.fromEntries(Object.entries(a).flatMap(([ka, va]) => Object.entries(b).map(([kb, vb]) => [kb ? `${ka}|${kb}` : ka, twMerge(base, va, vb)])));
const BUTTON = combos(button.base, button.variants.variant, button.variants.size);
const BADGE = combos(badge.base, badge.variants.variant);
const CARD = combos(card.base, card.variants);
const outlineSm = BUTTON["outline|sm"];

// Each part: its file stem (the name a design imports it by), the props a
// design sets, the markup with {{holes}}, and the logic that fills them.
const PARTS = [
  {
    stem: "ui-button", name: "Button", width: null,
    summary: "The app's button: six variants, four sizes, the label you give it.",
    example: `<dc-import name="ui-button" variant="outline" size="sm" label="Cancel" hint-size="{W},{H}"></dc-import>`,
    props: {
      variant: { editor: "enum", options: Object.keys(button.variants.variant), default: "default" },
      size: { editor: "enum", options: ["default", "xs", "sm", "lg"], default: "default" },
      label: { editor: "text", default: "Save changes" },
    },
    markup: `<button type="button" class="{{cls}}">{{label}}</button>`,
    logic: `const CLS = ${JSON.stringify(BUTTON)};
return { cls: CLS[(this.props.variant ?? "default") + "|" + (this.props.size ?? "default")] || CLS["default|default"], label: this.props.label ?? "Save changes" };`,
  },
  {
    stem: "ui-badge", name: "Badge", width: null,
    summary: "A word of state in a capsule. Status tints the ground and colours the text.",
    example: `<dc-import name="ui-badge" variant="success" label="Connected" hint-size="{W},{H}"></dc-import>`,
    props: {
      variant: { editor: "enum", options: Object.keys(badge.variants.variant), default: "default" },
      label: { editor: "text", default: "Connected" },
    },
    markup: `<span class="{{cls}}">{{label}}</span>`,
    logic: `const CLS = ${JSON.stringify(BADGE)};
return { cls: CLS[this.props.variant] || CLS.default, label: this.props.label ?? "Connected" };`,
  },
  {
    stem: "ui-input", name: "Input", width: 320,
    summary: "A field with its label above it, never a placeholder standing in for one.",
    example: `<dc-import name="ui-input" label="Website" placeholder="getduct.ai" hint="Where your customers land." hint-size="320px,{H}"></dc-import>`,
    props: {
      label: { editor: "text", default: "Website" },
      placeholder: { editor: "text", default: "getduct.ai" },
      value: { editor: "text", default: "" },
      hint: { editor: "text", default: "" },
    },
    markup: `<div style="display: flex; flex-direction: column; gap: 8px; width: 100%">
<label class="${labelCls}">{{label}}</label>
<input class="${inputCls}" placeholder="{{placeholder}}" defaultValue="{{value}}">
<sc-if value="{{hasHint}}" hint-placeholder-val="{{ false }}"><p class="text-xs text-muted-foreground" style="margin: 0">{{hint}}</p></sc-if>
</div>`,
    logic: `return { label: this.props.label ?? "Website", placeholder: this.props.placeholder ?? "getduct.ai", value: this.props.value ?? "", hint: this.props.hint ?? "", hasHint: !!this.props.hint };`,
  },
  {
    stem: "ui-card", name: "Card", width: 360,
    summary: "The one bordered group: a title, a line, what it holds, and an action at its foot.",
    example: `<dc-import name="ui-card" title="Google Ads" description="Spend is up 14% this week." body="Three campaigns carry it." action="Open report" hint-size="360px,{H}"></dc-import>`,
    props: {
      variant: { editor: "enum", options: Object.keys(card.variants), default: "default" },
      size: { editor: "enum", options: ["default", "sm", "lg"], default: "default" },
      title: { editor: "text", default: "Google Ads" },
      description: { editor: "text", default: "Spend is up 14% this week." },
      body: { editor: "text", default: "Three campaigns carry it; the other two are flat." },
      action: { editor: "text", default: "Open report" },
    },
    markup: `<div class="{{cls}}" data-variant="{{variant}}" data-size="{{size}}">
<div class="${card.header}"><div class="${card.title}">{{title}}</div><div class="${card.description}">{{description}}</div></div>
<sc-if value="{{hasBody}}" hint-placeholder-val="{{ true }}"><div class="min-w-0">{{body}}</div></sc-if>
<sc-if value="{{hasAction}}" hint-placeholder-val="{{ true }}"><div class="${card.footer}"><button type="button" class="${outlineSm}">{{action}}</button></div></sc-if>
</div>`,
    logic: `const CLS = ${JSON.stringify(CARD)};
const v = CLS[this.props.variant] ? this.props.variant : "default";
const p = (k, d) => this.props[k] ?? d;
return { cls: CLS[v], variant: v, size: p("size", "default"), title: p("title", "Google Ads"),
  description: p("description", "Spend is up 14% this week."), body: p("body", "Three campaigns carry it; the other two are flat."),
  action: p("action", "Open report"), hasBody: !!p("body", "x"), hasAction: !!p("action", "x") };`,
  },
];

// --- the boards -------------------------------------------------------------------------
const req2 = req.resolve("playwright", { paths: [process.env.PLAYWRIGHT_FROM || join(REPO, "site")] });
const { chromium } = req(req2);
const MEASURE = join(OUT, "library", "measure");
rmSync(MEASURE, { recursive: true, force: true });
mkdirSync(MEASURE, { recursive: true });
writeFileSync(join(MEASURE, "duct-app.css"), appCss);
writeFileSync(join(MEASURE, "duct-theme.css"), themeCss());
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
// The canvas serves the fonts from its asset store; here, Google's copies of
// the same families stand in, close enough to size a frame.
const STAND_IN = `<link href="https://fonts.googleapis.com/css2?family=DM+Sans:opsz,wght@9..40,400..700&family=JetBrains+Mono:wght@400..700&display=swap" rel="stylesheet"><style>[class*="dm_sans_"]{--font-dm-sans:"DM Sans"!important;--font-jetbrains-mono:"JetBrains Mono"!important}</style>`;
async function measure(markup, width) {
  await page.setViewportSize({ width, height: 900 });
  writeFileSync(join(MEASURE, "m.html"), `<!doctype html><html><head><link rel="stylesheet" href="duct-app.css"><link rel="stylesheet" href="duct-theme.css">${STAND_IN}<style>body{margin:0}</style></head><body><div id="m" style="display: inline-block; width: ${width ? `${width}px` : "auto"}">${markup}</div></body></html>`);
  await page.goto(`file://${join(MEASURE, "m.html")}`);
  await page.evaluate(() => document.fonts.ready);
  return page.evaluate(() => { const r = document.getElementById("m").getBoundingClientRect(); return { w: Math.ceil(r.width), h: Math.ceil(r.height) }; });
}

const boards = {};
const notes = {};
const files = {};
const put = (file, html, entry) => { files[file] = html; boards[file] = entry; };

// Foundations: three boards in a row.
{
  let x = 0;
  for (const [file, title, body] of [
    ["theme-colour.dc.html", "Colour: every token, light and dark", colourBoard()],
    ["theme-type.dc.html", "Type: the families and the scale", typeBoard()],
    ["theme-shape.dc.html", "Space, radius and elevation", shapeBoard()],
  ]) {
    const root = doc("foundations", body);
    const { h } = await measure(root, 1200);
    put(file, boardDocument(title, root, 1200, h), { x, y: 0, w: 1200, h, title, page: "foundations" });
    x += 1200 + GAP_X;
  }
  notes["lib-f-title"] = { x: 0, y: -300, text: "One theme file, every board", kind: "title1", maxW: x - GAP_X, page: "foundations" };
  notes["lib-f-how"] = {
    x: x, y: 0, w: 520, fill: "orange", page: "foundations",
    text: "Every board on this canvas takes its colours and its corner radius from one file, duct-theme.css. Change a value there (ask Claude: \"make the primary a deep teal\") and these swatches and every screen follow, light and dark.\n\n" +
      "That is for trying a look. To ship it, change app/src/app/styles/tokens.css (light) and theme.css (dark): the next refresh writes duct-theme.css again from the code.\n\n" +
      "Type sizes and spacing are the app's Tailwind scale, so they change in the code only. Pictures in the 'Every size' rows don't follow a theme change.",
  };
}

// Components: the four parts, then every component of the system by group.
{
  let x = 0;
  let rowH = 0;
  const partSize = {};
  for (const p of PARTS) {
    const vals = valsOf(p);
    const root = partRoot(p, fill(p.markup, vals));
    const m = await measure(root, p.width || 0);
    const w = p.width || m.w;
    partSize[p.stem] = { w, h: m.h };
    // The canvas's smallest frame is 40px a side.
    put(`${p.stem}.dc.html`, partDocument(p, w, m.h), { x, y: 0, w: Math.max(w, 40), h: Math.max(m.h, 40), title: `${p.name} · import as "${p.stem}"`, page: "components" });
    x += Math.max(w, 160) + GAP_X;
    rowH = Math.max(rowH, m.h);
  }
  notes["lib-c-parts"] = { x: 0, y: -300, text: "Import these, don't redraw them", kind: "title1", maxW: 1440, page: "components" };
  notes["lib-c-how"] = {
    x, y: 0, w: 560, fill: "orange", page: "components",
    text: "These four are the app's own Button, Badge, Input and Card: their classes are read from app/src/components/ui, so an instance looks exactly like the app.\n\n" +
      "Use one in any board with a line like\n<dc-import name=\"ui-button\" variant=\"outline\" label=\"Cancel\"></dc-import>\n" +
      "Each specimen below says which props it takes. Change a part here and every board that imports it changes too.\n\n" +
      "Everything else on this page is a picture-perfect specimen of a component, the app's own markup from /preview: copy from it, don't redraw it.",
  };

  let y = rowH + ROW_GAP;
  const groups = [...new Set(COMPONENTS.map((c) => c.group))];
  for (const group of groups) {
    let gx = 0;
    let gh = 0;
    for (const c of COMPONENTS.filter((k) => k.group === group)) {
      const preview = previewOf(c.name);
      if (!preview) { console.warn(`  no preview for ${c.name}: skipped`); continue; }
      const part = PARTS.find((p) => p.name === c.name);
      const root = doc("components", specimenBody(c, preview, part, part && partSize[part.stem]));
      const { h } = await measure(root, 800);
      const file = `cmp-${c.name.replace(/[A-Z]/g, (l, i) => (i ? "-" : "") + l.toLowerCase())}.dc.html`;
      put(file, boardDocument(`${c.name}: ${c.summary}`, root, 800, h), { x: gx, y, w: 800, h, title: c.name, page: "components" });
      gx += 800 + GAP_X;
      gh = Math.max(gh, h);
    }
    if (!gx) continue;
    notes[`lib-c-${group.toLowerCase().replace(/[^a-z]+/g, "-")}`] = { x: 0, y: y - 300, text: group, kind: "title1", maxW: gx - GAP_X, page: "components" };
    y += gh + ROW_GAP;
  }
}
await browser.close();
rmSync(MEASURE, { recursive: true, force: true });

for (const [file, html] of Object.entries(files)) writeFileSync(join(PROJECT, file), html);

// Boards made before the theme file existed link only duct-app.css.
const legacy = opt("--link-theme");
let linked = 0;
if (legacy) {
  for (const f of readdirSync(legacy).filter((n) => n.endsWith(".dc.html"))) {
    const html = readFileSync(join(legacy, f), "utf8");
    if (!html.includes('href="duct-app.css"') || html.includes("duct-theme.css")) continue;
    writeFileSync(join(PROJECT, f), html.replace(/(<link rel="stylesheet" href="duct-app\.css">)/, '$1\n<link rel="stylesheet" href="duct-theme.css">'));
    linked++;
  }
}

if (opt("--from")) {
  const canvas = JSON.parse(readFileSync(opt("--from"), "utf8"));
  const ours = new Set(PAGES.map((p) => p.id));
  // The app's frame shares the Components page but is layout.mjs's (shell.mjs makes it).
  const frame = new Set([`${SIDEBAR}.dc.html`, `${HEADER}.dc.html`]);
  for (const [p, b] of Object.entries(canvas.boards || {})) if (ours.has(b.page) && !boards[p] && !frame.has(p)) delete canvas.boards[p];
  canvas.boards = { ...canvas.boards, ...boards };
  canvas.order = [...(canvas.order || []).filter((p) => !boards[p] && canvas.boards[p]), ...Object.keys(boards)];
  canvas.notes = { ...Object.fromEntries(Object.entries(canvas.notes || {}).filter(([id]) => !id.startsWith("lib-"))), ...notes };
  // After the personas, before the site: the reference pages, in reading order.
  const pages = (canvas.pages || []).filter((p) => !ours.has(p.id));
  const at = pages.findIndex((p) => p.id === "personas");
  const firstRef = pages.findIndex((p) => /^(🌐|📐|🧱|📚|🗄|🎨|🧩)/.test(p.name));
  pages.splice(at >= 0 ? at + 1 : firstRef < 0 ? pages.length : firstRef, 0, ...PAGES);
  canvas.pages = pages;
  writeFileSync(join(PROJECT, "canvas.json"), JSON.stringify(canvas, null, 1));
}
console.log(`library: ${Object.keys(files).length} boards + duct-theme.css${linked ? `, ${linked} boards now link it` : ""} → ${PROJECT}${opt("--from") ? " (+ canvas.json)" : ""}`);

// --- Foundations ---------------------------------------------------------------------------

function colourBoard() {
  const GROUPS = [
    ["Surfaces and text", /^(background|foreground|card|popover|secondary|muted|accent)(-foreground)?$/, "The page, the card on it, and the text on each. Hierarchy comes from these steps, not from colour."],
    ["The one accent", /^(primary|brand|ring)(-foreground)?$/, "Orange as a fill (primary), as text (brand) and as the focus ring. One per screen."],
    ["Status", /^(destructive|success|warning|info)(-foreground)?$/, "Each a 10% tint with the colour as text, always beside a word or an icon."],
    ["Lines and fields", /^(border|input|control)$/, "Hairlines, field fills and the edge that says 'type here'."],
    ["Charts", /^chart-/, "Series in this order."],
    ["Sidebar", /^sidebar/, "The app's navigation column."],
    ["Brand", /^(orange|orange-h|navy|navy-2|navy-3|white|off)$/, "The site's and the wordmark's fixed inks. Not for app UI."],
    ["Mosaic", /^(tessera-|start-ground)/, "The stones of the threshold panels and the ground of /start."],
  ];
  const all = tokens.color.tokens;
  const used = new Set();
  const section = ([name, re, lead]) => {
    const list = all.filter((t) => re.test(t.name) && !used.has(t.name));
    list.forEach((t) => used.add(t.name));
    if (!list.length) return "";
    return `<section style="display: flex; flex-direction: column; gap: 4px; margin-top: 40px">
<h2 class="text-sm font-semibold" style="margin: 0">${esc(name)}</h2>
<p class="text-sm text-muted-foreground" style="margin: 0 0 12px">${esc(lead)}</p>
${list.map(swatchRow).join("\n")}
</section>`;
  };
  return `${heading("Colour", `${all.length} tokens, each in light and dark. Every swatch is painted from duct-theme.css, so this page shows what the boards use: change a value there and it changes here and on every screen. The values beside each are the code's.`)}
<div class="text-xs text-muted-foreground" style="display: grid; grid-template-columns: 96px 96px 240px 1fr; gap: 24px; margin-top: 32px; padding-bottom: 8px; border-bottom: 1px solid var(--border)"><span>Light</span><span>Dark</span><span>Token</span><span>What it is for</span></div>
${GROUPS.map(section).join("\n")}`;
}

function swatchRow(t) {
  const base = t.name.endsWith("-foreground") ? t.name.replace(/-foreground$/, "") : null;
  const chip = (dark) => {
    const inner = base
      ? `<div style="height: 44px; border-radius: 8px; background: var(--${base}); color: var(--${t.name}); display: flex; align-items: center; justify-content: center; font-size: 15px; font-weight: 600; box-shadow: inset 0 0 0 1px var(--border)">Aa</div>`
      : `<div style="height: 44px; border-radius: 8px; background: var(--${t.name}); box-shadow: inset 0 0 0 1px var(--border)"></div>`;
    return dark ? `<div class="dark" style="padding: 4px; border-radius: 11px; background: var(--background)">${inner}</div>` : `<div style="padding: 4px">${inner}</div>`;
  };
  const value = typeof t.value === "string" ? { light: t.value } : t.value;
  return `<div style="display: grid; grid-template-columns: 96px 96px 240px 1fr; gap: 24px; align-items: center; padding: 6px 0; border-bottom: 1px solid var(--border)">
${chip(false)}${chip(true)}
<div style="display: flex; flex-direction: column; gap: 2px; min-width: 0"><span class="font-mono text-xs font-semibold">--${esc(t.name)}</span><span class="font-mono text-muted-foreground" style="font-size: 11px; line-height: 15px; overflow-wrap: anywhere">${esc(value.light)}${value.dark ? ` · dark ${esc(value.dark)}` : ""}</span></div>
<span class="text-sm text-muted-foreground">${esc(t.usage || "")}</span>
</div>`;
}

function typeBoard() {
  const FAMILY = {
    "dm-sans": ["DM Sans", "var(--font-dm-sans), ui-sans-serif, system-ui, sans-serif"],
    "jetbrains-mono": ["JetBrains Mono", "var(--font-jetbrains-mono), ui-monospace, monospace"],
    serif: ["Georgia", "var(--serif)"],
  };
  const rows = tokens.type.groups.map((g) => `<section style="display: flex; flex-direction: column; margin-top: 40px">
<h2 class="text-sm font-semibold" style="margin: 0 0 12px">${esc(g.name)} · ${esc(FAMILY[g.family][0])}</h2>
${g.styles.map((s) => {
    const lh = typeof s.lineHeight === "number" ? s.lineHeight : s.lineHeight;
    const style = `font-family: ${FAMILY[g.family][1]}; font-size: ${s.fontSize}; line-height: ${lh}; font-weight: ${s.fontWeight}${s.letterSpacing ? `; letter-spacing: ${s.letterSpacing}` : ""}`;
    const spec = `${parseFloat(s.fontSize)} / ${typeof lh === "number" ? lh : parseFloat(lh)} · ${s.fontWeight}${s.letterSpacing ? ` · ${s.letterSpacing}` : ""}`;
    return `<div style="display: grid; grid-template-columns: 1fr 360px; gap: 32px; align-items: baseline; padding: 18px 0; border-bottom: 1px solid var(--border)">
<div style="${style}; min-width: 0">${esc(s.sample)}${s.name === "wordmark" ? '<span style="color: var(--orange)">.</span>' : ""}</div>
<div style="display: flex; flex-direction: column; gap: 4px"><span class="text-sm font-semibold">${esc(s.name)} <span class="font-mono text-xs font-normal text-muted-foreground">${esc(spec)}</span></span><span class="text-sm text-muted-foreground">${esc(s.usage)}</span></div>
</div>`;
  }).join("\n")}
</section>`).join("\n");
  return `${heading("Type", "DM Sans for everything read, Georgia for the one greeting, JetBrains Mono for figures that line up and for code. Hierarchy comes from weight and colour; the page title is the only big size in the app.")}
${rows}
<p class="text-sm text-muted-foreground" style="margin: 32px 0 0">Sizes are the app's Tailwind scale (text-xs 12, text-sm 14, text-2xl 24), so a change to them is a change in the code, not in duct-theme.css.</p>`;
}

function shapeBoard() {
  const space = tokens.spacing.tokens.map((s) => `<div style="display: grid; grid-template-columns: 120px 64px 1fr; gap: 24px; align-items: center; padding: 10px 0; border-bottom: 1px solid var(--border)">
<span class="font-mono text-xs font-semibold">${esc(s.value)}</span>
<div class="bg-primary/25" style="width: ${s.value}; height: 20px; border-radius: 2px"></div>
<span class="text-sm text-muted-foreground">${esc(s.usage)}</span>
</div>`).join("\n");
  const RADIUS_CLASS = { radius: null, "radius-sm": "rounded-sm", "radius-md": "rounded-md", "radius-lg": "rounded-lg", "radius-xl": "rounded-xl", "radius-2xl": "rounded-2xl", "radius-full": "rounded-full" };
  const radii = tokens.radius.tokens.filter((r) => RADIUS_CLASS[r.name]).map((r) => `<div style="display: flex; flex-direction: column; gap: 10px; width: 144px">
<div class="${RADIUS_CLASS[r.name]} bg-muted" style="width: 96px; height: 72px; box-shadow: inset 0 0 0 1.5px var(--control)"></div>
<span class="text-sm font-semibold">${esc(RADIUS_CLASS[r.name])} <span class="font-mono text-xs font-normal text-muted-foreground">${esc(r.value)}</span></span>
<span class="text-xs text-muted-foreground">${esc(r.usage)}</span>
</div>`).join("\n");
  const SHADOW_CLASS = { "shadow-xs": "shadow-xs", "shadow-overlay": "shadow-lg" };
  const shadows = tokens.shadow.tokens.map((s) => `<div style="display: flex; flex-direction: column; gap: 12px; width: 300px">
<div class="${SHADOW_CLASS[s.name]} rounded-xl border bg-card" style="height: 96px"></div>
<span class="text-sm font-semibold">${esc(SHADOW_CLASS[s.name])}</span>
<span class="text-sm text-muted-foreground">${esc(s.usage)}</span>
</div>`).join("\n");
  return `${heading("Space, radius and elevation", tokens.spacing.note)}
<section style="margin-top: 40px"><h2 class="text-sm font-semibold" style="margin: 0 0 12px">Space</h2>${space}</section>
<section style="margin-top: 48px"><h2 class="text-sm font-semibold" style="margin: 0 0 4px">Radius</h2><p class="text-sm text-muted-foreground" style="margin: 0 0 20px">${esc(tokens.radius.note)} Every corner is cut from --radius in duct-theme.css.</p><div style="display: flex; flex-wrap: wrap; gap: 32px 24px">${radii}</div></section>
<section style="margin-top: 48px"><h2 class="text-sm font-semibold" style="margin: 0 0 4px">Elevation</h2><p class="text-sm text-muted-foreground" style="margin: 0 0 20px">${esc(tokens.shadow.note)}</p><div style="display: flex; gap: 40px; padding: 8px">${shadows}</div></section>`;
}

function heading(title, lead) {
  return `<p class="text-xs font-semibold text-brand" style="margin: 0 0 12px; letter-spacing: 0.02em">Duct · foundations</p>
<h1 class="font-semibold" style="margin: 0 0 12px; font-size: 40px; line-height: 1.1; letter-spacing: -0.015em">${esc(title)}</h1>
<p class="text-muted-foreground" style="margin: 0; max-width: 760px; font-size: 16px; line-height: 1.55">${esc(lead)}</p>`;
}

// --- Components --------------------------------------------------------------------------

function specimenBody(c, preview, part, size) {
  const reuse = part
    ? `<div class="rounded-lg bg-muted" style="margin-top: 16px; padding: 12px 14px; display: flex; flex-direction: column; gap: 6px">
<span class="text-xs font-semibold">Import it: ${esc(Object.keys(part.props).join(", "))}</span>
<code class="font-mono text-xs" style="overflow-wrap: anywhere">${esc(part.example.replace("{W}", `${size.w}px`).replace("{H}", `${size.h}px`))}</code>
</div>`
    : "";
  const source = c.source.map((s) => s.replace(/^app\/src\/components\//, "")).join(" · ");
  return `<p class="text-xs font-semibold text-brand" style="margin: 0 0 10px; letter-spacing: 0.02em">${esc(c.group)}</p>
<h1 class="font-semibold" style="margin: 0 0 8px; font-size: 28px; line-height: 1.15; letter-spacing: -0.01em">${esc(c.name)}</h1>
<p class="text-sm text-muted-foreground" style="margin: 0; max-width: 640px">${esc(c.summary)}</p>
<p class="font-mono text-muted-foreground" style="margin: 8px 0 0; font-size: 11px; line-height: 16px">${esc(source)}${c.scene ? ` · /preview → ${esc(c.scene)}` : ""}</p>
${reuse}
<div class="rounded-xl border bg-background" style="margin-top: 24px; padding: 24px; position: relative">
${preview}
</div>`;
}

function previewOf(name) {
  const f = join(PREVIEWS, name, "preview.html");
  if (!existsSync(f)) return null;
  const html = readFileSync(f, "utf8");
  const body = /<body[^>]*>([\s\S]*)<\/body>/.exec(html)?.[1] || "";
  // The preview's own two wrappers (padding 24, position relative) give way to the specimen frame's.
  const inner = body.trim().replace(/^<div style="padding: 24px"><div style="position: relative">/, "").replace(/<\/div><\/div>$/, "");
  return inner
    .replace(/src="([^"]+)"/g, (m, src) => {
      if (IMAGES[src]) return `src="${IMAGES[src]}"`;
      console.warn(`  ${name}: picture ${src} has no canvas url: map it with --images`);
      return m;
    })
    // A board is a template: text that looks like one of its holes must stay text.
    .replace(/\{\{/g, "{​{");
}

function partRoot(p, inner) {
  return `<div class="${FONT} font-sans text-foreground antialiased" style="display: ${p.width ? "block" : "inline-flex"}${p.width ? "; width: 100%" : ""}">${inner}</div>`;
}

function partDocument(p, w, h) {
  const props = { ...p.props, $preview: { width: w, height: h } };
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${esc(p.name)} (import as ${p.stem})</title>
<script src="./support.js"></script>
<link rel="stylesheet" href="duct-app.css">
<link rel="stylesheet" href="duct-theme.css">
</head>
<body>
<x-dc>
<helmet>
<style>
body{margin:0}
</style>
</helmet>
${partRoot(p, p.markup)}
</x-dc>
<script type="text/x-dc" data-dc-script data-props='${JSON.stringify(props).replace(/&/g, "&amp;").replace(/'/g, "&#39;")}'>
// ${p.summary} Generated by design/tools/library.mjs from app/src/components/ui: change the component there.
class Component extends DCLogic {
renderVals() {
${p.logic}
}
}
</script>
</body>
</html>
`;
}

// The props' defaults, through the part's own logic: what the board shows alone.
function valsOf(p) {
  const defaults = Object.fromEntries(Object.entries(p.props).map(([k, v]) => [k, v.default]));
  // eslint-disable-next-line no-new-func
  return new Function("props", `return (function () { ${p.logic} }).call({ props });`)(defaults);
}

function fill(markup, vals) {
  return markup
    .replace(/<sc-if value="\{\{\s*(\w+)\s*\}\}"[^>]*>([\s\S]*?)<\/sc-if>/g, (m, k, inner) => (vals[k] ? inner : ""))
    .replace(/\{\{\s*([\w.]+)\s*\}\}/g, (m, k) => {
      if (!(k in vals)) throw new Error(`no value for {{${k}}}`);
      return esc(vals[k]);
    });
}

// --- the page around a board -------------------------------------------------------------

function doc(kind, body) {
  return `<article class="${FONT} light bg-background font-sans text-foreground antialiased" style="width: ${kind === "foundations" ? 1200 : 800}px; box-sizing: border-box; padding: ${kind === "foundations" ? "64px 72px 72px" : "40px 40px 48px"}">
${body}
</article>`;
}

function boardDocument(title, root, w, h) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${esc(title)}</title>
<script src="./support.js"></script>
<link rel="stylesheet" href="duct-app.css">
<link rel="stylesheet" href="duct-theme.css">
</head>
<body>
<x-dc>
<helmet>
<style>
body{margin:0}
</style>
</helmet>
${root}
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"$preview":{"width":${w},"height":${h}}}'>
class Component extends DCLogic {
renderVals() { return {}; }
}
</script>
</body>
</html>
`;
}

// --- reading the app's components ---------------------------------------------------------

function source(file) {
  return readFileSync(join(UI, file), "utf8").replace(/^\s*\/\/.*$/gm, "");
}

// The text of the balanced (…) or {…} that opens at `start`.
function balanced(text, start) {
  const open = text[start];
  const close = open === "(" ? ")" : "}";
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    if (text[i] === '"' || text[i] === "'" || text[i] === "`") {
      const q = text[i];
      for (i++; i < text.length && text[i] !== q; i++) if (text[i] === "\\") i++;
      continue;
    }
    if (text[i] === open) depth++;
    else if (text[i] === close && --depth === 0) return text.slice(start + 1, i);
  }
  throw new Error("unbalanced");
}

function cva(file, name) {
  const text = source(file);
  const at = text.indexOf(`const ${name} = cva(`);
  if (at < 0) throw new Error(`no ${name} in ${file}`);
  // eslint-disable-next-line no-new-func
  const [base, config] = new Function(`return [${balanced(text, text.indexOf("(", at))}]`)();
  return { base, variants: config.variants };
}

function objectOf(file, name) {
  const text = source(file);
  const at = text.indexOf(`const ${name} = {`);
  if (at < 0) throw new Error(`no ${name} in ${file}`);
  // eslint-disable-next-line no-new-func
  return new Function(`return {${balanced(text, text.indexOf("{", at))}}`)();
}

// The literal classes a component passes to cn(), before the caller's own.
function classesOf(file, fn) {
  const text = source(file);
  const at = text.search(new RegExp(`function ${fn}\\(`));
  if (at < 0) throw new Error(`no ${fn} in ${file}`);
  const call = text.indexOf("cn(", at);
  const strings = [...balanced(text, call + 2).matchAll(/"([^"]*)"/g)].map((m) => m[1]);
  if (!strings.length) throw new Error(`no classes in ${fn} (${file})`);
  return strings.join(" ");
}

function esc(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
