#!/usr/bin/env node
// The web app in Chromium, driven for the QA agent's web target
// (backend/tests/eval/qa/target.py, WebTarget).
//
//   node scripts/shots/drive.mjs --app http://localhost:3013 --api http://127.0.0.1:<port>
//   node scripts/shots/drive.mjs                      only to visit, read and photograph a page
//
// One JSON command a line on stdin, one JSON answer a line on stdout
// ({ ok: true, ... } or { ok: false, error }):
//
//   { do: "open", path, token, project, tiers, opening, api_key }  sign in as the guest, open the page
//   { do: "say", text }                                           type in the composer and send
//   { do: "answer", answers: { question: choice } }               answer a question card
//   { do: "decide", kind, asks, choice }                          press a card's button
//   { do: "shot", path, width, theme }                            a picture of the window
//   { do: "measure", whole }                                      what a designer would measure
//   { do: "visit", url, width }                                   open any page, for a review of it
//   { do: "read", verdict }                                       how it reads (scripts/shots/story.mjs)
//   { do: "close" }
//
// The app is used as its dev server is: its requests to Duct's API are sent
// to `--api` instead, by the browser, so whatever address the app was built
// with is never reached. The in-page helpers are the desktop window's own
// (desktop/e2e/page.mjs) and its card-pressing rules (desktop/e2e/app.mjs),
// so the window and the browser press the same things. Playwright is found
// the way the camera finds it (scripts/shots/board.mjs).
import { createRequire } from "node:module";
import { createInterface } from "node:readline";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { measureInPage } from "../../desktop/e2e/page.mjs";
import { story } from "./story.mjs";

const REPO = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const { values: args } = parseArgs({ options: { app: { type: "string" }, api: { type: "string" } } });
if (Boolean(args.app) !== Boolean(args.api)) {
  console.error("usage: drive.mjs [--app <url> --api <url>]");
  process.exit(64);
}
const APP = args.app ? new URL(args.app).origin : "";
const API = (args.api || "").replace(/\/+$/, "");
const FIRST_LOAD_MS = 180_000;
const WAIT_MS = 20_000;
// The browser tab's own key for its session (app/src/lib/authFetch.js).
const TOKEN_KEY = "duct_auth_token";

function playwright() {
  const req = createRequire(import.meta.url);
  const main = REPO.match(/^(.*)\/\.worktrees\/[^/]+$/)?.[1];
  const from = [process.env.PLAYWRIGHT_FROM, join(REPO, "site"), main && join(main, "site")].filter(Boolean);
  return req(req.resolve("playwright", { paths: from }));
}

const { chromium } = playwright();
const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}) });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "en-US", reducedMotion: "reduce" });
const page = await context.newPage();
let apiKey = "";

// Duct's API, wherever the app thinks it is.
await context.route((url) => Boolean(API) && url.origin !== APP && /^\/(api|auth|health|qa)(\/|$)/.test(url.pathname), (route) => {
  const url = new URL(route.request().url());
  const headers = { ...route.request().headers(), ...(apiKey ? { "x-api-key": apiKey } : {}) };
  return route.continue({ url: `${API}${url.pathname}${url.search}`, headers });
});

const still = "*, *::before, *::after { transition: none !important; animation: none !important; } nextjs-portal { display: none !important; }";

/** Nothing on screen is still working: the composer takes a message. */
const rested = () => page.waitForFunction(() => {
  const box = document.querySelector("[data-composer]");
  const busy = [...(box?.querySelectorAll("button") || [])].some((b) => b.textContent.trim() === "Stop");
  return !!box && !busy && !box.querySelector("textarea")?.disabled;
}, null, { timeout: 600_000 });

const commands = {
  async open({ path, token, project, tiers, opening, api_key: key }) {
    apiKey = key || "";
    await context.addInitScript(({ tokenKey, token, project, tiers }) => {
      if (sessionStorage.__qaSigned) return;
      localStorage.clear();
      localStorage[tokenKey] = token;
      localStorage.duct_projects = JSON.stringify([project]);
      localStorage.duct_active_project_id = project.id;
      if (tiers) localStorage.duct_model_map = JSON.stringify({ tiers });
      sessionStorage.__qaSigned = "1";
    }, { tokenKey: TOKEN_KEY, token, project, tiers });
    await page.goto(`${APP}${path}`, { waitUntil: "domcontentloaded", timeout: FIRST_LOAD_MS });
    await page.addStyleTag({ content: still });
    if (opening) {
      // The canvas begins from its own box, not the composer.
      const box = page.locator('textarea[aria-label="What should this session get done?"]');
      await box.waitFor({ timeout: FIRST_LOAD_MS });
      await box.fill(opening);
      await page.getByRole("button", { name: "Start", exact: true }).click();
    }
    await page.waitForSelector("[data-composer]", { timeout: FIRST_LOAD_MS });
    return {};
  },
  async say({ text }) {
    await rested();
    const box = page.locator("[data-composer] textarea");
    await box.fill(text);
    await page.locator("[data-composer]").getByRole("button", { name: "Send" }).click();
    return {};
  },
  async answer({ answers }) {
    // As the window does it (answerCard in desktop/e2e/app.mjs): a choice by its label, else "Other" and the words.
    const typed = await page.evaluate((answers) => {
      const cards = [...document.querySelectorAll("fieldset:not([disabled])")].filter((f) => f.querySelector("legend + [role]"));
      return cards.map((card) => {
        const wanted = (answers[card.querySelector("legend").textContent] || "").trim();
        const rows = [...card.querySelectorAll('[role="radio"], [role="checkbox"]')];
        const named = rows.slice(0, -1).find((row) => wanted && row.textContent.trim().startsWith(wanted));
        (named || (wanted ? rows.at(-1) : rows[0])).click();
        return wanted && !named ? wanted : "";
      }).filter(Boolean);
    }, answers);
    const fields = page.locator('fieldset input[type="text"]');
    for (const [i, text] of typed.entries()) await fields.nth(i).fill(text);
    await page.getByRole("button", { name: "Continue" }).click();
    return {};
  },
  async decide({ kind, asks, choice }) {
    const press = { account: choice === "Skip" ? ["Skip"] : [choice, "Use this account"], connection: ["Skip"] }[kind] || [choice];
    for (const words of press) {
      // Of the buttons that say it, the one nearest the card's title (decide in desktop/e2e/app.mjs).
      await page.waitForFunction(({ asks, words }) => {
        const plain = (text) => text.replace(/\s+/g, "");
        document.querySelector("[data-e2e-press]")?.removeAttribute("data-e2e-press");
        const titles = [...document.querySelectorAll("p")].filter((p) => plain(p.textContent) === plain(asks));
        const steps = (button) => {
          let n = 0;
          for (let box = button; box && !titles.some((t) => box.contains(t)); box = box.parentElement) n += 1;
          return n;
        };
        const [button] = [...document.querySelectorAll("button:not([disabled])")]
          .filter((b) => titles.length && plain(b.textContent).startsWith(plain(words)))
          .map((b) => [b, steps(b)]).sort((a, b) => a[1] - b[1])[0] || [];
        if (button) button.dataset.e2ePress = "";
        return !!button;
      }, { asks, words }, { timeout: WAIT_MS });
      await page.locator("[data-e2e-press]").click();
    }
    return {};
  },
  async shot({ path, width = 1440, theme = "light", full = false }) {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme: theme });
    await page.waitForTimeout(400);
    await page.screenshot({ path, fullPage: full });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme: "light" });
    return { path };
  },
  async measure({ whole = false }) {
    return { measured: await page.evaluate(measureInPage, whole) };
  },
  async visit({ url, width = 1440 }) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(url, { waitUntil: "load", timeout: FIRST_LOAD_MS });
    await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
    await page.addStyleTag({ content: still });
    return {};
  },
  async read({ verdict = "" }) {
    return { story: await story(page, { doc: "body", frames: "iframe", verdict }) };
  },
  async close() {
    await browser.close();
    return {};
  },
};

const lines = createInterface({ input: process.stdin });
for await (const line of lines) {
  if (!line.trim()) continue;
  const { do: verb, ...rest } = JSON.parse(line);
  try {
    const said = await commands[verb](rest);
    process.stdout.write(`${JSON.stringify({ ok: true, ...said })}\n`);
    if (verb === "close") break;
  } catch (err) {
    process.stdout.write(`${JSON.stringify({ ok: false, error: String(err.message || err).split("\n")[0] })}\n`);
  }
}
await browser.close().catch(() => {});
process.exit(0);
