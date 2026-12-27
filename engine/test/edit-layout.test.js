import { expect, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { countFrames, FFMPEG, hasFfmpeg, run } from "../lib/ffmpeg.mjs";
import { SHADOW, hiddenDuring, layerSegments, layoutBoundaries, normalizeLayout, normalizeState, shadowOf, staticPlacement } from "../lib/layout.mjs";
import { matteSpans } from "../lib/matte.mjs";
import { planBatches, render } from "../lib/render.mjs";
import { buildTimeline, layoutRanges, readTimeline } from "../lib/timeline.mjs";

const CANVAS = [1920, 1080];

test("states normalise shapes, and cutouts drop borders and shadows", () => {
  expect(normalizeState({ rect: [10, 20, 300, 200], shape: "circle" }, CANVAS).r).toBe(100);
  expect(normalizeState({ rect: [0, 0, 400, 300], shape: "rounded" }, CANVAS).r).toBe(24);
  expect(normalizeState({}, CANVAS)).toMatchObject({ x: 0, y: 0, w: 1920, h: 1080, r: 0, hidden: false });
  const cut = normalizeState({ rect: [0, 0, 400, 600], removeBg: true, shadow: true, border: { width: 6 } }, CANVAS);
  expect(cut).toMatchObject({ removeBg: true, shadow: false, bw: 0 });
  // A shadow is drawn for a 1440-line picture; a number is the same shadow at another size.
  expect(shadowOf(normalizeState({ rect: [0, 0, 400, 300], shadow: true }, CANVAS))).toBe(SHADOW);
  const small = normalizeState({ rect: [0, 0, 400, 300], shadow: 0.75 }, CANVAS);
  expect(small).toMatchObject({ shadow: true, ss: 0.75 });
  expect(shadowOf(small)).toEqual({ blur: 18, dy: 10.5, pad: 48 });
});

test("the old single webcam shorthand becomes a one-state camera", () => {
  const l = normalizeLayout({ webcam: { source: "obs", crop: [1280, 720, 2560, 440], rect: [1600, 760, 260, 260], shape: "circle" } }, CANVAS);
  expect(l.camera.initial).toBe("pip");
  expect(l.camera.states.pip.r).toBe(130);
  expect(l.screen.initial).toBe("full");
});

test("layout keys become steady and transition segments", () => {
  const layer = normalizeLayout({ camera: { source: "a", crop: [1, 1, 0, 0], states: { bubble: {}, big: {}, full: {} } } }, CANVAS).camera;
  const segs = layerSegments(layer, [{ start: 2, ease: 0.5, camera: "big" }, { start: 5, ease: 0, camera: "full" }, { start: 6, ease: 1, screen: "x" }], 8, "camera");
  expect(segs.map((s) => [s.t0, s.t1, s.state ?? `${s.from}>${s.to}`])).toEqual([
    [0, 2, "bubble"],
    [2, 2.5, "bubble>big"],
    [2.5, 5, "big"],
    [5, 8, "full"],
  ]);
  expect(layoutBoundaries([segs], 30)).toEqual([60, 75, 150]);
  expect(() => layerSegments(layer, [{ start: 1, camera: "nope" }], 8, "camera")).toThrow("not defined");
});

test("a camera that was switched off is hidden for the stretch, and is back as it would have been", () => {
  const layer = normalizeLayout({ camera: { source: "a", crop: [1, 1, 0, 0], states: { bubble: {}, big: {} } } }, CANVAS).camera;
  const segs = layerSegments(layer, [{ start: 2, ease: 1, camera: "big" }], 8, "camera");
  const shape = (list) => list.map((s) => [s.t0, s.t1, s.state ?? `${s.from}>${s.to}`]);
  expect(hiddenDuring(segs, [])).toBe(segs);
  expect(hiddenDuring(segs, undefined)).toBe(segs);
  // Off inside a steady stretch, and off from the middle of a transition into the stretch after it.
  const hidden = hiddenDuring(segs, [[0.5, 1], [2.5, 4]]);
  expect(shape(hidden)).toEqual([[0, 0.5, "bubble"], [0.5, 1, "hidden"], [1, 2, "bubble"], [2, 2.5, "bubble>big"], [2.5, 4, "hidden"], [4, 8, "big"]]);
  // What is left of the transition still counts from where it began, so it does not start over.
  expect(hidden[3]).toMatchObject({ kStart: 2, ease: 1 });
  expect(layoutBoundaries([hidden], 30)).toEqual([15, 30, 60, 75, 120]);
  // Off through everything, and off past the end.
  expect(shape(hiddenDuring(segs, [[0, 8]]))).toEqual([[0, 8, "hidden"]]);
  expect(shape(hiddenDuring(segs, [[7, 20]]))).toEqual([[0, 2, "bubble"], [2, 3, "bubble>big"], [3, 7, "big"], [7, 8, "hidden"]]);
});

test("pieces split at layout boundaries without changing the total", () => {
  const plan = { fps: 30, ranges: layoutRanges([{ source: "a", start: 0, end: 4 }, { source: "a", start: 10, end: 14, speed: 2 }], 30) };
  const batches = planBatches(plan, 60, [45, 150]);
  const pieces = batches.flatMap((b) => b.pieces);
  expect(pieces.map((p) => [p.outStart, p.frames])).toEqual([
    [0, 45],
    [45, 75],
    [120, 30],
    [150, 30],
  ]);
  expect(pieces[3].srcStart).toBe(300 + 60); // 30 output frames at 2x = 60 source frames into the second range
  expect(pieces.reduce((n, p) => n + p.frames, 0)).toBe(180);
});

test("static placement covers the rect and keeps the focus point inside the picture", () => {
  const st = normalizeState({ rect: [0, 0, 300, 300], zoom: 1.5, focus: [0.5, 0.0] }, CANVAS);
  const pl = staticPlacement(1280, 720, st);
  expect(pl.sh).toBeGreaterThanOrEqual(450);
  expect(pl.sw).toBeCloseTo(800, -1);
  expect(pl.cropY).toBe(0); // focus at the top edge clamps the crop to the picture
  expect(pl.cropX).toBe(Math.round(pl.sw / 2 - 150));
});

test("matte spans map cutout time back through the cut, padded and merged", () => {
  const plan = {
    fps: 30,
    ranges: layoutRanges([{ source: "obs", start: 10, end: 20 }, { source: "obs", start: 30, end: 40, speed: 2 }], 30),
    layout: normalizeLayout({ camera: { source: "obs", crop: [1, 1, 0, 0], states: { pip: {}, cut: { removeBg: true } } } }, CANVAS),
  };
  const segs = { camera: [{ t0: 0, t1: 8, state: "pip" }, { t0: 8, t1: 12, state: "cut" }, { t0: 12, t1: 15, state: "pip" }] };
  expect(matteSpans(plan, segs)).toEqual([
    { source: "obs", start: 17.5, end: 20.5 },
    { source: "obs", start: 29.5, end: 34.5 },
  ]);
});

test.skipIf(!hasFfmpeg())(
  "renders camera states with transitions and a green-screen cutout",
  () => {
    const dir = mkdtempSync(path.join(tmpdir(), "edit-layout-"));
    try {
      const src = path.join(dir, "src.mp4");
      // OBS-style canvas: a red "screen" 320x180 on the left; a webcam on the right: green screen with a blue "person".
      run([
        "-f", "lavfi", "-i", "color=c=red:s=320x180:r=30:d=6",
        "-f", "lavfi", "-i", "color=c=0x00FF00:s=160x120:r=30:d=6",
        "-f", "lavfi", "-i", "color=c=blue:s=60x80:r=30:d=6",
        "-f", "lavfi", "-i", "sine=f=220:d=6:sample_rate=48000",
        "-filter_complex", "[1][2]overlay=50:40[cam];[0]pad=480:180:0:0:black[a];[a][cam]overlay=320:30[v]",
        "-map", "[v]", "-map", "3:a", "-c:v", "libx264", "-g", "15", "-pix_fmt", "yuv420p", "-c:a", "aac", src,
      ]);
      const edit = {
        canvas: [320, 180],
        sources: { obs: { path: src, crop: [320, 180, 0, 0] } },
        ranges: [{ source: "obs", start: 0, end: 6 }],
        camera: {
          source: "obs",
          crop: [160, 120, 320, 30],
          matte: { backend: "chromakey", color: "0x00FF00", similarity: 0.2, blend: 0.02 },
          states: {
            bubble: { rect: [230, 90, 80, 80], shape: "circle", border: { width: 4, color: "#FFBA08" } },
            cutout: { rect: [160, 0, 160, 180], removeBg: true },
          },
          initial: "bubble",
        },
        layout: [
          { at: { sec: 2 }, camera: "cutout", ease: 0.5 },
          { at: { sec: 4 }, camera: "hidden", ease: 0 },
        ],
      };
      const plan = readTimeline(buildTimeline(edit).timeline);
      const out = path.join(dir, "final.mp4");
      const r = render(plan, { out, encoder: "x264", batchSec: 2, log: () => {} });
      expect(countFrames(out)).toBe(180);
      expect(r.warnings).toEqual([]);
      const px = (t, x, y) =>
        [...execFileSync(FFMPEG, ["-v", "error", "-ss", String(t), "-i", out, "-vf", `crop=1:1:${x}:${y},format=rgb24`, "-frames:v", "1", "-f", "rawvideo", "-"])];
      const isRed = ([r, g, b]) => r > 180 && g < 80 && b < 80;
      const isGreen = ([r, g, b]) => g > 180 && r < 100 && b < 100;
      // Bubble (0–2 s): the circle's corner is outside the circle, so it shows the red screen; its centre shows green.
      expect(isRed(px(1, 232, 92))).toBe(true);
      expect(isGreen(px(1, 270, 115))).toBe(true);
      // Cutout (3 s): the green screen is keyed out (red shows through), the blue person stays.
      expect(isRed(px(3, 170, 10))).toBe(true);
      const [, , blue] = px(3, 240, 90);
      expect(blue).toBeGreaterThan(150);
      // Hidden (5 s): no camera at all.
      expect(isRed(px(5, 240, 90))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  180_000,
);

test.skipIf(!hasFfmpeg())(
  "a camera recorded as its own file is composited in sync, mirrored, and a muted range is silent",
  () => {
    const dir = mkdtempSync(path.join(tmpdir(), "edit-camfile-"));
    try {
      const screen = path.join(dir, "screen.mp4");
      const cam = path.join(dir, "cam.mp4");
      run(["-f", "lavfi", "-i", "color=c=red:s=320x180:r=30:d=4", "-f", "lavfi", "-i", "sine=f=440:d=4:sample_rate=48000",
        "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", screen]);
      // The webcam: green on its left half, blue on its right, at its own odd frame rate.
      run(["-f", "lavfi", "-i", "color=c=0x00FF00:s=80x60:r=29.67:d=4", "-f", "lavfi", "-i", "color=c=blue:s=80x60:r=29.67:d=4",
        "-filter_complex", "[0][1]hstack[v]", "-map", "[v]", "-c:v", "libx264", "-pix_fmt", "yuv420p", cam]);
      const edit = {
        canvas: [320, 180],
        sources: { s: { path: screen, crop: [320, 180, 0, 0], camera: { path: cam } } },
        ranges: [{ source: "s", start: 0, end: 2 }, { source: "s", start: 2, end: 4, mute: true }],
        camera: { mirror: true, states: { pip: { rect: [160, 0, 160, 60] } }, initial: "pip" },
      };
      const plan = readTimeline(buildTimeline(edit).timeline);
      expect(plan.ranges.map((r) => r.mute)).toEqual([false, true]);
      const out = path.join(dir, "final.mp4");
      const r = render(plan, { out, encoder: "x264", batchSec: 2, log: () => {} });
      expect(r.warnings).toEqual([]);
      const px = (t, x, y) =>
        [...execFileSync(FFMPEG, ["-v", "error", "-ss", String(t), "-i", out, "-vf", `crop=1:1:${x}:${y},format=rgb24`, "-frames:v", "1", "-f", "rawvideo", "-"])];
      // Mirrored: the webcam's blue (right) half shows on the left of the camera layer.
      const left = px(1, 200, 30);
      const right = px(1, 290, 30);
      expect(left[2]).toBeGreaterThan(150);
      expect(right[1]).toBeGreaterThan(150);
      expect(px(1, 60, 120)[0]).toBeGreaterThan(180); // the screen underneath stays red
      const vol = (a, b) =>
        spawnSync(FFMPEG, ["-v", "info", "-ss", String(a), "-t", String(b - a), "-i", out, "-af", "volumedetect", "-f", "null", "-"], { encoding: "utf8" }).stderr;
      const meanDb = (txt) => Number(/mean_volume: (-?[\d.]+) dB/.exec(txt)?.[1] ?? -91);
      expect(meanDb(vol(0.2, 1.8))).toBeGreaterThan(-40);
      expect(meanDb(vol(2.3, 3.8))).toBeLessThan(-60);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  180_000,
);
