import { describe, expect, it } from "vitest";
import { BRAND_KEY, brandToSave, brandValues, brandVersion, contrast, hex, inkOn } from "../carouselBrand";
import { ARTIFACTS } from "../../artifacts/index.gen";

const CAROUSEL = ARTIFACTS["duct/artifacts/carousel"];

describe("a brand's version of the carousel", () => {
  it("reads a colour the way people type one", () => {
    expect([" #8B1A4A ", "8b1a4a", "#fff", "C9A", "", "#12345", "red", "#8B1A4A; x"].map(hex)).toEqual([
      "#8b1a4a", "#8b1a4a", "#ffffff", "#cc99aa", "", "", "", "",
    ]);
  });

  it("puts ink on a ground that always reads", () => {
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 0);
    expect(inkOn("#8b1a4a")).toBe("#ffffff");
    expect(inkOn("#f4d35e")).toBe("#000000");
    // Every ground, the worst greys included, clears 4.5:1 with one of the two inks.
    for (let v = 0; v < 256; v += 1) {
      const grey = `#${v.toString(16).padStart(2, "0").repeat(3)}`;
      expect(contrast(grey, inkOn(grey)), grey).toBeGreaterThanOrEqual(4.5);
    }
    for (const colour of ["#ff0000", "#00ff00", "#0000ff", "#ff00ff", "#00ffff", "#ffff00", "#808000", "#777777"]) {
      expect(contrast(colour, inkOn(colour)), colour).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("sets only what the person chose, each colour with its ink", () => {
    expect(brandValues({ primary: "#8B1A4A", secondary: "#C9A96E", headline: "serif" })).toEqual({
      ground: "#8b1a4a", ink: "#ffffff", accent: "#c9a96e", accentInk: "#000000", headline: "serif",
    });
    expect(brandValues({ primary: "not a colour", headline: "sans" })).toEqual({});
    expect(brandValues()).toEqual({});
  });

  it("saves the template by range, with the version it was saved against", () => {
    const saved = brandToSave(CAROUSEL, { primary: "#8B1A4A" });
    expect(saved).toEqual({ template: "duct/artifacts/carousel@^1", locked: CAROUSEL.manifest.version, values: { ground: "#8b1a4a", ink: "#ffffff" } });
    expect(BRAND_KEY).toBe("carousel");
  });

  it("is drawn with its values when the template's own schema accepts them", () => {
    const saved = brandToSave(CAROUSEL, { primary: "#8B1A4A", secondary: "#C9A96E", headline: "serif" });
    expect(brandVersion(saved, CAROUSEL)).toEqual({ values: saved.values, errors: [] });
    expect(brandVersion(undefined, CAROUSEL)).toEqual({ values: {}, errors: [] });
    expect(brandVersion({}, CAROUSEL)).toEqual({ values: {}, errors: [] });
  });

  it("falls back to the template's own look, and says why, when the version cannot be used", () => {
    const good = brandToSave(CAROUSEL, { primary: "#8B1A4A" });
    // A value the template's schema refuses: anything but six hex digits.
    for (const ground of ["url(https://x.example/a)", "#8b1a4a; background: red", "red", 7]) {
      const out = brandVersion({ ...good, values: { ground } }, CAROUSEL);
      expect(out.values, String(ground)).toEqual({});
      expect(out.errors.length, String(ground)).toBeGreaterThan(0);
    }
    // A field the template never offered.
    expect(brandVersion({ ...good, values: { permissions: { model: true } } }, CAROUSEL).errors[0]).toMatch(/is not a field/);
    // A template that moved past the version's range, and another template.
    expect(brandVersion({ ...good, template: "duct/artifacts/carousel@^2" }, CAROUSEL).errors[0]).toMatch(/outside/);
    expect(brandVersion({ ...good, template: "duct/artifacts/site-health@^1" }, CAROUSEL).errors[0]).toMatch(/the template is/);
    expect(brandVersion({ ...good, template: "not a ref" }, CAROUSEL).values).toEqual({});
  });
});
