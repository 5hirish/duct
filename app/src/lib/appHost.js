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
// Duct answers `needs_consent`, the caller asks `askConsent(permission)` (a
// card host/AppAccess.jsx draws outside the frame), and on a yes the call is
// sent once more. The app can neither raise nor answer the question.
//
// Also what an app uses, for that card and the Access list (`accessOf`).
//
// Plain module, no imports: vitest runs it under Node with `send` faked.

/** Where a call goes, for an app stored as `artifactId`. */
export const appCallPath = (artifactId) => `/api/user/apps/${encodeURIComponent(artifactId)}/call`;

/** Where the person's yes and no to what an app uses are kept. */
export const appGrantsPath = (artifactId) => `/api/user/apps/${encodeURIComponent(artifactId)}/grants`;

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

/** Duct's own tools, by the group the Access list shows them under (catalogue.py `uses`). */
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

/** Groups Duct reads for an app, which a person can turn off (catalogue.py `READS`), in the order listed. */
const READS = ["data", "project", "memory", "web"];
const CHANGES = ["changes", "storage"];
const MAX_REASON = 120;

/** What a stored manifest declares: `{ tools, entities, sources }`, lists of strings, and `reasons` by tool. */
export function capabilitiesOf(manifest) {
  const caps = manifest && typeof manifest.capabilities === "object" && manifest.capabilities ? manifest.capabilities : {};
  const strings = (list, max, ok = () => true) => (Array.isArray(list) ? [...new Set(list.filter((v) => typeof v === "string" && ok(v)))].slice(0, max) : []);
  const reasons = caps.reasons && typeof caps.reasons === "object" ? caps.reasons : {};
  return {
    tools: strings(caps.tools, MAX_TOOLS, (n) => TOOL_NAME.test(n)),
    entities: strings(caps.entities, MAX_ENTITIES),
    sources: strings(caps.sources, MAX_ENTITIES),
    reasons: Object.fromEntries(Object.entries(reasons).filter(([, r]) => typeof r === "string").map(([name, r]) => [name, r.trim().slice(0, MAX_REASON)])),
  };
}

/** A vendor's tool name as words: `get_keyword_metrics` reads "keyword metrics". */
export function toolWords(tool) {
  const words = String(tool).replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_.-]+/g, " ").trim().toLowerCase();
  return words.replace(/^(get|list|read|search|fetch|query|find|retrieve)\s+(?=\S)/, "");
}

/**
 * What an app uses, for the Access list: `{ reads, changes }`, each
 * `{ permission, code, reason }`. A tool on the person's own server is a row
 * by itself (`code` "mcp", with `server` and `tool`); Duct's are one row a
 * group. `permission` is what the person's answer is kept under
 * (catalogue.py `permission_of`). Only the reason is the app's own words.
 */
export function accessOf(manifest) {
  const { tools, sources, reasons } = capabilitiesOf(manifest);
  const group = (code) => {
    const mine = tools.filter((name) => DUCT_TOOLS[name] === code);
    return mine.length ? [{ permission: code, code, reason: mine.map((name) => reasons[name]).find(Boolean) || "", ...(code === "data" ? { sources } : {}) }] : [];
  };
  const own = tools.flatMap((name) => {
    const [, server, tool] = name.match(/^mcp\/([^/]+)\/(.+)$/) || [];
    return server ? [{ permission: name, code: "mcp", server, tool, reason: reasons[name] || "" }] : [];
  });
  return { reads: [...own, ...READS.flatMap(group)], changes: CHANGES.flatMap(group) };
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
 * `askConsent(permission)` resolves to whether the person allowed the app that
 * tool of theirs, once they answer the host's card. `now` and `limits` are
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
      if (answer?.isError && answer.structuredContent?.code === "needs_consent" && askConsent) {
        clearTimeout(timer);
        // The person's answer is not on the call's clock: they read first.
        if (await askConsent(name)) answer = await ask();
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
