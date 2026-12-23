import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { WAITS, chapterLines, clippingHabits, cutMarkdown, keptIntervals, quietest, removedWords, shortenGaps, shortPieces, subtractTrims, trimSounds, waitSpeed } from "../lib/cut.mjs";
import { hasFfmpeg, run } from "../lib/ffmpeg.mjs";
import { cfrRate } from "../lib/matte.mjs";

const w = (text, s, e) => ({ text, startMs: s * 1000, endMs: e * 1000 });
const words = [w("So", 0.5, 0.8), w("um", 1.0, 1.3), w("the", 1.5, 1.7), w("the", 1.8, 2.0), w("idea.", 2.1, 2.6)];

/** A loudness envelope (10 ms windows): loud while any word is spoken, quiet elsewhere. */
function envFor(caps, seconds) {
  const env = new Array(seconds * 100).fill(-70);
  for (const c of caps) for (let i = c.startMs / 10; i < c.endMs / 10; i++) env[i] = -20;
  return env;
}

test("fillers, manual cuts and the head/tail trim are removed, each with its reason", () => {
  const why = removedWords(words, { from: 0, to: 4, cuts: [{ words: [2, 2], text: "the", why: "retake" }] });
  expect([...why.entries()]).toEqual([
    [1, "filler"],
    [2, "retake"],
  ]);
});

test("a cut must name the words it removes, inside the transcript, and match them", () => {
  expect(() => removedWords(words, { cuts: [{ words: [2, 3], text: "the idea" }] })).toThrow(/expected "the idea"/);
  expect(() => removedWords(words, { cuts: [{ words: [2, 2] }] })).toThrow(/missing "text"/);
  expect(() => removedWords(words, { cuts: [{ words: [3, 9], text: "x" }] })).toThrow(/integers in 0–4/);
  expect(() => removedWords(words, { cuts: [{ words: [1.5, 2], text: "x" }] })).toThrow(/integers/);
  // Curly apostrophes and accents compare equal to their plain forms.
  const caps = [w("I’d", 0, 0.2), w("café", 0.2, 0.5)];
  expect(removedWords(caps, { fillers: false, cuts: [{ words: [0, 1], text: "I'd café" }] }).size).toBe(2);
});

test("joins land on the quietest point near the word boundary", () => {
  const env = envFor(words, 3);
  const t = quietest(env, 1.0, -0.15, 0.04);
  expect(t).toBeGreaterThanOrEqual(0.85);
  expect(t).toBeLessThan(1.0);
});

test("kept intervals skip the removed words", () => {
  const env = envFor(words, 3);
  const why = removedWords(words, { cuts: [{ words: [2, 2], text: "the", why: "retake" }] });
  const kept = keptIntervals(words, why, env);
  expect(kept.map((k) => k.words)).toEqual([[0, 0], [3, 4]]);
  expect(kept[0].end).toBeLessThanOrEqual(1.0); // before "um"
  expect(kept[1].start).toBeGreaterThanOrEqual(1.7); // after the cut "the"
});

test("a short filler between two words is never kept, even when the search windows would cross", () => {
  // "your um brand" with no pauses: the filler is 160 ms and the old ±0.2 s windows met inside it.
  const caps = [w("your", 10.14, 10.38), w("um", 10.38, 10.54), w("brand", 10.54, 10.9)];
  const env = new Array(1200).fill(-20); // continuous voicing: no quiet point to save the cut
  const kept = keptIntervals(caps, removedWords(caps, {}), env);
  expect(kept).toHaveLength(2);
  expect(kept[0].end).toBeLessThanOrEqual(10.38);
  expect(kept[1].start).toBeGreaterThanOrEqual(10.52); // after the filler's end, within one window
  expect(kept[1].start).toBeGreaterThanOrEqual(kept[0].end);
});

test("a habit with no quiet join beside it is kept, one with a pause around it is cut", () => {
  // "so it actually works. you know right": "actually" is glued to "it", "you know" to "right".
  const caps = [w("so", 0.2, 0.5), w("it", 1.0, 1.2), w("actually", 1.2, 1.6), w("works.", 2.2, 2.6), w("you", 3.2, 3.4), w("know", 3.4, 3.6), w("right", 3.6, 3.9)];
  const env = envFor(caps, 5);
  const cuts = (why, spans) => removedWords(caps, { fillers: false, cuts: spans.map(([a, b]) => ({ words: [a, b], text: caps.slice(a, b + 1).map((c) => c.text).join(" "), why })) });
  expect(clippingHabits(caps, cuts("tic", [[2, 2]]), env, -40)).toEqual([2]);
  expect(clippingHabits(caps, cuts("filler", [[4, 5]]), env, -40)).toEqual([4, 5]);
  // Quiet on both sides: "works." has 0.6 s of silence before it and after it.
  expect(clippingHabits(caps, cuts("tic", [[3, 3]]), env, -40)).toEqual([]);
  // Only habits, only one or two words: the rest are cut whatever the join costs.
  for (const why of ["retake", "clarity", "yours", "awkward"]) expect(clippingHabits(caps, cuts(why, [[2, 2]]), env, -40)).toEqual([]);
  expect(clippingHabits(caps, cuts("tic", [[4, 6]]), env, -40)).toEqual([]);
  // A tic beside a retake shares its join: keeping the tic would not save the neighbour.
  const mixed = removedWords(caps, { fillers: false, cuts: [{ words: [1, 1], text: "it", why: "retake" }, { words: [2, 2], text: "actually", why: "tic" }] });
  expect(clippingHabits(caps, mixed, env, -40)).toEqual([]);
});

test("the last interval never runs past the end of the audio", () => {
  const caps = [w("Bye.", 0.2, 0.9)];
  const kept = keptIntervals(caps, new Map(), new Array(100).fill(-20)); // 1.0 s of audio
  expect(kept[0].end).toBeCloseTo(1.0, 6);
});

test("a long silence shrinks to lead + tail, a short one is left alone", () => {
  const env = new Array(400).fill(-70);
  for (let i = 0; i < 50; i++) env[i] = -20; // speech 0–0.5 s
  for (let i = 250; i < 300; i++) env[i] = -20; // 2 s pause, speech 2.5–3.0 s
  for (let i = 330; i < 400; i++) env[i] = -20; // 0.3 s pause, speech 3.3–4.0 s
  const out = shortenGaps([{ start: 0, end: 4 }], env, -40, { maxSec: 0.5, leadSec: 0.2, tailSec: 0.15 });
  const total = out.reduce((s, r) => s + (r.end - r.start), 0);
  expect(total).toBeCloseTo(4 - (2 - 0.35), 2);
  expect(out.length).toBe(2);
});

/** Speech for 0.5 s, `silent` seconds of nothing, then speech for 0.5 s: an envelope in 10 ms windows. */
function waitEnv(silent) {
  const n = Math.round((1 + silent) * 100);
  return Array.from({ length: n }, (_, i) => (i < 50 || i >= n - 50 ? -20 : -70));
}
const GAPS = { maxSec: 0.5, leadSec: 0.2, tailSec: 0.15 };

test("a wait stays, played fast and muted between a normal lead and tail; a pause under five seconds still shrinks", () => {
  const env = waitEnv(10);
  const out = shortenGaps([{ start: 0, end: 11 }], env, -40, GAPS, WAITS);
  expect(out).toEqual([
    { start: 0, end: 0.7 },
    { start: 0.7, end: 10.35, speed: 4, mute: true },
    { start: 10.35, end: 11 },
  ]);
  // Nothing of the recording goes: the wait is all there, only quicker.
  expect(out.reduce((s, r) => s + (r.end - r.start), 0)).toBeCloseTo(11, 6);

  const pause = shortenGaps([{ start: 0, end: 5.9 }], waitEnv(4.9), -40, GAPS, WAITS);
  expect(pause.some((r) => r.speed)).toBe(false);
  expect(pause.reduce((s, r) => s + (r.end - r.start), 0)).toBeCloseTo(1.35, 6);
  // Without `waits` (the author's command line) a wait is a pause like any other.
  expect(shortenGaps([{ start: 0, end: 11 }], env, -40, GAPS).some((r) => r.speed)).toBe(false);
});

test("a wait plays in about four seconds, never slower than 4x or faster than 16x", () => {
  const speedOf = (silent) => shortenGaps([{ start: 0, end: 1 + silent }], waitEnv(silent), -40, GAPS, WAITS).find((r) => r.speed).speed;
  expect(speedOf(6)).toBe(4); // 5.65 s fast: 1.4 s on screen
  expect(speedOf(40.35)).toBe(10); // 40 s fast: exactly 4 s
  expect(speedOf(180)).toBe(16); // three minutes: 11 s, not a blur
  expect([waitSpeed(1), waitSpeed(30), waitSpeed(1000)]).toEqual([4, 8, 16]);
});

test("a wait that runs across a cut is one wait in two pieces, at one speed", () => {
  // Speech, a silence with a removed word inside it (2.0–2.5 s is gone), and speech again.
  const env = waitEnv(12);
  const out = shortenGaps([{ start: 0, end: 2 }, { start: 2.5, end: 13 }], env, -40, GAPS, WAITS);
  const fast = out.filter((r) => r.speed);
  expect(fast).toEqual([
    { start: 0.7, end: 2, speed: 4, mute: true },
    { start: 2.5, end: 12.35, speed: 4, mute: true },
  ]);
});

test("a trim removes an untranscribed sound and snaps its edges to silence", () => {
  const env = new Array(300).fill(-70);
  for (let i = 100; i < 140; i++) env[i] = -20; // a word, 1.0–1.4 s
  for (let i = 160; i < 190; i++) env[i] = -25; // an "uh" the ASR never heard, 1.6–1.9 s
  for (let i = 210; i < 250; i++) env[i] = -20; // the next word, 2.1–2.5 s
  const out = subtractTrims([{ start: 0.9, end: 2.6 }], [{ sec: [1.62, 1.88], text: "uh" }], env);
  expect(out).toHaveLength(2);
  expect(out[0].start).toBe(0.9);
  expect(out[0].end).toBeLessThanOrEqual(1.6);
  expect(out[1].start).toBeGreaterThanOrEqual(1.9);
  expect(out[1].end).toBe(2.6);
});

test("a trim must say what it removes and land on kept audio", () => {
  const env = new Array(300).fill(-70);
  expect(() => subtractTrims([{ start: 0, end: 1 }], [{ sec: [0.2, 0.4] }], env)).toThrow(/missing "text"/);
  expect(() => subtractTrims([{ start: 0, end: 1 }], [{ sec: [2, 2.2], text: "uh" }], env)).toThrow(/not inside kept audio/);
  expect(() => subtractTrims([{ start: 0, end: 1 }], [{ sec: [0.4, 0.2], text: "uh" }], env)).toThrow(/needs "sec"/);
});

// "so ... then": two words and a pause between them, with whatever else is heard in the pause.
const pause = [w("so", 0.5, 0.9), w("then", 3.0, 3.4)];
function pauseWith(...sounds) {
  const env = envFor(pause, 4);
  for (const [a, b] of sounds) for (let i = Math.round(a * 100); i < Math.round(b * 100); i++) env[i] = -25;
  return env;
}
const soundsIn = (env, { why = new Map(), kept = [{ start: 0.3, end: 3.6 }], words = pause } = {}) => trimSounds(kept, words, why, env, -40);

test("a cough alone in a pause is taken out, with the join on quiet audio either side", () => {
  const env = pauseWith([1.8, 2.1]);
  const { intervals, sounds } = soundsIn(env);
  expect(sounds).toHaveLength(1);
  expect(sounds[0].start).toBeCloseTo(1.7, 6);
  expect(sounds[0].end).toBeCloseTo(2.2, 6);
  expect(intervals.map((iv) => [iv.start, iv.end])).toEqual([[0.3, sounds[0].start], [sounds[0].end, 3.6]]);
  for (const t of [sounds[0].start, sounds[0].end]) expect(env[Math.round(t * 100)]).toBeLessThan(-40);
  // What is left either side is one pause to shortenGaps, cut to lead + tail like any other.
  const total = shortenGaps(intervals, env, -40).reduce((s, r) => s + r.end - r.start, 0);
  expect(total).toBeCloseTo(0.6 + 0.35 + 0.6, 2);
  // Two coughs a breath apart are one sound.
  expect(soundsIn(pauseWith([1.6, 1.8], [1.9, 2.1])).sounds).toHaveLength(1);
});

test("a sound that could be a word stays: near a word, long, or where the transcript's times are off", () => {
  expect(soundsIn(pauseWith([1.0, 1.3])).sounds).toEqual([]); // 0.1 s after "so": its tail, or a word the model dropped
  expect(soundsIn(pauseWith([2.75, 2.9])).sounds).toEqual([]); // 0.1 s before "then"
  expect(soundsIn(pauseWith([1.5, 2.3])).sounds).toEqual([]); // 0.8 s: a laugh, or a phrase
  expect(soundsIn(pauseWith([2.0, 2.03])).sounds).toEqual([]); // a click
  // "then" is not where the transcript says: its 0.4 s are silent, so the pause's times are not to be trusted.
  const shifted = pauseWith([1.8, 2.1]);
  for (let i = 300; i < 340; i++) shifted[i] = -70;
  expect(soundsIn(shifted).sounds).toEqual([]);
});

test("a sound is looked for only between two kept words, in audio that is kept", () => {
  const env = pauseWith([1.8, 2.1]);
  expect(soundsIn(env, { why: new Map([[1, "retake"]]) }).sounds).toEqual([]);
  expect(soundsIn(env, { kept: [{ start: 0.3, end: 1.0 }, { start: 2.9, end: 3.6 }] }).sounds).toEqual([]);
  // A word the model dropped from a phrase is not alone in a pause: "the [big] idea".
  const phrase = [w("the", 1.0, 1.2), w("idea", 1.9, 2.3)];
  const env2 = envFor(phrase, 3);
  for (let i = 130; i < 160; i++) env2[i] = -20;
  expect(soundsIn(env2, { words: phrase, kept: [{ start: 0.8, end: 2.5 }] }).sounds).toEqual([]);
});

test("pieces too short to cut are reported with the words they held", () => {
  const caps = [w("a", 5.0, 5.03), w("long", 6, 7)];
  const { keep, dropped } = shortPieces([{ start: 4.99, end: 5.02 }, { start: 6, end: 7 }], caps, new Map(), 2 / 60);
  expect(keep).toEqual([{ start: 6, end: 7 }]);
  expect(dropped[0].words).toEqual([0]);
});

test("the review page strikes removed words and breaks long uncut stretches into paragraphs", () => {
  expect(cutMarkdown(words, removedWords(words, {}))).toContain("~~um~~<sup>f</sup>");
  const long = Array.from({ length: 200 }, (_, i) => w(i % 10 === 9 ? "end." : "word", i, i + 0.5));
  const page = cutMarkdown(long, new Map());
  expect(page.split("\n").filter((l) => l.startsWith("**")).length).toBeGreaterThan(2);
});

test("chapters map through the cut and must meet YouTube's rules", () => {
  const caps = Array.from({ length: 100 }, (_, i) => w(`w${i}`, i, i + 0.5));
  const toOut = (t) => (t >= 40 && t < 50 ? null : t); // 40–50 s was cut
  expect(chapterLines([{ word: 0, title: "A" }, { word: 20, title: "B" }, { word: 60, title: "C" }], caps, toOut)).toEqual(["0:00 A", "0:20 B", "1:00 C"]);
  // The first chapter is always 0:00, even when its word was trimmed.
  expect(chapterLines([{ word: 45, title: "A" }, { word: 20, title: "B" }, { word: 60, title: "C" }], caps, toOut)[0]).toBe("0:00 A");
  expect(() => chapterLines([{ word: 0, title: "A" }, { word: 20, title: "B" }], caps, toOut)).toThrow(/at least 3/);
  expect(() => chapterLines([{ word: 0, title: "A" }, { word: 20, title: "B" }, { word: 25, title: "C" }], caps, toOut)).toThrow(/10 s apart/);
  expect(() => chapterLines([{ word: 0, title: "A" }, { word: 20, title: "B" }, { word: 45, title: "C" }], caps, toOut)).toThrow(/cut word/);
  expect(() => chapterLines([{ word: 0, title: "A" }, { word: 20, title: "B" }, { word: 500, title: "C" }], caps, toOut)).toThrow(/outside the transcript/);
});

test.skipIf(!hasFfmpeg())("the blur's constant frame rate comes from the average rate", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "edit-cut-"));
  try {
    const clip = path.join(dir, "cam.mp4");
    run(["-f", "lavfi", "-i", "testsrc=size=64x64:rate=25:duration=1", "-pix_fmt", "yuv420p", clip]);
    expect(cfrRate(clip)).toBe(25);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
