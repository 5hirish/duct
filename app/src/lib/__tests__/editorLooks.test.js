import { describe, expect, it } from "vitest";
import { listLooks } from "../../../../engine/lib/look.mjs";
import { EDITOR_TAKE_LOOKS } from "../__fixtures__/editorStory.mjs";
import { PLAIN_LOOK, chosenLook, lookGeometry, lookOf, lookRows, lookWords, readLooks, setLook } from "../editorLooks.js";

// What the helper lists for a 1440x900 take with a camera, straight from the engine.
const [SKY] = listLooks({ width: 1440, height: 900, camera: true });

describe("the looks a recording can have", () => {
  it("offers Plain first, then what the helper listed", () => {
    expect(lookRows([SKY]).map((row) => row.id)).toEqual([PLAIN_LOOK, "sky-card"]);
    expect(lookRows(null)).toEqual([{ id: PLAIN_LOOK }]);
  });

  it("reads the helper's list and passes over what is not a look", () => {
    expect(readLooks([SKY])).toEqual([SKY]);
    // An older helper says nothing of looks.
    expect(readLooks(undefined)).toEqual([]);
    const broken = [null, { id: 7 }, { ...SKY, canvas: [1920] }, { ...SKY, canvas: [0, 1080] }, { ...SKY, screen: { rect: [0, 0, 10] } }, { ...SKY, camera: { rect: "corner" } }, { ...SKY, id: PLAIN_LOOK }];
    expect(readLooks([...broken, { ...SKY, camera: undefined }])).toHaveLength(1);
  });

  it("keeps the choice in the cut list, and Plain is the choice of none", () => {
    const cut = { level: "medium", cuts: [] };
    expect(lookOf(cut)).toBe(PLAIN_LOOK);
    expect(lookOf(null)).toBe(PLAIN_LOOK);
    const sky = setLook(cut, "sky-card");
    expect(sky).toEqual({ ...cut, look: "sky-card" });
    expect(cut.look).toBeUndefined();
    expect(lookOf(setLook(sky, PLAIN_LOOK))).toBe(PLAIN_LOOK);
    expect(chosenLook([SKY], sky)).toBe(SKY);
    expect(chosenLook([SKY], cut)).toBeNull();
    // A look chosen in a newer app, on a helper that does not draw it.
    expect(chosenLook([SKY], setLook(cut, "paper"))).toBeNull();
    expect(chosenLook(null, sky)).toBeNull();
  });

  it("names a look it has words for, and calls any other by its id", () => {
    const words = { "sky-card": { name: "Sky card", says: "Bright and light." } };
    expect(lookWords("sky-card", words)).toBe(words["sky-card"]);
    expect(lookWords("paper", words)).toEqual({ name: "paper", says: null });
  });
});

describe("drawing a look from the helper's list", () => {
  const drawn = lookGeometry(SKY);
  const share = (css) => Number.parseFloat(css) / 100;

  it("puts the card and the camera where the render does, as shares of the picture", () => {
    const [width, height] = SKY.canvas;
    expect(drawn.ratio).toBeCloseTo(16 / 9, 5);
    for (const [css, part] of [[drawn.screen, SKY.screen], [drawn.camera, SKY.camera]]) {
      const [x, y, w, h] = part.rect;
      expect(share(css.left) * width).toBeCloseTo(x, 1);
      expect(share(css.top) * height).toBeCloseTo(y, 1);
      expect(share(css.width) * width).toBeCloseTo(w, 1);
      expect(share(css.height) * height).toBeCloseTo(h, 1);
      // The corner is the render's radius both ways, so it is round and not an ellipse.
      const [across, down] = css.borderRadius.split(" / ").map(share);
      expect(across * w).toBeCloseTo(part.radius, 1);
      expect(down * h).toBeCloseTo(part.radius, 1);
    }
    // The shadow keeps its size against the picture: 18 pixels of blur on 1920 is 0.938 of a hundredth of the width.
    expect(drawn.screen.boxShadow).toBe("0 0.547cqw 0.938cqw rgb(0 0 0 / 0.3)");
  });

  it("has no camera for a recording without one, and the background as a picture a page can show", () => {
    const [bare] = listLooks({ width: 1440, height: 900, camera: false });
    expect(lookGeometry(bare).camera).toBeNull();
    expect(drawn.image).toMatch(/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/);
    expect((drawn.image.split(",")[1].length) % 4).toBe(0);
    expect(atob(drawn.image.split(",")[1]).slice(0, 2)).toBe("\xff\xd8");
    expect(lookGeometry({ ...SKY, background: {} }).image).toBeNull();
  });

  it("is what the preview's stand-in helper lists for the story's take", () => {
    // The fixture is the engine's own answer for that recording, less the picture, which the scene loads.
    const [engine] = listLooks({ width: 2560, height: 1440, camera: true });
    expect(EDITOR_TAKE_LOOKS).toEqual([{ ...engine, background: {} }]);
  });
});
