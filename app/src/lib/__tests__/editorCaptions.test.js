import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// The engine's own, not a copy: the player must show the captions the render will draw.
import * as engine from "../../../../engine/lib/captions.mjs";
import { lettersOf } from "../../../../engine/lib/font.mjs";
import { layoutRanges, retimeCaptions } from "../../../../engine/lib/timeline.mjs";
import { EDITOR_PROPOSED } from "../__fixtures__/editorStory.mjs";
import { layOut } from "../cutTimeline.js";
import { CUE, breakLines, captionWords, captionsOn, cueAt, cuesFrom, cuesOn, drawnWords, onTheCut, setCaptions } from "../editorCaptions.js";

const WORDS = EDITOR_PROPOSED.transcript.captions;
// The take with a stretch cut out of the middle, a wait played fast, and a tail left off.
const RANGES = [{ start: 0.3, end: 9.8 }, { start: 11.2, end: 21.05 }, { start: 21.05, end: 27, speed: 4, mute: true }, { start: 27.2, end: 45.5 }];

describe("captions as the player shows them", () => {
  it("has the engine's numbers", () => {
    expect(CUE).toEqual(engine.CUE);
  });

  it("makes the captions the render draws, from the same words on the same pieces, at any frame rate", () => {
    for (const fps of [24, 29.97, 30, 60]) {
      const theirs = engine.cuesFrom(retimeCaptions(WORDS, layoutRanges(RANGES.map((r) => ({ source: "a", ...r })), fps), fps, "a"));
      const ours = cuesOn(WORDS, layOut(RANGES, fps));
      expect(ours.map((c) => c.lines)).toEqual(theirs.map((c) => c.lines));
      expect(ours.length).toBeGreaterThan(5);
      // To the millisecond, but for the last caption: the engine ends it with the video's last frame.
      expect(ours.slice(0, -1).map((c) => [c.startMs, c.endMs])).toEqual(theirs.slice(0, -1).map((c) => [c.startMs, c.endMs]));
    }
  });

  it("breaks a line and ends a caption where the engine does", () => {
    for (const text of ["short enough", "every time an invoice is paid Solo moves a slice of it here", "a".repeat(60)]) expect(breakLines(text)).toEqual(engine.breakLines(text));
    const said = WORDS.slice(0, 60);
    expect(cuesFrom(said, { totalMs: 9000 })).toEqual(engine.cuesFrom(said, { totalMs: 9000 }));
    expect(cuesFrom([{ text: "   ", startMs: 0, endMs: 400 }])).toEqual([]);
  });

  it("has no word whose middle was cut, and a word in a fast piece where it is heard", () => {
    const laid = layOut(RANGES, 30);
    const kept = onTheCut(WORDS, laid);
    const gone = WORDS.filter((w) => (w.startMs + w.endMs) / 2000 >= 9.8 && (w.startMs + w.endMs) / 2000 < 11.2);
    expect(gone.length).toBeGreaterThan(0);
    expect(kept.length).toBeLessThan(WORDS.length);
    // In order on the cut's clock, and none past its end.
    expect(kept.every((w, i) => i === 0 || w.startMs >= kept[i - 1].startMs)).toBe(true);
    expect(Math.max(...kept.map((w) => w.endMs))).toBeLessThanOrEqual(Math.round((laid.at(-1).at + laid.at(-1).lasts) * 1000));
  });

  it("finds the caption up at a moment, and none between two", () => {
    const cues = [{ startMs: 1000, endMs: 2000, lines: ["one"] }, { startMs: 2500, endMs: 3000, lines: ["two"] }];
    expect(cueAt(cues, 1.5)?.lines).toEqual(["one"]);
    expect(cueAt(cues, 2)).toBeNull();
    expect(cueAt(cues, 2.6)?.lines).toEqual(["two"]);
    expect(cueAt(null, 1)).toBeNull();
  });

  it("offers captions only for words the helper's font can write, by the engine's own rule", () => {
    // The helper's real list: what the font it carries can write.
    const letters = lettersOf(readFileSync(new URL("../../../../engine/styles/assets/Inter-SemiBold.ttf", import.meta.url)));
    const word = (text, i = 0) => ({ text, startMs: i * 400, endMs: i * 400 + 300 });
    const takes = [
      WORDS,
      ["Zürich", "is", "40 %", "cheaper,", "♪", "they", "said."].map(word),
      ["Great👍", "🎉", "❤️", "work."].map(word),
      ["Hello", "こんにちは"].map(word),
      ["Привет,", "Ελλάδα!", "नमस्ते"].map(word),
      ["مرحبا"].map(word),
      [],
    ];
    for (const take of takes) expect(drawnWords(take, letters)).toEqual(engine.drawnWords(take, letters));
    expect(drawnWords(takes[2], letters).map((w) => w.text)).toEqual(["Great", "❤", "work."]);
    expect(drawnWords(takes[3], letters)).toBeNull();

    const offer = { captionStyles: ["band"], captionLetters: letters };
    expect(captionWords(WORDS, offer)).toEqual(WORDS);
    // No switch where one letter cannot be written, where there are no words, or only signs the font lacks.
    expect(captionWords(takes[3], offer)).toBeNull();
    expect(captionWords([], offer)).toBeNull();
    expect(captionWords(undefined, offer)).toBeNull();
    expect(captionWords([word("🎉")], offer)).toBeNull();
    // Nor where the helper draws no captions, said nothing of its letters, or has not been asked yet.
    expect(captionWords(WORDS, { captionStyles: [], captionLetters: letters })).toBeNull();
    expect(captionWords(WORDS, { captionStyles: ["band"] })).toBeNull();
    expect(captionWords(WORDS, { captionStyles: ["band"], captionLetters: [] })).toBeNull();
    expect(captionWords(WORDS, null)).toBeNull();
  });

  it("is on until a person switches it off", () => {
    expect(captionsOn({})).toBe(true);
    expect(captionsOn(undefined)).toBe(true);
    expect(captionsOn(setCaptions({}, false))).toBe(false);
    expect(captionsOn(setCaptions({ captions: false }, true))).toBe(true);
  });
});
