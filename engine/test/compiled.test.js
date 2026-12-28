import { afterAll, beforeAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { canDrawCaptions, countFrames, hasFfmpeg, probe, run } from "../lib/ffmpeg.mjs";
import { PROTOCOL } from "../helper.mjs";

// The helper ships as one compiled file, and a compiled file is not the source tree: there is no
// styles folder beside it and no lib/ to read from. The first attempt to compile the engine rendered
// fine until a style was named. So the thing that ships is built here and made to do a styled render.
const ffmpeg = hasFfmpeg();
let dir;
let bin;
let root;

function helper(args, request = "") {
  const res = spawnSync(bin, args, { input: request, encoding: "utf8" });
  const events = res.stdout.trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
  return { status: res.status, events, last: events.at(-1) };
}

beforeAll(() => {
  dir = realpathSync(mkdtempSync(path.join(tmpdir(), "helper-bin-")));
  bin = path.join(dir, process.platform === "win32" ? "duct-engine.exe" : "duct-engine");
  const build = spawnSync(process.execPath, ["build", "--compile", path.join(import.meta.dir, "..", "helper.mjs"), "--outfile", bin], { encoding: "utf8" });
  if (build.status !== 0) throw new Error(`bun build --compile failed: ${build.stderr}`);
  root = path.join(dir, "folder");
  mkdirSync(path.join(root, "raw"), { recursive: true });
  if (ffmpeg) run(["-f", "lavfi", "-i", "testsrc2=d=2:s=640x360:r=30", "-f", "lavfi", "-i", "sine=f=440:d=2", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", path.join(root, "raw", "screen.mp4")]);
}, 120_000);
afterAll(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

test("the compiled helper answers with one JSON object per line", () => {
  const { status, events } = helper(["version"]);
  expect(status).toBe(0);
  expect(events).toHaveLength(1);
  expect(events[0].result.protocol).toBe(PROTOCOL);
});

test.skipIf(!ffmpeg)("the compiled helper renders with a built-in style and refuses what the source refuses", () => {
  const edit = { style: "plain", fps: 30, canvas: [640, 360], sources: { a: { path: "raw/screen.mp4" } }, ranges: [{ source: "a", start: 0, end: 1 }] };
  const ok = helper(["render", "--root", root], JSON.stringify({ edit, out: "final.mp4", encoder: "draft" }));
  expect(ok.last).toMatchObject({ event: "done", result: { out: "final.mp4" } });
  expect(ok.status).toBe(0);
  expect(countFrames(path.join(root, "final.mp4"))).toBe(30);
  expect(ok.events.some((e) => e.event === "progress" && e.stage === "video" && e.done === 30)).toBe(true);

  const no = helper(["render", "--root", root], JSON.stringify({ edit: { ...edit, voiceFilters: "anull" }, out: "no.mp4" }));
  expect(no.status).toBe(1);
  expect(no.last).toMatchObject({ event: "error", code: "refused", where: "edit.voiceFilters" });
}, 120_000);

test.skipIf(!ffmpeg)("the compiled helper lists a look and draws it from the picture it carries, with no file beside it", () => {
  const listed = helper(["probe", "--root", root], JSON.stringify({ path: "raw/screen.mp4" }));
  expect(listed.last.result.looks).toEqual([expect.objectContaining({ id: "sky-card", canvas: [1920, 1080] })]);
  const edit = { style: "sky-card", fps: 30, sources: { a: { path: "raw/screen.mp4" } }, ranges: [{ source: "a", start: 0, end: 1 }] };
  const ok = helper(["render", "--root", root], JSON.stringify({ edit, out: "sky.mp4", encoder: "draft" }));
  expect(ok.last).toMatchObject({ event: "done", result: { out: "sky.mp4" } });
  expect(probe(path.join(root, "sky.mp4"))).toMatchObject({ width: 1920, height: 1080 });
  expect(countFrames(path.join(root, "sky.mp4"))).toBe(30);
  // A point above the card, straight from the encoded file: the sky's blue, not the navy of a missing background.
  const dot = path.join(root, "dot.rgb");
  run(["-i", path.join(root, "sky.mp4"), "-frames:v", "1", "-vf", "crop=2:2:960:40,format=rgb24", "-f", "rawvideo", dot]);
  const [r, , b] = readFileSync(dot);
  expect(b).toBeGreaterThan(140);
  expect(b - r).toBeGreaterThan(40);
}, 240_000);

// The font captions are drawn in is inside the compiled file too, and libass looks nowhere else for one:
// without it the render would end with a band and no words. Skipped where this ffmpeg cannot draw.
test.skipIf(!ffmpeg || !canDrawCaptions())("the compiled helper draws captions in the font it carries", () => {
  run(["-f", "lavfi", "-i", "color=0x808080:d=2:s=640x360:r=30", "-f", "lavfi", "-i", "sine=f=440:d=2", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", path.join(root, "raw", "grey.mp4")]);
  const edit = { fps: 30, sources: { a: { path: "raw/grey.mp4" } }, ranges: [{ source: "a", start: 0, end: 2 }] };
  const words = [{ text: "Hello", startMs: 200, endMs: 900 }, { text: "there.", startMs: 900, endMs: 1800 }];
  const ok = helper(["render", "--root", root], JSON.stringify({ edit, out: "said.mp4", encoder: "x264", captions: words, captionStyle: "band" }));
  expect(ok.last).toMatchObject({ event: "done", result: { captions: { style: "band", cues: 1 } } });
  // Where the band sits on a 640x360 picture: on mid grey, only the band is darker and only words lighter.
  const strip = path.join(root, "strip.gray");
  run(["-ss", "1", "-i", path.join(root, "said.mp4"), "-frames:v", "1", "-vf", "crop=240:20:200:316,format=gray", "-f", "rawvideo", strip]);
  const px = readFileSync(strip);
  expect(Math.min(...px)).toBeLessThan(70);
  expect(Math.max(...px)).toBeGreaterThan(200);
}, 120_000);
