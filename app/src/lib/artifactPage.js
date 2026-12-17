/**
 * A model's page made whole in this browser: its pictures, diagrams, type and
 * run written into one document that asks for nothing (lib/artifactExport.js
 * `standalonePage`). What a person downloads or prints
 * (components/artifacts/ExportMenu.jsx), and what the agent is shown of a piece
 * it designed (lib/pieceCamera.js).
 */

import { assetsIn, standalonePage } from "./artifactExport";
import { frameFont, readHost } from "./artifactHost";
import { renderSanitizedMermaid } from "./assetHydration";
import { loadAssetBytes } from "./mediaAssets";
import { getActiveProject } from "./projects";

const dataUrl = ({ buffer, mimeType }) =>
  new Promise((done, fail) => {
    const reader = new FileReader();
    reader.onload = () => done(String(reader.result));
    reader.onerror = () => fail(reader.error);
    reader.readAsDataURL(new Blob([buffer], { type: mimeType || "application/octet-stream" }));
  });

/** Duct's colours in light, whatever theme the person works in: what they
 *  send is read on paper and on other people's screens. */
function inLight(read) {
  const root = document.documentElement;
  const dark = root.classList.contains("dark");
  root.classList.remove("dark");
  try {
    return read();
  } finally {
    if (dark) root.classList.add("dark");
  }
}

/** The page's `data-mermaid` diagrams, drawn: a file has no host to draw them. */
async function withDiagrams(page) {
  if (!page.includes("data-mermaid")) return page;
  // Parsed, never run: a DOMParser document has no window.
  const doc = new DOMParser().parseFromString(page, "text/html");
  for (const el of doc.querySelectorAll("[data-mermaid]")) {
    el.innerHTML = await renderSanitizedMermaid(el.getAttribute("data-mermaid")).catch(() => "");
    el.removeAttribute("data-mermaid");
  }
  return `<!doctype html>${doc.documentElement.outerHTML}`;
}

/** `before` is markup of Duct's own that has to run ahead of the page. */
export async function wholePage({ page, run, theme, before = "" }, loadBytes = loadAssetBytes) {
  const ids = assetsIn(page, run);
  const [drawn, head, loaded] = await Promise.all([
    withDiagrams(page),
    frameFont(getActiveProject()?.content_brand?.fonts || null).catch(() => ""),
    Promise.all(ids.map((id) => loadBytes(id).then(dataUrl).catch(() => ""))),
  ]);
  const { context, accents } = inLight(() => readHost(theme));
  const fills = `<style>:root{--duct-primary:${accents.primary};--duct-on-primary:${accents.onPrimary}}</style>`;
  return standalonePage({ page: drawn, run, head: before + head + fills, context, accents, urls: Object.fromEntries(ids.map((id, i) => [id, loaded[i]])) });
}
