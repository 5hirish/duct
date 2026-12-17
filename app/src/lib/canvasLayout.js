/**
 * Where each frame sits on the canvas desk, and how the desk is looked at
 * (components/canvas/CanvasDesk.jsx).
 *
 * The desk is a plane in "world" pixels: a frame is a rectangle on it, laid
 * out at its own reading width. The view says how that plane is drawn in the
 * box on screen: `screen = world × z + (x, y)`. Panning moves (x, y); zooming
 * changes z about a point that stays under the pointer.
 *
 * Pure on purpose, like lib/canvasTabs.js: placement, fitting and the saved
 * layout are tested without a browser. Only `readLayout` and `writeLayout`
 * touch storage.
 *
 * A layout is kept per conversation in this browser, which draws the first
 * paint, and the frames' places are also kept on the conversation (GET/PUT
 * .../conversations/{id}/layout, #812) so a second device opens the same
 * arrangement: the newer one wins (`remoteIsNewer`). The view is never sent:
 * a zoom belongs to the screen it was set on. A layout is versioned, and
 * anything that does not parse as the current version is dropped for the
 * automatic arrangement rather than half-read.
 */

import { artboardNamed } from "./artboards.js";

export const LAYOUT_VERSION = 1;
const KEY_PREFIX = "duct:canvas_layout:";
// Layouts are small, but one per conversation adds up; past this many the
// least recently arranged go.
const MAX_SAVED = 60;

export const ZOOM_MIN = 0.1;
export const ZOOM_MAX = 2;
/** One step of the zoom buttons and keys. */
export const ZOOM_STEP = 1.25;
/** World pixels between frames the desk places itself. */
export const GAP = 64;
// Positions are kept on this grid, so frames dragged near each other line up.
const SNAP = 8;
// Far enough to lose a frame, close enough that a typo in storage is caught.
const FAR = 1e6;

/** Each kind of frame's reading width on the desk, in world pixels. */
export const FRAME_WIDTH = Object.freeze({
  run: 760,
  html: 760,
  markdown: 640,
  doc: 720,
  writing: 640,
  plan: 600,
  post: 440,
  media: 400,
  file: 720,
});

/** A guess at each kind's height until it has been drawn and measured. */
export const FRAME_HEIGHT = Object.freeze({
  run: 1200,
  html: 560,
  markdown: 560,
  doc: 800,
  writing: 560,
  plan: 680,
  post: 740,
  media: 460,
  file: 600,
});

/** `artboard` is the surface a designed piece names (lib/artboards.js), which
 *  is its size whatever kind of document holds it. */
export function frameWidth(kind, artboard = "") {
  return artboardNamed(artboard)?.w || FRAME_WIDTH[kind] || FRAME_WIDTH.doc;
}

export function frameHeight(kind, artboard = "") {
  return artboardNamed(artboard)?.h || FRAME_HEIGHT[kind] || FRAME_HEIGHT.doc;
}

const finite = (n) => typeof n === "number" && Number.isFinite(n);

export function clampZoom(z) {
  if (!finite(z)) return 1;
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));
}

/** Round a world position onto the snap grid. */
export function snap(n) {
  return Math.round(n / SNAP) * SNAP;
}

/** The view after zooming to `z`, keeping the world point under `point`
 *  (in the box's own pixels) where it is on screen. */
export function zoomAt(view, z, point) {
  const next = clampZoom(z);
  const wx = (point.x - view.x) / view.z;
  const wy = (point.y - view.y) / view.z;
  return { x: point.x - wx * next, y: point.y - wy * next, z: next };
}

/** The view moved by a drag of (dx, dy) screen pixels. */
export function panBy(view, dx, dy) {
  return { x: view.x + dx, y: view.y + dy, z: view.z };
}

// How much of the frames a pan or a zoom must leave on screen: this share of
// the box each way, or all of them when they are smaller than that.
export const KEEP_SHARE = 0.4;

/**
 * The view moved as little as it takes to keep the frames (`content`, a
 * world rectangle) on screen: at least `KEEP_SHARE` of the box each way, or
 * the whole of the frames when they are smaller. Zoom had a floor and a
 * ceiling, and a pan had none: a few flicks and the desk was empty, with
 * nothing to say which way the work was.
 */
export function keepInView(view, content, size, share = KEEP_SHARE) {
  if (!content || !size?.w || !size?.h || !finite(view?.x) || !finite(view?.y)) return view;
  const z = view.z;
  const w = content.w * z;
  const h = content.h * z;
  const keepX = Math.min(w, size.w * share);
  const keepY = Math.min(h, size.h * share);
  const left = view.x + content.x * z;
  const top = view.y + content.y * z;
  let { x, y } = view;
  if (left + w < keepX) x += keepX - (left + w);
  else if (left > size.w - keepX) x -= left - (size.w - keepX);
  if (top + h < keepY) y += keepY - (top + h);
  else if (top > size.h - keepY) y -= top - (size.h - keepY);
  return x === view.x && y === view.y ? view : { x, y, z };
}

/**
 * Whether the frames have been left behind: mostly off screen with the desk
 * mostly empty, or zoomed out well past where they all fit. That is when
 * the desk offers the way back. Zoomed in to read one frame is not lost:
 * the screen is full of it.
 */
export function lostView(view, content, size) {
  if (!content || !size?.w || !size?.h || !content.w || !content.h) return false;
  const z = view.z;
  const left = view.x + content.x * z;
  const top = view.y + content.y * z;
  const w = content.w * z;
  const h = content.h * z;
  const seenW = Math.max(0, Math.min(left + w, size.w) - Math.max(left, 0));
  const seenH = Math.max(0, Math.min(top + h, size.h) - Math.max(top, 0));
  const seen = seenW * seenH;
  const shown = seen / (w * h);
  const covers = seen / (size.w * size.h);
  const fits = Math.min(size.w / content.w, size.h / content.h, 1);
  return (shown < 0.5 && covers < 0.5) || z < fits * 0.6;
}

/** A screen point in world pixels. */
export function toWorld(view, point) {
  return { x: (point.x - view.x) / view.z, y: (point.y - view.y) / view.z };
}

/** The smallest rectangle around all of `rects`, or null for none. */
export function bounds(rects) {
  const list = (rects || []).filter(Boolean);
  if (list.length === 0) return null;
  const left = Math.min(...list.map((r) => r.x));
  const top = Math.min(...list.map((r) => r.y));
  const right = Math.max(...list.map((r) => r.x + r.w));
  const bottom = Math.max(...list.map((r) => r.y + r.h));
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/**
 * The view that shows all of `rects` in a box `size` big, `padding` from its
 * edges, never past `maxZoom` (a lone small frame is not blown up) nor under
 * `minZoom`. When even `minZoom` cannot fit them, the top left of the work is
 * kept in view rather than its middle, because that is where reading starts.
 */
export function fitView(rects, size, { padding = 32, maxZoom = 1, minZoom = ZOOM_MIN } = {}) {
  const box = bounds(rects);
  if (!box || !size?.w || !size?.h) return { x: padding, y: padding, z: 1 };
  const room = { w: Math.max(1, size.w - 2 * padding), h: Math.max(1, size.h - 2 * padding) };
  const fit = Math.min(room.w / Math.max(1, box.w), room.h / Math.max(1, box.h), maxZoom);
  const z = clampZoom(Math.max(minZoom, fit));
  const drawn = { w: box.w * z, h: box.h * z };
  const x = drawn.w <= room.w ? (size.w - drawn.w) / 2 - box.x * z : padding - box.x * z;
  const y = drawn.h <= room.h ? (size.h - drawn.h) / 2 - box.y * z : padding - box.y * z;
  return { x, y, z };
}

/**
 * The view that brings `rect` into a box `size` big without changing the
 * zoom, moving as little as it can. A frame taller or wider than the box is
 * shown from its top left.
 */
export function revealView(view, rect, size, padding = 32) {
  const left = rect.x * view.z + view.x;
  const top = rect.y * view.z + view.y;
  const w = rect.w * view.z;
  const h = rect.h * view.z;
  let { x, y } = view;
  if (w + 2 * padding > size.w || left < padding) x += padding - left;
  else if (left + w > size.w - padding) x -= left + w - (size.w - padding);
  if (h + 2 * padding > size.h || top < padding) y += padding - top;
  else if (top + h > size.h - padding) y -= top + h - (size.h - padding);
  return { x, y, z: view.z };
}

/** Whether `rect` is at least partly inside a box `size` big under `view`. */
export function inView(view, rect, size) {
  const left = rect.x * view.z + view.x;
  const top = rect.y * view.z + view.y;
  return left < size.w && top < size.h && left + rect.w * view.z > 0 && top + rect.h * view.z > 0;
}

export function overlaps(a, b) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/**
 * Where a new frame `size` big goes: in free space next to `anchor` (the frame
 * placed before it), to its right first, then under it, then beside any other
 * frame nearest the anchor first. Never on top of a frame already there.
 */
export function placeFrame(placed, size, anchor = null) {
  const rects = (placed || []).filter(Boolean);
  const free = (spot) => !rects.some((r) => overlaps({ ...spot, w: size.w, h: size.h }, r));
  if (!anchor && free({ x: 0, y: 0 })) return { x: 0, y: 0 };
  const from = anchor || rects[rects.length - 1];
  const near = [...rects].sort((a, b) => distance(a, from) - distance(b, from));
  const tries = [];
  for (const r of from ? [from, ...near] : near) {
    tries.push({ x: r.x + r.w + GAP, y: r.y }, { x: r.x, y: r.y + r.h + GAP });
  }
  const spot = tries.find(free);
  if (spot) return { x: Math.round(spot.x), y: Math.round(spot.y) };
  const box = bounds(rects);
  return { x: Math.round(box.x + box.w + GAP), y: Math.round(box.y) };
}

/** A place at `spot`, where somebody asked for it, or beside it when a frame
 *  that size does not fit there. */
export function placeAt(placed, size, spot) {
  const at = { x: snap(spot.x), y: snap(spot.y) };
  const taken = (placed || []).some((r) => r && overlaps({ ...at, w: size.w, h: size.h }, r));
  return taken ? placeFrame(placed, size, { ...at, w: 0, h: 0 }) : at;
}

function distance(a, b) {
  if (!a || !b) return 0;
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * The automatic arrangement: frames packed into a block shaped like the box
 * they are seen in (`size`), so a first look fills the desk instead of a strip
 * along its top. Frames go in the order given (the plan first, then what the
 * session made, oldest first): each takes the highest free spot, then the
 * leftmost, in rows no wider than a chosen width. Every row width from one
 * frame to all of them is tried, and the one that can be drawn largest in
 * `size` wins.
 *
 * A frame marked `grows` (a report drawn at its full height, a picture of an
 * unknown shape) has nothing placed under it: its height is a guess until it
 * has been drawn, and a frame packed under a guess ends up under the frame.
 * `frames` is `[{ key, w, h, grows }]`; returns `{ [key]: { x, y } }`.
 */
export function packFrames(frames, size = { w: 1600, h: 1000 }, padding = 40) {
  const list = (frames || []).filter(Boolean);
  if (list.length === 0) return {};
  const widths = [];
  let run = -GAP;
  for (const frame of list) {
    run += frame.w + GAP;
    widths.push(run);
  }
  const room = { w: Math.max(1, size.w - 2 * padding), h: Math.max(1, size.h - 2 * padding) };
  const tries = [...new Set([Math.max(...list.map((f) => f.w)), ...widths])].map((rowWidth) => {
    const out = skyline(list, rowWidth);
    const box = bounds(list.map((f) => ({ ...out[f.key], w: f.w, h: f.h })));
    return { out, z: Math.min(room.w / box.w, room.h / box.h), area: box.w * box.h };
  });
  // The largest it can be drawn, give or take a little: within that, the
  // tightest block, so the space under a tall frame is used rather than a
  // row running on beside it for one per cent more zoom.
  const top = Math.max(...tries.map((t) => t.z));
  const close = tries.filter((t) => t.z >= top * NEAR_BEST);
  return close.reduce((a, b) => (b.area < a.area - 1e-6 ? b : a)).out;
}

/**
 * The frames with related work together (#812): each one straight after the
 * first frame it builds on (`buildsOn`, keys), so the packer puts them side by
 * side. Frames that build on nothing keep their order, and so do siblings.
 */
export function familyOrder(frames) {
  const shown = new Set(frames.map((f) => f.key));
  const parentOf = (f) => f.buildsOn?.find((key) => key !== f.key && shown.has(key));
  const children = new Map();
  for (const f of frames) {
    const parent = parentOf(f);
    if (parent) children.set(parent, [...(children.get(parent) || []), f]);
  }
  const out = new Set();
  const add = (f) => {
    if (out.has(f)) return;
    out.add(f);
    (children.get(f.key) || []).forEach(add);
  };
  frames.filter((f) => !parentOf(f)).forEach(add);
  // A circle has no first frame; the backend never sends one, and if it did
  // no frame may go missing.
  frames.forEach(add);
  return [...out];
}

// How far down its side a line meets a frame: clear of the rounded corner
// however far out the desk is zoomed.
const LINK_DROP = 60;
// How far short of the newer frame it stops, so the dot there is seen whole.
const LINK_GAP = 10;

/**
 * The line from a frame to one that builds on it, as an SVG path in world
 * pixels and the point it ends at, or null when the two overlap. It leaves by
 * the side that faces the other, so it never crosses the frames it joins.
 */
export function linkBetween(from, to) {
  if (!from || !to || overlaps(from, to)) return null;
  const right = from.x + from.w;
  const bottom = from.y + from.h;
  const across = to.x >= right || to.x + to.w <= from.x;
  let a;
  let b;
  if (across) {
    const after = to.x >= right;
    a = { x: after ? right : from.x, y: from.y + LINK_DROP };
    b = { x: after ? to.x - LINK_GAP : to.x + to.w + LINK_GAP, y: to.y + LINK_DROP };
  } else {
    // One above the other: down (or up) the middle of what they share.
    const x = (Math.max(from.x, to.x) + Math.min(right, to.x + to.w)) / 2;
    const below = to.y >= bottom;
    a = { x, y: below ? bottom : from.y };
    b = { x, y: below ? to.y - LINK_GAP : to.y + to.h + LINK_GAP };
  }
  const mid = across ? (a.x + b.x) / 2 : (a.y + b.y) / 2;
  const bend = across ? `${mid} ${a.y} ${mid} ${b.y}` : `${a.x} ${mid} ${b.x} ${mid}`;
  return { d: `M ${a.x} ${a.y} C ${bend} ${b.x} ${b.y}`, end: b };
}

// How close to the largest zoom a tighter pack may be and still win.
const NEAR_BEST = 0.95;

/** Each frame at the highest, then leftmost, free spot no wider than `rowWidth`. */
function skyline(frames, rowWidth) {
  const placed = [];
  const out = {};
  for (const frame of frames) {
    const xs = [0, ...placed.map((r) => r.x + r.w + GAP)].filter((x) => x === 0 || x + frame.w <= rowWidth);
    let spot = null;
    for (const x of xs) {
      const below = placed.filter((r) => r.x < x + frame.w + GAP && x < r.x + r.w + GAP);
      const y = below.length ? Math.max(...below.map((r) => (r.grows ? Infinity : r.y + r.h + GAP))) : 0;
      if (y === Infinity) continue;
      if (!spot || y < spot.y || (y === spot.y && x < spot.x)) spot = { x, y };
    }
    if (!spot) {
      // Every column is closed by a frame that grows: start under all of it.
      spot = { x: 0, y: Math.max(...placed.map((r) => r.y + r.h)) + GAP };
    }
    placed.push({ ...spot, w: frame.w, h: frame.h, grows: Boolean(frame.grows) });
    out[frame.key] = spot;
  }
  return out;
}

/**
 * The automatic arrangement again, now that some heights are real: a frame
 * that has been drawn and measured no longer `grows`, so the space under a
 * tall report or beside a short post is used. Returns the new places, or null
 * when nothing would move, or when the arrangement is no longer automatic
 * (`auto` false: someone moved a frame or the view), because a desk the
 * person has arranged is never rearranged under them.
 * `frames` is `[{ key, w, h, grows, measured }]`.
 */
export function repackLayout({ frames, current, size, auto, padding = 40 }) {
  if (!auto) return null;
  const next = packFrames(
    (frames || []).map((f) => ({ key: f.key, w: f.w, h: f.h, grows: Boolean(f.grows && !f.measured) })),
    size,
    padding,
  );
  return samePlaces(current, next) ? null : next;
}

/** Whether every frame in `next` is already where `current` has it. */
export function samePlaces(current, next) {
  return Object.entries(next || {}).every(([key, at]) => {
    const was = current?.[key];
    return was && Math.abs(was.x - at.x) < 1 && Math.abs(was.y - at.y) < 1;
  });
}

/** A position that is safe to draw, or null. */
function position(raw) {
  if (!raw || !finite(raw.x) || !finite(raw.y)) return null;
  if (Math.abs(raw.x) > FAR || Math.abs(raw.y) > FAR) return null;
  return { x: raw.x, y: raw.y };
}

function viewOf(raw) {
  if (!raw || !finite(raw.x) || !finite(raw.y) || !finite(raw.z)) return null;
  if (raw.z < ZOOM_MIN || raw.z > ZOOM_MAX) return null;
  if (Math.abs(raw.x) > FAR || Math.abs(raw.y) > FAR) return null;
  return { x: raw.x, y: raw.y, z: raw.z };
}

/**
 * Places handed down: a frame that `succeeds` another (a report that was
 * being written, now stored) takes that frame's place when it has none of
 * its own, so it lands where the person watched it form. Returns the new
 * positions, or null when nothing was handed down.
 */
export function inheritPlaces(positions, frames) {
  let next = null;
  for (const frame of frames) {
    if (frame.succeeds && !positions[frame.key] && positions[frame.succeeds]) {
      next = next || { ...positions };
      next[frame.key] = positions[frame.succeeds];
    }
  }
  return next;
}

/** An empty layout: every frame placed automatically, the view fitted. */
export function emptyLayout() {
  return { frames: {}, view: null };
}

/**
 * Whatever was stored, as a layout to draw, or null when it is missing, from
 * another version or not a layout at all. A frame entry that is broken is
 * dropped on its own: that one frame is placed again, the rest stay put.
 */
export function parseLayout(raw) {
  let data = raw;
  if (typeof raw === "string") {
    try {
      data = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!data || typeof data !== "object" || data.v !== LAYOUT_VERSION) return null;
  const frames = {};
  if (data.frames && typeof data.frames === "object" && !Array.isArray(data.frames)) {
    for (const [key, value] of Object.entries(data.frames)) {
      const at = position(value);
      if (key && at) frames[key] = at;
    }
  }
  return { frames, view: viewOf(data.view), at: finite(data.at) && data.at > 0 ? data.at : 0 };
}

/**
 * The arrangement kept on the conversation (GET .../layout: frames and when
 * they were arranged, no view), as a layout, or null when there is none.
 */
export function parseRemoteLayout(raw) {
  if (!raw || typeof raw !== "object") return null;
  const layout = parseLayout({ ...raw, v: LAYOUT_VERSION, view: null });
  return layout && Object.keys(layout.frames).length ? layout : null;
}

/** Whether the conversation's arrangement should replace this browser's:
 *  only when it was arranged later (on another device, most often). */
export function remoteIsNewer(localAt, remote) {
  return Boolean(remote && remote.at > (localAt || 0));
}

export function serializeLayout(layout, now = Date.now()) {
  const frames = {};
  for (const [key, at] of Object.entries(layout?.frames || {})) {
    const p = position(at);
    if (p) frames[key] = { x: Math.round(p.x), y: Math.round(p.y) };
  }
  const view = viewOf(layout?.view);
  return JSON.stringify({
    v: LAYOUT_VERSION,
    frames,
    view: view ? { x: Math.round(view.x), y: Math.round(view.y), z: Math.round(view.z * 1000) / 1000 } : null,
    at: now,
  });
}

function storage() {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function readLayout(conversationId) {
  const store = storage();
  if (!store || !conversationId) return null;
  try {
    return parseLayout(store.getItem(KEY_PREFIX + conversationId));
  } catch {
    return null;
  }
}

export function writeLayout(conversationId, layout) {
  const store = storage();
  if (!store || !conversationId) return;
  try {
    store.setItem(KEY_PREFIX + conversationId, serializeLayout(layout));
    prune(store);
  } catch {
    // Storage full or switched off: the desk still works, it just forgets.
  }
}

/** Drop the least recently arranged layouts past the cap. */
function prune(store) {
  const keys = [];
  for (let i = 0; i < store.length; i += 1) {
    const key = store.key(i);
    if (key?.startsWith(KEY_PREFIX)) keys.push(key);
  }
  if (keys.length <= MAX_SAVED) return;
  const savedAt = (key) => {
    try {
      return JSON.parse(store.getItem(key))?.at || 0;
    } catch {
      return 0;
    }
  };
  keys
    .map((key) => ({ key, at: savedAt(key) }))
    .sort((a, b) => a.at - b.at)
    .slice(0, keys.length - MAX_SAVED)
    .forEach(({ key }) => store.removeItem(key));
}
