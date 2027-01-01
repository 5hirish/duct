// Drives the three agent workspaces in a headless browser against the
// fixture-replaying mock, and screenshots each state. The checkpoints it
// visits are asserted, not just logged, so a broken pause card or a reattach
// that loses its card fails loudly (exit 1).
//
//   npm run mock:agents                       # terminal 1, on :8012
//   npm run dev                               # terminal 2, on :3003 (its backend calls are rerouted below)
//   node scripts/smoke-agent-workspaces.mjs   # terminal 3; screenshots land in ./smoke-shots
//
// The last journey is an app's own page with Duct's chat beside it (#981),
// and then that app changed for the person looking at it (#982).
//
// Playwright comes from site/ (the only workspace that installs it); the
// browser needs `npx --prefix ../site playwright install chromium` once.
//
// Runs in CI (app.yml, the app-layout job) against the production build. It
// was kept out on the fear of SSE flake; what that cost was a composer stuck
// on "Connecting…" after every reload and follow-up pictures that never
// reached the agent, both invisible to the reducer tests, which replay events
// and so never see a reload that receives none. A flake here is a bug to fix
// in the mock's timing, not a reason to take the journey out again.
import { chromium, webkit } from "../../site/node_modules/playwright/index.mjs";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { SOLO_APPS, SOLO_APP_ROWS, appsResponse } from "../src/lib/__fixtures__/apps.mjs";
import { POST_STUDIO } from "../src/lib/__fixtures__/postStudio.mjs";

const APP = process.env.APP || "http://localhost:3003";
const MOCK = process.env.MOCK || "http://localhost:8012";
const OUT = process.env.OUT || "./smoke-shots";
mkdirSync(OUT, { recursive: true });
const errors = [];
// What the journey's deliberately broken app throws: the one error a run is meant to hold.
const PLANTED = "smoke: this changed app throws";

// Chromium, as CI runs it. ENGINE=webkit is the desktop app's engine, for a
// machine that has only that one installed.
const browser = await (process.env.ENGINE === "webkit" ? webkit : chromium).launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1360, height: 860 } });
// Every call the app makes to its backend goes to the mock instead, so the
// real backend on 8002 is never touched by a smoke run.
await context.route(/^http:\/\/localhost:8002\//, (route) =>
  route.continue({ url: route.request().url().replace("http://localhost:8002", MOCK) }),
);
const page = await context.newPage();
page.setDefaultTimeout(90000);
page.on("console", (m) => { if (m.type() === "error" && !m.text().includes(PLANTED)) errors.push(m.text().slice(0, 300)); });
page.on("pageerror", (e) => { if (!String(e).includes(PLANTED)) errors.push("PAGEERROR " + String(e).slice(0, 300)); });
page.on("response", (r) => { if (r.status() >= 400) errors.push(`${r.status()} ${r.request().method()} ${r.url()}`); });

async function shot(name) {
  await page.screenshot({ path: `${OUT}/${name}.png` });
  console.log("shot", name);
}
async function status() {
  return page.locator('[role="status"]').first().innerText().catch(() => "?");
}

await page.goto(`${APP}/`);
await page.evaluate(() => {
  const b64 = (o) => btoa(JSON.stringify(o)).replace(/=+$/, "");
  const token = `${b64({ alg: "none" })}.${b64({ sub: "smoke@example.com", name: "Smoke Tester", exp: Math.floor(Date.now() / 1000) + 86400 })}.sig`;
  localStorage.setItem("duct_auth_token", token);
  localStorage.setItem("duct_projects", JSON.stringify([{ id: "p1", name: "Demo project", profile: { company: { name: "Demo" } } }]));
  localStorage.setItem("duct_active_project_id", "p1");
  sessionStorage.clear();
});

let ok = true;
try {
// ---------------------------------------------------------------- insights
await page.goto(`${APP}/insights/session?q=${encodeURIComponent("why did CPA jump?")}&project=p1`);
await page.getByText("Which goal matters most?", { exact: true }).waitFor({ timeout: 30000 });
console.log("insights: pause on screen; status:", await status());
await shot("insights-1-pause");

// Reload mid-pause: the tab's handle reattaches to the same session and the
// card is put back from the session's state.
await page.reload();
await page.getByText("Which goal matters most?", { exact: true }).waitFor({ timeout: 30000 });
console.log("insights: after reload, card back; status:", await status());
await shot("insights-2-reload-reattached");

await page.getByRole("radio", { name: "Signups", exact: true }).click();
await page.getByRole("button", { name: /Continue/ }).click();

// Type the moment the turn resumes, while it is still streaming: the box
// stays open, the row shows as queued, and the mock hands the message over
// at its next wait point. (Typing any later races the mock's frame pace.)
await page.getByLabel("Message the insights agent").fill("and what about mobile?");
await page.keyboard.press("Enter");
await page.getByText("↳ Queued").waitFor({ timeout: 5000 });
console.log("insights: follow-up queued mid-turn; status:", await status());
await shot("insights-3-queued");

await page.getByText("I proposed two changes above.").waitFor({ timeout: 30000 });
await page.getByText("Mobile CPA is flat.").waitFor({ timeout: 30000 });
await page.locator('[role="status"]', { hasText: "Ready" }).first().waitFor({ timeout: 15000 });
if (await page.getByText("↳ Queued").count()) throw new Error("queued mark was not released");
if (!(await page.getByText(/^Compacted ·/).count())) throw new Error("no compaction note in the transcript");
console.log("insights: brief, change set, queued follow-up answered; status:", await status());
await shot("insights-4-ready");

// Stop, then keep talking. Stop used to close the whole session, and the
// next message went to an id that no longer existed: "That turn failed"
// until a reload. Now it ends the turn and the chat stays open.
// The fixture has no reply to this one, so the turn runs until stopped. Sent
// only once the recording has played out: a frame still on its way would
// land after the message and put the page back to Ready (CI, 2026-12-14).
for (let i = 0; i < 50 && !(await (await fetch(`${MOCK}/__mock/idle`)).json()).idle; i += 1) await page.waitForTimeout(100);
await page.getByLabel("Message the insights agent").fill("and anything on desktop?");
await page.keyboard.press("Enter");
await page.getByRole("button", { name: /^Stop/ }).first().click();
await page.locator('[role="status"]', { hasText: "Ready" }).first().waitFor({ timeout: 10000 });
const stops = await (await fetch(`${MOCK}/__mock/stopped`)).json();
if (!stops.length) throw new Error("Stop did not reach the session's stop route");
await page.getByLabel("Message the insights agent").fill("then just the headline");
const [afterStop] = await Promise.all([
  page.waitForResponse((r) => r.url().endsWith("/messages") && r.request().method() === "POST"),
  page.keyboard.press("Enter"),
]);
if (afterStop.status() !== 200) throw new Error(`the message after Stop was refused: ${afterStop.status()}`);
await page.waitForTimeout(500);
if (await page.getByText("That turn failed").count()) throw new Error("the message after Stop failed");
console.log("insights: stopped, and the next message reached the same session");
await shot("insights-5-after-stop");

await page.setViewportSize({ width: 390, height: 800 });
await page.waitForTimeout(400);
await shot("insights-6-mobile");
await page.setViewportSize({ width: 1360, height: 860 });

// ---------------------------------------------------------------- canvas
// The same insights session under a row of tabs. A blank tab creates nothing
// until Start; the tab on screen marks itself "Needs you" while its question
// is open; leaving it for a second tab and coming back resumes the thread by
// id, card and all, without asking the question again.
await page.evaluate(() => sessionStorage.clear());
await page.goto(`${APP}/canvas?project=p1`);
await page.getByRole("heading", { name: "What are you trying to fix today?" }).waitFor({ timeout: 30000 });
await page.getByLabel("What are you trying to fix today?").fill("why did CPA jump?");
await page.getByRole("button", { name: "Start" }).click();
await page.getByText("Which goal matters most?", { exact: true }).waitFor({ timeout: 30000 });
await page.getByRole("tab", { name: /Needs you/ }).waitFor({ timeout: 10000 });
console.log("canvas: session started from a blank tab, marked as needing you; status:", await status());
await shot("canvas-1-needs-you");

await page.getByRole("button", { name: "New session" }).click();
await page.getByRole("heading", { name: "What are you trying to fix today?" }).waitFor({ timeout: 10000 });
await page.getByRole("tab").first().click();
await page.getByText("Which goal matters most?", { exact: true }).waitFor({ timeout: 30000 });
await page.getByRole("radio", { name: "Signups", exact: true }).click();
await page.getByRole("button", { name: /Continue/ }).click();
await page.getByText("I proposed two changes above.").waitFor({ timeout: 30000 });
// The brief the session wrote is a frame on the board.
await page.getByRole("heading", { name: "Signups brief" }).waitFor({ timeout: 15000 });
console.log("canvas: second tab and back, answered, brief on the board; status:", await status());
await shot("canvas-2-board");

// The agent asks to see a piece it designed: this browser draws the stored
// version and posts the pictures (lib/pieceCamera.js). Nothing on screen says
// so when it fails, and the agent only hears that the piece went unseen.
const PIECE = JSON.parse(readFileSync(new URL("../src/lib/__fixtures__/designed-piece.json", import.meta.url), "utf8")).row;
await context.route(/\/api\/user\/artifacts\/piece-1$/, (route) => route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*" }, json: { ...PIECE, id: "piece-1" } }));
const answered = page.waitForRequest((r) => r.method() === "POST" && /\/looks\/look-1$/.test(r.url()), { timeout: 30000 });
await fetch(`${MOCK}/__mock/emit`, { method: "POST", body: JSON.stringify({ event: "piece_look_requested", look_id: "look-1", artifact_id: "piece-1" }) });
const look = (await answered).postDataJSON();
// A blank sheet is a picture too, and packs to almost nothing.
if (look.problem || look.pictures.length !== 1 || look.pictures[0].length < 40_000) throw new Error(`the piece was not photographed: ${look.pictures.length} picture(s), ${look.pictures[0]?.length || 0} characters, "${look.problem}"`);
console.log("canvas: the agent was shown the piece it designed;", `${look.drawn} of ${look.whole} px`);

// A reload stays on the session on screen. The router has to know the
// address the canvas wrote: when it did not, any refresh of its own put the
// bare /canvas back, and the next reload opened a new session.
await page.evaluate(() => window.next.router.refresh());
await page.waitForTimeout(2000);
await page.reload();
await page.getByRole("tab", { name: /CPA/, selected: true }).waitFor({ timeout: 30000 });
console.log("canvas: still on the session after a refresh and a reload;", new URL(page.url()).search);

// ---------------------------------------------------------------- home
// Home has no chat of its own. A question sent from its box is a session on
// the canvas, already running as the canvas agent, and the same words sent
// again are a second run: the older page it used to open ran other
// instructions, and reopened the first chat for a question asked twice.
const HOME_ASK = "how much did we spend on ads last month?";
// One AI account connected: with none, Home's box keeps the question and says so.
await context.route(/^http:\/\/localhost:8002\/api\/providers\/status$/, (route) =>
  route.request().method() === "OPTIONS"
    ? route.fallback()
    : route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ providers: [{ id: "anthropic", label: "Anthropic", source: "user", reachable: true, stored: true, can: ["writing"] }] }) }),
);
const askFromHome = async () => {
  await page.goto(`${APP}/insights/organic-growth`);
  await page.getByLabel("Ask Duct").fill(HOME_ASK);
  const [made] = await Promise.all([
    page.waitForRequest((r) => r.method() === "POST" && r.url().endsWith("/api/agents/insights/sessions") && r.postDataJSON()?.prompt === HOME_ASK),
    page.keyboard.press("Enter"),
  ]);
  await page.getByRole("tab", { name: /Needs you/ }).first().waitFor({ timeout: 30000 });
  const body = made.postDataJSON();
  if (new URL(page.url()).pathname !== "/canvas" || body.screen !== "canvas" || body.resume || body.conversation_id) {
    throw new Error(`Home's question did not start a canvas session: ${page.url()} ${JSON.stringify(body).slice(0, 200)}`);
  }
};
await askFromHome();
// A question answered in chat reads its figure and builds nothing. With
// nothing on the board the chat keeps the page: one pull used to open an
// empty board beside the answer. The rows it read are behind Data.
await fetch(`${MOCK}/__mock/emit`, { method: "POST", body: JSON.stringify({ event: "tool_activity", kind: "data", activity_id: "home-pull-1", tool: "FetchData", status: "success", title: "Campaign performance", source: "Google Ads", meta: { date_from: "2026-11-01", date_to: "2026-11-30" } }) });
await page.getByText("Campaign performance").first().waitFor({ timeout: 15000 });
if (await page.getByText("Nothing on this desk yet").isVisible()) throw new Error("a question from Home opened an empty board");
await page.getByRole("radio", { name: /^Data/ }).click();
await page.locator("#canvas_split_w-right").waitFor({ state: "visible", timeout: 10000 });
await page.getByRole("radio", { name: "Board", exact: true }).click();
await shot("home-1-asked-on-canvas");
const tabsAfterOne = await page.getByRole("tab").count();
await askFromHome();
if ((await page.getByRole("tab").count()) !== tabsAfterOne + 1) throw new Error("the same question from Home did not open a second session");
console.log("home: a question runs on the canvas, and the same one again is a second run");

// The other two doors that opened the older page. The ads question under the
// free score is a button that reads the question, so pressing it sends it;
// the retired wizard's address is only an address, so it starts nothing.
// The card is reached through /preview, which only a dev server has: under
// `next start` (CI) the press is skipped and said so, as check-layout does
// for its scenes. Reaching it on the real score page needs a crawl, a
// connect and an AI, which is the first-run journey's ground.
const ADS_ASK = "Which ad is wasting my money?";
const hasPreview = await fetch(`${APP}/preview`).then((r) => r.ok).catch(() => false);
if (hasPreview) {
  await page.goto(`${APP}/preview/frame?scene=ads-next-connected`);
  const [adsMade] = await Promise.all([
    page.waitForRequest((r) => r.method() === "POST" && r.url().endsWith("/api/agents/insights/sessions") && r.postDataJSON()?.prompt === ADS_ASK),
    page.getByRole("button", { name: ADS_ASK }).click(),
  ]);
  await page.getByRole("tab", { name: /Needs you/ }).first().waitFor({ timeout: 30000 });
  if (new URL(page.url()).pathname !== "/canvas" || adsMade.postDataJSON().screen !== "canvas") {
    throw new Error(`the ads question did not start a canvas session: ${page.url()} ${JSON.stringify(adsMade.postDataJSON()).slice(0, 200)}`);
  }
  await shot("doors-1-ads-question-on-canvas");
  console.log("doors: the ads question runs on the canvas");
} else {
  console.log("doors: the ads question's press skipped: /preview is dev-only");
}
let startedByAddress = 0;
const countStart = (r) => { if (r.method() === "POST" && r.url().endsWith("/api/agents/insights/sessions")) startedByAddress += 1; };
page.on("request", countStart);
for (const old of ["/generate", "/insights/organic-growth/generate"]) {
  await page.goto(`${APP}${old}`);
  await page.waitForURL((url) => url.pathname === "/canvas", { timeout: 30000 });
  await page.getByRole("tab").first().waitFor({ timeout: 30000 });
}
await page.waitForTimeout(1500);
page.off("request", countStart);
if (startedByAddress) throw new Error(`the retired wizard's address started ${startedByAddress} session(s)`);
console.log("doors: the retired wizard's address lands on the canvas and starts nothing");

// ---------------------------------------------------------------- content
// A plan from goals opens on the canvas now (lib/canvasLinks.js); a plan from
// shipped work is still Content's own agent, so that is the run driven here.
await page.goto(`${APP}/content/sessions/new?source=work`);
await page.getByText("Here is your plan.").waitFor({ timeout: 30000 });
await page.waitForTimeout(600);
console.log("content: plan ready; status:", await status());
await shot("content-1-plan-ready");
await page.getByLabel("Message the content agent").fill("make day 3 about pricing");
await page.keyboard.press("Enter");
await page.getByText("day 3 is now pricing").waitFor({ timeout: 30000 });
await shot("content-2-followup");

// Reload once the reply has finished. The stream replays only what the rows
// do not hold, so a finished run sends nothing at all; the page must still
// leave "Connecting…" (it once sat there for good, box locked).
await page.locator('[role="status"]', { hasText: "Ready" }).first().waitFor({ timeout: 15000 });
await page.waitForTimeout(500);  // the last frames are on the client, not still in the mock
await page.reload();
await page.locator('[role="status"]', { hasText: "Ready" }).first().waitFor({ timeout: 15000 });
if (await page.getByLabel("Message the content agent").isDisabled()) throw new Error("composer still locked after reload");
console.log("content: reload of an idle run is ready; status:", await status());
await shot("content-3-reload-idle");

// A picture dropped on the composer is a tile, and the message that carries
// it reaches the agent with the picture in it. Each layer had its own test
// while follow-up pictures were silently dropped for eleven weeks; this
// asserts on what was posted, not on what the page drew.
const composer = page.locator("[data-composer]").first();
const drop = await page.evaluateHandle(() => {
  const d = new DataTransfer();
  const png = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
  d.items.add(new File([png], "slide-3.png", { type: "image/png" }));
  return d;
});
await composer.dispatchEvent("dragenter", { dataTransfer: drop });
await composer.dispatchEvent("drop", { dataTransfer: drop });
await composer.locator('img[alt="slide-3.png"]').waitFor({ timeout: 5000 });
await page.getByLabel("Message the content agent").fill("does slide 3 fit?");
await Promise.all([
  page.waitForResponse((r) => r.url().endsWith("/messages") && r.request().method() === "POST"),
  page.keyboard.press("Enter"),
]);
const posted = await (await fetch(`${MOCK}/__mock/messages`)).json();
const last = posted.at(-1);
const blocks = Array.isArray(last?.content) ? last.content : [];
if (!blocks.some((b) => b.type === "image" && (b.source?.data || b.base64))) {
  throw new Error(`the dropped picture was not in the message: ${JSON.stringify(last).slice(0, 200)}`);
}
console.log("content: dropped picture posted with the message");
await shot("content-4-picture-sent");


// ---------------------------------------------------------------- audit
const auditId = randomUUID();
await page.evaluate((id) => {
  sessionStorage.setItem(`audit_session_${id}`, JSON.stringify({ url: "https://getduct.ai", project_id: "p1", report_mode: "template" }));
}, auditId);
await page.goto(`${APP}/audit/seo/${auditId}`);
await page.getByText("Your report is on the right").waitFor({ timeout: 30000 });
await page.waitForTimeout(600);
console.log("audit: report ready; status:", await status());
await shot("audit-1-ready");
await page.getByLabel("Message the audit agent").fill("why is the score 61?");
await page.keyboard.press("Enter");
await page.getByText("Try rephrasing").waitFor({ timeout: 30000 });
await shot("audit-2-turn-failed");
await page.getByLabel("Message the audit agent").fill("explain the title finding");
await page.keyboard.press("Enter");
await page.getByText("truncated in results").waitFor({ timeout: 30000 });
await shot("audit-3-recovered");

// ---------------------------------------------------------------- an app, with Duct beside it (#981)
// Post studio on its own page. The apps' routes are answered here, from the
// fixtures the previews draw (the mock has no apps unless it is started with
// a routes file); the chat's session is the mock's, playing this chat's
// recording (`insights@app-chat.json`).
const studio = SOLO_APPS.find((app) => app.shipped === "post-studio");
const studioRow = { ...SOLO_APP_ROWS[studio.artifact_id], project_id: "p1" };
const beside = { reads: 0, sessions: [], conversation: null, changed: false };
// Her own versions of the app (#982), as Duct would have stored them: one that
// renames a section, and one that builds and then throws as it is drawn.
const withFile = (id, name, change) => ({
  ...studioRow, id, meta: { ...studioRow.meta, app: { ...studioRow.meta.app, files: { ...studioRow.meta.app.files, [name]: change(studioRow.meta.app.files[name]) } } },
});
const hers = withFile("a9959000-0000-4000-8000-0000000000e1", "Lists.jsx", (source) => source.replace('title="Going out"', 'title="Scheduled"'));
const broken = withFile("a9959000-0000-4000-8000-0000000000e2", studioRow.meta.app.entry, (source) => `throw new Error(${JSON.stringify(PLANTED)});\n${source}`);
const versions = { [studioRow.id]: studioRow, [hers.id]: hers, [broken.id]: broken };
// What the list says of her version, and every answer she gave about it.
const own = { card: null, answers: [] };
const ownCard = (row, state, more = {}) => ({
  state, shown: state === "on" ? row.id : "", artifact_id: row.id, what: ["Going out is called Scheduled."], at: new Date().toISOString(),
  needs: [], refused: false, newer: false, broken: false, why: "", failed: [], ...more,
});
const listedApps = () => appsResponse({
  pinned: 3, members: 1,
  apps: SOLO_APPS.map((app) => (app.app_id !== studio.app_id ? app : {
    ...app, changed: own.card, artifact_id: own.card?.shown || studioRow.id,
  })),
});
await context.route(/^http:\/\/localhost:8002\/api\/(user\/(apps|artifacts)\b|agents\/insights\/sessions$|providers\/status$)/, (route) => {
  const request = route.request();
  const { pathname, searchParams } = new URL(request.url());
  if (request.method() === "OPTIONS") return route.fallback();
  const answer = (body) => route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });
  const called = (structuredContent) => answer({ content: [], structuredContent, isError: false });
  if (pathname === "/api/agents/insights/sessions") {
    const body = request.postDataJSON();
    if (body?.app_id === undefined) return route.fallback();
    beside.sessions.push(body);
    return route.fallback({ headers: { ...request.headers(), "x-duct-shot": "app-chat" } });
  }
  // One AI account connected: with none the chat says so and its box waits.
  if (pathname === "/api/providers/status") return answer({ providers: [{ id: "anthropic", label: "Anthropic", source: "user", reachable: true, stored: true, can: ["writing"] }] });
  if (pathname === "/api/user/apps") return answer(listedApps());
  if (pathname === `/api/user/apps/${studio.app_id}/chat`) return answer({ conversation_id: beside.conversation });
  if (pathname === `/api/user/apps/${studio.app_id}/version` && request.method() === "PUT") {
    const said = request.postDataJSON();
    own.answers.push(said);
    // As service/app_versions.py answers them: leaving a failed change only clears its line.
    if (said.action === "undo") own.card = own.card.broken ? { ...own.card, broken: false, why: "", failed: [] } : { ...own.card, state: "off", shown: "" };
    if (said.action === "broken") own.card = { ...own.card, state: "off", shown: "", broken: true, why: said.detail || "", failed: own.card.what };
    return answer({ app: listedApps().apps.find((app) => app.app_id === studio.app_id) });
  }
  if (Object.keys(versions).some((id) => pathname === `/api/user/apps/${id}/call`)) {
    if (request.postDataJSON()?.name !== "read_posts") return called({ recorded: true });
    beside.reads += 1;
    return called(beside.changed ? POST_STUDIO.changed : POST_STUDIO.waiting);
  }
  if (pathname === "/api/user/artifacts/resolve" && searchParams.get("ref") === studio.app_id) {
    const { structured_json: _run, ...head } = studioRow;
    return answer(head);
  }
  const stored = versions[pathname.replace("/api/user/artifacts/", "")];
  if (stored) return answer(stored);
  return route.fallback();
});
const inApp = page.frameLocator(`iframe[title="${studio.title}"]`);
const duct = page.getByLabel("Message Duct");
const until = async (what, holds) => {
  for (let i = 0; i < 100 && !(await holds()); i += 1) await page.waitForTimeout(100);
  if (!(await holds())) throw new Error(what);
};

await page.setViewportSize({ width: 1360, height: 860 });
await page.goto(`${APP}/apps/${studio.app_id}`);
await inApp.getByText("3 drafts waiting").waitFor({ timeout: 60000 });
if (await duct.count()) throw new Error("the chat was open before Ask Duct was pressed");

// Opening the chat runs nothing: no session, no model.
await page.getByRole("button", { name: "Ask Duct" }).click();
await page.getByText("Ask Duct about your posts").waitFor({ timeout: 15000 });
if (beside.sessions.length) throw new Error("opening the chat started a session");
console.log("app chat: open, nothing started");
await shot("app-chat-1-open");

// A request the app hands over is typed for her, never sent.
await inApp.getByRole("button", { name: /New post/ }).click();
await inApp.locator('[role="menuitem"]').filter({ hasText: "LinkedIn" }).first().click();
await until("the app's request was not typed into the chat", async () => (await duct.inputValue()) === "Draft a new LinkedIn post.");
if (beside.sessions.length) throw new Error("a request an app handed over sent itself");
console.log("app chat: the app's request is typed, not sent");
await shot("app-chat-2-typed");

// Her first message starts the conversation, told which app it sits beside.
const readsBefore = beside.reads;
await duct.fill("Make the top draft shorter");
const [created] = await Promise.all([
  page.waitForResponse((r) => r.url().endsWith("/api/agents/insights/sessions") && r.request().method() === "POST"),
  page.keyboard.press("Enter"),
]);
beside.conversation = (await created.json()).conversation_id;
beside.changed = true;
const [first] = beside.sessions;
if (first.app_id !== studio.app_id || first.screen !== "canvas" || first.prompt !== "Make the top draft shorter" || first.resume) {
  throw new Error(`the chat opened with the wrong body: ${JSON.stringify(first).slice(0, 200)}`);
}
// The draft Duct has open says so, in the app, while the turn runs.
await inApp.getByText("Duct is working on this draft.").waitFor({ timeout: 15000 });
await shot("app-chat-3-working");
await page.getByText("Cut it from 53 words to 38").waitFor({ timeout: 30000 });
// When the turn ends the app reads again by itself, once, and shows what changed.
await inApp.getByText("Changed by Duct, from your chat.").waitFor({ timeout: 15000 });
if (beside.reads !== readsBefore + 1) throw new Error(`the app read its posts ${beside.reads - readsBefore} times after the turn, expected 1`);
if (await inApp.getByText("Duct is working on this draft.").count()) throw new Error("the draft still says Duct is working on it");
console.log("app chat: answered, and the app read again by itself");
await shot("app-chat-4-changed");

// Opened again, the chat is still open on the same conversation, drawn from
// its stored rows, and reopening it asks the model nothing: no message, and
// no session but one that resumes that conversation without a prompt.
const sentBefore = (await (await fetch(`${MOCK}/__mock/messages`)).json()).length;
await Promise.all([
  page.waitForRequest((r) => r.url().endsWith(`/api/agents/insights/conversations/${beside.conversation}`)),
  page.reload(),
]);
await duct.waitFor({ timeout: 30000 });
await page.locator('[role="status"]', { hasText: "Ready" }).first().waitFor({ timeout: 15000 });
if (await page.getByText("Ask Duct about your posts").count()) throw new Error("the reopened chat started empty");
const reopened = beside.sessions.slice(1);
if (!reopened.every((body) => body.conversation_id === beside.conversation && body.resume && !body.prompt)) {
  throw new Error(`the reopened chat did not carry the conversation on: ${JSON.stringify(reopened).slice(0, 200)}`);
}
if ((await (await fetch(`${MOCK}/__mock/messages`)).json()).length !== sentBefore) throw new Error("reopening the chat sent a message");
console.log("app chat: reopened on the same conversation, nothing sent");
await shot("app-chat-5-reopened");

// ---------------------------------------------------------------- the app changed for her (#982)
// Her version takes the app's place, at the same address, with one line that says so and holds Undo.
const line = (words) => page.getByText(words);
own.card = ownCard(hers, "on");
await page.reload();
await inApp.getByRole("heading", { name: "Scheduled" }).waitFor({ timeout: 60000 });
await line("Changed when you asked").waitFor({ timeout: 15000 });
await line("Going out is called Scheduled.").waitFor();
console.log("app change: her version is in the app's place");
await shot("app-change-1-changed");

// Undo gives the app back as it was made, without leaving the page.
await page.getByRole("button", { name: "Undo the change" }).click();
await inApp.getByRole("heading", { name: "Going out" }).waitFor({ timeout: 30000 });
await line("is back to how Duct made it").waitFor({ timeout: 15000 });
if (JSON.stringify(own.answers) !== JSON.stringify([{ action: "undo", artifact_id: hers.id }])) {
  throw new Error(`Undo answered ${JSON.stringify(own.answers)}`);
}
console.log("app change: Undo gives the app back as it was made");
await shot("app-change-2-undone");

// A version that fails as drawn never stays in a working app's place: the app
// as made is put there, and once that one has drawn Duct is told which broke.
own.answers.length = 0;
own.card = ownCard(broken, "on");
await page.reload();
await inApp.getByText("3 drafts waiting").waitFor({ timeout: 60000 });
await line("Your change didn’t work, so Post studio is as it was.").waitFor({ timeout: 20000 });
const [told] = own.answers;
if (own.answers.length !== 1 || told.action !== "broken" || told.artifact_id !== broken.id || !String(told.detail).includes(PLANTED)) {
  throw new Error(`the page told Duct ${JSON.stringify(own.answers).slice(0, 300)}`);
}
console.log("app change: a version that throws is set aside, and the app as made is shown");
await shot("app-change-3-did-not-work");

// Asking Duct to fix it types her request, with what the page reported, and sends nothing.
const messagesBefore = (await (await fetch(`${MOCK}/__mock/messages`)).json()).length;
await page.getByRole("button", { name: "Ask Duct to fix it" }).click();
await until("the request to fix it was not typed into the chat", async () => {
  const typed = await duct.inputValue().catch(() => "");
  return typed.startsWith("The change you made to this page did not work when I opened it: Going out is called Scheduled.") && typed.includes(PLANTED) && typed.endsWith("Make that change again so it works.");
});
if ((await (await fetch(`${MOCK}/__mock/messages`)).json()).length !== messagesBefore) throw new Error("asking Duct to fix it sent a message");
// Leaving it says nothing more: no line, and not the line of a change she undid.
await page.getByRole("button", { name: "Leave it" }).click();
await until("the line about the failed change stayed", async () => (await line("Your change didn’t work").count()) === 0);
if (await line("is back to how").count()) throw new Error("leaving a failed change read as an Undo");
console.log("app change: fixing it is typed for her, and leaving it says nothing more");
await shot("app-change-4-typed");

// A version that arrives while she is on the page, as one Duct has just written
// does: the app has drawn here already, so the page is not what failed, and
// Duct is told at once, in time to say so in the same answer.
own.answers.length = 0;
own.card = ownCard(broken, "on");
const arrived = Date.now();
await page.evaluate(() => window.dispatchEvent(new CustomEvent("duct:apps-changed")));
await line("Your change didn’t work, so Post studio is as it was.").waitFor({ timeout: 20000 });
await inApp.getByText("3 drafts waiting").waitFor({ timeout: 30000 });
if (own.answers.length !== 1 || own.answers[0].action !== "broken" || own.answers[0].artifact_id !== broken.id) {
  throw new Error(`the page told Duct ${JSON.stringify(own.answers).slice(0, 300)}`);
}
console.log(`app change: a version that arrives and throws is set aside in ${Date.now() - arrived} ms`);
await shot("app-change-5-arrived");

} catch (err) {
  ok = false;
  console.log("FAILED:", String(err).split("\n")[0]);
  await shot("failure");
}

// A console error, a page error, or a 4xx/5xx from any call along the way is
// a real failure even when every `waitFor` above was satisfied — the flow can
// render the right text and still have thrown on the way there.
if (errors.length) {
  ok = false;
  console.log("console/page/http errors:", errors);
} else {
  console.log("console errors: none");
}

await browser.close();
process.exit(ok ? 0 : 1);
