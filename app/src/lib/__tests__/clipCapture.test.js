import { describe, expect, it } from "vitest";
import { captureClipStills, coverRect } from "../clipCapture";

describe("a clip's opening stills", () => {
  it("covers the 9:16 frame from a wider clip, centred, never letterboxed", () => {
    // A 16:9 720p clip fills the height and is cropped evenly at the sides.
    const r = coverRect(1280, 720);
    expect(r.h).toBe(640);
    expect(r.y).toBe(0);
    expect(r.w).toBeCloseTo(1137.78, 1);
    expect(r.x).toBeCloseTo(-388.89, 1);
  });

  it("draws a 9:16 clip edge to edge", () => {
    expect(coverRect(720, 1280)).toEqual({ x: 0, y: 0, w: 360, h: 640 });
  });

  it("sends nothing when there is no clip, so the agent hears at once", async () => {
    expect(await captureClipStills(null, [0, 0.3])).toEqual([]);
  });
});
