import { describe, expect, it } from "vitest";
import { RECORD_TYPES, clock, coverCrop, overlaySpans, recordType, spanAt } from "../stageExport";

describe("saving a stage along time as a video", () => {
  it("asks for an MP4 and nothing else, the best the browser records", () => {
    expect(RECORD_TYPES.every((type) => type.startsWith("video/mp4"))).toBe(true);
    expect(recordType((type) => type === "video/mp4")).toBe("video/mp4");
    expect(recordType(() => true)).toBe(RECORD_TYPES[0]);
    // A browser that records only WebM records nothing here: no platform takes it.
    expect(recordType((type) => type.startsWith("video/webm"))).toBeNull();
    expect(recordType()).toBeNull(); // no recorder at all, as under Node
  });

  it("keeps each stretch where the words do not change as one picture", () => {
    const frames = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => ({ at: i / 4, html: i < 3 ? "hook" : i < 5 ? "" : i < 7 ? "cue" : "hook" }));
    const spans = overlaySpans(frames, 2);
    expect(spans).toEqual([
      { from: 0, to: 0.75, html: "hook" },
      { from: 0.75, to: 1.25, html: "" },
      { from: 1.25, to: 1.75, html: "cue" },
      { from: 1.75, to: 2, html: "hook" },
    ]);
    // Every moment has a stretch, the last frame and a moment past the end included.
    expect(spanAt(spans, 0).html).toBe("hook");
    expect(spanAt(spans, 0.74).html).toBe("hook");
    expect(spanAt(spans, 0.75).html).toBe("");
    expect(spanAt(spans, 1.99).html).toBe("hook");
    expect(spanAt(spans, 2.4).html).toBe("hook");
    expect(overlaySpans([], 5)).toEqual([]);
    expect(spanAt([], 1)).toBeNull();
  });

  it("covers the frame with the clip, as the preview does", () => {
    // A clip of the frame's own shape is drawn whole.
    expect(coverCrop(1080, 1920, 1080, 1920)).toEqual([0, 0, 1080, 1920]);
    expect(coverCrop(720, 1280, 1080, 1920)).toEqual([0, 0, 720, 1280]);
    // A wide clip loses its sides, a tall one its top and bottom.
    expect(coverCrop(1920, 1080, 1080, 1920)).toEqual([656.25, 0, 607.5, 1080]);
    const [sx, sy, sw, sh] = coverCrop(1080, 2400, 1080, 1920);
    expect([sx, sy, sw, sh]).toEqual([0, 240, 1080, 1920]);
  });

  it("reads seconds as a clock does", () => {
    expect([0, 2.9, 9, 59.99, 60, 75.4, -3, NaN].map(clock)).toEqual(["0:00", "0:02", "0:09", "0:59", "1:00", "1:15", "0:00", "0:00"]);
  });
});
