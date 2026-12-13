/**
 * The page's half of the device bridge (issue #603): when the agent asks for
 * one thing in a folder attached to the chat, run it through the desktop
 * shell and post the result back to the tool that is waiting on it.
 *
 * Every agent gets this for free: `hooks/useAgentSession` hands each
 * `device_call` event here, so no workspace handles it itself.
 *
 * The page never names a directory. The event carries the shell's grant id
 * and a path inside that folder, the shell maps the grant to the real folder
 * and refuses anything that leaves it (symlinks resolved), and what comes back
 * is relayed as it is. The backend keeps only a failure's code, so the shell's
 * own words (a local path, an OS error) never reach the model.
 *
 * In a browser there is no shell to ask, and the honest answer is that: the
 * call is answered at once with `desktop_required`, which the agent turns into
 * "open Duct for desktop to continue with this folder", rather than leaving
 * the turn to time out.
 *
 * Never throws. A call nobody answers costs the agent its timeout; a call
 * answered wrongly is worse, so every failure here becomes a code.
 */

import { AnalyticsEvent, trackEvent } from "./analytics/index.js";
import { postDeviceCallResult } from "./api.js";
import { isJobOp, runDeviceJob } from "./deviceJobs.js";
import { isDesktopShell } from "./shell.js";

// The ops worth counting (#603's metric), as the shell names them. Searches
// and listings are how the agent finds a file, not use of one. `bytes` comes
// in pieces, so only its first piece counts: one file, one read.
const COUNTED = Object.freeze({
  read: [AnalyticsEvent.FolderFileRead, { bytes: false }],
  bytes: [AnalyticsEvent.FolderFileRead, { bytes: true }],
  write: [AnalyticsEvent.FolderFileWritten, {}],
});

function counted(event, result) {
  if (result.ok !== true || !Object.hasOwn(COUNTED, event.op)) return null;
  if (event.op === "bytes" && Number(event.args?.offset || 0) !== 0) return null;
  return COUNTED[event.op];
}

/** The shell command every device call goes through: one command, fixed ops. */
export const DEVICE_COMMAND = "device_call";

/** Mirror of the backend's `DeviceCode` (agents/core/device.py), the codes this side sends. */
export const DeviceCode = Object.freeze({
  DESKTOP_REQUIRED: "desktop_required",
  FAILED: "failed",
});

// Call ids already run in this tab. A stream that reattaches can replay a
// frame it already delivered, and running a write or an edit twice is not
// harmless, so a call runs at most once per tab whatever arrives.
const seen = new Set();
const SEEN_MAX = 500;

function remember(callId) {
  seen.add(callId);
  if (seen.size > SEEN_MAX) seen.delete(seen.values().next().value);
}

function shellInvoke(command, args) {
  return window.__TAURI__.core.invoke(command, args);
}

/**
 * Run one device call and return its result, `{ ok, ... }`. Exported for the
 * tests; `answerDeviceCall` is what the session hook uses.
 */
export async function runDeviceCall(event, { invoke = shellInvoke, desktop = isDesktopShell } = {}) {
  if (!desktop()) return { ok: false, code: DeviceCode.DESKTOP_REQUIRED };
  if (isJobOp(event.op)) return runDeviceJob(event, { invoke });
  try {
    const result = await invoke(DEVICE_COMMAND, {
      request: {
        op: event.op,
        grant_id: event.grant_id,
        path: event.path || "",
        args: event.args || {},
      },
    });
    return result && typeof result === "object" ? result : { ok: false, code: DeviceCode.FAILED };
  } catch (err) {
    // A shell from before the bridge has no such command: to the agent that
    // is the same as no desktop app, and the fix is the same, an update.
    const unknown = /not found|unknown command|not allowed/i.test(String(err?.message || err || ""));
    return { ok: false, code: unknown ? DeviceCode.DESKTOP_REQUIRED : DeviceCode.FAILED };
  }
}

/** Answer one `device_call` event. Resolves when the answer is posted (or could not be). */
export async function answerDeviceCall(event, { agentType, sessionId, invoke, desktop, post = postDeviceCallResult } = {}) {
  const callId = event?.call_id;
  if (!callId || !agentType || !sessionId || seen.has(callId)) return;
  remember(callId);
  const result = await runDeviceCall(event, { invoke, desktop });
  const count = counted(event, result);
  if (count) trackEvent(count[0], { ...count[1], agent_type: agentType });
  try {
    await post(agentType, sessionId, callId, result);
  } catch {
    // The tool times out and says so; there is no one on the page to tell.
  }
}

/** Tests only: forget which calls ran. */
export function _resetDeviceBridge() {
  seen.clear();
}
