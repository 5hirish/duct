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
 * A run belongs to the tab, not to the page that started it: a person who
 * opens another screen and comes back finds it further along, or done. Closing
 * Duct ends it, and starting again costs the pieces already done (cents).
 */

import { putTranscript, speechPiece } from "./editorApi.js";
import { EditorJob, JobCode, JobError, cancelJob, runJob } from "./editorShell.js";

// The shell answers with at most 512 KB of a file at a time. A little under,
// and divisible by three, so the pieces' base64 joins into the file's own.
const READ_BYTES = 524_286;
// Pieces at the speech model at once: a long recording is done in a third of
// the time, and no provider's limit is near.
const AT_ONCE = 3;

// videoId -> { done: Promise, progress, listeners, cancel }
const runs = new Map();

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
 * belongs to the piece its middle falls in.
 */
export function ownedWords(piece, words) {
  const owned = [];
  for (const word of words) {
    const start = piece.start + word.start;
    const end = piece.start + word.end;
    const middle = (start + end) / 2;
    if (middle < piece.ownStart || (middle >= piece.ownEnd && !piece.last)) continue;
    owned.push({ text: word.text, startMs: Math.round(start * 1000), endMs: Math.round(end * 1000) });
  }
  return owned;
}

function speechError(error) {
  if (error instanceof JobError) return error;
  if (Object.values(JobCode).includes(error?.reason)) return new JobError(error.reason);
  // No answer at all is the connection; an answer with no reason of ours is the model.
  return new JobError(error?.status ? JobCode.SPEECH_FAILED : JobCode.OFFLINE);
}

async function transcribe(videoId, { grantId, path }, run, { invoke, ask, save, pollMs }) {
  const stopped = () => {
    if (run.cancelled) throw new JobError(JobCode.CANCELLED);
  };
  const voice = await runJob(
    { job: EditorJob.AUDIO, grantId, request: { path } },
    { invoke, pollMs, onStart: (id) => { run.jobId = id; if (run.cancelled) cancelJob(id, { invoke }); }, onProgress: run.tell },
  );
  run.jobId = null;
  const pieces = voice.pieces || [];
  const heard = new Array(pieces.length);
  let model = "";
  let next = 0;
  let done = 0;
  run.tell({ stage: "transcribe", done: 0, total: pieces.length });
  const worker = async () => {
    while (next < pieces.length) {
      const at = next++;
      stopped();
      const mp3 = await readFile(grantId, pieces[at].file, invoke);
      stopped();
      const answer = await ask(mp3);
      model = answer.model;
      heard[at] = ownedWords(pieces[at], answer.words || []);
      run.tell({ stage: "transcribe", done: ++done, total: pieces.length });
    }
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, pieces.length) }, worker));
  stopped();
  const captions = heard.flat();
  if (!captions.length) throw new JobError(JobCode.NO_SPEECH);
  return save(videoId, { model, seconds: voice.seconds, captions });
}

/** What is being transcribed for this video in this tab, as it was asked for, or null. */
export function transcribing(videoId) {
  return runs.get(videoId)?.recording || null;
}

/**
 * Transcribe a recording and save its words on the video, or join the run that
 * is already doing so. `recording` is `{ grantId, path, ... }`. Resolves the
 * saved video; throws a `JobError`.
 * `onProgress` gets `{ stage, done, total }` and is let go when `signal`
 * aborts, which ends the call as `detached` and not the run.
 */
export function transcribeRecording(videoId, recording, { onProgress, signal, invoke = tauri, ask = speechPiece, save = putTranscript, pollMs } = {}) {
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
    run.done = transcribe(videoId, recording, run, { invoke, ask, save, pollMs })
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
