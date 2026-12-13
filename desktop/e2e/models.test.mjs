// Real models in the real window: does the dial change who answers, and does
// the new model know what the last one was told?
//
// One conversation per agent, moved from company to company. After each move
// three things have to agree: the model the dial promised, the model the
// provider billed, and an answer only someone who read the first message could
// give. The first turn calls a tool, so the thread carries one company's
// thinking and tool calls into the next company's request: that is what breaks.
//
// Costs real money on the keys in backend/.env.local and real messages on the
// ChatGPT plan signed in on this Mac. A company whose key is missing or
// refused is skipped, and the skip says which.

import assert from "node:assert/strict";
import { after, before, describe } from "node:test";
import { Key } from "webdriverio";
import { answerCard, check, invoke, moveDial, open, openApp, rested, saveModels, say } from "./app.mjs";
import { liveApi } from "./backend.mjs";

const ANSWER = { timeout: 60_000, interval: 300 };
// Something to remember that is no secret: asked for a "code word", a model has
// refused to say it.
const FACT = "Quillfeather";
// With a tool call, so the thread holds one. Insights opens on this; the other
// two open on a post and a site, and are told it once they are listening.
const TELL = `My dog is called ${FACT}. Change nothing. Call SearchMemory once for "pricing", then say in one short sentence whether you found anything.`;
const REMIND = "What is my dog called? Answer with the name and nothing else. Do not call any tools.";

const M = {
  luna: { company: "openai", id: "gpt-6-luna", name: "GPT-6 Luna" },
  flash: { company: "google_genai", id: "gemini-3.8-flash", name: "Gemini 3.8 Flash" },
  lite: { company: "google_genai", id: "gemini-3.5-flash-lite", name: "Gemini 3.5 Flash-Lite" },
  haiku: { company: "anthropic", id: "claude-haiku-5-5", name: "Claude Haiku 5.5" },
  deepseek: { company: "openrouter", id: "deepseek/deepseek-v4.1-flash", name: "DeepSeek V4.1 Flash" },
};

// Each walk starts on ChatGPT. The other two agents share the loop that makes
// the move, and differ in how they rebuild themselves, so they get the hard
// part: out to another company, back, and more thinking.
const SHORT = ["flash", "luna", "luna harder"];
const FULL = [...SHORT, "haiku", "luna", "deepseek", "flash", "lite", "luna"];

const AGENTS = {
  insights: {
    label: "insights",
    moves: FULL,
    start: (browser, project) =>
      open(browser, `/insights/session?project=${project.id}&q=${encodeURIComponent(TELL)}`),
  },
  // Opened on a post that is already there. A new one takes three minutes to
  // write, and a chat with no post is told to save one whatever it was asked.
  tiktok_studio: {
    label: "content",
    moves: SHORT,
    start: (browser, project) => open(browser, `/content/posts/${api.post(project.id)}`),
    first: TELL,
  },
  audit_seo: {
    label: "audit",
    moves: SHORT,
    async start(browser, project) {
      const id = await browser.execute((project) => {
        const id = crypto.randomUUID();
        sessionStorage.setItem(`audit_session_${id}`, JSON.stringify({
          url: "https://example.com", project_id: project, report_mode: "template",
        }));
        return id;
      }, project.id);
      await open(browser, `/audit/seo/${id}`);
    },
    first: TELL,
  },
};

const only = (process.env.AGENTS || "").split(",").filter(Boolean);
const refused = new Set();
let app = {};
let api;

before(async () => {
  api = await liveApi();
  app = await openApp();
  const { value: plan } = await invoke(app.browser, "chatgpt_status");
  const held = new Set(api.companies());
  if (plan?.connected) held.add("openai");
  for (const { company } of Object.values(M)) if (!held.has(company)) refused.add(company);
});
after(async () => {
  await app.close?.();
  if (!api) return;
  const keep = Boolean(process.env.KEEP);
  console.log(`Spent $${api.spent().toFixed(2)} on API keys.${keep ? ` Kept ${api.dir}` : ""}`);
  api.stop(keep);
});

/** Pick a model by name: put it behind a tier, then move the dial to it. */
async function moveTo(model, thinking) {
  const tier = { openai: "standard", google_genai: "light" }[model.company] || "heavy";
  const label = { heavy: "Heavy", standard: "Standard", light: "Light" }[tier];
  await saveModels(app.browser, { heavy: M.luna.id, standard: M.luna.id, light: M.flash.id, [tier]: model.id });
  await moveDial(app.browser, label, { names: model.name, thinking });
}

/** Run `act`, wait for the turn it starts, and say what came of it. */
async function turn(chat, act) {
  await rested(app.browser);
  const from = api.mark(chat);
  await act();
  let now;
  const answered = async () => {
    now = api.since(chat, from);
    return now.events.some((e) => e.kind === "failure")
      || (now.billed.length > 0 && now.events.some((e) => e.kind === "assistant") && !api.working(chat));
  };
  await app.browser.waitUntil(answered, { ...ANSWER, timeoutMsg: "no answer came" });
  return {
    ...now,
    said: now.events.filter((e) => e.kind === "assistant").map((e) => e.text).join(" "),
    failure: now.events.find((e) => e.kind === "failure"),
  };
}

for (const [agent, { label, moves, start, first }] of Object.entries(AGENTS)) {
  describe(label, { skip: only.length > 0 && !only.includes(label) }, () => {
    let chat;
    let on = M.luna;
    let effort = "balanced";
    const it = (name, body, timeout) => check(`${label}: ${name}`, () => app, body, timeout);

    it(`opens on ${M.luna.name}`, async (t) => {
      const { browser, project } = app;
      if (refused.has("openai")) return t.skip("no ChatGPT sign-in and no OpenAI key on this Mac");
      await saveModels(browser, { heavy: M.luna.id, standard: M.luna.id, light: M.flash.id });
      // The dials are one setting for every agent; each walk starts them afresh.
      await browser.execute(() => localStorage.removeItem("duct_user_preferences"));
      await start(browser, project);
      let found;
      await browser.waitUntil(async () => {
        found = api.chat(agent);
        return found && api.since(found, { seq: 0, use: 0 }).events.some((e) => ["assistant", "question"].includes(e.kind));
      }, { timeout: 180_000, interval: 500, timeoutMsg: "the first answer never came" });
      await rested(browser, 180_000);
      // Opened on a post, Content asks what to do with it.
      if (await answerCard(browser)) {
        await browser.pause(500);
        await rested(browser, 180_000);
      }
      if (first) await turn(found, () => say(browser, first));
      const { events } = api.since(found, { seq: 0, use: 0 });
      t.diagnostic(`${events.filter((e) => e.kind === "tool_use").length} tool calls in the thread`);
      chat = found;
    }, 240_000);

    for (const [i, move] of moves.entries()) {
      const [to, harder] = move.split(" ");
      const model = M[to];
      it(`${i + 1}. ${harder ? `${model.name} thinks harder` : `to ${model.name}`}`, async (t) => {
        if (!chat) return t.skip("the chat never opened");
        if (refused.has(model.company)) return t.skip(`no working ${model.company} key on this Mac`);
        if (model === on && !harder) return t.skip("already on it, because the step before was skipped");
        await moveTo(model, harder ? Key.ArrowRight : "");
        const began = Date.now();
        const { billed, events, said, failure } = await turn(chat, () => say(app.browser, REMIND));
        // The agent is done, so the window should be too: the stream once sat
        // on the end of an answer for 15 s in here.
        await rested(app.browser, 4_000);
        if (failure?.code === "auth") {
          refused.add(model.company);
          return t.skip(`${model.company} refused the key on this Mac`);
        }
        assert.equal(failure, undefined);
        const was = on;
        on = model;
        const context = events.find((e) => e.kind === "context");
        assert.equal(context?.model, model.id, "the run moved to another model");
        if (harder) assert.notEqual(context.thinking, effort, "the effort did not move");
        effort = context.thinking;
        for (const row of billed) assert(row.model.includes(model.id.split("/").at(-1)), `billed by ${row.model}`);
        assert.match(said, new RegExp(FACT, "i"), "the new model does not know the first message");
        const cost = billed.reduce((sum, row) => sum + (row.on_plan ? 0 : row.cost_micros || 0), 0) / 1e6;
        const paid = billed.some((row) => row.on_plan) ? "on the plan" : `$${cost.toFixed(3)}`;
        t.diagnostic(`from ${was.name}: ${((Date.now() - began) / 1000).toFixed(1)} s, ${paid}, thinking ${context.thinking}`);
      });
    }
  });
}
