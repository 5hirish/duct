"use client";

/**
 * One Editor Studio video, and the steps that move it along (issue #599).
 *
 * The page is the go-between. The recording is on this computer, so the
 * helper (through the desktop shell) does everything that touches it:
 * transcribe, compile a cut list into ranges, render. The backend holds the
 * words and the list, and writes the two things a model writes. Each step
 * here is "run a job on the computer, then tell the backend what it made",
 * or the other way round.
 *
 * **Apply is the person's click and nothing else.** `apply` runs only from a
 * button press: it compiles the list on screen and sends its id with the
 * result, so a list that changed in another tab is refused (`stale`), never
 * applied unseen. Nothing in this hook calls it on its own.
 *
 * A job outlives the page that started it (the shell runs it), so each one
 * is remembered for the tab with what its answer is for. Coming back to the
 * video picks the job up where it is, and its answer is still sent on.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import {
  applyCut,
  getVideo,
  proposeCut,
  putCut,
  putKit,
  putTranscript,
  recordRender,
  writeKit as requestKit,
} from "../lib/editorApi";
import { compiledBody, cutRequest, editBody, renderOut, renderRequest } from "../lib/editor";
import { EditorRefusal } from "../lib/editorEnums";
import {
  EditorJob,
  JobCode,
  JobError,
  cancelJob,
  forgetJob,
  recallJob,
  rememberJob,
  startJob,
  watchJob,
} from "../lib/editorShell";
import { notifyIfAway } from "../lib/notify";
import { getProviderKey } from "../lib/providerKeys";

/** What the page is doing for the video right now. */
export const EditorPhase = Object.freeze({
  TRANSCRIBING: "transcribing",
  PROPOSING: "proposing",
  APPLYING: "applying",
  RENDERING: "rendering",
  WRITING_KIT: "writing_kit",
});

/** Problems the page names itself, beside the helper's `JobCode`s and the backend's refusals. */
export const EditorProblem = Object.freeze({
  NO_MODEL_KEY: "no_model_key",
  MODEL_FAILED: "model_failed",
  SAVE_FAILED: "save_failed",
});

const PHASE_OF_JOB = {
  [EditorJob.TRANSCRIBE]: EditorPhase.TRANSCRIBING,
  [EditorJob.CUT]: EditorPhase.APPLYING,
  [EditorJob.RENDER]: EditorPhase.RENDERING,
};

// A cut switched off is saved once the person stops clicking for this long.
const SAVE_AFTER_MS = 600;
// How many names a render tries before giving up on a folder full of them.
const RENDER_NAMES = 20;
const SPEECH_PROVIDER = "openrouter";

// Only two steps wait on a model; anything else the backend refuses without a
// name for it is a save that did not land.
const MODEL_STEPS = ["propose", "kit"];

function apiProblem(step, error) {
  if (error?.status === 402) return { step, code: EditorProblem.NO_MODEL_KEY };
  if (Object.values(EditorRefusal).includes(error?.reason)) return { step, code: error.reason };
  const code = MODEL_STEPS.includes(step) ? EditorProblem.MODEL_FAILED : EditorProblem.SAVE_FAILED;
  return { step, code, message: error?.message || "" };
}

/**
 * @param videoId  The video's id.
 * @param options  `notices`: `{ rendered: { title, body } }`, the words of
 *                 the system notice shown when a render ends while the
 *                 person is elsewhere (the hook holds no copy of its own).
 */
export function useEditorVideo(videoId, { notices } = {}) {
  const [video, setVideo] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [phase, setPhase] = useState(null);
  const [progress, setProgress] = useState(null);
  const [startedAt, setStartedAt] = useState(null);
  const [problem, setProblem] = useState(null);
  const [saving, setSaving] = useState(false);

  const videoRef = useRef(null);
  const jobRef = useRef(null);
  const leaving = useRef(null);
  const draft = useRef(null);
  const saveTimer = useRef(null);
  const noticesRef = useRef(notices);
  noticesRef.current = notices;

  const keep = useCallback((next) => {
    videoRef.current = next;
    setVideo(next);
    return next;
  }, []);

  const idle = useCallback(() => {
    jobRef.current = null;
    setPhase(null);
    setProgress(null);
    setStartedAt(null);
  }, []);

  // ---- the list on screen, saved a moment after the last change ----------

  const flush = useCallback(async () => {
    clearTimeout(saveTimer.current);
    const pending = draft.current;
    if (!pending) return videoRef.current;
    draft.current = null;
    setSaving(true);
    try {
      const saved = await putCut(videoId, editBody(pending));
      // A newer edit made while this one was saving wins the screen; the
      // server's copy of it follows when that one is saved.
      return draft.current ? videoRef.current : keep(saved);
    } catch (error) {
      // The screen goes back to the list the server has, and the caller is
      // told nothing was saved: Apply must never compile a list the person
      // was not looking at when they pressed it.
      setProblem({ step: "edit", code: EditorProblem.SAVE_FAILED, message: error?.message || "" });
      keep(await getVideo(videoId).catch(() => videoRef.current));
      return null;
    } finally {
      setSaving(false);
    }
  }, [videoId, keep]);

  /** Show `cut` at once and save it shortly. Still nothing is cut. */
  const edit = useCallback((cut) => {
    if (!videoRef.current) return;
    draft.current = cut;
    // The id and spec on record are for the list before this edit; they are
    // read again from the server's answer before anything is compiled.
    keep({ ...videoRef.current, cut });
    setProblem(null);
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(flush, SAVE_AFTER_MS);
  }, [keep, flush]);

  // ---- jobs on this computer ---------------------------------------------

  // What to do with a job's answer, by job. `record` is what was remembered
  // when it started: the level for a transcript, the list's id for a compile.
  const finish = useCallback(async (record, result) => {
    if (record.job === EditorJob.TRANSCRIBE) {
      keep(await putTranscript(videoId, { model: result.model, seconds: result.seconds, captions: result.captions }));
      setPhase(EditorPhase.PROPOSING);
      setProgress(null);
      keep(await proposeCut(videoId, record.level));
    } else if (record.job === EditorJob.CUT) {
      keep(await applyCut(videoId, record.listId, compiledBody(result)));
    } else if (record.job === EditorJob.RENDER) {
      keep(await recordRender(videoId, result.out, result.seconds));
      if (noticesRef.current?.rendered) notifyIfAway({ ...noticesRef.current.rendered, tag: `editor-render-${videoId}` });
    }
  }, [videoId, keep]);

  const follow = useCallback(async (record) => {
    const step = record.job;
    try {
      const result = await watchJob(record.jobId, { onProgress: setProgress, signal: leaving.current?.signal });
      forgetJob(videoId);
      await finish(record, result);
      idle();
    } catch (error) {
      if (error instanceof JobError && error.code === JobCode.DETACHED) return;
      forgetJob(videoId);
      idle();
      if (error instanceof JobError) {
        // A job the shell no longer knows was lost to a restart: the step is
        // simply offered again. One the person stopped needs no explaining.
        if (error.code !== JobCode.CANCELLED && error.code !== JobCode.LOST) setProblem({ step, code: error.code });
        return;
      }
      if (error?.reason === EditorRefusal.STALE || error?.reason === EditorRefusal.HAS_CUTS) keep(await getVideo(videoId).catch(() => videoRef.current));
      setProblem(apiProblem(step === EditorJob.TRANSCRIBE ? "propose" : step, error));
    }
  }, [videoId, finish, idle, keep]);

  const begin = useCallback(async (job, request, extra = {}) => {
    const current = videoRef.current;
    setProblem(null);
    setPhase(PHASE_OF_JOB[job]);
    setProgress(null);
    const jobId = await startJob({ job, grantId: current.folder.grant_id, request });
    const record = { job, jobId, startedAt: Date.now(), ...extra };
    jobRef.current = record;
    setStartedAt(record.startedAt);
    rememberJob(videoId, record);
    return record;
  }, [videoId]);

  const refuse = useCallback((step, error) => {
    idle();
    setProblem(error instanceof JobError ? { step, code: error.code } : apiProblem(step, error));
  }, [idle]);

  /** Transcribe on this computer with the person's speech key, then ask for a cut list. */
  const transcribe = useCallback(async (level) => {
    const current = videoRef.current;
    if (!current || jobRef.current) return;
    const key = await getProviderKey(SPEECH_PROVIDER);
    if (!key) return setProblem({ step: EditorJob.TRANSCRIBE, code: JobCode.NO_KEY });
    try {
      // The key is not remembered with the job: it goes to the shell once.
      await follow(await begin(EditorJob.TRANSCRIBE, { path: current.path, key }, { level }));
    } catch (error) {
      refuse(EditorJob.TRANSCRIBE, error);
    }
  }, [begin, follow, refuse]);

  /** Ask for a cut list at `level`. It replaces the list on screen and cuts nothing. */
  const propose = useCallback(async (level) => {
    if (!videoRef.current || jobRef.current) return;
    clearTimeout(saveTimer.current);
    draft.current = null;
    setProblem(null);
    setPhase(EditorPhase.PROPOSING);
    try {
      keep(await proposeCut(videoId, level));
      idle();
    } catch (error) {
      refuse("propose", error);
    }
  }, [videoId, keep, idle, refuse]);

  /** The person pressed Apply: compile the list on screen here, then record it. */
  const apply = useCallback(async () => {
    if (!videoRef.current || jobRef.current) return;
    setProblem(null);
    setPhase(EditorPhase.APPLYING);
    try {
      const current = await flush();
      if (!current) return idle();
      await follow(await begin(EditorJob.CUT, cutRequest(current), { listId: current.list_id }));
    } catch (error) {
      refuse(EditorJob.CUT, error);
    }
  }, [flush, begin, follow, refuse]);

  /** Render the applied list beside the recording, under the first free name. */
  const render = useCallback(async () => {
    const current = videoRef.current;
    if (!current?.applied || jobRef.current) return;
    for (let n = 1; n <= RENDER_NAMES; n += 1) {
      try {
        const record = await begin(EditorJob.RENDER, renderRequest(current, renderOut(current.path, n)));
        const result = await watchJob(record.jobId, { onProgress: setProgress, signal: leaving.current?.signal });
        forgetJob(videoId);
        await finish(record, result);
        return idle();
      } catch (error) {
        if (error instanceof JobError && error.code === JobCode.DETACHED) return undefined;
        forgetJob(videoId);
        // A name already taken is an earlier render: try the next one.
        if (error instanceof JobError && error.code === JobCode.EXISTS && n < RENDER_NAMES) continue;
        idle();
        if (error instanceof JobError && (error.code === JobCode.CANCELLED || error.code === JobCode.LOST)) return undefined;
        return refuse(EditorJob.RENDER, error);
      }
    }
    return undefined;
  }, [videoId, begin, finish, idle, refuse]);

  /** Stop the job that is running. A model call has nothing to stop. */
  const cancel = useCallback(async () => {
    const record = jobRef.current;
    if (record) await cancelJob(record.jobId);
  }, []);

  // ---- the kit ------------------------------------------------------------

  const writeKit = useCallback(async () => {
    if (jobRef.current || phase) return;
    setProblem(null);
    setPhase(EditorPhase.WRITING_KIT);
    try {
      keep(await requestKit(videoId));
    } catch (error) {
      setProblem(apiProblem("kit", error));
    } finally {
      setPhase(null);
    }
  }, [videoId, keep, phase]);

  const saveKit = useCallback(async (kit) => {
    try {
      keep(await putKit(videoId, kit));
    } catch (error) {
      setProblem({ step: "kit", code: EditorProblem.SAVE_FAILED, message: error?.message || "" });
    }
  }, [videoId, keep]);

  // ---- load, and pick up a job this tab left running ---------------------

  const load = useCallback(async () => {
    setLoadError("");
    try {
      keep(await getVideo(videoId));
    } catch (error) {
      setLoadError(error?.message || "failed");
      return;
    }
    const record = recallJob(videoId);
    if (!record || jobRef.current) return;
    jobRef.current = record;
    setPhase(PHASE_OF_JOB[record.job] || null);
    setStartedAt(record.startedAt || null);
    follow(record);
  }, [videoId, keep, follow]);

  useEffect(() => {
    leaving.current = new AbortController();
    load();
    return () => {
      leaving.current?.abort();
      jobRef.current = null;
      // An edit not saved yet is saved on the way out, not dropped.
      if (draft.current) flush();
      clearTimeout(saveTimer.current);
    };
  }, [load, flush]);

  return {
    video, loadError, phase, progress, startedAt, problem, saving,
    reload: load, dismissProblem: () => setProblem(null),
    edit, transcribe, propose, apply, render, cancel, writeKit, saveKit,
  };
}

export default useEditorVideo;
