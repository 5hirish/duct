// What a past canvas looks like, small: which kinds of thing are on it and
// where each sits in its picture (components/canvas/CanvasArt.jsx draws them).
//
// Read from the project's document list, so a thumbnail costs no request of
// its own and shows kinds, never content: the picture is a reminder of the
// board, not a copy of it.

import { FrameFormat, frameFormat } from "./canvasFrames.js";
import { artboardOf } from "./artboards.js";
import { Preview, previewKind } from "./filePreview.js";

export const Art = Object.freeze({
  REPORT: "report",
  APP: "app",
  DOC: "doc",
  TABLE: "table",
  PAGE: "page",
  SLIDE: "slide",
  PHONE: "phone",
  IMAGE: "image",
  VIDEO: "video",
  // An app that is a form with an answer. No stored document maps to it
  // (`artOf` draws every app as APP); the Apps page's invitation shows it
  // beside APP so two apps in one row are two different pictures.
  CALCULATOR: "calculator",
});

const ART_OF_ARTBOARD = { desktop: Art.PAGE, slides: Art.SLIDE, phone: Art.PHONE };
const ART_OF_FILE = { [Preview.TABLE]: Art.TABLE, [Preview.IMAGE]: Art.IMAGE, [Preview.VIDEO]: Art.VIDEO };

/** Which small picture stands for a stored document. */
export function artOf(doc) {
  const board = artboardOf(doc);
  if (board) return ART_OF_ARTBOARD[board];
  if (frameFormat(doc) === FrameFormat.FILE) return ART_OF_FILE[previewKind(doc.content_type, doc.filename || doc.title)] || Art.DOC;
  if (doc?.meta?.app) return Art.APP;
  return frameFormat(doc) === FrameFormat.RUN ? Art.REPORT : Art.DOC;
}

/** The size each kind is drawn at in a thumbnail, in its own units. */
export const ART_SIZE = Object.freeze({
  [Art.REPORT]: { w: 86, h: 62 },
  [Art.APP]: { w: 86, h: 62 },
  [Art.CALCULATOR]: { w: 86, h: 62 },
  [Art.TABLE]: { w: 86, h: 62 },
  [Art.SLIDE]: { w: 96, h: 54 },
  [Art.DOC]: { w: 50, h: 62 },
  [Art.PAGE]: { w: 54, h: 62 },
  [Art.IMAGE]: { w: 58, h: 58 },
  [Art.VIDEO]: { w: 35, h: 62 },
  [Art.PHONE]: { w: 30, h: 62 },
});

export const THUMB = Object.freeze({ w: 260, h: 150 });
const GAP = 12;
const MOST = 6;
const ROWS = 2;

/**
 * Where each picture goes: rows filled left to right, each row centred, the
 * whole scaled up when there is little to show. What does not fit in two
 * rows is left out. `[{ kind, x, y, w, h }]`.
 */
export function thumbLayout(kinds) {
  const rows = [[]];
  for (const kind of kinds.slice(0, MOST)) {
    const size = ART_SIZE[kind];
    const row = rows.at(-1);
    const used = row.reduce((n, item) => n + item.w + GAP, 0);
    if (row.length && used + size.w > THUMB.w - 2 * GAP) {
      if (rows.length === ROWS) break;
      rows.push([{ kind, ...size }]);
    } else row.push({ kind, ...size });
  }
  const widest = Math.max(1, ...rows.map((row) => row.reduce((n, i) => n + i.w, GAP * (row.length - 1))));
  const tall = rows.map((row) => Math.max(0, ...row.map((i) => i.h)));
  const height = tall.reduce((n, h) => n + h, GAP * (rows.length - 1)) || 1;
  const scale = Math.min(1.5, (THUMB.w - 2 * GAP) / widest, (THUMB.h - GAP) / height);
  let y = (THUMB.h - height * scale) / 2;
  return rows.flatMap((row, r) => {
    const wide = row.reduce((n, i) => n + i.w, GAP * (row.length - 1));
    let x = (THUMB.w - wide * scale) / 2;
    const top = y;
    y += (tall[r] + GAP) * scale;
    return row.map((item) => {
      const at = { kind: item.kind, x, y: top, w: item.w * scale, h: item.h * scale };
      x += (item.w + GAP) * scale;
      return at;
    });
  });
}

/** What is on each conversation's canvas, oldest first, by conversation id. */
export function artByConversation(docs) {
  const out = {};
  const oldestFirst = [...(docs || [])].sort((a, b) => String(a.created_at || "").localeCompare(String(b.created_at || "")));
  for (const doc of oldestFirst) {
    if (doc?.conversation_id) (out[doc.conversation_id] ||= []).push(artOf(doc));
  }
  return out;
}
