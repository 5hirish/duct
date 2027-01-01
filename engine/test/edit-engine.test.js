import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { countFrames, FFMPEG, FFPROBE, hasFfmpeg, probe, run, runForLog, workingRate } from "../lib/ffmpeg.mjs";
import { atempoChain, audioGraph, fitCrop, planBatches, render, voiceGroupGraph, voiceGroups, zoomCap, zoomExpressions } from "../lib/render.mjs";
import { analyse } from "../lib/speech.mjs";
import { buildTimeline, cameraOff, layoutRanges, mapSourceTime, readTimeline, retimeCaptions } from "../lib/timeline.mjs";

test("ranges snap to the frame grid and lay end to end, with speed changing the output length", () => {
  const laid = layoutRanges(
    [
      { source: "a", start: 1.01, end: 2.0 },
      { source: "a", start: 5, end: 9, speed: 2 },
    ],
    30,
  );
  expect(laid.map((r) => [r.srcStart, r.srcEnd, r.outStart, r.frames])).toEqual([
    [30, 60, 0, 30],
    [150, 270, 30, 60],
  ]);
});

test("where a take's camera was off is where it is hidden in the cut, and a stretch that was cut is nowhere", () => {
  // Kept: 10 to 12 s, then 20 to 24 s at twice the speed, so 2 s and then 2 s more of output.
  const laid = layoutRanges([{ source: "a", start: 10, end: 12 }, { source: "a", start: 20, end: 24, speed: 2 }, { source: "b", start: 0, end: 1 }], 30);
  const off = (...stretches) => cameraOff(laid, 30, { a: stretches });
  expect(off()).toEqual([]);
  expect(cameraOff(laid, 30, {})).toEqual([]);
  // Inside the first range; all of it cut; and running from the first range through the cut into the second.
  expect(off([10.5, 11])).toEqual([[0.5, 1]]);
  expect(off([13, 19])).toEqual([]);
  expect(off([11.5, 22])).toEqual([[1.5, 3]]);
  // Before the first range into it, and from the fast range past its end: only what plays.
  expect(off([0, 10.2], [23, 60])).toEqual([[0, 0.2], [3.5, 4]]);
  // Another source's camera was never off.
  expect(cameraOff(laid, 30, { b: [[0, 0.5]] })).toEqual([[4, 4.5]]);
});

test("source instants map onto the cut, and cut footage maps to null", () => {
  const laid = layoutRanges([{ source: "a", start: 10, end: 12 }, { source: "a", start: 20, end: 24, speed: 2 }], 30);
  expect(mapSourceTime(laid, 30, "a", 11)).toBeCloseTo(1, 6);
  expect(mapSourceTime(laid, 30, "a", 22)).toBeCloseTo(3, 6); // 2 s in + (2 s of source at 2x = 1 s)
  expect(mapSourceTime(laid, 30, "a", 15)).toBeNull();
  expect(mapSourceTime(laid, 30, "b", 11)).toBeNull();
});

test("captions are retimed onto the cut; words whose midpoint was cut are dropped", () => {
  const laid = layoutRanges([{ source: "a", start: 1, end: 2 }, { source: "a", start: 3, end: 4 }], 30);
  const caps = [
    { text: "keep", startMs: 1100, endMs: 1400, timestampMs: 1250, confidence: null },
    { text: "gone", startMs: 2200, endMs: 2600, timestampMs: 2400, confidence: null },
    { text: "late", startMs: 3500, endMs: 3900, timestampMs: 3700, confidence: null },
  ];
  expect(retimeCaptions(caps, laid, 30, "a").map((c) => [c.text, c.startMs, c.endMs])).toEqual([
    ["keep", 100, 400],
    ["late", 1500, 1900],
  ]);
});

test("where a word's sound ends moves onto the cut with it, and stays inside the word", () => {
  const laid = layoutRanges([{ source: "a", start: 1, end: 2 }, { source: "a", start: 3, end: 4 }], 30);
  const caps = [
    { text: "keep", startMs: 1100, endMs: 1400, soundEndMs: 1300 },
    { text: "late", startMs: 3500, endMs: 3900 },
    // Its sound was heard past the piece that stays: on the cut it ends where the word does.
    { text: "edge", startMs: 3900, endMs: 4000, soundEndMs: 4000 },
  ];
  expect(retimeCaptions(caps, laid, 30, "a").map((c) => [c.text, c.startMs, c.endMs, c.soundEndMs])).toEqual([
    ["keep", 100, 400, 300],
    ["late", 1500, 1900, undefined],
    ["edge", 1900, 2000, 2000],
  ]);
});

test("crops are narrowed to the canvas aspect instead of stretched", () => {
  expect(fitCrop([640, 400, 0, 0], [320, 200])).toEqual([640, 400, 0, 0]);
  expect(fitCrop([640, 400, 0, 0], [640, 360])).toEqual([640, 360, 0, 20]);
  expect(fitCrop([2560, 1600, 0, 0], [1080, 1920])).toEqual([900, 1600, 830, 0]);
});

test("zooms are capped at the source's own resolution and absent outside their window", () => {
  expect(zoomCap(2560, 1920)).toBeCloseTo(1.333, 3);
  expect(zoomCap(1920, 1920)).toBe(1);
  const z = [{ start: 10, dur: 3, rect: [0, 0, 640, 400], ramp: 0.5 }];
  expect(zoomExpressions(z, 0, 5, [2560, 1600, 0, 0], [1920, 1200])).toBeNull();
  const hit = zoomExpressions(z, 9, 5, [2560, 1600, 0, 0], [1920, 1200]);
  expect(hit.filter).toContain("zoompan=");
  expect(hit.warnings[0]).toContain("capped");
});

// What a file says is ffprobe's guess from the gaps between pictures: a take from a 120 Hz screen says 120
// and holds 30 pictures a second. 0.11.0 rendered at whatever the file said (#943).
test("the rate Duct works at is the file's own, or a whole fraction of it at 60 or under", () => {
  const held = (rate) => {
    const { num, den, value } = workingRate(rate);
    return [`${num}/${den}`, Number(value.toFixed(3))];
  };
  for (const same of ["24/1", "25/1", "30/1", "30000/1001", "50/1", "60/1", "60000/1001"]) expect(held(same)[0]).toBe(same);
  expect(held("120/1")).toEqual(["60/1", 60]);
  expect(held("240/1")).toEqual(["60/1", 60]);
  expect(held("120000/1001")).toEqual(["60000/1001", 59.94]);
  // A whole fraction, so a recording that really is this fast plays evenly: every second or third picture.
  expect(held("100/1")).toEqual(["50/1", 50]);
  expect(held("144/1")).toEqual(["48/1", 48]);
  // A page states a rate as a number, and holding one twice changes nothing.
  expect(held(120)).toEqual(["60/1", 60]);
  expect(held(119.88)[1]).toBe(59.94);
  expect(held("60/1")).toEqual(held(held("240/1")[0]));
});

test("long ranges are split so batches stay near the target length", () => {
  const plan = { fps: 30, ranges: layoutRanges([{ source: "a", start: 0, end: 200 }, { source: "a", start: 300, end: 310 }], 30) };
  const batches = planBatches(plan, 60);
  expect(batches.map((b) => b.frames)).toEqual([1800, 1800, 1800, 900]);
  expect(batches.flatMap((b) => b.pieces).reduce((n, p) => n + p.frames, 0)).toBe(6300);
});

test("atempo is chained when the speed is outside one instance's range", () => {
  expect(atempoChain(1)).toBe("");
  expect(atempoChain(2)).toBe("atempo=2,");
  expect(atempoChain(0.25)).toBe("atempo=0.5,atempo=0.5,");
});

test("ducked beds get a sidechain compressor keyed by the voice", () => {
  const plan = {
    fps: 30,
    totalFrames: 300,
    crossfadeMs: 30,
    ranges: layoutRanges([{ source: "a", start: 0, end: 5 }, { source: "a", start: 6, end: 11 }], 30),
    audio: [
      { start: 0, frames: 300, file: "bed.wav", gainDb: -18, duck: true, fadeIn: 1, fadeOut: 2 },
      { start: 90, frames: 9, file: "pop.wav", gainDb: -6, duck: false },
    ],
  };
  const { graph, inputs } = audioGraph(plan, { a: "a.flac" });
  expect(graph).toContain("sidechaincompress");
  expect(graph).toContain("afade=t=out:st=5:d=0.03"); // first range fades out over the crossfade tail
  expect(graph).toContain("afade=t=in:d=0.03"); // second range fades in
  expect(inputs.filter((x) => x === "-i")).toHaveLength(4);
});

test("speech analysis finds gaps above the measured floor", () => {
  const env = [...Array(50).fill(-70), ...Array(100).fill(-20), ...Array(40).fill(-68), ...Array(100).fill(-22), ...Array(50).fill(-70)];
  const r = analyse(env, 10, 250);
  expect(r.speechFound).toBe(true);
  expect(r.onset).toBeCloseTo(0.5, 6);
  expect(r.decay).toBeCloseTo(2.9, 6);
  expect(r.gaps).toEqual([{ start: 1.5, end: 1.9, duration: 0.4 }]);
  expect(analyse(Array(100).fill(-60), 10, 250).speechFound).toBe(false);
});

test.skipIf(!hasFfmpeg())(
  "renders a cut with speed, zoom, webcam, alpha overlay and ducked music; re-renders only what changed",
  () => {
    const dir = mkdtempSync(path.join(tmpdir(), "edit-engine-"));
    try {
      const src = path.join(dir, "src.mp4");
      const ov = path.join(dir, "ov.mov");
      const bed = path.join(dir, "bed.wav");
      run([
        "-f", "lavfi", "-i", "testsrc2=s=640x400:r=30:d=8",
        "-f", "lavfi", "-i", "smptebars=s=320x180:r=30:d=8",
        "-f", "lavfi", "-i", "aevalsrc='if(lt(mod(t,2),1.4),0.4*sin(2*PI*220*t),0)':s=48000:d=8",
        "-filter_complex", "[0:v]pad=960:400:0:0:black[a];[a][1:v]overlay=640:110[v]",
        "-map", "[v]", "-map", "2:a", "-c:v", "libx264", "-g", "30", "-pix_fmt", "yuv420p", "-c:a", "aac", src,
      ]);
      run([
        "-f", "lavfi", "-i", "color=black@0.0:s=320x200:r=30:d=1,format=rgba",
        "-f", "lavfi", "-i", "color=yellow:s=120x60:r=30:d=1,format=rgba",
        "-filter_complex", "[0][1]overlay=40:40,format=yuva444p10le",
        "-c:v", "prores_ks", "-profile:v", "4444", "-pix_fmt", "yuva444p10le", ov,
      ]);
      run(["-f", "lavfi", "-i", "sine=f=440:d=10:sample_rate=48000", bed]);
      const edit = {
        canvas: [320, 200],
        sources: { obs: { path: src, crop: [640, 400, 0, 0] } },
        ranges: [
          { source: "obs", start: 0.5, end: 2.5 },
          { source: "obs", start: 3, end: 5, speed: 2 },
          { source: "obs", start: 6, end: 7.5 },
        ],
        webcam: { source: "obs", crop: [320, 180, 640, 110], rect: [240, 110, 70, 70], shape: "circle" },
        zooms: [{ at: { sec: 0.4 }, dur: 1, rect: [160, 100, 320, 200], ramp: 0.3 }],
        overlays: [{ file: ov, at: { source: "obs", t: 3.4 } }],
        audio: [{ file: bed, at: { sec: 0 }, dur: 4.5, gainDb: -12, role: "music", duck: true, fadeOut: 1 }],
      };
      const { timeline } = buildTimeline(edit);
      const plan = readTimeline(timeline);
      expect(plan.totalFrames).toBe(60 + 30 + 45);
      expect(plan.overlays[0].start).toBe(60 + 6); // source 3.4 s is 0.4 s into a 2x range → 0.2 s → 6 frames

      const out = path.join(dir, "final.mp4");
      const logs = [];
      const first = render(plan, { out, encoder: "x264", batchSec: 1.5, log: (l) => logs.push(l) });
      expect(first.rendered).toBe(first.batches);
      expect(countFrames(out)).toBe(135);
      expect(probe(out).audioStreams).toBe(1);
      expect(Math.abs(first.loudness.lufs + 14)).toBeLessThan(1.5);

      const again = render(plan, { out, encoder: "x264", batchSec: 1.5, log: () => {} });
      expect(again.rendered).toBe(0);

      // Moving the overlay re-renders only the batches it touches.
      const moved = readTimeline(buildTimeline({ ...edit, overlays: [{ file: ov, at: { sec: 4.0 } }] }).timeline);
      const third = render(moved, { out, encoder: "x264", batchSec: 1.5, log: () => {} });
      expect(third.rendered).toBeGreaterThan(0);
      expect(third.rendered).toBeLessThan(third.batches);

      // The moved overlay is drawn at 4.2 s: the yellow box from the alpha clip lands on the cut.
      const px = (x, y) =>
        [...execFileSync(FFMPEG, ["-v", "error", "-ss", "4.2", "-i", out, "-vf", `crop=1:1:${x}:${y},format=rgb24`, "-frames:v", "1", "-f", "rawvideo", "-"])];
      const [r, g, b] = px(80, 60);
      expect(r).toBeGreaterThan(200);
      expect(g).toBeGreaterThan(200);
      expect(b).toBeLessThan(80);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  120_000,
);

// Only pieces of a few seconds show it: 0.10.0 gave these cuts their first piece's sound and then silence.
test.skipIf(!hasFfmpeg())(
  "every piece is heard, with music and without, however long the pieces are",
  () => {
    const dir = mkdtempSync(path.join(tmpdir(), "edit-sound-"));
    try {
      const src = path.join(dir, "src.mp4");
      const bed = path.join(dir, "bed.wav");
      run(["-f", "lavfi", "-i", "testsrc2=d=40:s=160x90:r=30", "-f", "lavfi", "-i", "anoisesrc=d=40:r=48000:a=0.3:c=pink", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", src]);
      run(["-f", "lavfi", "-i", "sine=f=220:d=20", bed]);
      const cuts = [[[0.91, 3.96], [5.92, 10.91]], [[0.91, 3.96], [5.92, 10.91], [12, 16]], [[1, 8], [9, 9.4], [12, 30], [31, 39]]];
      for (const music of [false, true]) {
        cuts.forEach((pieces, k) => {
          const out = path.join(dir, `${k}-${music}.mp4`);
          const { timeline } = buildTimeline(
            { fps: 30, sources: { a: { path: src } }, ranges: pieces.map(([start, end]) => ({ source: "a", start, end })), ...(music && { audio: [{ file: bed, at: { sec: 0 }, dur: 4.5, gainDb: -12, role: "music", duck: true }] }) },
          );
          const plan = readTimeline(timeline);
          const { seconds } = render(plan, { out, work: path.join(dir, `w-${k}-${music}`), encoder: "draft", log: () => {} });
          const levels = plan.ranges.map((r) => {
            const log = runForLog(["-ss", String(r.outStart / 30 + 0.1), "-t", String(r.frames / 30 - 0.2), "-i", out, "-vn", "-af", "volumedetect", "-f", "null", "-"]);
            return Number(log.match(/mean_volume: (-?[\d.]+) dB/)?.[1] ?? -91);
          });
          expect(Math.min(...levels)).toBeGreaterThan(-40);
          const sound = execFileSync(FFPROBE, ["-v", "error", "-select_streams", "a:0", "-show_entries", "stream=duration", "-of", "csv=p=0", out], { encoding: "utf8" });
          expect(Math.abs(Number(sound) - seconds)).toBeLessThan(0.05);
        });
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  120_000,
);

// Duct's recorder writes a picture only when the screen changes. This recording is black for a second,
// stands still for two (no picture is written), turns white at 3 s and grey at 3.6 s, and its last picture
// is at 4 s although its sound runs to 6 s: a screen that stood still until Stop was pressed.
const STILL_SCREEN = [
  "-f", "lavfi", "-i", "color=c=black:s=160x90:r=30:d=6,drawbox=enable='gte(n,90)':c=white:t=fill,drawbox=enable='gte(n,108)':c=gray:t=fill,select='lt(n,30)+between(n,90,120)'",
  "-f", "lavfi", "-i", "sine=f=440:d=6:sample_rate=48000",
  "-fps_mode", "passthrough", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac",
];
/** What each frame of a video shows, as runs: [["black", 30], ["white", 15], …]. */
function shades(file) {
  const runs = [];
  for (const level of execFileSync(FFMPEG, ["-v", "error", "-i", file, "-an", "-vf", "scale=1:1,format=gray", "-f", "rawvideo", "-"])) {
    const shade = level < 60 ? "black" : level > 200 ? "white" : "grey";
    if (runs.at(-1)?.[0] === shade) runs.at(-1)[1] += 1;
    else runs.push([shade, 1]);
  }
  return runs;
}

// 0.11.0 opened a piece on the first picture from its start on, and called that picture time zero: a piece
// that began while the screen stood still showed the screen's next change at once and stayed that much
// early, here a whole second, and a piece that began after the last picture had no picture at all (#940).
test.skipIf(!hasFfmpeg())(
  "a piece that starts while the screen stands still opens on what was on screen, and the next change lands when it did",
  () => {
    const dir = mkdtempSync(path.join(tmpdir(), "edit-still-"));
    try {
      const src = path.join(dir, "src.mp4");
      run([...STILL_SCREEN, src]);
      const cut = (name, ranges) => {
        const out = path.join(dir, `${name}.mp4`);
        const { timeline } = buildTimeline({ fps: 30, sources: { a: { path: src } }, ranges: ranges.map(([start, end, speed = 1]) => ({ source: "a", start, end, speed })) });
        render(readTimeline(timeline), { out, work: path.join(dir, `w-${name}`), encoder: "draft", log: () => {} });
        return shades(out);
      };
      // From the middle of the still: a second more of black, then each change where it was.
      expect(cut("still", [[2, 4]])).toEqual([["black", 30], ["white", 18], ["grey", 12]]);
      // The same at twice the speed, and a piece that starts on a picture is what it always was.
      expect(cut("fast", [[2, 4, 2]])).toEqual([["black", 15], ["white", 9], ["grey", 6]]);
      expect(cut("steady", [[0.5, 1], [3, 4]])).toEqual([["black", 15], ["white", 18], ["grey", 12]]);
      // After the last picture there is: it is still on screen, for every frame of the piece.
      expect(cut("after", [[2.5, 3.5], [4.5, 5.5]])).toEqual([["black", 15], ["white", 15], ["grey", 30]]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  120_000,
);

test("every apad states its length and nothing is trimmed inside a graph (either one loses or never ends the sound in ffmpeg 9)", () => {
  const ranges = layoutRanges(Array.from({ length: 30 }, (_, i) => ({ source: "a", start: i * 2, end: i * 2 + 1 })), 30);
  const plan = { fps: 30, totalFrames: 900, crossfadeMs: 30, ranges, audio: [{ start: 0, frames: 900, file: "bed.wav", gainDb: -18, duck: true }] };
  const groups = voiceGroups(plan);
  expect(groups.map((g) => [g.from, g.to])).toEqual([[0, 24], [24, 30]]);
  const graphs = [audioGraph(plan, { a: "a.flac" }).graph, ...groups.map((g) => voiceGroupGraph(plan, { a: "a.flac" }, g).graph)];
  for (const g of graphs) expect(g).not.toMatch(/apad(?!=whole_dur)|atrim/);
});
