import { describe, expect, it, vi } from "vitest";
import { cameraOffAt, createPlayhead, cutAt, cutSpans, marksOn, momentWords, momentsOn, openRecording, pastCuts, playerSupported, wordAt } from "../recordingPlayer.js";

// Ten words, half a second each, with a two-second silence after the fifth.
const WORDS = Array.from({ length: 10 }, (_, i) => {
  const startMs = i * 500 + (i > 4 ? 2000 : 0);
  return { text: `w${i}`, startMs, endMs: startMs + 400 };
});
const cut = (first, last, extra) => ({ words: [first, last], text: "", why: "filler", ...extra });
const shell = (answer) => ({ invoke: vi.fn(async () => answer), supported: async () => true });

describe("openRecording", () => {
  it("has no player where the shell has none, and asks it nothing", async () => {
    const invoke = vi.fn();
    expect(await openRecording("g", "a.mp4", { invoke, supported: async () => false })).toBe(null);
    expect(await openRecording(null, "a.mp4", { invoke, supported: async () => true })).toBe(null);
    expect(invoke).not.toHaveBeenCalled();
    expect(await playerSupported(async () => ({ capabilities: { recorder: true } }))).toBe(false);
    expect(await playerSupported(async () => ({ capabilities: { playRecordings: true } }))).toBe(true);
    expect(await playerSupported(async () => { throw new Error("no shell"); })).toBe(false);
  });

  it("names the recording by its grant and path, and takes what plays", async () => {
    const asked = shell({
      ok: true,
      video: { url: "duct-media://localhost/g/a.mp4" },
      voice: { url: "duct-media://localhost/g/a.voice.mp4", startsAfterMs: 120 },
      camera: { url: "duct-media://localhost/g/a.camera.mov", startsAfterMs: -740.5 },
    });
    expect(await openRecording("g", "a.mp4", asked)).toEqual({
      media: {
        video: { url: "duct-media://localhost/g/a.mp4" },
        voice: { url: "duct-media://localhost/g/a.voice.mp4", startsAfterMs: 120 },
        camera: { url: "duct-media://localhost/g/a.camera.mov", startsAfterMs: -740.5 },
      },
    });
    expect(asked.invoke).toHaveBeenCalledWith("recording_open", { grantId: "g", path: "a.mp4" });
  });

  it("knows when a take's camera was switched off, and passes over what is no stretch", async () => {
    const asked = shell({
      ok: true,
      video: { url: "duct-media://localhost/g/a.mp4" },
      voice: { url: "duct-media://localhost/g/a.voice.mp4", startsAfterMs: 0, off: [[1, 2]] },
      camera: { url: "duct-media://localhost/g/a.camera.mov", startsAfterMs: -400, off: [[8000, 21500], [30000, 29000], "soon", [1, 2, 3], [-4, 9], [40000, 41000]] },
    });
    const { media } = await openRecording("g", "a.mp4", asked);
    expect(media.camera).toEqual({ url: "duct-media://localhost/g/a.camera.mov", startsAfterMs: -400, off: [[8, 21.5], [40, 41]] });
    expect(media.voice.off).toBeUndefined();
    expect([7.99, 8, 21.49, 21.5, 40.5].map((at) => cameraOffAt(media.camera, at))).toEqual([false, true, true, false, true]);
    // A camera that was never off, and a recording with none.
    expect(cameraOffAt({ url: "x", startsAfterMs: 0 }, 5)).toBe(false);
    expect(cameraOffAt(undefined, 5)).toBe(false);
  });

  it("says why in a code the page has a sentence for", async () => {
    expect(await openRecording("g", "a.mp4", shell({ ok: false, code: "not_found" }))).toEqual({ code: "not_found" });
    expect(await openRecording("g", "a.mp4", shell({ ok: false, code: "something_new" }))).toEqual({ code: "failed" });
    expect(await openRecording("g", "a.mp4", shell({ ok: true }))).toEqual({ code: "failed" });
    const broken = { invoke: async () => { throw new Error("denied"); }, supported: async () => true };
    expect(await openRecording("g", "a.mp4", broken)).toEqual({ code: "failed" });
  });
});

describe("cuts on the recording's clock", () => {
  it("puts them in order, and drops one whose words are not there", () => {
    expect(cutSpans({ cuts: [cut(5, 6, { why: "retake" }), cut(1, 1, { off: true }), cut(40, 41)] }, WORDS)).toEqual([
      { start: 0.5, end: 0.9, why: "filler", off: true },
      { start: 4.5, end: 5.4, why: "retake", off: false },
    ]);
    expect(cutSpans(null, WORDS)).toEqual([]);
    expect(cutSpans({ cuts: [cut(0, 1)] }, undefined)).toEqual([]);
  });

  it("goes past the cut it is in, and the ones that follow with no gap", () => {
    const spans = [{ start: 1, end: 2 }, { start: 2.05, end: 3 }, { start: 3.5, end: 4 }, { start: 6, end: 7, off: true }];
    expect(pastCuts(spans, 0.5)).toBe(0.5);
    // Just before a cut is not in it: the words there are kept.
    expect(pastCuts(spans, 0.95)).toBe(0.95);
    expect(pastCuts(spans, 1)).toBe(3);
    expect(pastCuts(spans, 2.02)).toBe(2.02);
    expect(pastCuts(spans, 3.7)).toBe(4);
    expect(pastCuts(spans, 6.5)).toBe(6.5);
    // Landing on an end is out of it, so playing on does not go round again.
    expect(pastCuts(spans, pastCuts(spans, 1))).toBe(3);
  });

  it("marks only what is on and inside the recording", () => {
    const spans = [{ start: 1, end: 2 }, { start: 3, end: 4, off: true }, { start: 38, end: 41 }, { start: 40, end: 42 }, { start: 55, end: 56 }];
    expect(marksOn(spans, 40)).toEqual([{ start: 1, end: 2 }, { start: 38, end: 40 }]);
    expect(marksOn(spans, 0)).toEqual([]);
  });

  it("names the nearest cut to a pointer", () => {
    const spans = [{ start: 1, end: 1.2, why: "filler" }, { start: 2, end: 3, why: "retake" }, { start: 5, end: 6, off: true }];
    expect(cutAt(spans, 1.1).why).toBe("filler");
    expect(cutAt(spans, 1.5)).toBe(null);
    expect(cutAt(spans, 1.7, 0.6).why).toBe("retake");
    expect(cutAt(spans, 5.5, 0.6)).toBe(null);
  });
});

describe("wordAt", () => {
  it("holds a word over its breath, and lets go in a silence", () => {
    expect(wordAt(WORDS, 0)).toBe(0);
    expect(wordAt(WORDS, 0.45)).toBe(0);
    expect(wordAt(WORDS, 2.2)).toBe(4);
    expect(wordAt(WORDS, 3.5)).toBe(-1);
    expect(wordAt(WORDS, 4.5)).toBe(5);
    expect(wordAt([], 1)).toBe(-1);
    expect(wordAt(undefined, 1)).toBe(-1);
  });
});

describe("the moments marked while recording", () => {
  it("are shown on a bar only where the bar has them", () => {
    expect(momentsOn([1, 6, 9.99, 10, 42], 10)).toEqual([1, 6, 9.99]);
    expect(momentsOn(undefined, 10)).toEqual([]);
  });

  it("sit on the word being said, or the next one after a silence", () => {
    // 0.7 s is inside w1; 3 s is in the long silence, so it sits on w5 (which starts at 4.5 s).
    expect([...momentWords([0.7, 3], WORDS)]).toEqual([[1, 0.7], [5, 3]]);
  });

  it("keep the earliest where two land on one word, and have no word after the last", () => {
    expect([...momentWords([0.55, 0.8, 60], WORDS)]).toEqual([[1, 0.55]]);
    expect(momentWords([1], undefined).size).toBe(0);
  });
});

describe("createPlayhead", () => {
  it("tells who listens, and plays only while a player drives it", () => {
    const head = createPlayhead();
    const heard = [];
    const stop = head.listen((at) => heard.push(at));
    head.publish(1.5);
    stop();
    head.publish(2);
    expect(heard).toEqual([1.5]);
    expect(head.at).toBe(2);

    const first = vi.fn();
    const second = vi.fn();
    const release = head.drive(first);
    head.playFrom(3);
    expect(first).toHaveBeenCalledWith(3);
    head.drive(second);
    release(); // the old player leaving does not take the new one with it
    head.playFrom(4);
    expect(second).toHaveBeenCalledWith(4);
  });
});
