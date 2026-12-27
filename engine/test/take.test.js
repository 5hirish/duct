// A take made by Duct's own recorder: the video, and the voice and the camera in files beside it. The page
// names the video only, so these drive the helper with the requests the page really sends.
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { countFrames, FFMPEG, hasFfmpeg, run } from "../lib/ffmpeg.mjs";
import { cornerCamera, onVideoClock, readTake } from "../lib/take.mjs";
import { runJob } from "../helper.mjs";

const ffmpeg = hasFfmpeg();
const KEY = "sk-or-v1-0123456789abcdef0123456789abcdef";
const realFetch = globalThis.fetch;
const SECONDS = 12;
// How far apart the files began, far enough that a sign or a file mixed up cannot pass: the voice half a
// second after the video, the camera a second and a half before it.
const VOICE_MS = 500;
const CAMERA_MS = -1500;
// A take with music on the screen, for ducking. The first take's voice pauses for only 0.4 s, which the
// ducking holds through on purpose (music that bobs between words is worse), so this one speaks for one
// second in every three.
const MUSIC_SECONDS = 9;
const MUTED_THEN = [{ file: "muted.voice-2.mp4", startsAfterMs: 7000 }, { file: "muted.voice-3.mp4", startsAfterMs: 11_500 }];
let root;

async function job(name, request) {
  const events = [];
  const code = await runJob([name, "--root", root], JSON.stringify(request), (e) => events.push(e));
  const last = events.at(-1);
  return { code, result: last?.result, error: last?.event === "error" ? last : null };
}

const at = (...parts) => path.join(root, ...parts);
const notes = (name, more = {}) => ({
  version: 1, video: `${name}.mp4`, voice: { file: `${name}.voice.mp4`, startsAfterMs: VOICE_MS }, camera: { file: `${name}.camera.mov`, startsAfterMs: CAMERA_MS }, clicks: [], ...more,
});
const write = (name, value) => writeFileSync(at("recordings", `${name}.take.json`), typeof value === "string" ? value : JSON.stringify(value));

/** How loud one tone is in a stretch of a file, in dB: each sound below has a pitch of its own. */
function loud(file, hz, from, to) {
  const { stderr } = Bun.spawnSync([FFMPEG, "-v", "info", "-ss", String(from), "-t", String(to - from), "-i", file, "-af", `bandpass=f=${hz}:w=40,bandpass=f=${hz}:w=40,volumedetect`, "-f", "null", "-"]);
  return Number(/mean_volume: (-?[\d.]+) dB/.exec(stderr.toString())?.[1] ?? -91);
}
const pixel = (file, sec, x, y) => [...execFileSync(FFMPEG, ["-v", "error", "-ss", String(sec), "-i", file, "-vf", `crop=1:1:${x}:${y},format=rgb24`, "-frames:v", "1", "-f", "rawvideo", "-"])];

beforeAll(() => {
  if (!ffmpeg) return;
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "helper-take-")));
  mkdirSync(at("recordings"));
  const x264 = ["-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p"];
  // The screen: black, with the computer's sound at 440 Hz all through.
  run(["-f", "lavfi", "-i", `color=c=black:s=640x360:r=30:d=${SECONDS}`, "-f", "lavfi", "-i", `sine=f=440:d=${SECONDS}:sample_rate=48000`, ...x264, "-c:a", "aac", at("recordings", "a.mp4")]);
  // The voice: 1500 Hz for the first 0.6 s of every second on the video's clock, so it is 0.5 s ahead in its own file.
  const own = VOICE_MS / 1000;
  run(["-f", "lavfi", "-i", `aevalsrc=0.5*sin(2*PI*1500*t)*lt(mod(t+${own}\\,1)\\,0.6):d=${SECONDS - own}:s=48000`, "-c:a", "aac", at("recordings", "a.voice.mp4")]);
  // The camera: red until the video's sixth second, blue after it.
  const turn = 6 - CAMERA_MS / 1000;
  run(["-f", "lavfi", "-i", `color=c=red:s=320x180:r=30:d=${turn}`, "-f", "lavfi", "-i", `color=c=blue:s=320x180:r=30:d=${SECONDS - 6}`, "-filter_complex", "[0][1]concat=n=2:v=1:a=0[v]", "-map", "[v]", ...x264, at("recordings", "a.camera.mov")]);
  write("a", notes("a"));
  // The same screen with the computer's sound off, and only a voice beside it.
  run(["-i", at("recordings", "a.mp4"), "-an", "-c:v", "copy", at("recordings", "quiet.mp4")]);
  write("quiet", { version: 1, video: "quiet.mp4", voice: { file: "a.voice.mp4", startsAfterMs: VOICE_MS } });
  // Loud music on the screen (440 Hz at half of full scale) and a quiet voice (1500 Hz, 14 dB under it)
  // for the first second of every three.
  run(["-f", "lavfi", "-i", `color=c=black:s=640x360:r=30:d=${MUSIC_SECONDS}`, "-f", "lavfi", "-i", `aevalsrc=0.5*sin(2*PI*440*t):d=${MUSIC_SECONDS}:s=48000`, ...x264, "-c:a", "aac", at("recordings", "music.mp4")]);
  run(["-f", "lavfi", "-i", `aevalsrc=0.1*sin(2*PI*1500*t)*lt(mod(t\\,3)\\,1):d=${MUSIC_SECONDS}:s=48000`, "-c:a", "aac", at("recordings", "music.voice.mp4")]);
  write("music", { version: 1, video: "music.mp4", voice: { file: "music.voice.mp4", startsAfterMs: 0 } });
  // A take whose mic was muted from 3.5 s to 7 s: the voice (a steady 1500 Hz) is in two files, the first
  // begun half a second into the video and 3 s long, the second begun at 7 s and 2 s long. A third file
  // has nothing in it: the mic was unmuted as the take was stopped.
  run(["-i", at("recordings", "a.mp4"), "-an", "-c:v", "copy", at("recordings", "muted.mp4")]);
  const said = (seconds, file) => run(["-f", "lavfi", "-i", `aevalsrc=0.5*sin(2*PI*1500*t):d=${seconds}:s=48000`, "-c:a", "aac", at("recordings", file)]);
  said(3, "muted.voice.mp4");
  said(2, "muted.voice-2.mp4");
  run(["-f", "lavfi", "-i", "color=c=black:s=16x16:r=1:d=1", ...x264, at("recordings", "muted.voice-3.mp4")]);
  write("muted", { version: 1, video: "muted.mp4", voice: { file: "muted.voice.mp4", startsAfterMs: 500, then: MUTED_THEN } });
}, 60_000);
afterAll(() => {
  if (root) rmSync(root, { recursive: true, force: true });
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

test("a file that began first is trimmed to the video and one that began later waits for it", () => {
  expect(onVideoClock(0.25, 10)).toBe("atrim=start=0.250,asetpts=PTS-STARTPTS,apad=whole_dur=10.000,atrim=end=10.000");
  expect(onVideoClock(-0.078, 10)).toBe("adelay=78:all=1,apad=whole_dur=10.000,atrim=end=10.000");
});

test("a camera nobody placed is a circle inside the bottom right corner, whatever the picture's shape", () => {
  for (const [w, h] of [[1920, 1080], [3024, 1964], [1080, 1920], [640, 360]]) {
    const { rect: [x, y, rw, rh], shape } = cornerCamera([w, h]).states.corner;
    expect(shape).toBe("circle");
    expect(rw).toBe(rh);
    expect(x).toBeGreaterThan(w / 2);
    expect(y).toBeGreaterThan(h / 2);
    expect(x + rw).toBeLessThan(w);
    expect(y + rh).toBeLessThan(h);
  }
});

test.skipIf(!ffmpeg)("a take file is read like a plan: files by name beside the video, and nothing else", () => {
  const video = at("recordings", "a.mp4");
  try {
    expect(readTake(root, video)).toEqual({
      voice: { path: at("recordings", "a.voice.mp4"), offset: -0.5 }, camera: { path: at("recordings", "a.camera.mov"), offset: 1.5 }, clicks: [], warnings: [],
    });
    expect(readTake(root, at("recordings", "a.voice.mp4"))).toEqual({ warnings: [] });
    for (const bad of ["not json", "[]", "null", notes("a", { version: 2 }), notes("b")]) {
      write("a", bad);
      expect(readTake(root, video)).toEqual({ warnings: [] });
    }
    writeFileSync(at("private.mp4"), "x");
    symlinkSync("/etc/hosts", at("recordings", "link.mp4"));
    for (const file of ["../private.mp4", "/etc/hosts", "..\\private.mp4", "link.mp4", "gone.mp4", "a.take.json", 7, null]) {
      write("a", { version: 1, video: "a.mp4", voice: { file, startsAfterMs: 0 } });
      const take = readTake(root, video);
      expect(take.voice).toBeUndefined();
      expect(take.warnings).toHaveLength(1);
    }
    for (const startsAfterMs of ["0", null, 1e9]) {
      write("a", { version: 1, video: "a.mp4", voice: { file: "a.voice.mp4", startsAfterMs } });
      expect(readTake(root, video).voice).toBeUndefined();
    }
  } finally {
    write("a", notes("a"));
  }
});

test.skipIf(!ffmpeg)("the moments marked in a take reach the page, and only the ones the video has", async () => {
  const video = at("recordings", "a.mp4");
  try {
    expect((await job("probe", { path: "recordings/a.mp4" })).result.marks).toBeUndefined();
    // Out of order, one twice, some that are no time at all, and one past the end of a 12 s video.
    write("a", notes("a", { marks: [4250, 1500, 1500, "7000", -30, null, 90_000] }));
    expect(readTake(root, video).marks).toEqual([1.5, 4.25, 90]);
    expect((await job("probe", { path: "recordings/a.mp4" })).result.marks).toEqual([1.5, 4.25]);
    // A list that is not one, or a file that was not ours to begin with, is passed over.
    // Where a take was paused is written beside them and read by nothing: the video is already whole.
    write("a", notes("a", { marks: [1500], pauses: [61_200] }));
    expect(readTake(root, video)).toMatchObject({ marks: [1.5], warnings: [] });
    expect(readTake(root, video).pauses).toBeUndefined();
    write("a", notes("a", { marks: "1500" }));
    expect(readTake(root, video).marks).toBeUndefined();
    write("a", notes("a", { marks: Array.from({ length: 500 }, (_, n) => n * 10) }));
    expect(readTake(root, video).marks).toHaveLength(200);
  } finally {
    write("a", notes("a"));
  }
});

test.skipIf(!ffmpeg)("a voice beside a silent video counts as its sound", async () => {
  expect((await job("probe", { path: "recordings/quiet.mp4" })).result.audioStreams).toBe(1);
  expect((await job("probe", { path: "recordings/a.mp4" })).result.audioStreams).toBe(2);
});

test.skipIf(!ffmpeg)("the speech model hears the voice alone, on the video's clock", async () => {
  let heard;
  globalThis.fetch = async (_url, init) => {
    heard = Buffer.from(JSON.parse(init.body).input_audio.data, "base64");
    return Response.json({ words: [{ word: "hello", start: 1, end: 1.6 }] });
  };
  const { error, result } = await job("transcribe", { path: "recordings/a.mp4", key: KEY });
  expect(error).toBeNull();
  // The words belong to the recording the page knows, not to a file it has never heard of.
  expect(result).toMatchObject({ path: "recordings/a.mp4", captions: [{ text: "hello", startMs: 1000, endMs: 1600 }] });
  const file = at("heard.mp3");
  writeFileSync(file, heard);
  expect(loud(file, 1500, 2.1, 2.5)).toBeGreaterThan(-25);
  expect(loud(file, 1500, 2.7, 2.95)).toBeLessThan(-45);
  expect(loud(file, 440, 2, 5)).toBeLessThan(-45);
});

test.skipIf(!ffmpeg)("silences are found in the voice, though the computer's sound never stops", async () => {
  const captions = Array.from({ length: SECONDS }, (_, i) => ({ text: `w${i}`, startMs: i * 1000, endMs: i * 1000 + 600 }));
  const { error, result } = await job("cut", { path: "recordings/a.mp4", captions, spec: { cuts: [{ words: [4, 4], text: "w4", why: "yours" }], gaps: { maxSec: 0.2 } } });
  expect(error).toBeNull();
  expect(result.path).toBe("recordings/a.mp4");
  // Every pause between words is 0.4 s of the voice's own silence, so each is shortened and makes a join.
  expect(result.ranges.length).toBeGreaterThan(8);
  for (const { start, end } of result.ranges) {
    // No join falls inside a word: those run from each whole second to 0.6 past it, on the video's clock.
    for (const t of [start, end]) if (t > 0 && t < SECONDS - 0.5) expect(t % 1 > 0.58 || t % 1 < 0.02).toBe(true);
  }
});

test.skipIf(!ffmpeg)("a render holds the screen, the voice, the computer's sound and the camera, all cut together", async () => {
  // Exactly what the page sends: the video's path and the kept ranges.
  const edit = { fps: 30, sources: { a: { path: "recordings/a.mp4" } }, ranges: [{ source: "a", start: 1, end: 3 }, { source: "a", start: 5, end: 8 }] };
  const { error, result } = await job("render", { edit, out: "recordings/a.edited.mp4", encoder: "draft" });
  expect(error).toBeNull();
  expect(result.warnings).toEqual([]);
  const out = at(result.out);
  expect(countFrames(out)).toBe(150);
  // The voice speaks for the first 0.6 s of each of the video's seconds; both cuts fall on whole ones.
  for (const sec of [0, 1, 2, 3, 4]) {
    expect(loud(out, 1500, sec + 0.1, sec + 0.5)).toBeGreaterThan(-30);
    expect(loud(out, 1500, sec + 0.7, sec + 0.95)).toBeLessThan(-45);
  }
  // The computer's sound is there all through, held down under a voice that never pauses for long.
  expect(loud(out, 440, 0.5, 4.5)).toBeGreaterThan(-60);
  // The camera turns blue at the video's 6.0, which is 3.0 in the cut.
  const { rect: [x, y, side] } = cornerCamera([640, 360]).states.corner;
  const face = (sec) => pixel(out, sec, x + side / 2, y + side / 2);
  for (const sec of [0.1, 1.9, 2.1, 2.9]) expect(face(sec)[0]).toBeGreaterThan(150);
  for (const sec of [3.1, 4.8]) expect(face(sec)[2]).toBeGreaterThan(150);
  expect(Math.max(...pixel(out, 1, 100, 100))).toBeLessThan(30); // the screen, untouched by the camera
}, 120_000);

test.skipIf(!ffmpeg)("a camera that was switched off while recording is not in the render for that stretch, and is back after it", async () => {
  // Off from the video's 2.0 to 5.5 and from 7 to 7.5. The file is one file, its picture standing still
  // through them, which is red until the video's sixth second and blue after it.
  write("a", notes("a", { camera: { file: "a.camera.mov", startsAfterMs: CAMERA_MS, off: [[7000, 7500], [2000, 5500], [3000, 1000], "soon", [1, 2, 3], [-5, 9]] } }));
  try {
    expect(readTake(root, at("recordings", "a.mp4")).camera).toEqual({ path: at("recordings", "a.camera.mov"), offset: 1.5, off: [[2, 5.5], [7, 7.5]] });
    // Kept: 1 to 3 and 5 to 8, so off from 1.0 to 2.5 of the cut (through the join at 2.0) and from 4.0 to 4.5.
    const edit = { fps: 30, sources: { a: { path: "recordings/a.mp4" } }, ranges: [{ source: "a", start: 1, end: 3 }, { source: "a", start: 5, end: 8 }] };
    const { error, result } = await job("render", { edit, out: "recordings/a.off.mp4", encoder: "draft" });
    expect(error).toBeNull();
    expect(result.warnings).toEqual([]);
    const out = at(result.out);
    expect(countFrames(out)).toBe(150);
    const { rect: [x, y, side] } = cornerCamera([640, 360]).states.corner;
    const face = (sec) => pixel(out, sec, x + side / 2, y + side / 2);
    expect(face(0.5)[0]).toBeGreaterThan(150); // red, before it was switched off
    for (const sec of [1.2, 1.9, 2.1, 2.4, 4.2]) expect(Math.max(...face(sec))).toBeLessThan(30); // the screen, where there was no camera
    expect(face(2.7)[0]).toBeGreaterThan(150); // back, still red: the video's 5.7
    for (const sec of [3.5, 4.7]) expect(face(sec)[2]).toBeGreaterThan(150); // blue from the video's 6.0, either side of the second stretch
  } finally {
    write("a", notes("a"));
  }
}, 120_000);

test.skipIf(!ffmpeg)("a voice is heard over a silent video, and a camera that is gone is said and left out", async () => {
  const edit = (name) => ({ fps: 30, sources: { a: { path: `recordings/${name}.mp4` } }, ranges: [{ source: "a", start: 0, end: 2 }] });
  const quiet = await job("render", { edit: edit("quiet"), out: "recordings/quiet.edited.mp4", encoder: "draft" });
  expect(quiet.error).toBeNull();
  expect(loud(at(quiet.result.out), 1500, 1.1, 1.5)).toBeGreaterThan(-30);
  renameSync(at("recordings", "a.camera.mov"), at("moved.mov"));
  try {
    const { error, result } = await job("render", { edit: edit("a"), out: "recordings/a.edited-2.mp4", encoder: "draft" });
    expect(error).toBeNull();
    expect(result.warnings).toEqual([expect.stringContaining("camera")]);
    const { rect: [x, y, side] } = cornerCamera([640, 360]).states.corner;
    expect(Math.max(...pixel(at(result.out), 1, x + side / 2, y + side / 2))).toBeLessThan(30);
  } finally {
    renameSync(at("moved.mov"), at("recordings", "a.camera.mov"));
  }
}, 120_000);

test.skipIf(!ffmpeg)("a voice that was muted is heard where the mic was on and is silent where it was not, in the preview and the render", async () => {
  const video = at("recordings", "muted.mp4");
  expect(readTake(root, video).voice).toEqual({
    path: at("recordings", "muted.voice.mp4"), offset: -0.5,
    then: [{ path: at("recordings", "muted.voice-2.mp4"), offset: -7 }, { path: at("recordings", "muted.voice-3.mp4"), offset: -11.5 }],
  });
  // On: 0.5 to 3.5 s and 7 to 9 s. Muted in between, and nothing after.
  const heardAsSaid = (file) => {
    expect(loud(file, 1500, 1, 3)).toBeGreaterThan(-25);
    expect(loud(file, 1500, 4, 6.5)).toBeLessThan(-60);
    expect(loud(file, 1500, 7.3, 8.7)).toBeGreaterThan(-25);
    expect(loud(file, 1500, 9.5, 11.5)).toBeLessThan(-60);
  };
  const listened = await job("listen", { path: "recordings/muted.mp4" });
  expect(listened.error).toBeNull();
  const heard = at("muted-heard.wav");
  run(["-f", "s16le", "-ar", String(listened.result.rate), "-ac", "1", "-i", at(listened.result.file), heard]);
  heardAsSaid(heard);
  const edit = { fps: 30, sources: { a: { path: "recordings/muted.mp4" } }, ranges: [{ source: "a", start: 0, end: SECONDS }] };
  const rendered = await job("render", { edit, out: "recordings/muted.edited.mp4", encoder: "draft" });
  expect(rendered.error).toBeNull();
  heardAsSaid(at(rendered.result.out));
  // The files are made one once, among the helper's own working files, and never beside the recording.
  const joined = readdirSync(at(".duct", "voice")).filter((name) => /^[0-9a-f]{16}\.flac$/.test(name));
  expect(joined.length).toBeGreaterThanOrEqual(1);
  expect((await job("listen", { path: "recordings/muted.mp4" })).result).toEqual(listened.result);

  try {
    // A later file is read like the first: by name beside the video, after the one before, or passed over.
    for (const bad of [{ file: "../private.mp4", startsAfterMs: 7000 }, { file: "muted.voice-2.mp4", startsAfterMs: 400 }, { file: "muted.voice-2.mp4", startsAfterMs: "7000" }, { file: "gone.mp4", startsAfterMs: 7000 }, null]) {
      write("muted", { version: 1, video: "muted.mp4", voice: { file: "muted.voice.mp4", startsAfterMs: 500, then: [bad] } });
      const take = readTake(root, video);
      expect(take.voice).toEqual({ path: at("recordings", "muted.voice.mp4"), offset: -0.5 });
      expect(take.warnings).toHaveLength(1);
    }
  } finally {
    write("muted", { version: 1, video: "muted.mp4", voice: { file: "muted.voice.mp4", startsAfterMs: 500, then: MUTED_THEN } });
  }
}, 120_000);

test.skipIf(!ffmpeg)("a camera the plan places goes where the plan says", async () => {
  const edit = {
    fps: 30, sources: { a: { path: "recordings/a.mp4" } }, ranges: [{ source: "a", start: 0, end: 1 }],
    camera: { states: { left: { rect: [0, 0, 200, 200] } } },
  };
  const { error, result } = await job("render", { edit, out: "recordings/placed.mp4", encoder: "draft" });
  expect(error).toBeNull();
  expect(pixel(at(result.out), 0.5, 100, 100)[0]).toBeGreaterThan(150);
  const { rect: [x, y, side] } = cornerCamera([640, 360]).states.corner;
  expect(Math.max(...pixel(at(result.out), 0.5, x + side / 2, y + side / 2))).toBeLessThan(30);
}, 120_000);

test.skipIf(!ffmpeg)("what the page plays while editing is the sound a render cuts: the computer and the voice, on the video's clock", async () => {
  const { result } = await job("listen", { path: "recordings/a.mp4" });
  expect(result).toMatchObject({ path: "recordings/a.mp4", rate: 24000 });
  const samples = statSync(at(result.file)).size / 2;
  expect(samples / result.rate).toBeCloseTo(SECONDS, 1);
  // As a file ffmpeg can listen to; the job's own has no header.
  const heard = at("heard.wav");
  run(["-f", "s16le", "-ar", String(result.rate), "-ac", "1", "-i", at(result.file), heard]);
  // The voice sounds for the first 0.6 s of every second of the video, and the computer all through,
  // under it.
  expect(loud(heard, 1500, 3.1, 3.5)).toBeGreaterThan(-25);
  expect(loud(heard, 1500, 3.7, 3.95)).toBeLessThan(-45);
  expect(loud(heard, 440, 3.7, 3.95)).toBeGreaterThan(-60);
  // Asked again it is the same file, and a path outside the folder is refused like any other.
  expect((await job("listen", { path: "recordings/a.mp4" })).result).toEqual(result);
  expect((await job("listen", { path: "../a.mp4" })).code).toBe(1);
  expect((await job("listen", { path: "recordings/a.mp4", rate: 8 })).error).toMatchObject({ where: "request.rate" });
});

test.skipIf(!ffmpeg)("music on the screen dips under the voice and comes back in its pauses, the same in the preview and the render", async () => {
  const listened = await job("listen", { path: "recordings/music.mp4" });
  expect(listened.error).toBeNull();
  const heard = at("music-heard.wav");
  run(["-f", "s16le", "-ar", String(listened.result.rate), "-ac", "1", "-i", at(listened.result.file), heard]);
  const edit = { fps: 30, sources: { a: { path: "recordings/music.mp4" } }, ranges: [{ source: "a", start: 0, end: MUSIC_SECONDS }] };
  const rendered = await job("render", { edit, out: "recordings/music.edited.mp4", encoder: "draft" });
  expect(rendered.error).toBeNull();
  const dips = [heard, at(rendered.result.out)].map((file) => {
    // The voice speaks from 3 to 4; by 5 it has been quiet for a second.
    const speaking = loud(file, 440, 3.3, 3.9);
    const paused = loud(file, 440, 5, 5.9);
    expect(paused - speaking).toBeGreaterThan(12);
    // Recorded, the music was 14 dB over the voice; now the voice is over the music.
    expect(loud(file, 1500, 3.3, 3.9)).toBeGreaterThan(speaking + 3);
    return paused - speaking;
  });
  // Mastering moves the whole render by one gain, so the render dips as far as the preview does.
  expect(Math.abs(dips[0] - dips[1])).toBeLessThan(1.5);
}, 120_000);
