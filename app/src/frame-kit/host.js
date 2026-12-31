// `duct/host`: what an app reaches through Duct, and nothing else.
//
// An app's frame has no origin and no network (lib/framePolicy.js). It asks
// its host instead, in MCP Apps' own words: a JSON-RPC `tools/call` over
// postMessage, answered with a `CallToolResult`. The host (lib/appHost.js,
// host/OwnBlock.jsx) checks the name against what the app declared at build
// and forwards it to Duct, which runs it for the member who has the app open
// (backend/service/app_host). Duct's tools, the app's own storage and the
// person's MCP servers are all tools here, so one call covers them.
//
// A page drawn alone (a check, an export) has no host: every call fails at
// once with code "no_host", so an app that draws its run first and treats
// what it fetches or kept as optional still opens.
//
// The host says two things unasked (lib/artifactFormat.js). The project
// changed (PROJECT_CHANGED), when Duct finished a job in the chat beside the
// app: `useTool` reads again by itself, and an app that reads with `callTool`
// asks to be told (`useProjectChange`). That message carries nothing, so an
// app learns what changed only from the tools it was already allowed. And
// what Duct is doing in that chat now (DUCT_WORKING, `useDuctWork`): whether
// it is working, and which post it has open, so that post can say so.

import { useCallback, useEffect, useRef, useState } from "react";

/** How long a call may wait before the app gives up on its host. The host
 *  holds each call to Duct to 30 seconds itself (lib/appHost.js); this is
 *  longer because a call to the person's own server waits for them to answer
 *  the host's prompt first. */
const TIMEOUT_MS = 300000;
/** How long `useStored` waits after the last change before it saves. */
const SAVE_AFTER_MS = 600;

export class HostError extends Error {
  /** `data` is whatever else a refusal carried beside its sentence and code (a `reason`, a `retry_after`): a tool's own fields, for an app that words the refusal itself. */
  constructor(message, code = "refused", data = {}) {
    super(message);
    this.name = "HostError";
    this.code = code;
    this.data = data;
  }
}

let counter = 0;
const waiting = new Map();
let listening = false;
// The same string as PROJECT_CHANGED in lib/artifactFormat.js: the kit is built alone and imports nothing of the app's.
const PROJECT_CHANGED = "ai.getduct/notifications/project-changed";
const DUCT_WORKING = "ai.getduct/notifications/duct-working";
const onChange = new Set();
const IDLE = { working: false, post: "" };
let work = IDLE;
const onWork = new Set();

function listen() {
  if (listening) return;
  listening = true;
  addEventListener("message", (event) => {
    if (event.source !== parent) return;
    const message = event.data || {};
    if (message.method === PROJECT_CHANGED) {
      for (const told of [...onChange]) told();
      return;
    }
    if (message.method === DUCT_WORKING) {
      const said = message.params || {};
      work = said.working ? { working: true, post: typeof said.post === "string" ? said.post : "" } : IDLE;
      for (const told of [...onWork]) told(work);
      return;
    }
    // A reply carries the id of a request this module sent, and no method.
    if (typeof message.id !== "string" || message.method || !waiting.has(message.id)) return;
    const { resolve, reject, timer } = waiting.get(message.id);
    waiting.delete(message.id);
    clearTimeout(timer);
    if (message.error) reject(new HostError(String(message.error.message || "Duct refused the call"), message.error.data?.code || "refused"));
    else resolve(message.result);
  });
}

// Heard from the moment the kit loads, not from the first hook: the host says
// what Duct is doing as soon as the frame is ready, which is before an app's
// first effect has run, and a message nobody heard is not said again.
if (typeof window !== "undefined" && parent !== window) listen();

function request(method, params) {
  if (parent === window) return Promise.reject(new HostError("This app is not open in Duct", "no_host"));
  listen();
  counter += 1;
  const id = `duct-host-${counter}`;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      waiting.delete(id);
      reject(new HostError("Duct did not answer in time", "timeout"));
    }, TIMEOUT_MS);
    waiting.set(id, { resolve, reject, timer });
    parent.postMessage({ jsonrpc: "2.0", id, method, params }, "*");
  });
}

/** Call a tool the app declared; resolves to its structured result, throws a `HostError` with a `code`. */
export async function callTool(name, args = {}) {
  const result = await request("tools/call", { name, arguments: args });
  if (!result || result.isError) {
    const said = result?.structuredContent || {};
    throw new HostError(String(said.error || result?.content?.[0]?.text || "The call failed"), said.code || "tool_error", said);
  }
  return result.structuredContent ?? null;
}

/** The app's key-value store: JSON values, kept for every member of the project. */
export const storage = {
  get: async (key) => {
    const found = await callTool("storage", { op: "get", key });
    return found?.found ? found.value : null;
  },
  set: (key, value) => callTool("storage", { op: "set", key, value }),
  delete: (key) => callTool("storage", { op: "delete", key }),
  list: async (prefix = "") => (await callTool("storage", { op: "list", prefix }))?.keys || [],
};

const asObjects = (result) => (result?.rows || []).map((row) => Object.fromEntries((result.columns || []).map((column, i) => [column, row[i]])));

/** The app's SQLite database. `query` gives rows as objects; `exec` changes and returns `{ changes, last_insert_rowid }`; `batch` runs several in one transaction. */
export const db = {
  query: async (sql, params = []) => asObjects((await callTool("db", { sql, params })).results[0]),
  exec: async (sql, params = []) => (await callTool("db", { sql, params })).results[0],
  batch: async (statements) => (await callTool("db", { batch: statements.map((s) => (typeof s === "string" ? { sql: s } : s)) })).results.map((r) => (r.columns ? asObjects(r) : r)),
};

/**
 * State kept between visits: `useState` that loads its value from the app's
 * storage when the app opens and saves each change a moment after it.
 * Returns `[value, setValue, { loaded, saving, error }]`. What the person
 * changed before the stored value arrived wins over it.
 */
export function useStored(key, initial) {
  const [value, setValue] = useState(initial);
  const [status, setStatus] = useState({ loaded: false, saving: false, error: null });
  const touched = useRef(false);
  const latest = useRef(initial);
  const timer = useRef(null);

  useEffect(() => {
    let live = true;
    storage.get(key).then(
      (stored) => {
        if (!live) return;
        if (stored !== null && !touched.current) {
          latest.current = stored;
          setValue(stored);
        }
        setStatus((s) => ({ ...s, loaded: true }));
      },
      (error) => live && setStatus((s) => ({ ...s, loaded: true, error: error.code === "no_host" ? null : error.message })),
    );
    return () => {
      live = false;
      clearTimeout(timer.current);
    };
  }, [key]);

  const update = useCallback(
    (next) => {
      touched.current = true;
      const resolved = typeof next === "function" ? next(latest.current) : next;
      latest.current = resolved;
      setValue(resolved);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        setStatus((s) => ({ ...s, saving: true }));
        storage.set(key, latest.current).then(
          () => setStatus((s) => ({ ...s, saving: false, error: null })),
          (error) => setStatus((s) => ({ ...s, saving: false, error: error.code === "no_host" ? null : error.message })),
        );
      }, SAVE_AFTER_MS);
    },
    [key],
  );

  return [value, update, status];
}

/**
 * Call `again` when the project changed under the app: Duct finished a job
 * in the chat beside it. For an app that reads with `callTool`; `useTool`
 * does this itself. Never called for a page with no host.
 */
export function useProjectChange(again) {
  const latest = useRef(again);
  latest.current = again;
  useEffect(() => {
    if (parent === window) return undefined;
    listen();
    const told = () => latest.current?.();
    onChange.add(told);
    return () => onChange.delete(told);
  }, []);
}

/**
 * What Duct is doing in the chat beside the app: `{ working, post }`. `post`
 * is the reference of the post it has open, as `read_posts` gave it, or "".
 * `{ working: false }` everywhere there is no such chat. Stop it with
 * `callTool("stop_duct")`, on a press.
 */
export function useDuctWork() {
  const [now, setNow] = useState(work);
  useEffect(() => {
    if (parent === window) return undefined;
    listen();
    setNow(work);
    onWork.add(setNow);
    return () => onWork.delete(setNow);
  }, []);
  return now;
}

/**
 * A tool's answer, fetched when the app opens, again when `args` change, and
 * again when the project changed under it (quietly: what is on screen stays
 * until the new answer is in, and `loading` is not raised):
 * `{ data, error, loading, reload }`. `error` is the call's own sentence.
 */
export function useTool(name, args = {}) {
  const json = JSON.stringify(args);
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const [tick, setTick] = useState(0);
  const quiet = useRef(false);
  useEffect(() => {
    let live = true;
    const silently = quiet.current;
    quiet.current = false;
    if (!silently) setState((s) => ({ ...s, loading: true }));
    callTool(name, JSON.parse(json)).then(
      (data) => live && setState({ data, error: null, loading: false }),
      // A quiet read that failed leaves what was there: the person asked for nothing.
      (error) => live && !silently && setState({ data: null, error: error.message, loading: false }),
    );
    return () => {
      live = false;
    };
  }, [name, json, tick]);
  const reload = useCallback(() => setTick((n) => n + 1), []);
  useProjectChange(() => {
    quiet.current = true;
    reload();
  });
  return { ...state, reload };
}

/**
 * Resolve a `duct://assets/<uuid>` reference inside a sandboxed app into a
 * local `blob:` URL (image, animated GIF/WebP, SVG for `<img>`, video, audio).
 * Returns `{ url, posterUrl, mimeType, title, aspectRatio, animated, loading, error }`.
 */
export function useAsset(uri) {
  const read = () => {
    const bridge = typeof window !== "undefined" ? window.__ductHydrate : null;
    if (!uri || !bridge) return { loading: false, error: uri && !bridge ? "Host unavailable" : null, asset: null };
    return bridge.get(uri);
  };
  const [state, setState] = useState(read);
  useEffect(() => {
    setState(read());
    const bridge = typeof window !== "undefined" ? window.__ductHydrate : null;
    if (!bridge || typeof bridge.subscribe !== "function") return undefined;
    return bridge.subscribe(() => setState(read()));
  }, [uri]);
  return {
    url: state.asset?.url || "",
    posterUrl: state.asset?.posterUrl || "",
    mimeType: state.asset?.mimeType || "",
    title: state.asset?.title || "",
    aspectRatio: state.asset?.aspectRatio || "",
    animated: Boolean(state.asset?.animated),
    loading: state.loading,
    error: state.error,
  };
}

/**
 * Render Mermaid source via the host's DOMPurify-sanitized renderer (keeps zero
 * Mermaid runtime bytes in `frame-kit`). Falls back when opened outside Duct.
 */
export function renderDiagram(source) {
  const bridge = typeof window !== "undefined" ? window.__ductHydrate : null;
  if (bridge && typeof bridge.renderDiagram === "function") return bridge.renderDiagram(source);
  return Promise.reject(new HostError("This app is not open in Duct", "no_host"));
}
