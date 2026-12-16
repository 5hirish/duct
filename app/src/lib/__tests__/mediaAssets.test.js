import { describe, expect, it } from "vitest";

import { boardMediaIds } from "../canvasFrames";
import { addMedia, assetIdOf, isAnimatedRaster, isAudio, isClip, isSvg, mediaRatio, mediaTitle } from "../mediaAssets";

const ID = "0b7e6c1a-1111-4222-8333-444455556666";
const made = (id, extra = {}) => ({ media: { id, url: `/uploads/${id}.png`, mime_type: "image/png", params: {}, ...extra } });

describe("pictures and clips on the canvas", () => {
  it("are named by id, and an address is not one", () => {
    expect(assetIdOf(`duct://assets/${ID}`)).toBe(ID);
    for (const no of [`https://example.com/${ID}`, `duct://assets/${ID}?to=example.com`, "duct://assets/..", "", undefined]) {
      expect(assetIdOf(no)).toBe("");
    }
  });

  it("stand newest first, and a changed one takes the old one's place", () => {
    const board = [made("a"), made("b"), { ...made("a2"), replaces: "a" }].reduce(addMedia, []);
    expect(board.map((m) => m.id)).toEqual(["b", "a2"]);
    expect(addMedia(board, made("b"))).toBe(board);
  });

  it("are read back on a reopened canvas", () => {
    expect(boardMediaIds({ board_media: ["a", "b"] })).toEqual(["b", "a"]);
    expect(boardMediaIds(null)).toEqual([]);
  });

  it("say what they are", () => {
    const { media } = made("a", { mime_type: "video/mp4", prompt: "a kettle boils", params: { title: "Kettle", aspect_ratio: "16:9" } });
    expect([isClip(media), mediaTitle(media), mediaRatio(media)]).toEqual([true, "Kettle", "16 / 9"]);
    expect(mediaTitle({ prompt: "a kettle boils" })).toBe("a kettle boils");
    expect(mediaRatio({})).toBe("");
  });

  it("identifies audio, SVG, and animated rasters by MIME type", () => {
    expect(isAudio({ mime_type: "audio/mpeg" })).toBe(true);
    expect(isAudio({ mime_type: "image/png" })).toBe(false);
    expect(isSvg({ mime_type: "image/svg+xml" })).toBe(true);
    expect(isSvg({ mime_type: "image/png" })).toBe(false);
    expect(isAnimatedRaster({ mime_type: "image/gif" })).toBe(true);
    expect(isAnimatedRaster({ mime_type: "image/webp", params: { animated: true } })).toBe(true);
    expect(isAnimatedRaster({ mime_type: "image/png" })).toBe(false);
  });
});
