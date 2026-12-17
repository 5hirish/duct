import { describe, expect, it } from "vitest";

import { frameFont } from "../artifactHost";
import { ASSETS_PER_REQUEST, buildTransferPayload, extractAssetIds, HYDRATION_BOOT_SCRIPT, prepareHydratableHtml } from "../assetHydration";
import { cleanBrandFonts, defaultFontFamily } from "../../components/content/BrandFontsField";

const GIF_ID = "11111111-1111-4111-8111-111111111111";
const SVG_ID = "22222222-2222-4222-8222-222222222222";
const FONT_ID = "33333333-3333-4333-8333-333333333333";

describe("asset hydration helpers", () => {
  it("extracts unique lowercase asset UUIDs from duct://assets URIs", () => {
    const html = `
      <img src="duct://assets/${GIF_ID.toUpperCase()}" />
      <video src="duct://assets/${GIF_ID}" poster="duct://assets/${SVG_ID}"></video>
      <div style="background:url(duct://assets/${SVG_ID})"></div>
      <img src="https://example.com/nope.png" />
    `;
    expect(extractAssetIds(html)).toEqual([GIF_ID, SVG_ID]);
    expect(extractAssetIds("")).toEqual([]);
  });

  it("clones ArrayBuffers cleanly so cached host buffers are never detached", () => {
    const original = new Uint8Array([1, 2, 3, 4]).buffer;
    const poster = new Uint8Array([9, 8]).buffer;
    const { assets, transfer } = buildTransferPayload([
      {
        uri: `duct://assets/${GIF_ID}`,
        buffer: original,
        mimeType: "image/gif",
        posterBuffer: poster,
        posterMime: "image/png",
        title: "Animated launch loop",
        aspectRatio: "16 / 9",
        animated: true,
      },
      { uri: "duct://assets/missing", buffer: null },
    ]);

    expect(transfer).toHaveLength(2);
    expect(transfer[0]).not.toBe(original);
    expect(transfer[1]).not.toBe(poster);
    expect(original.byteLength).toBe(4);
    expect(poster.byteLength).toBe(2);
    expect(assets[`duct://assets/${GIF_ID}`]).toMatchObject({
      mimeType: "image/gif",
      posterMime: "image/png",
      animated: true,
    });
  });

  it("asks for every picture on a page, however many, in batches the host answers", () => {
    const sent = [];
    const pictures = Array.from({ length: 70 }, (_, i) => {
      const attrs = { "data-duct-src": `duct://assets/${String(i).padStart(8, "0")}-1111-4111-8111-111111111111` };
      return { nodeType: 1, localName: "img", getAttribute: (k) => attrs[k] ?? null, setAttribute: (k, v) => { attrs[k] = v; } };
    });
    const body = { nodeType: 1, localName: "body", getAttribute: () => null, setAttribute() {}, querySelectorAll: () => pictures };
    const window = {};
    const parent = { postMessage: (m) => sent.push(m) };
    const document = { readyState: "complete", body, documentElement: { classList: { contains: () => false } } };
    const code = HYDRATION_BOOT_SCRIPT.replace(/^<script>/, "").replace(/<\/script>$/, "");
    new Function("window", "parent", "document", "addEventListener", "matchMedia", "MutationObserver", code)(
      window, parent, document, () => {}, () => ({ matches: false }), undefined,
    );
    const asked = sent.filter((m) => m.method === "ai.getduct/assets/request").map((m) => m.params.uris);
    expect(Math.max(...asked.map((uris) => uris.length))).toBeLessThanOrEqual(ASSETS_PER_REQUEST);
    expect(new Set(asked.flat()).size).toBe(70);
  });

  it("restricts uploaded SVG hydration inside the sandbox script strictly to <img>", () => {
    expect(HYDRATION_BOOT_SCRIPT).toContain('item.mimeType === "image/svg+xml" && tag !== "img"');
    expect(HYDRATION_BOOT_SCRIPT).toContain("prefers-reduced-motion: reduce");
    expect(HYDRATION_BOOT_SCRIPT).toContain("ai.getduct/assets/request");
    expect(HYDRATION_BOOT_SCRIPT).toContain("ai.getduct/diagrams/render");
  });

  it("defers duct:// src and poster attributes in raw HTML until blob hydration", () => {
    const out = prepareHydratableHtml(
      `<img src="duct://assets/${GIF_ID}" alt="gif"><video src="duct://assets/${SVG_ID}" poster="duct://assets/${GIF_ID}"></video><img src="https://example.com/x.png">`,
    );
    expect(out).toContain(`data-duct-src="duct://assets/${GIF_ID}"`);
    expect(out).toContain(`data-duct-poster="duct://assets/${GIF_ID}"`);
    expect(out).toContain(`src="https://example.com/x.png"`);
    expect(out).not.toMatch(/\ssrc="duct:\/\//);
  });
});

describe("custom brand fonts", () => {
  it("injects base64 @font-face rules and CSS vars for valid brand fonts", async () => {
    const woff2 = new Uint8Array([0x77, 0x4f, 0x46, 0x32, 0x00, 0x01]).buffer;
    const head = await frameFont(
      {
        heading: { asset_id: FONT_ID, family: "Fraunces Display" },
        body: { asset_id: FONT_ID, family: "Plus Jakarta" },
      },
      { loadBytes: async () => ({ buffer: woff2, mimeType: "font/woff2" }) },
    );
    expect(head).toContain('@font-face{font-family:"Fraunces Display"');
    expect(head).toContain('format("woff2")');
    expect(head).toContain("--duct-font-heading:\"Fraunces Display\"");
    expect(head).toContain("--duct-font-body:\"Plus Jakarta\"");
  });

  it("rejects CSS-injection family names and oversized font files", async () => {
    const huge = new Uint8Array(2_600_000).buffer;
    const woff2 = new Uint8Array([0x77, 0x4f, 0x46, 0x32]).buffer;

    const injected = await frameFont(
      { heading: { asset_id: FONT_ID, family: 'Bad"; body{display:none}' } },
      { loadBytes: async () => ({ buffer: woff2, mimeType: "font/woff2" }) },
    );
    expect(injected).not.toContain("display:none");

    const oversized = await frameFont(
      { heading: { asset_id: FONT_ID, family: "Giant Font" } },
      { loadBytes: async () => ({ buffer: huge, mimeType: "font/woff2" }) },
    );
    expect(oversized).not.toContain("Giant Font");
  });

  it("derives safe family names from uploaded font filenames", () => {
    expect(defaultFontFamily("Fraunces-Variable_opsz.woff2", "Brand Heading")).toBe("Fraunces-Variable_opsz");
    expect(defaultFontFamily("$$$weird@@@name!!.ttf", "Brand Heading")).toBe("weird name");
    expect(defaultFontFamily("...woff2", "Brand Body")).toBe("Brand Body");
    expect(cleanBrandFonts({ heading: { asset_id: FONT_ID, family: " Inter " }, body: { asset_id: "", family: "Empty" } })).toEqual({
      heading: { asset_id: FONT_ID, family: "Inter" },
    });
  });
});
