import { describe, expect, it } from "vitest";
// The engine's own, not a copy: the page must lay a cut out exactly as the render does.
import { layoutRanges, mapSourceTime } from "../../../../engine/lib/timeline.mjs";
import { afterEdit, cutLength, keptByWords, layOut, pieceAt, specIsCurrent, toCut, toRecording } from "../cutTimeline.js";

const RANGES = [{ start: 0.417, end: 3.02 }, { start: 3.51, end: 3.9 }, { start: 8.333, end: 12.349 }, { start: 12.35, end: 12.36 }, { start: 20.001, end: 31.7 }];
const words = Array.from({ length: 10 }, (_, n) => ({ text: `w${n}`, startMs: n * 1000, endMs: n * 1000 + 800 }));
const cut = (...cuts) => ({ level: "medium", cuts: cuts.map(([first, last, off = false]) => ({ words: [first, last], why: "retake", off })) });

describe("a cut laid end to end", () => {
  it("lands on the same frames as the render, at any frame rate", () => {
    for (const fps of [24, 25, 29.97, 30, 60]) {
      const kept = RANGES.filter((r) => Math.round(r.end * fps) > Math.round(r.start * fps));
      const theirs = layoutRanges(kept.map((r) => ({ source: "a", ...r })), fps);
      const ours = layOut(RANGES, fps);
      expect(ours.map((p) => [Math.round(p.start * fps), Math.round(p.end * fps), Math.round(p.at * fps)])).toEqual(theirs.map((r) => [r.srcStart, r.srcEnd, r.outStart]));
      expect(cutLength(ours)).toBeCloseTo(theirs.reduce((n, r) => n + r.frames, 0) / fps, 6);
      for (const t of [0.5, 2, 3.7, 10, 25.25]) expect(toCut(ours, t)).toBeCloseTo(mapSourceTime(theirs, fps, "a", t), 6);
    }
  });

  it("plays a wait fast on the same frames as the render, and maps through it both ways", () => {
    const ranges = [{ start: 0.417, end: 3.02 }, { start: 3.02, end: 15.7, speed: 4, mute: true }, { start: 15.7, end: 17.03 }, { start: 20, end: 81.4, speed: 16, mute: true }, { start: 81.4, end: 83 }];
    for (const fps of [24, 29.97, 30, 60]) {
      const theirs = layoutRanges(ranges.map((r) => ({ source: "a", ...r })), fps);
      const ours = layOut(ranges, fps);
      expect(ours.map((p) => [Math.round(p.at * fps), Math.round(p.lasts * fps), p.speed, p.mute])).toEqual(theirs.map((r) => [r.outStart, r.frames, r.speed, r.mute]));
      expect(cutLength(ours)).toBeCloseTo(theirs.reduce((n, r) => n + r.frames, 0) / fps, 6);
      for (const t of [1, 3.5, 9, 16, 50.25, 82]) expect(toCut(ours, t)).toBeCloseTo(mapSourceTime(theirs, fps, "a", t), 6);
      for (const moment of [1, 4, 6.1, 9]) expect(toCut(ours, toRecording(ours, moment))).toBeCloseTo(moment, 6);
    }
  });

  it("goes from the cut to the recording and back", () => {
    const laid = layOut(RANGES);
    for (const moment of [0, 1.2, 2.7, 5, 9.9]) expect(toCut(laid, toRecording(laid, moment))).toBeCloseTo(moment, 6);
    expect(pieceAt(laid, 0)).toBe(0);
    expect(pieceAt(laid, 1e6)).toBe(laid.length - 1);
  });

  it("takes a moment that was cut out to where the next kept piece begins, and past the end to the end", () => {
    const laid = layOut([{ start: 1, end: 2 }, { start: 5, end: 6 }]);
    expect(toCut(laid, 0)).toBe(0);
    expect(toCut(laid, 3)).toBe(1);
    expect(toCut(laid, 9)).toBe(2);
  });

  it("holds nothing when everything is cut", () => {
    expect(layOut([])).toEqual([]);
    expect([cutLength([]), pieceAt([], 1), toRecording([], 1), toCut([], 1)]).toEqual([0, -1, 0, 0]);
  });
});

describe("an edit, before the exact answer is in", () => {
  it("starts from the words where nothing was worked out yet", () => {
    expect(keptByWords(cut([2, 3], [6, 6, true]), words, 10)).toEqual([{ start: 0, end: 2 }, { start: 3.8, end: 10 }]);
    expect(keptByWords(cut(), words, 0)).toEqual([]);
  });

  it("changes only what was clicked: every other join stays where the helper put it", () => {
    const was = cut([2, 3], [6, 6]);
    const exact = [{ start: 0.1, end: 1.93 }, { start: 3.87, end: 5.95 }, { start: 6.88, end: 9.8 }];
    expect(afterEdit(exact, was, cut([2, 3], [6, 6, true]), words)).toEqual([{ start: 0.1, end: 1.93 }, { start: 3.87, end: 9.8 }]);
    expect(afterEdit(exact, was, cut([2, 3], [6, 6], [8, 8]), words)).toEqual([{ start: 0.1, end: 1.93 }, { start: 3.87, end: 5.95 }, { start: 6.88, end: 8 }, { start: 8.8, end: 9.8 }]);
    expect(afterEdit(exact, was, was, words)).toEqual(exact);
  });

  it("knows a spec made for the list before the last click", () => {
    const spec = { cuts: [{ words: [2, 3] }] };
    expect(specIsCurrent(cut([2, 3], [6, 6, true]), spec)).toBe(true);
    expect(specIsCurrent(cut([2, 3], [6, 6]), spec)).toBe(false);
    expect(specIsCurrent(cut([2, 3]), null)).toBe(false);
  });
});
