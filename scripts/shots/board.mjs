#!/usr/bin/env node
// Pictures of what an agent left on the board, for the QA agent's reviewers.
//
//   node scripts/shots/board.mjs --app http://localhost:3003 --rows rows.json --out <folder>
//
// `make qa` runs it after a conversation (backend/tests/eval/qa/pictures.py).
// Each stored document is drawn by the app itself, in the /preview scene
// `qa-artifact`: the pane's own header and BriefPane, so a report goes through
// StoredArtifactRun and ArtifactView. Nothing here draws a lookalike. The row
// is handed to the page before it loads (`window.__qaArtifact`), so no backend
// and no sign-in are involved.
//
// rows.json is a list of stored rows as the app reads them, each with a
// file-safe `name`: { name, id, group_id, title, version, content_type,
// content, meta, structured_json }.
//
// Into the folder, for every row:
//   work-<n>-<name>-<width>-<theme>.png   the whole document, at four sizes
//   <name>.txt                            the words on the page, as drawn
//   fold-<name>-1440-light.png            a report's first screen, as it opens
// and one measured.json: text too faint or too small, controls too small to
// hit and parts wider than the window, measured with the preview's own
// `window.__preview`, and inside a page a model wrote with the desktop
// window's own audit (`measureInPage` in desktop/e2e/page.mjs). The shape is the desktop suite's (`measureWork` in
// desktop/e2e/app.mjs), because one review reads both. For a report it also
// holds `story`: by document and width, what a reader meets before scrolling
// (the verdict's lines, words and pictures on the first screen, findings and
// actions on show, chart titles), read from the page and from every frame in
// it. backend/tests/eval/qa/story.py holds a report to it.
//
// The last line on stdout is JSON: { shots, folds, skipped }. It exits 2 when there
// is no browser to drive, and the QA run goes on without pictures.
//
// Playwright comes from site/, which already installs it; PLAYWRIGHT_FROM
// names another install, and a worktree under .worktrees/ borrows the main
// checkout's.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { VARIANTS } from "../../design/tools/screens.mjs";
import { measureInPage } from "../../desktop/e2e/page.mjs";
import { story } from "./story.mjs";

const REPO = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const { values: args } = parseArgs({
  options: { app: { type: "string" }, rows: { type: "string" }, out: { type: "string" }, sizes: { type: "string" } },
});
if (!args.app || !args.rows || !args.out) {
  console.error("usage: board.mjs --app <url> --rows <rows.json> --out <folder>");
  process.exit(64);
}

// The order is what the review keeps when it has to drop pictures: the
// laptop first, because it is the one the cold reader is shown.
// `--sizes 390,1440` keeps only those (a coding agent asking for widths).
const WANTED = args.sizes ? new Set(args.sizes.split(",").map((w) => w.trim())) : null;
const SIZES = ["1440", "390", "820", "1440-dark"].map((id) => VARIANTS.find((v) => v.id === id))
  .filter((v) => !WANTED || WANTED.has(v.id) || WANTED.has(String(v.width)));
// A page taller than this is cut, with a strip that says so. The reviewers
// already know that strip from the desktop suite's pictures.
const MAX_HEIGHT = 6000;
// The first frame compiles the whole preview route on a cold dev server.
const FIRST_LOAD_MS = 180_000;
const LOAD_MS = 30_000;
// Apple's floor for something a finger presses, and WCAG's for a pointer.
const TOUCH_TARGET = 44;
const TOUCH_BELOW = 1024;
const SCENE = "[data-qa-artifact]";
// The widths story.py holds a report's first screen to: a phone, a laptop.
const STORY_WIDTHS = [390, 1440];
const RUN_TYPE = "application/vnd.duct.artifact-run+json";
// The document under the pane's tabs: what is measured and read. The tabs
// are in every picture and are the app's, not the run's.
const DOCUMENT = `${SCENE} [data-qa-document]`;

function playwright() {
  const req = createRequire(import.meta.url);
  const main = REPO.match(/^(.*)\/\.worktrees\/[^/]+$/)?.[1];
  const from = [process.env.PLAYWRIGHT_FROM, join(REPO, "site"), main && join(main, "site")].filter(Boolean);
  try {
    return req(req.resolve("playwright", { paths: from }));
  } catch {
    console.error(`no Playwright in ${from.join(" or ")}: run npm ci in site/, or set PLAYWRIGHT_FROM`);
    process.exit(2);
  }
}

/** Draw one row at one size, and leave the page ready to photograph. */
async function draw(page, row, size, first) {
  await page.addInitScript((given) => { window.__qaArtifact = given; }, row);
  await page.goto(`${args.app}/preview/frame?scene=qa-artifact&theme=${size.theme}`, {
    waitUntil: "domcontentloaded", timeout: first ? FIRST_LOAD_MS : LOAD_MS,
  });
  await page.waitForSelector(SCENE, { timeout: first ? FIRST_LOAD_MS : LOAD_MS });
  await page.waitForFunction(() => window.__preview?.ready === true);
  // The dev server's issues badge is not part of the product.
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
  const sealed = await page.$(`${SCENE} iframe`);
  if (sealed) {
    // A page a model wrote, in a frame the app cannot see into. The browser
    // can: give it the height its page wants, so one picture holds all of it.
    const inner = await sealed.contentFrame();
    await inner.waitForLoadState("load");
    for (let pass = 0; pass < 2; pass += 1) {
      const tall = await inner.evaluate(() => Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight || 0));
      await page.$eval(SCENE, (el, px) => el.style.setProperty("--qa-height", `${px}px`), Math.min(tall, MAX_HEIGHT));
    }
  }
  // Markdown loads its highlighter and its diagrams when they are on screen.
  await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  return sealed ? sealed.contentFrame() : null;
}

/** The whole document as one picture: down to its last line and no further,
 *  or its first MAX_HEIGHT with a strip that says there is more. */
async function shoot(page, path) {
  const { width } = page.viewportSize();
  const tall = await page.$eval(SCENE, (el) => Math.ceil(el.getBoundingClientRect().bottom + scrollY) + 16);
  if (tall > MAX_HEIGHT) {
    await page.evaluate((top) => {
      const strip = document.createElement("div");
      strip.textContent = "more below";
      strip.style.cssText = `position:absolute;z-index:99999;left:0;right:0;top:${top}px;height:20px;`
        + "background:#f0f;color:#fff;font:12px/20px sans-serif;text-align:center";
      document.body.append(strip);
    }, MAX_HEIGHT - 20);
  }
  return page.screenshot({ path, fullPage: true, clip: { x: 0, y: 0, width, height: Math.min(tall, MAX_HEIGHT) } });
}

/** What a designer would measure, asked of the preview's own API. */
function measure(page, floor) {
  return page.evaluate(({ scene, floor }) => {
    const seen = (el) => {
      const box = el.getBoundingClientRect();
      return box.width > 1 && box.height > 1 && getComputedStyle(el).visibility !== "hidden";
    };
    // `contrast` takes a selector, so the elements that hold words are marked.
    for (const el of document.querySelectorAll(`${scene} *`)) {
      const words = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      if (words && seen(el) && !el.closest("[aria-hidden=true], :disabled, svg")) el.setAttribute("data-qa-text", "");
    }
    const text = window.__preview.contrast("[data-qa-text]");
    const targets = [...document.querySelectorAll(`${scene} :is(button, a[href], input, select, summary, [role=button])`)]
      .filter((el) => seen(el) && !(el.matches("a") && getComputedStyle(el).display === "inline"))
      .map((el) => ({ box: el.getBoundingClientRect(), label: (el.getAttribute("aria-label") || el.textContent || el.tagName).trim().slice(0, 40) }))
      .filter(({ box }) => box.width < floor || box.height < floor)
      .map(({ box, label }) => `${label} (${Math.round(box.width)}×${Math.round(box.height)}, under ${floor})`);
    return {
      faint: text.filter((t) => !t.passesAA).map((t) => ({ text: t.text, contrast: t.ratio, px: t.fontPx })),
      tiny: text.filter((t) => t.fontPx < 10).map((t) => [t.text, t.fontPx]),
      sizes: window.__preview.typeScale(scene).sizes,
      targets,
      // A table is allowed to scroll inside its card; the page is not. Both
      // are said, because a column off the screen is a column nobody reads.
      wide: document.documentElement.scrollWidth > innerWidth + 1 ? [`the page (${document.documentElement.scrollWidth} in ${innerWidth})`] : [],
      sideways: [...document.querySelectorAll(`${scene} *`)]
        .filter((el) => el.scrollWidth > el.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(el).overflowX))
        .map((el) => `${el.querySelector("table") ? "a table" : "a part"} shows ${el.clientWidth} of its ${el.scrollWidth} pixels; the rest is off screen until it is scrolled sideways`),
    };
  }, { scene: DOCUMENT, floor });
}

const { chromium } = playwright();
const rows = JSON.parse(readFileSync(args.rows, "utf8"));
mkdirSync(args.out, { recursive: true });

let browser;
try {
  // CHROMIUM names a browser binary when the pinned one is not installed, as shoot.mjs.
  browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}) });
} catch (err) {
  console.error(`no browser to drive: ${err.message.split("\n")[0]}`);
  process.exit(2);
}

const shots = [];
const folds = [];
const skipped = [];
const measured = { faint_text: [], tiny_text: {}, text_sizes: [], small_targets: [], wider_than_the_pane: [], scrolls_sideways: [], not_measured: [], story: {} };
let first = true;
try {
  for (const row of rows) {
    for (const [rank, size] of SIZES.entries()) {
      const at = `${row.name} at ${size.width} ${size.theme}`;
      const context = await browser.newContext({
        viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.scale, colorScheme: size.theme,
        locale: "en-US", reducedMotion: "reduce",
      });
      const page = await context.newPage();
      try {
        const sealed = await draw(page, row, size, first);
        first = false;
        // Any document, however it is drawn: the app's blocks, its own page in
        // a frame, or a brief. A report also gets its first screen kept.
        if (size.theme === "light" && STORY_WIDTHS.includes(size.width)) {
          // Before the whole-page picture, which may add its strip.
          if (size.width === 1440 && row.content_type === RUN_TYPE) {
            const fold = `fold-${row.name}-${size.width}-${size.theme}.png`;
            await page.screenshot({ path: join(args.out, fold) });
            folds.push(fold);
          }
          const read = await story(page, { doc: DOCUMENT, frames: `${SCENE} iframe`, verdict: row.structured_json?.verdict });
          if (read) (measured.story[row.name] ||= {})[String(size.width)] = read;
        }
        const file = `work-${rank}-${row.name}-${size.width}-${size.theme}.png`;
        await shoot(page, join(args.out, file));
        shots.push(file);
        if (rank === 0) {
          const words = await page.$eval(DOCUMENT, (el) => el.innerText);
          const inside = sealed ? await sealed.evaluate(() => document.body?.innerText || "") : "";
          writeFileSync(join(args.out, `${row.name}.txt`), [row.title, words, inside].filter(Boolean).join("\n\n"));
          if (sealed) measured.not_measured.push(`${row.name}: a page in a sealed frame, measured by reading inside it`);
        }
        const found = await measure(page, size.width < TOUCH_BELOW ? TOUCH_TARGET : 24);
        measured.faint_text.push(...found.faint.map((t) => ({ ...t, where: at })));
        for (const [text, px] of found.tiny) measured.tiny_text[text] = px;
        measured.text_sizes.push({ where: at, sizes: found.sizes });
        measured.small_targets.push(...found.targets.map((t) => `${t} in ${at}`));
        measured.wider_than_the_pane.push(...found.wide.map((w) => `${w} in ${at}`));
        measured.scrolls_sideways.push(...found.sideways.map((w) => `${w}, in ${at}`));
        // A page a model wrote is in a frame the preview's own measures cannot
        // reach. The browser can: the same audit the desktop window runs.
        // A see-through page shows the host's colour behind its frame: that is what its text is read against.
        const host = sealed ? await page.$eval(`${SCENE} iframe`, (frame) => {
          const pens = document.createElement("canvas").getContext("2d");
          for (let at = frame.parentElement; at; at = at.parentElement) {
            const fill = getComputedStyle(at).backgroundColor;
            pens.clearRect(0, 0, 1, 1);
            pens.fillStyle = fill;
            pens.fillRect(0, 0, 1, 1);
            const [r, g, b, a] = pens.getImageData(0, 0, 1, 1).data;
            if (a === 255) {
              // The frame element's own scheme is what the browser compares with its page's.
              const scheme = getComputedStyle(frame).colorScheme;
              const dark = scheme.includes("dark") && (!scheme.includes("light") || matchMedia("(prefers-color-scheme: dark)").matches);
              return { base: [r, g, b, 1], dark };
            }
          }
          return null;
        }).catch(() => null) : null;
        // Two arguments, so the function goes in as source text with them.
        const inside = sealed ? await sealed.evaluate(`(${measureInPage})(true, ${JSON.stringify(host)})`).catch(() => null) : null;
        if (inside) {
          const where = `${at}, inside its page`;
          measured.faint_text.push(...inside.faint_text.map((t) => ({ ...t, where })));
          Object.assign(measured.tiny_text, inside.tiny_text);
          measured.small_targets.push(...inside.small_targets.map((t) => `${t} in ${where}`));
          measured.wider_than_the_pane.push(...inside.wider_than_the_pane.map((w) => `${w} in ${where}`));
        }
      } catch (err) {
        skipped.push({ name: row.name, at, why: err.message.split("\n")[0] });
        // The scene never appeared: this app has none, and no size will.
        if (first) throw new Error(`${args.app} did not draw the qa-artifact scene: ${err.message.split("\n")[0]}`);
      } finally {
        await context.close();
      }
    }
  }
} catch (err) {
  console.error(err.message);
} finally {
  await browser.close();
}

const worst = new Map();
for (const t of measured.faint_text.sort((a, b) => a.contrast - b.contrast)) {
  if (!worst.has(t.text)) worst.set(t.text, t);
}
measured.faint_text = [...worst.values()].slice(0, 15);
measured.small_targets = [...new Set(measured.small_targets)].slice(0, 20);
measured.wider_than_the_pane = [...new Set(measured.wider_than_the_pane)].slice(0, 8);
if (shots.length) writeFileSync(join(args.out, "measured.json"), JSON.stringify(measured, null, 1));
console.log(JSON.stringify({ shots, folds, skipped }));
