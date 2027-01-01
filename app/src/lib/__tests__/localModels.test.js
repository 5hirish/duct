import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LocalCode,
  cancelLocalModel,
  downloadLocalModel,
  edgesToGet,
  offerEdgesFirst,
  fallbackAllowed,
  fetchLocalModels,
  hearLocally,
  adoptReadyModels,
  loadLocalPrefs,
  placeFor,
  placeLocally,
  readLocalModels,
  readyEdgesModel,
  readySpeechModel,
  removeLocalModel,
  removeLocalSetUp,
  sampled,
  saveLocalFallback,
  saveLocalUse,
  secondsLeft,
  setUpLocalModel,
  speechSetUp,
  speechStaysHere,
  stopLocalModel,
  watchLocalModels,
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

// What the browser keeps of her choices, for a test: a `window` with storage
// that starts empty, taken away again after. Returns what is stored.
function aBrowser() {
  const stored = {};
  beforeEach(() => {
    for (const key of Object.keys(stored)) delete stored[key];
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
  return stored;
}

describe("what she chose for this computer", () => {
  const stored = aBrowser();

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

  it("takes a set-up as her choice of this computer, from the press, and a stop as taking it back", async () => {
    const invoke = vi.fn(async (command) => ({ ok: true, code: null, model: { ...ROW, state: command === "local_model_get" ? "downloading" : "absent" } }));
    await setUpLocalModel(ROW, { invoke });
    // Saved before the files land: a recording now waits for this computer.
    expect(loadLocalPrefs().use).toEqual({ transcripts: "mac" });
    expect(speechStaysHere()).toBe(true);
    await stopLocalModel(ROW, { invoke });
    expect(loadLocalPrefs().use).toEqual({});
    // A stop the shell refused leaves the choice as she set it.
    saveLocalUse("transcripts", "mac");
    await stopLocalModel(ROW, { invoke: async () => ({ ok: false, code: "failed" }) });
    expect(loadLocalPrefs().use).toEqual({ transcripts: "mac" });
  });

  it("adopts a ready model nobody chose, and leaves a choice alone", () => {
    expect(adoptReadyModels({ models: [ROW] }).use).toEqual({ transcripts: "mac" });
    expect(loadLocalPrefs().use).toEqual({ transcripts: "mac" });
    saveLocalUse("transcripts", "online");
    expect(adoptReadyModels({ models: [ROW] }).use).toEqual({ transcripts: "online" });
    saveLocalUse("transcripts", "");
    expect(adoptReadyModels({ models: [{ ...ROW, state: "downloading" }] }).use).toEqual({});
    expect(adoptReadyModels(null).use).toEqual({});
  });

  it("says the sound stays here only while she uses this computer and has not let a key finish", () => {
    expect(speechStaysHere()).toBe(false);
    saveLocalUse("transcripts", "mac");
    expect(speechStaysHere()).toBe(true);
    saveLocalFallback("transcripts", true);
    expect(speechStaysHere()).toBe(false);
    saveLocalFallback("transcripts", false);
    saveLocalUse("transcripts", "online");
    expect(speechStaysHere()).toBe(false);
  });

  it("tells the page a choice even when the browser will not keep it", () => {
    window.localStorage.setItem = () => { throw new Error("private mode"); };
    saveLocalFallback("transcripts", true);
    expect(window.dispatchEvent).toHaveBeenCalledWith(expect.objectContaining({ detail: { use: {}, fallback: { transcripts: true } } }));
  });
});

describe("the one rule for where a job runs", () => {
  it("puts this computer first once it can, unless she chose online and online can", () => {
    expect(placeFor({ hereReady: true, onlineReady: true })).toMatchObject({ place: "mac", blocked: false });
    expect(placeFor({ use: "online", hereReady: true, onlineReady: true })).toMatchObject({ place: "online" });
    // Online chosen and no key can: the computer still does it.
    expect(placeFor({ use: "online", hereReady: true, onlineReady: false })).toMatchObject({ place: "mac" });
    expect(placeFor({ onlineReady: true })).toMatchObject({ place: "online", blocked: false });
    expect(placeFor({})).toMatchObject({ place: "", blocked: false });
  });

  it("stops, and says which, when she chose this computer and it cannot or will not say", () => {
    expect(placeFor({ use: "mac", onlineReady: true })).toEqual({ place: "", blocked: true, why: "not_ready" });
    expect(placeFor({ hereKnown: false, onlineReady: true })).toEqual({ place: "", blocked: true, why: "unknown" });
    // She said a recording may go online: then it does, and nothing is blocked.
    expect(placeFor({ use: "mac", onlineReady: true, mayFallBack: true })).toMatchObject({ place: "online", blocked: false });
    expect(placeFor({ use: "online", hereKnown: false, onlineReady: true })).toMatchObject({ place: "online", blocked: false });
  });
});

describe("how long a download has left", () => {
  it("waits for two seconds of it before guessing", () => {
    expect(secondsLeft([], 1000)).toBeNull();
    expect(secondsLeft([{ at: 0, done: 0 }, { at: 1000, done: 100 }], 1000)).toBeNull();
    // 100 bytes a second, 700 to go.
    expect(secondsLeft([{ at: 0, done: 100 }, { at: 2000, done: 300 }], 1000)).toBe(7);
    // Stalled: no number is better than one that only grows.
    expect(secondsLeft([{ at: 0, done: 300 }, { at: 3000, done: 300 }], 1000)).toBeNull();
  });

  it("reads the speed over the last few seconds only", () => {
    let samples = [];
    for (const [at, done] of [[0, 0], [5000, 50], [9000, 450], [10_000, 550]]) samples = sampled(samples, at, done);
    // The slow start has aged out: 500 bytes over the last 5 seconds.
    expect(samples.map((sample) => sample.at)).toEqual([5000, 9000, 10_000]);
    expect(secondsLeft(samples, 1050)).toBe(5);
  });
});

describe("watching this computer's models", () => {
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

  it("keeps the last answer when one ask fails, and goes on asking", async () => {
    const answers = [{ supported: true, models: [{ ...ROW, state: "downloading", doneBytes: 10 }] }, new Error("shell"), { supported: true, models: [ROW] }];
    const read = vi.fn(async () => {
      const next = answers.shift();
      if (next instanceof Error) throw next;
      return next;
    });
    const heard = [];
    const watch = watchLocalModels((answer) => heard.push(answer?.models[0].state ?? null), { read });
    await tick();
    await watch.refresh();
    await watch.refresh();
    watch.stop();
    // The failed ask told the page nothing: no card vanished, and the next ask still ran.
    expect(heard).toEqual(["downloading", "ready"]);
    expect(read).toHaveBeenCalledTimes(3);
  });

  it("says there is nothing here when the first ask fails, so the page is not left waiting", async () => {
    const heard = [];
    const watch = watchLocalModels((answer) => heard.push(answer), { read: async () => { throw new Error("shell"); } });
    await tick();
    watch.stop();
    expect(heard).toEqual([null]);
  });
});

describe("one set-up in two parts", () => {
  const SPEECH = { id: "parakeet-v3", job: "transcripts", state: "absent", bytes: 660, doneBytes: 0, error: null, chained: false };
  const EDGES = { id: "wav2vec2-base-960h", job: "word_edges", state: "absent", bytes: 378, doneBytes: 0, error: null, chained: false };
  const local = (speech, edges) => ({ supported: true, models: [{ ...SPEECH, ...speech }, ...(edges === null ? [] : [{ ...EDGES, ...edges }])] });
  const ready = { state: "ready", doneBytes: 660 };

  const stored = aBrowser();
  const forget = () => delete stored.duct_local_models;

  it("holds one recording at its card, once, on a computer that could have cleaner cuts", () => {
    // Her transcripts work here and the second download is not here: the first recording waits, so the offer is seen.
    expect(offerEdgesFirst(local(ready))).toBe(true);
    // Once. The next recording starts by itself, as every one did before.
    expect(offerEdgesFirst(local(ready))).toBe(false);
    delete stored.duct_edges_offered;
    // Nothing to offer: both here, no transcripts here yet, the second already on its way with the set-up,
    // a shell from before it, no desktop app. None of these uses up the one time.
    for (const none of [local(ready, ready), local(), local(ready, { state: "downloading", chained: true }), local(ready, null), null]) expect(offerEdgesFirst(none)).toBe(false);
    expect(stored.duct_edges_offered).toBeUndefined();
    // A download she stopped or that failed is still an offer.
    expect(offerEdgesFirst(local(ready, { state: "failed", doneBytes: 40, error: "offline" }))).toBe(true);
    // Where nothing can be kept, a recording is never held: it would be held every time.
    delete stored.duct_edges_offered;
    window.localStorage.setItem = () => { throw new Error("full"); };
    expect(offerEdgesFirst(local(ready))).toBe(false);
  });

  it("is one row to download: both parts' size until both are here", () => {
    // Nothing here yet: one button, one size.
    expect(speechSetUp(local())).toMatchObject({ id: "parakeet-v3", job: "transcripts", state: "absent", bytes: 1038, doneBytes: 0 });
    expect(speechSetUp(local({ state: "downloading", doneBytes: 281 }))).toMatchObject({ state: "downloading", bytes: 1038, doneBytes: 281 });
    // The first is whole and the shell brought the second: still one download, and not ready.
    const second = local(ready, { state: "downloading", doneBytes: 100, chained: true });
    expect(speechSetUp(second)).toMatchObject({ state: "downloading", bytes: 1038, doneBytes: 760 });
    expect(readySpeechModel(second)).toBeNull();
    expect(edgesToGet(second)).toBeNull();
    // Stopped part-way or failed, with what arrived of both.
    expect(speechSetUp(local({ state: "failed", doneBytes: 120, error: "offline" }))).toMatchObject({ state: "failed", error: "offline", bytes: 1038, doneBytes: 120 });
    // All here: the transcript model's own row, and nothing more to offer.
    const whole = local(ready, { state: "ready", doneBytes: 378 });
    expect(speechSetUp(whole)).toEqual(whole.models[0]);
    expect(edgesToGet(whole)).toBeNull();
    expect(readyEdgesModel(whole).id).toBe("wav2vec2-base-960h");
    // A shell that has only the one model is as it always was.
    const older = local({ state: "downloading", doneBytes: 281 }, null);
    expect(speechSetUp(older)).toEqual(older.models[0]);
    expect(edgesToGet(local(ready, null))).toBeNull();
    expect(readyEdgesModel(older)).toBeNull();
    expect(speechSetUp(null)).toBeNull();
    expect(speechSetUp({ supported: true, models: [EDGES] })).toBeNull();
  });

  it("offers the second part by itself only to someone whose transcripts already work here", () => {
    // Set up before the second part existed: transcripts work, and the rest is one more download.
    const before = local(ready);
    expect(readySpeechModel(before).id).toBe("parakeet-v3");
    expect(speechSetUp(before)).toEqual(before.models[0]);
    expect(edgesToGet(before)).toMatchObject({ id: "wav2vec2-base-960h", state: "absent" });
    // She pressed for it: it is still hers to see arrive and to stop, and her transcripts still work.
    const getting = local(ready, { state: "downloading", doneBytes: 120 });
    expect(edgesToGet(getting)).toMatchObject({ state: "downloading", doneBytes: 120 });
    expect(readySpeechModel(getting).id).toBe("parakeet-v3");
    expect(speechSetUp(getting).state).toBe("ready");
    expect(edgesToGet(local(ready, { state: "failed", error: "no_space" }))).toMatchObject({ state: "failed" });
    // No transcripts here yet: there is nothing to add to, only the one set-up.
    expect(edgesToGet(local())).toBeNull();
    expect(edgesToGet(local({ state: "downloading" }))).toBeNull();
  });

  it("goes on with whichever part is missing, and stops whichever is arriving", async () => {
    const asked = [];
    const invoke = async (command, { id }) => {
      asked.push(`${command} ${id}`);
      return { ok: true, code: null, model: null };
    };
    // A press on the set-up asks for the first part; the shell brings the second.
    await setUpLocalModel(speechSetUp(local()), { invoke });
    expect(loadLocalPrefs().use.transcripts).toBe("mac");
    // The first is whole and the second stopped: resuming asks for the second.
    const half = { ...SPEECH, ...ready, parts: [{ ...SPEECH, ...ready }, { ...EDGES, doneBytes: 100 }] };
    await setUpLocalModel(half, { invoke });
    // The second part by itself is no choice of a place: none is saved for it.
    forget();
    await setUpLocalModel({ ...EDGES }, { invoke });
    expect(loadLocalPrefs().use).toEqual({});
    expect(asked).toEqual(["local_model_get parakeet-v3", "local_model_get wav2vec2-base-960h", "local_model_get wav2vec2-base-960h"]);

    // Stop during the first part: her choice of this computer goes with it.
    // The second is stopped too, in case the shell began it since the page last asked.
    asked.length = 0;
    saveLocalUse("transcripts", "mac");
    await stopLocalModel(speechSetUp(local({ state: "downloading", doneBytes: 281 })), { invoke });
    expect(loadLocalPrefs().use.transcripts).toBeUndefined();
    // Stop during the second: it is the second that stops, and her transcripts stay here.
    saveLocalUse("transcripts", "mac");
    await stopLocalModel(speechSetUp(local(ready, { state: "downloading", doneBytes: 100, chained: true })), { invoke });
    expect(loadLocalPrefs().use.transcripts).toBe("mac");
    await stopLocalModel({ ...EDGES, state: "downloading" }, { invoke });
    expect(loadLocalPrefs().use.transcripts).toBe("mac");
    expect(asked).toEqual(["local_model_cancel parakeet-v3", "local_model_cancel wav2vec2-base-960h", "local_model_cancel wav2vec2-base-960h", "local_model_cancel wav2vec2-base-960h"]);
  });

  it("is removed as one, and a ready second part is nobody's choice of a place", async () => {
    const asked = [];
    const invoke = async (command, { id }) => {
      asked.push(id);
      return { ok: id !== "refused", code: id === "refused" ? "busy" : null, model: null };
    };
    const whole = local(ready, { state: "ready", doneBytes: 378 });
    expect(await removeLocalSetUp("parakeet-v3", whole, { invoke })).toMatchObject({ ok: true });
    // Part of the second is here: it goes too, or it is 100 MB nobody can see.
    await removeLocalSetUp("parakeet-v3", local(ready, { doneBytes: 100 }), { invoke });
    // Nothing of the second is here, or the shell has none: only the one is asked for.
    await removeLocalSetUp("parakeet-v3", local(ready), { invoke });
    await removeLocalSetUp("parakeet-v3", local(ready, null), { invoke });
    expect(asked).toEqual(["parakeet-v3", "wav2vec2-base-960h", "parakeet-v3", "wav2vec2-base-960h", "parakeet-v3", "parakeet-v3"]);
    // Refused (it is hearing a recording): the second stays with it.
    asked.length = 0;
    const busy = { supported: true, models: [{ ...SPEECH, ...ready, id: "refused" }, { ...EDGES, state: "ready" }] };
    expect(await removeLocalSetUp("refused", busy, { invoke })).toMatchObject({ ok: false, code: "busy" });
    expect(asked).toEqual(["refused"]);

    expect(adoptReadyModels(whole).use).toEqual({ transcripts: "mac" });
  });
});

describe("a piece's words put on their real edges", () => {
  const words = [{ text: "um", start: 0.4, end: 0.6, extra: "not sent" }];
  const piece = { grantId: "g1", path: ".duct/piece-000.mp3", model: "wav2vec2-base-960h", words };

  it("hands over the piece and its words, and asks about the job as it does a transcript's", async () => {
    const views = [{ state: "running", done: 1, total: 10 }, { state: "done", model: "edges (this computer)", words: [{ text: "um", start: 0.46, end: 0.71 }] }];
    const invoke = vi.fn(async (command) => (command === "local_edges_start" ? { ok: true, code: null, job: "j2" } : views.shift()));
    expect(await placeLocally(piece, { invoke, pollMs: 0 })).toEqual({ model: "edges (this computer)", words: [{ text: "um", start: 0.46, end: 0.71 }] });
    // A word is its text and two times: nothing else a caller holds goes to the shell.
    expect(invoke).toHaveBeenCalledWith("local_edges_start", { grantId: "g1", path: ".duct/piece-000.mp3", model: "wav2vec2-base-960h", words: [{ text: "um", start: 0.4, end: 0.6 }] });
    expect(invoke).toHaveBeenCalledWith("local_speech_job", { job: "j2" });
  });

  it("says when the words are best left as they were, and when the shell is too old to know how", async () => {
    const unclear = async (command) => (command === "local_edges_start" ? { ok: true, code: null, job: "j2" } : { state: "failed", error: "unclear" });
    await expect(placeLocally(piece, { invoke: unclear, pollMs: 0 })).rejects.toMatchObject({ code: LocalCode.UNCLEAR });
    const old = async () => { throw new Error("command local_edges_start not found"); };
    await expect(placeLocally(piece, { invoke: old, pollMs: 0 })).rejects.toMatchObject({ code: LocalCode.FAILED });
    const stopping = vi.fn(async (command) => (command === "local_edges_start" ? { ok: true, code: null, job: "j2" } : { state: "running" }));
    await expect(placeLocally(piece, { invoke: stopping, pollMs: 0, cancelled: () => true })).rejects.toMatchObject({ code: LocalCode.CANCELLED });
    expect(stopping).toHaveBeenCalledWith("local_speech_cancel", { job: "j2" });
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
