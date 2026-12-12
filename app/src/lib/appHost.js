// The host's side of an app's bridge: what an app may ask for, and the limits.
//
// An app the agent built (lib/reactApp.js) runs in a frame with no network.
// It asks its host in MCP Apps' words, a JSON-RPC `tools/call` over
// postMessage (`duct/host` in the kit), and host/OwnBlock.jsx hands each
// request to the caller made here. The caller answers only for the tools the
// app's manifest declares (`capabilities.tools`, checked by the backend when
// the app was built) and forwards each to `POST /api/user/apps/{id}/call`,
// which checks the member and the declaration again and runs it
// (backend/service/app_host). The frame is never trusted with a limit:
//
//   - a name the manifest does not declare is refused here, before Duct is asked;
//   - at most CALL_LIMITS.perWindow calls in CALL_LIMITS.windowMs, and
//     CALL_LIMITS.inFlight at once, per frame;
//   - arguments past maxArgsChars are refused unsent, an answer past
//     maxResultChars is refused rather than handed over cut;
//   - a call Duct does not answer in timeoutMs fails.
//
// A refusal is a `CallToolResult` with `isError`, as an MCP tool's failure
// is, so the app can show its sentence. What it says is the host's words or
// Duct's, never the app's.
//
// A tool on the person's own MCP server needs their yes for this app first:
// Duct answers `needs_consent`, the caller asks `askConsent(server)` (a
// prompt AppView draws beside the frame, never inside it), and on a yes the
// call is sent once more. The app can neither raise nor answer the prompt.
//
// Also the words for what an app uses ("Uses: Google Ads data, project
// memory, the web"), as codes the frame's line translates (`usesOf`).
//
// Plain module, no imports: vitest runs it under Node with `send` faked.

/** Where a call goes, for an app stored as `artifactId`. */
export const appCallPath = (artifactId) => `/api/user/apps/${encodeURIComponent(artifactId)}/call`;

/** Where the person's yes to an app using their own MCP server is kept. */
export const appGrantsPath = (artifactId, server = "") =>
  `/api/user/apps/${encodeURIComponent(artifactId)}/grants${server ? `/${encodeURIComponent(server)}` : ""}`;

/** The servers of the person's own an app declares tools on (`mcp/<server>/<tool>`). */
export function personalServers(manifest) {
  return [...new Set(capabilitiesOf(manifest).tools.map((name) => name.match(/^mcp\/([^/]+)\//)?.[1]).filter(Boolean))];
}

export const CALL_LIMITS = {
  perWindow: 30,
  windowMs: 10_000,
  inFlight: 4,
  maxArgsChars: 300_000,
  maxResultChars: 256_000,
  timeoutMs: 30_000,
};

/** How many tools and entities a manifest may declare (backend catalogue.py). */
const MAX_TOOLS = 12;
const MAX_ENTITIES = 8;
const TOOL_NAME = /^([a-z][a-z0-9_]{0,40}|mcp\/[a-z0-9][a-z0-9_.-]{0,40}\/[A-Za-z0-9_.-]{1,64})$/;

/** Duct's own tools, by the group the frame names them under (catalogue.py `uses`). */
const DUCT_TOOLS = {
  get_project: "project",
  list_data_sources: "data",
  fetch_data: "data",
  read_connector_notes: "data",
  search_memory: "memory",
  web_search: "web",
  web_fetch: "web",
  propose_change: "changes",
  storage: "storage",
  db: "storage",
};

/** The order the frame says them in: what it reads, then what it keeps or proposes. */
export const USES_ORDER = ["data", "project", "memory", "web", "mcp", "storage", "changes"];

/** What a stored manifest declares: `{ tools, entities, sources }`, each a list of strings. */
export function capabilitiesOf(manifest) {
  const caps = manifest && typeof manifest.capabilities === "object" && manifest.capabilities ? manifest.capabilities : {};
  const strings = (list, max, ok = () => true) => (Array.isArray(list) ? [...new Set(list.filter((v) => typeof v === "string" && ok(v)))].slice(0, max) : []);
  return {
    tools: strings(caps.tools, MAX_TOOLS, (n) => TOOL_NAME.test(n)),
    entities: strings(caps.entities, MAX_ENTITIES),
    sources: strings(caps.sources, MAX_ENTITIES),
  };
}

/**
 * What an app uses, in the order the frame says it: `[{ code, names }]`,
 * `names` being the sources a `data` entry reads ("Google Ads") or the
 * servers an `mcp` entry calls. Empty for an app that calls nothing.
 */
export function usesOf(manifest) {
  const { tools, sources } = capabilitiesOf(manifest);
  const found = new Map();
  for (const name of tools) {
    const mcp = name.match(/^mcp\/([^/]+)\//);
    const code = mcp ? "mcp" : DUCT_TOOLS[name];
    if (!code) continue;
    const entry = found.get(code) || { code, names: [] };
    if (mcp && !entry.names.includes(mcp[1])) entry.names.push(mcp[1]);
    found.set(code, entry);
  }
  if (found.has("data")) found.get("data").names = sources;
  return USES_ORDER.filter((code) => found.has(code)).map((code) => found.get(code));
}

/** A refusal in MCP's shape: the app reads `structuredContent.code`. */
export function refusal(code, message) {
  return { content: [{ type: "text", text: message }], structuredContent: { error: message, code }, isError: true };
}

/** A JSON-RPC error, for a method the host does not answer at all. */
export class RpcError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const statusCode = (status) => (status === 404 ? "not_found" : status === 429 ? "rate_limited" : status === 413 ? "too_large" : status === 401 ? "signed_out" : "failed");

/**
 * The caller one app frame's requests go to: `(method, params) => result`.
 * `send({ name, arguments })` asks Duct and resolves to its `CallToolResult`
 * (AppView passes `authedRequest` on `appCallPath`; /preview a fake).
 * `askConsent(server)` resolves to whether the person allowed the app their
 * own server, once they answer the host's prompt. `now` and `limits` are
 * for tests.
 */
export function createAppCaller({ manifest, send, askConsent, now = () => Date.now(), limits = CALL_LIMITS }) {
  const { tools } = capabilitiesOf(manifest);
  const declared = new Set(tools);
  let stamps = [];
  let inFlight = 0;

  return async function call(method, params) {
    if (method === "tools/list") {
      return { tools: tools.map((name) => ({ name, inputSchema: { type: "object" } })) };
    }
    if (method !== "tools/call") throw new RpcError(-32601, "Method not found");
    const name = params?.name;
    if (typeof name !== "string" || !declared.has(name)) {
      return refusal("not_declared", `This app did not declare ${typeof name === "string" ? name : "that tool"}. It may call: ${tools.join(", ") || "nothing"}.`);
    }
    const args = params?.arguments ?? {};
    if (typeof args !== "object" || Array.isArray(args)) return refusal("bad_arguments", "arguments is a JSON object.");
    if (JSON.stringify(args).length > limits.maxArgsChars) return refusal("too_large", "That call is too large to send.");
    const at = now();
    stamps = stamps.filter((t) => at - t < limits.windowMs);
    if (stamps.length >= limits.perWindow) return refusal("rate_limited", "Too many calls at once; wait a moment.");
    if (inFlight >= limits.inFlight) return refusal("busy", "Too many calls are still waiting; wait for them.");
    stamps.push(at);
    inFlight += 1;
    let timer;
    const ask = () => {
      clearTimeout(timer);
      return Promise.race([
        send({ name, arguments: args }),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(Object.assign(new Error("timeout"), { code: "timeout" })), limits.timeoutMs);
        }),
      ]);
    };
    try {
      let answer = await ask();
      const server = answer?.structuredContent?.server;
      if (answer?.isError && answer.structuredContent?.code === "needs_consent" && askConsent && typeof server === "string") {
        clearTimeout(timer);
        // The person's answer is not on the call's clock: they read first.
        if (await askConsent(server)) answer = await ask();
      }
      if (!answer || typeof answer !== "object" || !("isError" in answer)) return refusal("failed", "Duct's answer could not be read.");
      if (JSON.stringify(answer.structuredContent ?? null).length > limits.maxResultChars) return refusal("too_large", "The answer was too large; ask for less.");
      return answer;
    } catch (err) {
      if (err?.code === "timeout") return refusal("timeout", "Duct did not answer in time.");
      const code = statusCode(err?.status);
      return refusal(code, code === "not_found" ? "This app is not available to you." : code === "rate_limited" ? "Too many calls; wait a moment." : "The call failed.");
    } finally {
      clearTimeout(timer);
      inFlight -= 1;
    }
  };
}
