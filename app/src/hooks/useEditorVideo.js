"use client";

/**
 * One Editor Studio video, and the steps that move it along (issue #599).
 *
 * The page is the go-between. The recording is on this computer, so the
 * helper (through the desktop shell) does everything that touches it:
 * take the voice out, compile a cut list into ranges, render. The backend
 * holds the words and the list, and asks the models. Each step here is "run a job on the computer, then tell the backend what it made",
 * or the other way round.
 *
 * **Apply is the person's click and nothing else.** `apply` runs only from a
 * button press: it compiles the list on screen and sends its id with the
 * result, so a list that changed in another tab is refused (`stale`), never
 * applied unseen. Nothing in this hook calls it on its own.
 *
 * **Publish is the same kind of click.** `publish` asks the backend where the
 * finished file goes, has this computer send it there, and only then asks for
 * the post, with the words and the thumbnail that were on the card when the
 * button was pressed.
 * The file never passes through Duct's servers, and the scheduler's name for
 * it never passes through this page.
 *
 * A job outlives the page that started it (the shell runs it), so each one
 * is remembered for the tab with what its answer is for. Coming back to the
 * video picks the job up where it is, and its answer is still sent on.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { AnalyticsEvent, AnalyticsParam, trackEvent } from "../lib/analytics";
import {
  applyCut,
  correctWords,
  getVideo,
  proposeCut,
  publishOptions,
  publishVideo,
  putCut,
  putKit,
  recordRender,
  uploadTicket,
  writeKit as requestKit,
} from "../lib/editorApi";
import { CAPTION_FILE_MAX_BYTES, appliedIsCurrent, captionFileOf, captionFileOn, captionsOf, compiledBody, cutRequest, editBody, publishCard, renderOut, renderRequest } from "../lib/editor";
import { captionWords } from "../lib/editorCaptions";
import { EditorRefusal, PublishState } from "../lib/editorEnums";
import {
  EditorJob,
  JobCode,
  JobError,
  cancelJob,
  forgetJob,
  helperCaptions,
  helperWordKeys,
  helperWritesCaptions,
  readText,
  recallJob,
  rememberJob,
  runJob,
  startJob,
  watchJob,
} from "../lib/editorShell";
import { cancelTranscription, fellBackTo, transcribeRecording, transcribing } from "../lib/editorSpeech";
import { notifyIfAway } from "../lib/notify";
import { pollWhileVisible } from "../lib/visibility";

/** What the page is doing for the video right now. */
export const EditorPhase = Object.freeze({
  TRANSCRIBING: "transcribing",
  PROPOSING: "proposing",
  APPLYING: "applying",
  RENDERING: "rendering",
  WRITING_KIT: "writing_kit",
  UPLOADING: "uploading",
  PUBLISHING: "publishing",
});

/** Problems the page names itself, beside the helper's `JobCode`s and the backend's refusals. */
export const EditorProblem = Object.freeze({
  NO_MODEL_KEY: "no_model_key",
  MODEL_FAILED: "model_failed",
  SAVE_FAILED: "save_failed",
  // The scheduler said no to the post; its own words ride beside the code.
  SCHEDULER_REFUSED: "scheduler_refused",
  UPLOAD_OFFLINE: "upload_offline",
  PUBLISH_FAILED: "publish_failed",
  // One file was chosen or dropped, and is not a recording or could not be copied.
  NOT_ADDED: "not_added",
});

const PHASE_OF_JOB = {
  [EditorJob.CUT]: EditorPhase.APPLYING,
  [EditorJob.RENDER]: EditorPhase.RENDERING,
  [EditorJob.UPLOAD]: EditorPhase.UPLOADING,
};

// A cut switched off is saved once the person stops clicking for this long.
const SAVE_AFTER_MS = 600;
// How many names a render tries before giving up on a folder full of them.
const RENDER_NAMES = 20;
/** The step that gets a recording's words. Not a job of the helper's: `lib/editorSpeech.js`. */
export const TRANSCRIBE_STEP = "transcribe";

// A platform takes a minute or more to take in a video once the scheduler has it.
const LANDED_POLL_MS = 15000;
const PUBLISH_STEP = "publish";

// Only two steps wait on a model; anything else the backend refuses without a
// name for it is a save that did not land.
const MODEL_STEPS = ["propose", "kit"];

function apiProblem(step, error) {
  if (error?.reason === EditorProblem.SCHEDULER_REFUSED) return { step, code: EditorProblem.SCHEDULER_REFUSED, message: error.message || "" };
  if (error?.status === 402 && step !== PUBLISH_STEP) return { step, code: EditorProblem.NO_MODEL_KEY };
  if (Object.values(EditorRefusal).includes(error?.reason)) return { step, code: error.reason };
  if (step === PUBLISH_STEP) return { step, code: EditorProblem.PUBLISH_FAILED };
  const code = MODEL_STEPS.includes(step) ? EditorProblem.MODEL_FAILED : EditorProblem.SAVE_FAILED;
  return { step, code, message: error?.message || "" };
}

// The helper says `offline` for both of its network jobs; which service was
// out of reach is the step's to say.
function jobProblem(step, error) {
  if (step === PUBLISH_STEP && error.code === JobCode.OFFLINE) return { step, code: EditorProblem.UPLOAD_OFFLINE };
  return { step, code: error.code };
}

const stepOf = (job) => (job === EditorJob.UPLOAD ? PUBLISH_STEP : job);

/**
 * @param videoId  The video's id.
 * @param options  `notices`: `{ rendered: { title, body }, published }`, the
 *                 words of the system notice shown when a render or a publish
 *                 ends while the person is elsewhere (the hook holds no copy
 *                 of its own).
 */
export function useEditorVideo(videoId, { notices } = {}) {
  const [video, setVideo] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [phase, setPhase] = useState(null);
  const [progress, setProgress] = useState(null);
  const [startedAt, setStartedAt] = useState(null);
  const [problem, setProblem] = useState(null);
  // The provider that finished the last transcript in place of this computer, or "".
  const [fellBack, setFellBack] = useState("");
  const [saving, setSaving] = useState(false);
  // Where the finished video can go: `{ destinations, carriers, connected }`,
  // null until asked, `failed` when the question did not get an answer.
  const [outlets, setOutlets] = useState(null);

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

  // Every problem the person is shown, counted in the one place they all pass.
  useEffect(() => {
    if (problem) trackEvent(AnalyticsEvent.EditorStepFailed, { [AnalyticsParam.Step]: problem.step, [AnalyticsParam.Code]: problem.code });
  }, [problem]);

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

  /**
   * Spell words the way the person does. Saved at once, and no cut moves. A word the finished video
   * shows is another spelling there now, so the server's answer says that file is out of date (#999).
   */
  const correct = useCallback(async (words) => {
    if (!words.length) return;
    try {
      // The list on screen first: the answer carries the list, and would put back the one before it.
      await flush();
      keep(await correctWords(videoId, words));
    } catch (error) {
      setProblem({ step: "save", code: EditorProblem.SAVE_FAILED, message: error?.message || "" });
    }
  }, [videoId, flush, keep]);

  // ---- jobs on this computer ---------------------------------------------

  // What to do with a job's answer, by job. `record` is what was remembered
  // when it started: the level for a transcript, the list's id for a compile.
  const finish = useCallback(async (record, result) => {
    if (record.job === EditorJob.CUT) {
      keep(await applyCut(videoId, record.listId, compiledBody(result)));
    } else if (record.job === EditorJob.RENDER) {
      keep(await recordRender(videoId, result.out, result.seconds, record.startedAt, captionsOf(result), captionFileOf(result)));
      if (noticesRef.current?.rendered) notifyIfAway({ ...noticesRef.current.rendered, tag: `editor-render-${videoId}` });
    } else if (record.job === EditorJob.UPLOAD) {
      // The file is at the scheduler. The post is made with the words that
      // were on the card when Publish was pressed, kept with the job.
      setPhase(EditorPhase.PUBLISHING);
      setProgress(null);
      const held = keep(await publishVideo(videoId, record.card));
      // A post the scheduler failed at once is on the card; it is not news to send to a person elsewhere.
      if (held.publish?.state !== PublishState.FAILED && noticesRef.current?.published) notifyIfAway({ ...noticesRef.current.published, tag: `editor-publish-${videoId}` });
    }
  }, [videoId, keep]);

  const follow = useCallback(async (record) => {
    const step = stepOf(record.job);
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
        if (error.code !== JobCode.CANCELLED && error.code !== JobCode.LOST) setProblem(jobProblem(step, error));
        return;
      }
      if (step === PUBLISH_STEP || error?.reason === EditorRefusal.STALE || error?.reason === EditorRefusal.HAS_CUTS) keep(await getVideo(videoId).catch(() => videoRef.current));
      setProblem(apiProblem(step, error));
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
    setProblem(error instanceof JobError ? jobProblem(step, error) : apiProblem(step, error));
  }, [idle]);

  /**
   * Get the recording's words on whichever of the person's keys can, then ask
   * for a cut list. Joins the run this tab left going, if there is one; where
   * the person has gone by the time the words are in, the list waits for them
   * to ask.
   */
  const transcribe = useCallback(async (level, marks) => {
    const current = videoRef.current;
    if (!current || jobRef.current) return;
    setProblem(null);
    setPhase(EditorPhase.TRANSCRIBING);
    setProgress(null);
    setStartedAt(Date.now());
    let step = TRANSCRIBE_STEP;
    try {
      const recording = { grantId: current.folder.grant_id, path: current.path, level };
      keep(await transcribeRecording(videoId, recording, { onProgress: setProgress, signal: leaving.current?.signal }));
      // A key finished what this computer could not: she allowed it, and is told.
      setFellBack(fellBackTo(videoId) ?? "");
      step = "propose";
      setPhase(EditorPhase.PROPOSING);
      // Whether the words were placed is kept, so the card that lists the steps keeps the one it showed.
      setProgress((last) => (last?.edges ? { edges: true } : null));
      keep(await proposeCut(videoId, level, marks));
      idle();
    } catch (error) {
      if (error instanceof JobError && error.code === JobCode.DETACHED) return;
      if (error instanceof JobError && error.code === JobCode.CANCELLED) return idle();
      refuse(step, error);
    }
  }, [videoId, keep, idle, refuse]);

  /**
   * Ask for a cut list at `level`. It replaces the list on screen and cuts nothing. `marks` are the
   * moments the person marked while they recorded, in milliseconds (`markTimes` in `lib/editor.js`).
   */
  const propose = useCallback(async (level, marks) => {
    if (!videoRef.current || jobRef.current) return;
    clearTimeout(saveTimer.current);
    draft.current = null;
    setProblem(null);
    setPhase(EditorPhase.PROPOSING);
    try {
      keep(await proposeCut(videoId, level, marks));
      idle();
    } catch (error) {
      refuse("propose", error);
    }
  }, [videoId, keep, idle, refuse]);

  /** The person pressed Apply: compile the list on screen here, then record it. Resolves whether it is applied. */
  const apply = useCallback(async () => {
    if (!videoRef.current || jobRef.current) return false;
    setProblem(null);
    setPhase(EditorPhase.APPLYING);
    try {
      const current = await flush();
      if (!current) {
        idle();
        return false;
      }
      await follow(await begin(EditorJob.CUT, cutRequest(current, { wordKeys: helperWordKeys() }), { listId: current.list_id }));
    } catch (error) {
      refuse(EditorJob.CUT, error);
    }
    return appliedIsCurrent(videoRef.current);
  }, [flush, begin, follow, refuse]);

  /** Render the applied list beside the recording, under the first free name. */
  const render = useCallback(async () => {
    const current = videoRef.current;
    if (!current?.applied || jobRef.current) return;
    for (let n = 1; n <= RENDER_NAMES; n += 1) {
      try {
        const record = await begin(EditorJob.RENDER, renderRequest(current, renderOut(current.path, n), { wordKeys: helperWordKeys(), captions: helperWritesCaptions(), draw: Boolean(captionWords(current.transcript?.captions, helperCaptions())) }));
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
    cancelTranscription(videoId);
    const record = jobRef.current;
    if (record) await cancelJob(record.jobId);
  }, [videoId]);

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

  // ---- publishing ---------------------------------------------------------

  /** Ask where the video can go. Also learns whether a post still going up has landed. */
  const loadOutlets = useCallback(async () => {
    try {
      const { publish: held, ...rest } = await publishOptions(videoId);
      setOutlets(rest);
      if (videoRef.current) keep({ ...videoRef.current, publish: held });
    } catch {
      setOutlets((prev) => prev || { destinations: [], carriers: [], connected: [], failed: true });
    }
  }, [videoId, keep]);

  /**
   * The person pressed Publish: measure the file, ask where it goes, send it
   * from this computer, then ask for the post. `account` is a destination's
   * `link_id`; the words come from the kit as the card showed them, and
   * `thumbnail` is the frame it showed picked (base64 JPEG), or nothing.
   * `captions` is the language the card showed for the render's caption
   * file, where that file goes too; the file is read here, off this computer.
   */
  const publish = useCallback(async ({ account, visibility, thumbnail, captions }) => {
    const current = videoRef.current;
    if (!current?.render?.out || jobRef.current || phase) return;
    setProblem(null);
    setPhase(EditorPhase.UPLOADING);
    setProgress(null);
    try {
      const { title, description, tags } = publishCard(current);
      const path = current.render.out;
      // Read before the long send, so the post is asked for with what was there when Publish was pressed.
      // A file that has gone since the render is no reason to stop: the video goes without it.
      // Only the video's own caption file is read (`captionFileOn`), never another path a record names.
      const srt = captions ? captionFileOn(current.render) : null;
      const said = srt ? await readText(current.folder.grant_id, srt, { maxBytes: CAPTION_FILE_MAX_BYTES }) : null;
      const measured = await runJob({ job: EditorJob.PROBE, grantId: current.folder.grant_id, request: { path } }, { signal: leaving.current?.signal });
      const { ticket, video: held } = await uploadTicket(videoId, account, measured.bytes);
      keep(held);
      // The address goes to the shell once and is not remembered with the job.
      const card = { title, description, tags, visibility, ...(thumbnail ? { thumbnail } : {}), ...(said ? { captions: { text: said, language: captions } } : {}) };
      await follow(await begin(EditorJob.UPLOAD, { path, url: ticket.url, headers: ticket.headers }, { card }));
    } catch (error) {
      if (error instanceof JobError && error.code === JobCode.DETACHED) return;
      refuse(PUBLISH_STEP, error);
    }
  }, [videoId, phase, keep, begin, follow, refuse]);

  // A post that is still going up at the platform is asked about now and
  // then, while the page is being looked at.
  const goingUp = video?.publish?.state === PublishState.PUBLISHING;
  useEffect(() => {
    if (!goingUp) return undefined;
    return pollWhileVisible(loadOutlets, LANDED_POLL_MS);
  }, [goingUp, loadOutlets]);

  // ---- load, and pick up a job this tab left running ---------------------

  const load = useCallback(async () => {
    setLoadError("");
    try {
      keep(await getVideo(videoId));
    } catch (error) {
      setLoadError(error?.message || "failed");
      return;
    }
    const speaking = transcribing(videoId);
    if (speaking) {
      transcribe(speaking.level);
      return;
    }
    const record = recallJob(videoId);
    if (!record || jobRef.current) return;
    jobRef.current = record;
    setPhase(PHASE_OF_JOB[record.job] || null);
    setStartedAt(record.startedAt || null);
    follow(record);
  }, [videoId, keep, follow, transcribe]);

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
    video, loadError, phase, progress, startedAt, problem, fellBack, saving, outlets,
    reload: load, dismissProblem: () => setProblem(null),
    edit, correct, transcribe, propose, apply, render, cancel, writeKit, saveKit, loadOutlets, publish,
  };
}

export default useEditorVideo;
