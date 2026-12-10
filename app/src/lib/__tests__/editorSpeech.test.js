import { describe, expect, it, vi } from "vitest";
import { JobCode } from "../editorShell.js";
import { cancelTranscription, ownedWords, transcribeRecording, transcribing } from "../editorSpeech.js";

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
const go = (id, over = {}) => transcribeRecording(id, RECORDING, { invoke: shell(), save, pollMs: 0, ask: async () => ({ model: "m", words: [] }), ...over });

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

  it("gives a word cut at an edge to the one piece that heard it whole", () => {
    const [first, last] = PIECES;
    expect(ownedWords(first, [{ text: "edge", start: 299.8, end: 300.4 }])).toEqual([]);
    expect(ownedWords(last, [{ text: "edge", start: 1.3, end: 1.9 }])).toEqual([{ text: "edge", startMs: 299_800, endMs: 300_400 }]);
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
