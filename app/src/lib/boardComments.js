/**
 * A comment on the board itself: on an empty spot, on a whole frame, or on
 * several frames taken together ("combine these two").
 *
 * It is a comment pin like any other (lib/pins.js): the same thread, the same
 * message, the same resolve. What differs is the address. A pin on a part of
 * a report names the report and the block; this one carries `board`: where on
 * the desk it is, the frames it is on, and the nearest frames around it, by
 * the ids the agent's `<board>` map uses (backend/agents/core/pins.py).
 *
 * Positions are world pixels (lib/canvasLayout.js). Where frames sit is this
 * browser's, so a comment on a frame also keeps its offset from that frame
 * and follows it when the frame is moved, or arranged anew elsewhere.
 *
 * Pure, so what the agent is told is tested without a browser.
 */

/** The most frames one comment names, and the most named around it. The
 *  backend refuses more (BoardSpot). */
export const MAX_FRAMES = 12;
export const MAX_AROUND = 4;
// Further than this, a frame is elsewhere on the board and not beside the spot.
const AROUND_PX = 1600;

/** Which side of `spot` the rect `r` is on, and the gap between them. */
function sideOf(spot, r) {
  const dx = r.x > spot.x + spot.w ? r.x - (spot.x + spot.w) : r.x + r.w < spot.x ? r.x + r.w - spot.x : 0;
  const dy = r.y > spot.y + spot.h ? r.y - (spot.y + spot.h) : r.y + r.h < spot.y ? r.y + r.h - spot.y : 0;
  const gap = Math.round(Math.hypot(dx, dy));
  const side = Math.abs(dx) >= Math.abs(dy) ? (dx < 0 ? "left" : "right") : dy < 0 ? "above" : "below";
  return { side, gap };
}

/** The frames nearest `spot`, nearest first. `placed` is `[{ key, kind,
 *  title, rect }]`; `except` the keys the comment is already on. */
export function framesAround(placed, spot, except = []) {
  return (placed || [])
    .filter((f) => !except.includes(f.key))
    .map((f) => ({ id: f.key, kind: f.kind, title: f.title, ...sideOf(spot, f.rect) }))
    .filter((f) => f.gap <= AROUND_PX)
    .sort((a, b) => a.gap - b.gap)
    .slice(0, MAX_AROUND);
}

/** The box around the frames a comment is on: what "around it" is measured
 *  from, rather than the spot inside one of them that was clicked. */
function spanOf(spot, on) {
  if (!on.length) return spot;
  const x = Math.min(...on.map((f) => f.rect.x));
  const y = Math.min(...on.map((f) => f.rect.y));
  return {
    x,
    y,
    w: Math.max(...on.map((f) => f.rect.x + f.rect.w)) - x,
    h: Math.max(...on.map((f) => f.rect.y + f.rect.h)) - y,
  };
}

/** The address of a comment at `spot` (`{ x, y, w, h }`) on the frames `keys`. */
export function boardAddress({ spot, keys = [], placed }) {
  const on = keys.slice(0, MAX_FRAMES).map((key) => placed.find((f) => f.key === key)).filter(Boolean);
  const at = { x: Math.round(spot.x), y: Math.round(spot.y), w: Math.round(spot.w || 0), h: Math.round(spot.h || 0) };
  const first = on[0];
  return {
    ...at,
    ...(first ? { dx: at.x - Math.round(first.rect.x), dy: at.y - Math.round(first.rect.y) } : {}),
    frames: on.map((f) => ({ id: f.key, kind: f.kind, title: f.title })),
    around: framesAround(placed, spanOf(at, on), on.map((f) => f.key)),
  };
}

/** Where a comment is drawn now: beside the first frame it is on, wherever
 *  that has been moved to, else the spot it was left at. */
export function boardSpot(board, positions) {
  const home = board.frames?.length ? positions?.[board.frames[0].id] : null;
  if (home && Number.isFinite(board.dx)) return { x: home.x + board.dx, y: home.y + board.dy, w: board.w || 0, h: board.h || 0 };
  return { x: board.x, y: board.y, w: board.w || 0, h: board.h || 0 };
}

/** What a press on the board means for the comment being written.
 *
 *  `hit` is `{ keys, part, spot }`: the frames under it, the part of a report
 *  if it landed on one, and where. With no draft it starts one. With one, a
 *  frame not yet in it joins it, a second press on its only frame moves it
 *  there, and the empty desk moves it only while nothing is typed, so words
 *  never lose what they were about to a stray click. */
export function aim(draft, hit, { typed = false } = {}) {
  const fresh = { spot: hit.spot, keys: hit.keys.slice(0, MAX_FRAMES), part: hit.keys.length === 1 ? hit.part || null : null };
  if (!draft) return fresh;
  if (hit.keys.length === 0) return typed ? draft : { ...draft, ...fresh };
  if (draft.keys.length === 0) return { ...draft, ...fresh };
  const added = hit.keys.filter((key) => !draft.keys.includes(key));
  if (added.length === 0) return draft.keys.length === 1 ? { ...draft, ...fresh } : draft;
  return { ...draft, keys: [...draft.keys, ...added].slice(0, MAX_FRAMES), part: null };
}

/** The draft without one of its frames. */
export function dropFrame(draft, key) {
  return { ...draft, keys: draft.keys.filter((k) => k !== key), part: null };
}
