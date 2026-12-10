// The real Duct Dev window, as a WebdriverIO browser.
//
// macOS has no WebDriver for WKWebView, so the server is inside the app: the
// shell's `e2e` feature (src-tauri/Cargo.toml). WebdriverIO talks to it like
// any other driver. Its Tauri service is not used: that one needs a second
// plugin, a script in the web app and wider capabilities than this shell gives
// (docs/engineering/desktop-e2e.md).

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { Key, remote } from "webdriverio";

const here = dirname(fileURLToPath(import.meta.url));
const APP = resolve(here, "../src-tauri/target/debug/bundle/macos/Duct Dev.app/Contents/MacOS/desktop");
const SHOTS = join(here, "shots");
const WEB = "http://localhost:3003";
const API = "http://localhost:8002";
const PORT = Number(process.env.TAURI_WEBDRIVER_PORT || 4445);

// The shell keeps its session apart from a browser tab's (app/src/lib/authFetch.js).
const TOKEN_KEY = "duct_auth_token__desktop";
// What the person's own Duct Dev had stored. It lives beside the rest, so a
// run that was killed is put right by the next one.
const BEFORE_KEY = "duct_e2e_before";

// Ctrl-C and a killed run have to end like any other: `exit` is where the app
// and the API are stopped, and a signal skips it.
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.once(signal, () => process.exit(1));

const answers = (url) => fetch(url).then((res) => res.ok, () => false);

/** Open the window, signed in as a guest with one project, on `API`. */
export async function openApp() {
  assert(existsSync(APP), "No e2e build. Run `npm --prefix desktop run build:e2e` first.");
  assert(await answers(WEB), "The web app is not on :3003. Run `make serve-app` first.");
  assert(!(await answers(`http://127.0.0.1:${PORT}/status`)), `:${PORT} already answers. Quit the other e2e run.`);

  // A child, not `open`: launchd would own the app, and a failed run would
  // leave a window and a port behind. No sidecar: the window talks to the API
  // this run started, so it tests this checkout and not the last freeze.
  const child = spawn(APP, [], {
    env: { ...process.env, TAURI_WEBDRIVER_PORT: String(PORT), DUCT_NO_DEV_SIDECAR: "1" },
    stdio: ["ignore", "ignore", "ignore"],
  });
  const quit = () => child.exitCode === null && child.kill("SIGTERM");
  process.once("exit", quit);

  try {
    for (let tries = 0; !(await answers(`http://127.0.0.1:${PORT}/status`)); tries += 1) {
      // Single-instance hands over to a copy already running and quits.
      assert(child.exitCode === null, "Duct Dev quit at once. Is another copy open? Quit it and run this again.");
      assert(tries < 100, "Duct Dev started, but its driver never answered.");
      await new Promise((done) => setTimeout(done, 200));
    }
    const browser = await remote({
      hostname: "127.0.0.1",
      port: PORT,
      logLevel: "error",
      connectionRetryCount: 1,
      waitforTimeout: 20_000,
      waitforInterval: 150,
      capabilities: {
        "wdio:enforceWebDriverClassic": true,
        "wdio:tauriServiceOptions": { windowLabel: "main" },
      },
    });
    await browser.setTimeout({ script: 60_000 });
    const project = await signIn(browser);
    await open(browser, "/settings/models");
    return { browser, project, close: () => putBack(browser).finally(quit) };
  } catch (err) {
    quit();
    throw err;
  }
}

async function signIn(browser) {
  await browser.waitUntil(
    () => browser.execute((web) => location.origin === web && document.readyState === "complete" && !!window.__TAURI__, WEB),
    { timeout: 45_000, timeoutMsg: "the window never reached the web app" },
  );
  const project = {
    id: randomUUID(),
    name: "Kestrel",
    profile: { company: { name: "Kestrel", website_url: "https://example.com", industry: "Coffee", business_model: "Subscription" } },
  };
  // A guest is a real account, so every route treats it like anyone else; the
  // fixture API has none to give and is content with any token still in date.
  const error = await browser.execute(async (api, tokenKey, beforeKey, project) => {
    if (!localStorage[beforeKey]) localStorage[beforeKey] = JSON.stringify({ ...localStorage });
    for (const key of Object.keys(localStorage)) if (key !== beforeKey) localStorage.removeItem(key);
    sessionStorage.clear();
    const part = (o) => btoa(JSON.stringify(o)).replace(/=+$/, "");
    const stand = `${part({ alg: "none" })}.${part({ sub: "e2e@example.com", name: "E2E", exp: Math.floor(Date.now() / 1000) + 86400 })}.x`;
    try {
      const res = await fetch(`${api}/auth/guest`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ install_id: crypto.randomUUID() }),
      });
      localStorage[tokenKey] = (await res.json()).token || stand;
    } catch (err) {
      return String(err);
    }
    localStorage.duct_projects = JSON.stringify([project]);
    localStorage.duct_active_project_id = project.id;
    return "";
  }, API, TOKEN_KEY, BEFORE_KEY, project);
  assert.equal(error, "", `could not sign in: ${error}`);
  return project;
}

async function putBack(browser) {
  await browser.execute((beforeKey) => {
    const before = JSON.parse(localStorage[beforeKey] || "null");
    if (!before) return;
    localStorage.clear();
    for (const [key, value] of Object.entries(before)) localStorage.setItem(key, value);
  }, BEFORE_KEY).catch(() => {});
}

/** Save the three models the way Settings does: on the account, then here. */
export async function saveModels(browser, tiers) {
  const status = await browser.execute(async (api, tokenKey, tiers) => {
    const res = await fetch(`${api}/api/user/model-settings`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage[tokenKey]}` },
      body: JSON.stringify({ tiers }),
    });
    localStorage.duct_model_map = JSON.stringify({ tiers });
    window.dispatchEvent(new CustomEvent("duct:model-map-changed"));
    return res.status;
  }, API, TOKEN_KEY, tiers);
  assert.equal(status, 200, `saving the models answered ${status}`);
}

/** One call to the shell, the way the web app makes it. */
export const invoke = (browser, command, args = {}) =>
  browser.execute(async (command, args) => {
    try {
      return { value: await window.__TAURI__.core.invoke(command, args) };
    } catch (error) {
      return { error: String(error) };
    }
  }, command, args);

/** `it`, with a limit, and a picture of the window when it fails. */
export function check(name, app, body, timeout = 75_000) {
  it(name, { timeout }, async (t) => {
    try {
      await body(t);
    } catch (err) {
      mkdirSync(SHOTS, { recursive: true });
      const file = join(SHOTS, `${name.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}.png`);
      await app().browser?.saveScreenshot(file).then(() => t.diagnostic(`window: ${file}`), () => {});
      throw err;
    }
  });
}

// --- The chat, by the names a person sees --------------------------------

const DIAL = 'aria/Which model tier runs this, and how hard it thinks';
const TIERS = '[role="radiogroup"][aria-label="Which model tier runs this"]';

/** Any element whose own text holds these words. */
export const words = (browser, text) => browser.$(`//*[text()[contains(., "${text}")]]`);

/** Go to a page and be on it. The driver answers before the old page is gone,
 *  so the next click could land on a page that is about to vanish. */
export async function open(browser, path = "") {
  await browser.execute(() => { window.__old = true; });
  if (path) await browser.url(`${WEB}${path}`);
  else await browser.refresh();
  await browser.waitUntil(() => browser.execute(() => !window.__old && document.readyState === "complete"), {
    timeout: 30_000, timeoutMsg: `${path || "the reload"} never loaded`,
  });
  // Nothing slides or fades while it is being clicked: a pane still opening
  // moves its buttons out from under the pointer.
  await browser.execute(() => {
    const still = document.createElement("style");
    still.textContent = "*, *::before, *::after { transition: none !important; animation: none !important; }";
    document.head.append(still);
  });
}

const composer = (browser) => browser.$("[data-composer] textarea");

/** Pick a tier in the composer, and move the thinking slider when a key for it
 *  is given. `names` is the model the panel has to promise before it counts. */
export async function moveDial(browser, label, { names = "", thinking = "" } = {}) {
  const panel = browser.$(TIERS);
  await browser.$(DIAL).click();
  const row = panel.$(`.//button[span[1][text()="${label}"]]`);
  await row.waitForDisplayed();
  await row.click();
  await browser.waitUntil(async () => (await row.getAttribute("aria-checked")) === "true");
  if (thinking) {
    await browser.execute(() => document.querySelector('[role="slider"]').focus());
    await browser.keys(thinking);
  }
  // The server names the model, so the line comes a moment after the click.
  if (names) {
    await browser.waitUntil(() => browser.execute((sel, names) => document.querySelector(sel)?.parentElement.textContent.includes(`Runs on ${names}`), TIERS, names), {
      timeout: 10_000, timeoutMsg: `the dial never said it runs on ${names}`,
    });
  }
  await browser.keys(Key.Escape);
  await panel.waitForExist({ reverse: true });
}

/** Wait for the agent to stop. The box takes a message at any time, and one
 *  sent into a running turn is answered by the model that turn began with. */
export async function rested(browser, timeout = 60_000) {
  await browser.waitUntil(() => browser.execute(() => {
    const box = document.querySelector("[data-composer]");
    const busy = [...(box?.querySelectorAll("button") || [])].some((b) => b.textContent.trim() === "Stop");
    return !!box && !busy && !box.querySelector("textarea").disabled && !box.querySelector('[role="status"]');
  }), { timeout, timeoutMsg: "the agent never stopped" });
}

/** Answer whatever the agent asked with the first choice of each question. */
export async function answerCard(browser) {
  const asked = await browser.execute(() => {
    const groups = [...document.querySelectorAll('[role="radiogroup"]')].filter((g) => !g.closest("[data-composer]"));
    for (const group of groups) group.querySelector('[role="radio"]:not([disabled])')?.click();
    return groups.length;
  });
  if (asked) await browser.$("aria/Continue").click();
  return asked > 0;
}

/** Type a message and send it. */
export async function say(browser, text) {
  const box = composer(browser);
  await box.click();
  await box.setValue(text);
  await browser.$("[data-composer]").$("aria/Send").click();
}
