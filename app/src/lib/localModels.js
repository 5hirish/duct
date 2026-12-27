/**
 * Models that run on this computer (issue #935).
 *
 * The desktop shell can download an open model and run it here: today one,
 * for transcripts. The shell decides what it downloads (its own pinned list,
 * never a URL from this page), keeps the files in its data folder, and
 * answers when asked: like the editor's jobs, nothing is pushed, so a
 * download's progress is this file asking again.
 *
 * Gated on the shell's `localModels` capability and then on its own
 * `supported` answer, never on `isDesktopShell()` alone: an older shell has
 * none of these commands, and a newer one on a computer that cannot run a
 * model says so itself. Everywhere else this returns null and the page shows
 * no "this computer" at all.
 *
 * What a person chose for this computer (use it for transcripts, or not)
 * stays on this computer: it is a fact about one machine, and a setting saved
 * to their account would follow them to a browser that has no model.
 */

import { getShellInfo, isDesktopShell } from "./shell.js";
import { pollWhileVisible } from "./visibility.js";

/** A model on the disk, as the shell says it (`state` on a `local_models` row). */
export const LocalState = Object.freeze({
  ABSENT: "absent",
  DOWNLOADING: "downloading",
  READY: "ready",
  FAILED: "failed",
});

/** Why the shell refused or stopped; any other code is `failed`. */
export const LocalCode = Object.freeze({
  UNSUPPORTED: "unsupported",
  UNKNOWN_MODEL: "unknown_model",
  NOT_READY: "not_ready",
  NO_SPACE: "no_space",
  OFFLINE: "offline",
  CHECKSUM: "checksum",
  BUSY: "busy",
  // The file is not in a folder she attached (or is gone).
  OUTSIDE_GRANT: "outside_grant",
  SPEECH_FAILED: "speech_failed",
  CANCELLED: "cancelled",
  FAILED: "failed",
});

// A download moves by megabytes a second, so once a second reads as live; a
// transcription is asked about as often as the editor's own jobs.
const DOWNLOAD_POLL_MS = 1000;
const SPEECH_POLL_MS = 700;

const PREFS_KEY = "duct_local_models";
/** Fired on this window after the choices below change. */
export const LOCAL_PREFS_CHANGED = "duct:local-models-changed";

function tauri(command, args) {
  return window.__TAURI__.core.invoke(command, args);
}

function codeOf(error) {
  const code = typeof error === "string" ? error : error?.code || error?.message;
  return Object.values(LocalCode).includes(code) ? code : LocalCode.FAILED;
}

/** Whether this window's shell knows about local models at all. */
export async function localModelsAvailable(shellInfo = getShellInfo) {
  try {
    const info = await shellInfo();
    return Boolean(info?.capabilities?.localModels);
  } catch {
    return false;
  }
}

/**
 * This computer and its models: `{ supported, device, models }`, or null in
 * a browser, an older shell, or a computer that cannot run one. Never throws:
 * it gates a card, and a card that fails to appear is the right failure.
 */
export async function fetchLocalModels(options) {
  return readLocalModels(options).catch(() => null);
}

/**
 * The same answer for a caller deciding where a recording goes: a shell that
 * cannot say what it can do, or has local models and cannot say what it
 * holds, throws, because "unknown" read as "none" would send the recording
 * online. Null is only a browser, or a shell that answered and has none.
 */
export async function readLocalModels({ invoke = tauri, shellInfo = getShellInfo, inShell = isDesktopShell } = {}) {
  const info = await shellInfo();
  if (!info) {
    // `getShellInfo` answers null for a failed call too. A shell new enough
    // to cut a recording has the command, so silence here is a failure.
    if (inShell()) throw new Error("shell_unreadable");
    return null;
  }
  if (!info.capabilities?.localModels) return null;
  const answer = await invoke("local_models");
  return answer?.supported ? answer : null;
}

// The shell answers `{ ok, code, model }` and never rejects, like the editor's
// commands. A rejection is a shell too old to know the command.
async function act(command, id, invoke) {
  try {
    const answer = await invoke(command, { id });
    return answer?.ok ? { ok: true, model: answer.model } : { ok: false, code: codeOf(answer?.code), model: answer?.model || null };
  } catch (error) {
    return { ok: false, code: codeOf(error) };
  }
}

/** Start or resume a model's download. `{ ok, model }` or `{ ok: false, code }`. */
export function downloadLocalModel(id, { invoke = tauri } = {}) {
  return act("local_model_get", id, invoke);
}

/** Stop a download. What has arrived is kept, so starting again resumes. */
export function cancelLocalModel(id, { invoke = tauri } = {}) {
  return act("local_model_cancel", id, invoke);
}

/** Delete a model's files from this computer. */
export function removeLocalModel(id, { invoke = tauri } = {}) {
  return act("local_model_remove", id, invoke);
}

/**
 * Keep `listener` told about this computer's models: once now, then every
 * second while something is downloading and the page is visible. Returns
 * `{ stop, refresh }`; call `refresh` after an action so the page does not
 * wait a tick to see what it just did.
 */
export function watchLocalModels(listener, options = {}) {
  let stopped = false;
  let asking = false;
  let downloading = false;
  const refresh = async () => {
    if (stopped || asking) return;
    asking = true;
    const answer = await fetchLocalModels(options);
    asking = false;
    if (stopped) return;
    downloading = Boolean(answer?.models?.some((model) => model.state === LocalState.DOWNLOADING));
    listener(answer);
  };
  refresh();
  const stopPolling = pollWhileVisible(() => {
    if (downloading) refresh();
  }, options.pollMs || DOWNLOAD_POLL_MS);
  return {
    refresh,
    stop: () => {
      stopped = true;
      stopPolling();
    },
  };
}

// ---------------------------------------------------------------------------
// What the person chose for this computer
// ---------------------------------------------------------------------------

/** `{ use: { [jobId]: "mac" | "online" }, fallback: { [jobId]: boolean } }`. Never throws. */
export function loadLocalPrefs() {
  const empty = { use: {}, fallback: {} };
  if (typeof window === "undefined") return empty;
  try {
    const parsed = JSON.parse(window.localStorage.getItem(PREFS_KEY) || "null");
    return { use: { ...parsed?.use }, fallback: { ...parsed?.fallback } };
  } catch {
    return empty;
  }
}

/** Where a job runs on this computer: `place` is "mac", "online", or "" to forget the choice. */
export function saveLocalUse(jobId, place) {
  const prefs = loadLocalPrefs();
  if (place) prefs.use[jobId] = place;
  else delete prefs.use[jobId];
  store(prefs);
  return prefs;
}

/** Whether a job may go online when this computer cannot do it right now. */
export function saveLocalFallback(jobId, allowed) {
  const prefs = loadLocalPrefs();
  prefs.fallback[jobId] = Boolean(allowed);
  store(prefs);
  return prefs;
}

function store(prefs) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    window.dispatchEvent(new CustomEvent(LOCAL_PREFS_CHANGED, { detail: prefs }));
  } catch {
    /* private mode: the choice lasts as long as the page */
  }
}

/**
 * Going online when this computer cannot is off until the person turns it on:
 * the screen says a recording never leaves this computer, and that has to be
 * true of anyone who has not said otherwise.
 */
export function fallbackAllowed(prefs, jobId) {
  return prefs?.fallback?.[jobId] === true;
}

// ---------------------------------------------------------------------------
// Transcripts
// ---------------------------------------------------------------------------

/**
 * The transcript model on this computer that is ready to use, or null.
 * `models` is a `local_models` answer's list.
 */
export function readySpeechModel(local) {
  return local?.models?.find((model) => model.job === "transcripts" && model.state === LocalState.READY) || null;
}

/**
 * The words in one piece of a recording's voice, heard on this computer.
 * `{ grantId, path }` names the file the way every editor job does: a folder
 * the person attached and a path inside it. Resolves `{ model, words }` with
 * each word's `start` and `end` in seconds from the piece's start, the same
 * answer the backend gives for a piece sent to a provider. Throws
 * `{ code }` with a `LocalCode`.
 */
export async function hearLocally({ grantId, path, model }, { invoke = tauri, pollMs = SPEECH_POLL_MS, onStart, cancelled = () => false } = {}) {
  const refuse = (code) => Object.assign(new Error("local speech"), { code: codeOf(code) });
  let started;
  try {
    started = await invoke("local_speech_start", { grantId, path, model });
  } catch (error) {
    throw refuse(error);
  }
  if (!started?.ok) throw refuse(started?.code);
  const job = started.job;
  onStart?.(job);
  for (;;) {
    if (cancelled()) {
      Promise.resolve(invoke("local_speech_cancel", { job })).catch(() => {});
      throw refuse(LocalCode.CANCELLED);
    }
    let view;
    try {
      view = await invoke("local_speech_job", { job });
    } catch (error) {
      throw refuse(error);
    }
    if (view.state === "done") return { model: view.model, words: view.words || [] };
    // Failed, cancelled, or a job the shell no longer knows.
    if (view.state !== "running") throw refuse(view.error || view.state);
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
}
