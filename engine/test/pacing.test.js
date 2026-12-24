// Pacing (issue #925): how a cut sounds at its pauses and its joins. The rules are tried on loudness drawn by
// hand, where what should happen is known to the hundredth of a second, and then once through the helper on
// a recording, with the request the page really sends.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { WAITS, clippingHabits, habitWords, keptIntervals, loudness, removedWords, shortPieces, shortenGaps, soundEdge, trimSounds } from "../lib/cut.mjs";
import { hasFfmpeg, run } from "../lib/ffmpeg.mjs";
import { TIGHT_UNDER_SEC, borrowBreaths, breatheJoins, cutIntervals, gapPolicy, joinAir, pacingFor } from "../lib/pacing.mjs";
import { speechMap } from "../lib/speech.mjs";
import { runJob } from "../helper.mjs";

const ffmpeg = hasFfmpeg();
const w = (text, s, e) => ({ text, startMs: s * 1000, endMs: e * 1000 });
/** A loudness envelope (10 ms windows): loud while a word is spoken, quiet elsewhere. */
function envFor(caps, seconds) {
  const env = new Array(Math.round(seconds * 100)).fill(-70);
  for (const c of caps) for (let i = Math.round(c.startMs / 10); i < Math.round(c.endMs / 10); i++) env[i] = -20;
  return env;
}
const THR = -40;
// The pauses each level asks for (`LEVEL_GAPS` in backend/agents/tools/video/cut_list.py).
const MEDIUM = { maxSec: 0.7, leadSec: 0.3, tailSec: 0.25 };
const HEAVY = { maxSec: 0.35, leadSec: 0.15, tailSec: 0.1 };
const PACED = pacingFor(MEDIUM);
const total = (iv) => iv.reduce((n, r) => n + (r.end - r.start), 0);
const paced = (caps, spec, seconds) => {
  const env = envFor(caps, seconds);
  const why = removedWords(caps, spec);
  return { env, ...cutIntervals(caps, why, habitWords(why), env, THR, PACED) };
};

test("a list's pauses say how it is paced: a tight one gets one flat rule, any other a longer pause after a sentence", () => {
  expect(pacingFor(HEAVY)).toBeNull();
  expect(pacingFor({ maxSec: TIGHT_UNDER_SEC - 0.01 })).toBeNull();
  expect(PACED.gaps.clause).toEqual(MEDIUM);
  expect(PACED.gaps.sentence.maxSec).toBeCloseTo(1.0, 5);
  expect(PACED.gaps.sentence.leadSec + PACED.gaps.sentence.tailSec).toBeCloseTo(0.8, 5);
  // A list from before the levels changed, or with no pauses named at all, is paced too.
  expect(pacingFor({ maxSec: 0.5, leadSec: 0.2, tailSec: 0.15 }).gaps.sentence.maxSec).toBeCloseTo(0.8, 5);
  expect(pacingFor().gaps.clause).toEqual({ maxSec: 0.5, leadSec: 0.2, tailSec: 0.15 });
  expect(pacingFor({ maxSec: 5 }).gaps.clause).toEqual({ maxSec: 5, leadSec: 0.2, tailSec: 0.15 });
});

test("a habit in running speech stays in; the same habit beside a pause is cut", () => {
  const running = [w("we", 1.0, 1.3), w("so", 1.3, 1.5), w("go", 1.5, 1.9)];
  const spec = { cuts: [{ words: [1, 1], text: "so", why: "tic" }] };
  const a = paced(running, spec, 3);
  expect(a.kept).toEqual([1]);
  expect(a.why.has(1)).toBe(false);
  expect(a.intervals).toHaveLength(1);
  const paused = [w("we", 1.0, 1.3), w("so", 1.7, 1.9), w("go", 1.9, 2.3)]; // 0.4 s of silence before the habit
  const b = paced(paused, spec, 3);
  expect(b.kept).toEqual([]);
  expect(b.why.get(1)).toBe("tic");
  expect(joinAir(b.intervals, b.env, THR)[0]).toBeGreaterThanOrEqual(0.1);
});

test("a retake in running speech is still cut, and so is the person's own cut: only a habit is put back", () => {
  const run = [w("then", 0.2, 1.0), w("we", 1.0, 1.3), w("we", 1.3, 1.5), w("go", 1.5, 1.9), w("home", 1.9, 2.4)];
  for (const reason of ["retake", "clarity", "yours"]) {
    const { intervals, kept, why } = paced(run, { cuts: [{ words: [1, 1], text: "we", why: reason }] }, 3);
    expect(kept).toEqual([]);
    expect(why.get(1)).toBe(reason);
    expect(intervals.filter((iv) => !iv.breath)).toHaveLength(2);
  }
  // A habit next to a retake goes with it: the stretch is not all habit, so nobody is asked to keep half.
  const mixed = paced(run, { cuts: [{ words: [1, 1], text: "we", why: "retake" }, { words: [2, 2], text: "we", why: "tic" }] }, 3);
  expect(mixed.kept).toEqual([]);
});

test("a join takes back the silence that sits beside it, never speech and never more than asked", () => {
  const env = new Array(500).fill(-70);
  for (let i = 0; i < 100; i++) env[i] = -20; // speech 0–1.0 s
  for (let i = 200; i < 300; i++) env[i] = -20; // removed speech 2.0–3.0 s (1.0 s of silence before it)
  for (let i = 340; i < 500; i++) env[i] = -20; // speech from 3.4 s (0.4 s of silence before it)
  const cut = [{ start: 0, end: 1.0 }, { start: 3.4, end: 5 }];
  const out = breatheJoins(cut, env, THR, () => 0.4);
  expect(joinAir(out, env, THR)[0]).toBeCloseTo(0.4, 5);
  expect(out[0].end).toBeLessThanOrEqual(2.0);
  expect(out[1].start).toBeGreaterThanOrEqual(3.0);
  const all = breatheJoins(cut, env, THR, () => 5); // asks for more than the take has: stops 60 ms short of speech
  expect(all[0].end).toBeCloseTo(1.94, 5);
  expect(all[1].start).toBeCloseTo(3.06, 5);
});

test("the piece after a join brings its own lead-in, and an out-point steps back from the removed word", () => {
  const env = new Array(600).fill(-70);
  for (let i = 0; i < 100; i++) env[i] = -20; // speech 0–1.0 s, then 1.2 s of silence
  for (let i = 220; i < 300; i++) env[i] = -20; // the removed word, 2.2–3.0 s, then 0.5 s of silence
  for (let i = 350; i < 600; i++) env[i] = -20; // speech from 3.5 s
  const out = breatheJoins([{ start: 0, end: 2.2 }, { start: 3.5, end: 6 }], env, THR, () => 0.15, () => 0.4);
  expect(out[0].end).toBeCloseTo(2.14, 5); // 60 ms clear of the removed word's onset
  expect(out[1].start).toBeCloseTo(3.1, 5); // 0.4 s of its own pause, still clear of the removed word's tail
});

test("a join with no silence beside it borrows a pause from the stretch that was removed, and the pieces stay in order", () => {
  const env = new Array(400).fill(-20); // continuous speech…
  for (let i = 150; i < 200; i++) env[i] = -70; // …but for a 0.5 s pause inside the removed stretch
  const cut = [{ start: 0, end: 1.2 }, { start: 2.6, end: 4 }];
  const out = borrowBreaths(cut, env, THR, () => 0.15);
  expect(out).toHaveLength(3);
  expect(out[1].breath).toBe(true);
  expect(out[1].end - out[1].start).toBeCloseTo(0.15, 5);
  expect(out[1].start).toBeGreaterThanOrEqual(1.5);
  expect(out[1].end).toBeLessThanOrEqual(2.0);
  for (let k = 1; k < out.length; k++) expect(out[k].start).toBeGreaterThanOrEqual(out[k - 1].end);
  expect(borrowBreaths(cut, new Array(400).fill(-20), THR, () => 0.15)).toHaveLength(2); // nothing to borrow
});

test("a click inside a pause is not speech: the pause stays one pause", () => {
  const env = new Array(300).fill(-70);
  for (let i = 0; i < 100; i++) env[i] = -20; // speech 0–1.0 s
  env[160] = -30; // a lip smack, 10 ms
  for (let i = 250; i < 300; i++) env[i] = -20; // speech from 2.5 s
  const map = speechMap(env, THR);
  expect(map[160]).toBe(0);
  expect(map[99]).toBe(1);
  const rule = { maxSec: 1.0, leadSec: 0.4, tailSec: 0.4 };
  expect(total(shortenGaps([{ start: 0, end: 3 }], env, THR, rule, null, { speech: map }))).toBeCloseTo(3 - 0.7, 2);
  expect(total(shortenGaps([{ start: 0, end: 3 }], env, THR, rule))).toBeCloseTo(3, 2); // the old reading: two short pauses
  for (let i = 150; i < 158; i++) env[i] = -20; // 80 ms is a word, and stays one
  expect(speechMap([...env], THR)[152]).toBe(1);
});

test("a pause after a sentence is left whole, the same pause inside a sentence is shortened, and a wait still plays fast", () => {
  const caps = [w("Done.", 0, 0.5), w("Next", 1.4, 1.8), w("we", 2.7, 2.9), w("go.", 2.9, 3.3), w("Now", 4.5, 5), w("then.", 12, 12.5)];
  const env = envFor(caps, 12.5);
  const out = shortenGaps([{ start: 0, end: 12.5 }], env, THR, PACED.gaps.clause, WAITS, { limitFor: gapPolicy(PACED, caps, new Map()) });
  // 0.9 s after "Done." stays; 0.9 s after "Next" becomes 0.55; 1.2 s after "go." becomes 0.8; the 7 s after
  // "Now" is a wait, kept and played fast between its lead and its tail.
  const played = out.filter((r) => !r.speed);
  expect(total(played)).toBeCloseTo(12.5 - (0.9 - 0.55) - (1.2 - 0.8) - (7 - 0.55), 2);
  const waits = out.filter((r) => r.speed);
  expect(waits).toHaveLength(1);
  expect(waits[0]).toMatchObject({ mute: true });
  expect(total(waits)).toBeCloseTo(7 - 0.55, 2);
});

test("an edge is placed by sound: before a word timed late, and at the dip when two words run together", () => {
  // "plan" is heard until 0.9 s; the "um" really sounds 1.3–1.9 s, but its times say 1.5 s.
  const caps = [{ ...w("plan", 0.2, 1.15), soundEndMs: 900 }, { ...w("um", 1.5, 1.56), soundEndMs: 1560 }, w("next", 2.4, 2.9)];
  const env = new Array(300).fill(-70);
  for (let i = 20; i < 100; i++) env[i] = -20;
  for (let i = 130; i < 190; i++) env[i] = -22; // the um
  for (let i = 240; i < 290; i++) env[i] = -20;
  const why = removedWords(caps, {});
  const old = keptIntervals(caps, why, env);
  expect(old[0].end).toBeGreaterThanOrEqual(1.35); // the old window (150 ms before 1.5 s) lands inside the um
  const bySound = keptIntervals(caps, why, env, speechMap(env, THR));
  expect(bySound[0].end).toBeGreaterThanOrEqual(1.0);
  expect(bySound[0].end).toBeLessThan(1.3);
  expect(bySound[1].start).toBeGreaterThanOrEqual(1.9); // after the um's real end
  expect(bySound[1].start).toBeLessThan(2.4);

  const running = new Array(200).fill(-20); // running speech, one dip where the two words meet
  running[120] = -34;
  expect(soundEdge(running, speechMap(running, THR), 1.1, 1.3, 0.15)).toBeCloseTo(1.2, 5);
  expect(soundEdge(running, speechMap(running, THR), 1.3, 1.3, 0.15)).toBeNull();
});

// ---------------------------------------------------------------------------
// Through the helper
// ---------------------------------------------------------------------------

// What is said, in seconds, with a tone wherever a word sounds: a sentence, a pause, a clause with a pause
// in it, then a retake in running speech with one breath inside what is removed.
const SAID = [
  w("then", 0.2, 1.0), w("we", 1.0, 1.3), w("so", 1.3, 1.5), w("go", 1.5, 1.9), w("home.", 1.9, 2.4), // 0.9 s after the sentence
  w("Next", 3.3, 3.7), // 0.9 s inside a sentence
  w("we", 4.6, 4.8), w("go.", 4.8, 5.2),
  w("Take", 6.0, 6.4), w("the", 6.4, 6.9), /* a 0.3 s breath */ w("the", 7.2, 7.6), w("plan.", 7.6, 8.2),
];
const SECONDS = 9;
const SPEC = { cuts: [{ words: [2, 2], text: "so", why: "tic" }, { words: [9, 10], text: "the the", why: "retake" }] };
let root;
beforeAll(() => {
  if (!ffmpeg) return;
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "helper-pacing-")));
  mkdirSync(path.join(root, "raw"));
  // One tone per stretch of unbroken sound: words that touch are running speech.
  const sounding = [[0.2, 2.4], [3.3, 3.7], [4.6, 5.2], [6.0, 6.9], [7.2, 8.2]].map(([a, b]) => `between(t\\,${a}\\,${b})`).join("+");
  run(["-f", "lavfi", "-i", `aevalsrc=0.5*sin(2*PI*440*t)*(${sounding}):d=${SECONDS}:s=16000`, "-c:a", "pcm_s16le", path.join(root, "raw", "talk.wav")]);
});
afterAll(() => {
  if (root) rmSync(root, { recursive: true, force: true });
});

async function cut(spec) {
  const events = [];
  await runJob(["cut", "--root", root], JSON.stringify({ path: "raw/talk.wav", captions: SAID, spec }), (e) => events.push(e));
  const last = events.at(-1);
  if (last?.event === "error") throw new Error(`${last.code}: ${last.message}`);
  return last.result;
}

test.skipIf(!ffmpeg)("a Medium cut keeps the sentence's pause, shortens the other, leaves the habit in and gives the retake's join a breath", async () => {
  const result = await cut({ ...SPEC, gaps: MEDIUM });
  const holds = (a, b) => result.ranges.some((r) => r.start <= a + 0.02 && r.end >= b - 0.02);
  // The 0.9 s after "home." is a beat and is all there; the 0.9 s after "Next" is a search for a word.
  expect(holds(2.4, 3.3)).toBe(true);
  expect(holds(3.7, 4.6)).toBe(false);
  // "so" sits in running speech: it stays, and the answer says so the way the page already reads.
  expect(result.kept).toEqual([[2, "clips"]]);
  expect(result.removed).toEqual([[9, "retake"], [10, "retake"]]);
  // The retake had no silence to join on, so the join has the take's own breath in it: a range of pure
  // pause, taken from inside what was removed, and every range still follows the one before.
  const breath = result.ranges.filter((r) => r.start >= 6.9 && r.end <= 7.2);
  expect(breath).toHaveLength(1);
  expect(breath[0].end - breath[0].start).toBeGreaterThanOrEqual(0.1);
  for (let k = 1; k < result.ranges.length; k++) expect(result.ranges[k].start).toBeGreaterThanOrEqual(result.ranges[k - 1].end);
  // And it is as long as what it kept, to the frame.
  const frames = result.ranges.reduce((n, r) => n + Math.round(r.end * result.fps) - Math.round(r.start * result.fps), 0);
  expect(Math.abs(result.seconds.cut - frames / result.fps)).toBeLessThan(2 / result.fps);
  expect(await cut({ ...SPEC, gaps: MEDIUM })).toEqual(result);
});

test.skipIf(!ffmpeg)("a Heavy cut is the cut it always was: one rule for every pause, and nothing put into a join", async () => {
  const result = await cut({ ...SPEC, gaps: HEAVY });
  // The steps a tight list has always gone through, by hand.
  const { env, threshold } = loudness(path.join(root, "raw", "talk.wav"), 0);
  const why = removedWords(SAID, SPEC);
  for (const i of clippingHabits(SAID, why, env, threshold)) why.delete(i);
  const { intervals } = trimSounds(keptIntervals(SAID, why, env), SAID, why, env, threshold);
  const { keep } = shortPieces(shortenGaps(intervals, env, threshold, HEAVY, WAITS), SAID, why, 2 / result.fps);
  expect(result.ranges).toEqual(keep.map((r) => ({ start: +r.start.toFixed(3), end: +r.end.toFixed(3) })));
  // Both pauses come down to the same quarter of a second.
  expect(result.ranges.some((r) => r.start <= 2.42 && r.end >= 3.28)).toBe(false);
});
