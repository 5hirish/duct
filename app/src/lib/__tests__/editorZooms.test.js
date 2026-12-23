import { describe, expect, it } from "vitest";
import * as engine from "../../../../engine/lib/zooms.mjs";
import { editBody, renderRequest, sameCuts } from "../editor.js";
import { ZOOM_DEPTH, ZOOM_DEPTHS, ZoomState, decideZoom, framingAt, keepAllZooms, planZooms, zoomCounts, zoomPlan, zoomRows, zoomState } from "../editorZooms.js";

const SIZE = { width: 1920, height: 1080, seconds: 60 };
// What the helper's `probe` answers for a take: the engine's own suggestions.
const SUGGESTED = engine.suggestZooms(
  [{ sec: 5, x: 300, y: 200 }, { sec: 6, x: 310, y: 205 }, { sec: 20, x: 1800, y: 1000 }, { sec: 21.5, x: 900, y: 500 }, { sec: 40, x: 960, y: 540 }],
  SIZE,
);
const LIST = { level: "medium", cuts: [{ words: [1, 1], text: "um", why: "filler", off: false }], chapters: [] };

describe("zooms as the page decides them", () => {
  it("offers the depths the engine and the backend know, and plans a zoom exactly as the engine does", () => {
    expect(ZOOM_DEPTHS).toEqual(engine.ZOOM_DEPTHS);
    expect(ZOOM_DEPTH).toBe(engine.ZOOM_DEPTH);
    for (const zoom of SUGGESTED) {
      for (const depth of ZOOM_DEPTHS) {
        expect(zoomPlan(zoom, { source: "a", ...SIZE, depth })).toEqual(engine.zoomPlan(zoom, { source: "a", ...SIZE, depth }));
      }
    }
  });

  it("shows every suggestion with its decision, and keeps a decision whose suggestion is gone", () => {
    const gone = { start: 50, end: 53, click: 50.6, x: 10, y: 10, depth: 2, kept: true };
    const cut = { ...LIST, zooms: [{ ...SUGGESTED[1], depth: 2, kept: false }, gone] };
    const rows = zoomRows(SUGGESTED, cut);
    expect(rows.map(zoomState)).toEqual([ZoomState.SUGGESTED, ZoomState.SKIPPED, ZoomState.SUGGESTED, ZoomState.KEPT]);
    expect(rows[0].depth).toBe(ZOOM_DEPTH);
    expect(rows[1].depth).toBe(2);
    expect(zoomCounts(rows)).toEqual({ all: 4, kept: 1, skipped: 1, suggested: 2 });
  });

  it("keeps, skips and undoes one zoom without touching the others, and keeps them all at once", () => {
    let cut = decideZoom(LIST, SUGGESTED[0], { kept: true, depth: 2 });
    cut = decideZoom(cut, SUGGESTED[2], { kept: false });
    expect(cut.zooms.map((z) => [z.click, z.kept, z.depth])).toEqual([[5, true, 2], [40, false, ZOOM_DEPTH]]);
    expect(cut.cuts).toBe(LIST.cuts);
    expect(decideZoom(cut, SUGGESTED[0], { kept: null }).zooms.map((z) => z.click)).toEqual([40]);
    const all = keepAllZooms(cut, zoomRows(SUGGESTED, cut));
    expect(all.zooms.map((z) => [z.kept, z.depth])).toEqual([[true, 2], [true, ZOOM_DEPTH], [true, ZOOM_DEPTH]]);
    expect(Object.keys(all.zooms[1])).toEqual(["start", "end", "click", "x", "y", "path", "depth", "kept"]);
  });

  it("saves zooms only once there are some, and a change of zooms alone is not a change of cuts", () => {
    expect(editBody(LIST)).not.toHaveProperty("zooms");
    const cut = decideZoom(LIST, SUGGESTED[0], { kept: true });
    expect(editBody(cut).zooms).toEqual(cut.zooms);
    expect(sameCuts(LIST, cut)).toBe(true);
    expect(sameCuts(LIST, { ...cut, level: "heavy" })).toBe(false);
  });

  it("renders the kept zooms of the list that was applied, at their own depths, and none without a picture size", () => {
    const cut = decideZoom(decideZoom(LIST, SUGGESTED[0], { kept: true, depth: 2 }), SUGGESTED[1], { kept: false });
    const video = { path: "takes/a.mp4", probe: { width: 1920, height: 1080 }, applied: { cut, compiled: { fps: 30, ranges: [{ start: 0, end: 60 }] } } };
    expect(renderRequest(video, "takes/a.edited.mp4").edit.zooms).toEqual([engine.zoomPlan(SUGGESTED[0], { source: "a", ...SIZE, depth: 2 })]);
    expect(renderRequest({ ...video, applied: { ...video.applied, cut: LIST } }, "o.mp4").edit).not.toHaveProperty("zooms");
    expect(planZooms(cut, { source: "a", width: null, height: 1080 })).toEqual([]);
  });

  it("frames the player the way the render will: eased in and out, following the clicks, never past the edge", () => {
    const [zoom] = zoomRows(SUGGESTED, { ...LIST, zooms: [] });
    expect(framingAt([zoom], zoom.start - 0.1, SIZE)).toBeNull();
    const halfway = framingAt([zoom], zoom.start + 0.25, SIZE);
    expect(halfway.scale).toBeGreaterThan(1);
    expect(halfway.scale).toBeLessThan(ZOOM_DEPTH);
    const held = framingAt([zoom], zoom.click, SIZE);
    expect(held.scale).toBeCloseTo(ZOOM_DEPTH);
    // Looking at (300, 200) at 1.5x the window would start above and left of the picture, so it is held in the corner.
    expect([held.left, held.top]).toEqual([0, 0]);
    const moving = { ...zoom, start: 0, end: 10, path: [[0, 300, 540], [4, 1620, 540]] };
    expect(framingAt([moving], 2, SIZE).left).toBeCloseTo(960 / 1920 - 1 / 3, 5);
    expect(framingAt([moving], 9.99, SIZE)).toBeNull();
  });
});
