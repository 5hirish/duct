import { describe, expect, it } from "vitest";

import { addVideo, boardVideos } from "../boardVideos.js";

const short = { kind: "file", id: "g:short.mp4", title: "Short" };
const cuts = { kind: "cuts", id: "v1", title: "Interview", cuts: 3 };

describe("videos on the board", () => {
  it("puts the newest first, and a recording proposed again in one frame", () => {
    const board = addVideo(addVideo([], { video: cuts }), { video: short });
    expect(board.map((v) => v.id)).toEqual(["g:short.mp4", "v1"]);
    expect(addVideo(board, { video: { ...cuts, cuts: 9 } })).toEqual([{ ...cuts, cuts: 9 }, short]);
  });

  it("draws nothing for a card it does not know", () => {
    expect(addVideo([short], { video: { kind: "hologram", id: "x" } })).toEqual([short]);
    expect(boardVideos({ board_videos: [cuts, null, { id: "no kind" }, short] }).map((v) => v.id)).toEqual(["g:short.mp4", "v1"]);
    expect(boardVideos(undefined)).toEqual([]);
  });
});
