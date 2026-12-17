import { describe, expect, it, vi } from "vitest";

vi.mock("../artifactPage", () => ({ wholePage: vi.fn() }));
vi.mock("../appPage", () => ({ appPageAlone: vi.fn() }));
import { MAX_PICTURES, MAX_SIDE, SHUTTER, answerPieceLook, contactSheets, negative } from "../pieceCamera";

describe("how a piece is laid out over the pictures", () => {
  it("cuts a page into slices at its own size, and says where it stopped", () => {
    const short = contactSheets("desktop", 1500);
    expect(short.pictures.map(({ w, h }) => [w, h])).toEqual([[1280, 1280], [1280, 220]]);
    expect(short.drawn).toBe(1500);
    const long = contactSheets("desktop", 20_000);
    expect(long.pictures).toHaveLength(MAX_PICTURES);
    expect(long.drawn).toBe(MAX_PICTURES * 1280);
  });

  it("puts a phone's slices side by side, and a whole deck on few sheets", () => {
    const [phone] = contactSheets("phone", 3000).pictures;
    expect(phone.tiles.map(({ to }) => to[0])).toEqual([0, 414, 828]);
    const slides = Array.from({ length: 20 }, (_, i) => [0, i * 720, 1280, 720]);
    const deck = contactSheets("slides", 14_400, slides);
    expect(deck.pictures.flatMap(({ tiles }) => tiles)).toHaveLength(20);
    expect(deck.pictures.length).toBeLessThanOrEqual(3);
    expect(deck.drawn).toBe(14_400);
  });

  it("never makes a picture a provider would refuse", () => {
    for (const [board, slides] of [["desktop"], ["phone"], ["slides"], ["slides", [[0, 0, 9000, 9000]]]]) {
      for (const { w, h } of contactSheets(board, 20_000, slides).pictures) expect(Math.max(w, h)).toBeLessThanOrEqual(MAX_SIDE);
    }
  });
});

describe("the markup as a drawing", () => {
  it("is the size it was laid out at, with the page's own class and text size, and no character XML refuses", () => {
    const svg = negative({ markup: '<html xmlns="http://www.w3.org/1999/xhtml" class="js" style="--a:1"><body>a\u0008b</body></html>', rootClass: 'js" onload="x', rootSize: "20px" }, 1280, 900);
    expect(svg).toContain('width="1280" height="900"');
    expect(svg).toContain('class="js&quot; onload=&quot;x" style="font-size:20px"');
    expect(svg).toContain("html{display:block!important;width:1280px!important;min-height:900px!important;font-size:20px!important}");
    expect(svg).toContain("<body>ab</body><style>");
    expect(negative({ markup: "<html></html>", rootSize: '1px"><x' }, 1, 1)).not.toContain("<x");
  });

  it("comes from a script that ends where Duct ended it", () => {
    expect(SHUTTER.match(/<\/script>/g)).toHaveLength(1);
    expect(() => new Function(SHUTTER.replace(/<\/?script>/g, ""))).not.toThrow();
  });
});

describe("answering the agent", () => {
  it("says a piece could not be drawn rather than leaving it waiting", async () => {
    const post = vi.fn().mockRejectedValue(new Error("gone"));
    await answerPieceLook({ look_id: "l1", artifact_id: "a" }, { agentType: "insights", sessionId: "s", load: async () => ({ meta: {} }), post });
    expect(post).toHaveBeenCalledWith("insights", "s", "l1", { pictures: [], problem: "not a designed piece" });
    post.mockClear();
    await answerPieceLook({ look_id: "l1" }, { sessionId: "", post });
    expect(post).not.toHaveBeenCalled();
  });
});
