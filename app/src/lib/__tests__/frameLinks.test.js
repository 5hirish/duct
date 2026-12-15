import { describe, expect, it } from "vitest";
import { frameIdOf, frameKeyOf, withoutFrameLinks } from "../frameLinks";

const ID = "be005edf-bed3-4891-b994-2ad60a3af8a0";
const OLD = "ef3ae795-a763-49b2-9fc9-34fcf66c9afd";

describe("a frame named in the chat", () => {
  it("is an id, never an address", () => {
    expect(frameIdOf(`duct://frames/${ID}`)).toBe(ID);
    expect(frameIdOf(`duct://frames/${ID.toUpperCase()}`)).toBe(ID);
    for (const other of [`duct://assets/${ID}`, `duct://frames/${ID}?to=https://evil.test`, `https://frames/${ID}`, "duct://frames/plan", "", null]) {
      expect(frameIdOf(other)).toBe("");
    }
  });

  it("is found by the frame's id or its version's, and is nothing when the board has neither", () => {
    const docs = [{ id: "v3", group_id: ID }, { id: OLD }];
    expect(frameKeyOf(docs, ID)).toBe(ID);
    expect(frameKeyOf(docs, "v3")).toBe(ID);
    expect(frameKeyOf(docs, OLD)).toBe(OLD);
    expect(frameKeyOf(docs, "gone")).toBe("");
    expect(frameKeyOf(null, ID)).toBe("");
  });

  it("is its title once copied off the board", () => {
    const said = `It is in [Next month's ad budget](duct://frames/${ID}) and [our site](https://getduct.ai).`;
    expect(withoutFrameLinks(said)).toBe("It is in Next month's ad budget and [our site](https://getduct.ai).");
  });
});
