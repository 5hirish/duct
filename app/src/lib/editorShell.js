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
 * alone: a shell from before 0.10.0 has none of these commands, and there the
 * editor shows the same "get Duct for desktop" page a browser does.
 *
 * A job is started and then asked about (`editor_job`); the shell sends no
 * events. `runJob` is that loop, and `rememberJob` keeps a job's id for the
 * tab so a person who leaves a ten-minute render and comes back finds it,
 * not a second render.
 */

import { readLooks } from "./editorLooks.js";
import { getShellInfo } from "./shell.js";

/** The helper's jobs the shell will start for a page. */
export const EditorJob = Object.freeze({
  PROBE: "probe",
  THUMBNAIL: "thumbnail",
  STILLS: "stills",
  AUDIO: "audio",
  LISTEN: "listen",
  CUT: "cut",
  RENDER: "render",
  UPLOAD: "upload",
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
  SPEECH_FAILED: "speech_failed",
  // She chose this computer for transcripts and its model is not here yet.
  HERE_NOT_READY: "here_not_ready",
  // The shell could not say what this computer holds, so nothing was sent anywhere.
  HERE_UNKNOWN: "here_unknown",
  OFFLINE: "offline",
  EXISTS: "exists",
  // The person said no when the computer asked whether this folder may send to a new address.
  DECLINED: "declined",
  // The address the file was sent to said no.
  UPLOAD_REFUSED: "upload_refused",
  // A look this helper cannot draw: the video's look was chosen on a newer Duct than this computer has.
  NO_ASSETS: "no_assets",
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

/** Whether this window can edit video at all: the desktop app, 0.10.0 or later. */
export async function editorSupported(shellInfo = getShellInfo) {
  try {
    const info = await shellInfo();
    return Boolean(info?.capabilities?.editorStudio);
  } catch {
    return false;
  }
}

// The jobs the helper on this computer said it has, the last time it was
// asked. A helper from before thumbnails does not list that job, and the page
// then asks for none rather than being refused once per screen.
let helperJobs = [];

/** Whether the helper here has a job (`EditorJob`). False until `helperState` has asked. */
export function helperHas(job) {
  return helperJobs.includes(job);
}

// The caption files the helper said it writes beside a render ("srt", "vtt"), the last time a recording
// was looked at (`offersFor`). The words go with a render only to a helper that said so: one from before
// captions (issue #965) refuses a request key it does not know, and the render with it.
let captionFiles = [];

/** Whether the helper here writes a caption file beside a render. False until a recording has been looked at. */
export function helperWritesCaptions() {
  return captionFiles.length > 0;
}

// The styles it said it can draw captions in on the video itself ("band"). None from a helper whose
// ffmpeg cannot draw text, and then the page offers no captions on the video.
let captionStyles = [];
// The characters its font can write, as ranges of code points: captions are offered only for words in them.
let captionLetters = [];

/**
 * What the helper here said of drawing captions on the video: the styles it
 * has and the letters its font writes (`captionWords` in `lib/editorCaptions.js`
 * reads both). Empty until a recording has been looked at.
 */
export function helperCaptions() {
  return { captionStyles, captionLetters };
}

// What it said a word may carry beyond its text and its two times ("soundEndMs", issue #966). A word is
// sent with such a key only to a helper that named it, for the reason the caption files are.
let wordKeys = [];

/** The keys of a word, beyond its text and times, that the helper here takes. None until a recording has been looked at. */
export function helperWordKeys() {
  return [...wordKeys];
}

/** Whether the helper is ready here: a `HelperState`. */
export async function helperState({ invoke = tauri, supported = editorSupported } = {}) {
  helperJobs = [];
  captionFiles = [];
  captionStyles = [];
  captionLetters = [];
  wordKeys = [];
  if (!(await supported())) return HelperState.NO_DESKTOP;
  try {
    const status = await invoke("editor_status");
    if (status?.ready) {
      helperJobs = Array.isArray(status.jobs) ? status.jobs.filter((job) => typeof job === "string") : [];
      return HelperState.READY;
    }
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

// The quiet jobs running now (`runQuietly`), by id.
const quiet = new Set();

/**
 * Start a job and follow it. `onStart` gets the id, for Cancel and for `rememberJob`.
 * Somebody pressed a button for it, so where the shell has no room left a quiet job makes way.
 */
export async function runJob(spec, { onStart, onProgress, signal, invoke = tauri, pollMs } = {}) {
  const jobId = await startJob(spec, { invoke }).catch(async (error) => {
    if (error.code !== JobCode.BUSY || !quiet.size) throw error;
    await Promise.all([...quiet].map((id) => cancelJob(id, { invoke })));
    return startJob(spec, { invoke });
  });
  onStart?.(jobId);
  return watchJob(jobId, { onProgress, signal, invoke, pollMs });
}

const BUSY_AGAIN_MS = 2000;

/**
 * Run a job nobody pressed a button for (the sound for the player, the exact
 * joins after an edit). The shell runs two at a time and a person's own come
 * first: one refused for that, or stopped to make way, is asked for again.
 * Aborting `signal` stops the job too, since nobody else is waiting for it.
 */
export async function runQuietly(spec, { signal, invoke = tauri, pollMs = GLANCE_POLL_MS, againMs = BUSY_AGAIN_MS } = {}) {
  for (;;) {
    let jobId;
    try {
      jobId = await startJob(spec, { invoke });
      quiet.add(jobId);
      return await watchJob(jobId, { signal, invoke, pollMs });
    } catch (error) {
      if (error.code === JobCode.DETACHED) cancelJob(jobId, { invoke });
      if (error.code !== JobCode.BUSY && error.code !== JobCode.CANCELLED) throw error;
    } finally {
      quiet.delete(jobId);
    }
    await new Promise((resolve) => setTimeout(resolve, againMs));
    if (signal?.aborted) throw new JobError(JobCode.DETACHED);
  }
}

/**
 * Everything heard in a recording, for `lib/cutPlayer.js`: `{ source }`, with
 * `source` `{ rate, read(offset, length) }` over 16-bit mono samples the
 * helper wrote beside it, or null for a recording with no sound. Resolves
 * null where the helper has no such job (a desktop app before 0.11.0).
 */
export async function listenTo(grantId, path, { signal, invoke = tauri, has = helperHas } = {}) {
  if (!has(EditorJob.LISTEN)) return null;
  let made;
  try {
    made = await runQuietly({ job: EditorJob.LISTEN, grantId, request: { path } }, { signal, invoke });
  } catch (error) {
    if (error instanceof JobError && error.code === JobCode.NO_AUDIO) return { source: null };
    throw error;
  }
  const read = async (offset, limit) => {
    const part = await invoke("device_call", { request: { op: "bytes", grant_id: grantId, path: made.file, args: { offset, limit } } });
    if (!part?.ok) throw new JobError(knownCode(part?.code));
    return Uint8Array.from(atob(part.data || ""), (c) => c.charCodeAt(0));
  };
  return { source: { rate: made.rate, read } };
}

// The most the shell hands over of a file in one call (`MAX_READ_BYTES` in its folder operations).
const PIECE_BYTES = 512 * 1024;

/**
 * A small text file in a granted folder, whole: the caption file beside a
 * render. Null where it is not there, is empty or over `maxBytes`, changed
 * while it was read, or is not UTF-8. Never throws: what it is read for (a
 * publish) goes on without it.
 */
export async function readText(grantId, path, { maxBytes, invoke = tauri } = {}) {
  try {
    const pieces = [];
    let size = null;
    let offset = 0;
    do {
      const part = await invoke("device_call", { request: { op: "bytes", grant_id: grantId, path, args: { offset, limit: PIECE_BYTES } } });
      if (!part?.ok || !Number.isInteger(part.size) || part.size <= 0 || part.size > maxBytes) return null;
      if (size !== null && part.size !== size) return null;
      size = part.size;
      const piece = Uint8Array.from(atob(part.data || ""), (c) => c.charCodeAt(0));
      if (!piece.length) return null;
      pieces.push(piece);
      offset += piece.length;
    } while (offset < size);
    if (offset !== size) return null;
    const whole = new Uint8Array(size);
    let at = 0;
    for (const piece of pieces) {
      whole.set(piece, at);
      at += piece.length;
    }
    return new TextDecoder("utf-8", { fatal: true }).decode(whole);
  } catch {
    return null;
  }
}

/**
 * What the helper offers for one recording, from one quiet `probe`:
 * `{ clicks, zooms, looks, moments, captionStyles, captionLetters }`.
 *
 * `clicks` and `zooms` are where the person clicked in a take from Duct's own
 * recorder and the zooms suggested from that (issue #701); both null for a
 * recording with no clicks (another recorder, or clicks left off when it was
 * made). `looks` is the looks the helper can draw on it (issue #905,
 * `lib/editorLooks.js`), empty for an upright or sound-only recording. An
 * older helper says nothing of either, and that is how a tab knows not to
 * appear. `moments` is the seconds the person marked while they recorded
 * (issue #914, the bar's Mark), earliest first; empty where none were made.
 * Null where the helper cannot be asked at all.
 *
 * The same answer says which caption files the helper writes beside a render
 * (issue #965). That is about the helper, not this recording, so it is kept
 * here for `helperWritesCaptions` and is no part of what comes back. The
 * styles it can draw captions in on the video are kept too, and also come
 * back (`captionStyles`), because a screen shows the switch for them. So do
 * the letters its font can write (`captionLetters`, ranges of code points):
 * the switch is shown only for words inside them. And what it takes of a
 * word beyond its text and times (`helperWordKeys`, issue #966).
 */
export async function offersFor(grantId, path, { signal, invoke = tauri, has = helperHas } = {}) {
  if (!has(EditorJob.PROBE)) return null;
  const found = await runQuietly({ job: EditorJob.PROBE, grantId, request: { path } }, { signal, invoke });
  const strings = (list) => (Array.isArray(list) ? list.filter((item) => typeof item === "string") : []);
  captionFiles = strings(found?.captions);
  captionStyles = strings(found?.captionStyles);
  wordKeys = strings(found?.wordKeys);
  // Pairs of whole numbers, first to last, and nothing else: a list this cannot read offers no captions.
  const range = (pair) => Array.isArray(pair) && pair.length === 2 && pair.every((code) => Number.isInteger(code) && code >= 0) && pair[0] <= pair[1];
  captionLetters = Array.isArray(found?.captionLetters) && found.captionLetters.every(range) ? found.captionLetters : [];
  const clicked = Array.isArray(found?.clicks) && Array.isArray(found?.zooms);
  return { clicks: clicked ? found.clicks : null, zooms: clicked ? found.zooms : null, looks: readLooks(found?.looks), moments: readMoments(found?.marks), captionStyles: [...captionStyles], captionLetters };
}

/** The helper's marks as moments of the recording: plain seconds, earliest first, each once. */
function readMoments(marks) {
  if (!Array.isArray(marks)) return [];
  return [...new Set(marks.filter((sec) => Number.isFinite(sec) && sec >= 0))].sort((a, b) => a - b);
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
 * `{ files, stats, recorded, truncated }`; throws a `JobError` (`revoked` when the
 * folder is no longer granted). `stats[path]` is `{ size, modified }` (bytes,
 * milliseconds since 1970) where the shell says them: one from before it
 * could answers with names only, and `stats` is then empty. `recorded` is the
 * files Duct's own recorder made: each has a take file beside it. The helper's own
 * `.duct` working folder is left out: the audio pieces in it are not
 * recordings.
 */
export async function listRecordings(grantId, { invoke = tauri } = {}) {
  // Asked together: each is one walk of the folder, and the shell runs them side by side.
  const ask = (pattern) => invoke("device_call", { request: { op: "glob", grant_id: grantId, path: "", args: { pattern, stat: true } } }).catch(() => null);
  const [takes, ...answers] = await Promise.all([ask("*.take.json"), ...RECORDING_EXT.map((ext) => ask(`*.${anyCase(ext)}`))]);
  const found = new Set();
  const stats = {};
  let truncated = false;
  for (const res of answers) {
    if (!res?.ok) throw new JobError(knownCode(res?.code));
    truncated = truncated || Boolean(res.truncated);
    for (const match of res.matches || []) {
      if (match?.is_dir || typeof match?.path !== "string") continue;
      const path = match.path.replaceAll("\\", "/");
      if (path.split("/").some((part) => part.startsWith("."))) continue;
      found.add(path);
      if (Number.isFinite(match.modified)) stats[path] = { size: Number(match.size) || 0, modified: match.modified };
    }
  }
  // Only a label hangs on these, so a walk that did not answer is none.
  const named = new Set((takes?.matches || []).map((match) => String(match?.path || "").replaceAll("\\", "/").replace(/\.take\.json$/, "")));
  const recorded = [...found].filter((path) => named.has(path.replace(/\.[^./]+$/, "")));
  return { files: [...found].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })), stats, recorded, truncated };
}

// ---------------------------------------------------------------------------
// Recordings at a glance: a picture and a length before any is opened
// ---------------------------------------------------------------------------

/** How many recordings one `thumbnail` job takes (`THUMBNAIL_MAX` in `engine/helper.mjs`). */
export const GLANCE_BATCH = 12;

// A glance is done in a second, so it is asked about more often than a render.
const GLANCE_POLL_MS = 150;
// What this tab has already looked at. A picture is a few kilobytes; a folder
// of hundreds is still a couple of megabytes, and the tab's to lose.
const GLANCE_KEPT = 400;
const glances = new Map();
// The shell runs one glance at a time, so this tab asks for one at a time.
let glanceQueue = Promise.resolve();

const glanceKey = (grantId, item) => `${grantId}\n${item.path}\n${item.modified ?? ""}`;

// The helper sends a JPEG as base64url, so the shell's path scrub finds no
// slash in it. Anything else in that field is not a picture and is not drawn.
function pictureUrl(image) {
  if (typeof image !== "string" || !/^[A-Za-z0-9_-]+$/.test(image)) return null;
  const base64 = image.replaceAll("-", "+").replaceAll("_", "/");
  return `data:image/jpeg;base64,${base64}${"=".repeat((4 - (base64.length % 4)) % 4)}`;
}

/**
 * Pictures of one video at the seconds asked for (the helper's `stills` job,
 * 640 pixels on the long side): `[{ sec, image }]`, `image` a `data:` URL,
 * with any frame that would not decode left out. Null where the helper here
 * has no such job or no frame came back. Run quietly: nobody pressed a
 * button for it, and a person's own job comes first.
 */
export async function takeStills(grantId, path, at, { signal, invoke = tauri, has = helperHas } = {}) {
  if (!has(EditorJob.STILLS)) return null;
  const result = await runQuietly({ job: EditorJob.STILLS, grantId, request: { path, at } }, { signal, invoke });
  const stills = (Array.isArray(result?.stills) ? result.stills : [])
    .map((still) => ({ sec: Number(still?.sec) || 0, image: pictureUrl(still?.image) }))
    .filter((still) => still.image);
  return stills.length ? stills : null;
}

/**
 * A look at recordings in one granted folder: `{ [path]: { seconds, width,
 * height, image } }`, `image` a `data:` URL or null (a voiceover, or a frame
 * that would not decode). `items` are `{ path, modified? }`; the date is
 * what tells a recording made again under the same name from the one seen.
 *
 * Never throws and names every path it was given: a glance decorates a tile
 * that already has a name, so one that fails leaves `{ image: null }` and the
 * tile as it was. Where the helper has no such job it answers at once.
 */
export function glanceRecordings(grantId, items, { invoke = tauri, has = helperHas, pollMs = GLANCE_POLL_MS } = {}) {
  const sort = () => {
    const out = {};
    const missing = [];
    for (const item of items || []) {
      const seen = glances.get(glanceKey(grantId, item));
      if (seen) out[item.path] = seen;
      else missing.push(item);
    }
    return { out, missing };
  };
  const now = sort();
  if (!now.missing.length || !has(EditorJob.THUMBNAIL)) {
    for (const item of now.missing) now.out[item.path] = { image: null };
    return Promise.resolve(now.out);
  }
  const run = async () => {
    // Sorted again at its turn: a look ahead of this one in the line may have seen some.
    const { out, missing } = sort();
    for (let at = 0; at < missing.length; at += GLANCE_BATCH) {
      const batch = missing.slice(at, at + GLANCE_BATCH);
      let answered = [];
      try {
        const result = await runJob({ job: EditorJob.THUMBNAIL, grantId, request: { paths: batch.map((item) => item.path) } }, { invoke, pollMs });
        answered = Array.isArray(result?.items) ? result.items : [];
      } catch {
        // Busy, revoked, an older shell: the tiles keep their names.
      }
      batch.forEach((item, i) => {
        const got = answered[i];
        if (!got || got.code) {
          out[item.path] = { image: null };
          return;
        }
        const glance = { seconds: Number(got.seconds) || 0, width: got.width || null, height: got.height || null, image: pictureUrl(got.image) };
        out[item.path] = glance;
        if (glances.size >= GLANCE_KEPT) glances.delete(glances.keys().next().value);
        glances.set(glanceKey(grantId, item), glance);
      });
    }
    return out;
  };
  const done = glanceQueue.then(run, run);
  glanceQueue = done.catch(() => {});
  return done;
}

/** Forget every glance. For tests: the tab keeps what it has seen. */
export function forgetGlances() {
  glances.clear();
}
