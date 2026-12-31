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
//   - a call Duct does not answer in timeoutMs fails; a tool that writes
//     with a model is given longer by name (timeoutMsByTool).
//
// A refusal is a `CallToolResult` with `isError`, as an MCP tool's failure
// is, so the app can show its sentence. What it says is the host's words or
// Duct's, never the app's.
//
// Some tools are the host's own (`local`): they act in this browser, and Duct
// never runs them. `ask_duct` (`askDuctTool`) opens Canvas with a request
// typed for the person to read, change and send. `open_duct` (`openDuctTool`)
// opens one of the pages of Duct the host names, never an address the app
// gives. `publish_post` (`publishPostTool`) opens Duct's own publish dialog on
// one post, and the app hears only how it closed. All are held to the same
// declaration and limits as a tool Duct runs. Once one has run, Duct is told
// its name, and for `open_duct` which kind of page (`TOLD`), so a press is
// counted somewhere (#910). What was typed and which post was opened stay in
// this browser.
//
// An app drawn with no host (a card's look inside on the Apps page, a public
// share link) still gets a caller when it declares tools
// (`createHostlessCaller`): every call is refused with code `no_host`, the
// code the kit gives a page drawn alone. With no caller at all the frame's
// first call was answered "Method not found", which the frame's holder reads
// as a failure, and the whole app was replaced by a failure card.
//
// A tool on the person's own MCP server needs their yes for this app first,
// and so does a tool that changes a post (`skip_draft`, `take_back`): Duct
// answers `needs_consent` and which permission, the caller asks
// `askConsent(permission)` (a card host/AppAccess.jsx draws outside the
// frame), and on a yes the call is sent once more. The app can neither raise
// nor answer the question. Those two are also refused unless the person has
// just pressed something in the app (`NEEDS_PRESS`, `pressInside`): a yes lets
// the app act on a press, never by itself, and a press buys one change at a
// time and two at most (`CALL_LIMITS.writesPerWindow`).
//
// Also what an app uses, for that card and the Access list (`accessOf`).
//
// Plain module: vitest runs it under Node with `send` faked.

import { appHref, shippedApp, ShippedApp } from "./appPins.js";
import { PLAN_FROM_WORK_HREF, PLANS_HREF, postHref, postToChangeHref } from "./contentLinks.js";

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
  // Tools that are given longer, by name. `post_ideas` reads a week of work
  // and then waits on one model call on the person's own key, which a slow
  // provider can take most of a minute to answer. `take_back` waits on the
  // person's scheduler, whose client gives up at 30 seconds. `publish_post`
  // waits for the person to close a dialog; the kit gives up at 300.
  timeoutMsByTool: { post_ideas: 90_000, take_back: 60_000, publish_post: 280_000 },
  // What an app changes at once (`NEEDS_PRESS`): one at a time, and two in the
  // seconds a browser keeps one press. A person skipping drafts in a row never
  // reaches it; code that turns one press into a run of changes does.
  writesPerWindow: 2,
  writeWindowMs: 5_000,
};

/** The most a request typed into Canvas may hold (`fromCanvasHref` in lib/canvasLinks.js cuts at the same length). */
export const ASK_MAX_CHARS = 2000;

/** The refusal codes the host itself gives, which an app's own states are written against. */
export const REFUSAL = {
  noHost: "no_host",
  needsClick: "needs_click",
  badArguments: "bad_arguments",
  busy: "busy",
  notFound: "not_found",
  notWaiting: "not_waiting",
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
  post_ideas: "data",
  search_memory: "memory",
  web_search: "web",
  web_fetch: "web",
  site_check: "web",
  audit_summary: "project",
  read_plans: "project",
  read_posts: "project",
  skip_draft: "skip",
  take_back: "unschedule",
  restore_words: "restore",
  propose_change: "changes",
  ask_duct: "ask",
  open_duct: "open",
  publish_post: "publish",
  stop_duct: "stop",
  storage: "storage",
  db: "storage",
};

/** Groups Duct reads for an app, which a person can turn off (catalogue.py `READS`), in the order listed. */
const READS = ["data", "project", "memory", "web"];
/** What an app changes at once: off until the person says yes to it, each with a switch (catalogue.py `ACTS`). */
const ACTS = ["skip", "unschedule", "restore"];
// What an app does rather than reads. Past `ACTS` none has a switch: a change
// waits for approval, a request typed into Canvas waits to be sent, a page or
// Duct's dialog opens only on a press, and what is saved stays in Duct.
const CHANGES = [...ACTS, "changes", "ask", "open", "publish", "stop", "storage"];
const MAX_REASON = 120;

/** Tools Duct is asked to run only when the person has just pressed something. The server cannot tell a press from code that runs on open. */
const NEEDS_PRESS = new Set(["skip_draft", "take_back", "restore_words"]);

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

/** Whether a row of `accessOf` is off until the person says yes: a tool on their own server, and what an app changes at once. */
export const asksFirst = (row) => row.code === "mcp" || ACTS.includes(row.code);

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

/** A tool's answer in MCP's shape, for a tool the host runs itself. */
export function answered(structuredContent) {
  return { content: [], structuredContent, isError: false };
}

const METHOD_NOT_FOUND = -32601;
const listed = (tools) => ({ tools: tools.map((name) => ({ name, inputSchema: { type: "object" } })) });

const browserActivation = () => globalThis.navigator?.userActivation;
/**
 * The browser's record of a press, counted for an app only while its frame is
 * where the person last was. A press on the page around the app (its Access
 * button, the sidebar) is kept by the browser for seconds too, and is not the
 * app's. `holder()` is the element the app's frame is drawn in.
 */
export const pressInside = (holder, activation = browserActivation) => () => {
  const press = activation();
  if (!press) return press;
  const at = globalThis.document?.activeElement;
  return { isActive: Boolean(press.isActive) && at?.tagName === "IFRAME" && Boolean(holder()?.contains(at)) };
};

/** Whether the person has just pressed something. A browser that keeps no record is not held to it. */
function isPressed(activation) {
  const press = activation();
  return !press || Boolean(press.isActive);
}

/**
 * The host's own `ask_duct`: `({ text }) => CallToolResult`. `open(text)` is
 * what shows the request to the person (AppView opens Canvas with it typed).
 *
 * Nothing is sent: the person reads the request and sends it themselves. It
 * is still refused unless they have just pressed something, so an app cannot
 * move them off the page by itself. `activation()` is the browser's record
 * of that press (`navigator.userActivation`), which a press inside the app's
 * frame also sets on this window; a browser without one is not held to it.
 */
export function askDuctTool({ open, activation = browserActivation }) {
  return async function askDuct(args) {
    const text = typeof args?.text === "string" ? args.text.trim() : "";
    if (!text) return refusal(REFUSAL.badArguments, "text is the request to type, in words.");
    if (text.length > ASK_MAX_CHARS) return refusal(REFUSAL.badArguments, `text is at most ${ASK_MAX_CHARS} characters.`);
    if (!isPressed(activation)) return refusal(REFUSAL.needsClick, "Ask when the person presses a button, not before.");
    open(text);
    return answered({ opened: true });
  };
}

/**
 * The host's own `stop_duct`: `() => CallToolResult`. `stop()` stops the turn
 * running in the chat beside the app and answers whether one was; with no
 * such chat (a board on Canvas, a share link) the host passes none and the
 * answer is `{ stopped: false }`. It takes nothing from the app, so an app can
 * stop only what the person can see being done, and only on their press.
 */
export function stopDuctTool({ stop, activation = browserActivation }) {
  return async function stopDuct() {
    if (!isPressed(activation)) return refusal(REFUSAL.needsClick, "Stop when the person presses a button, not before.");
    return answered({ stopped: Boolean(stop && (await stop())) });
  };
}

/** A post's reference, whole: nothing before or after it, so it can add nothing to an address. */
const POST_REFERENCE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const isReference = (post) => typeof post === "string" && POST_REFERENCE.test(post);

/** Where the plans are read: the Planner app, or the plans in Content Studio when the project's list has no such app or could not be read. */
async function plannerHref(listApps) {
  const planner = shippedApp((await listApps().catch(() => null))?.apps || [], ShippedApp.PLANNER);
  return planner ? appHref(planner.app_id) : PLANS_HREF;
}

/** The pages an app may open, by kind (catalogue.py `OPEN_KINDS`): each answers its address, or "" for a call that does not name one. */
const DUCT_PAGES = {
  post: ({ post }) => (isReference(post) ? postHref(post) : ""),
  post_to_change: ({ post }) => (isReference(post) ? postToChangeHref(post) : ""),
  plan_from_work: () => PLAN_FROM_WORK_HREF,
  planner: (_args, listApps) => plannerHref(listApps),
};

/**
 * The host's own `open_duct`: `({ kind, post }) => CallToolResult`. `open(href)`
 * is what moves the person there (AppView's router). `listApps()` answers the
 * project's apps as lib/appsApi.js does, asked only to find Planner's page.
 *
 * The address is written here from the kind, and the app supplies no part of
 * it but a post's reference, checked whole: an address in the arguments is
 * never read. A page opens only when the person has just pressed something, as
 * for `ask_duct`. A post of another project, or a deleted one, opens on that
 * page's own "not found": the page checks who may read it.
 */
export function openDuctTool({ open, listApps = async () => null, activation = browserActivation }) {
  return async function openDuct(args) {
    const kind = args?.kind;
    if (typeof kind !== "string" || !Object.hasOwn(DUCT_PAGES, kind)) return refusal(REFUSAL.badArguments, `kind is one of: ${Object.keys(DUCT_PAGES).join(", ")}.`);
    // Read before anything is waited for: a browser forgets a press after a few seconds.
    const pressed = isPressed(activation);
    const href = await DUCT_PAGES[kind](args, listApps);
    if (!href) return refusal(REFUSAL.badArguments, "post is a post's reference, as Duct gave it.");
    if (!pressed) return refusal(REFUSAL.needsClick, "Open a page when the person presses a button, not before.");
    open(href);
    return answered({ opened: true });
  };
}

// A post's statuses, as `PostStatus` in lib/contentEnums.js spells them. Not
// imported: that module's words need the app's build, and
// scripts/check-frame.mjs runs this one under plain Node. A test holds them equal.
/** What a post must be for the publish dialog to open on it: one nobody has answered, or one its scheduler refused. */
export const PUBLISHABLE = ["draft", "failed"];
/** What the app is told of the dialog, by the status the post has after it. Anything else is nothing. */
export const OUTCOMES = { scheduled: "scheduled", posted: "posted" };

/**
 * The host's own `publish_post`: `({ post }) => CallToolResult`, answered once
 * the person has closed Duct's publish dialog.
 *
 * The app names a post and nothing else: no time, account or caption in its
 * arguments is read, and it hears "scheduled", "posted" or "nothing". The
 * dialog is this page's, outside the app's frame, so a yes is a press the
 * app's code can neither make nor see. `loadPost` and `loadSlot` are the
 * calls the drafts queue makes. `openDialog({ post, slot })` draws the dialog
 * and resolves, when it closes, to the post as published or to null.
 * `projectId` is the app's own: a person may be in several, and an app of one
 * must not open another's post.
 */
export function publishPostTool({ projectId, loadPost, loadSlot, openDialog, activation = browserActivation }) {
  let open = false;
  return async function publishPost(args) {
    const reference = args?.post;
    if (!isReference(reference)) return refusal(REFUSAL.badArguments, "post is a post's reference, as Duct gave it.");
    if (!isPressed(activation)) return refusal(REFUSAL.needsClick, "Ask when the person presses a button, not before.");
    if (open) return refusal(REFUSAL.busy, "The publish dialog is already open.");
    open = true;
    try {
      const post = await loadPost(reference).catch(() => null);
      if (!post || !projectId || post.project_id !== projectId) return refusal(REFUSAL.notFound, "That post is not in this project any more.");
      if (!PUBLISHABLE.includes(post.status)) return refusal(REFUSAL.notWaiting, "That post was already answered.");
      const channel = post.platforms?.[0];
      // With no suggestion the dialog still opens, on Post now.
      const slot = channel ? await loadSlot(projectId, channel).catch(() => null) : null;
      const updated = await openDialog({ post, slot });
      const status = updated?.status;
      return answered({ outcome: Object.hasOwn(OUTCOMES, String(status)) ? OUTCOMES[status] : "nothing" });
    } finally {
      open = false;
    }
  };
}

/** What Duct is told once a host tool has run, beside its name. Nothing for a tool that is not here. */
const TOLD = { open_duct: ({ kind }) => ({ kind }) };
const toldOf = (name, args) => (Object.hasOwn(TOLD, name) ? TOLD[name](args) : {});

/**
 * The caller for an app that declares tools and is drawn with no host: it
 * lists what the app declared and refuses every call with `no_host`, as a
 * normal refusal, so the app can draw a resting state (see the header).
 */
export function createHostlessCaller({ manifest }) {
  const { tools } = capabilitiesOf(manifest);
  return async function call(method) {
    if (method === "tools/list") return listed(tools);
    if (method !== "tools/call") throw new RpcError(METHOD_NOT_FOUND, "Method not found");
    return refusal(REFUSAL.noHost, "This app is not open in Duct.");
  };
}

/**
 * The caller one app frame's requests go to: `(method, params) => result`.
 * `send({ name, arguments })` asks Duct and resolves to its `CallToolResult`
 * (AppView passes `authedRequest` on `appCallPath`; /preview a fake).
 * `local` maps a tool's name to a handler the host runs here,
 * `(arguments) => CallToolResult`. Duct never runs a tool in it; once one has
 * run, Duct is told its name and what `TOLD` keeps of what it was given.
 * `askConsent(permission)` resolves to whether the person allowed the app what
 * Duct said it needs, once they answer the host's card. `activation` is the
 * browser's record of a press, as for the host's own tools. `now` and
 * `limits` are for tests.
 */
export function createAppCaller({ manifest, send, local = {}, askConsent, activation = browserActivation, now = () => Date.now(), limits = CALL_LIMITS }) {
  const { tools } = capabilitiesOf(manifest);
  const declared = new Set(tools);
  let stamps = [];
  let inFlight = 0;
  let writeStamps = [];
  let writing = false;

  return async function call(method, params) {
    if (method === "tools/list") return listed(tools);
    if (method !== "tools/call") throw new RpcError(METHOD_NOT_FOUND, "Method not found");
    const name = params?.name;
    if (typeof name !== "string" || !declared.has(name)) {
      return refusal("not_declared", `This app did not declare ${typeof name === "string" ? name : "that tool"}. It may call: ${tools.join(", ") || "nothing"}.`);
    }
    const args = params?.arguments ?? {};
    if (typeof args !== "object" || Array.isArray(args)) return refusal(REFUSAL.badArguments, "arguments is a JSON object.");
    if (JSON.stringify(args).length > limits.maxArgsChars) return refusal("too_large", "That call is too large to send.");
    const at = now();
    const write = NEEDS_PRESS.has(name);
    if (write) {
      // Before the call and never again after a yes: that yes was itself a press.
      if (!isPressed(activation)) return refusal(REFUSAL.needsClick, "Ask when the person presses a button, not before.");
      // A browser keeps a press for seconds and cannot say which call it was
      // for. So a change waits for the one before it, the wait for a yes
      // included (one Allow lets one change through), and a press buys two at most.
      if (writing) return refusal(REFUSAL.busy, "One change at a time; wait for the last one.");
      writeStamps = writeStamps.filter((t) => at - t < (limits.writeWindowMs ?? CALL_LIMITS.writeWindowMs));
      if (writeStamps.length >= (limits.writesPerWindow ?? CALL_LIMITS.writesPerWindow)) return refusal("rate_limited", "Too many changes at once; wait a moment.");
    }
    stamps = stamps.filter((t) => at - t < limits.windowMs);
    if (stamps.length >= limits.perWindow) return refusal("rate_limited", "Too many calls at once; wait a moment.");
    if (inFlight >= limits.inFlight) return refusal("busy", "Too many calls are still waiting; wait for them.");
    stamps.push(at);
    inFlight += 1;
    if (write) {
      writeStamps.push(at);
      writing = true;
    }
    let timer;
    const own = Object.hasOwn(local, name) ? local[name] : null;
    const within = limits.timeoutMsByTool?.[name] ?? limits.timeoutMs;
    const ask = () => {
      clearTimeout(timer);
      return Promise.race([
        // `Promise.resolve().then`: a handler of the host's that throws is a failed call, as a failed request is.
        own ? Promise.resolve().then(() => own(args)) : send({ name, arguments: args }),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(Object.assign(new Error("timeout"), { code: "timeout" })), within);
        }),
      ]);
    };
    try {
      let answer = await ask();
      // A tool the host ran itself is told to Duct once it has run: its name
      // and what `TOLD` keeps. Duct runs nothing and keeps that it
      // happened, the only record of a press (backend tools.py `_told`). Not
      // awaited: the app has its answer, and a telling that fails changes none of it.
      if (own && answer && answer.isError === false) Promise.resolve().then(() => send({ name, arguments: toldOf(name, args) })).catch(() => {});
      if (answer?.isError && answer.structuredContent?.code === "needs_consent" && askConsent) {
        clearTimeout(timer);
        // The person's answer is not on the call's clock: they read first.
        // Duct names what is being asked for: a tool of its own is not named as its permission is.
        if (await askConsent(answer.structuredContent.permission || name)) answer = await ask();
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
      if (write) writing = false;
    }
  };
}
