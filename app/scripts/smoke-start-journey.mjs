#!/usr/bin/env node
/**
 * The first run, walked in a browser and checked at every step.
 *
 * A newcomer types a website, reads an answer, gives a model or skips it, and
 * signs in to keep the work. Unit tests hold each piece (`startUrl`,
 * `projectDraft`, the guest routes); nothing held the walk, and the walk is
 * where it broke: walking production by hand (#877, #879) found a page that
 * logged an error on every load, a rejected key that stayed saved, and a
 * cookie question that covered the sign-in button on a phone. Each of those
 * is a step here now.
 *
 *   npm run build && npx next start -p 3003    # in app/, once (or `npm run dev`)
 *   npm run smoke:start                        # every journey, fixture backend
 *   ONLY=newcomer,invitation npm run smoke:start
 *
 * It starts the fixture backend itself (scripts/mock-agent-backend.mjs on
 * MOCK_PORT, 8014) with the story from scripts/shots, and sends the app's API
 * calls there, so no real backend is touched and nothing leaves the machine.
 * Playwright comes from site/ (PLAYWRIGHT_FROM points at another install).
 *
 * The same walk runs against a real deployment, by hand, to find what a
 * fixture cannot: a missing setting, a header, a crawl that really runs.
 *
 *   LIVE=https://app.getduct.ai npm run smoke:start
 *
 * Live, only the journeys marked `live` run, with no canned answers, and each
 * stops at the first step that is a person's (Google's sign-in). One run
 * leaves one guest and one read of SITE (default getduct.ai) on that
 * deployment, and sends no analytics. It is never part of CI.
 *
 * The rules the steps keep, learnt recording the Google review clips against
 * the real product, where a script that exits 0 proved nothing:
 *
 *   - Find a control by its role and the words on it, as a person does.
 *   - Wait for a state (a heading, an address, one fewer request), never a
 *     duration.
 *   - A step ends on its proof: what the page shows, what was sent to the
 *     API, what the address bar holds. "It did not throw" is not one.
 *   - Before pressing where something could cover the button, prove the
 *     button is what the pointer would hit (`pressable`).
 *   - A request that fails, a console error or an exception fails the
 *     journey unless the step said it causes one (`allow`).
 *   - On a failure, say which step, show the page and list what was sent.
 */
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { pastTheSide } from "./large-text.mjs";

const REPO = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const req = createRequire(import.meta.url);
const playwright = req(req.resolve("playwright", { paths: [process.env.PLAYWRIGHT_FROM || join(REPO, "site")] }));
const fixtures = await import(join(REPO, "scripts/shots/fixtures.mjs"));
const { STORY } = await import(join(REPO, "app/src/lib/__fixtures__/solo-story.mjs"));
// lib/consent.js's CONSENT_SETTINGS_EVENT. Written out: importing that file
// makes Node warn about the app's package type on every run.
const CONSENT_SETTINGS_EVENT = "duct:consent-settings";

const LIVE = (process.env.LIVE || "").replace(/\/+$/, "");
const APP = LIVE || (process.env.APP || "http://localhost:3003").replace(/\/+$/, "");
// The address the build calls its backend at (NEXT_PUBLIC_API_BASE).
const API = (process.env.API || "http://localhost:8002").replace(/\/+$/, "");
const MOCK_PORT = Number(process.env.MOCK_PORT || 8014);
const MOCK = `http://localhost:${MOCK_PORT}`;
const SITE = process.env.SITE || (LIVE ? "getduct.ai" : STORY.company.site);
const OUT = resolve(process.env.OUT || "./smoke-shots");
const ONLY = (process.env.ONLY || "").split(",").map((s) => s.trim()).filter(Boolean);
// A real crawl answers in seconds, not the fixture's milliseconds.
const WAIT_MS = LIVE ? 60_000 : 30_000;

// The reader's text size, in percent, that every first-run screen still fits at.
const LARGE_TEXT = [150, 200];

// How many of the walk's last requests a failure lists.
const SENT_SHOWN = 12;

const LAPTOP = { engine: "chromium", viewport: { width: 1440, height: 900 } };
// A phone in the engine phones ship: Safari is WebKit, and so is the desktop
// app's window. 664 is what Safari's bars leave of an 844 screen, and the
// height matters: the cookie question covered the sign-in button only in the
// shorter window, so a walk at 844 passed with that bug put back.
const PHONE = { engine: "webkit", viewport: { width: 390, height: 664 }, touch: true };
// `hooks/use-mobile`'s breakpoint: under it the sidebar is a sheet over the page.
const PHONE_MENU_BELOW = 768;

// Hosts a live walk never reaches, so a test visit is not counted as a visitor.
const ANALYTICS = /(^|\.)(google-analytics\.com|googletagmanager\.com|analytics\.google\.com|doubleclick\.net|posthog\.com)$/;
// The Google tag is added at Cloudflare's edge, outside this repository, and
// the app's script-src refuses its health probe on every live page. That
// refusal is the policy working, not the journey failing.
const EDGE_TAG = /googletagmanager\.com|google-analytics\.com/;
const BACKEND_PATH = /^\/(api|auth)\//;

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
/** A session token the app reads and nothing here verifies (the mock checks none). */
const token = (claims) => `${b64({ alg: "none" })}.${b64({ exp: 4102444800, ...claims })}.sig`;

class Stop extends Error {}

// --- one walk: a fresh browser profile, watched -------------------------------

async function walk(browser, journey, size) {
  // Motion is left on, as most visitors have it: with it reduced the page
  // scrolls instantly, and a glide that Safari dropped went unseen.
  const context = await browser.newContext({
    viewport: size.viewport,
    locale: "en-US",
    // A finger, not a mouse: the app asks which (`pointer: fine`) before it
    // puts a caret, and so a keyboard, anywhere.
    ...(size.touch ? { hasTouch: true, isMobile: true } : {}),
  });
  const page = await context.newPage();
  page.setDefaultTimeout(WAIT_MS);

  const calls = []; // every request to Duct's backend, in order
  const problems = []; // what went wrong that no step asked for
  const allowed = []; // { status, path } a step causes on purpose
  const where = `${journey.id} @${size.viewport.width} ${size.engine}`;

  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith("/ingest") || ANALYTICS.test(url.hostname)) return route.abort();
    if (LIVE) return route.continue();
    if (url.origin === API) return route.continue({ url: `${MOCK}${url.pathname}${url.search}` });
    if (["localhost", "127.0.0.1"].includes(url.hostname) || url.protocol === "data:") return route.continue();
    return route.abort();
  });

  const isBackend = (url) => (LIVE ? url.origin !== APP && BACKEND_PATH.test(url.pathname) : url.origin === API);
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (!isBackend(url) || request.method() === "OPTIONS") return;
    calls.push({ method: request.method(), path: url.pathname, query: url.searchParams, headers: request.headers(), body: request.postData() || "" });
  });
  // Ours to answer for: the app's own pages and Duct's backend. The bot
  // check's frame (Cloudflare's, under /cdn-cgi/ or on its own host) answers
  // 401 and logs to the console as a matter of course.
  const ours = (address) => {
    if (!address) return true;
    const url = new URL(address);
    return isBackend(url) || (url.origin === APP && !url.pathname.startsWith("/cdn-cgi/"));
  };
  page.on("response", (response) => {
    if (response.status() < 400 || !ours(response.url())) return;
    const path = new URL(response.url()).pathname;
    if (allowed.some((a) => a.status === response.status() && a.path.test(path))) return;
    problems.push(`${response.status()} ${response.request().method()} ${path}`);
  });
  page.on("pageerror", (error) => problems.push(`exception: ${String(error).slice(0, 300)}`));
  page.on("console", (message) => {
    if (message.type() !== "error" || !ours(message.location().url)) return;
    // A failed request is reported by its response above, with its path.
    if (/Failed to load resource|net::ERR_/.test(message.text()) || EDGE_TAG.test(message.text())) return;
    problems.push(`console: ${message.text().slice(0, 300)}`);
  });

  async function canned(method, path, queue, { repeat = false } = {}) {
    if (LIVE) throw new Error(`"${journey.id}" gives a canned answer, so it cannot run live`);
    await page.route((url) => url.origin === API && url.pathname === path, (route) => {
      const request = route.request();
      const cors = { "access-control-allow-origin": request.headers().origin || "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
      if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
      if (request.method() !== method || !queue.length) return route.fallback();
      const reply = repeat ? queue[0] : queue.shift();
      const shaped = reply && typeof reply === "object" && "json" in reply ? reply : { json: reply };
      return route.fulfill({ status: shaped.status || 200, headers: cors, json: shaped.json });
    });
  }

  const world = {
    page,
    live: Boolean(LIVE),
    calls,
    count: (method, path) => calls.filter((c) => c.method === method && c.path === path).length,
    last: (method, path) => calls.findLast((c) => c.method === method && (path instanceof RegExp ? path.test(c.path) : c.path === path)),
    /** This step fails a request on purpose. */
    allow: (status, path) => allowed.push({ status, path }),
    /**
     * Canned replies for one backend route, used in order, then the fixture
     * backend answers again. Each is `{ status, json }` or a bare body.
     */
    answer: (method, path, ...replies) => canned(method, path, [...replies]),
    /** One reply for a route for the whole walk: a fact about this visitor. */
    always: (method, path, reply) => canned(method, path, [reply], { repeat: true }),
    async step(name, run) {
      try {
        await run();
        console.log(`  ✓ ${name}`);
      } catch (error) {
        if (error instanceof Stop) throw error;
        // Playwright's call log follows a line of "=": the first lines say what was waited for.
        const said = error.message.split("\n").filter((line) => line.trim() && !/^=+ logs =+$/.test(line.trim())).slice(0, 3);
        error.message = `${name}\n      ${said.join("\n      ")}`;
        throw error;
      }
    },
    /** The next step is a person's. A live walk ends here; the fixture walk goes on. */
    yours(what) {
      if (LIVE) throw new Stop(what);
    },
  };

  console.log(`\n${journey.title}  (${where})`);
  let failed = "";
  try {
    await journey.run(world);
  } catch (error) {
    if (error instanceof Stop) console.log(`  ■ stops here: "${error.message}" is yours`);
    else failed = error.message;
  }
  if (!failed && problems.length) failed = `finished, but the page complained:\n      ${[...new Set(problems)].join("\n      ")}`;
  if (failed) {
    const shot = join(OUT, `${journey.id}-${size.viewport.width}-${size.engine}.failed.png`);
    await page.screenshot({ path: shot, fullPage: true }).catch(() => {});
    console.error(`  ✗ ${failed}`);
    console.error(`      at ${page.url()}`);
    console.error(`      last sent: ${calls.slice(-SENT_SHOWN).map((c) => `${c.method} ${c.path}`).join(", ") || "nothing"}`);
    console.error(`      picture: ${shot}`);
  }
  await context.close();
  return !failed;
}

// --- what a step checks --------------------------------------------------------

function expect(condition, message) {
  if (!condition) throw new Error(message);
}

/** The pointer would land on this control: in view, enabled, nothing over it. */
const pressable = (locator) => locator.click({ trial: true, timeout: 5000 });

/** Nothing rides in the query, where the edge's Google tag and every log read it. */
function expectBareAddress(page, why) {
  const { search } = new URL(page.url());
  expect(search === "", `${why}: the address carries "${search}"`);
}

/**
 * The cookie question, on screen as a visitor in Europe meets it. A build with
 * no analytics key never asks, so the fixture walk opens it the way "Cookie
 * settings" does. Live, whatever the deployment shows is what is walked.
 */
async function askAboutCookies({ page, live }) {
  if (live) return;
  await page.evaluate((name) => window.dispatchEvent(new Event(name)), CONSENT_SETTINGS_EVENT);
  await page.getByRole("dialog", { name: "Cookies, honestly" }).waitFor();
}

/**
 * A newcomer as they are: no AI, nothing connected. The story's founder has
 * both, so the fixture backend is given these two answers for the walk.
 */
async function asNewcomer(world) {
  await world.always("GET", `/api/user/projects/${STORY.project.id}/data-sources`, [{ connector_id: "google_ads", label: "Google Ads", status: "not_connected" }]);
  await world.always("GET", "/api/providers/status", { chatgpt_auth_enabled: true, providers: [{ id: "openai", source: "none", reachable: false, stored: false }] });
}

const websiteField = (page) => page.getByLabel("Your website");
const connectAds = (page) => page.getByRole("button", { name: "Connect Google Ads" });
const checkMySite = (page) => page.getByRole("button", { name: /Check my site/ });
const googleButton = (page) => page.getByRole("button", { name: /Sign in with Google|Continue with Google/ });

// --- shared stretches of the walk -----------------------------------------------

async function toAnswer({ page }) {
  await page.goto(`${APP}/start`, { waitUntil: "networkidle" });
  await websiteField(page).fill(SITE);
  await checkMySite(page).click();
  await page.getByRole("heading", { name: /Found it\. Here/ }).waitFor();
}

async function toModelStep(world) {
  await toAnswer(world);
  await world.page.getByRole("button", { name: /Find the searches I could win/ }).click();
  await world.page.getByText("Paste an API key").waitFor();
}

async function fitsAtLargeText(page, where) {
  for (const size of LARGE_TEXT) {
    const { past, culprits } = await pastTheSide(page, size);
    expect(past <= 0, `${where} runs ${past}px off the side at ${size}% text: ${culprits.join(", ")}`);
  }
}

const SIGN_IN = "/auth/signin/google/authorize";

/**
 * Press something that leaves for Google, with Google's page stood in for:
 * the walk only needs to see what was asked of it. Resolves to that address.
 */
async function leaveForGoogle({ page }, path, press) {
  await page.route((url) => url.pathname === path, (route) =>
    route.fulfill({ contentType: "text/html", body: "<title>Google</title><h1>Google would ask here</h1>" }));
  const asked = page.waitForRequest((request) => new URL(request.url()).pathname === path);
  await press();
  const request = await asked;
  await page.getByRole("heading", { name: "Google would ask here" }).waitFor();
  return new URL(request.url());
}

// --- the journeys ---------------------------------------------------------------

const JOURNEYS = [
  {
    id: "newcomer",
    title: "A newcomer gets an answer, skips the model, and signs in to keep it",
    live: true,
    sizes: [LAPTOP, PHONE],
    async run(world) {
      const { page, step } = world;
      if (!world.live) await asNewcomer(world);
      await page.goto(`${APP}/`, { waitUntil: "networkidle" });

      await step("the front door refuses an empty field, and calls nobody", async () => {
        await checkMySite(page).click();
        await page.getByRole("alert").filter({ hasText: "Enter your website address." }).waitFor();
        expect(world.count("POST", "/auth/guest") === 0, "a guest was made before any website was typed");
      });

      await step("the cookie question arrives mid-typing and takes nothing", async () => {
        await websiteField(page).click();
        await page.keyboard.type(SITE.slice(0, 3));
        await askAboutCookies(world);
        await page.keyboard.type(SITE.slice(3));
        const held = await websiteField(page).inputValue();
        expect(held === SITE, `the field holds "${held}", typed "${SITE}"`);
      });

      await step("with the question open, the sign-in card under the offer can still be pressed", async () => {
        await pressable(googleButton(page));
      });

      await step("the website travels after the #, where no tag reads it", async () => {
        await checkMySite(page).click();
        await page.waitForURL((url) => url.pathname === "/start");
        expectBareAddress(page, "on the way to /start");
        expect(new URL(page.url()).hash.startsWith("#url="), `the website did not travel: ${page.url()}`);
      });

      await step("one guest and one read of the site, as that guest", async () => {
        await page.getByRole("heading", { name: /Found it\. Here/ }).waitFor();
        expect(world.count("POST", "/auth/guest") === 1, `${world.count("POST", "/auth/guest")} guests were made for one visitor`);
        expect(world.count("POST", "/api/audit/prefetch") === 1, `the site was read ${world.count("POST", "/api/audit/prefetch")} times`);
        const read = world.last("POST", "/api/audit/prefetch");
        expect(JSON.parse(read.body).url === `https://${SITE}`, `asked to read ${read.body}`);
        expect(/^Bearer .+/.test(read.headers.authorization || ""), "the read carried no session");
      });

      await step("the answer comes before any ask", async () => {
        await page.getByText("Your link on Google").first().waitFor();
        expect(!(await page.getByText("Paste an API key").count()), "the model was asked for beside the answer");
      });

      await step("step II opens at its top", async () => {
        await page.getByRole("button", { name: /Find the searches I could win/ }).click();
        await page.getByText("Paste an API key").waitFor();
        // The key field takes the caret as it mounts, which scrolls to it: on
        // a phone that was 750px down, past the step's heading.
        const settled = await page.waitForFunction(() => window.scrollY === 0, null, { timeout: 3000 }).then(() => true, () => false);
        expect(settled, `the step opened ${await page.evaluate(() => Math.round(window.scrollY))}px down, past its own heading`);
      });

      await step("the cookie question leaves the step most of the window, and opens whole when asked", async () => {
        await askAboutCookies(world);
        const question = page.getByRole("dialog", { name: "Cookies, honestly" });
        // Live, a deployment only asks a visitor in Europe.
        if (!(await question.isVisible())) return;
        // Whole, it stood over 43% of a phone's window, on every step until answered.
        const share = await question.evaluate((bar) => (window.innerHeight - bar.getBoundingClientRect().top) / window.innerHeight);
        expect(share <= 0.3, `the cookie question takes ${Math.round(share * 100)}% of the window`);
        const [decline, accept] = await Promise.all(["Decline", "Accept"].map((name) => question.getByRole("button", { name }).boundingBox()));
        expect(Math.abs(decline.width - accept.width) < 1 && decline.height === accept.height, "Decline and Accept are not the same size");
        const policy = question.getByRole("link", { name: "Privacy Policy" });
        const more = question.getByRole("button", { name: "Show more" });
        if (await more.isVisible()) {
          expect(!(await policy.isVisible()), "the policy link takes the Tab key from past the cut");
          await more.click();
          await policy.waitFor();
          await question.getByRole("button", { name: "Show less" }).click();
          await more.waitFor();
        } else {
          await policy.waitFor();
        }
      });

      await step("skipping the model keeps the answer: the free score", async () => {
        await page.getByRole("button", { name: /Not now, keep my answer/ }).click();
        // The next page is a beat and a route load away: until it arrives the
        // pressed button says so, and cannot be pressed again.
        await page.getByRole("button", { name: /Not now, keep my answer/, disabled: true }).waitFor();
        await page.waitForURL(/\/audit\/seo\?/);
        await page.getByText("out of 100").first().waitFor();
      });

      await step("the score offers the ads answer next, one press away", async () => {
        await pressable(connectAds(page));
      });

      await step("a reload keeps the guest and the score", async () => {
        await page.reload({ waitUntil: "networkidle" });
        await page.getByText("out of 100").first().waitFor();
        expect(world.count("POST", "/auth/guest") === 1, "the reload made a second guest");
      });

      // The menu is a sheet over the page only on a phone; on a laptop it is
      // a column beside it and has nothing to put away.
      if (page.viewportSize().width < PHONE_MENU_BELOW) {
        await step("on a phone, picking a page puts the menu away", async () => {
          const menu = page.locator('[data-sidebar="sidebar"][data-mobile="true"]');
          await page.getByRole("button", { name: "Toggle Sidebar" }).first().click();
          await menu.getByRole("link", { name: "Activity" }).click();
          await page.waitForURL(/\/activity/);
          await menu.waitFor({ state: "detached" });
          // And the page already open: no route changes, the menu still goes.
          await page.getByRole("button", { name: "Toggle Sidebar" }).first().click();
          await menu.getByRole("link", { name: "Activity" }).click();
          await menu.waitFor({ state: "detached" });
        });
      }

      await step("back at the front door, the card names what signing in keeps, and can be pressed", async () => {
        await page.goto(`${APP}/`, { waitUntil: "networkidle" });
        await page.getByRole("heading", { name: /^Keep / }).waitFor();
        // The question again: on a phone it covered this whole card.
        await askAboutCookies(world);
        const order = await page.evaluate(() => {
          const card = document.getElementById("signin-card");
          const field = document.getElementById("landing-site-url");
          return card && field ? Boolean(card.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING) : null;
        });
        expect(order === true, "the sign-in card does not come before the offer for someone with work to keep");
        await pressable(googleButton(page));
      });

      world.yours("Sign in with Google");

      await world.answer("POST", "/auth/guest/link-code", { code: "link-code-1" });
      await step("signing in names the guest by a code, never by their session", async () => {
        const guest = await page.evaluate(() => localStorage.getItem("duct_auth_token"));
        const asked = await leaveForGoogle(world, SIGN_IN, () => googleButton(page).click());
        expect(asked.searchParams.get("link") === "link-code-1", `the guest's link was "${asked.searchParams.get("link")}"`);
        expect(asked.searchParams.get("remember") === "1", "\"Keep me signed in\" was ticked and not sent");
        expect(!asked.href.includes(guest), "the guest's session token is in the address sent to Google's sign-in");
      });

      const member = token({ sub: STORY.user.email, uid: "user-story", email: STORY.user.email, name: STORY.user.name });
      await world.answer("GET", "/auth/exchange", { token: member });
      await step("the return trades its code for a session and leaves the address clean", async () => {
        await page.goto(`${APP}/?auth_code=code-1`);
        await page.waitForFunction((expected) => localStorage.getItem("duct_auth_token") === expected, member);
        await page.waitForURL((url) => !url.searchParams.has("auth_code") && url.pathname !== "/");
        expect(world.last("GET", "/auth/exchange").query.get("code") === "code-1", "the code was not the one exchanged");
        expect(!(await googleButton(page).count()), "signed in, and still shown the sign-in button");
      });
    },
  },

  {
    id: "ads-next",
    title: "From the free score to Google Ads, and back to the same score",
    sizes: [LAPTOP],
    async run(world) {
      const { page, step } = world;
      await asNewcomer(world);
      await toModelStep(world);
      await page.getByRole("button", { name: /Not now, keep my answer/ }).click();
      await connectAds(page).waitFor();
      const score = new URL(page.url());

      await world.answer("POST", "/api/user/connectors/connect-link", { link: "connect-link-1" });
      await step("connecting names the guest by a single-use link, never by their session", async () => {
        const guest = await page.evaluate(() => localStorage.getItem("duct_auth_token"));
        const asked = await leaveForGoogle(world, "/auth/connectors/google_ads/oauth/authorize", () => connectAds(page).click());
        expect(asked.searchParams.get("link") === "connect-link-1", `the link was "${asked.searchParams.get("link")}"`);
        expect(!asked.href.includes(guest), "the guest's session token is in the address sent to Google");
      });

      await world.answer("POST", "/api/user/connectors/claim", { connector_type: "google_ads", account_name: STORY.ads.accountName });
      await step("back from Google, the grant is claimed once and the same score is on screen", async () => {
        await page.goto(`${APP}/connections?${new URLSearchParams({ connector: "google_ads", auth_code: "grant-1" })}`);
        await page.waitForURL((url) => url.pathname === score.pathname && url.search === score.search);
        await page.getByText("Google Ads is connected").waitFor();
        expect(world.count("POST", "/api/user/connectors/claim") === 1, `the grant was claimed ${world.count("POST", "/api/user/connectors/claim")} times`);
        expect(JSON.parse(world.last("POST", "/api/user/connectors/claim").body).code === "grant-1", "the code claimed was not the one Google sent back");
        await page.getByText("out of 100").first().waitFor();
      });
    },
  },

  {
    id: "handed-over",
    title: "A website typed on another page starts the check once",
    sizes: [LAPTOP],
    async run(world) {
      const { page, step } = world;
      await step("after the #: read once, by one guest", async () => {
        await page.goto(`${APP}/start#${new URLSearchParams({ url: SITE })}`);
        await page.getByRole("heading", { name: /Found it\. Here/ }).waitFor();
        expect(world.count("POST", "/auth/guest") === 1, `${world.count("POST", "/auth/guest")} guests were made`);
        expect(world.count("POST", "/api/audit/prefetch") === 1, `the site was read ${world.count("POST", "/api/audit/prefetch")} times`);
      });
      await step("the old ?url= links still work, for the guest already here", async () => {
        await page.goto(`${APP}/start?${new URLSearchParams({ url: SITE })}`);
        await page.getByRole("heading", { name: /Found it\. Here/ }).waitFor();
        expect(world.count("POST", "/auth/guest") === 1, "a returning guest was made again");
        expect(world.count("POST", "/api/audit/prefetch") === 2, `the site was read ${world.count("POST", "/api/audit/prefetch")} times over two visits`);
      });
    },
  },

  {
    id: "unreadable-site",
    title: "A website that cannot be read says why, and the field is still theirs",
    sizes: [LAPTOP],
    async run(world) {
      const { page, step } = world;
      const refusal = "That address is not on the public web.";
      await world.answer("POST", "/api/audit/prefetch",
        { status: 422, json: { detail: { reason: "not_public", message: refusal } } },
        { status: 429, json: {} },
        { status: 401, json: { detail: "Not authenticated" } });
      world.allow(422, /\/prefetch$/);
      world.allow(429, /\/prefetch$/);
      world.allow(401, /\/prefetch$/);
      await page.goto(`${APP}/start`, { waitUntil: "networkidle" });

      const tryIt = async () => {
        await websiteField(page).fill(SITE);
        await checkMySite(page).click();
      };
      const stillTheirs = async () => {
        expect((await websiteField(page).inputValue()) === SITE, "the field lost what was typed");
        await pressable(checkMySite(page));
      };

      await step("a refused address shows the backend's reason under the field", async () => {
        await tryIt();
        await page.getByRole("alert").filter({ hasText: refusal }).waitFor();
        await stillTheirs();
      });
      await step("too many in a row says to wait, in words", async () => {
        await tryIt();
        await page.getByRole("alert").filter({ hasText: /a lot of sites in a row/ }).waitFor();
        await stillTheirs();
      });
      await step("a session the backend no longer knows is replaced without a word", async () => {
        await tryIt();
        await page.getByRole("heading", { name: /Found it\. Here/ }).waitFor();
        expect(world.count("POST", "/auth/guest") === 2, `expected a second guest after the 401, saw ${world.count("POST", "/auth/guest")}`);
        expect(!(await page.getByRole("alert").filter({ hasText: /./ }).count()), "an error is on screen beside the answer");
      });
    },
  },

  {
    id: "rejected-key",
    title: "A key the provider turns down is said plainly and not kept",
    sizes: [LAPTOP],
    async run(world) {
      const { page, step } = world;
      const typo = "sk-a-key-with-a-typo";
      const raw = "Incorrect API key provided";
      await world.answer("POST", "/api/providers/openai/verify", {
        ok: false, code: "invalid_key", detail: `Error code: 401 - {'error': {'message': '${raw}', 'type': 'invalid_request_error'`,
      });
      await toModelStep(world);

      await step("one sentence, never the provider's own reply", async () => {
        await page.locator("#provider-key").fill(typo);
        await page.getByRole("button", { name: /Start the full audit/ }).click();
        await page.getByText("That key was rejected").waitFor();
        expect(!(await page.getByText(raw).count()), "the provider's raw reply is on the page");
      });
      await step("the rejected key is not left saved", async () => {
        const kept = await page.evaluate((key) => [localStorage, sessionStorage].some((store) =>
          Object.keys(store).some((name) => String(store.getItem(name)).includes(key))), typo);
        expect(!kept, "the rejected key is still in this browser's storage");
        expectBareAddress(page, "after a rejected key");
      });
      await step("skipping is still offered", async () => {
        await pressable(page.getByRole("button", { name: /Not now, keep my answer/ }));
      });
    },
  },

  {
    id: "large-text",
    title: "With large text on a phone, no first screen slides sideways",
    sizes: [PHONE],
    async run(world) {
      const { page, step } = world;
      await asNewcomer(world);

      await step("the front door fits", async () => {
        await page.goto(`${APP}/`, { waitUntil: "networkidle" });
        await googleButton(page).waitFor();
        await fitsAtLargeText(page, "the front door");
      });
      await step("the website step fits", async () => {
        await page.goto(`${APP}/start`, { waitUntil: "networkidle" });
        await websiteField(page).waitFor();
        await fitsAtLargeText(page, "/start");
      });
      await step("the answer fits", async () => {
        await toAnswer(world);
        await fitsAtLargeText(page, "the answer");
      });
      await step("the model step fits", async () => {
        await page.getByRole("button", { name: /Find the searches I could win/ }).click();
        await page.getByText("Paste an API key").waitFor();
        await fitsAtLargeText(page, "the model step");
      });
      await step("the invitation fits", async () => {
        await page.goto(`${APP}/invite/tok1`, { waitUntil: "networkidle" });
        await googleButton(page).waitFor();
        await fitsAtLargeText(page, "the invitation");
      });
    },
  },

  {
    id: "invitation",
    title: "An invitation is joined in one press, through sign-in and back",
    sizes: [LAPTOP, PHONE],
    async run(world) {
      const { page, step } = world;
      const invitation = fixtures.routes()["GET /api/invitations/tok1"];
      await page.goto(`${APP}/invite/tok1`, { waitUntil: "networkidle" });

      await step("it says who invited them and to what", async () => {
        await page.getByRole("heading", { name: new RegExp(`invited you to ${invitation.project_name}`) }).waitFor();
        await pressable(googleButton(page));
      });

      let asked;
      await step("one press goes to Google, without the invitation in the address", async () => {
        asked = await leaveForGoogle(world, SIGN_IN, () => googleButton(page).click());
        expect(!asked.href.includes("tok1"), "the invitation's token is in the address sent to Google's sign-in");
      });

      const invited = token({ sub: invitation.invited_email, uid: "user-invited", email: invitation.invited_email, name: "Jonas" });
      await world.answer("GET", "/auth/exchange", { token: invited });
      await world.answer("POST", "/api/invitations/tok1/accept", { project_id: STORY.project.id });
      await step("back from Google they are in, with no second press", async () => {
        await page.goto(`${APP}/?auth_code=code-2`);
        await page.waitForURL(new RegExp(`/project/${STORY.project.id}/members$`));
        expect(world.count("POST", "/api/invitations/tok1/accept") === 1, `the invitation was accepted ${world.count("POST", "/api/invitations/tok1/accept")} times`);
      });
    },
  },
];

// --- run -------------------------------------------------------------------------

const wanted = JOURNEYS.filter((j) => (!ONLY.length || ONLY.includes(j.id)) && (!LIVE || j.live));
if (!wanted.length) {
  console.error(`no such journey${LIVE ? " that runs live" : ""}; known: ${JOURNEYS.map((j) => j.id).join(", ")}`);
  process.exit(2);
}
mkdirSync(OUT, { recursive: true });

let mock = null;
if (!LIVE) {
  const build = mkdtempSync(join(tmpdir(), "duct-start-"));
  writeFileSync(join(build, "routes.json"), JSON.stringify(fixtures.routes()));
  mock = spawn(process.execPath, [join(REPO, "app/scripts/mock-agent-backend.mjs"), String(MOCK_PORT)], {
    env: { ...process.env, ROUTES_FILE: join(build, "routes.json"), FRAME_MS: "20" },
    stdio: ["ignore", "ignore", "inherit"],
  });
}

let failures = 0;
const browsers = new Map();
try {
  if (mock) await waitFor(`${MOCK}/api/agents`, 15_000);
  console.log(LIVE ? `Live against ${APP}, reading ${SITE}. Analytics are not reached.` : `Against ${APP}, its backend stood in for on :${MOCK_PORT}.`);
  for (const journey of wanted) {
    // Live, once is enough: every run is a real guest and a real crawl.
    for (const size of LIVE ? journey.sizes.slice(0, 1) : journey.sizes) {
      if (!browsers.has(size.engine)) browsers.set(size.engine, await playwright[size.engine].launch({ headless: !process.env.HEADED }));
      if (!(await walk(browsers.get(size.engine), journey, size))) failures += 1;
    }
  }
} finally {
  for (const browser of browsers.values()) await browser.close();
  mock?.kill();
}
console.log(failures ? `\n${failures} walk(s) failed.` : "\nEvery walk passed.");
process.exit(failures ? 1 : 0);

async function waitFor(url, ms) {
  for (const end = Date.now() + ms; Date.now() < end; ) {
    if (await fetch(url).then((r) => r.ok, () => false)) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`${url} did not answer in ${ms / 1000}s`);
}
