// The two helper jobs that deal in words: `transcribe` (the one job that reaches the network) and `cut`
// (a cut list placed on the real audio). The speech model is faked at fetch; ffmpeg is real.
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { hasFfmpeg, run } from "../lib/ffmpeg.mjs";
import { runJob } from "../helper.mjs";

const ffmpeg = hasFfmpeg();
const KEY = "sk-or-v1-0123456789abcdef0123456789abcdef";
const realFetch = globalThis.fetch;
let root;

async function job(name, request) {
  const events = [];
  const code = await runJob([name, "--root", root], JSON.stringify(request), (e) => events.push(e));
  const last = events.at(-1);
  return { code, events, result: last?.result, error: last?.event === "error" ? last : null };
}

// Thirty-six "words": a tone for the first 0.6 s of every second, silence for the rest. The transcript
// below says exactly that, so where a cut should land is known to the hundredth of a second.
const WORDS = 36;
const captions = Array.from({ length: WORDS }, (_, i) => ({ text: `w${i}`, startMs: i * 1000, endMs: i * 1000 + 600 }));

beforeAll(() => {
  if (!ffmpeg) return;
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "helper-words-")));
  mkdirSync(path.join(root, "raw"));
  run([
    "-f", "lavfi", "-i", `testsrc2=d=${WORDS}:s=320x180:r=30`,
    "-f", "lavfi", "-i", `aevalsrc=0.5*sin(2*PI*440*t)*lt(mod(t\\,1)\\,0.6):d=${WORDS}:s=16000`,
    "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac",
    path.join(root, "raw", "talk.mp4"),
  ]);
});
afterAll(() => {
  if (root) rmSync(root, { recursive: true, force: true });
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

/** Every file under a folder, as text, to look for something that must not be there. */
function everything(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && !/\.(mp3|mp4)$/.test(e.name))
    .map((e) => readFileSync(path.join(e.parentPath, e.name), "utf8"))
    .join("\n");
}

test.skipIf(!ffmpeg)("transcribe sends each piece to OpenRouter's speech endpoint and nowhere else, and gives the words in milliseconds", async () => {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), headers: init.headers, body: JSON.parse(init.body) });
    return Response.json({ text: "hello um world", words: [{ word: "hello", start: 0.5, end: 0.9 }, { word: "um", start: 1.2, end: 1.31 }, { text: "world", start: 2, end: 2.4 }, { word: "", start: 3, end: 3.1 }] });
  };
  const first = await job("transcribe", { path: "raw/talk.mp4", key: KEY });
  expect(first.error).toBeNull();
  expect(first.result).toEqual({
    path: "raw/talk.mp4",
    seconds: expect.any(Number),
    model: "nvidia/parakeet-tdt-0.6b-v3",
    // The filler is kept: finding it is the cut list's job, and it cannot cut what the transcript lost.
    captions: [{ text: "hello", startMs: 500, endMs: 900 }, { text: "um", startMs: 1200, endMs: 1310 }, { text: "world", startMs: 2000, endMs: 2400 }],
  });
  expect(calls).toHaveLength(1);
  expect(calls[0].url).toBe("https://openrouter.ai/api/v1/audio/transcriptions");
  expect(calls[0].headers.authorization).toBe(`Bearer ${KEY}`);
  expect(calls[0].body).toMatchObject({ model: "nvidia/parakeet-tdt-0.6b-v3", response_format: "verbose_json", timestamp_granularities: ["word"], input_audio: { format: "mp3" } });
  expect(Buffer.from(calls[0].body.input_audio.data, "base64").length).toBeGreaterThan(10_000);
  expect(first.events.filter((e) => e.stage === "transcribe")).toEqual([{ event: "progress", stage: "transcribe", done: 1, total: 1 }]);

  // A second ask pays for nothing: the piece's words are beside the piece.
  globalThis.fetch = async () => {
    throw new Error("asked the speech model twice for the same piece");
  };
  expect((await job("transcribe", { path: "raw/talk.mp4", key: KEY })).result).toEqual(first.result);

  // The key was used for the call and kept nowhere: not in the folder, not in anything the helper said.
  expect(everything(path.join(root, ".duct"))).not.toContain(KEY);
  expect(JSON.stringify(first.events)).not.toContain(KEY);
});

test.skipIf(!ffmpeg)("what the speech model refuses comes back as a code, without the key or the model's own words", async () => {
  rmSync(path.join(root, ".duct"), { recursive: true, force: true });
  const answer = (status) => async () => new Response(`key ${KEY} is not valid <script>`, { status });
  for (const [status, code] of [[401, "bad_key"], [402, "no_credit"], [429, "rate_limited"], [400, "stt_failed"]]) {
    globalThis.fetch = answer(status);
    const { error, events } = await job("transcribe", { path: "raw/talk.mp4", key: KEY });
    expect(error).toMatchObject({ code });
    expect(JSON.stringify(events)).not.toContain(KEY);
    expect(JSON.stringify(events)).not.toContain("script");
  }
  globalThis.fetch = async () => {
    throw new TypeError("fetch failed");
  };
  expect((await job("transcribe", { path: "raw/talk.mp4", key: KEY })).error).toMatchObject({ code: "offline" });
  globalThis.fetch = async () => Response.json({ text: "", words: [] });
  expect((await job("transcribe", { path: "raw/talk.mp4", key: KEY })).error).toMatchObject({ code: "no_speech" });

  // A key that could break a header, no key, and a model or an address from the page: none is sent anywhere.
  let asked = 0;
  globalThis.fetch = async () => {
    asked++;
    return Response.json({ words: [] });
  };
  expect((await job("transcribe", { path: "raw/talk.mp4", key: `${KEY}\r\nx-other: 1` })).error).toMatchObject({ code: "bad_key" });
  expect((await job("transcribe", { path: "raw/talk.mp4" })).error).toMatchObject({ code: "bad_key" });
  expect((await job("transcribe", { path: "raw/talk.mp4", key: KEY, model: "any/model" })).error).toMatchObject({ where: "request.model" });
  expect((await job("transcribe", { path: "raw/talk.mp4", key: KEY, url: "https://example.com" })).error).toMatchObject({ where: "request.url" });
  expect(asked).toBe(0);
}, 30_000);

test.skipIf(!ffmpeg)("cut places a cut list on the audio: the joins fall in the silence and the cut is as long as what was kept", async () => {
  const spec = { cuts: [{ words: [2, 3], text: "w2 w3", why: "retake" }, { words: [10, 10], text: "W10.", why: "tic" }], gaps: { maxSec: 5 } };
  const { result, error } = await job("cut", { path: "raw/talk.mp4", captions, spec });
  expect(error).toBeNull();
  expect(result.removed).toEqual([[2, "retake"], [3, "retake"], [10, "tic"]]);
  expect(result.counts).toEqual({ retake: 2, tic: 1 });
  expect(result.ranges).toHaveLength(3);
  // Each join sits in the 0.4 s of silence after a word, never inside a tone.
  const inSilence = (t) => t % 1 >= 0.59 || t % 1 <= 0.01;
  // The first word starts with the recording, so the first range does too (within the 30 ms a join may move).
  expect(result.ranges[0].start).toBeLessThanOrEqual(0.03);
  for (const r of result.ranges.slice(1)) expect(inSilence(r.start)).toBe(true);
  for (const r of result.ranges.slice(0, -1)) expect(inSilence(r.end)).toBe(true);
  // Three seconds of words went (two, then one), give or take where in the silence each join landed.
  expect(result.seconds.source).toBeCloseTo(WORDS, 0);
  expect(Math.abs(result.seconds.source - result.seconds.cut - 3)).toBeLessThan(0.5);
  expect(result.fps).toBe(30);
  // The same list gives the same ranges: the page never places a cut itself, so it can ask again.
  expect((await job("cut", { path: "raw/talk.mp4", captions, spec })).result).toEqual(result);
});

test.skipIf(!ffmpeg)("a wait of five seconds or more is kept, fast and muted, and counted; the page never asks for it", async () => {
  // Three words, eleven seconds of a screen loading with nobody talking, three more words.
  run([
    "-f", "lavfi", "-i", "testsrc2=d=17:s=320x180:r=30",
    "-f", "lavfi", "-i", "aevalsrc=0.5*sin(2*PI*440*t)*lt(mod(t\\,1)\\,0.6)*(lt(t\\,3)+gte(t\\,14)):d=17:s=16000",
    "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac",
    path.join(root, "raw", "wait.mp4"),
  ]);
  const spoken = [0, 1, 2, 14, 15, 16].map((s, i) => ({ text: `w${i}`, startMs: s * 1000, endMs: s * 1000 + 600 }));
  const { result, error } = await job("cut", { path: "raw/wait.mp4", captions: spoken, spec: {} });
  expect(error).toBeNull();
  const fast = result.ranges.filter((r) => r.speed);
  expect(fast).toHaveLength(1);
  const [wait] = fast;
  expect(wait).toMatchObject({ speed: 4, mute: true });
  // The fast part starts a lead after the last word and ends a tail before the next (0.2 s and 0.15 s).
  expect(wait.start).toBeGreaterThan(2.6);
  expect(wait.start).toBeLessThan(3);
  expect(wait.end).toBeGreaterThan(13.6);
  expect(wait.end).toBeLessThan(14);
  expect(result.counts).toEqual({ wait: 1 });
  // Every second of the recording is still there; the wait takes a quarter of its time.
  const kept = result.ranges.reduce((n, r) => n + r.end - r.start, 0);
  expect(kept).toBeGreaterThan(16.5);
  expect(result.seconds.cut).toBeCloseTo(result.seconds.source - (wait.end - wait.start) * 0.75, 1);
}, 30_000);

test.skipIf(!ffmpeg)("a tic glued to the word before it is kept and said so; one with a pause around it is cut", async () => {
  // Word 10's tone heard as two words, "it actually", with no gap between them anywhere in the sound.
  const glued = [...captions.slice(0, 10), { text: "it", startMs: 10000, endMs: 10300 }, { text: "actually", startMs: 10300, endMs: 10600 }, ...captions.slice(11)];
  const cuts = [{ words: [5, 5], text: "w5", why: "tic" }, { words: [11, 11], text: "actually", why: "tic" }];
  const { result, error } = await job("cut", { path: "raw/talk.mp4", captions: glued, spec: { cuts, gaps: { maxSec: 5 } } });
  expect(error).toBeNull();
  expect(result.removed).toEqual([[5, "tic"]]);
  expect(result.kept).toEqual([[11, "clips"]]);
  expect(result.counts).toEqual({ tic: 1 });
  // "actually" is still in the cut, whole, and only the one second around w5 went.
  expect(result.ranges.some((r) => r.start <= 10 && r.end >= 10.6)).toBe(true);
  expect(Math.abs(result.seconds.source - result.seconds.cut - 1)).toBeLessThan(0.3);
  // A retake in the same place is cut anyway: the sentence needs it gone, whatever the join costs.
  const retake = (await job("cut", { path: "raw/talk.mp4", captions: glued, spec: { cuts: [{ ...cuts[1], why: "retake" }], gaps: { maxSec: 5 } } })).result;
  expect(retake.removed).toEqual([[11, "retake"]]);
  expect(retake.kept).toEqual([]);
});

test.skipIf(!ffmpeg)("cut takes out a cough the transcript never had, and no word with it", async () => {
  // Words for the first 0.6 s of each second but 4 to 6, a room's hiss throughout, and a burst of noise
  // at 5.2 to 5.5 s that nobody wrote down: the speech model left the cough out.
  run([
    "-f", "lavfi", "-i", "aevalsrc=0.5*sin(2*PI*440*t)*lt(mod(t\\,1)\\,0.6)*not(between(t\\,4\\,6.99))+0.4*(random(0)-0.5)*between(t\\,5.2\\,5.5)+0.002*(random(1)-0.5):d=12:s=16000",
    path.join(root, "raw", "cough.wav"),
  ]);
  const words = [0, 1, 2, 3, 7, 8, 9, 10, 11].map((s) => ({ text: `w${s}`, startMs: s * 1000, endMs: s * 1000 + 600 }));
  const { result, error } = await job("cut", { path: "raw/cough.wav", captions: words, spec: { gaps: { maxSec: 5 } } });
  expect(error).toBeNull();
  expect(result.counts).toEqual({ sound: 1 });
  expect(result.removed).toEqual([]);
  expect(result.sounds).toHaveLength(1);
  const [{ start, end }] = result.sounds;
  expect(Math.abs(start - 5.1)).toBeLessThan(0.03);
  expect(Math.abs(end - 5.6)).toBeLessThan(0.03);
  // The cough is gone, every word is whole (the first within the 30 ms its in-point may move), and the cut
  // is shorter by the cough and its quiet edges alone.
  for (const r of result.ranges) expect(r.end <= 5.2 || r.start >= 5.5).toBe(true);
  for (const c of words) expect(result.ranges.some((r) => r.start <= c.startMs / 1000 + 0.03 && r.end >= c.endMs / 1000)).toBe(true);
  expect(Math.abs(result.seconds.source - result.seconds.cut - (end - start))).toBeLessThan(0.07);
});

test.skipIf(!ffmpeg)("chapters follow the cut, and a list that breaks YouTube's rules still cuts", async () => {
  const cuts = [{ words: [2, 3], text: "w2 w3", why: "clarity" }];
  const chapters = [{ word: 0, title: "Start" }, { word: 14, title: "Middle" }, { word: 28, title: "End" }];
  const good = (await job("cut", { path: "raw/talk.mp4", captions, spec: { cuts, chapters, gaps: { maxSec: 5 } } })).result;
  // Word 14 starts at 0:14 in the recording and two seconds earlier in the cut, which itself starts a
  // few hundredths in: 11.97 s, and a chapter is stamped on the second it falls in.
  expect(good.chapters).toEqual(["0:00 Start", "0:11 Middle", "0:25 End"]);
  expect(good.chapterProblem).toBeNull();
  const close = (await job("cut", { path: "raw/talk.mp4", captions, spec: { cuts, chapters: [chapters[0], { word: 5, title: "Too soon" }, chapters[2]] } })).result;
  expect(close.chapters).toBeNull();
  expect(close.chapterProblem).toMatch(/at least 10 s apart/);
  expect(close.ranges.length).toBeGreaterThan(0);
});

test.skipIf(!ffmpeg)("a cut list that does not fit the transcript is refused whole", async () => {
  const cut = (spec, words = captions) => job("cut", { path: "raw/talk.mp4", captions: words, spec });
  // The text is not the words at that place: the list was written against another transcript.
  expect((await cut({ cuts: [{ words: [2, 3], text: "something else", why: "retake" }] })).error).toMatchObject({ code: "bad_plan", where: "spec.cuts" });
  expect((await cut({ cuts: [{ words: [2, 99], text: "w2", why: "retake" }] })).error).toMatchObject({ where: "spec.cuts[0].words[1]" });
  expect((await cut({ cuts: [{ words: [3, 2], text: "w3 w2", why: "retake" }] })).error).toMatchObject({ where: "spec.cuts[0].words" });
  expect((await cut({ cuts: [{ words: [2, 2], text: "w2", why: "because I said so" }] })).error).toMatchObject({ where: "spec.cuts[0].why" });
  expect((await cut({ cuts: [], filter: "amovie=/etc/passwd" })).error).toMatchObject({ code: "refused", where: "spec.filter" });
  expect((await cut({ chapters: [{ word: 0, title: "a\nb" }] })).error).toMatchObject({ where: "spec.chapters[0].title" });
  expect((await cut({ from: 0, to: 0, cuts: [{ words: [0, 0], text: "w0", why: "clarity" }] })).error).toMatchObject({ where: "spec" });
  expect((await cut({}, [{ text: "w0", startMs: 500, endMs: 100 }])).error).toMatchObject({ where: "captions[0].endMs" });
  expect((await cut({}, [{ text: "w0", startMs: 0, endMs: 100, path: "/etc/passwd" }])).error).toMatchObject({ where: "captions[0].path" });
  // Where a word's sound ends is a key the helper knows, held inside the word.
  expect((await cut({}, [{ text: "w0", startMs: 0, endMs: 100, soundEndMs: 140 }])).error).toMatchObject({ where: "captions[0].soundEndMs" });
  expect((await cut({}, [{ text: "w0", startMs: 50, endMs: 100, soundEndMs: 40 }])).error).toMatchObject({ where: "captions[0].soundEndMs" });
  expect((await cut({}, [{ text: "w0", startMs: 0, endMs: 100, soundEndMs: "90" }])).error).toMatchObject({ where: "captions[0].soundEndMs" });
  expect((await cut({}, captions.map((word) => ({ ...word, soundEndMs: word.endMs - 100 })))).error).toBeNull();
  expect((await cut({}, [])).error).toMatchObject({ where: "captions" });
  expect((await job("cut", { path: "../talk.mp4", captions, spec: {} })).error).toMatchObject({ code: "outside_folder" });
});
