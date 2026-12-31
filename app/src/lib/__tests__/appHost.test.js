import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { transform } from "sucrase";
import { accessOf, answered, ASK_MAX_CHARS, askDuctTool, asksFirst, CALL_LIMITS, capabilitiesOf, createAppCaller, createHostlessCaller, openDuctTool, OUTCOMES, pressInside, PUBLISHABLE, publishPostTool, REFUSAL, stopDuctTool, refusal, toolWords } from "../appHost.js";
import { checkBundle, validateManifest } from "../artifactFormat.js";
import { PostStatus } from "../contentEnums.js";
import { PLANS_HREF, postToChangeHref } from "../contentLinks.js";
import { designedArtifact } from "../designedReport.js";
import { appFolder, compileApp, documentFor, kitSources } from "../reactApp.js";
import { useAppAccess } from "../../components/artifacts/host/AppAccess.jsx";
import BUDGET from "../__fixtures__/budget-app.json";

const manifest = (tools, extra = {}) => ({ capabilities: { tools, ...extra } });
const answer = (structuredContent, isError = false) => ({ content: [], structuredContent, isError });

describe("what an app declares", () => {
  it("reads tools, entities and sources, dropping what is not a tool name", () => {
    const caps = capabilitiesOf(manifest(["storage", "fetch_data", "mcp/openseo/keyword_volume", "../etc", 7], { entities: ["campaign_performance"], sources: ["Google Ads"] }));
    expect(caps).toEqual({ tools: ["storage", "fetch_data", "mcp/openseo/keyword_volume"], entities: ["campaign_performance"], sources: ["Google Ads"], reasons: {} });
    expect(capabilitiesOf({})).toEqual({ tools: [], entities: [], sources: [], reasons: {} });
  });

  it("lists what it reads a row at a time, and what it changes apart", () => {
    const { reads, changes } = accessOf(manifest(["storage", "web_fetch", "web_search", "fetch_data", "propose_change", "mcp/openseo/get_keywords"], {
      sources: ["Google Ads"], reasons: { "mcp/openseo/get_keywords": " Shows how often a word is searched. ", web_search: "Finds rivals." },
    }));
    expect(reads).toEqual([
      { permission: "mcp/openseo/get_keywords", code: "mcp", server: "openseo", tool: "get_keywords", reason: "Shows how often a word is searched." },
      { permission: "data", code: "data", reason: "", sources: ["Google Ads"] },
      { permission: "web", code: "web", reason: "Finds rivals." },
    ]);
    expect(changes.map((row) => row.code)).toEqual(["changes", "storage"]);
    expect(accessOf({})).toEqual({ reads: [], changes: [] });
  });

  it("lists a request typed into Canvas with what the app does, and post ideas with what it reads", () => {
    const { reads, changes } = accessOf(manifest(["ask_duct", "post_ideas", "storage"], {
      reasons: { post_ideas: "Reads this week's work for something worth a post.", ask_duct: "Types a request into Canvas for you to send." },
    }));
    expect(reads).toEqual([{ permission: "data", code: "data", reason: "Reads this week's work for something worth a post.", sources: [] }]);
    // No switch for either: `changes` rows are the ones the Access list draws without one.
    expect(changes).toEqual([
      { permission: "ask", code: "ask", reason: "Types a request into Canvas for you to send." },
      { permission: "storage", code: "storage", reason: "" },
    ]);
  });

  it("lists a page it opens beside a request it types, and the plans it reads with the project", () => {
    const { reads, changes } = accessOf(manifest(["ask_duct", "open_duct", "read_plans"], { reasons: { open_duct: "Opens a post when you press.", read_plans: "Reads your plans." } }));
    expect(reads).toEqual([{ permission: "project", code: "project", reason: "Reads your plans." }]);
    expect(changes).toEqual([{ permission: "ask", code: "ask", reason: "" }, { permission: "open", code: "open", reason: "Opens a post when you press." }]);
  });

  it("lists the two answers an app can give at once by themselves, off until she says yes", () => {
    const { reads, changes } = accessOf(manifest(["ask_duct", "open_duct", "publish_post", "read_posts", "skip_draft", "take_back", "mcp/openseo/get_keywords"], { reasons: { skip_draft: "Skips a draft.", take_back: "Cancels a post." } }));
    expect(reads.map((row) => [row.permission, asksFirst(row)])).toEqual([["mcp/openseo/get_keywords", true], ["project", false]]);
    // The permission is what Duct names in `needs_consent`, not the tool's own name.
    expect(changes.map((row) => [row.permission, row.reason, asksFirst(row)])).toEqual([
      ["skip", "Skips a draft.", true], ["unschedule", "Cancels a post.", true], ["ask", "", false], ["open", "", false], ["publish", "", false],
    ]);
  });

  it("says a vendor's tool name in words", () => {
    expect(["get_keyword_metrics", "keyword_volume", "listSites", "search", "get-page.info"].map(toolWords)).toEqual(["keyword metrics", "keyword volume", "sites", "search", "page info"]);
  });
});

describe("the host's caller", () => {
  it("refuses a tool the manifest did not declare, before Duct is asked", async () => {
    const sent = [];
    const call = createAppCaller({ manifest: manifest(["storage"]), send: async (body) => sent.push(body) });
    const result = await call("tools/call", { name: "db", arguments: { sql: "select 1" } });
    expect(result.isError).toBe(true);
    expect(result.structuredContent.code).toBe("not_declared");
    expect(sent).toEqual([]);
  });

  it("forwards a declared call and hands back Duct's answer", async () => {
    const call = createAppCaller({ manifest: manifest(["storage"]), send: async ({ name, arguments: args }) => answer({ name, key: args.key, value: 3 }) });
    const result = await call("tools/call", { name: "storage", arguments: { op: "get", key: "k" } });
    expect(result).toEqual(answer({ name: "storage", key: "k", value: 3 }));
    expect(await call("tools/list", {})).toEqual({ tools: [{ name: "storage", inputSchema: { type: "object" } }] });
  });

  it("answers any other method as a JSON-RPC error", async () => {
    const call = createAppCaller({ manifest: manifest(["storage"]), send: async () => answer({}) });
    await expect(call("ui/message", {})).rejects.toMatchObject({ code: -32601 });
  });

  it("holds a frame to its rate, its calls in flight and its sizes", async () => {
    let clock = 0;
    const limits = { ...CALL_LIMITS, perWindow: 2, windowMs: 1000, maxResultChars: 50 };
    const call = createAppCaller({ manifest: manifest(["storage"]), send: async () => answer({ ok: 1 }), now: () => clock, limits });
    const args = { name: "storage", arguments: {} };
    expect((await call("tools/call", args)).isError).toBe(false);
    expect((await call("tools/call", args)).isError).toBe(false);
    expect((await call("tools/call", args)).structuredContent.code).toBe("rate_limited");
    clock = 2000;
    expect((await call("tools/call", { name: "storage", arguments: { v: "x".repeat(CALL_LIMITS.maxArgsChars) } })).structuredContent.code).toBe("too_large");
    const big = createAppCaller({ manifest: manifest(["storage"]), send: async () => answer({ v: "x".repeat(100) }), limits });
    expect((await big("tools/call", args)).structuredContent.code).toBe("too_large");

    let release;
    const slow = createAppCaller({ manifest: manifest(["storage"]), send: () => new Promise((r) => (release = r)), limits: { ...CALL_LIMITS, inFlight: 1 } });
    const first = slow("tools/call", args);
    expect((await slow("tools/call", args)).structuredContent.code).toBe("busy");
    release(answer({}));
    expect((await first).isError).toBe(false);
  });

  it("fails a call Duct does not answer in time, and a status as a code", async () => {
    const hung = createAppCaller({ manifest: manifest(["storage"]), send: () => new Promise(() => {}), limits: { ...CALL_LIMITS, timeoutMs: 5 } });
    expect((await hung("tools/call", { name: "storage" })).structuredContent.code).toBe("timeout");
    const gone = createAppCaller({ manifest: manifest(["storage"]), send: async () => Promise.reject(Object.assign(new Error("x"), { status: 404 })) });
    expect((await gone("tools/call", { name: "storage" })).structuredContent.code).toBe("not_found");
  });

  it("asks the person before a call to their own server, and sends it again on a yes", async () => {
    let granted = false;
    const asked = [];
    const send = async () => (granted ? answer({ volume: 1300 }) : answer({ code: "needs_consent", server: "openseo", error: "asks" }, true));
    const askConsent = async (server) => {
      asked.push(server);
      granted = true;
      return true;
    };
    const call = createAppCaller({ manifest: manifest(["mcp/openseo/keyword_volume"]), send, askConsent });
    expect(await call("tools/call", { name: "mcp/openseo/keyword_volume", arguments: {} })).toEqual(answer({ volume: 1300 }));
    expect(asked).toEqual(["mcp/openseo/keyword_volume"]);

    const no = createAppCaller({ manifest: manifest(["mcp/openseo/keyword_volume"]), send: async () => answer({ code: "needs_consent", server: "openseo" }, true), askConsent: async () => false });
    expect((await no("tools/call", { name: "mcp/openseo/keyword_volume" })).structuredContent.code).toBe("needs_consent");
  });
});

describe("a tool that is given longer", () => {
  it("gives a model, a scheduler and a person longer than the 30 seconds every other tool has", () => {
    expect(CALL_LIMITS.timeoutMs).toBe(30_000);
    expect(CALL_LIMITS.timeoutMsByTool).toEqual({ post_ideas: 90_000, take_back: 60_000, publish_post: 280_000 });
    // The host must answer before the app's own side stops waiting, or its refusal is never read.
    const [, kit] = readFileSync(new URL("../../frame-kit/host.js", import.meta.url), "utf8").match(/const TIMEOUT_MS = (\d+)/) || [];
    for (const within of Object.values(CALL_LIMITS.timeoutMsByTool)) expect(within).toBeLessThan(Number(kit));
  });

  it("holds each call to its own tool's limit", async () => {
    // The clock is scaled down: 5 ms for any tool, 60 for the slow one, and an answer after 25.
    const limits = { ...CALL_LIMITS, timeoutMs: 5, timeoutMsByTool: { post_ideas: 60 } };
    const send = ({ name }) => new Promise((resolve) => setTimeout(() => resolve(answer({ name })), 25));
    const call = createAppCaller({ manifest: manifest(["post_ideas", "storage"]), send, limits });
    const [slow, quick] = await Promise.all([call("tools/call", { name: "post_ideas" }), call("tools/call", { name: "storage" })]);
    expect(slow).toEqual(answer({ name: "post_ideas" }));
    expect(quick.structuredContent.code).toBe("timeout");
  });
});

describe("a tool that changes a post", () => {
  const pressed = () => ({ isActive: true });
  const WRITES = [["skip_draft", "skip"], ["take_back", "unschedule"]];
  /** Duct as it answers a write: a stored yes first, by permission. */
  const duct = () => {
    const granted = new Set();
    const sent = [];
    const permissionOf = Object.fromEntries(WRITES);
    const send = async (body) => {
      sent.push(body);
      const permission = permissionOf[body.name];
      return granted.has(permission) ? answer({ state: "done" }) : answer({ code: "needs_consent", error: "This app asks.", permission }, true);
    };
    return { granted, sent, send };
  };

  it.each(WRITES)("%s is never forwarded unless the person has just pressed something", async (name) => {
    const { sent, send, granted } = duct();
    granted.add("skip").add("unschedule");
    const asked = [];
    const call = createAppCaller({ manifest: manifest([name]), send, askConsent: async (p) => { asked.push(p); return true; }, activation: () => ({ isActive: false }) });
    const result = await call("tools/call", { name, arguments: { post: "p" } });
    expect(result.structuredContent.code).toBe(REFUSAL.needsClick);
    expect([sent, asked]).toEqual([[], []]);
  });

  it.each(WRITES)("%s asks for the permission Duct names, and goes again on a yes", async (name, permission) => {
    const { sent, send, granted } = duct();
    const asked = [];
    // By the time she has read the question the browser has forgotten the press that raised it.
    let active = true;
    const askConsent = async (one) => {
      asked.push(one);
      active = false;
      granted.add(one);
      return true;
    };
    const call = createAppCaller({ manifest: manifest([name]), send, askConsent, activation: () => ({ isActive: active }) });
    expect(await call("tools/call", { name, arguments: { post: "p" } })).toEqual(answer({ state: "done" }));
    expect(asked).toEqual([permission]);
    expect(sent).toHaveLength(2);
  });

  it.each(WRITES)("%s goes no further on a no", async (name) => {
    const { sent, send } = duct();
    const call = createAppCaller({ manifest: manifest([name]), send, askConsent: async () => false, activation: pressed });
    expect((await call("tools/call", { name, arguments: { post: "p" } })).structuredContent.code).toBe("needs_consent");
    expect(sent).toHaveLength(1);
  });

  it("waits for the one before it, so one Allow lets one change through", async () => {
    const { sent, send, granted } = duct();
    let allow;
    const askConsent = (one) => new Promise((resolve) => { allow = () => { granted.add(one); resolve(true); }; });
    const call = createAppCaller({ manifest: manifest(["skip_draft", "take_back"]), send, askConsent, activation: pressed });
    const first = call("tools/call", { name: "skip_draft", arguments: { post: "a" } });
    await vi.waitFor(() => expect(allow).toBeTypeOf("function"));
    // The same press is still good in the browser, and the app tries to ride it.
    const rider = await call("tools/call", { name: "skip_draft", arguments: { post: "b" } });
    const other = await call("tools/call", { name: "take_back", arguments: { post: "c" } });
    expect([rider.structuredContent.code, other.structuredContent.code]).toEqual([REFUSAL.busy, REFUSAL.busy]);
    allow();
    expect(await first).toEqual(answer({ state: "done" }));
    expect(sent.map((body) => body.arguments.post)).toEqual(["a", "a"]);
  });

  it("is two at most in the seconds a browser keeps one press", async () => {
    const { sent, send, granted } = duct();
    granted.add("skip");
    let at = 0;
    const call = createAppCaller({ manifest: manifest(["skip_draft"]), send, activation: pressed, now: () => at });
    const skip = (post) => call("tools/call", { name: "skip_draft", arguments: { post } });
    expect((await skip("a")).isError).toBe(false);
    expect((await skip("b")).isError).toBe(false);
    expect((await skip("c")).structuredContent.code).toBe("rate_limited");
    at = CALL_LIMITS.writeWindowMs;
    expect((await skip("d")).isError).toBe(false);
    expect(sent.map((body) => body.arguments.post)).toEqual(["a", "b", "d"]);
  });

  it("is the only kind held to a press here: a reading on opening the app is not", async () => {
    const call = createAppCaller({ manifest: manifest(["read_posts"]), send: async () => answer({ status: "posts" }), activation: () => ({ isActive: false }) });
    expect((await call("tools/call", { name: "read_posts", arguments: {} })).isError).toBe(false);
  });
});

describe("a press, counted for an app", () => {
  const frame = { tagName: "IFRAME" };
  const holder = (...inside) => () => ({ contains: (element) => inside.includes(element) });
  const withFocusOn = (element, run) => {
    vi.stubGlobal("document", { activeElement: element });
    try { return run(); } finally { vi.unstubAllGlobals(); }
  };
  const pressed = () => ({ isActive: true });

  it("counts while the app's frame is where the person last was", () => {
    expect(withFocusOn(frame, () => pressInside(holder(frame), pressed)().isActive)).toBe(true);
  });

  it("does not count a press on the page around the app, or in another app's frame", () => {
    const button = { tagName: "BUTTON" };
    expect(withFocusOn(button, () => pressInside(holder(frame, button), pressed)().isActive)).toBe(false);
    expect(withFocusOn({ tagName: "IFRAME" }, () => pressInside(holder(frame), pressed)().isActive)).toBe(false);
    expect(withFocusOn(frame, () => pressInside(() => null, pressed)().isActive)).toBe(false);
  });

  it("does not count where nobody pressed, and holds no browser to a record it does not keep", () => {
    expect(withFocusOn(frame, () => pressInside(holder(frame), () => ({ isActive: false }))().isActive)).toBe(false);
    expect(pressInside(holder(frame), () => undefined)()).toBeUndefined();
  });
});

describe("a tool the host runs itself", () => {
  it("is answered here, and Duct is told only that it ran", async () => {
    const sent = [];
    const got = [];
    const call = createAppCaller({
      manifest: manifest(["ask_duct", "storage"]),
      send: async (body) => {
        sent.push(body);
        return answer({});
      },
      local: { ask_duct: async (args) => { got.push(args); return answered({ opened: true }); } },
    });
    expect(await call("tools/call", { name: "ask_duct", arguments: { text: "Draft this" } })).toEqual(answer({ opened: true }));
    await call("tools/call", { name: "storage", arguments: { op: "get", key: "k" } });
    expect(got).toEqual([{ text: "Draft this" }]);
    // Duct is told the tool ran, by name: none of what the app handed over.
    expect(sent).toEqual([{ name: "ask_duct", arguments: {} }, { name: "storage", arguments: { op: "get", key: "k" } }]);
  });

  it("tells Duct only about one that ran, and the app's answer never waits on the telling", async () => {
    const sent = [];
    const refusing = createAppCaller({
      manifest: manifest(["ask_duct"]),
      send: async (body) => { sent.push(body.name); return answer({}); },
      local: { ask_duct: async () => refusal("needs_click", "Ask when the person presses a button.") },
    });
    expect((await refusing("tools/call", { name: "ask_duct", arguments: { text: "x" } })).structuredContent.code).toBe("needs_click");
    await Promise.resolve();
    expect(sent).toEqual([]);

    const deaf = createAppCaller({
      manifest: manifest(["ask_duct"]),
      send: () => Promise.reject(Object.assign(new Error("offline"), { status: 503 })),
      local: { ask_duct: async () => answered({ opened: true }) },
    });
    expect(await deaf("tools/call", { name: "ask_duct", arguments: { text: "x" } })).toEqual(answer({ opened: true }));
  });

  it("is still held to the declaration, the rate and the clock", async () => {
    const ran = [];
    const local = { ask_duct: async () => { ran.push(1); return answered({ opened: true }); } };
    const undeclared = createAppCaller({ manifest: manifest(["storage"]), send: async () => answer({}), local });
    expect((await undeclared("tools/call", { name: "ask_duct", arguments: { text: "x" } })).structuredContent.code).toBe("not_declared");
    expect(ran).toEqual([]);

    const limited = createAppCaller({ manifest: manifest(["ask_duct"]), send: async () => answer({}), local, limits: { ...CALL_LIMITS, perWindow: 1 } });
    expect((await limited("tools/call", { name: "ask_duct", arguments: { text: "x" } })).isError).toBe(false);
    expect((await limited("tools/call", { name: "ask_duct", arguments: { text: "x" } })).structuredContent.code).toBe("rate_limited");

    const hung = createAppCaller({ manifest: manifest(["ask_duct"]), send: async () => answer({}), local: { ask_duct: () => new Promise(() => {}) }, limits: { ...CALL_LIMITS, timeoutMs: 5 } });
    expect((await hung("tools/call", { name: "ask_duct", arguments: { text: "x" } })).structuredContent.code).toBe("timeout");
  });

  it("fails the call, not the frame, when the handler throws", async () => {
    const call = createAppCaller({ manifest: manifest(["ask_duct"]), send: async () => answer({}), local: { ask_duct: () => { throw new Error("no router"); } } });
    expect((await call("tools/call", { name: "ask_duct", arguments: { text: "x" } })).structuredContent.code).toBe("failed");
  });

  it("sends Duct a tool whose name every object carries, and never takes it for a handler", async () => {
    // `constructor` is a legal tool name; `local.constructor` is Object itself.
    const sent = [];
    const call = createAppCaller({ manifest: manifest(["constructor"]), send: async (body) => { sent.push(body.name); return answer({}); }, local: {} });
    expect((await call("tools/call", { name: "constructor" })).isError).toBe(false);
    expect(sent).toEqual(["constructor"]);
  });
});

describe("ask_duct, as the browser host answers it", () => {
  const pressed = () => ({ isActive: true });

  it("opens Canvas with the request and says so", async () => {
    const opened = [];
    const ask = askDuctTool({ open: (text) => opened.push(text), activation: pressed });
    expect(await ask({ text: "  Draft a LinkedIn post about the late-invoice guide.  " })).toEqual(answered({ opened: true }));
    expect(opened).toEqual(["Draft a LinkedIn post about the late-invoice guide."]);
  });

  it("refuses an empty request, one that is not words, and one too long to type", async () => {
    const opened = [];
    const ask = askDuctTool({ open: (text) => opened.push(text), activation: pressed });
    for (const args of [{}, { text: "" }, { text: "   " }, { text: 7 }, { text: "x".repeat(ASK_MAX_CHARS + 1) }]) {
      const result = await ask(args);
      expect(result.isError).toBe(true);
      expect(result.structuredContent.code).toBe(REFUSAL.badArguments);
    }
    expect((await ask({ text: "x".repeat(ASK_MAX_CHARS) })).isError).toBe(false);
    expect(opened).toHaveLength(1);
  });

  it("refuses when the person has not just pressed something", async () => {
    const opened = [];
    const ask = askDuctTool({ open: (text) => opened.push(text), activation: () => ({ isActive: false }) });
    const result = await ask({ text: "Draft this" });
    expect(result.structuredContent.code).toBe(REFUSAL.needsClick);
    expect(opened).toEqual([]);
  });

  it("is not held to a press in a browser that cannot say whether there was one", async () => {
    const opened = [];
    const ask = askDuctTool({ open: (text) => opened.push(text), activation: () => undefined });
    expect((await ask({ text: "Draft this" })).isError).toBe(false);
    expect(opened).toEqual(["Draft this"]);
  });

  it("checks the request before the press, so an app learns what was wrong with it", async () => {
    const ask = askDuctTool({ open: () => {}, activation: () => ({ isActive: false }) });
    expect((await ask({ text: "" })).structuredContent.code).toBe(REFUSAL.badArguments);
  });
});

describe("stop_duct, as the browser host answers it", () => {
  it("stops the chat beside the app on a press, and says whether anything was running", async () => {
    let running = true;
    const stop = stopDuctTool({ stop: async () => { const was = running; running = false; return was; }, activation: () => ({ isActive: true }) });
    expect(await stop()).toEqual(answered({ stopped: true }));
    expect(await stop()).toEqual(answered({ stopped: false }));
  });

  it("stops nothing where there is no chat, or with no press", async () => {
    expect(await stopDuctTool({ stop: null, activation: () => ({ isActive: true }) })()).toEqual(answered({ stopped: false }));
    let stopped = 0;
    const unpressed = stopDuctTool({ stop: () => { stopped += 1; return true; }, activation: () => ({ isActive: false }) });
    expect((await unpressed()).structuredContent.code).toBe(REFUSAL.needsClick);
    expect(stopped).toBe(0);
  });
});

describe("open_duct, as the browser host answers it", () => {
  const pressed = () => ({ isActive: true });
  const post = "0d9c1a52-7be4-4c7e-9a51-3f1e2b7c8d90";
  const tool = (activation = pressed) => {
    const opened = [];
    return { opened, run: openDuctTool({ open: (href) => opened.push(href), activation }) };
  };

  it("opens a post, or the plan board on From your work, at an address the host writes", async () => {
    const { opened, run } = tool();
    expect(await run({ kind: "post", post })).toEqual(answered({ opened: true }));
    expect(await run({ kind: "plan_from_work" })).toEqual(answered({ opened: true }));
    expect(opened).toEqual([`/content/posts/${post}`, "/content?tab=plans&from=work"]);
  });

  it("opens a post on Canvas to be changed, and Planner where the project has it", async () => {
    const opened = [];
    const app_id = "0d9c1a52-7be4-4c7e-9a51-3f1e2b7c8d91";
    const open = (href) => opened.push(href);
    const listed = openDuctTool({ open, activation: pressed, listApps: async () => ({ apps: [{ app_id, shipped: "planner", source: "duct" }] }) });
    expect(await listed({ kind: "post_to_change", post })).toEqual(answered({ opened: true }));
    await listed({ kind: "planner" });
    // No such app, or a list that could not be read: the plans are where they always were.
    await openDuctTool({ open, activation: pressed, listApps: async () => ({ apps: [] }) })({ kind: "planner" });
    await openDuctTool({ open, activation: pressed, listApps: async () => { throw new Error("offline"); } })({ kind: "planner" });
    expect(opened).toEqual([postToChangeHref(post), `/apps/${app_id}`, PLANS_HREF, PLANS_HREF]);
    expect(postToChangeHref(post)).toContain(post);
    for (const bad of ["", "../x", `${post}/../../execute`]) expect((await listed({ kind: "post_to_change", post: bad })).structuredContent.code).toBe(REFUSAL.badArguments);
    expect(opened).toHaveLength(4);
  });

  it("holds Planner to the press it was asked with, not to one the list outlived", async () => {
    let active = true;
    const opened = [];
    const run = openDuctTool({ open: (href) => opened.push(href), activation: () => ({ isActive: active }), listApps: async () => { active = false; return { apps: [] }; } });
    expect((await run({ kind: "planner" })).isError).toBe(false);
    expect((await run({ kind: "planner" })).structuredContent.code).toBe(REFUSAL.needsClick);
    expect(opened).toEqual([PLANS_HREF]);
  });

  it("refuses any other kind, the names every object has included", async () => {
    const { opened, run } = tool();
    for (const args of [undefined, null, {}, { kind: "" }, { kind: "settings" }, { kind: "/execute" }, { kind: "constructor" }, { kind: "__proto__" }, { kind: ["post"], post }]) {
      expect((await run(args)).structuredContent.code).toBe(REFUSAL.badArguments);
    }
    expect(opened).toEqual([]);
  });

  it("refuses a post reference that is not one, whole", async () => {
    const { opened, run } = tool();
    for (const bad of [undefined, null, 7, "", "new", [post], `${post}/../../execute`, `../${post}`, `${post}?revise=1`, `${post}#x`, `${post}\n`, ` ${post}`, post.toUpperCase(), "https://evil.example"]) {
      expect((await run({ kind: "post", post: bad })).structuredContent.code).toBe(REFUSAL.badArguments);
    }
    expect(opened).toEqual([]);
  });

  it("never reads an address the app supplies", async () => {
    const { opened, run } = tool();
    const extra = { href: "https://evil.example", url: "//evil.example", path: "/execute", tab: "drafts", to: "/x" };
    await run({ kind: "plan_from_work", post: "../x", ...extra });
    await run({ kind: "post", post, ...extra });
    expect(opened).toEqual(["/content?tab=plans&from=work", `/content/posts/${post}`]);
  });

  it("refuses when the person has not just pressed something, after checking what was asked", async () => {
    const { opened, run } = tool(() => ({ isActive: false }));
    expect((await run({ kind: "post", post })).structuredContent.code).toBe(REFUSAL.needsClick);
    expect((await run({ kind: "post", post: "x" })).structuredContent.code).toBe(REFUSAL.badArguments);
    expect(opened).toEqual([]);
    const silent = tool(() => undefined);
    expect((await silent.run({ kind: "plan_from_work" })).isError).toBe(false);
  });

  it("tells Duct the kind of page and never which post, and nothing after a refusal", async () => {
    const sent = [];
    const { run } = tool();
    const call = createAppCaller({ manifest: manifest(["open_duct"]), send: async (body) => { sent.push(body); return answer({ recorded: true }); }, local: { open_duct: run } });
    await call("tools/call", { name: "open_duct", arguments: { kind: "post", post, note: "x" } });
    await call("tools/call", { name: "open_duct", arguments: { kind: "plan_from_work" } });
    await call("tools/call", { name: "open_duct", arguments: { kind: "elsewhere" } });
    await Promise.resolve();
    expect(sent).toEqual([{ name: "open_duct", arguments: { kind: "post" } }, { name: "open_duct", arguments: { kind: "plan_from_work" } }]);
  });
});

describe("publish_post, as the browser host answers it", () => {
  const reference = "0d9c1a52-7be4-4c7e-9a51-3f1e2b7c8d90";
  const draft = { id: reference, project_id: "solo", status: "draft", platforms: ["instagram", "tiktok"], topic: "A post" };
  const slot = { at: "2027-01-13T09:00:00+00:00", reason: "history", samples: 9 };
  const host = ({ post = draft, closes = null, active = true, ...over } = {}) => {
    const openDialog = vi.fn(async () => closes);
    const loadPost = vi.fn(async () => post);
    const loadSlot = vi.fn(async () => slot);
    return { openDialog, loadPost, loadSlot, run: publishPostTool({ projectId: "solo", loadPost, loadSlot, openDialog, activation: () => ({ isActive: active }), ...over }) };
  };

  it("opens Duct's dialog on the post and the hour the drafts queue would, and says how it closed", async () => {
    const { run, openDialog, loadSlot } = host({ closes: { ...draft, status: "scheduled" } });
    expect(await run({ post: reference })).toEqual(answered({ outcome: "scheduled" }));
    expect(openDialog).toHaveBeenCalledWith({ post: draft, slot });
    expect(loadSlot).toHaveBeenCalledWith("solo", "instagram");
    expect(await host({ closes: { ...draft, status: "posted" } }).run({ post: reference })).toEqual(answered({ outcome: "posted" }));
  });

  it("says nothing happened when she closes it, and for any status it has no word for", async () => {
    for (const closes of [null, {}, { status: "draft" }, { status: "failed" }, { status: "constructor" }, { status: null }]) {
      expect(await host({ closes }).run({ post: reference })).toEqual(answered({ outcome: "nothing" }));
    }
  });

  it("opens only on a press, and once at a time", async () => {
    const cold = host({ active: false });
    expect((await cold.run({ post: reference })).structuredContent.code).toBe(REFUSAL.needsClick);
    expect([cold.loadPost.mock.calls, cold.openDialog.mock.calls]).toEqual([[], []]);
    let close;
    const { run } = host({ openDialog: () => new Promise((resolve) => { close = resolve; }) });
    const first = run({ post: reference });
    expect((await run({ post: reference })).structuredContent.code).toBe(REFUSAL.busy);
    await vi.waitFor(() => close(null));
    expect((await first).structuredContent).toEqual({ outcome: "nothing" });
  });

  it("refuses a post that is gone, of another project, or already answered, with no dialog", async () => {
    for (const [post, code] of [[null, "not_found"], [{ ...draft, project_id: "other" }, "not_found"], [{ ...draft, status: "scheduled" }, "not_waiting"], [{ ...draft, status: "discarded" }, "not_waiting"]]) {
      const { run, openDialog } = host({ post });
      expect((await run({ post: reference })).structuredContent.code).toBe(code);
      expect(openDialog).not.toHaveBeenCalled();
    }
    // An app whose own project is not known opens nobody's post.
    expect((await host({ projectId: "" }).run({ post: reference })).structuredContent.code).toBe("not_found");
    for (const bad of [undefined, "", `${reference}?x=1`, [reference], "../x"]) expect((await host().run({ post: bad })).structuredContent.code).toBe(REFUSAL.badArguments);
    // One the scheduler refused can be sent again; without a suggestion the dialog still opens.
    const again = host({ post: { ...draft, status: "failed" }, loadSlot: async () => { throw new Error("no slot"); } });
    expect((await again.run({ post: reference })).isError).toBe(false);
    expect(again.openDialog).toHaveBeenCalledWith({ post: { ...draft, status: "failed" }, slot: null });
  });

  it("spells a post's statuses as Duct does", () => {
    // appHost.js writes them out: it is imported where the app's build is not.
    expect(PUBLISHABLE).toEqual([PostStatus.DRAFT, PostStatus.FAILED]);
    expect(Object.keys(OUTCOMES)).toEqual([PostStatus.SCHEDULED, PostStatus.POSTED]);
  });

  // What an app's frame has is the messages it may send. None of them says yes.
  it("lets the app's frame reach nothing of the dialog but which post it opens on", async () => {
    let close;
    const openDialog = vi.fn(() => new Promise((resolve) => { close = resolve; }));
    const { run } = host({ openDialog });
    const sent = [];
    const call = createAppCaller({ manifest: manifest(["publish_post"]), send: async (body) => { sent.push(body); return answer({}); }, local: { publish_post: run }, activation: () => ({ isActive: true }) });
    let done = false;
    const answering = call("tools/call", { name: "publish_post", arguments: { post: reference, slot: { at: "now" }, accounts: [1], scheduled_at: "2027-01-01", caption: "Mine", confirm: true, onPublished: "x" } }).then((result) => { done = true; return result; });
    await vi.waitFor(() => expect(openDialog).toHaveBeenCalledTimes(1));
    // Nothing the app added came with it.
    expect(openDialog).toHaveBeenCalledWith({ post: draft, slot });
    // With the dialog up, every message a frame could try is refused or changes nothing.
    for (const method of ["ui/dialog", "ui/message", "dialog/confirm", "tools/confirm"]) await expect(call(method, { post: reference })).rejects.toMatchObject({ code: -32601 });
    for (const name of ["publish", "confirm_publish", "close_dialog"]) expect((await call("tools/call", { name, arguments: {} })).structuredContent.code).toBe("not_declared");
    expect((await call("tools/call", { name: "publish_post", arguments: { post: reference, confirm: true } })).structuredContent.code).toBe(REFUSAL.busy);
    expect([done, sent]).toEqual([false, []]);
    close(null);
    expect(await answering).toEqual(answered({ outcome: "nothing" }));
    await Promise.resolve();
    // Duct hears that the dialog was opened, and not on which post.
    expect(sent).toEqual([{ name: "publish_post", arguments: {} }]);
  });

  it("draws the dialog beside the app's frame, whose sandbox gives it no way into the page", () => {
    const source = (path) => readFileSync(new URL(`../../components/artifacts/host/${path}`, import.meta.url), "utf8");
    const view = source("AppView.jsx");
    // After the element that holds the frame has closed, and handed to nothing inside it.
    expect(view).toMatch(/<PageView [^>]*\/>\n\s*\{dialog\}/);
    expect(view.match(/<PublishModal/g)).toHaveLength(1);
    // No same-origin, no pop-ups, no top navigation; the served variant is another origin's.
    expect([...source("OwnBlock.jsx").matchAll(/sandbox: "([^"]+)"/g)].map((m) => m[1])).toEqual(["allow-scripts allow-same-origin", "allow-scripts"]);
    expect(source("OwnBlock.jsx")).toContain("src: activeProxy.url");
  });
});

describe("the question only the page can ask", () => {
  // The hook as the page draws it, run once: what it answers for a permission it has a row for, and for one it has not.
  const accessFor = (tools) => {
    let access = null;
    const Probe = () => { access = useAppAccess({ manifest: manifest(tools), rowId: "" }, {}); return null; };
    renderToStaticMarkup(createElement(Probe));
    return access;
  };
  const settled = (promise) => Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve("waiting"), 5))]);

  it("finds the row Duct's permission names, for each of the two answers and for her own tools", async () => {
    const { askConsent } = accessFor(["read_posts", "skip_draft", "take_back", "mcp/openseo/get_keywords"]);
    for (const permission of ["skip", "unschedule", "mcp/openseo/get_keywords"]) expect(await settled(askConsent(permission))).toBe("waiting");
  });

  it("answers no at once for a permission with no row, so no call waits on a card nobody sees", async () => {
    const { askConsent } = accessFor(["read_posts", "skip_draft", "publish_post"]);
    for (const permission of ["unschedule", "skip_draft", "publish", "constructor", undefined]) expect(await settled(askConsent(permission))).toBe(false);
  });
});

describe("an app drawn with no host", () => {
  it("is refused every call with no_host, as a normal refusal, and can list its tools", async () => {
    const call = createHostlessCaller({ manifest: manifest(["ask_duct", "post_ideas", "storage"]) });
    for (const name of ["post_ideas", "storage", "ask_duct", "not_a_tool"]) {
      const result = await call("tools/call", { name, arguments: {} });
      expect(result.isError).toBe(true);
      expect(result.structuredContent.code).toBe(REFUSAL.noHost);
      expect(result.content[0].text).toBe(result.structuredContent.error);
    }
    expect(await call("tools/list", {})).toEqual({ tools: ["ask_duct", "post_ideas", "storage"].map((name) => ({ name, inputSchema: { type: "object" } })) });
  });

  it("answers no other method, as the hosted caller does not", async () => {
    const call = createHostlessCaller({ manifest: manifest(["storage"]) });
    await expect(call("ui/message", {})).rejects.toMatchObject({ code: -32601 });
  });

  it("gives the code the kit gives a page drawn alone, which useStored already treats as no error", () => {
    // frame-kit/host.js: `request` rejects with "no_host" when the page has no parent.
    expect(REFUSAL.noHost).toBe("no_host");
  });
});

describe("the budget planner fixture", () => {
  it("is a valid app whose manifest declares what it calls, and builds", () => {
    const artifact = designedArtifact(BUDGET.row);
    expect(artifact.broken).toBe("");
    expect(artifact.rowId).toBe(BUDGET.row.id);
    expect(validateManifest(artifact.manifest)).toEqual([]);
    expect(capabilitiesOf(artifact.manifest).tools).toEqual(["fetch_data", "storage"]);
    const { modules, problems } = compileApp(artifact.app, transform);
    expect(problems).toEqual([]);
    const page = documentFor({ modules, entry: artifact.app.entry, kit: { origin: "https://getduct.ai" }, title: artifact.manifest.title });
    expect(page).toContain('msg.method === "ping"');
    expect(checkBundle(artifact.manifest, appFolder({ manifest: artifact.manifest, app: artifact.app, schema: artifact.schema, page }), { allow: kitSources("https://getduct.ai") })).toEqual([]);
  });
});
