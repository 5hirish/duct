import { describe, expect, it } from "vitest";
import { MAX_AROUND, aim, boardAddress, boardSpot, dropFrame, framesAround } from "../boardComments";
import { pinPayload } from "../pins";

const frame = (key, x, y, w = 700, h = 900) => ({ key, kind: "run", title: key.toUpperCase(), rect: { x, y, w, h } });
const A = frame("a", 0, 0);
const B = frame("b", 800, 0);
const C = frame("c", 0, 1000);
const placed = [A, B, C];

describe("where a comment is, in the agent's terms", () => {
  it("says which frames are around an empty spot, nearest first, and on which side", () => {
    const spot = { x: 900, y: 1000, w: 0, h: 0 };
    expect(framesAround(placed, spot)).toEqual([
      { id: "b", kind: "run", title: "B", side: "above", gap: 100 },
      { id: "c", kind: "run", title: "C", side: "left", gap: 200 },
      { id: "a", kind: "run", title: "A", side: "left", gap: expect.any(Number) },
    ]);
  });

  it("names the frames it is on and leaves them out of what is around", () => {
    const board = boardAddress({ spot: { x: 650, y: 40 }, keys: ["a", "b"], placed });
    expect(board.frames.map((f) => f.id)).toEqual(["a", "b"]);
    expect(board.around.map((f) => f.id)).toEqual(["c"]);
    expect(board).toMatchObject({ x: 650, y: 40, dx: 650, dy: 40 });
  });

  it("names a handful around it, and nothing from the far side of the board", () => {
    const many = Array.from({ length: 9 }, (_, i) => frame(`f${i}`, i * 60, 0, 50, 50));
    expect(framesAround(many, { x: 0, y: 100, w: 0, h: 0 })).toHaveLength(MAX_AROUND);
    expect(framesAround([frame("far", 9000, 0)], { x: 0, y: 0, w: 0, h: 0 })).toEqual([]);
  });

  it("travels whole to the backend, bounded", () => {
    const board = boardAddress({ spot: { x: 1, y: 2 }, keys: ["a"], placed: [{ ...A, title: "x".repeat(400) }] });
    const sent = pinPayload({ thread_id: "t", label: "A", board });
    expect(sent.artifact_id).toBe("");
    expect(sent.board.frames[0].title).toHaveLength(160);
    expect(pinPayload({ thread_id: "t", artifact_id: "a", block: "b" })).not.toHaveProperty("board");
  });
});

describe("where a comment is drawn", () => {
  it("follows the frame it is on, and stays put on an empty spot", () => {
    const on = boardAddress({ spot: { x: 650, y: 40 }, keys: ["a"], placed });
    expect(boardSpot(on, { a: { x: 500, y: 500 } })).toMatchObject({ x: 1150, y: 540 });
    const empty = boardAddress({ spot: { x: 900, y: 1000 }, placed });
    expect(boardSpot(empty, { a: { x: 500, y: 500 } })).toMatchObject({ x: 900, y: 1000 });
  });

  it("falls back to the spot when its frame has gone", () => {
    const on = boardAddress({ spot: { x: 650, y: 40 }, keys: ["a"], placed });
    expect(boardSpot(on, {})).toMatchObject({ x: 650, y: 40 });
  });
});

describe("pressing the board while writing", () => {
  const part = { block: "headline" };
  const on = (keys, p = null, x = 5) => ({ keys, part: p, spot: { x, y: 5, w: 0, h: 0 } });

  it("adds another frame to the comment, which is then about the frames and not a part", () => {
    const one = aim(null, on(["a"], part));
    expect(one).toMatchObject({ keys: ["a"], part });
    expect(aim(one, on(["b"]))).toMatchObject({ keys: ["a", "b"], part: null, spot: one.spot });
  });

  it("moves it on its only frame, and never drops a frame by pressing it again", () => {
    const one = aim(null, on(["a"], part));
    expect(aim(one, on(["a"], null, 90))).toMatchObject({ keys: ["a"], part: null, spot: { x: 90 } });
    const two = aim(one, on(["b"]));
    expect(aim(two, on(["a"], part))).toBe(two);
  });

  it("is moved by an empty spot only while nothing is typed", () => {
    const one = aim(null, on(["a"]));
    expect(aim(one, on([]), { typed: true })).toBe(one);
    expect(aim(one, on([]))).toMatchObject({ keys: [] });
  });

  it("lets a frame be taken out again", () => {
    expect(dropFrame({ keys: ["a", "b"], part: null }, "a").keys).toEqual(["b"]);
  });
});
