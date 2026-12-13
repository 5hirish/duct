/**
 * A file on the canvas's board, shown as itself (components/canvas/FilePreview.jsx).
 *
 * A file is what a person attached to a canvas chat, or a table or picture
 * the agent wrote; the backend keeps each as an artifact of kind `file`
 * (service/artifact_store.py `store_file`) and serves its bytes only to a
 * member. This module is the part with no browser in it: which preview a
 * file gets, a CSV read without trusting it, and the caps on what is read
 * into the page at all.
 *
 * File content is untrusted. Nothing here evaluates a cell (a "=SUM()" is
 * text), and the components draw an image or an SVG as an <img>, HTML in
 * the sealed frame, a PDF in the browser's own viewer from a blob of type
 * application/pdf, and everything else as text.
 */

import { extensionOf } from "./attachments";

// backend service/artifact_store.py FILE_KIND
export const FILE_KIND = "file";

export const Preview = Object.freeze({
  TABLE: "table",
  PDF: "pdf",
  IMAGE: "image",
  VIDEO: "video",
  AUDIO: "audio",
  JSON: "json",
  TEXT: "text",
  MARKDOWN: "markdown",
  HTML: "html",
  CARD: "card",
});

/** Past this the file is not fetched at all: a card with its download. */
export const PREVIEW_MAX_BYTES = 25 * 1024 * 1024;
/** What is read into the page as text; a longer file is shown up to here. */
export const TEXT_MAX_CHARS = 2_000_000;
/** Rows a table draws; the rest are counted and said. */
export const ROWS_SHOWN = 1000;
/** Items one level of a JSON tree draws before "and N more". */
export const JSON_ITEMS_SHOWN = 200;

// What the browser draws as a picture without a plugin. HEIC, TIFF and the
// like are a card: Chromium cannot draw them.
const IMAGE_TYPES = new Set(["png", "jpeg", "jpg", "gif", "webp", "avif", "bmp", "svg+xml", "x-icon", "vnd.microsoft.icon"]);
const IMAGE_EXT = new Set(["png", "jpg", "jpeg", "gif", "webp", "avif", "bmp", "svg", "ico"]);
const VIDEO_TYPES = new Set(["mp4", "webm", "ogg", "quicktime"]);
const VIDEO_EXT = new Set(["mp4", "webm", "mov", "m4v", "ogv"]);
const AUDIO_TYPES = new Set(["mpeg", "mp3", "mp4", "x-m4a", "ogg", "wav", "x-wav", "wave", "webm", "aac", "flac"]);
const AUDIO_EXT = new Set(["mp3", "m4a", "wav", "ogg", "oga", "aac", "flac", "opus"]);
const CODE_EXT = new Set([
  "txt", "log", "xml", "yaml", "yml", "toml", "ini", "env.example", "js", "jsx", "mjs", "ts", "tsx",
  "py", "rb", "go", "rs", "java", "kt", "swift", "c", "h", "cpp", "cs", "php", "css", "scss", "sql", "sh", "mmd",
]);
const TEXT_TYPES = new Set(["application/xml", "application/javascript", "application/x-yaml", "application/yaml", "application/sql", "text/vnd.mermaid"]);

/** Which preview a file gets, from its media type and its name. */
export function previewKind(mediaType = "", name = "") {
  const type = String(mediaType || "").split(";")[0].trim().toLowerCase();
  const [top, sub = ""] = type.split("/");
  const ext = extensionOf(String(name || ""));
  if (type === "text/csv" || type === "text/tab-separated-values" || ext === "csv" || ext === "tsv") return Preview.TABLE;
  if (type === "application/pdf" || ext === "pdf") return Preview.PDF;
  if ((top === "image" && IMAGE_TYPES.has(sub)) || (!type && IMAGE_EXT.has(ext)) || ext === "svg") return Preview.IMAGE;
  if ((top === "video" && VIDEO_TYPES.has(sub)) || (!type && VIDEO_EXT.has(ext))) return Preview.VIDEO;
  if ((top === "audio" && AUDIO_TYPES.has(sub)) || (!type && AUDIO_EXT.has(ext))) return Preview.AUDIO;
  if (type === "application/json" || sub.endsWith("+json") || ext === "json") return Preview.JSON;
  if (type === "text/markdown" || ext === "md" || ext === "markdown") return Preview.MARKDOWN;
  if (type === "text/html" || ext === "html" || ext === "htm") return Preview.HTML;
  if (top === "text" || TEXT_TYPES.has(type) || CODE_EXT.has(ext)) return Preview.TEXT;
  return Preview.CARD;
}

/** Whether a preview reads the file as text (and so is held to TEXT_MAX_CHARS). */
export function readsText(kind) {
  return [Preview.TABLE, Preview.JSON, Preview.TEXT, Preview.MARKDOWN, Preview.HTML].includes(kind);
}

const DELIMITERS = [",", ";", "\t", "|"];

/** The delimiter of a table, from its first line outside quotes. */
export function guessDelimiter(text) {
  let line = "";
  let quoted = false;
  for (const ch of text) {
    if (ch === '"') quoted = !quoted;
    else if ((ch === "\n" || ch === "\r") && !quoted) break;
    line += quoted ? "" : ch;
  }
  let best = ",";
  let most = 0;
  for (const d of DELIMITERS) {
    const n = line.split(d).length - 1;
    if (n > most) {
      best = d;
      most = n;
    }
  }
  return best;
}

/**
 * A delimited table, read as RFC 4180 says: quoted fields, "" inside them,
 * a delimiter or a line break inside quotes, CRLF, a byte-order mark. Every
 * cell stays the text it was. Returns `{ header, rows, total, delimiter }`:
 * `rows` holds at most `maxRows`, `total` counts every data row, blank lines
 * are skipped, and each row is cut or padded to the header's width.
 */
export function parseDelimited(text, { delimiter = "", maxRows = ROWS_SHOWN } = {}) {
  const source = String(text || "").replace(/^﻿/, "");
  const sep = delimiter || guessDelimiter(source);
  let header = null;
  const rows = [];
  let total = 0;
  let row = [];
  let cell = "";
  let quoted = false;
  let started = false; // the row has a cell or a delimiter, so it is not blank

  const endRow = () => {
    row.push(cell);
    cell = "";
    const blank = !started && row.length === 1 && row[0] === "";
    if (!blank) {
      if (header === null) header = row;
      else {
        total += 1;
        if (rows.length < maxRows) rows.push(row);
      }
    }
    row = [];
    started = false;
  };

  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (quoted) {
      if (ch === '"') {
        if (source[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else quoted = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"' && cell === "") {
      quoted = true;
      started = true;
    } else if (ch === sep) {
      row.push(cell);
      cell = "";
      started = true;
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && source[i + 1] === "\n") i += 1;
      endRow();
    } else {
      cell += ch;
      started = true;
    }
  }
  if (started || cell !== "" || row.length) endRow();

  const width = header ? header.length : 0;
  const fit = (r) => (r.length >= width ? r.slice(0, width) : [...r, ...Array(width - r.length).fill("")]);
  return { header: header || [], rows: rows.map(fit), total, delimiter: sep };
}

/**
 * A cell as a number, or null. Takes what exports write: 1,234.5 and
 * 1.234,5, a currency sign, a trailing %, a minus or brackets for a loss.
 */
export function cellNumber(value) {
  let s = String(value ?? "").trim().replace(/[\s $€£¥]/g, "").replace(/^(USD|EUR|GBP)|(USD|EUR|GBP)$/i, "");
  if (!s) return null;
  let sign = 1;
  if (/^\(.*\)$/.test(s)) {
    sign = -1;
    s = s.slice(1, -1);
  }
  s = s.replace(/%$/, "");
  if (/^[-+]?\d{1,3}(\.\d{3})+(,\d+)?$/.test(s) || /^[-+]?\d+,\d{1,2}$/.test(s)) s = s.replace(/\./g, "").replace(",", ".");
  else s = s.replace(/,(?=\d{3}(\D|$))/g, "");
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(s)) return null;
  return sign * Number(s);
}

/** Each column as "number" (right-aligned, sorted by value) or "text". A
 *  column is numbers when nine in ten of its filled cells are. */
export function columnKinds(header, rows) {
  return header.map((_, c) => {
    let filled = 0;
    let numbers = 0;
    for (const r of rows) {
      const v = r[c];
      if (v === undefined || String(v).trim() === "") continue;
      filled += 1;
      if (cellNumber(v) !== null) numbers += 1;
    }
    return filled > 0 && numbers / filled >= 0.9 ? "number" : "text";
  });
}

/** `rows` sorted by column `col`, ascending or not; a blank always sorts last. */
export function sortRows(rows, col, { descending = false, kind = "text" } = {}) {
  const sign = descending ? -1 : 1;
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  return rows
    .map((r, i) => [r, i])
    .sort(([a, i], [b, j]) => {
      const x = a[col] ?? "";
      const y = b[col] ?? "";
      const xBlank = String(x).trim() === "";
      const yBlank = String(y).trim() === "";
      if (xBlank || yBlank) return xBlank === yBlank ? i - j : xBlank ? 1 : -1;
      const n = kind === "number" ? (cellNumber(x) ?? 0) - (cellNumber(y) ?? 0) : collator.compare(String(x), String(y));
      return n === 0 ? i - j : sign * n;
    })
    .map(([r]) => r);
}

/** JSON, or the parser's own complaint. */
export function readJson(text) {
  try {
    return { value: JSON.parse(text) };
  } catch (err) {
    return { error: String(err?.message || err) };
  }
}

/**
 * What a file frame draws, from the stored row and its bytes: `{ kind, name,
 * type, size, blob, text, truncated }`. `blob` is null for a card (a type
 * nothing here draws, or a file past PREVIEW_MAX_BYTES, which is never
 * fetched: pass no blob). A text preview reads at most TEXT_MAX_CHARS bytes,
 * cut back to the last whole line when the file is longer.
 */
export async function fileFrame(doc, blob = null) {
  const name = doc?.filename || doc?.title || "file";
  const type = doc?.content_type || blob?.type || "";
  const size = blob?.size ?? doc?.size_bytes ?? 0;
  const kind = blob ? previewKind(type, name) : Preview.CARD;
  const out = { kind, name, type, size, blob, text: "", truncated: false, tooBig: !blob && size > PREVIEW_MAX_BYTES };
  if (!blob || !readsText(kind)) return out;
  out.truncated = blob.size > TEXT_MAX_CHARS;
  const text = await (out.truncated ? blob.slice(0, TEXT_MAX_CHARS) : blob).text();
  out.text = out.truncated ? text.slice(0, Math.max(0, text.lastIndexOf("\n"))) : text;
  return out;
}

/** Whether a stored row is fetched for its preview at all. */
export function fetchesBytes(doc) {
  const size = doc?.size_bytes ?? 0;
  return previewKind(doc?.content_type, doc?.filename || doc?.title) !== Preview.CARD && size <= PREVIEW_MAX_BYTES;
}
