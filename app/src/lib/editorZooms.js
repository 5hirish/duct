/**
 * Zooms suggested from the clicks Duct's recorder saves (issue #701), as the
 * page shows, decides and renders them.
 *
 * Pure: no shell, no network, no React. The helper does the suggesting
 * (`probe` answers a take's `clicks` and `zooms`, from `engine/lib/zooms.mjs`),
 * so the same clicks always give the same suggestions. The page keeps only the
 * person's decisions, in the cut list as `zooms`: `[{ start, end, click, x, y,
 * path?, depth, kept }]`. A suggestion with no decision yet is drawn dashed.
 * The kept ones go to `render` as the plan's `zooms`, through `zoomPlan`,
 * which `__tests__/editorZooms.test.js` holds to the engine's.
 *
 * Times are seconds in the recording; places are the recording's pixels.
 */

/** The depths a person can pick, the middle one first: `ZOOM_DEPTHS` in the engine and `service/editor.py`. */
export const ZOOM_DEPTHS = Object.freeze([1.25, 1.5, 2]);
export const ZOOM_DEPTH = 1.5;
// How long a zoom takes to ease in and out: the render's own (`ramp` in engine/lib/timeline.mjs).
export const ZOOM_RAMP = 0.5;
// Two zooms are the same one when their first clicks are this close: the helper rounds to the millisecond.
const SAME_CLICK = 0.01;

const round = (n) => Number(n.toFixed(3));
const sameZoom = (a, b) => Math.abs(a.click - b.click) < SAME_CLICK;

/** How a zoom stands: suggested and not decided yet, kept, or skipped. */
export const ZoomState = Object.freeze({ SUGGESTED: "suggested", KEPT: "kept", SKIPPED: "skipped" });

export function zoomState(zoom) {
  if (zoom.kept === true) return ZoomState.KEPT;
  if (zoom.kept === false) return ZoomState.SKIPPED;
  return ZoomState.SUGGESTED;
}

/**
 * Every zoom to show, in order: each suggestion with the person's decision on
 * it, plus any decision whose suggestion is gone (a newer helper suggests a
 * little differently; what was kept stays kept).
 */
export function zoomRows(suggested, cut) {
  const decided = cut?.zooms || [];
  const rows = (suggested || []).map((s) => {
    const d = decided.find((z) => sameZoom(z, s));
    return d ? { ...s, depth: d.depth, kept: d.kept } : { ...s, depth: ZOOM_DEPTH, kept: null };
  });
  for (const d of decided) if (!rows.some((r) => sameZoom(r, d))) rows.push({ ...d });
  return rows.sort((a, b) => a.start - b.start);
}

/** The counts the tab and its card say. */
export function zoomCounts(rows) {
  const counts = { all: rows.length, kept: 0, skipped: 0, suggested: 0 };
  for (const r of rows) counts[zoomState(r)] += 1;
  return counts;
}

function stored({ start, end, click, x, y, path, depth, kept }) {
  return { start, end, click, x, y, ...(path ? { path } : {}), depth, kept };
}

/** The list with one zoom kept or skipped, at a depth. Every edit returns a new list. */
export function decideZoom(cut, zoom, { kept = zoom.kept ?? null, depth = zoom.depth ?? ZOOM_DEPTH } = {}) {
  const others = (cut.zooms || []).filter((z) => !sameZoom(z, zoom));
  const zooms = kept === null ? others : [...others, stored({ ...zoom, kept, depth })];
  return { ...cut, zooms: zooms.sort((a, b) => a.start - b.start) };
}

/** The list with every zoom on screen kept, each at the depth it shows. */
export function keepAllZooms(cut, rows) {
  return { ...cut, zooms: rows.map((r) => stored({ ...r, kept: true, depth: r.depth ?? ZOOM_DEPTH })) };
}

/** One kept zoom as the render plan's `zooms` entry. The engine's `zoomPlan`, line for line. */
export function zoomPlan(zoom, { source, width, height, depth = ZOOM_DEPTH }) {
  const w = Math.round(width / depth);
  const h = Math.round(height / depth);
  const x = Math.min(Math.max(0, Math.round(zoom.x - w / 2)), width - w);
  const y = Math.min(Math.max(0, Math.round(zoom.y - h / 2)), height - h);
  return {
    at: { source, t: zoom.click },
    lead: round(zoom.click - zoom.start),
    dur: round(zoom.end - zoom.start),
    rect: [x, y, w, h],
    max: depth,
    ...(zoom.path ? { path: zoom.path } : {}),
  };
}

/** The plan's `zooms` for a cut list that was applied: its kept ones, or none for a video without a picture size. */
export function planZooms(cut, { source, width, height }) {
  if (!(width > 0 && height > 0)) return [];
  return (cut?.zooms || []).filter((z) => z.kept).map((z) => zoomPlan(z, { source, width, height, depth: z.depth }));
}

const ease = (u) => {
  const v = Math.max(0, Math.min(1, u));
  return v * v * (3 - 2 * v);
};

/** Where a zoom looks `t` seconds after it starts: along its path, or where it began. */
function focusAt(zoom, t) {
  const keys = zoom.path?.length ? zoom.path : [[0, zoom.x, zoom.y]];
  if (t <= keys[0][0]) return [keys[0][1], keys[0][2]];
  for (let i = 1; i < keys.length; i++) {
    const [t1, x1, y1] = keys[i];
    if (t < t1) {
      const [t0, x0, y0] = keys[i - 1];
      const u = t1 > t0 ? (t - t0) / (t1 - t0) : 1;
      return [x0 + (x1 - x0) * u, y0 + (y1 - y0) * u];
    }
  }
  const last = keys.at(-1);
  return [last[1], last[2]];
}

/**
 * How the picture is framed at moment `t` of the recording, for the player:
 * `{ scale, left, top }`, the share of the picture cut off at the left and the
 * top. The same ease as the render (a smoothstep in and out over half a
 * second), so what plays here is what the file will show. Null outside every zoom.
 */
export function framingAt(zooms, t, { width, height }) {
  for (const z of zooms) {
    if (t < z.start || t > z.end) continue;
    const ramp = Math.min(ZOOM_RAMP, (z.end - z.start) / 2);
    const e = ease((t - z.start) / ramp) * ease((z.end - t) / ramp);
    const scale = 1 + ((z.depth ?? ZOOM_DEPTH) - 1) * e;
    if (scale <= 1.001) return null;
    const [fx, fy] = focusAt(z, t - z.start);
    const view = 1 / scale;
    const left = Math.min(Math.max(0, fx / width - view / 2), 1 - view);
    const top = Math.min(Math.max(0, fy / height - view / 2), 1 - view);
    return { scale, left, top };
  }
  return null;
}
