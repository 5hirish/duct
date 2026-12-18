// What a host knows that a sandboxed page cannot read for itself.
//
// Browser only: it reads the app's stylesheet. Shared by everything that
// frames a page an artifact brought: a block of its own
// (components/artifacts/host/OwnBlock.jsx) and a stage (lib/stageHost.js).

import { hostContext } from "./artifactFormat.js";

/**
 * The theme, as MCP Apps passes it, and the two accent colours. `theme` is
 * the artifact's own pair (`{ primary, secondary }`): an artifact that names
 * its own two colours gets them; one that names none takes Duct's.
 *
 * `at` is the element the page is drawn in. Its colours are read there, not
 * at the root, because a surface can redefine them: a frame on the board
 * sits on the sheet colour (`.desk-sheet`, styles/surfaces.css), and a page
 * that took the root's card colour drew a darker box inside its own frame.
 */
export function readHost(theme, at = document.documentElement) {
  const css = getComputedStyle(at || document.documentElement);
  const token = (name) => css.getPropertyValue(name).trim();
  return {
    context: hostContext({
      theme: document.documentElement.classList.contains("dark") ? "dark" : "light",
      locale: document.documentElement.lang || "en",
      display: "page",
      tokens: {
        card: token("--card"),
        muted: token("--muted"),
        foreground: token("--foreground"),
        mutedForeground: token("--muted-foreground"),
        success: token("--success"),
        warning: token("--warning"),
        destructive: token("--destructive"),
        border: token("--border"),
      },
    }),
    accents: {
      primary: theme?.primary || token("--primary"),
      onPrimary: token("--primary-foreground"),
      // Orange as words: the fill is too dark to read as text in dark mode
      // (DESIGN.md, "The accent rule"), so a page writes orange words in this.
      brand: token("--brand"),
      secondary: theme?.secondary || token("--chart-5"),
    },
  };
}

// --- Duct's type in a frame -------------------------------------------------------
//
// A sandboxed page loads no font: its frame policy allows `font-src data:`
// and nothing else, so an agent's page asked for "DM Sans" and got the
// system font (QA camera, 2026-12-12). The host already has the face: the
// app loads DM Sans through next/font, a same-origin stylesheet. So it reads
// the Latin face's file once, and hands each frame an `@font-face` with the
// file as a data URL. The frame still fetches nothing.
//
// The cost: one variable weight (100 to 1000), Latin only, 36,980 bytes of
// woff2, about 49 KB of text in each frame's document. A page in another
// script falls back to the system font for the characters it lacks, as it
// did before.

const FAMILY = "DM Sans";
const LATIN_A = 0x41;
let font = null;

/** Whether a `unicode-range` value covers a code point (an empty one covers all). */
export function coversCodePoint(range, point) {
  const parts = String(range || "").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean);
  if (!parts.length) return true;
  return parts.some((part) => {
    const m = /^U\+([0-9A-F?]+)(?:-([0-9A-F]+))?$/.exec(part);
    if (!m) return false;
    if (m[1].includes("?")) return point >= parseInt(m[1].replace(/\?/g, "0"), 16) && point <= parseInt(m[1].replace(/\?/g, "F"), 16);
    const lo = parseInt(m[1], 16);
    return m[2] ? point >= lo && point <= parseInt(m[2], 16) : point === lo;
  });
}

/** The address and weights of the app's own Latin DM Sans face, or null. */
function latinFace() {
  for (const sheet of Array.from(document.styleSheets)) {
    let rules;
    try {
      rules = sheet.cssRules;
    } catch {
      continue; // a stylesheet from another origin cannot be read
    }
    for (const rule of Array.from(rules || [])) {
      if (typeof CSSFontFaceRule === "undefined" || !(rule instanceof CSSFontFaceRule)) continue;
      const style = rule.style;
      if (style.getPropertyValue("font-family").replace(/["']/g, "").trim() !== FAMILY) continue;
      if (!coversCodePoint(style.getPropertyValue("unicode-range"), LATIN_A)) continue;
      const src = /url\(\s*["']?([^"')]+)["']?\s*\)/.exec(style.getPropertyValue("src"));
      if (!src) continue;
      return { url: new URL(src[1], sheet.href || location.href).href, weight: style.getPropertyValue("font-weight") || "400" };
    }
  }
  return null;
}

const FONT_FAMILY_RE = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,59}$/;
const FONT_FORMAT = { "font/woff2": "woff2", "font/woff": "woff", "font/ttf": "truetype" };
const MAX_BRAND_FONT_BYTES = 2_500_000;
const brandFontCache = new Map();

function toBase64(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

async function readFace() {
  const face = latinFace();
  if (!face) return "";
  const res = await fetch(face.url);
  if (!res.ok) return "";
  const weight = face.weight.replace(/[^0-9 ]/g, "").trim() || "400";
  return `<style>@font-face{font-family:"${FAMILY}";font-style:normal;font-weight:${weight};font-display:block;src:url(data:font/woff2;base64,${toBase64(await res.arrayBuffer())}) format("woff2")}</style>`;
}

async function readBrandFonts(brandFonts, loadBytes) {
  if (!brandFonts || typeof brandFonts !== "object") return "";
  const load = loadBytes || (await import("./mediaAssets.js")).loadAssetBytes;
  const rules = [];
  const vars = [];
  const seen = new Set();
  for (const [slot, cssVar] of [["heading", "--duct-font-heading"], ["body", "--duct-font-body"]]) {
    const entry = brandFonts[slot];
    const family = typeof entry?.family === "string" ? entry.family.trim() : "";
    const assetId = typeof entry?.asset_id === "string" ? entry.asset_id.trim() : "";
    if (!family || !assetId || !FONT_FAMILY_RE.test(family)) continue;
    const loaded = await load(assetId).catch(() => null);
    if (!loaded?.buffer || loaded.buffer.byteLength > MAX_BRAND_FONT_BYTES) continue;
    const mime = String(loaded.mimeType || "font/woff2").split(";")[0].trim().toLowerCase();
    const fmt = FONT_FORMAT[mime];
    if (!fmt) continue;
    if (!seen.has(`${family}:${assetId}`)) {
      seen.add(`${family}:${assetId}`);
      rules.push(`@font-face{font-family:"${family}";font-style:normal;font-weight:100 900;font-display:swap;src:url(data:${mime};base64,${toBase64(loaded.buffer)}) format("${fmt}")}`);
    }
    vars.push(`${cssVar}:"${family}","${FAMILY}",ui-sans-serif,system-ui,sans-serif`);
  }
  if (!vars.length) return "";
  const bodyCss = brandFonts.body?.family ? "body{font-family:var(--duct-font-body)}" : "";
  const headCss = brandFonts.heading?.family ? "h1,h2,h3,h4{font-family:var(--duct-font-heading)}" : "";
  return `<style>${rules.join("")}:root{${vars.join(";")}}${bodyCss}${headCss}</style>`;
}

/**
 * The `<style>` that gives a frame Duct's type (plus any project brand fonts
 * from `content_brand.fonts`), read once and cached, or "" when unavailable.
 * For `withFramePolicy(page, head)`.
 */
export function frameFont(brandFonts = null, { loadBytes } = {}) {
  if (!font) font = readFace().catch(() => "");
  const hId = brandFonts?.heading?.asset_id || "";
  const hFam = brandFonts?.heading?.family || "";
  const bId = brandFonts?.body?.asset_id || "";
  const bFam = brandFonts?.body?.family || "";
  if (!hId && !bId) return font;
  if (loadBytes) {
    return Promise.all([font, readBrandFonts(brandFonts, loadBytes).catch(() => "")])
      .then(([base, brand]) => `${base}${brand}`);
  }
  const key = `${hId}:${hFam}|${bId}:${bFam}`;
  if (!brandFontCache.has(key)) {
    brandFontCache.set(
      key,
      Promise.all([font, readBrandFonts(brandFonts, loadBytes).catch(() => "")])
        .then(([base, brand]) => `${base}${brand}`),
    );
  }
  return brandFontCache.get(key);
}
