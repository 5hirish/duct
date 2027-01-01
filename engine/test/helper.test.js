import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { canDrawCaptions, countFrames, hasFfmpeg, madeWhole, probe, run, runForLog } from "../lib/ffmpeg.mjs";
import { existingFile } from "../lib/guard.mjs";
import { JOBS, PROTOCOL, STILLS_MAX, THUMBNAIL_MAX, runJob } from "../helper.mjs";

const ffmpeg = hasFfmpeg();
let root;

/** Run one job the way the shell does and collect what it says. */
async function job(name, request, flags = ["--root", root]) {
  const events = [];
  const code = await runJob([name, ...flags], JSON.stringify(request), (e) => events.push(e));
  const last = events.at(-1);
  return { code, events, result: last?.result, error: last?.event === "error" ? last : null };
}

beforeAll(() => {
  if (!ffmpeg) return;
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "helper-root-")));
  mkdirSync(path.join(root, "raw"));
  // Four seconds of a moving test picture with a tone: enough to cut, speed up and count frames on.
  const clip = ["-f", "lavfi", "-i", "testsrc2=d=4:s=640x360:r=30", "-f", "lavfi", "-i", "sine=f=440:d=4", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac"];
  run([...clip, path.join(root, "raw", "screen.mp4")]);
  // A text file with a video's name: ffmpeg reads it as a list of files to open unless it is told not to.
  writeFileSync(path.join(root, "raw", "list.mp4"), "ffconcat version 1.0\nfile 'screen.mp4'\n");
});
afterAll(() => {
  if (root) rmSync(root, { recursive: true, force: true });
});

const edit = () => ({
  fps: 30,
  sources: { a: { path: "raw/screen.mp4" } },
  ranges: [
    { source: "a", start: 0, end: 1 },
    { source: "a", start: 2, end: 4, speed: 2 },
  ],
});

test("the helper says what it is without a folder or a request", async () => {
  const events = [];
  expect(await runJob(["version"], "", (e) => events.push(e))).toBe(0);
  expect(events).toEqual([{ event: "done", result: { protocol: PROTOCOL, jobs: JOBS, encoders: expect.any(Array), ffmpeg } }]);
});

test("a job it does not have, a missing folder and a request that is not JSON are errors, not crashes", async () => {
  const events = [];
  const emit = (e) => events.push(e);
  expect(await runJob(["shell", "--root", "/"], "{}", emit)).toBe(1);
  expect(events.at(-1)).toMatchObject({ event: "error", code: "bad_request", where: "job" });
  expect(await runJob(["probe", "--cwd", "/"], "{}", emit)).toBe(1);
  expect(events.at(-1)).toMatchObject({ event: "error", code: "bad_request" });
  if (!ffmpeg) return;
  expect(await runJob(["probe", "--root", "relative/dir"], "{}", emit)).toBe(1);
  expect(events.at(-1)).toMatchObject({ event: "error", code: "bad_root" });
  expect(await runJob(["probe", "--root", root], "not json", emit)).toBe(1);
  expect(events.at(-1)).toMatchObject({ event: "error", code: "bad_request", where: "request" });
});

test.skipIf(!ffmpeg)("probe reads a recording in the folder and names it the way it was asked for", async () => {
  const { code, result } = await job("probe", { path: "raw/screen.mp4" });
  expect(code).toBe(0);
  expect(result).toMatchObject({ path: "raw/screen.mp4", width: 640, height: 360, fps: 30, audioStreams: 1 });
  expect(result.seconds).toBeCloseTo(4, 1);
  expect(result.bytes).toBeGreaterThan(1000);
  expect((await job("probe", { path: "../private.mp4" })).error).toMatchObject({ code: "outside_folder", where: "path" });
  expect((await job("probe", { path: "raw/screen.mp4", extra: 1 })).error).toMatchObject({ where: "request.extra" });
});

test.skipIf(!ffmpeg)("stills shows one video at the moments asked for, and leaves nothing behind", async () => {
  const { code, result } = await job("stills", { path: "raw/screen.mp4", at: [0, 1.5, 99] });
  expect(code).toBe(0);
  expect(result.seconds).toBeCloseTo(4, 1);
  // Past the end is the last picture there is, and the answer says where it came from.
  expect(result.stills.map((s) => s.sec)).toEqual([0, 1.5, expect.any(Number)]);
  expect(result.stills[2].sec).toBeGreaterThan(3.5);
  for (const { image } of result.stills) {
    const picture = Buffer.from(image, "base64url");
    expect([picture[0], picture[1]]).toEqual([0xff, 0xd8]);
    expect(picture.length).toBeLessThanOrEqual(96 * 1024);
  }
  expect(new Set(result.stills.map((s) => s.image)).size).toBe(3);
  expect(readdirSync(path.join(root, ".duct", "stills"))).toEqual([]);

  run(["-f", "lavfi", "-i", "sine=f=440:d=2", "-c:a", "aac", path.join(root, "raw", "only-voice.mp4")]);
  expect((await job("stills", { path: "raw/only-voice.mp4", at: [0] })).error).toMatchObject({ code: "bad_type" });
  for (const at of [[], [-1], ["1"], Array(STILLS_MAX + 1).fill(1)]) {
    expect((await job("stills", { path: "raw/screen.mp4", at })).error).toMatchObject({ where: "at" });
  }
  expect((await job("stills", { path: "../private.mp4", at: [0] })).error).toMatchObject({ code: "outside_folder" });
});

test.skipIf(!ffmpeg)("a phone's portrait clip, stored on its side, is measured and rendered upright", async () => {
  // Copied, not decoded again, so the turn stays what it is in a phone's file: a note beside the picture.
  run(["-display_rotation", "90", "-i", path.join(root, "raw", "screen.mp4"), "-c", "copy", path.join(root, "raw", "phone.mp4")]);
  expect((await job("probe", { path: "raw/phone.mp4" })).result).toMatchObject({ width: 360, height: 640 });
  const { code } = await job("render", {
    edit: { fps: 30, sources: { a: { path: "raw/phone.mp4" } }, ranges: [{ source: "a", start: 0, end: 1 }] },
    out: "phone-cut.mp4", encoder: "x264",
  });
  expect(code).toBe(0);
  expect(probe(path.join(root, "phone-cut.mp4"))).toMatchObject({ width: 360, height: 640 });
  rmSync(path.join(root, "phone-cut.mp4"));
});

test.skipIf(!ffmpeg)("a video with no sound at all renders", async () => {
  run(["-f", "lavfi", "-i", "testsrc2=d=2:s=320x180:r=30", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", path.join(root, "raw", "silent.mp4")]);
  const { code, result } = await job("render", {
    edit: { fps: 30, sources: { a: { path: "raw/silent.mp4" } }, ranges: [{ source: "a", start: 0, end: 1 }] },
    out: "silent-cut.mp4", encoder: "x264",
  });
  expect(code).toBe(0);
  expect(result.seconds).toBe(1);
  expect(countFrames(path.join(root, "silent-cut.mp4"))).toBe(30);
  rmSync(path.join(root, "silent-cut.mp4"));
});

test.skipIf(!ffmpeg)("a picture laid over a video is there for as long as the plan says", async () => {
  run(["-f", "lavfi", "-i", "color=black:d=3:s=320x180:r=30", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", path.join(root, "raw", "black.mp4")]);
  run(["-f", "lavfi", "-i", "color=white:s=80x40", "-frames:v", "1", path.join(root, "raw", "logo.png")]);
  const out = path.join(root, "with-logo.mp4");
  const { code } = await job("render", {
    edit: {
      fps: 30, sources: { a: { path: "raw/black.mp4" } }, ranges: [{ source: "a", start: 0, end: 3 }],
      overlays: [{ file: "raw/logo.png", at: { sec: 0.5 }, dur: 1.5, x: 10, y: 10 }],
    },
    out: "with-logo.mp4", encoder: "x264",
  });
  expect(code).toBe(0);
  // The brightness of one pixel under the picture, before it, as it starts, as it ends, and after.
  const lit = [0.2, 0.6, 1.8, 2.5].map((at) => {
    const dot = path.join(root, "dot.gray");
    run(["-ss", String(at), "-i", out, "-frames:v", "1", "-vf", "crop=2:2:40:30,format=gray", "-f", "rawvideo", dot]);
    return readFileSync(dot)[0] > 128;
  });
  expect(lit).toEqual([false, true, true, false]);
  for (const file of [out, path.join(root, "dot.gray")]) rmSync(file);
});

test.skipIf(!ffmpeg)("a wait renders fast and silent to the frame, with its mark on its own frames only", async () => {
  run([
    "-f", "lavfi", "-i", "color=0x336699:d=10:s=640x360:r=30", "-f", "lavfi", "-i", "sine=f=440:d=10",
    "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", path.join(root, "raw", "blue.mp4"),
  ]);
  const out = path.join(root, "with-wait.mp4");
  const { code, error } = await job("render", {
    edit: {
      fps: 30,
      sources: { a: { path: "raw/blue.mp4" } },
      ranges: [
        { source: "a", start: 0, end: 1 },
        { source: "a", start: 1, end: 9, speed: 8, mute: true },
        { source: "a", start: 9, end: 10 },
        // Muted and quick, but slower than any wait: somebody's choice, so no mark.
        { source: "a", start: 0, end: 2, speed: 2, mute: true },
      ],
    },
    out: "with-wait.mp4", encoder: "x264",
  });
  expect(error).toBeNull();
  expect(code).toBe(0);
  // One second, eight seconds at 8x, one second, two seconds at 2x: exactly 120 frames.
  expect(countFrames(out)).toBe(120);
  // The middle of the mark's first triangle (`waitMark` puts a 32x20 tab at 595,13 on a 640x360 picture).
  const lit = [0, 29, 30, 45, 59, 60, 89, 105].map((n) => {
    const dot = path.join(root, "dot.gray");
    run(["-i", out, "-vf", `select=eq(n\\,${n}),crop=2:2:606:22,format=gray`, "-frames:v", "1", "-f", "rawvideo", dot]);
    return readFileSync(dot)[0] > 180;
  });
  expect(lit).toEqual([false, false, true, true, true, false, false, false]);
  // And it is heard on either side of the wait, never during it.
  const level = (from, to) => Number(runForLog(["-ss", String(from), "-t", String(to - from), "-i", out, "-vn", "-af", "volumedetect", "-f", "null", "-"]).match(/mean_volume: (-?[\d.]+) dB/)?.[1] ?? -91);
  expect(level(0.1, 0.9)).toBeGreaterThan(-40);
  expect(level(1.1, 1.9)).toBeLessThan(-60);
  expect(level(2.1, 2.9)).toBeGreaterThan(-40);
  for (const file of [out, path.join(root, "dot.gray")]) rmSync(file);
});

test.skipIf(!ffmpeg)("thumbnail answers for each recording it can read, and a bad one does not sink the rest", async () => {
  // A voiceover: a length, no picture.
  run(["-f", "lavfi", "-i", "sine=f=440:d=2", "-c:a", "aac", path.join(root, "raw", "voice.m4a")]);
  const asked = ["raw/screen.mp4", "raw/voice.m4a", "raw/gone.mp4", "../private.mp4", "raw/list.mp4"];
  const { code, events, result } = await job("thumbnail", { paths: asked });
  expect(code).toBe(0);
  const [screen, voice, gone, outsideFolder, list] = result.items;
  expect(screen).toMatchObject({ path: "raw/screen.mp4", width: 640, height: 360 });
  expect(screen.seconds).toBeCloseTo(4, 1);
  expect(screen.bytes).toBeGreaterThan(1000);
  expect(Date.now() - screen.modified).toBeLessThan(60_000);
  // base64url: no slash for the shell's path scrub to find, and a JPEG once decoded.
  expect(screen.image).toMatch(/^[A-Za-z0-9_-]+$/);
  const picture = Buffer.from(screen.image, "base64url");
  expect([picture[0], picture[1]]).toEqual([0xff, 0xd8]);
  expect(picture.length).toBeLessThan(96 * 1024);
  expect(voice).toMatchObject({ path: "raw/voice.m4a", width: null, image: null });
  expect(voice.seconds).toBeCloseTo(2, 0);
  expect(gone).toEqual({ path: "raw/gone.mp4", code: "not_found" });
  expect(outsideFolder).toEqual({ path: "../private.mp4", code: "outside_folder" });
  expect(list).toEqual({ path: "raw/list.mp4", code: "unreadable" });
  expect(events.filter((e) => e.event === "progress").at(-1)).toEqual({ event: "progress", stage: "thumbnail", done: 5, total: 5 });

  // The picture is kept in .duct/thumbs, at 480 on its long side, and a second ask makes nothing new.
  const dir = path.join(root, ".duct", "thumbs");
  const kept = readdirSync(dir);
  expect(kept).toHaveLength(1);
  expect(probe(path.join(dir, kept[0]))).toMatchObject({ width: 480, height: 270 });
  expect((await job("thumbnail", { paths: asked })).result).toEqual(result);
  expect(readdirSync(dir)).toEqual(kept);

  expect((await job("thumbnail", { paths: [] })).error).toMatchObject({ where: "paths" });
  expect((await job("thumbnail", { paths: Array(THUMBNAIL_MAX + 1).fill("raw/screen.mp4") })).error).toMatchObject({ where: "paths" });
  expect((await job("thumbnail", { paths: [7] })).error).toMatchObject({ where: "paths" });
  expect((await job("thumbnail", { paths: asked, width: 4000 })).error).toMatchObject({ where: "request.width" });
});

// A screen recording has a picture only where the screen changed: this one is black for a second, stands
// still for two, is white from 3 s to 4 s, and its sound runs on to 6 s. 0.11.0 answered a moment in the
// still with the screen's next change, and a moment after the last picture with no picture (#940).
test.skipIf(!ffmpeg)("a still and a tile show what was on screen at that moment, however long ago it was drawn", async () => {
  const file = path.join(root, "raw", "still.mp4");
  run([
    "-f", "lavfi", "-i", "color=c=black:s=160x90:r=30:d=6,drawbox=enable='gte(n,90)':c=white:t=fill,select='lt(n,30)+between(n,90,120)'",
    "-f", "lavfi", "-i", "sine=f=440:d=6", "-fps_mode", "passthrough", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", file,
  ]);
  const white = (image) => {
    const jpg = path.join(root, "still.jpg");
    const dot = path.join(root, "still.gray");
    writeFileSync(jpg, Buffer.from(image, "base64url"));
    run(["-i", jpg, "-frames:v", "1", "-vf", "scale=1:1,format=gray", "-f", "rawvideo", dot]);
    const lit = readFileSync(dot)[0] > 128;
    for (const made of [jpg, dot]) rmSync(made);
    return lit;
  };
  try {
    const { result } = await job("stills", { path: "raw/still.mp4", at: [0.5, 2, 3.5, 5] });
    expect(result.stills.map((s) => white(s.image))).toEqual([false, false, true, true]);
    // The tile is from a fifth of the way in, 1.2 s here: inside the still, so black.
    const { result: tiles } = await job("thumbnail", { paths: ["raw/still.mp4"] });
    expect(white(tiles.items[0].image)).toBe(false);
  } finally {
    rmSync(file);
  }
});

// A take from a 120 Hz screen: 30 pictures a second, handed over on the screen's own beat, so two of them
// are a 120th of a second apart now and then and the file says 120 frames a second. 0.11.0 took the file's
// word: `probe` and `cut` answered 120, and the render made 120 frames a second, three in four of them
// copies (#943).
test.skipIf(!ffmpeg)("a recording that says 120 frames a second is worked on at 60, by probe, cut and render alike", async () => {
  const file = path.join(root, "raw", "fast.mp4");
  run([
    "-f", "lavfi", "-i", "testsrc2=d=3:s=320x180:r=120,select='not(mod(n,4))+eq(n,5)+eq(n,131)'",
    "-f", "lavfi", "-i", "aevalsrc=0.5*sin(2*PI*440*t)*lt(mod(t\\,1)\\,0.6):d=3:s=16000",
    "-fps_mode", "passthrough", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", file,
  ]);
  try {
    expect(probe(file).rate).toBe("120/1");
    expect((await job("probe", { path: "raw/fast.mp4" })).result.fps).toBe(60);
    const captions = [0, 1, 2].map((i) => ({ text: `w${i}`, startMs: i * 1000, endMs: i * 1000 + 600 }));
    const cut = (await job("cut", { path: "raw/fast.mp4", captions, spec: {} })).result;
    expect(cut.fps).toBe(60);
    // A plan carries the rate `cut` answered. One kept from before still says 120, and one that says
    // nothing is read from the file: each is two seconds at 60 frames a second.
    for (const fps of [cut.fps, 120, undefined]) {
      const { code } = await job("render", {
        edit: { ...(fps && { fps }), sources: { a: { path: "raw/fast.mp4" } }, ranges: [{ source: "a", start: 0.5, end: 2.5 }] },
        out: "fast-cut.mp4", encoder: "x264",
      });
      expect(code).toBe(0);
      const out = path.join(root, "fast-cut.mp4");
      expect(probe(out).rate).toBe("60/1");
      expect(countFrames(out)).toBe(120);
      rmSync(out);
    }
  } finally {
    rmSync(file);
  }
}, 60_000);

test.skipIf(!ffmpeg)("a text file named like a video is not run as a list of files to open", async () => {
  // The guard passes it (it is a file in the folder with a video's name), and plain ffmpeg follows it:
  // this probe reads screen.mp4 through the list. The helper's allowlists are what stop that.
  expect(probe(existingFile(root, "raw/list.mp4", "path", [".mp4"])).width).toBe(640);
  const { code, error } = await job("probe", { path: "raw/list.mp4" });
  expect(code).toBe(1);
  expect(error.code).toBe("failed");
  const plan = { ...edit(), sources: { a: { path: "raw/list.mp4" } } };
  expect((await job("render", { edit: plan, out: "renders/leak.mp4", encoder: "draft" })).code).toBe(1);
  expect(existsSync(path.join(root, "renders", "leak.mp4"))).toBe(false);
});

test.skipIf(!ffmpeg)("working files unused for two weeks are cleared, the one in use is kept", async () => {
  const audio = path.join(root, ".duct", "audio");
  const weeksAgo = new Date(Date.now() - 15 * 24 * 3600 * 1000);
  for (const name of ["0123456789abcdef", "fedcba9876543210", "notes"]) mkdirSync(path.join(audio, name), { recursive: true });
  writeFileSync(path.join(audio, "0123456789abcdef", "piece-000.mp3"), "old");
  for (const name of ["0123456789abcdef", "notes"]) utimesSync(path.join(audio, name), weeksAgo, weeksAgo);
  const { result } = await job("audio", { path: "raw/screen.mp4" });
  const inUse = path.dirname(path.join(root, result.pieces[0].file));
  // Back-date the one in use too: asking for it again marks it used, so it survives the next sweep.
  utimesSync(inUse, weeksAgo, weeksAgo);
  await job("audio", { path: "raw/screen.mp4" });
  // The stale hash goes; the recent one, the one in use and a name the helper never makes stay.
  expect(readdirSync(audio).sort()).toEqual([path.basename(inUse), "fedcba9876543210", "notes"].sort());
});

test.skipIf(!ffmpeg)("a .duct folder that is a link is never swept, even to a place inside the folder", async () => {
  const other = realpathSync(mkdtempSync(path.join(tmpdir(), "helper-link-")));
  try {
    mkdirSync(path.join(other, "raw"));
    writeFileSync(path.join(other, "raw", "screen.mp4"), readFileSync(path.join(root, "raw", "screen.mp4")));
    mkdirSync(path.join(other, "mine", "0123456789abcdef"), { recursive: true });
    const weeksAgo = new Date(Date.now() - 15 * 24 * 3600 * 1000);
    utimesSync(path.join(other, "mine", "0123456789abcdef"), weeksAgo, weeksAgo);
    mkdirSync(path.join(other, ".duct"));
    symlinkSync(path.join(other, "mine"), path.join(other, ".duct", "audio"));
    await job("audio", { path: "raw/screen.mp4" }, ["--root", other]);
    expect(existsSync(path.join(other, "mine", "0123456789abcdef"))).toBe(true);
  } finally {
    rmSync(other, { recursive: true, force: true });
  }
});

test.skipIf(!ffmpeg)("audio comes out as MP3 pieces inside .duct, and a second ask makes nothing new", async () => {
  const first = await job("audio", { path: "raw/screen.mp4" });
  expect(first.code).toBe(0);
  expect(first.result.pieces).toHaveLength(1);
  const piece = first.result.pieces[0];
  expect(piece).toMatchObject({ index: 0, start: 0, ownStart: 0, last: true });
  expect(piece.file).toMatch(/^\.duct\/audio\/[0-9a-f]{16}\/piece-000\.mp3$/);
  expect(probe(path.join(root, piece.file)).audioStreams).toBe(1);
  expect(first.events.filter((e) => e.event === "progress")).toEqual([{ event: "progress", stage: "audio", done: 1, total: 1 }]);
  const dir = path.dirname(path.join(root, piece.file));
  const before = readdirSync(dir);
  expect((await job("audio", { path: "raw/screen.mp4" })).result).toEqual(first.result);
  expect(readdirSync(dir)).toEqual(before);
  expect((await job("audio", { path: "raw/screen.mp4", stream: 3 })).error).toMatchObject({ code: "no_audio" });
});

test.skipIf(!ffmpeg)(
  "a plan renders to a new file in the folder, exact to the frame, and says how far along it is",
  async () => {
    const { code, events, result } = await job("render", { edit: edit(), out: "renders/final.mp4", encoder: "draft" });
    expect(events.at(-1).event).toBe("done");
    expect(code).toBe(0);
    // 1 s at 30 fps, then 2 s at double speed: 30 + 30 frames.
    expect(countFrames(path.join(root, "renders", "final.mp4"))).toBe(60);
    expect(result).toMatchObject({ out: "renders/final.mp4", batches: 1, rendered: 1 });
    expect(result.seconds).toBeCloseTo(2, 3);
    const stages = events.filter((e) => e.event === "progress").map((e) => [e.stage, e.done, e.total]);
    expect(stages).toEqual([["video", 0, 60], ["video", 60, 60], ["audio", undefined, undefined], ["join", undefined, undefined]]);
    // Nothing of the render is left outside .duct and the output, and no half-written file beside it.
    expect(readdirSync(path.join(root, "renders"))).toEqual(["final.mp4"]);
    expect(readdirSync(root).sort()).toEqual([".duct", "raw", "renders"]);

    // The same name again is refused before any work; another name reuses the batch that is done.
    const again = await job("render", { edit: edit(), out: "renders/final.mp4", encoder: "draft" });
    expect(again.error).toMatchObject({ code: "exists", where: "out" });
    const second = await job("render", { edit: edit(), out: "renders/second.mp4", encoder: "draft" });
    expect(second.result).toMatchObject({ out: "renders/second.mp4", rendered: 0 });
  },
  120_000,
);

test("a working file has its name only once it is whole", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "helper-whole-"));
  try {
    const file = path.join(dir, "master-0123.wav");
    // A write that is stopped part way: the file has no name the next run would trust.
    const stopped = () =>
      madeWhole(file, (tmp) => {
        writeFileSync(tmp, "half");
        throw new Error("stopped");
      });
    expect(stopped).toThrow("stopped");
    expect(readdirSync(dir)).toEqual(["master-0123.wav.part.wav"]);
    // The next run writes it again, over what was left, and only then names it.
    expect(madeWhole(file, (tmp) => writeFileSync(tmp, "whole"))).toBe(true);
    expect(readdirSync(dir)).toEqual(["master-0123.wav"]);
    expect(readFileSync(file, "utf8")).toBe("whole");
    // And a whole one is never made twice.
    const again = madeWhole(file, () => {
      throw new Error("made again");
    });
    expect(again).toBe(false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test.skipIf(!ffmpeg)(
  "a render that is sent the words writes them as captions beside the video, on the cut's clock",
  async () => {
    // Said in the first second, in the second that is cut, and in the stretch that plays at double speed.
    const words = [
      { text: "Hello", startMs: 100, endMs: 400 },
      { text: "there.", startMs: 500, endMs: 900 },
      { text: "cut", startMs: 1200, endMs: 1500 },
      { text: "me.", startMs: 1500, endMs: 1800 },
      { text: "And", startMs: 2200, endMs: 2600 },
      { text: "back", startMs: 2800, endMs: 3200 },
      { text: "again.", startMs: 3400, endMs: 3800 },
    ];
    expect((await job("probe", { path: "raw/screen.mp4" })).result.captions).toEqual(["srt", "vtt"]);
    // And what a word may carry beyond its text and times, for the same reason.
    expect((await job("probe", { path: "raw/screen.mp4" })).result.wordKeys).toEqual(["soundEndMs"]);
    const { code, result } = await job("render", { edit: edit(), out: "renders/said.mp4", encoder: "draft", captions: words });
    expect(code).toBe(0);
    expect(result.captions).toEqual({ srt: "renders/said.srt", vtt: "renders/said.vtt", cues: 1 });
    // The cut words are in no caption, and a word in the fast stretch is where it is heard: "again." ends
    // 3.8 s into the recording and 1.9 s into the video.
    expect(readFileSync(path.join(root, "renders", "said.srt"), "utf8")).toBe("1\n00:00:00,100 --> 00:00:01,900\nHello there. And back again.\n");
    expect(readFileSync(path.join(root, "renders", "said.vtt"), "utf8")).toBe("WEBVTT\n\n00:00:00.100 --> 00:00:01.900\nHello there. And back again.\n");
    // No half of a caption file is left among the working files.
    const work = path.join(root, ".duct", "render");
    expect(readdirSync(work).flatMap((dir) => readdirSync(path.join(work, dir))).filter((name) => /\.(srt|vtt)$/.test(name))).toEqual([]);

    // A caption file a person already has under that name is never replaced, and the video is not made either.
    writeFileSync(path.join(root, "renders", "taken.srt"), "theirs");
    const taken = await job("render", { edit: edit(), out: "renders/taken.mp4", encoder: "draft", captions: words });
    expect(taken.error).toMatchObject({ code: "exists", where: "out" });
    expect(existsSync(path.join(root, "renders", "taken.mp4"))).toBe(false);
    expect(readFileSync(path.join(root, "renders", "taken.srt"), "utf8")).toBe("theirs");
    // Without the words the same name renders, as it always did, and their file is still theirs.
    expect((await job("render", { edit: edit(), out: "renders/taken.mp4", encoder: "draft" })).result.captions).toBeUndefined();
    expect(readFileSync(path.join(root, "renders", "taken.srt"), "utf8")).toBe("theirs");

    // Words that were all cut make no file, and words that are not words are refused before any work.
    const silent = await job("render", { edit: edit(), out: "renders/silent.mp4", encoder: "draft", captions: words.slice(2, 4) });
    expect(silent.result.captions).toBeUndefined();
    expect(existsSync(path.join(root, "renders", "silent.srt"))).toBe(false);
    expect((await job("render", { edit: edit(), out: "renders/bad.mp4", encoder: "draft", captions: [{ text: "x" }] })).error).toMatchObject({ where: "captions[0].startMs" });
    expect(existsSync(path.join(root, "renders", "bad.mp4"))).toBe(false);
  },
  120_000,
);

// The ffmpeg inside Duct draws captions; the one on a contributor's machine may have been built without
// the library for it, and then there is nothing to test here (`editor-bundle.yml` runs these with Duct's).
test.skipIf(!ffmpeg || !canDrawCaptions())(
  "captions are drawn on the video while they are said, from files nobody else can write to",
  async () => {
    // A folder a person might really have: a colon, a quote, brackets, a comma and a semicolon all mean
    // something in a filter graph, and the caption file and the font are opened from inside it.
    const named = realpathSync(mkdtempSync(path.join(tmpdir(), "Q4: Maya's cut [final], take; ")));
    try {
      mkdirSync(path.join(named, "raw"));
      // Mid grey for four seconds: a dark band and white words both stand out from it.
      run(["-f", "lavfi", "-i", "color=0x808080:d=4:s=640x360:r=30", "-f", "lavfi", "-i", "sine=f=440:d=4", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", path.join(named, "raw", "grey.mp4")]);
      const here = ["--root", named];
      // The folders a render with captions makes for itself among the temporary files.
      const left = () => readdirSync(tmpdir()).filter((f) => f.startsWith("duct-captions-")).sort();
      const before = left();
      const plan = { fps: 30, sources: { a: { path: "raw/grey.mp4" } }, ranges: [{ source: "a", start: 0, end: 4 }] };
      const words = [{ text: "Hello", startMs: 1000, endMs: 1400 }, { text: "there.", startMs: 1400, endMs: 2000 }];
      const offered = (await job("probe", { path: "raw/grey.mp4" }, here)).result;
      expect(offered.captionStyles).toEqual(["band"]);
      // With the styles, the letters its font can write: "a" is among them and no kana is.
      const within = (code) => offered.captionLetters.some(([first, last]) => code >= first && code <= last);
      expect([within(0x61), within(0x3053)]).toEqual([true, false]);

      const drawn = await job("render", { edit: plan, out: "with.mp4", encoder: "x264", captions: words, captionStyle: "band" }, here);
      expect(drawn.error).toBeNull();
      expect(drawn.result.captions).toEqual({ srt: "with.srt", vtt: "with.vtt", cues: 1, style: "band" });
      // The same words with no style named are a caption file and an untouched picture, as before.
      const plain = await job("render", { edit: plan, out: "without.mp4", encoder: "x264", captions: words }, here);
      expect(plain.result.captions).toEqual({ srt: "without.srt", vtt: "without.vtt", cues: 1 });

      // Where the band sits on a 640x360 picture (`captionBand`: words 20 px, 22 px from the bottom). The
      // darkest and the lightest a grey frame gets there: only the band is darker, only the words lighter.
      const range = (file, sec) => {
        const strip = path.join(named, "strip.gray");
        run(["-ss", String(sec), "-i", path.join(named, file), "-frames:v", "1", "-vf", "crop=240:20:200:316,format=gray", "-f", "rawvideo", strip]);
        const px = readFileSync(strip);
        return [Math.min(...px), Math.max(...px)];
      };
      const [dark, light] = range("with.mp4", 1.5);
      expect(dark).toBeLessThan(70);
      expect(light).toBeGreaterThan(200);
      // Before the first word and after the caption has gone, the picture is the recording's own.
      for (const sec of [0.5, 3.5]) for (const level of range("with.mp4", sec)) expect(Math.abs(level - 128)).toBeLessThan(12);
      for (const level of range("without.mp4", 1.5)) expect(Math.abs(level - 128)).toBeLessThan(12);

      // Words the font cannot write are never drawn: its boxes on a band would be burned into the video.
      // The render goes ahead with an untouched picture, says no style, and the files keep every word.
      const japanese = [{ text: "こんにちは", startMs: 1000, endMs: 1400 }, { text: "世界。", startMs: 1400, endMs: 2000 }];
      const boxes = await job("render", { edit: plan, out: "ja.mp4", encoder: "x264", captions: japanese, captionStyle: "band" }, here);
      expect(boxes.error).toBeNull();
      expect(boxes.result.captions).toEqual({ srt: "ja.srt", vtt: "ja.vtt", cues: 1 });
      for (const level of range("ja.mp4", 1.5)) expect(Math.abs(level - 128)).toBeLessThan(12);
      expect(readFileSync(path.join(named, "ja.srt"), "utf8")).toContain("こんにちは 世界。");
      // One such word among others is enough, kept or cut: the page hides the switch by the same rule.
      const mixed = await job("render", { edit: plan, out: "mixed.mp4", encoder: "x264", captions: [...words, { text: "寿司", startMs: 2400, endMs: 2900 }], captionStyle: "band" }, here);
      expect(mixed.result.captions.style).toBeUndefined();
      for (const level of range("mixed.mp4", 1.5)) expect(Math.abs(level - 128)).toBeLessThan(12);

      // A style needs the words, and only a style the helper has.
      expect((await job("render", { edit: plan, out: "no-words.mp4", encoder: "x264", captionStyle: "band" }, here)).error).toMatchObject({ where: "captionStyle" });
      expect((await job("render", { edit: plan, out: "pop.mp4", encoder: "x264", captions: words, captionStyle: "pop" }, here)).error).toMatchObject({ where: "captionStyle" });

      // The filter opens the caption file and the font by itself, and libass opens every file in its font
      // folder. The attached folder may be one other people write to, so neither is kept in it: a render
      // leaves no caption file or font among the working files, and nothing behind in the temporary ones.
      const kept = readdirSync(named, { recursive: true }).map(String);
      expect(kept.filter((f) => /\.(ass|ttf)$/.test(f) || /(^|[\\/])fonts$/.test(f))).toEqual([]);
      expect(left()).toEqual(before);
      // A stranger's file where a font folder might be looked for is never opened: the render goes
      // ahead, the words are drawn in the helper's own font, and the file is left exactly where it was.
      mkdirSync(path.join(named, ".duct", "fonts"));
      const planted = path.join(named, ".duct", "fonts", "evil.ttf");
      writeFileSync(planted, "not a font");
      const again = await job("render", { edit: plan, out: "again.mp4", encoder: "x264", captions: words, captionStyle: "band" }, here);
      expect(again.result.captions.style).toBe("band");
      expect(range("again.mp4", 1.5)[1]).toBeGreaterThan(200);
      expect(readFileSync(planted, "utf8")).toBe("not a font");
      // The same words a second time reuse every batch, though the caption file was in another place:
      // a batch is kept by what its captions say. Other words are another picture.
      expect(again.result.rendered).toBe(0);
      const other = await job("render", { edit: plan, out: "other.mp4", encoder: "x264", captions: [{ text: "Goodbye.", startMs: 1000, endMs: 2000 }], captionStyle: "band" }, here);
      expect(other.result.rendered).toBe(1);
      expect(left()).toEqual(before);

      // A render that was stopped is killed and leaves its folder. The next one removes it once it is a
      // day old, and leaves one that may belong to a render still running in another window.
      const stale = mkdtempSync(path.join(tmpdir(), "duct-captions-"));
      const live = mkdtempSync(path.join(tmpdir(), "duct-captions-"));
      try {
        const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
        utimesSync(stale, twoDaysAgo, twoDaysAgo);
        await job("render", { edit: plan, out: "tidy.mp4", encoder: "x264", captions: words, captionStyle: "band" }, here);
        expect(existsSync(stale)).toBe(false);
        expect(existsSync(live)).toBe(true);
      } finally {
        rmSync(stale, { recursive: true, force: true });
        rmSync(live, { recursive: true, force: true });
      }
    } finally {
      rmSync(named, { recursive: true, force: true });
    }
  },
  120_000,
);

test.skipIf(!ffmpeg)("a render that was stopped leaves nothing the next one trusts, and its half-made video goes", async () => {
  // The working folder of the recording rendered above, put the way a stop in the middle of the sound
  // leaves it: the sound's files half-written under their unfinished names, and none under their own.
  // A render marks its working folder as used, so the one this recording's renders share is the newest.
  expect((await job("render", { edit: edit(), out: "renders/before-a-stop.mp4", encoder: "draft" })).code).toBe(0);
  const renders = path.join(root, ".duct", "render");
  const [work] = readdirSync(renders).map((name) => path.join(renders, name)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  const sound = readdirSync(work).filter((name) => /^(master|src)-.*\.(wav|flac)$/.test(name) && !name.includes(".part."));
  expect(sound.some((name) => name.startsWith("master-")) && sound.some((name) => name.startsWith("src-"))).toBe(true);
  for (const name of sound) {
    rmSync(path.join(work, name));
    writeFileSync(path.join(work, `${name}.part${path.extname(name)}`), "half a file");
  }
  // And two videos that never got their names: one from a render stopped an hour ago, one being written now.
  const [stopped, running] = [path.join(work, "out-0123456789abcdef.mp4"), path.join(work, "out-fedcba9876543210.mp4")];
  // And a file of somebody's own that only looks unfinished: its name is none of the engine's.
  const theirs = path.join(work, "holiday.part.mp4");
  const hourAgo = new Date(Date.now() - 3600 * 1000);
  for (const file of [stopped, running, theirs]) writeFileSync(file, "half a video");
  for (const file of [stopped, theirs]) utimesSync(file, hourAgo, hourAgo);

  const { code, result } = await job("render", { edit: edit(), out: "renders/after-a-stop.mp4", encoder: "draft" });
  expect(code).toBe(0);
  // The picture's batch was whole and is reused; the sound is made again, all two seconds of it.
  expect(result).toMatchObject({ rendered: 0 });
  const heard = runForLog(["-i", path.join(root, "renders", "after-a-stop.mp4"), "-vn", "-af", "astats=metadata=0", "-f", "null", "-"]);
  expect(Number(/time=(\d+):(\d+):([\d.]+)/.exec(heard.slice(heard.lastIndexOf("time=")))?.[3])).toBeCloseTo(2, 1);
  expect(existsSync(stopped)).toBe(false);
  expect(existsSync(running)).toBe(true);
  expect(existsSync(theirs)).toBe(true);
  // What this render needed has its own name again. A half-written file of another plan's stays unfinished,
  // under a name nothing reuses, until that plan is rendered or the sweep's wait is over.
  const whole = readdirSync(work).filter((name) => /^(master|src)-/.test(name) && !name.includes(".part."));
  expect(whole.some((name) => name.startsWith("master-")) && whole.some((name) => name.startsWith("src-"))).toBe(true);
  rmSync(running);
  rmSync(theirs);

  // A working folder that is a link to a folder of the person's is rendered in, and never swept: what
  // looks like a stopped render's video there is theirs.
  const mine = path.join(root, "mine-work");
  renameSync(work, mine);
  symlinkSync(mine, work);
  const kept = path.join(mine, "out-0123456789abcdef.mp4");
  writeFileSync(kept, "theirs");
  utimesSync(kept, hourAgo, hourAgo);
  try {
    expect((await job("render", { edit: edit(), out: "renders/through-a-link.mp4", encoder: "draft" })).code).toBe(0);
    expect(existsSync(kept)).toBe(true);
  } finally {
    rmSync(work);
    rmSync(kept, { force: true });
    renameSync(mine, work);
  }
}, 120_000);

test.skipIf(!ffmpeg)("a built-in style is applied by name, and a style that is not built in is refused", async () => {
  const styled = { ...edit(), style: "plain", canvas: [640, 360], fps: 30 };
  const { code, result } = await job("render", { edit: styled, out: "renders/plain.mp4", encoder: "draft" });
  expect(code).toBe(0);
  expect(countFrames(path.join(root, result.out))).toBe(60);
  // `sky-card` is a look now, drawn from the picture the helper carries: test/look.test.js renders it.
  expect((await job("render", { edit: { ...edit(), style: "../styles/x.json" }, out: "renders/x.mp4" })).error).toMatchObject({ where: "edit.style" });
  expect(existsSync(path.join(root, "renders", "x.mp4"))).toBe(false);
}, 120_000);

test.skipIf(!ffmpeg)("what the guard refuses never starts a render", async () => {
  const tries = [
    [{ ...edit(), voiceFilters: "amovie=/etc/passwd" }, "refused"],
    [{ ...edit(), camera: { matte: { backend: "command", command: "touch pwned" }, states: { t: {} } } }, "refused"],
    [{ ...edit(), sources: { a: { path: "../private.mp4" } } }, "outside_folder"],
    [{ ...edit(), camera: { source: "a", crop: [100, 100, 0, 0] } }, "bad_plan"],
  ];
  for (const [plan, code] of tries) {
    const r = await job("render", { edit: plan, out: "renders/no.mp4", encoder: "draft" });
    expect(r.error?.code).toBe(code);
    expect(r.events).toHaveLength(1);
  }
  expect((await job("render", { edit: edit(), out: "../escape.mp4" })).error).toMatchObject({ code: "outside_folder", where: "out" });
  expect((await job("render", { edit: edit(), out: "renders/no.mp4", encoder: "libx264 -f sh" })).error).toMatchObject({ where: "encoder" });
  expect(existsSync(path.join(root, "renders", "no.mp4"))).toBe(false);
  expect(existsSync("pwned")).toBe(false);
});
