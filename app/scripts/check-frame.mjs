#!/usr/bin/env node
// Is a stored page or app readable and usable as drawn? Reads one artifact
// row (JSON) on stdin, hosts it the way the board does (lib/reactApp.js for
// an app, the page as it is for a page report, under the frame policy, sent
// its run over the MCP Apps bridge with Duct's theme), and measures it in
// Chromium at 390 and 1440 wide, light and dark:
//
//   - text against what is really behind it, words on fills included, at
//     4.5:1 (3:1 large): the QA camera's own audit (`measureInPage`,
//     desktop/e2e/page.mjs), not a second copy;
//   - text under 12px as drawn, SVG labels scaled by their viewBox included,
//     which a computed font size alone misses;
//   - controls with no name, and targets under 44px (a checkbox counts with
//     its label);
//   - anything wider than the frame.
//
// Prints a JSON report; exits 1 when anything fails, naming each finding
// with its size and theme. The canvas eval runs it on every page and app a
// run stores (backend/tests/eval/cases/canvas.py). It needs no dev server:
// the host is a few lines here, and Duct's colours come from the app's own
// token files. Duct's font is not loaded (the frame falls back to the system
// font), so sizes are measured, not the face.
//
//   node scripts/check-frame.mjs < row.json
//
// Playwright comes from site/ (PLAYWRIGHT_FROM in a worktree without it),
// as check-layout.mjs finds it, or from the main checkout beside a worktree.

import { mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { measureInPage } from "../../desktop/e2e/page.mjs";
import { REFUSAL, refusal } from "../src/lib/appHost.js";
import { hostContext } from "../src/lib/artifactFormat.js";
import { withFramePolicy } from "../src/lib/framePolicy.js";
import { appPage } from "./frame-kit-node.mjs";

const APP = join(dirname(fileURLToPath(import.meta.url)), "..");
const REPO = join(APP, "..");
const req = createRequire(import.meta.url);
// A worktree sits at <repo>/.worktrees/<name>, so the main checkout's site/ is tried too.
const FROM = [process.env.PLAYWRIGHT_FROM, join(REPO, "site"), join(REPO, "..", "..", "site")].filter(Boolean);
const { chromium } = req(req.resolve("playwright", { paths: FROM }));

/** The rules this check holds a frame to (the accessibility skill's numbers). */
export const MIN_TEXT_PX = 12;
export const MIN_TARGET_PX = 44;
const SIZES = [390, 1440];
const THEMES = ["light", "dark"];

/** What runs inside the frame beside `measureInPage`: names, targets and
 *  drawn text size. Self-contained: it goes in as source text. */
function measureControls(minText, minTarget) {
  const named = (el) => {
    const label = el.getAttribute("aria-label") || el.getAttribute("title") || "";
    const by = (el.getAttribute("aria-labelledby") || "").split(/\s+/).map((id) => document.getElementById(id)?.textContent || "").join("");
    const own = el.matches("input,select,textarea") ? [...(el.labels || [])].map((l) => l.textContent).join("") + (el.placeholder || "") : el.textContent;
    const alt = [...el.querySelectorAll("img[alt]")].map((i) => i.alt).join("");
    return Boolean((label + by + own + alt).replace(/\s+/g, ""));
  };
  const unnamed = [], small = [], tiny = new Map();
  for (const el of document.querySelectorAll("button, a[href], input:not([type=hidden]), select, textarea, summary, [role=button], [role=tab]")) {
    const box = el.getBoundingClientRect();
    if (!box.width || !box.height || getComputedStyle(el).visibility === "hidden") continue;
    const what = `${el.tagName.toLowerCase()}${el.type ? `[${el.type}]` : ""} "${(el.textContent || el.value || "").trim().slice(0, 30)}"`;
    if (!named(el)) unnamed.push(what);
    const wrap = el.closest("label") || [...(el.labels || [])][0];
    const hit = wrap ? wrap.getBoundingClientRect() : box;
    const inline = el.matches("a") && getComputedStyle(el).display === "inline";
    if (!inline && (Math.max(box.width, hit.width) < minTarget || Math.max(box.height, hit.height) < minTarget)) {
      small.push(`${what} ${Math.round(Math.max(box.width, hit.width))}×${Math.round(Math.max(box.height, hit.height))}`);
    }
  }
  const walk = document.createTreeWalker(document.body, 4);
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const text = node.textContent.trim().replace(/\s+/g, " ").slice(0, 40);
    const el = node.parentElement;
    if (!text || el.closest("script,style,title,[aria-hidden=true]")) continue;
    const box = el.getBoundingClientRect();
    if (!box.width || !box.height) continue;
    const style = getComputedStyle(el);
    if (style.visibility === "hidden" || style.clip === "rect(0px, 0px, 0px, 0px)" || (box.width <= 1 && box.height <= 1)) continue;
    let px = parseFloat(style.fontSize);
    const svg = el.closest("svg");
    // An SVG label is drawn at its font size times the drawing's scale.
    if (svg && el instanceof SVGElement && svg.getScreenCTM) {
      const m = svg.getScreenCTM();
      if (m) px *= Math.sqrt(Math.abs(m.a * m.d - m.b * m.c));
    }
    px = Math.round(px * 10) / 10;
    if (px < minText && !tiny.has(text)) tiny.set(text, px);
  }
  const sideways = document.documentElement.scrollWidth > document.documentElement.clientWidth + 1;
  return { unnamed: unnamed.slice(0, 10), small_targets: small.slice(0, 10), tiny_text: Object.fromEntries([...tiny].slice(0, 10)), sideways };
}

/** The frame's document for a row: an app built, or a page as it is. */
async function documentOf(row) {
  const meta = row.meta || {};
  if (meta.app?.files) {
    const { page, problem } = await appPage(meta.app, meta.manifest?.title || row.title || "");
    if (problem) throw new Error(`the app does not build: ${problem}`);
    return page;
  }
  if (typeof meta.page === "string" && meta.page) return meta.page;
  throw new Error("neither a page nor an app");
}

const TOKENS = ["--background", "--card", "--muted", "--foreground", "--muted-foreground", "--success", "--warning", "--destructive", "--border", "--primary", "--primary-foreground", "--brand", "--chart-5"];
const css = ["tokens.css", "theme.css"].map((f) => readFileSync(join(APP, "src", "app", "styles", f), "utf8")).join("\n");

// JSON written into an inline script: a "</script>" in a page would end it.
const embed = (value) => JSON.stringify(value).replace(/</g, "\\u003c");

// What this host answers an app's every call: there is no Duct behind it, so
// the app is measured as a card or a share link draws it, with no host
// (lib/appHost.js `createHostlessCaller`). Left unanswered, a call waited out
// the kit's five minutes and the check measured the app's waiting state.
const NO_HOST = refusal(REFUSAL.noHost, "This app is not open in Duct.");

// The host: OwnBlock's half of the bridge, as small as it can be.
const HOST = (doc, run, ctx, accents) => `<!doctype html><html class="${ctx.theme === "dark" ? "dark" : ""}"><head><style>${css}
html,body{margin:0;background:var(--background)} iframe{display:block;width:100%;border:0;height:40rem;color-scheme:light}</style></head>
<body><iframe sandbox="allow-scripts"></iframe><script>
const frame = document.querySelector("iframe");
frame.srcdoc = ${embed(doc)};
const post = (m) => frame.contentWindow.postMessage(Object.assign({ jsonrpc: "2.0" }, m), "*");
addEventListener("message", (e) => {
  if (e.source !== frame.contentWindow) return;
  const m = e.data || {};
  if (m.method === "ui/initialize") post({ id: m.id, result: { protocolVersion: "2026-01-26", hostInfo: { name: "Duct", version: "1" }, hostCapabilities: {}, hostContext: ${embed(ctx)} } });
  else if (m.method === "ui/notifications/initialized") { post({ method: "ui/notifications/tool-result", params: { content: [], structuredContent: ${embed(run)}, _meta: { "ai.getduct/theme": ${embed(accents)} } } }); document.body.dataset.sent = "1"; }
  else if (m.method === "ui/notifications/size-changed") frame.style.height = Math.min(20000, Math.ceil(m.params.height)) + "px";
  else if (m.method === "notifications/message" && m.params && m.params.level === "error") document.body.dataset.error = String(m.params.data).slice(0, 200);
  else if (m.method === "tools/call" && m.id != null) post({ id: m.id, result: ${embed(NO_HOST)} });
  else if (m.method === "tools/list" && m.id != null) post({ id: m.id, result: { tools: [] } });
});
</script></body></html>`;

async function measure(browser, row, doc, width, theme) {
  const page = await browser.newPage({ viewport: { width, height: 900 }, colorScheme: theme });
  try {
    // Read Duct's colours for this theme from its own token files.
    await page.setContent(`<html class="${theme === "dark" ? "dark" : ""}"><head><style>${css}</style></head><body></body></html>`);
    const t = await page.evaluate((names) => Object.fromEntries(names.map((n) => [n, getComputedStyle(document.documentElement).getPropertyValue(n).trim()])), TOKENS);
    const ctx = hostContext({
      theme, locale: "en", display: "page",
      tokens: { card: t["--card"], muted: t["--muted"], foreground: t["--foreground"], mutedForeground: t["--muted-foreground"], success: t["--success"], warning: t["--warning"], destructive: t["--destructive"], border: t["--border"] },
    });
    const accents = { primary: t["--primary"], onPrimary: t["--primary-foreground"], brand: t["--brand"], secondary: t["--chart-5"] };
    const fills = `<style>:root{--duct-primary:${accents.primary};--duct-on-primary:${accents.onPrimary}}</style>`;
    await page.setContent(HOST(withFramePolicy(doc, fills), row.structured_json || {}, ctx, accents));
    await page.waitForSelector("body[data-sent]", { timeout: 10_000 });
    await page.waitForTimeout(600);
    const error = await page.evaluate(() => document.body.dataset.error || "");
    if (error) return { error };
    const frame = await (await page.$("iframe")).contentFrame();
    const host = await page.evaluate(() => {
      const pens = document.createElement("canvas").getContext("2d");
      pens.fillStyle = getComputedStyle(document.body).backgroundColor;
      pens.fillRect(0, 0, 1, 1);
      const [r, g, b] = pens.getImageData(0, 0, 1, 1).data;
      return { base: [r, g, b, 1], dark: false };
    });
    const audit = await frame.evaluate(`(${measureInPage})(true, ${JSON.stringify(host)})`);
    const controls = await frame.evaluate(`(${measureControls})(${MIN_TEXT_PX}, ${MIN_TARGET_PX})`);
    const height = await frame.evaluate(() => document.documentElement.scrollHeight);
    // SHOTS_DIR: a picture of the frame as drawn, light only, for the canvas
    // eval's judge of what a person sees (backend/tests/eval/cases/canvas.py).
    if (process.env.SHOTS_DIR && theme === "light") {
      mkdirSync(process.env.SHOTS_DIR, { recursive: true });
      // The whole frame, to a cap: the judge reads the top first, as a person does.
      await page.evaluate((h) => { document.querySelector("iframe").style.height = `${Math.min(h, 2400)}px`; }, height);
      await page.waitForTimeout(200);
      await (await page.$("iframe")).screenshot({ path: join(process.env.SHOTS_DIR, `${width}.png`) });
    }
    return { audit, controls, height };
  } finally {
    await page.close();
  }
}

let input = "";
for await (const chunk of process.stdin) input += chunk;
const row = JSON.parse(input);
let doc;
try {
  doc = await documentOf(row);
} catch (err) {
  console.log(JSON.stringify({ ok: false, failures: [err.message] }));
  process.exit(1);
}
const browser = await chromium.launch();
const failures = [];
const heights = {};
try {
  for (const width of SIZES) {
    for (const theme of THEMES) {
      const at = `${width} ${theme}`;
      const found = await measure(browser, row, doc, width, theme);
      if (found.error) {
        failures.push(`${at}: the page reported an error: ${found.error}`);
        continue;
      }
      heights[at] = found.height;
      const { audit, controls } = found;
      for (const f of audit?.faint_text || []) failures.push(`${at}: "${f.text}" at ${f.contrast}:1 (${f.px}px)`);
      for (const [text, px] of Object.entries(controls.tiny_text)) failures.push(`${at}: "${text}" drawn at ${px}px, under ${MIN_TEXT_PX}`);
      for (const c of controls.unnamed) failures.push(`${at}: ${c} has no name`);
      for (const c of controls.small_targets) failures.push(`${at}: ${c}, under ${MIN_TARGET_PX}px`);
      for (const w of audit?.wider_than_the_pane || []) failures.push(`${at}: ${w} is wider than the frame`);
      if (controls.sideways) failures.push(`${at}: the page scrolls sideways`);
    }
  }
} finally {
  await browser.close();
}
console.log(JSON.stringify({ ok: failures.length === 0, heights, failures: [...new Set(failures)].slice(0, 30) }, null, 2));
process.exit(failures.length ? 1 : 0);
