import { describe, expect, it } from "vitest";

import { ARTBOARD_BRIDGE, ARTBOARDS, artboardOf } from "../artboards";
import { frameHeight, frameWidth } from "../canvasLayout";
import { canRefresh, designedArtifact } from "../designedReport";
import { foldDraft } from "../reportDraft";
import PIECE from "../__fixtures__/designed-piece.json";

const row = (artboard) => ({ ...PIECE.row, meta: { ...PIECE.row.meta, artboard } });

describe("a designed piece", () => {
  it("is as wide on the board as the surface it was designed for", () => {
    for (const [name, { w, h }] of Object.entries(ARTBOARDS)) {
      expect(frameWidth("run", name)).toBe(w);
      expect(frameHeight("run", name)).toBe(h);
    }
    expect(frameWidth("run")).toBe(760);
  });

  it("from a newer Duct, on a surface this build does not know, is drawn as a report", () => {
    expect(artboardOf(row("billboard"))).toBe("");
    expect(artboardOf(row("constructor"))).toBe("");
    expect(frameWidth("run", "billboard")).toBe(760);
  });

  it("is given Duct's bridge, which a report brings itself", () => {
    const entry = PIECE.row.meta.manifest.app.entry;
    const piece = designedArtifact(row("desktop"));
    expect(piece.broken).toBe("");
    expect(piece.blocks[entry]).toBe(PIECE.row.meta.page + ARTBOARD_BRIDGE);
    expect(designedArtifact(row("")).blocks[entry]).toBe(PIECE.row.meta.page);
  });

  it("is never offered a weekly refresh", () => {
    expect(canRefresh(row("desktop"))).toBe(false);
    expect(canRefresh(row(""))).toBe(true);
  });

  it("has its size while it is still being written", () => {
    const event = { activity_id: "a", status: "running", meta: { draft: { title: "Deck", artboard: "slides" } } };
    expect(foldDraft(null, event).artboard).toBe("slides");
  });
});
