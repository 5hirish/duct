// Frame management for OBS episodes: where the screen recording and the talking head sit, what shape
// the camera is, whether its background is removed, and how all of that animates between beats.
//
// Both layers have named STATES, and `layout` keys switch states at an anchor (a word, a source time or
// an output time), easing over `ease` seconds. Everything a state describes (position, size, corner
// radius, opacity, framing zoom/focus, border width) interpolates, so a bubble can grow into a side
// panel, morph from a circle into a rounded rectangle, slide, fade or go full frame.
//
//   "background": { "color": "#0D1B2A" } | { "image": "path.png" } | { "video": "path.mp4" },
//   "screen": {
//     "states": { "full": {}, "inset": { "rect": [96, 140, 1280, 800], "radius": 24, "shadow": true },
//                 "hidden": { "hidden": true } },
//     "initial": "full"
//   },
//   "camera": {
//     "source": "obs", "crop": [1280, 720, 2560, 440],          // where the webcam sits in the OBS canvas
//                                  // no "source": each piece uses its source's own camera file (crop optional)
//     "mirror": true,                                             // flip horizontally (a webcam's selfie view)
//     "filter": "eq=gamma=1.15",                                  // ffmpeg chain on the camera picture (light, colour)
//     "matte": { "backend": "mediapipe" },                        // only needed by states with removeBg
//     "states": {
//       "bubble": { "rect": [1600, 760, 260, 260], "shape": "circle", "border": { "width": 6, "color": "#FFBA08" } },
//       "big":    { "rect": [1240, 240, 600, 600], "shape": "circle", "zoom": 1.2, "focus": [0.5, 0.42] },
//       "side":   { "rect": [1400, 140, 440, 800], "shape": "rounded", "radius": 28, "shadow": true },
//       "full":   { "rect": [0, 0, 1920, 1080], "shape": "rect" },
//       "cutout": { "rect": [1180, 160, 700, 920], "removeBg": true },
//       "hidden": { "hidden": true }
//     },
//     "initial": "bubble"
//   },
//   "layout": [
//     { "at": { "source": "obs", "word": 120 }, "camera": "big", "ease": 0.5 },
//     { "at": { "sec": 95 }, "screen": "inset", "camera": "side", "ease": 0.6 },
//     { "at": { "sec": 140 }, "screen": "hidden", "camera": "full", "ease": 0 }
//   ]
//
// Shapes: "circle" (radius = half the short side), "rounded" (`radius`, default 24), "rect" (radius 0).
// `shadow` is true, or a number where the picture is not 1440 lines tall: the shadow was drawn for that
// height, and 0.75 is the same shadow on a 1080-line picture.
// `zoom` (>= 1) tightens the framing; `focus` is the point of the camera picture, as fractions, that the
// frame centres on. Hidden states fade the layer out in place. Keys should be at least `ease` apart; a key
// that lands inside another's transition starts from that transition's target.
//
// Rendering: steady stretches use precomputed masks (cheap, VideoToolbox-friendly); only transitions
// evaluate per-pixel expressions. Edges are anti-aliased from a signed distance function.

const NAVY = "#0D1B2A";
const s = (x) => Number(Number(x).toFixed(6));

/** Normalise a state description to plain numbers. Pure. */
export function normalizeState(st = {}, canvas) {
  const [W, H] = canvas;
  const [x, y, w, h] = st.rect ?? [0, 0, W, H];
  const shape = st.shape ?? (st.radius ? "rounded" : "rect");
  const r = shape === "circle" ? Math.min(w, h) / 2 : shape === "rounded" ? (st.radius ?? 24) : (st.radius ?? 0);
  return {
    hidden: Boolean(st.hidden),
    x,
    y,
    w,
    h,
    r: Math.min(r, Math.min(w, h) / 2),
    // A cutout (removeBg) has no box to frame or shadow: borders and shadows would outline nothing.
    bw: st.removeBg ? 0 : (st.border?.width ?? 0),
    bc: st.border?.color ?? "#FFFFFF",
    shadow: Boolean(st.shadow) && !st.removeBg,
    ss: typeof st.shadow === "number" ? st.shadow : 1,
    zoom: Math.max(1, st.zoom ?? 1),
    fx: st.focus?.[0] ?? 0.5,
    fy: st.focus?.[1] ?? 0.5,
    removeBg: Boolean(st.removeBg),
  };
}

/** The layout section of an edit, normalised. `webcam` (single static picture-in-picture) still works. */
export function normalizeLayout(edit, canvas) {
  let camera = edit.camera ?? null;
  if (!camera && edit.webcam) {
    const wc = edit.webcam;
    camera = { source: wc.source, crop: wc.crop, states: { pip: { rect: wc.rect, shape: wc.shape ?? "rect" } }, initial: "pip" };
  }
  const screenStates = { full: {}, hidden: { hidden: true }, ...(edit.screen?.states ?? {}) };
  const out = {
    background: edit.background ?? { color: NAVY },
    screen: {
      states: Object.fromEntries(Object.entries(screenStates).map(([k, v]) => [k, normalizeState(v, canvas)])),
      initial: edit.screen?.initial ?? "full",
    },
    camera: null,
  };
  if (camera) {
    const states = { hidden: { hidden: true }, ...camera.states };
    out.camera = {
      source: camera.source ?? null,
      crop: camera.crop ?? null,
      mirror: Boolean(camera.mirror),
      filter: camera.filter ?? null,
      matte: camera.matte ?? null,
      states: Object.fromEntries(Object.entries(states).map(([k, v]) => [k, normalizeState(v, canvas)])),
      initial: camera.initial ?? Object.keys(camera.states)[0],
    };
  }
  for (const layer of ["screen", "camera"]) {
    const l = out[layer];
    if (l && !l.states[l.initial]) throw new Error(`${layer}.initial "${l.initial}" is not one of its states`);
  }
  return out;
}

/**
 * Steady and transition segments of one layer over [0, total) output seconds. Pure.
 * keys: [{ start, ease, camera?, screen? }] with start in output seconds.
 */
export function layerSegments(layer, keys, total, name) {
  if (!layer) return [];
  const own = keys.filter((k) => k[name]).sort((a, b) => a.start - b.start);
  for (const k of own) if (!layer.states[k[name]]) throw new Error(`layout: ${name} state "${k[name]}" is not defined`);
  const segs = [];
  let t = 0;
  let current = layer.initial;
  for (const k of own) {
    const start = Math.max(t, Math.min(k.start, total));
    if (start > t) segs.push({ t0: t, t1: start, state: current });
    const end = Math.min(total, start + (k.ease ?? 0));
    if (end > start && k[name] !== current) segs.push({ t0: start, t1: end, from: current, to: k[name], kStart: start, ease: k.ease });
    t = Math.max(start, end);
    current = k[name];
  }
  if (t < total) segs.push({ t0: t, t1: total, state: current });
  return segs;
}

/**
 * A layer's segments with it hidden through `off` (`[[from, to]]` in output seconds, in order, none
 * overlapping): what a take's camera is where it was switched off while recording. Whatever state or
 * transition the layer was in gives way for the stretch and is picked up after it, a transition where
 * it would have been by then. No fade: the camera was not there. Pure.
 */
export function hiddenDuring(segs, off) {
  if (!off?.length) return segs;
  const out = [];
  for (const sg of segs) {
    let t = sg.t0;
    for (const [from, to] of off) {
      const [a, b] = [Math.max(from, t), Math.min(to, sg.t1)];
      if (b <= a) continue;
      if (a > t) out.push({ ...sg, t0: t, t1: a });
      out.push({ t0: a, t1: b, state: "hidden" });
      t = b;
    }
    if (t < sg.t1) out.push({ ...sg, t0: t });
  }
  // Two hidden stretches that meet, across two of the layer's own segments, are one.
  return out.reduce((kept, sg) => {
    const last = kept[kept.length - 1];
    if (last?.state === "hidden" && sg.state === "hidden" && Math.abs(last.t1 - sg.t0) < 1e-9) last.t1 = sg.t1;
    else kept.push({ ...sg });
    return kept;
  }, []);
}

/** Output frames at which any layer changes segment; pieces are split there. Pure. */
export function layoutBoundaries(segmentsByLayer, fps) {
  const frames = new Set();
  for (const segs of segmentsByLayer) for (const sg of segs) frames.add(Math.round(sg.t0 * fps));
  frames.delete(0);
  return [...frames].sort((a, b) => a - b);
}

export function segmentAt(segs, tSec) {
  return segs.find((sg) => tSec >= sg.t0 - 1e-9 && tSec < sg.t1 - 1e-9) ?? segs[segs.length - 1];
}

// ---------- expressions ----------

/** Eased progress 0..1 of a transition, in piece-local time `tv` (t in most filters, T in geq). */
function progress(sg, pieceStartSec, tv) {
  const lin = `clip((${tv}+${s(pieceStartSec - sg.kStart)})/${s(sg.ease)},0,1)`;
  return `(${lin}*${lin}*(3-2*${lin}))`;
}

/** Endpoint states for a transition; a hidden end takes the other end's geometry at zero opacity. */
export function transitionEnds(layer, sg) {
  let a = { ...layer.states[sg.from], o: 1 };
  let b = { ...layer.states[sg.to], o: 1 };
  if (a.hidden) a = { ...b, o: 0, removeBg: b.removeBg };
  if (b.hidden) b = { ...a, o: 0, removeBg: a.removeBg };
  return [a, b];
}

export const lerpExpr = (a, b, p) => (a === b ? `${s(a)}` : `(${s(a)}+${s(b - a)}*${p})`);

/**
 * Signed-distance rounded rectangle, anti-aliased: 1 inside, 0 outside, a one-pixel ramp at the edge.
 * cx, cy, w, h, r are expressions; X and Y are the pixel coordinates (geq).
 */
export function roundedRectAlpha(cx, cy, w, h, r, f = 1) {
  // f > 1: the mask is evaluated at 1/f resolution (X, Y are mask pixels) and scaled up; the edge ramp is
  // widened to f output pixels so the upscaled edge stays smooth.
  const X = f === 1 ? "(X+0.5)" : `((X+0.5)*${f})`;
  const Y = f === 1 ? "(Y+0.5)" : `((Y+0.5)*${f})`;
  const ax = `(abs(${X}-(${cx}))-((${w})/2-(${r})))`;
  const ay = `(abs(${Y}-(${cy}))-((${h})/2-(${r})))`;
  const dist = `(hypot(max(${ax},0),max(${ay},0))+min(max(${ax},${ay}),0)-(${r}))`;
  return f === 1 ? `clip(0.5-${dist},0,1)` : `clip(0.5-${dist}/${f},0,1)`;
}

/** Soft drop shadow alpha (0..maxAlpha) under a rounded rect, offset down by `dy`. */
export function shadowAlpha(cx, cy, w, h, r, blur = 24, dy = 14, maxAlpha = 0.45, f = 1) {
  const X = f === 1 ? "(X+0.5)" : `((X+0.5)*${f})`;
  const Y = f === 1 ? "(Y+0.5)" : `((Y+0.5)*${f})`;
  const ax = `(abs(${X}-(${cx}))-((${w})/2-(${r})))`;
  const ay = `(abs(${Y}-(${cy})-${dy})-((${h})/2-(${r})))`;
  const dist = `(hypot(max(${ax},0),max(${ay},0))+min(max(${ax},${ay}),0)-(${r}))`;
  return `${maxAlpha}*clip(0.5-${dist}/${blur},0,1)`;
}

export const SHADOW = { blur: 24, dy: 14, pad: 64 };

/** A state's own shadow: `SHADOW` at the size the state asks for (`ss`, 1 unless its `shadow` is a number). Pure. */
export function shadowOf(st) {
  const k = st.ss ?? 1;
  return k === 1 ? SHADOW : { blur: s(SHADOW.blur * k), dy: s(SHADOW.dy * k), pad: Math.round(SHADOW.pad * k) };
}

/** Cover scale of a camera/screen picture into a w x h frame at a given zoom. */
export function coverScale(srcW, srcH, w, h, zoom = 1) {
  return zoom * Math.max(w / srcW, h / srcH);
}

/** Static placement of a picture (srcW x srcH) into a state's rect: scale size and crop offset. Pure. */
export function staticPlacement(srcW, srcH, st) {
  const k = coverScale(srcW, srcH, st.w, st.h, st.zoom);
  const sw = Math.max(st.w, Math.round((srcW * k) / 2) * 2);
  const sh = Math.max(st.h, Math.round((srcH * k) / 2) * 2);
  const cx = Math.min(Math.max(st.fx * sw, st.w / 2), sw - st.w / 2);
  const cy = Math.min(Math.max(st.fy * sh, st.h / 2), sh - st.h / 2);
  return { sw, sh, cropX: Math.round(cx - st.w / 2), cropY: Math.round(cy - st.h / 2) };
}

/**
 * Filter chain that turns a picture stream (srcW x srcH, alpha optional) into a layer and overlays it on
 * `[base]`, for a TRANSITION segment. Returns { chains, out }. Everything moves per frame.
 *
 * Expressions use ffmpeg's registers: st(0, progress) once, then ld(0) everywhere, so the easing curve
 * is not repeated dozens of times (long graphs overflow the command line otherwise).
 */
export function dynamicLayer({ label, base, out, srcW, srcH, a, b, p, pg, useMatte, rate = "30" }) {
  const L = (k) => lerpExpr(a[k], b[k], "ld(0)");
  const withP = (pe, body) => `st(0,${pe});${body}`;
  const dims = `st(1,${L("w")});st(2,${L("h")})`;
  const scaleK = `(${L("zoom")}*max(ld(1)/${srcW},ld(2)/${srcH}))`;
  const SW = withP(p, `${dims};max(trunc(${srcW}*${scaleK}/2)*2,trunc(ld(1)/2)*2+2)`);
  const SH = withP(p, `${dims};max(trunc(${srcH}*${scaleK}/2)*2,trunc(ld(2)/2)*2+2)`);
  // geq keeps its first frame's size, so the moving picture is first placed on a FIXED canvas (the largest
  // rect of the transition) with the rect's centre at the canvas centre; the shape is cut there with a
  // single-channel mask computed at half resolution (all four planes at full size cost ~2 s a frame).
  const cw = Math.ceil(Math.max(a.w, b.w) / 4) * 4 + 4;
  const ch = Math.ceil(Math.max(a.h, b.h) / 4) * 4 + 4;
  const cxIn = `clip(${L("fx")}*w,ld(1)/2,w-ld(1)/2)`; // rect centre inside the scaled picture (overlay: w, h = picture)
  const cyIn = `clip(${L("fy")}*h,ld(2)/2,h-ld(2)/2)`;
  const chains = [];
  chains.push(`[${label}]scale=w='${SW}':h='${SH}':eval=frame:flags=bicubic,format=yuva444p[${label}s]`);
  chains.push(`color=c=black@0:s=${cw}x${ch}:r=${rate},format=yuva444p[${label}cv]`);
  chains.push(
    `[${label}cv][${label}s]overlay=x='${withP(p, `${dims};${cw / 2}-${cxIn}`)}':y='${withP(p, `${dims};${ch / 2}-${cyIn}`)}':eval=frame:format=yuv444:shortest=1[${label}c]`,
  );
  const mask = maskSource({
    label: `${label}m`, w: cw, h: ch, f: 2, rate,
    expr: (f) => `st(0,${pg});st(6,${L("o")});255*ld(6)*${roundedRectAlpha(`${cw / 2}`, `${ch / 2}`, L("w"), L("h"), L("r"), f)}`,
  });
  chains.push(...mask.chains);
  if (useMatte) {
    // Mix the matte in by how far the transition is towards a removeBg state: alpha = mask * (matte*M + 255*(1-M)).
    const M = lerpExpr(a.removeBg ? 1 : 0, b.removeBg ? 1 : 0, `(${pg})`);
    chains.push(`[${label}c]split=2[${label}c1][${label}c2]`);
    chains.push(`[${label}c2]alphaextract[${label}pa]`);
    chains.push(`[${label}pa][${mask.out}]blend=all_expr='B*(A*${M}+255*(1-${M}))/255'[${label}al]`);
    chains.push(`[${label}c1][${label}al]alphamerge[${label}d]`);
  } else {
    chains.push(`[${label}c][${mask.out}]alphamerge[${label}d]`);
  }
  const deco = decorations({ label, base, a, b, p, pg, rate });
  chains.push(...deco.chains);
  const ox = withP(p, `${L("x")}+${L("w")}/2-${cw / 2}`);
  const oy = withP(p, `${L("y")}+${L("h")}/2-${ch / 2}`);
  chains.push(`[${deco.out}][${label}d]overlay=x='${ox}':y='${oy}':eval=frame:format=auto[${out}]`);
  return { chains, out };
}

/** A per-frame greyscale mask, evaluated at 1/f resolution and scaled up to w x h. */
function maskSource({ label, w, h, f, rate, expr }) {
  const mw = Math.ceil(w / f);
  const mh = Math.ceil(h / f);
  return {
    chains: [`color=c=black:s=${mw}x${mh}:r=${rate},format=gray,geq=lum='${expr(f)}',scale=${w}:${h}:flags=bilinear[${label}]`],
    out: label,
  };
}

/** Border ring and drop shadow for a transition (drawn under the layer). */
function decorations({ label, base, a, b, p, pg, rate }) {
  const chains = [];
  let cur = base;
  const L = (k) => lerpExpr(a[k], b[k], "ld(0)");
  const withP = (pe, body) => `st(0,${pe});${body}`;
  const maxW = Math.max(a.w, b.w);
  const maxH = Math.max(a.h, b.h);
  const pos = (plateW, plateH) => ({
    x: withP(p, `${L("x")}+${L("w")}/2-${plateW / 2}`),
    y: withP(p, `${L("y")}+${L("h")}/2-${plateH / 2}`),
  });
  const regs = `st(0,${pg});st(1,${L("w")});st(2,${L("h")});st(3,${L("r")});st(6,${L("o")})`;
  if (a.shadow || b.shadow) {
    const sh = shadowOf(a.shadow ? a : b);
    const pw = Math.ceil((maxW + 2 * sh.pad) / 4) * 4;
    const ph = Math.ceil((maxH + 2 * sh.pad) / 4) * 4;
    const so = lerpExpr(a.shadow ? 1 : 0, b.shadow ? 1 : 0, "ld(0)");
    const mask = maskSource({
      label: `${label}shm`, w: pw, h: ph, f: 4, rate,
      expr: (f) => `${regs};255*${so}*ld(6)*${shadowAlpha(`${pw / 2}`, `${ph / 2}`, "ld(1)", "ld(2)", "ld(3)", sh.blur, sh.dy, 0.45, f)}`,
    });
    chains.push(...mask.chains);
    chains.push(`color=c=black:s=${pw}x${ph}:r=${rate},format=yuva420p[${label}shc]`);
    chains.push(`[${label}shc][${mask.out}]alphamerge[${label}sh]`);
    const { x, y } = pos(pw, ph);
    chains.push(`[${cur}][${label}sh]overlay=x='${x}':y='${y}':eval=frame:shortest=1:format=auto[${label}bs]`);
    cur = `${label}bs`;
  }
  const bw = Math.max(a.bw, b.bw);
  if (bw > 0) {
    const pw = Math.ceil((maxW + 2 * bw + 2) / 2) * 2;
    const ph = Math.ceil((maxH + 2 * bw + 2) / 2) * 2;
    const color = (b.bw ? b.bc : a.bc).replace("#", "0x");
    const ring = (f) =>
      `${regs};st(4,${L("bw")});255*ld(6)*` +
      `${roundedRectAlpha(`${pw / 2}`, `${ph / 2}`, "ld(1)+2*ld(4)", "ld(2)+2*ld(4)", "ld(3)+ld(4)", f)}*` +
      `(1-${roundedRectAlpha(`${pw / 2}`, `${ph / 2}`, "ld(1)", "ld(2)", "ld(3)", f)})`;
    const mask = maskSource({ label: `${label}bpm`, w: pw, h: ph, f: 2, rate, expr: ring });
    chains.push(...mask.chains);
    chains.push(`color=c=${color}:s=${pw}x${ph}:r=${rate},format=yuva420p[${label}bpc]`);
    chains.push(`[${label}bpc][${mask.out}]alphamerge[${label}bp]`);
    const { x, y } = pos(pw, ph);
    chains.push(`[${cur}][${label}bp]overlay=x='${x}':y='${y}':eval=frame:shortest=1:format=auto[${label}bb]`);
    cur = `${label}bb`;
  }
  return { chains, out: cur };
}

/** Transition progress expressions for filter time (t) and geq time (T). */
export function progressExprs(sg, pieceStartSec) {
  return { p: progress(sg, pieceStartSec, "t"), pg: progress(sg, pieceStartSec, "T") };
}

/** Camera and screen segments plus the frames where pieces must split. Pure. */
export function planLayout(plan) {
  const total = plan.totalFrames / plan.fps;
  const keys = plan.layoutKeys ?? [];
  const screen = layerSegments(plan.layout.screen, keys, total, "screen");
  const camera = hiddenDuring(layerSegments(plan.layout.camera, keys, total, "camera"), plan.cameraOff);
  return { screen, camera, boundaries: layoutBoundaries([screen, camera], plan.fps) };
}

/** True when a screen segment is the plain full-canvas picture (no background needed). */
export function isPlainFull(layer, sg, canvas) {
  if (!sg.state) return false;
  const st = layer.states[sg.state];
  return !st.hidden && st.x === 0 && st.y === 0 && st.w === canvas[0] && st.h === canvas[1] && st.r === 0 && !st.bw && !st.shadow;
}

/** Does a camera segment need the background-removal matte? */
export function needsMatte(layer, sg) {
  if (!layer) return false;
  if (sg.state) return layer.states[sg.state].removeBg && !layer.states[sg.state].hidden;
  return layer.states[sg.from].removeBg || layer.states[sg.to].removeBg;
}
