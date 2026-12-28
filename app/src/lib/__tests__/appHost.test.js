import { describe, expect, it } from "vitest";
import { transform } from "sucrase";
import { accessOf, answered, ASK_MAX_CHARS, askDuctTool, CALL_LIMITS, capabilitiesOf, createAppCaller, createHostlessCaller, openDuctTool, REFUSAL, refusal, toolWords } from "../appHost.js";
import { checkBundle, validateManifest } from "../artifactFormat.js";
import { designedArtifact } from "../designedReport.js";
import { appFolder, compileApp, documentFor, kitSources } from "../reactApp.js";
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
  it("gives post_ideas 90 seconds and every other tool 30", () => {
    expect(CALL_LIMITS.timeoutMs).toBe(30_000);
    expect(CALL_LIMITS.timeoutMsByTool).toEqual({ post_ideas: 90_000 });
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
