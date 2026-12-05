#!/usr/bin/env node
// Does every API card's example mount? Writes one board per card, laid out the
// way a canvas loads the system (support.js, then tokens.css, bundle.css and
// duct.js from ds/duct/), renders each with the canvas's own runtime, and fails
// on a part the bundle lacks, a page error, or a board that draws nothing.
//
//   node design/tools/ds-check.mjs --runtime <dc-runtime.js> [--theme dark] [Name ...]
//
// --runtime is the canvas's artifact-type/dc-runtime.js (read it from the
// Duct Prototype canvas with the Artifact tool); it is the board's React 18 and
// its x-import, so this proves the cards against what a canvas runs, not a
// stand-in. Writes OUT/design-system/check/<Name>.png and specimens.png, a
// contact sheet of them all: look at it, the pass is only half the check.
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { COMPONENTS, EXAMPLE_VALS } from "./components.mjs";
import { REPO } from "./tokens.mjs";

const req = createRequire(import.meta.url);
const { chromium } = req(req.resolve("playwright", { paths: [process.env.PLAYWRIGHT_FROM || join(REPO, "site")] }));
const sharp = req(req.resolve("sharp", { paths: [join(REPO, "app")] }));
const OUT = resolve(process.env.OUT || join(tmpdir(), "duct-design"));
const DS = join(OUT, "design-system", "project");
const CHECK = join(OUT, "design-system", "check");
const args = process.argv.slice(2);
const runtimeAt = args.indexOf("--runtime");
if (runtimeAt < 0) throw new Error("--runtime <the canvas's artifact-type/dc-runtime.js> is required");
const runtime = args.splice(runtimeAt, 2)[1];
const themeAt = args.indexOf("--theme");
const theme = themeAt >= 0 ? args.splice(themeAt, 2)[1] : "light";
const only = args;
for (const f of ["tokens.css", "components/bundle.css", "components/duct.js"]) {
  if (!existsSync(join(DS, f))) throw new Error(`no ${join(DS, f)}: run design-system.mjs and ds-bundle.mjs first`);
}

// The board's folder, as a canvas holds it: the system under ds/duct/.
mkdirSync(join(CHECK, "ds", "duct", "components"), { recursive: true });
copyFileSync(runtime, join(CHECK, "support.js"));
for (const f of ["tokens.css", "components/bundle.css", "components/duct.js"]) copyFileSync(join(DS, f), join(CHECK, "ds", "duct", f));

const W = 760;
const H = 520;
const cards = COMPONENTS.filter((c) => c.example && (!only.length || only.includes(c.name)));
for (const c of cards) writeFileSync(join(CHECK, `${c.name}.dc.html`), board(c));

const TYPES = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript" };
const browser = await chromium.launch({ headless: true });
const shots = [];
let failed = 0;
try {
  for (const c of cards) {
    const ctx = await browser.newContext({ viewport: { width: W, height: H } });
    await ctx.route("**/*", (route) => {
      const u = new URL(route.request().url());
      if (/fonts\.(googleapis|gstatic)\.com$/.test(u.hostname)) return route.continue();
      if (u.hostname !== "board.local") return route.abort();
      const f = join(CHECK, decodeURIComponent(u.pathname).slice(1));
      if (!existsSync(f)) return route.fulfill({ status: 404, body: "" });
      return route.fulfill({ body: readFileSync(f), contentType: TYPES[f.endsWith(".dc.html") ? ".html" : extname(f)] || "application/octet-stream" });
    });
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message.split("\n")[0]));
    page.on("console", (m) => { if (m.type() === "error") errors.push(m.text().split("\n")[0]); });
    await page.goto(`http://board.local/${c.name}.dc.html`, { waitUntil: "load" });
    await page.waitForTimeout(1500);
    const named = [...new Set([...c.example.matchAll(/component-from-global-scope="Duct\.(\w+)"/g)].map((m) => m[1]))];
    const state = await page.evaluate((names) => ({
      missing: names.filter((n) => !window.Duct || typeof window.Duct[n] === "undefined"),
      drawn: document.body.innerText.trim().length + document.querySelectorAll("svg, input, button, [role]").length,
    }), named);
    const png = join(CHECK, `${c.name}${theme === "light" ? "" : `@${theme}`}.png`);
    await page.screenshot({ path: png });
    await ctx.close();
    const problems = [
      ...state.missing.map((n) => `no Duct.${n} in the bundle`),
      ...errors.filter((e) => !/Failed to load resource/.test(e)).slice(0, 3),
      ...(state.drawn ? [] : ["drew nothing"]),
    ];
    if (problems.length) failed += 1;
    console.log(`${problems.length ? "✗" : "✓"} ${c.name}${problems.length ? `: ${problems.join("; ")}` : ""}`);
    shots.push({ name: c.name, png });
  }
} finally {
  await browser.close();
}

// A contact sheet: every specimen at half size, four across.
const COLS = 4;
const tw = W / 2;
const th = H / 2;
const tiles = await Promise.all(shots.map(async (s, i) => ({
  input: await sharp(s.png).resize(tw, th).png().toBuffer(),
  left: (i % COLS) * (tw + 8),
  top: Math.floor(i / COLS) * (th + 8),
})));
await sharp({ create: { width: COLS * (tw + 8), height: Math.ceil(shots.length / COLS) * (th + 8), channels: 3, background: "#888" } })
  .composite(tiles).png().toFile(join(CHECK, `specimens${theme === "light" ? "" : `@${theme}`}.png`));
console.log(`${cards.length - failed} of ${cards.length} cards mount; contact sheet → ${join(CHECK, `specimens${theme === "light" ? "" : `@${theme}`}.png`)}`);
process.exit(failed ? 1 : 0);

function board(c) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${c.name}</title>
<script src="./support.js"></script>
<link rel="stylesheet" href="ds/duct/tokens.css">
<link rel="stylesheet" href="ds/duct/components/bundle.css">
<script src="ds/duct/components/duct.js"></script>
</head>
<body>
<x-dc>
<helmet>
<style>body{margin:0}</style>
</helmet>
<x-import component-from-global-scope="Duct.Root" theme="${theme}">
<div style="width: ${W}px; height: ${H}px; box-sizing: border-box; padding: 32px">
${c.example.replace(/<!--[\s\S]*?-->\n?/g, "")}
</div>
</x-import>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"$preview":{"width":${W},"height":${H}}}'>
class Component extends DCLogic {
  renderVals() { return ${JSON.stringify(EXAMPLE_VALS)}; }
}
</script>
</body>
</html>
`;
}
