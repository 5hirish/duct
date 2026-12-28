import { describe, expect, it, vi } from "vitest";
import { JobCode } from "../editorShell.js";
import { cancelTranscription, fellBackTo, ownedWords, speechPlan, transcribeRecording, transcribing } from "../editorSpeech.js";

const RECORDING = { grantId: "g1", path: "take.mov", level: "medium" };
const PIECES = [
  { index: 0, file: ".duct/piece-000.mp3", start: 0, ownStart: 0, ownEnd: 300, last: false },
  { index: 1, file: ".duct/piece-001.mp3", start: 298.5, ownStart: 300, ownEnd: 420, last: true },
];

/** A shell whose helper cuts the voice into `PIECES` and whose files hold their own name. */
function shell({ size = 900_000, audio = { state: "done", result: { seconds: 420, pieces: PIECES } } } = {}) {
  return vi.fn(async (command, args) => {
    if (command === "editor_start") return { ok: true, job_id: "j1" };
    if (command === "editor_job") return audio;
    if (command === "editor_cancel") return true;
    const { path, args: { offset, limit } } = args.request;
    return { ok: true, size, data: `[${path.slice(-7, -4)}@${offset}+${Math.min(limit, size - offset)}]` };
  });
}

const save = async (id, transcript) => ({ id, transcript });
// No model on this computer unless a test says so: a provider does the work.
const ONLINE = async () => ({ provider: "google_genai" });
const go = (id, over = {}) => transcribeRecording(id, RECORDING, { invoke: shell(), save, pollMs: 0, plan: ONLINE, ask: async () => ({ model: "m", words: [] }), ...over });

describe("a recording's words", () => {
  it("sends each piece whole and times its words on the recording", async () => {
    const sent = [];
    const ask = async (mp3) => {
      sent.push(mp3);
      return { model: "gemini-transcribe-1", words: [{ text: "um,", start: 2, end: 2.4 }] };
    };
    const seen = [];
    const video = await go("v1", { ask, onProgress: (p) => seen.push(`${p.stage} ${p.done}/${p.total}`) });
    // Two reads of a 900 KB piece, joined; the split is on a multiple of three, so the base64 joins too.
    expect(sent.sort()).toEqual(["[000@0+524286][000@524286+375714]", "[001@0+524286][001@524286+375714]"]);
    expect(524286 % 3).toBe(0);
    expect(video.transcript).toEqual({
      model: "gemini-transcribe-1",
      seconds: 420,
      captions: [
        { text: "um,", startMs: 2000, endMs: 2400 },
        { text: "um,", startMs: 300_500, endMs: 300_900 },
      ],
    });
    expect(seen.at(-1)).toBe("transcribe 2/2");
    expect(transcribing("v1")).toBeNull();
  });

  it("gives a word at an edge to the piece it starts in, which heard it whole", () => {
    const [first, last] = PIECES;
    expect(ownedWords(first, [{ text: "edge", start: 299.8, end: 300.4 }])).toEqual([{ text: "edge", startMs: 299_800, endMs: 300_400 }]);
    expect(ownedWords(last, [{ text: "edge", start: 1.3, end: 1.9 }])).toEqual([]);
  });

  it("keeps a word once when a model runs its end on into the pause after it", () => {
    const [first, last] = PIECES;
    // "okay." at 299 s, then five seconds of silence: a model that ends a word
    // where the next begins puts its middle in the next piece's range.
    expect(ownedWords(first, [{ text: "okay.", start: 299, end: 304 }])).toHaveLength(1);
    expect(ownedWords(last, [{ text: "okay.", start: 0.5, end: 5.5 }])).toEqual([]);
  });

  it("goes on when the page that started it is left, and the next one joins it", async () => {
    let answer;
    const asked = vi.fn(() => new Promise((resolve) => (answer = resolve)));
    const leaving = new AbortController();
    const one = { audio: { state: "done", result: { seconds: 60, pieces: [{ ...PIECES[0], last: true }] } } };
    const left = go("v2", { invoke: shell(one), ask: asked, signal: leaving.signal });
    await vi.waitFor(() => expect(asked).toHaveBeenCalled());
    leaving.abort();
    await expect(left).rejects.toMatchObject({ code: JobCode.DETACHED });
    expect(transcribing("v2")).toEqual(RECORDING);
    const back = go("v2", { ask: asked });
    answer({ model: "m", words: [{ text: "hello", start: 1, end: 2 }] });
    expect((await back).transcript.captions).toHaveLength(1);
    expect(asked).toHaveBeenCalledTimes(1);
  });

  it("stops on Cancel, and says why when it cannot finish", async () => {
    const asked = vi.fn(async () => {
      cancelTranscription("v3");
      return { model: "m", words: [{ text: "x", start: 0, end: 1 }] };
    });
    const saved = vi.fn(save);
    await expect(go("v3", { ask: asked, save: saved })).rejects.toMatchObject({ code: JobCode.CANCELLED });
    expect(saved).not.toHaveBeenCalled();

    await expect(go("v4")).rejects.toMatchObject({ code: JobCode.NO_SPEECH });
    const refuse = (error) => async () => { throw Object.assign(new Error("x"), error); };
    await expect(go("v5", { ask: refuse({ status: 502, reason: "no_credit" }) })).rejects.toMatchObject({ code: JobCode.NO_CREDIT });
    await expect(go("v6", { ask: refuse({ status: 500 }) })).rejects.toMatchObject({ code: JobCode.SPEECH_FAILED });
    await expect(go("v7", { ask: refuse({}) })).rejects.toMatchObject({ code: JobCode.OFFLINE });
  });
});

describe("words made on this computer", () => {
  const HERE = { models: [{ id: "parakeet-v3", job: "transcripts", state: "ready" }] };
  const prefs = (use = {}, fallback = {}) => () => ({ use, fallback });
  const server = (provider) => async () => ({ provider, label: provider, usd_per_minute: { transcribe: 0.003, cuts: 0.01 } });

  it("stops, and reads nothing, when the shell cannot say what this computer holds", async () => {
    const broken = async () => { throw new Error("shell"); };
    const plan = await speechPlan({ ask: server("xai"), local: broken, prefs: prefs() });
    expect(plan).toMatchObject({ provider: null, blocked: true });
    const invoke = vi.fn();
    expect(plan.why).toBe("unknown");
    await expect(go("u1", { invoke, ask: vi.fn(), plan: async () => plan })).rejects.toMatchObject({ code: JobCode.HERE_UNKNOWN });
    expect(invoke).not.toHaveBeenCalled();
    // She chose online, or allowed it: the provider she named does the work.
    expect(await speechPlan({ ask: server("xai"), local: broken, prefs: prefs({ transcripts: "online" }) })).toMatchObject({ provider: "xai" });
    expect(await speechPlan({ ask: server("xai"), local: broken, prefs: prefs({}, { transcripts: true }) })).toMatchObject({ provider: "xai" });
  });

  it("stops when she chose this computer and its model is not ready", async () => {
    const chose = prefs({ transcripts: "mac" });
    const downloading = async () => ({ models: [{ id: "parakeet-v3", job: "transcripts", state: "downloading" }] });
    // Her choice is not an online transcript she never asked for; the editor is told the computer could do it.
    const waiting = await speechPlan({ ask: server("xai"), local: downloading, prefs: chose });
    // The plan carries the model's row, so the card that says so can run the download in place.
    expect(waiting).toMatchObject({ provider: null, online: true, blocked: true, why: "not_ready", canHere: true, local: { id: "parakeet-v3", state: "downloading" } });
    const never = vi.fn();
    await expect(go("w1", { invoke: never, ask: never, plan: async () => waiting })).rejects.toMatchObject({ code: JobCode.HERE_NOT_READY });
    expect(never).not.toHaveBeenCalled();
    expect(await speechPlan({ ask: server("xai"), local: async () => null, prefs: chose })).toMatchObject({ provider: null, blocked: true });
    // Unless she switched going online on.
    expect(await speechPlan({ ask: server("xai"), local: downloading, prefs: prefs({ transcripts: "mac" }, { transcripts: true }) })).toMatchObject({ provider: "xai" });
    // Ready, it simply runs here.
    expect(await speechPlan({ ask: server("xai"), local: async () => HERE, prefs: chose })).toMatchObject({ here: "parakeet-v3" });
  });

  it("puts the computer first once it has a model, and prices the transcript at nothing", async () => {
    const plan = await speechPlan({ ask: server("google_genai"), local: async () => HERE, prefs: prefs() });
    // Nothing goes online until she says it may.
    expect(plan).toMatchObject({ here: "parakeet-v3", fallback: false, usd_per_minute: { transcribe: 0, cuts: 0.01 } });
    const allowed = await speechPlan({ ask: server("google_genai"), local: async () => HERE, prefs: prefs({}, { transcripts: true }) });
    expect(allowed).toMatchObject({ here: "parakeet-v3", fallback: true });
    // No key at all is still a plan: the computer needs none.
    const alone = await speechPlan({ ask: server(null), local: async () => HERE, prefs: prefs() });
    expect(alone).toMatchObject({ here: "parakeet-v3", fallback: false });
  });

  it("keeps a provider when she chose online, or the computer has nothing ready", async () => {
    const online = await speechPlan({ ask: server("xai"), local: async () => HERE, prefs: prefs({ transcripts: "online" }) });
    expect(online.here).toBeUndefined();
    // Online chosen, but no key can: the computer still does it.
    const stuck = await speechPlan({ ask: server(null), local: async () => HERE, prefs: prefs({ transcripts: "online" }) });
    expect(stuck.here).toBe("parakeet-v3");
    const empty = await speechPlan({ ask: server("xai"), local: async () => ({ models: [{ id: "parakeet-v3", job: "transcripts", state: "downloading" }] }), prefs: prefs() });
    expect(empty.here).toBeUndefined();
    expect(await speechPlan({ ask: async () => { throw new Error("down"); }, local: async () => null, prefs: prefs() })).toBeNull();
  });

  it("hears every piece here, one at a time, and sends nothing", async () => {
    const ask = vi.fn();
    const invoke = shell();
    let open = 0;
    let most = 0;
    const hear = vi.fn(async ({ grantId, path, model }) => {
      most = Math.max(most, ++open);
      await Promise.resolve();
      open -= 1;
      return { model: `${model} (this computer)`, words: [{ text: path.slice(-7, -4), start: 2, end: 3 }] };
    });
    const video = await go("h1", { invoke, ask, hear, plan: async () => ({ here: "parakeet-v3", fallback: true }) });
    expect(ask).not.toHaveBeenCalled();
    expect(most).toBe(1);
    expect(hear.mock.calls.map(([piece]) => piece)).toEqual([
      { grantId: "g1", path: ".duct/piece-000.mp3", model: "parakeet-v3" },
      { grantId: "g1", path: ".duct/piece-001.mp3", model: "parakeet-v3" },
    ]);
    // No piece was read out of the folder: the shell opens the file itself.
    expect(invoke.mock.calls.some(([command]) => command === "device_call")).toBe(false);
    expect(video.transcript.model).toBe("parakeet-v3 (this computer)");
    expect(video.transcript.captions.map((word) => word.text)).toEqual(["000", "001"]);
  });

  it("goes to a provider when the computer fails and she allowed it, and stops when she did not", async () => {
    const broken = async () => { throw Object.assign(new Error("x"), { code: "speech_failed" }); };
    const ask = vi.fn(async () => ({ model: "online", words: [{ text: "hi", start: 1, end: 2 }] }));
    const video = await go("h2", { ask, hear: broken, plan: async () => ({ here: "parakeet-v3", fallback: true }) });
    expect(video.transcript.model).toBe("online");
    expect(ask).toHaveBeenCalledTimes(2);

    const never = vi.fn();
    await expect(go("h3", { ask: never, hear: broken, plan: async () => ({ here: "parakeet-v3", fallback: false }) })).rejects.toMatchObject({ code: JobCode.SPEECH_FAILED });
    expect(never).not.toHaveBeenCalled();
    const stopped = async () => { throw Object.assign(new Error("x"), { code: "cancelled" }); };
    await expect(go("h4", { ask: never, hear: stopped, plan: async () => ({ here: "parakeet-v3", fallback: true }) })).rejects.toMatchObject({ code: JobCode.CANCELLED });
  });

  it("says once who finished the job when a provider had to, and counts where the words were made", async () => {
    const broken = async () => { throw Object.assign(new Error("x"), { code: "speech_failed" }); };
    const ask = async () => ({ model: "online", words: [{ text: "hi", start: 2, end: 3 }] });
    const made = [];
    const counted = async (id, transcript, where) => {
      made.push(where);
      return { id, transcript };
    };
    await go("f1", { ask, hear: broken, save: counted, plan: async () => ({ here: "parakeet-v3", fallback: true, fallbackLabel: "Google Gemini" }) });
    expect(made).toEqual([{ here: true, fellBack: true }]);
    expect(fellBackTo("f1")).toBe("Google Gemini");
    // Said once: the page has told her.
    expect(fellBackTo("f1")).toBeNull();
    // A run that stayed here has nothing to say.
    const fine = async ({ model }) => ({ model, words: [{ text: "hi", start: 2, end: 3 }] });
    await go("f2", { ask, hear: fine, save: counted, plan: async () => ({ here: "parakeet-v3", fallback: true, fallbackLabel: "Google Gemini" }) });
    expect(made.at(-1)).toEqual({ here: true, fellBack: false });
    expect(fellBackTo("f2")).toBeNull();
  });

  it("waits its turn when the model is busy with another recording, and never sends that piece online", async () => {
    const ask = vi.fn();
    let calls = 0;
    const hear = vi.fn(async ({ model }) => {
      // Busy twice, then free: another recording's piece was being heard.
      if (calls++ < 2) throw Object.assign(new Error("x"), { code: "busy" });
      return { model, words: [{ text: "hi", start: 2, end: 3 }] };
    });
    const one = { audio: { state: "done", result: { seconds: 60, pieces: [{ ...PIECES[0], last: true }] } } };
    const video = await go("b1", { invoke: shell(one), ask, hear, busyMs: 0, plan: async () => ({ here: "parakeet-v3", fallback: true, fallbackLabel: "Google Gemini" }) });
    expect(hear).toHaveBeenCalledTimes(3);
    expect(ask).not.toHaveBeenCalled();
    expect(video.transcript.captions).toHaveLength(1);
    expect(fellBackTo("b1")).toBeNull();
  });
});
