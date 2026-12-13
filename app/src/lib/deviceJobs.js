/**
 * An agent's video work on this computer: the render helper's jobs, started
 * and followed for a tool that waits in the cloud (`run_job` in
 * backend/agents/core/device.py, `agents/tools/video/`).
 *
 * `deviceBridge.js` hands the `job_*` calls here. They use the same shell
 * commands Editor Studio's own buttons do (`editorShell.js`), so the folder
 * grant, the pinned helper and its checked plan hold for an agent as they do
 * for the person.
 *
 * AGENT_JOBS is the line: an agent may look at a recording, cut its voice out
 * and render a new file. `transcribe` takes a key and `upload` sends a file
 * somewhere, and those two start from a person's button only.
 *
 * A render outlives one call, so it is started once and then asked about: a
 * `job_wait` is held open here until the job ends or `hold_ms` is up. The
 * shell keeps the job by its id, so a page opened again can answer for it.
 */

import { EditorJob, HelperState, JobCode, JobError, cancelJob, helperHas, helperState, startJob, watchJob } from "./editorShell.js";

export const JobOp = Object.freeze({ START: "job_start", WAIT: "job_wait", CANCEL: "job_cancel" });

/** Mirror of `DeviceJob` in backend/agents/core/device.py. */
export const AGENT_JOBS = Object.freeze([EditorJob.PROBE, EditorJob.STILLS, EditorJob.AUDIO, EditorJob.CUT, EditorJob.RENDER]);

/** This computer cannot edit video, or its helper is older than the job. */
const NO_EDITOR = "no_editor";
const HOLD_MAX_MS = 25_000;

export function isJobOp(op) {
  return Object.values(JobOp).includes(op);
}

const failed = (code) => ({ ok: false, code });

async function start(event, { invoke, supported }) {
  const { job, request } = event.args || {};
  if (!AGENT_JOBS.includes(job) || !request || typeof request !== "object") return failed(JobCode.FAILED);
  const state = await helperState({ invoke, supported });
  if (state !== HelperState.READY || !helperHas(job)) return failed(NO_EDITOR);
  return { ok: true, job_id: await startJob({ job, grantId: event.grant_id, request }, { invoke }) };
}

async function wait(event, { invoke, pollMs }) {
  const { job_id: jobId, hold_ms: holdMs } = event.args || {};
  const hold = new AbortController();
  const timer = setTimeout(() => hold.abort(), Math.min(Number(holdMs) || 0, HOLD_MAX_MS));
  let progress = null;
  try {
    const result = await watchJob(String(jobId || ""), { invoke, pollMs, signal: hold.signal, onProgress: (p) => { progress = p; } });
    return { ok: true, state: "done", result };
  } catch (error) {
    if (error instanceof JobError && error.code === JobCode.DETACHED) return { ok: true, state: "running", progress };
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/** Run one `job_*` call. Returns `{ ok, ... }`; never throws. */
export async function runDeviceJob(event, options = {}) {
  try {
    switch (event.op) {
      case JobOp.START:
        return await start(event, options);
      case JobOp.WAIT:
        return await wait(event, options);
      default:
        return { ok: await cancelJob(String(event.args?.job_id || ""), options) };
    }
  } catch (error) {
    return failed(error instanceof JobError ? error.code : JobCode.FAILED);
  }
}
