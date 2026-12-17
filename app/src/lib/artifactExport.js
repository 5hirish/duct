/**
 * Taking a document away from Duct: the file or the printed page a person
 * sends to somebody who has no Duct.
 *
 * - **HTML**: a page the agent wrote, as one file that opens anywhere. Its
 *   pictures, clips, diagrams and type are written into it, and so is its
 *   run: a page asks its host for its data (the MCP Apps handshake,
 *   host/OwnBlock.jsx), and a file has no host, so a small one travels with
 *   it (`standInHost`). It keeps the frame policy (lib/framePolicy.js), and a
 *   frame around it (`sealedFile`): a model wrote it, and it can no more send
 *   what it holds from somebody's desktop than it could from the board.
 * - **PDF** is the browser's own print dialog. A page prints itself at its own
 *   size (`printable`): a slide a sheet, a landing page one long one, a
 *   report on paper. A report of Duct's blocks or a brief is printed from what
 *   is on screen (components/artifacts/ExportMenu.jsx).
 * - **CSV**: each table in a report, with the numbers as the run holds them
 *   rather than as the column rounds them.
 *
 * An app has neither: it is a program that runs against Duct's kit and may
 * call Duct for data, which a file could not.
 *
 * No React and no DOM at import, so `npm test` covers the file's contents.
 */

import { APPS_PROTOCOL, META_THEME, UI, resolve } from "./artifactFormat.js";
import { artboardNamed } from "./artboards.js";
import { extractAssetIds } from "./assetHydration.js";
import { briefFile } from "./brief.js";
import { framePolicy, withFramePolicy } from "./framePolicy.js";

export const ExportFormat = Object.freeze({ SOURCE: "source", HTML: "html", PDF: "pdf", CSV: "csv" });

/** Every table a report draws: `{ id, title, columns, rows }`, from its layout
 *  and its run, the ones inside tabs included. */
export function tablesOf(layout, run) {
  return (layout?.components || [])
    .filter((block) => block.component === "Table")
    .map((block) => ({ id: block.id, title: resolve(block.title, run) || "", columns: block.columns || [], rows: resolve(block.rows, run) }))
    .filter((table) => table.columns.length && Array.isArray(table.rows) && table.rows.length);
}

// A cell that starts like a formula is one to a spreadsheet, and a search term
// or a page title is a stranger's words. A quote keeps it text; a real number
// is written bare.
const FORMULA = /^[=+\-@\t\r]/;

function csvCell(value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  const text = FORMULA.test(String(value)) ? `'${value}` : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** A table as CSV. A change column is the subtraction the app draws. Opens
 *  with a byte-order mark: without one Excel reads "café" as "cafÃ©". */
export function tableCsv({ columns, rows }) {
  const value = (row, c) => {
    if (!c.against) return row?.[c.field];
    const [now, before] = [row?.[c.field], row?.[c.against]];
    return typeof now === "number" && typeof before === "number" ? now - before : null;
  };
  const lines = [columns.map((c) => csvCell(c.title || c.field)), ...rows.map((row) => columns.map((c) => csvCell(value(row, c))))];
  return `\uFEFF${lines.map((line) => line.join(",")).join("\r\n")}\r\n`;
}

/** A value as a script may hold it: no text in it can end the script. */
const inScript = (value) => JSON.stringify(value ?? null).replace(/</g, "\\u003c");

/**
 * The host a page talks to when there is none. `parent` is the page itself,
 * in a file and in the print frame alike, so what it posts comes back here and
 * the answer comes from the source it expects.
 */
export function standInHost({ run, context, accents }) {
  const result = { content: [], structuredContent: run ?? {}, _meta: { [META_THEME]: accents } };
  return `<script>(function () {
"use strict";
try { window.parent = window; } catch (e) {}
var say = function (m) { window.postMessage(Object.assign({ jsonrpc: "2.0" }, m), "*"); };
addEventListener("message", function (e) {
  if (e.source !== window || !e.data || e.data.jsonrpc !== "2.0") return;
  if (e.data.method === "${UI.initialize}") say({ id: e.data.id, result: { protocolVersion: "${APPS_PROTOCOL}", hostInfo: { name: "Duct", version: "1" }, hostCapabilities: {}, hostContext: ${inScript(context)} } });
  else if (e.data.method === "${UI.initialized}") {
    say({ method: "${UI.toolInput}", params: { arguments: {} } });
    say({ method: "${UI.toolResult}", params: ${inScript(result)} });
  } else if (e.data.method && e.data.id != null) say({ id: e.data.id, error: { code: -32601, message: "Not open in Duct" } });
});
})();</script>`;
}

/** `text` with every `duct://assets/<id>` in it replaced from `urls` (by
 *  lower-case id); one that could not be loaded is left empty, not broken. */
export function inlineAssets(text, urls) {
  return String(text ?? "").replace(/duct:\/\/assets\/([0-9a-f-]{36})/gi, (_, id) => urls[id.toLowerCase()] || "data:,");
}

/**
 * A page as one file. `head` is the host's own `<style>` (Duct's type, the
 * brand's fonts), `run` null for a brief, which asks for nothing.
 */
export function standalonePage({ page, run = null, head = "", context = {}, accents = {}, urls = {} }) {
  const host = run ? standInHost({ run: JSON.parse(inlineAssets(JSON.stringify(run), urls)), context, accents }) : "";
  const utf8 = /<meta[^>]+charset/i.test(page) ? "" : '<meta charset="utf-8">';
  return withFramePolicy(inlineAssets(page, urls), utf8 + head + host);
}

const escaped = (text) => String(text ?? "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/**
 * `page` (a `standalonePage`) as the file a person saves: inside a frame of
 * Duct's own. Its policy stops every request but one, the page sending itself
 * to an address that carries what it holds. On the board the app's `frame-src`
 * stops that; in a file this outer document does, so the page never is the
 * document somebody opens. The frame inherits the outer policy, so that allows
 * what a page may do and no more. Held by `npm run check:frame-policy`.
 */
export function sealedFile(page, title = "") {
  const policy = `${framePolicy()}; frame-src 'none'; form-action 'none'; base-uri 'none'`;
  return `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${policy}"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escaped(title)}</title><style>html,body{margin:0;height:100%}iframe{display:block;width:100%;height:100%;border:0}</style></head><body><iframe sandbox="allow-scripts" title="${escaped(title)}" srcdoc="${escaped(page)}"></iframe></body></html>`;
}

/** The assets a page and its run name. */
export const assetsIn = (page, run) => [...new Set([...extractAssetIds(page), ...extractAssetIds(JSON.stringify(run ?? null))])];

// Long enough for a page to draw itself from its run once it has loaded.
const PRINT_AFTER_MS = 600;
/** What the print frame says once its dialog has closed. */
export const PRINTED = "duct:printed";

/**
 * A standalone page that prints itself and says when it is done. The sheet is
 * the artboard: 1280 by 720 a slide, or as tall as the piece is; a report
 * with no artboard goes on the reader's own paper.
 */
export function printable(html, artboard = "") {
  const board = artboardNamed(artboard);
  const slides = artboard === "slides";
  const size = !board ? "" : slides ? `"${board.w}px ${board.h}px"` : `"${board.w}px " + (Math.ceil(document.body.getBoundingClientRect().height) + 1) + "px"`;
  const css = `<style>html{-webkit-print-color-adjust:exact;print-color-adjust:exact}${
    board ? "@media print{html,body{margin:0}}" : "@page{margin:12mm}"
  }${slides ? "[data-slide]{break-after:page;break-inside:avoid}[data-slide]:last-of-type{break-after:auto}" : ""}</style>`;
  return `${html}${css}<script>(function () {
var host = window.top;
addEventListener("afterprint", function () { host.postMessage("${PRINTED}", "*"); });
addEventListener("load", function () {
  document.fonts.ready.then(function () {
    setTimeout(function () {
      // Nobody can press a fold open on paper.
      document.querySelectorAll("details").forEach(function (d) { d.open = true; });
${size ? `      var page = document.createElement("style");
      page.textContent = "@page{margin:0;size:" + ${size} + "}";
      document.head.appendChild(page);
` : ""}      print();
    }, ${PRINT_AFTER_MS});
  });
});
})();</script>`;
}

/** What `brief` (the document pane's: a stored version) can leave as. `page`
 *  and `tables` are its parts when it is a run (lib/designedReport.js). */
export function exportsFor({ format, isApp = false, page = "", tables = [] }) {
  if (format === "html") return [ExportFormat.HTML, ExportFormat.PDF];
  if (format !== "run") return [ExportFormat.SOURCE, ExportFormat.PDF];
  if (isApp) return [];
  return [...(page ? [ExportFormat.HTML] : []), ExportFormat.PDF, ...(tables.length ? [ExportFormat.CSV] : [])];
}

/** A file's name: the document's, and the table's when it is one of several. */
export function exportName(brief, ext, part = "") {
  const { name } = briefFile({ title: [brief?.title, part].filter(Boolean).join(" "), version: brief?.version, format: "" });
  return name.replace(/\.txt$/, `.${ext}`);
}
