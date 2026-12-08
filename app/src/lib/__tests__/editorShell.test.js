import { describe, expect, it, vi } from "vitest";
import {
  HelperState,
  JobCode,
  JobError,
  cancelJob,
  editorSupported,
  helperState,
  listRecordings,
  runJob,
  startJob,
  watchJob,
} from "../editorShell.js";

const yes = async () => true;

describe("whether this window can edit video", () => {
  it("goes by the shell's capability, not by being a shell", async () => {
    expect(await editorSupported(async () => ({ capabilities: { editorStudio: true } }))).toBe(true);
    expect(await editorSupported(async () => ({ capabilities: { attachedFolders: true } }))).toBe(false);
    expect(await editorSupported(async () => null)).toBe(false);
    expect(await editorSupported(async () => { throw new Error("no shell"); })).toBe(false);
  });

  it("says why the helper is not ready, and never guesses a reason", async () => {
    expect(await helperState({ supported: async () => false })).toBe(HelperState.NO_DESKTOP);
    expect(await helperState({ supported: yes, invoke: async () => ({ ready: true }) })).toBe(HelperState.READY);
    expect(await helperState({ supported: yes, invoke: async () => ({ ready: false, reason: "no_ffmpeg" }) })).toBe(HelperState.NO_FFMPEG);
    expect(await helperState({ supported: yes, invoke: async () => ({ ready: false, reason: "something new" }) })).toBe(HelperState.FAILED);
    expect(await helperState({ supported: yes, invoke: async () => { throw new Error("gone"); } })).toBe(HelperState.FAILED);
  });
});

describe("a job", () => {
  it("starts in the granted folder with the plan as sent", async () => {
    const invoke = vi.fn(async () => ({ ok: true, job_id: "j1" }));
    expect(await startJob({ job: "probe", grantId: "g1", request: { path: "a.mov" } }, { invoke })).toBe("j1");
    expect(invoke).toHaveBeenCalledWith("editor_start", { request: { job: "probe", grant_id: "g1", request: { path: "a.mov" } } });
  });

  it("is refused with a code the page has words for", async () => {
    await expect(startJob({ job: "probe", grantId: "g1" }, { invoke: async () => ({ ok: false, code: "revoked" }) })).rejects.toMatchObject({ code: JobCode.REVOKED });
    await expect(startJob({ job: "probe", grantId: "g1" }, { invoke: async () => ({ ok: false, code: "bad_plan" }) })).rejects.toMatchObject({ code: JobCode.FAILED });
    await expect(startJob({ job: "probe", grantId: "g1" }, { invoke: async () => { throw new Error("x"); } })).rejects.toBeInstanceOf(JobError);
  });

  it("is followed to its result, with its progress on the way", async () => {
    const views = [
      { state: "running", progress: { stage: "audio", done: 1, total: 4 } },
      { state: "running", progress: { stage: "transcribe", done: 2, total: 4 } },
      { state: "done", result: { seconds: 12 } },
    ];
    const invoke = vi.fn(async (command) => (command === "editor_start" ? { ok: true, job_id: "j1" } : views.shift()));
    const seen = [];
    const started = [];
    const result = await runJob({ job: "transcribe", grantId: "g1", request: {} }, { invoke, pollMs: 0, onProgress: (p) => seen.push(p.stage), onStart: (id) => started.push(id) });
    expect(result).toEqual({ seconds: 12 });
    expect(seen).toEqual(["audio", "transcribe"]);
    expect(started).toEqual(["j1"]);
  });

  it("ends as its own code when it fails, is cancelled, or the shell forgot it", async () => {
    const ending = (view) => watchJob("j1", { invoke: async () => view, pollMs: 0 });
    await expect(ending({ state: "error", code: "bad_key", where: "key", message: "OpenRouter did not accept this key" })).rejects.toMatchObject({ code: JobCode.BAD_KEY, where: "key" });
    await expect(ending({ state: "error", code: "something new" })).rejects.toMatchObject({ code: JobCode.FAILED });
    await expect(ending({ state: "cancelled" })).rejects.toMatchObject({ code: JobCode.CANCELLED });
    await expect(ending({ state: "unknown" })).rejects.toMatchObject({ code: JobCode.LOST });
  });

  it("stops being followed without being stopped", async () => {
    const leaving = new AbortController();
    const invoke = vi.fn(async () => {
      leaving.abort();
      return { state: "running" };
    });
    await expect(watchJob("j1", { invoke, pollMs: 0, signal: leaving.signal })).rejects.toMatchObject({ code: JobCode.DETACHED });
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it("can be stopped, and a shell that cannot answer reads as not stopped", async () => {
    expect(await cancelJob("j1", { invoke: async () => true })).toBe(true);
    expect(await cancelJob("j1", { invoke: async () => { throw new Error("x"); } })).toBe(false);
  });
});

describe("the recordings in a folder", () => {
  it("finds video and audio at any depth and in any case, without the helper's working files", async () => {
    const tree = ["takes/Demo.MOV", "b-roll/city.mp4", ".duct/audio/abc/piece-000.mp3", "notes.md", "voice.m4a", "takes"];
    const invoke = vi.fn(async (_command, { request }) => {
      // The shell's glob, near enough: a class per letter, `*` crossing folders.
      const re = new RegExp(`^${request.args.pattern.replace(".", "\\.").replace("*", ".*")}$`);
      return { ok: true, matches: tree.filter((p) => re.test(p)).map((path) => ({ path, is_dir: path === "takes" })), truncated: false };
    });
    const { files, truncated } = await listRecordings("g1", { invoke });
    expect(files).toEqual(["b-roll/city.mp4", "takes/Demo.MOV", "voice.m4a"]);
    expect(truncated).toBe(false);
    expect(invoke.mock.calls[0][1].request).toMatchObject({ op: "glob", grant_id: "g1", path: "" });
    expect(invoke.mock.calls.map((c) => c[1].request.args.pattern)).toContain("*.[mM][oO][vV]");
  });

  it("says when the folder is no longer granted", async () => {
    await expect(listRecordings("g1", { invoke: async () => ({ ok: false, code: "revoked" }) })).rejects.toMatchObject({ code: JobCode.REVOKED });
    await expect(listRecordings("g1", { invoke: async () => { throw new Error("x"); } })).rejects.toMatchObject({ code: JobCode.FAILED });
  });
});
