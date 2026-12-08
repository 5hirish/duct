import { expect, test } from "bun:test";
import { cursorCommands, cursorTrack } from "../lib/cursor.mjs";
import { DEPTH_SCALE, recordlyZooms } from "../lib/recordly.mjs";

const sample = (timeMs, cx, cy, interactionType = "move", cursorType = "arrow") => ({ timeMs, cx, cy, interactionType, cursorType });

test("the cursor track follows the samples with a spring and flags clicks", () => {
  const samples = [sample(0, 0.1, 0.1), sample(500, 0.5, 0.5), sample(600, 0.5, 0.5, "click"), sample(2000, 0.5, 0.5)];
  const track = cursorTrack(samples, { width: 1000, height: 1000, fps: 60, duration: 2 });
  expect(track).toHaveLength(120);
  expect(track[0].x).toBeCloseTo(100, 0);
  expect(track[30].x).toBeLessThan(500); // still catching up at 0.5 s
  expect(track[110].x).toBeCloseTo(500, 0);
  expect(track[40].click).not.toBeNull(); // 0.67 s: inside the spotlight
  expect(track[100].click).toBeNull();
});

test("cursor commands are only written when something changes", () => {
  const sprites = { arrow: { hotspot: [10, 10] }, text: { hotspot: [5, 5] }, click: { hotspot: [50, 50] } };
  const still = Array.from({ length: 5 }, () => ({ x: 100, y: 200, type: "arrow", click: null }));
  const cmds = cursorCommands(still, sprites, 60).trim().split("\n");
  expect(cmds).toHaveLength(1);
  expect(cmds[0]).toContain("overlay@ar x 90");
});

test("Recordly regions become zooms with its depth scale, timing and connected groups", () => {
  expect(DEPTH_SCALE[2]).toBe(1.5);
  const editor = {
    zoomInDurationMs: 200,
    zoomOutDurationMs: 200,
    connectZooms: true,
    zoomRegions: [
      { id: "a", startMs: 10000, endMs: 11000, depth: 2, focus: { cx: 0.5, cy: 0.5 } },
      { id: "b", startMs: 12000, endMs: 13000, depth: 2, focus: { cx: 0.7, cy: 0.5 } }, // 1 s later: connected
      { id: "c", startMs: 30000, endMs: 31000, depth: 3, focus: { cx: 0.9, cy: 0.9 } },
    ],
  };
  const z = recordlyZooms(editor, [], { source: "s", width: 3000, height: 2000, follow: false });
  expect(z).toHaveLength(2);
  expect(z[0].note).toBe("recordly a+b");
  expect(z[0].at).toEqual({ source: "s", t: 10.5 });
  expect(z[0].lead).toBeCloseTo(0.8226, 3); // ramp starts 822.6 ms before the click, as Recordly's px() does
  expect(z[0].max).toBe(1.5);
  expect(z[1].max).toBe(1.8);
  // A focus near the corner is pulled in so the zoomed view stays inside the picture.
  const [x, y, w, h] = z[1].rect;
  expect(x + w).toBeLessThanOrEqual(3000);
  expect(y + h).toBeLessThanOrEqual(2000);
});
