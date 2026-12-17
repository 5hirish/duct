import { describe, expect, it } from "vitest";
import { transform } from "sucrase";
import { accessOf, CALL_LIMITS, capabilitiesOf, createAppCaller, toolWords } from "../appHost.js";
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
