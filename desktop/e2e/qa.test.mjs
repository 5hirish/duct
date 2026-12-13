// The QA agent in the real window: it types, answers the cards, looks at what
// was made, and its verdict is the test's.
//
//   SCENARIO=insights-fewer-visitors npm --prefix desktop run e2e:qa
//   SCREEN=canvas SCENARIO=insights-fewer-visitors ...   the same chat, begun on the canvas
//
// Minutes and real money (docs/engineering/qa-agent.md), so one scenario at a
// time and only when asked. `make qa` holds the same conversation without a
// window; this one also sees what the person sees.

import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before } from "node:test";
import { answerCard, attach, check, composer, decide, measureWork, open, openApp, rested, say, shootWork } from "./app.mjs";
import { liveApi, qaAgent } from "./backend.mjs";

const name = process.env.SCENARIO;
assert(name, "Name a scenario: SCENARIO=insights-fewer-visitors. `make qa` lists them.");
const scenario = qaAgent(["describe", name]);
const TURN = 600_000;
const shots = mkdtempSync(join(tmpdir(), "duct-qa-shots-"));
const notes = join(shots, "person.json");

let app = {};
let api;

before(async () => {
  const { website_url, industry, business_model, pitch, company_name, name: title, ...rest } = scenario.project;
  api = await liveApi({ world: scenario.world });
  app = await openApp({ name: title, company: { name: company_name, pitch, industry, business_model, website_url }, ...rest });
});
after(async () => {
  await app.close?.();
  api?.stop();
  rmSync(shots, { recursive: true, force: true });
});

assert(!scenario.otherProjects, `${name} needs projects this window has no way to fill in. Use make qa.`);
const files = scenario.files.length > 0;
assert(scenario.opening, `${name} begins with no words, which this window cannot do yet. Use make qa.`);
const canvas = (process.env.SCREEN || scenario.screen) === "canvas";
assert(!canvas || (scenario.agent === "insights" && !files), "The canvas begins an insights chat, and takes no files.");

// True when the person speaks only once the agent has shown its work.
const start = {
  insights: async (browser, project) => {
    if (canvas) {
      await open(browser, `/canvas?project=${project.id}`);
      const box = browser.$('textarea[aria-label="What should this session get done?"]');
      await box.waitForDisplayed();
      await box.setValue(scenario.opening);
      await browser.$("button=Start").click();
      return false;
    }
    const asked = files ? "" : `&q=${encodeURIComponent(scenario.opening)}`;
    await open(browser, `/insights/session?project=${project.id}${asked}`);
    return false;
  },
  content: async (browser, project) => {
    await open(browser, `/content/posts/${api.post(project.id, files ? "" : scenario.opening)}`);
    return !files;
  },
  audit: async (browser, project) => {
    const id = await browser.execute((project, url) => {
      const id = crypto.randomUUID();
      sessionStorage.setItem(`audit_session_${id}`, JSON.stringify({ url, project_id: project, report_mode: "template" }));
      return id;
    }, project.id, scenario.url);
    await open(browser, `/audit/seo/${id}`);
    return true;
  },
};

check(name, () => app, async (t) => {
  const { browser, project } = app;
  const waits = await start[scenario.agent](browser, project);
  if (files) {
    await composer(browser).waitForEnabled();
    await attach(browser, scenario.files);
    await say(browser, scenario.opening);
  }
  let chat;
  // It has answered when it says something, or stops behind a card.
  const answered = async (from) => (await api.paused(chat)).length > 0
    || api.since(chat, from).events.some((e) => ["assistant", "question", "failure"].includes(e.kind));
  await browser.waitUntil(async () => {
    chat = api.chat(scenario.agentType);
    return chat && answered({ seq: 0, use: 0 });
  }, { timeout: TURN, interval: 500, timeoutMsg: "the agent never answered" });
  await rested(browser, TURN);
  // Sent is not answered: the window looks idle until the reply begins.
  const turn = async (act) => {
    const from = api.mark(chat);
    await act();
    await browser.waitUntil(() => answered(from), { timeout: TURN, interval: 500, timeoutMsg: "the agent ignored the person" });
    await rested(browser, TURN);
  };
  // Content and the audit open on their work, and hear the person after.
  if (waits) await turn(() => say(browser, scenario.opening));

  for (let n = 0; n <= scenario.maxTurns; n += 1) {
    // The person decides by what is on the screen, and the designer sees it too.
    const window = join(shots, `turn-${n}.png`);
    await browser.pause(1_500);
    await browser.saveScreenshot(window);
    const last = n === scenario.maxTurns ? ["--last"] : [];
    const move = api.qa("next", name, chat, "--api", api.url, "--notes", notes, "--window", window, ...last);
    t.diagnostic(`thinks (${move.goal}): ${move.reaction}`);
    t.diagnostic(`${move.kind}: ${move.picks.map((p) => `${p.asks} ${p.choice}`).join(" / ") || move.text}`);
    if (move.kind === "stop") break;
    const act = async () => {
      if (move.kind === "say") return say(browser, move.text);
      const asked = move.picks.filter((p) => p.kind === "question");
      if (asked.length) await answerCard(browser, Object.fromEntries(asked.map((p) => [p.asks, p.choice])));
      for (const pick of move.picks.filter((p) => p.kind !== "question")) await decide(browser, pick);
    };
    // Duct takes a no to its changes in silence.
    if (move.picks.length && move.picks.every((p) => p.kind === "changes" && p.choice === "Reject")) {
      await act();
      await browser.$('//p[contains(., "You rejected this")]').waitForDisplayed();
    } else await turn(act);
  }
  // The last answer is still being typed out when the run is over.
  await browser.pause(3_000);
  const measured = await measureWork(browser);
  if (measured) {
    writeFileSync(join(shots, "measured.json"), JSON.stringify(measured));
    await shootWork(browser, shots);
  }
  const review = api.qa("review", chat, "--scenario", name, "--shots", shots, "--notes", notes, "--json");
  t.diagnostic(`review: ${review.page}`);
  assert.equal(review.verdict, "PASS", review.headline);
}, 30 * 60_000);
