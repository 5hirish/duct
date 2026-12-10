// The desktop window on recorded runs: what only the real app can get wrong.
// No model, no account, about half a minute. Run it after any change to the
// shell, and after a change to the chat that the browser tests pass.

import assert from "node:assert/strict";
import { after, before, describe } from "node:test";
import { check, decide, invoke, measureWork, moveDial, open, openApp, rested, say, words } from "./app.mjs";
import { fixtureApi } from "./backend.mjs";

let app = {};
let api;
const it = (name, body) => check(name, () => app, body);

before(async () => {
  api = await fixtureApi();
  app = await openApp();
});
after(async () => {
  await app.close?.();
  api?.stop();
});

describe("the shell", () => {
  it("answers the web app's questions", async () => {
    const { value, error } = await invoke(app.browser, "get_shell_info");
    assert.equal(error, undefined);
    assert.match(value.version, /^\d+\.\d+\.\d+$/);
    for (const flag of ["browserAuth", "browserConnectors", "chatgptAuth", "attachedFolders"]) {
      assert.equal(value.capabilities[flag], true, flag);
    }
    // The run's own API, not a frozen backend that happened to be on disk.
    assert.equal(value.capabilities.localSidecar, false);
  });

  it("keeps a key in the keychain and forgets it", async () => {
    const provider = "e2e-check";
    const ask = async (command, args) => {
      const { value, error } = await invoke(app.browser, command, { provider, ...args });
      assert.equal(error, undefined, command);
      return value;
    };
    await ask("set_provider_key", { key: "not-a-real-key" });
    assert.equal(await ask("get_provider_key"), "not-a-real-key");
    await ask("delete_provider_key");
    assert.equal(await ask("get_provider_key"), "");
  });

  it("stays on the app when a page points it elsewhere", async () => {
    const { browser } = app;
    const at = await browser.getUrl();
    await browser.execute(() => { location.href = "duct-e2e://nowhere"; });
    await browser.pause(500);
    assert.equal(await browser.getUrl(), at);
  });
});

describe("a card", () => {
  // The app's own cards on their preview page, where an answer goes nowhere:
  // what is proven is that the press the QA agent chose lands on its button.
  for (const [scene, kind, asks, choice, pressed] of [
    ["account-select", "account", "Which Google Analytics account should Duct use?", "Sictec — App 398110254",
      ["Sictec — App398110254", "Use this account →"]],
    ["connection-request", "connection", "Connect Search Console?", "Skip", ["Skip — carry on without it"]],
    ["tool-approval", "approval", "Run Create pages on Notion?", "Approve", ["Approve"]],
    ["tool-approval", "approval", "Run Create pages on Notion?", "Skip", ["Skip"]],
    ["change-set-card", "changes", "Cut spend on three converting-nothing search terms", "Approve", ["Approve 2 changes"]],
    ["change-set-card", "changes", "Cut spend on three converting-nothing search terms", "Reject", ["Reject"]],
  ]) {
    it(`takes the person's choice: ${kind}, ${choice}`, async () => {
      const { browser } = app;
      await open(browser, `/preview/frame?scene=${scene}`);
      await browser.execute(() => {
        window.__pressed = [];
        document.addEventListener("click", (e) => window.__pressed.push(e.target.closest("button")?.textContent), true);
      });
      await decide(browser, { kind, asks, choice });
      assert.deepEqual(await browser.execute(() => window.__pressed), pressed);
    });
  }
});

describe("the designer's ruler", () => {
  it("measures the report beside the chat, and the frames in it", async () => {
    const { browser } = app;
    await open(browser, "/preview/frame?scene=account-select");
    assert.equal(await measureWork(browser), null);
    await browser.execute(() => {
      const gauge = `<html style='color-scheme:light'><svg width=100 height=60><circle r=20 cx=50 cy=30 fill=none stroke=green></circle>`
        + `<text x=40 y=35 fill='#eee'>94</text></svg></html>`;
      document.documentElement.style.colorScheme = "dark";
      document.body.innerHTML = `<div style="display:flex;height:100vh;width:100vw;background:#111;color:#fff">
        <div data-composer style="width:50%"></div>
        <div style="width:50%;font-size:16px">
          <p>Easy to read</p><p style="color:#333">Lost</p><p style="color:#fff;opacity:.4;font-size:9px">Dimmed</p>
          <p style="background:linear-gradient(red,blue);color:red">Over a picture</p>
          <button style="width:12px;height:12px;padding:0;overflow:hidden">x</button>
          <iframe srcdoc="${gauge}" style="width:120px;height:80px;border:0"></iframe>
        </div></div>`;
    });
    const found = await measureWork(browser);
    assert.deepEqual(found.faint_text.map((t) => t.text).sort(), ["94", "Dimmed", "Lost"]);
    assert.ok(found.faint_text.every((t) => t.contrast < 4.5));
    assert.deepEqual(found.tiny_text, { Dimmed: 9 });
    assert.equal(found.small_targets.length, 1);
  });
});

describe("a chat", () => {
  const question = () => app.browser.$("aria/Signups");

  it("shows the agent's question", async () => {
    const { browser, project } = app;
    await open(browser, `/insights/session?q=${encodeURIComponent("why did CPA jump?")}&project=${project.id}`);
    await question().waitForDisplayed();
  });

  it("puts the question back after a reload", async () => {
    await open(app.browser);
    await question().waitForDisplayed();
  });

  it("carries on once it is answered", async () => {
    const { browser } = app;
    await question().click();
    await browser.$("aria/Continue").click();
    await words(browser, "I proposed two changes above").waitForDisplayed();
    await rested(browser);
  });

  for (const [label, tier] of [["Light", "light"], ["Heavy", "heavy"], ["Auto", ""]]) {
    it(`sends the dial with the message: ${label}`, async () => {
      const { browser } = app;
      const sent = (await api.messages()).length;
      await moveDial(browser, label);
      await say(browser, `on ${label}`);
      await browser.waitUntil(async () => (await api.messages()).length > sent);
      const message = (await api.messages()).at(-1);
      assert.equal(message.content, `on ${label}`);
      assert.equal(message.tier, tier);
      assert.equal(message.thinking, "balanced");
    });
  }

  it("sends a new thinking step the same way", async () => {
    const { browser } = app;
    const sent = (await api.messages()).length;
    await browser.execute(() => {
      const saved = JSON.parse(localStorage.duct_user_preferences || "{}");
      localStorage.duct_user_preferences = JSON.stringify({ ...saved, thinking: "deep" });
    });
    await say(browser, "think harder");
    await browser.waitUntil(async () => (await api.messages()).length > sent);
    assert.equal((await api.messages()).at(-1).thinking, "deep");
  });
});
