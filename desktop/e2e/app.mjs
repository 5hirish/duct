// The real Duct Dev window, as a WebdriverIO browser.
//
// macOS has no WebDriver for WKWebView, so the server is inside the app: the
// shell's `e2e` feature (src-tauri/Cargo.toml). WebdriverIO talks to it like
// any other driver. Its Tauri service is not used: that one needs a second
// plugin, a script in the web app and wider capabilities than this shell gives
// (docs/engineering/desktop-e2e.md).

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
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

const KESTREL = {
  name: "Kestrel",
  company: { name: "Kestrel", website_url: "https://example.com", industry: "Coffee", business_model: "Subscription" },
};

/** Open the window, signed in as a guest with one project, on `API`. */
export async function openApp(business = KESTREL) {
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
    const project = await signIn(browser, { id: randomUUID(), ...business });
    await open(browser, "/settings/models");
    return { browser, project, close: () => putBack(browser).finally(quit) };
  } catch (err) {
    quit();
    throw err;
  }
}

async function signIn(browser, project) {
  await browser.waitUntil(
    () => browser.execute((web) => location.origin === web && document.readyState === "complete" && !!window.__TAURI__, WEB),
    { timeout: 45_000, timeoutMsg: "the window never reached the web app" },
  );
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

export const composer = (browser) => browser.$("[data-composer] textarea");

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

/** Answer whatever the agent asked: `answers` by question, a choice's label or
 *  words of one's own, else the first choice of each. */
export async function answerCard(browser, answers = {}) {
  const own = await browser.execute((answers) => {
    const cards = [...document.querySelectorAll("fieldset:not([disabled])")].filter((f) => f.querySelector("legend + [role]"));
    if (!cards.length) return null;
    return cards.map((card) => {
      const wanted = (answers[card.querySelector("legend").textContent] || "").trim();
      const rows = [...card.querySelectorAll('[role="radio"], [role="checkbox"]')];
      const named = rows.slice(0, -1).find((row) => wanted && row.textContent.trim().startsWith(wanted));
      // The last row is "Other", which opens a field to type in.
      (named || (wanted ? rows.at(-1) : rows[0])).click();
      return wanted && !named ? wanted : "";
    });
  }, answers);
  if (!own) return false;
  const typed = own.filter(Boolean);
  if (typed.length) {
    const fields = browser.$$('fieldset input[type="text"]');
    await browser.waitUntil(async () => (await fields.length) === typed.length);
    for (const [i, text] of typed.entries()) await fields[i].setValue(text);
  }
  await browser.$("aria/Continue").click();
  return true;
}

// What to press on each card for a choice, by the words on the button.
const PRESS = {
  account: (choice) => (choice === "Skip" ? ["Skip"] : [choice, "Use this account"]),
  connection: () => ["Skip"],
  approval: (choice) => [choice],
  changes: (choice) => [choice],
};

/** Decide one card that is not a question: `card` is the QA agent's
 *  (backend/tests/eval/qa/cards.py), with the `choice` the person made. */
export async function decide(browser, { kind, asks, choice }) {
  for (const words of PRESS[kind](choice)) {
    // Of the buttons that say it, the one nearest to the card's title: an
    // answered card keeps its title and has no button of its own.
    await browser.waitUntil(() => browser.execute((asks, words) => {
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
    }, asks, words), { timeout: 10_000, timeoutMsg: `no "${words}" to press on "${asks}"` });
    // The driver's own click, so a button something covers is a failure.
    await browser.$("[data-e2e-press]").click();
  }
}

/** What a designer would measure in the work beside the chat: text too faint
 *  or too small, controls too small to hit, parts wider than their place.
 *  Null when there is no work, only a chat. */
export async function measureWork(browser) {
  return browser.execute(async () => {
    const pens = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    const rgba = (color) => {
      pens.clearRect(0, 0, 1, 1);
      pens.fillStyle = color;
      pens.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = pens.getImageData(0, 0, 1, 1).data;
      return [r, g, b, a / 255];
    };
    const over = ([r, g, b, a], [R, G, B]) => [r * a + R * (1 - a), g * a + G * (1 - a), b * a + B * (1 - a), 1];
    const light = (c) => {
      const [r, g, b] = c.map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const contrast = (a, b) => { const [x, y] = [light(a), light(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
    // Every fill behind an element, nearest last; null over a picture or a
    // gradient, which no number describes.
    const behind = (el, base) => {
      const fills = [];
      for (let at = el; at; at = at.parentElement) {
        const style = at.ownerDocument.defaultView.getComputedStyle(at);
        if (style.backgroundImage !== "none") return null;
        fills.unshift(rgba(style.backgroundColor));
        if (fills[0][3] === 1) break;
      }
      return fills.reduce((under, fill) => over(fill, under), base);
    };
    const audit = (root, base, width) => {
      const view = root.ownerDocument.defaultView;
      const faint = new Map(), small = new Map(), sizes = new Map(), wide = new Set();
      const walk = root.ownerDocument.createTreeWalker(root, 4);
      for (let node = walk.nextNode(); node; node = walk.nextNode()) {
        const text = node.textContent.trim().replace(/\s+/g, " ").slice(0, 60);
        const el = node.parentElement;
        if (!text || el.closest("script,style,title,[aria-hidden=true],:disabled")) continue;
        const box = el.getBoundingClientRect();
        const style = view.getComputedStyle(el);
        if (!box.width || !box.height || style.visibility === "hidden") continue;
        const px = Math.round(parseFloat(style.fontSize) * 10) / 10;
        sizes.set(px, (sizes.get(px) || 0) + 1);
        if (px < 10) small.set(text, px);
        const back = behind(el, base);
        if (!back) continue;
        const drawn = el.closest("svg");
        // Words over a bar or a slice: no telling what is behind them.
        if (drawn && [...drawn.querySelectorAll("rect,circle,path,polygon,ellipse")].some((shape) => {
          const at = shape.getBoundingClientRect();
          return view.getComputedStyle(shape).fill !== "none" && at.left < box.right && at.right > box.left && at.top < box.bottom && at.bottom > box.top;
        })) continue;
        const ink = rgba(drawn ? style.fill : style.color);
        let seen = 1;
        for (let at = el; at; at = at.parentElement) seen *= Number(view.getComputedStyle(at).opacity);
        const ratio = contrast(over([ink[0], ink[1], ink[2], ink[3] * seen], back), back);
        const large = px >= 24 || (px >= 18.66 && Number(style.fontWeight) >= 700);
        if (ratio < (large ? 3 : 4.5)) faint.set(text, { text, contrast: Math.round(ratio * 10) / 10, px });
      }
      const targets = [];
      for (const el of root.querySelectorAll("button, a[href], input, select, summary")) {
        const { width: w, height: h } = el.getBoundingClientRect();
        const inLine = el.matches("a") && view.getComputedStyle(el).display === "inline";
        if (w && h && !inLine && (w < 24 || h < 24)) targets.push(`${(el.textContent || el.ariaLabel || el.tagName).trim().slice(0, 40)} (${Math.round(w)}×${Math.round(h)})`);
      }
      for (const el of root.querySelectorAll("*")) {
        if (el.scrollWidth > el.clientWidth + 1 && el.clientWidth && view.getComputedStyle(el).overflowX === "visible" && el.scrollWidth > width) {
          wide.add(`${el.tagName.toLowerCase()} (${el.scrollWidth} in ${width})`);
        }
      }
      return {
        faint_text: [...faint.values()].sort((a, b) => a.contrast - b.contrast).slice(0, 15),
        tiny_text: Object.fromEntries([...small].slice(0, 10)),
        text_sizes: Object.fromEntries([...sizes].sort((a, b) => b[0] - a[0])),
        small_targets: targets.slice(0, 15), wider_than_the_pane: [...wide].slice(0, 5),
      };
    };
    const area = (el) => { const b = el.getBoundingClientRect(); return b.width * b.height; };
    const page = (el) => behind(el, [255, 255, 255, 1]) || [255, 255, 255, 1];
    const dark = (el) => {
      const scheme = el.ownerDocument.defaultView.getComputedStyle(el).colorScheme;
      return scheme.includes("dark") && (!scheme.includes("light") || matchMedia("(prefers-color-scheme: dark)").matches);
    };
    // The pane beside the one you type in. A chat alone has none.
    const typing = document.querySelector("[data-composer]")?.getBoundingClientRect();
    const pane = [...document.querySelectorAll("*")].filter((el) => {
      const box = el.getBoundingClientRect();
      return typing && box.left >= typing.right - 1 && box.width > 200 && box.height > innerHeight / 2;
    }).sort((a, b) => area(b) - area(a))[0];
    if (!pane) return null;
    const found = [audit(pane, page(pane), pane.clientWidth)];
    for (const frame of pane.querySelectorAll("iframe[srcdoc]")) {
      // A report, or a part of one, is sealed off from this page. A copy that
      // can't run anything may be read, so that one is measured.
      const copy = document.createElement("iframe");
      copy.setAttribute("sandbox", "allow-same-origin");
      copy.style.cssText = `position:fixed;left:-9999px;width:${frame.clientWidth}px;height:${frame.clientHeight}px`;
      copy.srcdoc = frame.srcdoc;
      const ready = new Promise((done) => { copy.onload = done; });
      frame.parentElement.append(copy);
      await ready;
      const root = copy.contentDocument.documentElement;
      // A frame in another colour scheme than its page is painted a plain
      // white or black behind, not the page's own colour.
      const base = dark(root) === dark(frame) ? page(frame) : dark(root) ? [0, 0, 0, 1] : [255, 255, 255, 1];
      found.push(audit(root, base, frame.clientWidth));
      copy.remove();
    }
    const lists = (key, most) => found.flatMap((f) => f[key]).slice(0, most);
    return {
      faint_text: lists("faint_text", 60).sort((a, b) => a.contrast - b.contrast).slice(0, 15),
      tiny_text: Object.assign({}, ...found.map((f) => f.tiny_text)),
      text_sizes: found.map((f) => f.text_sizes).filter((sizes) => Object.keys(sizes).length),
      small_targets: lists("small_targets", 15), wider_than_the_pane: lists("wider_than_the_pane", 5),
    };
  });
}

/** Pictures of the work beside the chat, a screenful at a time, into `dir`. */
export async function shootWork(browser, dir, most = 8) {
  mkdirSync(dir, { recursive: true });
  // The report is a frame this page may not reach into, so it is made tall and
  // moved instead of scrolled.
  const step = await browser.execute((most) => {
    document.activeElement?.blur();
    const size = (el) => { const box = el.getBoundingClientRect(); return box.left > innerWidth / 4 ? box.width * box.height : 0; };
    const biggest = (found) => found.sort((a, b) => size(b) - size(a)).find(size);
    const frame = biggest([...document.querySelectorAll("iframe")]);
    // A reviewer took a badge at the scroll edge for a broken one, so the edges
    // say what they are, and each picture repeats the end of the one before.
    const strip = (box, words, top) => {
      const el = document.createElement("div");
      el.textContent = words;
      el.style.cssText = `position:fixed;z-index:99999;left:${box.left}px;width:${box.width}px;height:20px;`
        + `top:${top ? box.top : box.bottom - 20}px;background:#f0f;color:#fff;font:12px/20px sans-serif;text-align:center`;
      document.body.append(el);
      return (on) => { el.style.display = on ? "" : "none"; };
    };
    const pane = biggest([...document.querySelectorAll("*")].filter((el) => el.scrollHeight > el.clientHeight + 8 && /auto|scroll/.test(getComputedStyle(el).overflowY)));
    if (frame && size(frame) > size(pane || document.body) / 2) {
      const box = frame.getBoundingClientRect();
      const height = box.height * 0.85;
      const [above, below] = [strip(box, "more above", true), strip(box, "more below", false)];
      frame.parentElement.style.overflow = "hidden";
      frame.style.cssText += `;height:${box.height * most}px;max-height:none;flex:none`;
      window.__show = (n) => {
        frame.style.transform = `translateY(${-n * height}px)`;
        above(n > 0);
        below(n < most - 1);
      };
    } else if (pane) {
      const box = pane.getBoundingClientRect();
      const [above, below] = [strip(box, "more above", true), strip(box, "more below", false)];
      window.__show = (n) => {
        pane.scrollTo(0, n * pane.clientHeight * 0.85);
        above(pane.scrollTop > 4);
        below(pane.scrollTop + pane.clientHeight < pane.scrollHeight - 4);
      };
    }
    return !!(frame || pane);
  }, most);
  let last;
  for (let n = 0; n < (step ? most : 1); n += 1) {
    await browser.execute((n) => window.__show?.(n), n);
    await browser.pause(400);
    const file = join(dir, `work-${n}.png`);
    const shot = await browser.saveScreenshot(file);
    // Past the end nothing moves any more.
    if (last?.equals(shot)) {
      rmSync(file);
      break;
    }
    last = shot;
  }
}

/** Put files in the composer, as its paperclip does: `[{ name, type, base64 }]`.
 *  The system's own file dialog is outside the page, so it is stepped over. */
export async function attach(browser, files) {
  await browser.execute((files) => {
    const bag = new DataTransfer();
    for (const { name, type, base64 } of files) {
      bag.items.add(new File([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], name, { type }));
    }
    const input = document.querySelector('[data-composer] input[type="file"]');
    input.files = bag.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, files);
  for (const { name } of files) await browser.$("[data-composer]").$(`aria/Remove ${name}`).waitForExist();
}

/** Type a message and send it. */
export async function say(browser, text) {
  const box = composer(browser);
  await box.click();
  await box.setValue(text);
  await browser.$("[data-composer]").$("aria/Send").click();
}
