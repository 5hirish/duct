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
  // The files' host answered and would not serve them: not her connection.
  UNAVAILABLE: "unavailable",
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

/** The two places a job can run, as the person's choice is stored. */
export const PLACE_MAC = "mac";
export const PLACE_ONLINE = "online";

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
  const read = options.read || readLocalModels;
  let stopped = false;
  let asking = false;
  let downloading = false;
  let told = false;
  const refresh = async () => {
    if (stopped || asking) return;
    asking = true;
    let answer;
    let failed = false;
    try {
      answer = await read(options);
    } catch {
      failed = true;
    }
    asking = false;
    if (stopped) return;
    // One ask that failed says nothing about the computer: the card stays as
    // it was and a download keeps being asked about. Only the first answer may
    // be "nothing here", so a page is never left waiting for one.
    if (failed) {
      if (!told) listener(null);
      told = true;
      return;
    }
    told = true;
    downloading = Boolean(answer?.models?.some((model) => model.state === LocalState.DOWNLOADING));
    adoptReadyModels(answer);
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
  } catch {
    /* private mode: the choice lasts as long as the page */
  }
  // After the write, kept or not: the page hears the choice either way.
  window.dispatchEvent(new CustomEvent(LOCAL_PREFS_CHANGED, { detail: prefs }));
}

/**
 * Going online when this computer cannot is off until the person turns it on:
 * the screen says a recording never leaves this computer, and that has to be
 * true of anyone who has not said otherwise.
 */
export function fallbackAllowed(prefs, jobId) {
  return prefs?.fallback?.[jobId] === true;
}

/**
 * Start (or resume) a model's download as the person's choice of this
 * computer for its job. The choice is saved when she presses, not when the
 * files land: from that moment a recording waits for this computer and is not
 * sent to a key she happens to have.
 */
export function setUpLocalModel(model, options) {
  saveLocalUse(model.job, PLACE_MAC);
  return downloadLocalModel(model.id, options);
}

/** Stop a download. Stopping is also taking the choice back, so her jobs are not left waiting for it. */
export async function stopLocalModel(model, options) {
  const answer = await cancelLocalModel(model.id, options);
  if (answer.ok && loadLocalPrefs().use[model.job] === PLACE_MAC) saveLocalUse(model.job, "");
  return answer;
}

/**
 * A model that is ready with no choice on record is her choice: the screen
 * already shows this computer as the one in use, and only a recorded choice
 * makes a later run wait for it (after an update that needs the files again,
 * or files damaged outside Duct) and not go online unasked.
 */
export function adoptReadyModels(local, prefs = loadLocalPrefs()) {
  let chosen = prefs;
  for (const model of local?.models ?? []) {
    if (model.state !== LocalState.READY || chosen.use[model.job]) continue;
    saveLocalUse(model.job, PLACE_MAC);
    // The caller's own copy carries the choice too, whatever the browser kept.
    chosen = { ...chosen, use: { ...chosen.use, [model.job]: PLACE_MAC } };
  }
  return chosen;
}

/**
 * The one rule for where a job runs, read by the editor's plan, Your AI's
 * rows and a job's cards, so the three cannot disagree.
 *
 * Open before closed: this computer does the job once it can, unless she
 * chose online and online can. `blocked` is the answer that stops a run, for
 * someone who has not said a recording may go online: this computer could not
 * say what it holds (`why: "unknown"`; unknown is not "nothing here"), or she
 * chose it and its model is not ready (`why: "not_ready"`).
 *
 * @param use          her stored choice: "mac", "online" or "".
 * @param hereReady    a model for the job is ready on this computer.
 * @param hereKnown    false when the shell could not be read.
 * @param onlineReady  a key or plan of hers can do the job.
 * @param mayFallBack  she let a key finish what this computer cannot.
 */
export function placeFor({ use = "", hereReady = false, hereKnown = true, onlineReady = false, mayFallBack = false }) {
  const choseOnline = use === PLACE_ONLINE && onlineReady;
  const mayGoOnline = choseOnline || mayFallBack;
  if (!mayGoOnline && !hereKnown) return { place: "", blocked: true, why: "unknown" };
  if (!mayGoOnline && use === PLACE_MAC && !hereReady) return { place: "", blocked: true, why: "not_ready" };
  if (hereReady && !choseOnline) return { place: PLACE_MAC, blocked: false, why: "" };
  return { place: onlineReady ? PLACE_ONLINE : "", blocked: false, why: "" };
}

// A download's speed is read over the last few seconds: long enough to smooth
// a stall, short enough to follow a connection that changed.
const RATE_WINDOW_MS = 8000;
const RATE_MIN_MS = 2000;

/**
 * Seconds a download has left, from `[{ at, done }]` samples (newest last)
 * and its size, or null while there is too little to go on: a guess from the
 * first second is a number that halves as she reads it.
 */
export function secondsLeft(samples, total) {
  if (!samples?.length) return null;
  const last = samples[samples.length - 1];
  const first = samples.find((sample) => last.at - sample.at <= RATE_WINDOW_MS);
  const [ms, bytes] = [last.at - first.at, last.done - first.done];
  if (ms < RATE_MIN_MS || bytes <= 0) return null;
  return Math.max(0, Math.ceil((total - last.done) / (bytes / (ms / 1000))));
}

/** Add a sample, dropping those too old to count. */
export function sampled(samples, at, done) {
  return [...(samples || []).filter((sample) => at - sample.at <= RATE_WINDOW_MS), { at, done }];
}

/**
 * Whether a recording's sound must stay on this computer: she uses it for
 * transcripts and has not let a key finish the job. Read by everything that
 * could send sound online on her behalf, the chat agent included, so the
 * promise on the card holds wherever a transcript is asked for.
 */
export function speechStaysHere(prefs = loadLocalPrefs()) {
  return prefs.use.transcripts === PLACE_MAC && !fallbackAllowed(prefs, "transcripts");
}

/**
 * The same answer for a caller about to speak for her (the chat), asked of
 * this computer first and not only of what the browser kept. Her choice is
 * recorded the first time a screen that shows it sees her model ready, so
 * someone who set this computer up under an older version and opens the chat
 * first has a ready model and nothing on record: read alone, storage would
 * say her sound may go online. A shell that cannot say what it holds is
 * `placeFor`'s "unknown": the sound stays unless she said it may go.
 */
export async function resolveSpeechStaysHere({ read = readLocalModels, prefs = loadLocalPrefs } = {}) {
  let local;
  try {
    local = await read();
  } catch {
    const chosen = prefs();
    return chosen.use.transcripts !== PLACE_ONLINE && !fallbackAllowed(chosen, "transcripts");
  }
  return speechStaysHere(adoptReadyModels(local, prefs()));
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
