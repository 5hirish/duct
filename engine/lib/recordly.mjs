// Recordly projects → edit engine zooms, reproducing Recordly's own auto-zoom so an episode cut by this
// engine moves like a Recordly export.
//
// Read from Recordly's editor bundle (v1, app.asar), so the numbers are its, not guesses:
// - depth → scale: { 1: 1.25, 2: 1.5, 3: 1.8, 4: 2.2, 5: 3.5, 6: 5 }.
// - timing (px()): a region [startMs, endMs] eases in over zoomInDurationMs starting
//   startMs + 1000 - 1522.575 + 200, holds, and eases out over zoomOutDurationMs from endMs - 500 + 200.
// - connectZooms: regions less than 1350 ms apart stay zoomed and pan from one to the next.
// - cursor follow (auto mode): the camera keeps its focus until the cursor leaves an inner box (a quarter
//   of the visible area in from each edge, snapToEdgesRatio 0.25), then re-centres on the cursor; it is
//   frozen while zooming out. Recordly smooths that move with a spring; we do the same.
import { readFileSync } from "node:fs";

export const DEPTH_SCALE = { 1: 1.25, 2: 1.5, 3: 1.8, 4: 2.2, 5: 3.5, 6: 5 };
const DEFAULT_IN_MS = 1522.575;
const LEAD_MS = 200;
const CONNECT_GAP_MS = 1350;
const SNAP = 0.25;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Cursor position (fractions) at time t (ms), linearly interpolated. Pure. */
function cursorAt(samples, t) {
  let lo = 0;
  let hi = samples.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].timeMs <= t) lo = mid;
    else hi = mid;
  }
  const a = samples[lo];
  const b = samples[hi];
  const u = b.timeMs > a.timeMs ? clamp((t - a.timeMs) / (b.timeMs - a.timeMs), 0, 1) : 0;
  return { cx: a.cx + (b.cx - a.cx) * u, cy: a.cy + (b.cy - a.cy) * u };
}

/**
 * Zooms for one recording: [{ at: { source, t }, dur, rect, ramp, max, path }] in source seconds and pixels.
 * Pure apart from reading nothing; pass the parsed project editor and cursor samples.
 */
export function recordlyZooms(editor, samples, { source, width, height, stepMs = 100, follow = true, stiffness = 120 } = {}) {
  const regions = [...(editor.zoomRegions ?? [])].sort((a, b) => a.startMs - b.startMs);
  const inMs = editor.zoomInDurationMs ?? DEFAULT_IN_MS;
  const outMs = editor.zoomOutDurationMs ?? 1015.05;
  const groups = [];
  for (const r of regions) {
    const g = groups.at(-1);
    if (g && editor.connectZooms !== false && r.startMs - g.at(-1).endMs <= CONNECT_GAP_MS && r.depth === g[0].depth) g.push(r);
    else groups.push([r]);
  }
  return groups.map((g) => {
    const scale = DEPTH_SCALE[g[0].depth] ?? 1.5;
    const half = 1 / (2 * scale);
    const margin = 2 * half * SNAP;
    const start = g[0].startMs + 1000 - DEFAULT_IN_MS + LEAD_MS; // Recordly anchors the ramp on its default length
    const fullAt = start + inMs;
    const outAt = g.at(-1).endMs - 500 + LEAD_MS;
    const end = Math.max(fullAt + 100, outAt) + outMs;
    const bounds = (f) => ({ cx: clamp(f.cx, half, 1 - half), cy: clamp(f.cy, half, 1 - half) });
    // Simulate the camera: dead-zone follow + critically damped spring, sampled every stepMs.
    let focus = bounds(g[0].focus);
    let target = { ...focus };
    let v = { cx: 0, cy: 0 };
    const path = [];
    const k = stiffness;
    const c = 2 * Math.sqrt(k);
    for (let t = start; t <= end + 1; t += stepMs / 4) {
      // Regions in a connected group: pan to the next region's focus when its turn comes.
      const region = g.findLast((r) => r.startMs <= t + 500) ?? g[0];
      if (t < outAt && follow && samples.length) {
        const cur = cursorAt(samples, t);
        if (cur.cx < focus.cx - half + margin || cur.cx > focus.cx + half - margin) target.cx = cur.cx;
        if (cur.cy < focus.cy - half + margin || cur.cy > focus.cy + half - margin) target.cy = cur.cy;
      }
      if (region !== g[0] && region.focus && t < region.startMs + 600 && t >= region.startMs - 500) target = { ...region.focus };
      target = bounds(target);
      if (t < outAt) {
        const dt = stepMs / 4000;
        v = { cx: v.cx + (k * (target.cx - focus.cx) - c * v.cx) * dt, cy: v.cy + (k * (target.cy - focus.cy) - c * v.cy) * dt };
        focus = { cx: focus.cx + v.cx * dt, cy: focus.cy + v.cy * dt };
      }
      if (Math.round(t - start) % stepMs === 0) path.push([+((t - start) / 1000).toFixed(3), Math.round(focus.cx * width), Math.round(focus.cy * height)]);
    }
    // Drop keyframes that do not move the camera (shorter ffmpeg expressions).
    const slim = path.filter((p, i) => i === 0 || i === path.length - 1 || Math.abs(p[1] - path[i - 1][1]) + Math.abs(p[2] - path[i - 1][2]) > 2);
    const w = width / scale;
    const h = height / scale;
    const f0 = bounds(g[0].focus);
    // Anchor on the first click (the region's middle) so the zoom survives a cut just before it.
    const click = g[0].startMs + (g[0].endMs - g[0].startMs) / 2;
    return {
      at: { source, t: +(click / 1000).toFixed(3) },
      lead: +((click - start) / 1000).toFixed(3),
      dur: +((end - start) / 1000).toFixed(3),
      rect: [Math.round(f0.cx * width - w / 2), Math.round(f0.cy * height - h / 2), Math.round(w), Math.round(h)],
      ramp: +(Math.min(inMs, outMs) / 1000).toFixed(3),
      max: scale,
      path: slim,
      note: `recordly ${g.map((r) => r.id).join("+")}`,
    };
  });
}

/** Read a .recordly project and its cursor telemetry and return the zooms. */
export function loadRecordlyZooms(projectPath, { source, width, height, cursorPath = null, ...opts }) {
  const project = JSON.parse(readFileSync(projectPath, "utf8"));
  const telemetry = cursorPath ?? `${project.videoPath}.cursor.json`;
  let samples = [];
  try {
    samples = JSON.parse(readFileSync(telemetry, "utf8")).samples ?? [];
  } catch {
    samples = [];
  }
  return recordlyZooms(project.editor, samples, { source, width, height, ...opts });
}
