/**
 * Editor Studio's work on this computer (issue #599): the render helper, run
 * by the desktop shell, and the recordings in a folder the person attached.
 *
 * The page names a job and a folder grant and sends a plan; the shell picks
 * the program (its own pinned helper, never a path from here) and the helper
 * checks the plan key by key. A recording never leaves the folder: this file
 * moves numbers and words, and for one job the person's own speech-model key,
 * which the shell passes on stdin and keeps no copy of.
 *
 * Gated on the shell's `editorStudio` capability, never on `isDesktopShell()`
 * alone: a shell from before 0.9.0 has none of these commands, and there the
 * editor shows the same "get Duct for desktop" page a browser does.
 *
 * A job is started and then asked about (`editor_job`); the shell sends no
 * events. `runJob` is that loop, and `rememberJob` keeps a job's id for the
 * tab so a person who leaves a ten-minute render and comes back finds it,
 * not a second render.
 */

import { getShellInfo } from "./shell.js";

/** The helper's jobs the shell will start for a page. */
export const EditorJob = Object.freeze({
  PROBE: "probe",
  TRANSCRIBE: "transcribe",
  CUT: "cut",
  RENDER: "render",
});

/** Why the shell cannot edit video yet (`editor_status`), plus the one this page adds. */
export const HelperState = Object.freeze({
  READY: "ready",
  NO_DESKTOP: "no_desktop",
  NOT_PUBLISHED: "not_published",
  NOT_INSTALLED: "not_installed",
  CHANGED: "changed",
  HELPER_OUTDATED: "helper_outdated",
  NO_FFMPEG: "no_ffmpeg",
  FAILED: "failed",
});

/** The codes a job ends with that the page has its own words for; any other is `failed`. */
export const JobCode = Object.freeze({
  CANCELLED: "cancelled",
  REVOKED: "revoked",
  BUSY: "busy",
  NOT_FOUND: "not_found",
  NO_AUDIO: "no_audio",
  NO_SPEECH: "no_speech",
  NO_KEY: "no_key",
  BAD_KEY: "bad_key",
  NO_CREDIT: "no_credit",
  RATE_LIMITED: "rate_limited",
  OFFLINE: "offline",
  EXISTS: "exists",
  LOST: "lost",
  // The page stopped following the job (it was closed or left); the job goes on.
  DETACHED: "detached",
  FAILED: "failed",
});

/** What the helper reads (`VIDEO_EXT` and `AUDIO_EXT` in `engine/lib/guard.mjs`). */
export const RECORDING_EXT = ["mp4", "mov", "m4v", "mkv", "webm", "mp3", "wav", "m4a", "flac", "aac", "ogg"];

// A job answers in well under a second once it is done; a render says how far
// along it is about once a second. Not `pollWhileVisible`: a person starts a
// transcription and switches to their mail, and the next step (sending the
// words for a cut list) should not wait for them to come back.
const POLL_MS = 700;

function tauri(command, args) {
  return window.__TAURI__.core.invoke(command, args);
}

/** A job that did not finish. `code` is a `JobCode`; the helper's own words stay in the log. */
export class JobError extends Error {
  constructor(code, where) {
    super(code);
    this.name = "JobError";
    this.code = code;
    this.where = where || "";
  }
}

/** Whether this window can edit video at all: the desktop app, 0.9.0 or later. */
export async function editorSupported(shellInfo = getShellInfo) {
  try {
    const info = await shellInfo();
    return Boolean(info?.capabilities?.editorStudio);
  } catch {
    return false;
  }
}

/** Whether the helper is ready here: a `HelperState`. */
export async function helperState({ invoke = tauri, supported = editorSupported } = {}) {
  if (!(await supported())) return HelperState.NO_DESKTOP;
  try {
    const status = await invoke("editor_status");
    if (status?.ready) return HelperState.READY;
    return Object.values(HelperState).includes(status?.reason) ? status.reason : HelperState.FAILED;
  } catch {
    return HelperState.FAILED;
  }
}

// ---------------------------------------------------------------------------
// Jobs
// ---------------------------------------------------------------------------

/** Start a job in a granted folder. Resolves its id, or throws a `JobError`. */
export async function startJob({ job, grantId, request }, { invoke = tauri } = {}) {
  let started;
  try {
    started = await invoke("editor_start", { request: { job, grant_id: grantId, request } });
  } catch {
    throw new JobError(JobCode.FAILED);
  }
  if (!started?.ok || !started.job_id) throw new JobError(knownCode(started?.code));
  return started.job_id;
}

/**
 * Follow a started job to its end. Resolves its result; throws a `JobError`
 * when it failed, was cancelled, or the shell no longer knows it (the app was
 * restarted under the page). `onProgress` gets `{ stage, done, total }`.
 * Aborting `signal` stops the asking, not the job: it ends as `detached`.
 */
export function watchJob(jobId, { onProgress, signal, invoke = tauri, pollMs = POLL_MS } = {}) {
  return new Promise((resolve, reject) => {
    const ask = async () => {
      if (signal?.aborted) return reject(new JobError(JobCode.DETACHED));
      let view;
      try {
        view = await invoke("editor_job", { jobId });
      } catch {
        return reject(new JobError(JobCode.FAILED));
      }
      if (signal?.aborted) return reject(new JobError(JobCode.DETACHED));
      switch (view?.state) {
        case "running":
          if (view.progress) onProgress?.(view.progress);
          return setTimeout(ask, pollMs);
        case "done":
          return resolve(view.result);
        case "cancelled":
          return reject(new JobError(JobCode.CANCELLED));
        case "error":
          return reject(new JobError(knownCode(view.code), view.where));
        default:
          return reject(new JobError(JobCode.LOST));
      }
    };
    ask();
  });
}

/** Start a job and follow it. `onStart` gets the id, for Cancel and for `rememberJob`. */
export async function runJob(spec, { onStart, onProgress, signal, invoke = tauri, pollMs } = {}) {
  const jobId = await startJob(spec, { invoke });
  onStart?.(jobId);
  return watchJob(jobId, { onProgress, signal, invoke, pollMs });
}

/** Stop a job. The helper and its ffmpeg end with it. */
export async function cancelJob(jobId, { invoke = tauri } = {}) {
  try {
    return Boolean(await invoke("editor_cancel", { jobId }));
  } catch {
    return false;
  }
}

function knownCode(code) {
  return Object.values(JobCode).includes(code) ? code : JobCode.FAILED;
}

// ---------------------------------------------------------------------------
// A job this tab started, found again after the person looked elsewhere
// ---------------------------------------------------------------------------

const JOB_KEY = "duct:editor-job:";

/** Keep `{ job, jobId, ...extra }` for a video while its job runs. */
export function rememberJob(videoId, record) {
  try {
    window.sessionStorage.setItem(JOB_KEY + videoId, JSON.stringify(record));
  } catch {
    /* storage unavailable: the job still runs, it just cannot be found again */
  }
}

export function recallJob(videoId) {
  try {
    const record = JSON.parse(window.sessionStorage.getItem(JOB_KEY + videoId) || "null");
    return record && typeof record.jobId === "string" && typeof record.job === "string" ? record : null;
  } catch {
    return null;
  }
}

export function forgetJob(videoId) {
  try {
    window.sessionStorage.removeItem(JOB_KEY + videoId);
  } catch {
    /* nothing to forget */
  }
}

// ---------------------------------------------------------------------------
// The recordings in an attached folder
// ---------------------------------------------------------------------------

// The shell's glob is case-sensitive and has no {a,b}, so each extension is
// asked for once with a class per letter: `*.[mM][oO][vV]`. `*` crosses
// folders there, so one pattern finds a recording however deep it sits.
function anyCase(ext) {
  return [...ext].map((c) => (/[a-z]/.test(c) ? `[${c}${c.toUpperCase()}]` : c)).join("");
}

/**
 * Every recording in a granted folder, as paths inside it, sorted by name.
 * `{ files, truncated }`; throws a `JobError` (`revoked` when the folder is
 * no longer granted). The helper's own `.duct` working folder is left out:
 * the audio pieces in it are not recordings.
 */
export async function listRecordings(grantId, { invoke = tauri } = {}) {
  // Asked together: each is one walk of the folder, and the shell runs them side by side.
  const answers = await Promise.all(
    RECORDING_EXT.map((ext) =>
      invoke("device_call", { request: { op: "glob", grant_id: grantId, path: "", args: { pattern: `*.${anyCase(ext)}` } } }).catch(() => null),
    ),
  );
  const found = new Set();
  let truncated = false;
  for (const res of answers) {
    if (!res?.ok) throw new JobError(knownCode(res?.code));
    truncated = truncated || Boolean(res.truncated);
    for (const match of res.matches || []) {
      if (match?.is_dir || typeof match?.path !== "string") continue;
      const path = match.path.replaceAll("\\", "/");
      if (path.split("/").some((part) => part.startsWith("."))) continue;
      found.add(path);
    }
  }
  return { files: [...found].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })), truncated };
}
