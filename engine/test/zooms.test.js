// Zooms suggested from the clicks Duct's recorder saves (issue #701): which clicks become which zoom, what
// the page is told, and that a kept one, sent back as a plan, really zooms where the person clicked.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { FFMPEG, hasFfmpeg, run } from "../lib/ffmpeg.mjs";
import { ZOOM_LEAD, suggestZooms, zoomPlan } from "../lib/zooms.mjs";
import { runJob } from "../helper.mjs";

const ffmpeg = hasFfmpeg();
const SIZE = { width: 640, height: 360, seconds: 30 };
let root;

async function job(name, request) {
  const events = [];
  const code = await runJob([name, "--root", root], JSON.stringify(request), (e) => events.push(e));
  const last = events.at(-1);
  return { code, result: last?.result, error: last?.event === "error" ? last : null };
}
const at = (...parts) => path.join(root, ...parts);
const pixel = (file, sec, x, y) => [...execFileSync(FFMPEG, ["-v", "error", "-ss", String(sec), "-i", file, "-vf", `crop=1:1:${x}:${y},format=rgb24`, "-frames:v", "1", "-f", "rawvideo", "-"])];

beforeAll(() => {
  if (!ffmpeg) return;
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "helper-zooms-")));
  mkdirSync(at("recordings"));
  // Blue, with a red box in the top left: zoomed in on the box, the middle of the picture turns red.
  run(["-f", "lavfi", "-i", "color=c=blue:s=640x360:r=30:d=6", "-vf", "drawbox=x=0:y=0:w=200:h=120:c=red:t=fill", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", at("recordings", "a.mp4")]);
  writeFileSync(at("recordings", "a.take.json"), JSON.stringify({ version: 1, video: "a.mp4", clicks: [{ ms: 2000, x: 100, y: 60 }, { ms: 2400, x: 104, y: 61 }, "a click?", { ms: -5, x: 1, y: 1 }, { ms: 3000, x: "far" }] }));
  run(["-i", at("recordings", "a.mp4"), "-c", "copy", at("recordings", "plain.mp4")]);
  run(["-i", at("recordings", "a.mp4"), "-c", "copy", at("recordings", "deaf.mp4")]);
  writeFileSync(at("recordings", "deaf.take.json"), JSON.stringify({ version: 1, video: "deaf.mp4" }));
}, 60_000);
afterAll(() => {
  if (root) rmSync(root, { recursive: true, force: true });
});

test("a run of clicks is one zoom that eases in before the first and stays a little after the last", () => {
  const zooms = suggestZooms([{ sec: 5, x: 100, y: 100 }, { sec: 6.5, x: 102, y: 101 }, { sec: 8, x: 400, y: 200 }], SIZE);
  expect(zooms).toEqual([{ start: 5 - ZOOM_LEAD, end: 10.5, click: 5, x: 100, y: 100, path: [[ZOOM_LEAD, 100, 100], [3.6, 400, 200]], clicks: 3 }]);
});

test("clicks with a pause between them are separate zooms, unless the picture would only open and close again", () => {
  const apart = suggestZooms([{ sec: 2, x: 10, y: 10 }, { sec: 12, x: 600, y: 300 }], SIZE);
  expect(apart.map((z) => [z.click, z.clicks])).toEqual([[2, 1], [12, 1]]);
  expect(apart[1].path).toBeUndefined();
  // 3.5 s apart: too long to be one piece of work, too short a gap (0.4 s) to zoom out and back in.
  const close = suggestZooms([{ sec: 2, x: 10, y: 10 }, { sec: 5.5, x: 600, y: 300 }], SIZE);
  expect(close).toHaveLength(1);
  expect(close[0]).toMatchObject({ start: 2 - ZOOM_LEAD, end: 8, clicks: 2 });
});

test("a zoom never starts before the video or ends after it, and clicks outside the picture are passed over", () => {
  const zooms = suggestZooms([{ sec: 29.5, x: 10, y: 10 }, { sec: 0.2, x: 50, y: 50 }, { sec: 31, x: 5, y: 5 }, { sec: 10, x: 900, y: 5 }], SIZE);
  expect(zooms.map((z) => [z.start, z.end])).toEqual([[0, 2.7], [28.9, 30]]);
  expect(suggestZooms([{ sec: 1, x: 5, y: 5 }], { ...SIZE, width: 0 })).toEqual([]);
});

test("a kept zoom becomes a plan entry as deep as the person chose, kept inside the picture", () => {
  const [zoom] = suggestZooms([{ sec: 4, x: 20, y: 340 }], SIZE);
  expect(zoomPlan(zoom, { source: "a", width: 640, height: 360, depth: 2 })).toEqual({ at: { source: "a", t: 4 }, lead: ZOOM_LEAD, dur: 3.1, rect: [0, 180, 320, 180], max: 2 });
  expect(zoomPlan(zoom, { source: "a", width: 640, height: 360 }).rect).toEqual([0, 120, 427, 240]);
});

test.skipIf(!ffmpeg)("probe tells the page a take's clicks and the zooms they suggest, and nothing of the kind for other videos", async () => {
  const { result } = await job("probe", { path: "recordings/a.mp4" });
  expect(result.clicks).toEqual([{ sec: 2, x: 100, y: 60 }, { sec: 2.4, x: 104, y: 61 }]);
  expect(result.zooms).toEqual([{ start: 2 - ZOOM_LEAD, end: 4.9, click: 2, x: 100, y: 60, clicks: 2 }]);
  for (const name of ["plain", "deaf"]) {
    const other = (await job("probe", { path: `recordings/${name}.mp4` })).result;
    expect(other.width).toBe(640);
    expect(other.clicks).toBeUndefined();
    expect(other.zooms).toBeUndefined();
  }
});

test.skipIf(!ffmpeg)("a kept zoom, rendered, fills the picture with where the person clicked and lets go after", async () => {
  const { result: probed } = await job("probe", { path: "recordings/a.mp4" });
  const zoom = zoomPlan(probed.zooms[0], { source: "a", width: 640, height: 360, depth: 2 });
  const edit = { fps: 30, sources: { a: { path: "recordings/a.mp4" } }, ranges: [{ source: "a", start: 0, end: 6 }], zooms: [zoom] };
  const { error, result } = await job("render", { edit, out: "recordings/a.zoomed.mp4", encoder: "draft" });
  expect(error).toBeNull();
  const out = at(result.out);
  const [red, , blue] = pixel(out, 3, 320, 180);
  expect(red).toBeGreaterThan(150);
  expect(blue).toBeLessThan(100);
  // Before it eases in and after it eases out, the middle of the picture is the blue it always was.
  for (const sec of [0.5, 5.8]) expect(pixel(out, sec, 320, 180)[2]).toBeGreaterThan(150);
}, 60_000);
