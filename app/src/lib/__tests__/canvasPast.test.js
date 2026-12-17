import { describe, expect, it } from "vitest";
import { ART_SIZE, Art, THUMB, artByConversation, artOf, thumbLayout } from "../canvasPast.js";

const run = { kind: "insight", content_type: "application/json", meta: { manifest: {} }, structured_json: {} };

describe("a past canvas, small", () => {
  it("draws a designed piece as what it was designed for", () => {
    expect(artOf({ ...run, meta: { artboard: "desktop" } })).toBe(Art.PAGE);
    expect(artOf({ ...run, meta: { artboard: "phone" } })).toBe(Art.PHONE);
    expect(artOf({ ...run, meta: { artboard: "slides" } })).toBe(Art.SLIDE);
  });

  it("groups by conversation, oldest first, and skips what belongs to none", () => {
    const md = { content_type: "text/markdown" };
    const rows = [
      { ...md, conversation_id: "a", created_at: "2026-02-02", meta: { artboard: "phone" } },
      { ...md, conversation_id: "a", created_at: "2026-01-01" },
      { ...md, conversation_id: null, created_at: "2026-01-01" },
    ];
    expect(artByConversation(rows)).toEqual({ a: [Art.DOC, Art.PHONE] });
    expect(artByConversation(undefined)).toEqual({});
  });

  it("keeps every picture inside the thumbnail and off the others", () => {
    const kinds = Object.values(Art);
    for (let n = 0; n <= kinds.length; n += 1) {
      for (let from = 0; from < kinds.length; from += 1) {
        const at = thumbLayout(Array.from({ length: n }, (_, i) => kinds[(from + i) % kinds.length]));
        if (n) expect(at.length).toBeGreaterThan(0);
        at.forEach((a, i) => {
          expect(a.x).toBeGreaterThanOrEqual(0);
          expect(a.y).toBeGreaterThanOrEqual(0);
          expect(a.x + a.w).toBeLessThanOrEqual(THUMB.w);
          expect(a.y + a.h).toBeLessThanOrEqual(THUMB.h);
          for (const b of at.slice(i + 1)) {
            expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true);
          }
        });
      }
    }
    expect(Object.keys(ART_SIZE).sort()).toEqual([...kinds].sort());
  });
});
