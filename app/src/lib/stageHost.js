// The host's side of the conversation with a page that draws a stage.
//
// A carousel or a video template is a page in a sandboxed frame
// (lib/artifactFormat.js, decision 5). The host shakes hands with it as it
// does with any block of an artifact's own, says it can drive a stage, sends
// it the run, and then moves it with one request (`SEEK`) and waits for the
// reply. The preview and the export are the same conversation: the export
// only asks for a still with each seek.
//
// Plain module: nothing here touches the document until `connectStage` is
// called, so `npm test` exercises the ledger under Node.

import { APPS_PROTOCOL, FAILURE, LOG, META_MEDIA, META_THEME, META_VALUES, SEEK, STAGE, UI, clipLog, seekParams, seekResult, stageCapability } from "./artifactFormat.js";

// How long a page has to say it is ready, and to draw the frame it was sent
// to. A page that has not answered by then is not going to.
export const READY_WITHIN_MS = 5000;
export const SEEK_WITHIN_MS = 5000;

/** The ways of moving a stage this app can drive. Time waits for the player's transport (#657, phase 3). */
export const DRIVES = ["pages"];

/** Why a stage could not be moved: a `FAILURE` code and the page's own words, clipped. */
export class StageError extends Error {
  constructor(code, detail = "") {
    super(code);
    this.code = code;
    this.detail = detail;
  }
}

/**
 * The requests a host has made of a page and not yet had answered. `ask`
 * gives the message to post and a promise of its result; `answer` settles one
 * from a reply and says whether the reply was for anything; `close` fails
 * whatever is still open. A request nobody answers fails as a timeout.
 */
export function ledger({ within = SEEK_WITHIN_MS, timer = setTimeout, clear = clearTimeout } = {}) {
  let count = 0;
  const open = new Map();
  return {
    ask(method, params) {
      const id = `host-${++count}`;
      const reply = new Promise((resolve, reject) => {
        const timeout = timer(() => {
          open.delete(id);
          reject(new StageError(FAILURE.timeout, method));
        }, within);
        open.set(id, { resolve, reject, timeout });
      });
      return { message: { id, method, params }, reply };
    },
    answer(message) {
      const waiting = open.get(message?.id);
      if (!waiting) return false;
      open.delete(message.id);
      clear(waiting.timeout);
      if (message.error) waiting.reject(new StageError(FAILURE.block, clipLog(message.error.message)));
      else waiting.resolve(message.result);
      return true;
    },
    close() {
      for (const waiting of open.values()) {
        clear(waiting.timeout);
        waiting.reject(new StageError(FAILURE.block, "closed"));
      }
      open.clear();
    },
  };
}

/**
 * Listens for one stage page and answers it. Call it before the frame loads:
 * the page speaks first, and a host that is not yet listening loses the
 * handshake.
 *
 * @param getFrame   Returns the iframe element, or null before it exists.
 * @param getContext Returns the MCP Apps `hostContext` to hand the page.
 * @param onReady    Called each time the page says it is ready (a frame that
 *                   reloads shakes hands again).
 * @param onFailure  `(code, detail)`: the page never got ready, reported an
 *                   error of its own, or asked for something it may not have.
 *
 * Returns `show` (send the run), `seek` (move it, and optionally take a
 * still) and `close`.
 */
export function connectStage({ getFrame, getContext, onReady, onFailure }) {
  const waiting = ledger();
  let ready = false;
  // A sandboxed frame has an opaque origin, so "*" is the only target that reaches it.
  const post = (message) => getFrame()?.contentWindow?.postMessage({ jsonrpc: "2.0", ...message }, "*");
  const onMessage = (e) => {
    const frame = getFrame();
    if (!frame || e.source !== frame.contentWindow) return;
    const m = e.data;
    if (m?.jsonrpc !== "2.0") return;
    if (typeof m.method !== "string") {
      waiting.answer(m);
    } else if (m.method === UI.initialize) {
      post({
        id: m.id,
        result: {
          protocolVersion: APPS_PROTOCOL,
          hostInfo: { name: "Duct", version: "1" },
          hostCapabilities: { logging: {}, experimental: stageCapability(DRIVES) },
          hostContext: getContext(),
        },
      });
    } else if (m.method === UI.initialized) {
      ready = true;
      clearTimeout(readyTimer);
      post({ method: UI.toolInput, params: { arguments: {} } });
      onReady?.();
    } else if (m.method === LOG) {
      if (m.params?.level === "error") onFailure?.(FAILURE.block, clipLog(m.params?.data));
    } else if (m.id != null) {
      // Nothing else is granted to a stage: refused by name, and recorded.
      post({ id: m.id, error: { code: -32601, message: "Method not found" } });
      onFailure?.(FAILURE.permission, clipLog(m.method, 60));
    }
  };
  window.addEventListener("message", onMessage);
  const readyTimer = setTimeout(() => {
    if (!ready) onFailure?.(FAILURE.timeout, "");
  }, READY_WITHIN_MS);

  return {
    /**
     * Send the run. `media` maps each of the run's media `uri`s to something
     * the page may load (a data: URL); `accents` are the artifact's own two
     * colours, when it names any; `values` are what a brand's version of the
     * template sets; `context` is sent again in case the theme changed under
     * the frame.
     */
    show({ run, stage, media = {}, accents = {}, values = {} }) {
      post({ method: UI.contextChanged, params: getContext() });
      post({
        method: UI.toolResult,
        params: { content: [], structuredContent: run, _meta: { [META_THEME]: accents, [META_MEDIA]: media, [META_VALUES]: values, [STAGE]: { size: stage.size } } },
      });
    },
    /** Move the stage to `at`. Resolves to `{ at }`, with `html` when `still` is asked for. */
    async seek(stage, at, options) {
      const params = seekParams(stage, at, options);
      const { message, reply } = waiting.ask(SEEK, params);
      post(message);
      const got = seekResult(await reply, params);
      if (!got) throw new StageError(FAILURE.block, "the page answered a seek with something else");
      return got;
    },
    close() {
      clearTimeout(readyTimer);
      window.removeEventListener("message", onMessage);
      waiting.close();
      post({ id: "teardown", method: UI.teardown, params: { reason: "closed" } });
    },
  };
}
