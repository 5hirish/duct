/**
 * A recording's words, from its voice (issue #599).
 *
 * This computer cuts the voice out of the recording in pieces of five minutes
 * (the helper's `audio` job); each piece goes to the backend, which asks the
 * person's own speech model for the words in it and how long each took
 * (`backend/service/speech.py`). Which provider that is follows from the keys
 * they have, on this computer or saved to their account, so nothing here
 * names one. The video itself never leaves the folder.
 *
 * Where the computer has a transcript model of its own (`lib/localModels.js`,
 * issue #935) the pieces are heard here instead: nothing is sent, and it is
 * free. `speechPlan` is the one place that decides which, so the page that
 * shows the price and the run that spends it cannot disagree.
 *
 * Where the computer also has the model that finds each word's edges (issue
 * #966), every piece is listened to once more with its words in hand, and the
 * words are saved with those times: a cut then lands between two words. It
 * works on any transcript, heard here or by a provider, and it is all or
 * nothing: if one piece cannot be placed, every word keeps the time its
 * transcript gave it.
 *
 * A run belongs to the tab, not to the page that started it: a person who
 * opens another screen and comes back finds it further along, or done. Closing
 * Duct ends it, and starting again costs the pieces already done (cents).
 */

import { putTranscript, speechPiece, speechReady } from "./editorApi.js";
import { EditorJob, JobCode, JobError, cancelJob, runJob } from "./editorShell.js";
import {
  JOB_TRANSCRIPTS,
  LocalCode,
  PLACE_MAC,
  adoptReadyModels,
  fallbackAllowed,
  hearLocally,
  loadLocalPrefs,
  placeFor,
  placeLocally,
  readLocalModels,
  readyEdgesModel,
  readySpeechModel,
  speechSetUp,
} from "./localModels.js";

// The shell answers with at most 512 KB of a file at a time. A little under,
// and divisible by three, so the pieces' base64 joins into the file's own.
const READ_BYTES = 524_286;
// Pieces at the speech model at once: a long recording is done in a third of
// the time, and no provider's limit is near.
const AT_ONCE = 3;

// The model on this computer is one program holding most of a gigabyte: one
// piece at a time.
const AT_ONCE_HERE = 1;
const JOB = JOB_TRANSCRIPTS;
// The model here hears one piece at a time, for every recording in every
// window. "Busy" is another piece being heard, so the run waits its turn:
// it is not a failure, and never a reason to send the piece to a provider.
const BUSY_AGAIN_MS = 2000;
const BUSY_TRIES = 150;

// videoId -> the provider that finished a recording this computer could not,
// for the page to say once (`fellBackTo`).
const finishedOnline = new Map();

// videoId -> { done: Promise, progress, listeners, cancel }
const runs = new Map();

/**
 * Where a transcript would be made, and what it would cost: `speechReady()`'s
 * answer, with this computer put first when it has a model ready. `here` is
 * that model's id (absent when a provider does the work), `fallback` says a
 * provider may finish the job if the computer cannot, and `canHere` that the
 * computer could do it after a download. `local` is this computer's set-up
 * for transcripts as one row (`speechSetUp`: its state and how much has
 * arrived), so the card that offers the set-up can run it in place. `edges`
 * is the id of the model that will put the words on their real edges, or ""
 * when this computer has none ready: the run then saves the transcript's own
 * times, as it always did.
 *
 * Which place it is follows `placeFor`, the rule Your AI's rows and cards
 * read too. Never throws; null is "unknown", which the editor takes as "try".
 *
 * `blocked` is the one answer that stops a run, for someone who has not said
 * a recording may go online. `why` says which: "unknown" (the shell could not
 * say what this computer holds; her model may be ready) or "not_ready" (she
 * chose this computer and its model is not here yet). Her choice is not an
 * online transcript she never asked for.
 */
export async function speechPlan({ ask = speechReady, local = readLocalModels, prefs = loadLocalPrefs } = {}) {
  const [server, shell] = await Promise.all([ask().catch(() => null), local().then((value) => ({ value }), () => ({ unknown: true }))]);
  const here = shell.value || null;
  const mine = speechSetUp(here);
  const model = readySpeechModel(here);
  const edges = readyEdgesModel(here)?.id || "";
  const online = Boolean(server?.provider);
  // A ready model nobody chose is her choice from here on (`adoptReadyModels`).
  const chosen = here ? adoptReadyModels(here, prefs()) : prefs();
  const mayFallBack = fallbackAllowed(chosen, JOB);
  const { place, blocked, why } = placeFor({ use: chosen.use[JOB], hereReady: Boolean(model), hereKnown: !shell.unknown, onlineReady: online, mayFallBack });
  // `online` is whether a key of hers could do it, kept apart from `provider`
  // (who will), so a card can name the other choice without taking it.
  if (blocked) return { ...server, provider: null, online, blocked: true, why, canHere: Boolean(mine), local: mine };
  if (place !== PLACE_MAC) {
    // The computer could do it once its model is downloaded: the editor
    // offers that, in place, beside "Add a key" (`canHere`).
    return server && mine ? { ...server, online, canHere: true, local: mine, edges } : server;
  }
  return {
    ...server,
    online,
    provider: "this-computer",
    here: model.id,
    local: mine,
    edges,
    fallback: online && mayFallBack,
    // Who would finish the job, so the page can say so before a run.
    fallbackLabel: online && mayFallBack ? server.label || "" : "",
    usd_per_minute: { ...server?.usd_per_minute, transcribe: 0 },
  };
}

// What the computer said, as the editor's own reasons.
function hereError(error) {
  if (error instanceof JobError) return error;
  if (error?.code === LocalCode.CANCELLED) return new JobError(JobCode.CANCELLED);
  if (error?.code === LocalCode.BUSY) return new JobError(JobCode.BUSY);
  return new JobError(JobCode.SPEECH_FAILED);
}

function tauri(command, args) {
  return window.__TAURI__.core.invoke(command, args);
}

/** A file in a granted folder, as base64. */
async function readFile(grantId, path, invoke) {
  let data = "";
  for (let offset = 0; ; offset += READ_BYTES) {
    const part = await invoke("device_call", { request: { op: "bytes", grant_id: grantId, path, args: { offset, limit: READ_BYTES } } });
    if (!part?.ok) throw new JobError(Object.values(JobCode).includes(part?.code) ? part.code : JobCode.FAILED);
    data += part.data;
    if (offset + READ_BYTES >= part.size) return data;
  }
}

/**
 * The words a piece owns, timed on the recording. Pieces overlap by a second
 * and a half, so a word cut at one's edge is whole in its neighbour: each word
 * belongs to the piece it starts in. By its start, never its middle: a speech
 * model may run a word's end on into the pause after it, and a middle pulled
 * into the next piece's range is the same word kept twice.
 *
 * `placed` is the same words on their real edges, when this computer found
 * them. Which piece a word belongs to is still decided by where the
 * transcript heard it, so placing never changes which words are kept: only
 * the times that are saved. A placed word may also say where its last sound
 * was heard (`soundEnd`, from a shell that knows it), which is saved with it
 * as `soundEndMs`: a cut's edge is placed by it.
 */
export function ownedWords(piece, words, placed = words) {
  const owned = [];
  const ms = (seconds) => Math.round((piece.start + seconds) * 1000);
  words.forEach((word, at) => {
    const heard = piece.start + word.start;
    if (heard < piece.ownStart || (heard >= piece.ownEnd && !piece.last)) return;
    const { start, end, soundEnd } = placed[at];
    const timed = { text: word.text, startMs: ms(start), endMs: ms(end) };
    // Held inside the word: the server and the helper both refuse one that is not.
    if (Number.isFinite(soundEnd)) timed.soundEndMs = Math.min(timed.endMs, Math.max(timed.startMs, ms(soundEnd)));
    owned.push(timed);
  });
  return owned;
}

function speechError(error) {
  if (error instanceof JobError) return error;
  if (Object.values(JobCode).includes(error?.reason)) return new JobError(error.reason);
  // No answer at all is the connection; an answer with no reason of ours is the model.
  return new JobError(error?.status ? JobCode.SPEECH_FAILED : JobCode.OFFLINE);
}

/** One piece heard on this computer, waiting its turn while the model is busy with another. */
async function heardHere(hearPiece, { stopped, againMs = BUSY_AGAIN_MS }) {
  for (let tries = 0; ; tries++) {
    try {
      return await hearPiece();
    } catch (error) {
      if (error?.code !== LocalCode.BUSY || tries >= BUSY_TRIES) throw error;
      await new Promise((resolve) => setTimeout(resolve, againMs));
      stopped();
    }
  }
}

/**
 * Every piece's words on their real edges, or null when any piece could not
 * be placed: the model did not recognise enough of it (another language), the
 * computer failed at it, or the shell is too old to know how. Null is never a
 * failed run: the transcript is as good as it was before this existed.
 */
async function placedWords(pieces, heard, { grantId, model, place, invoke, pollMs, busyMs, run, stopped, tell }) {
  const placed = [];
  for (let at = 0; at < pieces.length; at++) {
    stopped();
    // Nothing was said in this piece: there is nothing to listen for.
    if (!heard[at].length) {
      placed.push([]);
      tell({ stage: "edges", done: at + 1, total: pieces.length });
      continue;
    }
    try {
      const answer = await heardHere(() => place({ grantId, path: pieces[at].file, model, words: heard[at] }, { invoke, pollMs, cancelled: () => run.cancelled }), { stopped, againMs: busyMs });
      // The same words back, or it is not an answer about these words.
      if (answer.words?.length !== heard[at].length) return null;
      placed.push(answer.words);
    } catch (error) {
      if (error instanceof JobError || error?.code === LocalCode.CANCELLED) throw hereError(error);
      return null;
    }
    tell({ stage: "edges", done: at + 1, total: pieces.length });
  }
  return placed;
}

async function transcribe(videoId, { grantId, path }, run, { invoke, ask, save, pollMs, busyMs, plan, hear, place }) {
  const stopped = () => {
    if (run.cancelled) throw new JobError(JobCode.CANCELLED);
  };
  const where = await plan();
  // Before any sound is cut: nothing of the recording is read for a run that may not happen.
  if (where?.blocked) throw new JobError(where.why === "not_ready" ? JobCode.HERE_NOT_READY : JobCode.HERE_UNKNOWN);
  finishedOnline.delete(videoId);
  // On this computer until it fails; from then on a provider, if she allowed it.
  let here = where?.here || "";
  const edges = where?.edges || "";
  // Every step says whether the words will be placed after they are heard,
  // so the card that shows the steps has one more from the start.
  const tell = (progress) => run.tell({ ...progress, edges: Boolean(edges) });
  const voice = await runJob(
    { job: EditorJob.AUDIO, grantId, request: { path } },
    { invoke, pollMs, onStart: (id) => { run.jobId = id; if (run.cancelled) cancelJob(id, { invoke }); }, onProgress: tell },
  );
  run.jobId = null;
  const pieces = voice.pieces || [];
  const heard = new Array(pieces.length);
  let model = "";
  let next = 0;
  let done = 0;
  tell({ stage: "transcribe", done: 0, total: pieces.length });
  const worker = async () => {
    while (next < pieces.length) {
      const at = next++;
      stopped();
      let answer = null;
      if (here) {
        try {
          answer = await heardHere(() => hear({ grantId, path: pieces[at].file, model: here }, { invoke, pollMs, cancelled: () => run.cancelled }), { stopped, againMs: busyMs });
        } catch (error) {
          // Cancelled and busy are never the computer failing at the job.
          if (error instanceof JobError || error?.code === LocalCode.CANCELLED || error?.code === LocalCode.BUSY || !where.fallback) throw hereError(error);
          here = "";
          run.fellBack = true;
        }
      }
      if (!answer) {
        const mp3 = await readFile(grantId, pieces[at].file, invoke);
        stopped();
        answer = await ask(mp3);
      }
      model = answer.model;
      heard[at] = answer.words || [];
      tell({ stage: "transcribe", done: ++done, total: pieces.length });
    }
  };
  await Promise.all(Array.from({ length: Math.min(here ? AT_ONCE_HERE : AT_ONCE, pieces.length) }, worker));
  stopped();
  if (!heard.some((words) => words.length)) throw new JobError(JobCode.NO_SPEECH);
  let placed = null;
  if (edges) {
    tell({ stage: "edges", done: 0, total: pieces.length });
    placed = await placedWords(pieces, heard, { grantId, model: edges, place, invoke, pollMs, busyMs, run, stopped, tell });
    stopped();
  }
  const captions = pieces.flatMap((piece, at) => ownedWords(piece, heard[at], placed?.[at]));
  if (!captions.length) throw new JobError(JobCode.NO_SPEECH);
  if (run.fellBack) finishedOnline.set(videoId, where.fallbackLabel || where.label || "");
  // Where and how the words were made is counted, never the words: `here`,
  // `fellBack` and `aligned` are for the count alone and are not part of
  // what is saved.
  return save(videoId, { model, seconds: voice.seconds, captions }, { here: Boolean(where?.here), fellBack: Boolean(run.fellBack), aligned: Boolean(placed) });
}

/**
 * The provider that finished this video's last transcription because this
 * computer could not, or null. Read once: the page says it and it is gone.
 */
export function fellBackTo(videoId) {
  if (!finishedOnline.has(videoId)) return null;
  const label = finishedOnline.get(videoId);
  finishedOnline.delete(videoId);
  return label;
}

/** What is being transcribed for this video in this tab, as it was asked for, or null. */
export function transcribing(videoId) {
  return runs.get(videoId)?.recording || null;
}

/**
 * Transcribe a recording and save its words on the video, or join the run that
 * is already doing so. `recording` is `{ grantId, path, ... }`. Resolves the
 * saved video; throws a `JobError`.
 * `plan` says where the words are made (`speechPlan`), `hear` makes them on
 * this computer and `place` puts them on their real edges; all three are
 * injectable, like `ask` and `save`.
 * `onProgress` gets `{ stage, done, total }` and is let go when `signal`
 * aborts, which ends the call as `detached` and not the run.
 */
export function transcribeRecording(videoId, recording, { onProgress, signal, invoke = tauri, ask = speechPiece, save = putTranscript, pollMs, busyMs, plan = speechPlan, hear = hearLocally, place = placeLocally } = {}) {
  let run = runs.get(videoId);
  if (!run) {
    run = { recording, progress: null, listeners: new Set(), cancelled: false, jobId: null };
    run.tell = (progress) => {
      run.progress = progress;
      for (const listener of run.listeners) listener(progress);
    };
    run.cancel = () => {
      run.cancelled = true;
      if (run.jobId) cancelJob(run.jobId, { invoke });
    };
    run.done = transcribe(videoId, recording, run, { invoke, ask, save, pollMs, busyMs, plan, hear, place })
      .catch((error) => {
        // The other workers stop at their next step rather than spend on a run that has failed.
        run.cancelled = true;
        throw speechError(error);
      })
      .finally(() => runs.delete(videoId));
    runs.set(videoId, run);
  }
  if (onProgress) {
    run.listeners.add(onProgress);
    if (run.progress) onProgress(run.progress);
  }
  return new Promise((resolve, reject) => {
    const leave = () => {
      run.listeners.delete(onProgress);
      reject(new JobError(JobCode.DETACHED));
    };
    if (signal?.aborted) return leave();
    signal?.addEventListener("abort", leave, { once: true });
    return run.done.then(resolve, reject);
  });
}

/** Stop a transcription. Nothing is saved. */
export function cancelTranscription(videoId) {
  runs.get(videoId)?.cancel();
}
