import { describe, expect, it, vi } from "vitest";

import { AGENT_JOBS, runDeviceJob } from "../deviceJobs.js";
import { EditorJob } from "../editorShell.js";

const supported = async () => true;
const READY = { ready: true, jobs: Object.values(EditorJob) };

/** A shell that answers each command from `answers`. */
function shell(answers) {
  return vi.fn(async (command) => {
    const answer = answers[command];
    return typeof answer === "function" ? answer() : answer;
  });
}

const start = (job, over = {}) => ({ op: "job_start", grant_id: "g1", args: { job, request: { path: "talk.mp4" }, ...over } });

describe("an agent's jobs on this computer", () => {
  it("starts one in the folder the call names", async () => {
    const invoke = shell({ editor_status: READY, editor_start: { ok: true, job_id: "j1" } });
    expect(await runDeviceJob(start("probe"), { invoke, supported })).toEqual({ ok: true, job_id: "j1" });
    expect(invoke).toHaveBeenLastCalledWith("editor_start", { request: { job: "probe", grant_id: "g1", request: { path: "talk.mp4" } } });
  });

  it("never starts a job that sends a file out or takes a key", async () => {
    expect(AGENT_JOBS).not.toContain(EditorJob.UPLOAD);
    for (const job of [EditorJob.UPLOAD, "transcribe", "rm"]) {
      const invoke = shell({ editor_status: READY, editor_start: { ok: true, job_id: "j1" } });
      expect(await runDeviceJob(start(job), { invoke, supported })).toEqual({ ok: false, code: "failed" });
      expect(invoke).not.toHaveBeenCalled();
    }
  });

  it("says the editor is missing where the shell or its helper is older than the job", async () => {
    const old = shell({ editor_status: { ready: true, jobs: ["probe", "render"] } });
    expect(await runDeviceJob(start("stills"), { invoke: old, supported })).toEqual({ ok: false, code: "no_editor" });
    expect(await runDeviceJob(start("probe"), { invoke: old, supported: async () => false })).toEqual({ ok: false, code: "no_editor" });
  });

  it("holds a wait until the job ends, or says it is still running", async () => {
    let asked = 0;
    const invoke = shell({ editor_job: () => (++asked < 3 ? { state: "running", progress: { done: asked } } : { state: "done", result: { out: "a.mp4" } }) });
    const wait = (hold) => ({ op: "job_wait", args: { job_id: "j1", hold_ms: hold } });
    expect(await runDeviceJob(wait(5000), { invoke, pollMs: 1 })).toEqual({ ok: true, state: "done", result: { out: "a.mp4" } });
    const busy = shell({ editor_job: { state: "running", progress: { done: 4 } } });
    expect(await runDeviceJob(wait(15), { invoke: busy, pollMs: 2 })).toEqual({ ok: true, state: "running", progress: { done: 4 } });
  });

  it("gives a job's own ending as its code", async () => {
    const wait = { op: "job_wait", args: { job_id: "j1", hold_ms: 1000 } };
    expect(await runDeviceJob(wait, { invoke: shell({ editor_job: { state: "error", code: "exists" } }) })).toEqual({ ok: false, code: "exists" });
    expect(await runDeviceJob(wait, { invoke: shell({ editor_job: null }) })).toEqual({ ok: false, code: "lost" });
  });

  it("stops one when the turn is stopped", async () => {
    const invoke = shell({ editor_cancel: true });
    expect(await runDeviceJob({ op: "job_cancel", args: { job_id: "j1" } }, { invoke })).toEqual({ ok: true });
    expect(invoke).toHaveBeenCalledWith("editor_cancel", { jobId: "j1" });
  });
});
