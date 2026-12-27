import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LocalCode,
  cancelLocalModel,
  downloadLocalModel,
  fallbackAllowed,
  fetchLocalModels,
  hearLocally,
  loadLocalPrefs,
  readLocalModels,
  readySpeechModel,
  removeLocalModel,
  saveLocalFallback,
  saveLocalUse,
} from "../localModels.js";

const able = async () => ({ capabilities: { localModels: true } });
const ROW = { id: "parakeet-v3", job: "transcripts", state: "ready", bytes: 660_162_990, doneBytes: 660_162_990 };

describe("this computer's models", () => {
  it("is null in a browser, an older shell, or a computer that cannot run one", async () => {
    const invoke = vi.fn(async () => ({ supported: true, models: [ROW] }));
    expect(await fetchLocalModels({ invoke, shellInfo: async () => null })).toBeNull();
    expect(await fetchLocalModels({ invoke, shellInfo: async () => ({ capabilities: {} }) })).toBeNull();
    expect(invoke).not.toHaveBeenCalled();
    expect(await fetchLocalModels({ invoke: async () => ({ supported: false, models: [] }), shellInfo: able })).toBeNull();
    // A shell that throws is a card that does not appear, never a broken page.
    expect(await fetchLocalModels({ invoke: async () => { throw new Error("x"); }, shellInfo: able })).toBeNull();
    expect((await fetchLocalModels({ invoke, shellInfo: able })).models).toEqual([ROW]);
  });

  it("throws, for a caller deciding where a recording goes, when a shell cannot answer", async () => {
    const invoke = vi.fn(async () => ({ supported: true, models: [ROW] }));
    const inShell = () => true;
    // No answer inside the desktop app is unknown, not "a browser": the recording must not go online on it.
    await expect(readLocalModels({ invoke, shellInfo: async () => null, inShell })).rejects.toThrow("shell_unreadable");
    await expect(readLocalModels({ invoke: async () => { throw new Error("x"); }, shellInfo: able, inShell })).rejects.toThrow("x");
    expect(invoke).not.toHaveBeenCalled();
    // A browser, and a shell that answered and has no local models, are a plain "none".
    expect(await readLocalModels({ invoke, shellInfo: async () => null, inShell: () => false })).toBeNull();
    expect(await readLocalModels({ invoke, shellInfo: async () => ({ capabilities: {} }), inShell })).toBeNull();
    expect((await readLocalModels({ invoke, shellInfo: able, inShell })).models).toEqual([ROW]);
  });

  it("names a model by its id only, and says why the shell refused", async () => {
    const invoke = vi.fn(async (command) => {
      if (command === "local_model_remove") return { ok: false, code: "busy", model: ROW };
      if (command === "local_model_get") return { ok: true, code: null, model: { ...ROW, state: "downloading" } };
      // A shell from before these commands rejects the call.
      throw new Error("command local_model_cancel not found");
    });
    expect(await downloadLocalModel("parakeet-v3", { invoke })).toEqual({ ok: true, model: { ...ROW, state: "downloading" } });
    expect(invoke).toHaveBeenCalledWith("local_model_get", { id: "parakeet-v3" });
    expect(await removeLocalModel("parakeet-v3", { invoke })).toEqual({ ok: false, code: LocalCode.BUSY, model: ROW });
    expect(await cancelLocalModel("parakeet-v3", { invoke })).toEqual({ ok: false, code: LocalCode.FAILED });
  });

  it("finds the transcript model that is ready", () => {
    expect(readySpeechModel({ models: [ROW] })).toEqual(ROW);
    expect(readySpeechModel({ models: [{ ...ROW, state: "downloading" }] })).toBeNull();
    expect(readySpeechModel(null)).toBeNull();
  });
});

describe("what she chose for this computer", () => {
  let stored;
  beforeEach(() => {
    stored = {};
    globalThis.window = {
      localStorage: { getItem: (key) => stored[key] ?? null, setItem: (key, value) => { stored[key] = value; } },
      dispatchEvent: vi.fn(),
    };
    globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
  });
  afterEach(() => {
    delete globalThis.window;
    delete globalThis.CustomEvent;
  });

  it("keeps the place per job, and forgets it when asked", () => {
    expect(loadLocalPrefs()).toEqual({ use: {}, fallback: {} });
    saveLocalUse("transcripts", "online");
    expect(loadLocalPrefs().use).toEqual({ transcripts: "online" });
    expect(window.dispatchEvent).toHaveBeenCalled();
    saveLocalUse("transcripts", "");
    expect(loadLocalPrefs().use).toEqual({});
  });

  it("keeps a job on this computer until she lets it go online", () => {
    expect(fallbackAllowed(loadLocalPrefs(), "transcripts")).toBe(false);
    expect(fallbackAllowed(saveLocalFallback("transcripts", true), "transcripts")).toBe(true);
    expect(fallbackAllowed(saveLocalFallback("transcripts", false), "transcripts")).toBe(false);
    stored.duct_local_models = "not json";
    expect(loadLocalPrefs()).toEqual({ use: {}, fallback: {} });
  });
});

describe("a piece heard on this computer", () => {
  const piece = { grantId: "g1", path: ".duct/piece-000.mp3", model: "parakeet-v3" };

  it("starts a job and asks until it is done", async () => {
    const views = [{ state: "running", done: 1, total: 5 }, { state: "done", model: "m (this computer)", words: [{ text: "um", start: 0.4, end: 0.6 }] }];
    const invoke = vi.fn(async (command) => (command === "local_speech_start" ? { ok: true, code: null, job: "j1" } : views.shift()));
    const started = vi.fn();
    expect(await hearLocally(piece, { invoke, pollMs: 0, onStart: started })).toEqual({ model: "m (this computer)", words: [{ text: "um", start: 0.4, end: 0.6 }] });
    expect(invoke).toHaveBeenCalledWith("local_speech_start", piece);
    expect(started).toHaveBeenCalledWith("j1");
  });

  it("stops the job when the run is cancelled, and carries the shell's reason", async () => {
    const invoke = vi.fn(async (command) => (command === "local_speech_start" ? { ok: true, code: null, job: "j1" } : { state: "running" }));
    await expect(hearLocally(piece, { invoke, pollMs: 0, cancelled: () => true })).rejects.toMatchObject({ code: LocalCode.CANCELLED });
    expect(invoke).toHaveBeenCalledWith("local_speech_cancel", { job: "j1" });

    const failed = async (command) => (command === "local_speech_start" ? { ok: true, code: null, job: "j1" } : { state: "failed", error: "speech_failed" });
    await expect(hearLocally(piece, { invoke: failed, pollMs: 0 })).rejects.toMatchObject({ code: LocalCode.SPEECH_FAILED });
    await expect(hearLocally(piece, { invoke: async () => ({ ok: false, code: "not_ready", job: null }), pollMs: 0 })).rejects.toMatchObject({ code: LocalCode.NOT_READY });
    // The shell forgot the job (it was restarted): a failure, not a wait.
    const lost = async (command) => (command === "local_speech_start" ? { ok: true, code: null, job: "j1" } : { state: "unknown", words: null, error: null });
    await expect(hearLocally(piece, { invoke: lost, pollMs: 0 })).rejects.toMatchObject({ code: LocalCode.FAILED });
  });
});
