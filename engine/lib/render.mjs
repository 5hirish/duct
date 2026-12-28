// Renders a timeline (see timeline.mjs) to a finished MP4 with ffmpeg only.
//
// Video is rendered in BATCHES of about `batchSec` seconds. Each batch is one ffmpeg run that seeks
// straight to its ranges in the sources, lays out the screen and camera (lib/layout.mjs), joins
// them, lays the alpha overlays
// that fall inside it on top, and encodes once. Batches are cached by a hash of everything that goes
// into them, so changing one cue or one cut re-renders only the batches it touches; the batches are then
// joined by stream copy (no second encode). Small batches also keep memory flat on an 8 GB machine:
// only one batch's decoders are alive at a time.
//
// Audio is one pass over the whole timeline: the voice (each range from a FLAC extract of its source,
// joined with short crossfades), music ducked under the voice by a sidechain compressor, and SFX; then
// a two-pass loudnorm to the delivery target. Joins are crossfaded rather than butt-joined because a
// butt join clicks (Ep1 feedback); the crossfade idea follows veedstudio/open-edit `apply-edl`
// (Apache-2.0).
import { createHash } from "node:crypto";
import { mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { encoderArgs, filterGraphArgs, filterPath, madeWhole, openAt, picturesFrom, probe, run, runForLog } from "./ffmpeg.mjs";
import { ass } from "./captions.mjs";
import {
  SHADOW,
  dynamicLayer,
  isPlainFull,
  needsMatte,
  planLayout,
  progressExprs,
  roundedRectAlpha,
  segmentAt,
  shadowAlpha,
  shadowOf,
  staticPlacement,
  transitionEnds,
} from "./layout.mjs";
import { WAITS } from "./cut.mjs";
import { ensureMattes } from "./matte.mjs";
import { onVideoClock } from "./take.mjs";

const AUDIO_RATE = 48000;
// How a sound dips under the voice: the voice keys a compressor, so the sound goes down under speech and
// comes back up in pauses. The key is level-normalised (dynaudnorm) so a quiet take still crosses the
// threshold; it only drives the compressor and is never heard. Music the plan marks `duck` and the
// computer's sound in a take dip the same way.
const DUCK_KEY = "dynaudnorm=f=150:g=15";
const DUCK = "sidechaincompress=threshold=0.03:ratio=8:attack=20:release=600";
/** A picture, by its name: the kinds `IMAGE_EXT` in guard.mjs lets a plan lay over a video. */
const STILL = /\.(png|jpe?g|webp)$/i;
const s = (x) => Number(x.toFixed(6));

function signature(file) {
  const st = statSync(file);
  return `${path.resolve(file)}:${st.size}:${Math.round(st.mtimeMs)}`;
}

function hash(value) {
  return createHash("sha1").update(JSON.stringify(value)).digest("hex").slice(0, 16);
}

/**
 * Split ranges into pieces (long ranges at batch-size steps, every range at layout boundaries) and group
 * pieces into batches of about `batchSec`. `splitFrames` are output frames where a layout segment starts,
 * so every piece sits inside one steady state or one transition per layer. Pure.
 */
export function planBatches(plan, batchSec = 60, splitFrames = [], breakFrames = []) {
  const batchFrames = Math.max(1, Math.round(batchSec * plan.fps));
  const pieces = [];
  for (const r of plan.ranges) {
    const end = r.outStart + r.frames;
    const cuts = new Set([r.outStart, end]);
    for (const f of splitFrames) if (f > r.outStart && f < end) cuts.add(f);
    if (r.frames > batchFrames * 1.5) for (let k = r.outStart + batchFrames; k < end; k += batchFrames) cuts.add(k);
    const sorted = [...cuts].sort((x, y) => x - y);
    for (let i = 0; i + 1 < sorted.length; i++) {
      const o0 = sorted[i];
      const o1 = sorted[i + 1];
      const srcStart = r.srcStart + Math.round((o0 - r.outStart) * r.speed);
      const srcEnd = o1 === end ? r.srcEnd : r.srcStart + Math.round((o1 - r.outStart) * r.speed);
      pieces.push({ range: r.index, source: r.source, srcStart, srcEnd, speed: r.speed, outStart: o0, frames: o1 - o0 });
    }
  }
  const batches = [];
  let current = null;
  const breaks = new Set(breakFrames);
  for (const p of pieces) {
    if (!current || current.frames >= batchFrames || breaks.has(p.outStart)) {
      current = { index: batches.length, outStart: p.outStart, frames: 0, pieces: [] };
      batches.push(current);
    }
    current.pieces.push(p);
    current.frames += p.frames;
  }
  return batches;
}

/** Shrink a crop [w, h, x, y] around its centre to the canvas aspect ratio, so nothing is stretched. Pure. */
export function fitCrop(crop, canvas) {
  const [w, h, x, y] = crop;
  const target = canvas[0] / canvas[1];
  if (Math.abs(w / h - target) < 1e-3) return crop;
  if (w / h > target) {
    const nw = Math.round((h * target) / 2) * 2;
    return [nw, h, x + Math.round((w - nw) / 2), y];
  }
  const nh = Math.round(w / target / 2) * 2;
  return [w, nh, x, y + Math.round((h - nh) / 2)];
}

/** The size a recording shown whole ("aspect": "keep") is scaled to before it is placed: its own shape, as tall as the canvas. Pure. */
export function keptPicture([w, h], [, canvasH]) {
  return [Math.round((canvasH * w) / h / 2) * 2, canvasH];
}

/** Zoom factor cap: never upscale past the source's own pixels (Ep1 feedback: "zoom so much it's blurry"). */
export function zoomCap(cropW, canvasW) {
  return Math.max(1, cropW / canvasW);
}

/** Piecewise-linear expression of `T` through keyframes [[t, v], ...] (holds the ends). Pure. */
function pathExpr(keys, T) {
  if (keys.length === 1) return String(s(keys[0][1]));
  let e = String(s(keys[keys.length - 1][1]));
  for (let i = keys.length - 2; i >= 0; i--) {
    const [t0, v0] = keys[i];
    const [t1, v1] = keys[i + 1];
    const seg = t1 > t0 ? `${s(v0)}+${s(v1 - v0)}*clip((${T}-${s(t0)})/${s(t1 - t0)},0,1)` : String(s(v1));
    e = `if(lt(${T},${s(t1)}),${seg},${e})`;
  }
  return `if(lt(${T},${s(keys[0][0])}),${s(keys[0][1])},${e})`;
}

/**
 * The zoompan filter for the zooms that touch a piece, in the piece's local time (zoompan's `it`).
 * Each zoom eases in over `ramp` seconds (smoothstep), holds, and eases out. Its focus is the rect's centre,
 * or follows `path` ([[secondsFromZoomStart, x, y], ...] in source pixels, e.g. the cursor). zoompan, not
 * scale+crop: crop reads its input size once, so a crop after a per-frame scale always cut the top left.
 * Pure; exported for tests.
 */
export function zoomExpressions(zooms, pieceStartSec, pieceDur, crop, canvas, source = null, fps = 60) {
  const [cw, ch] = canvas;
  const cap = zoomCap(crop[0], cw);
  // `only` limits a zoom to one source's pieces, so a push-in can end exactly on a cut to another recording.
  const active = zooms.filter((z) => z.start < pieceStartSec + pieceDur && z.start + z.dur > pieceStartSec && (!z.only || z.only === source));
  if (!active.length) return null;
  const warnings = [];
  const T = "it";
  const parts = active.map((z) => {
    const [rx, ry, rw, rh] = z.rect;
    let scale = crop[0] / rw;
    if (scale > Math.max(cap, z.max ?? 0)) {
      warnings.push(`zoom at ${z.start.toFixed(2)}s wants ${scale.toFixed(2)}x but the source allows ${cap.toFixed(2)}x; capped`);
      scale = Math.max(cap, z.max ?? 0);
    }
    const a = s(z.start - pieceStartSec);
    const b = s(z.start - pieceStartSec + z.dur);
    const r = s(Math.max(0.001, Math.min(z.ramp, z.dur / 2)));
    const ein = `clip((${T}-(${a}))/${r},0,1)`;
    const eout = `clip(((${b})-${T})/${r},0,1)`;
    const e = `(${ein}*${ein}*(3-2*${ein}))*(${eout}*${eout}*(3-2*${eout}))`;
    // Focus in the cropped picture's pixels.
    const keys = z.path?.length ? z.path : [[0, rx + rw / 2, ry + rh / 2]];
    const cx = pathExpr(keys.map(([t, x]) => [t + (z.start - pieceStartSec), x - crop[2]]), T);
    const cy = pathExpr(keys.map(([t, , y]) => [t + (z.start - pieceStartSec), y - crop[3]]), T);
    return { e, scale, cx, cy };
  });
  const Z = `(1${parts.map((p) => `+${s(p.scale - 1)}*${p.e}`).join("")})`;
  // Blend each zoom's focus in by its own envelope; outside every zoom the focus is the picture centre.
  const W = `(${parts.map((p) => p.e).join("+")})`;
  const CX = `(${parts.map((p) => `(${p.cx})*${p.e}`).join("+")}+${crop[0] / 2}*max(0,1-${W}))/max(1,${W})`;
  const CY = `(${parts.map((p) => `(${p.cy})*${p.e}`).join("+")}+${crop[1] / 2}*max(0,1-${W}))/max(1,${W})`;
  const filter =
    `zoompan=z='${Z}':x='clip(${CX}-iw/zoom/2,0,iw-iw/zoom)':y='clip(${CY}-ih/zoom/2,0,ih-ih/zoom)'` +
    `:d=1:s=${cw}x${ch}:fps=${fps}`;
  return { filter, warnings };
}

/**
 * A range that plays a wait: muted, and at least as fast as the slowest wait the helper keeps (`WAITS` in
 * cut.mjs). A slower muted piece, say an agent's 2x shot under music, is a choice, not a wait, and gets no mark.
 */
const isWait = (range) => range.mute && range.speed >= WAITS.minSpeed;

/**
 * Where a wait's mark sits (#599): a small dark tab with a fast-forward sign, in the top right corner,
 * clear of the camera bubble in the bottom right (`cornerCamera` in take.mjs) and sized from the canvas
 * as that is. The page draws the same tab over its preview (`.recording-wait` in app/src/app/styles/editor.css);
 * change both together. Pure.
 */
export function waitMark([width, height]) {
  const short = Math.min(width, height);
  const h = Math.max(12, 2 * Math.round(short * 0.0275));
  const w = 2 * Math.round(h * 0.8);
  const margin = Math.round(short * 0.035);
  return { w, h, x: width - w - margin, y: margin };
}

/**
 * One batch's ffmpeg arguments (inputs + filter graph), without the encoder and output.
 * `still(spec)` returns the path of a precomputed PNG (masks, border plates, shadows, the wait mark) for
 * steady layouts, and `matteFor(source, srcStartSec, srcEndSec)` the matte file covering that source time,
 * if any. `markWaits` lays `waitMark` over every piece of a wait. `captions` is `{ file, fonts }`: the
 * batch's own caption file (lib/captions.mjs) and the folder its font is in, drawn last, over everything.
 * Pure apart from those two callbacks.
 */
export function batchGraph(plan, batch, { segments, still = () => "still.png", matteFor = () => null, markWaits = false, captions = null } = {}) {
  const { fps, canvas } = plan;
  const [cw, ch] = canvas;
  const rateStr = `${plan.rate.num}/${plan.rate.den}`;
  const inputs = [];
  const chains = [];
  const labels = [];
  const warnings = [];
  const files = new Set();
  const lay = plan.layout;
  const segs = segments ?? planLayout(plan);
  const addInput = (...args) => {
    inputs.push(...args);
    return inputs.filter((x) => x === "-i").length - 1;
  };
  // A piece of a recording, read from `sec` seconds into its file: opened so that the picture on screen
  // at `sec` is its first (`openAt` and `picturesFrom` in ffmpeg.mjs say why), and ended by its own count
  // of frames, since such an input can be given no length.
  const opened = (sec, file) => addInput(...openAt(s(sec)), "-i", file);
  const timingFor = (p, sec) =>
    `${picturesFrom({ rate: rateStr, speed: p.speed, reach: s(sec + (p.srcEnd - p.srcStart) / fps + 1) })},trim=end_frame=${p.frames},setpts=PTS-STARTPTS`;
  const loopStill = (spec) => {
    const file = still(spec);
    files.add(file);
    return addInput("-loop", "1", "-i", file);
  };

  /** Steady placement of a picture into a state's rect, with shadow, border and shape mask. */
  const placeStatic = (pic, srcW, srcH, st, base, out, tag, { matte = false } = {}) => {
    const { sw, sh, cropX, cropY } = staticPlacement(srcW, srcH, st);
    let cur = base;
    if (st.shadow) {
      // The usual shadow keeps the spec, and so the file and the batches cached from it, that it always had.
      const { pad, blur, dy } = shadowOf(st);
      const idx = loopStill({ kind: "shadow", w: st.w, h: st.h, r: st.r, pad, ...(st.ss !== 1 && { blur, dy }) });
      chains.push(`[${cur}][${idx}:v]overlay=${st.x - pad}:${st.y - pad}:shortest=1:format=auto[${tag}sh]`);
      cur = `${tag}sh`;
    }
    if (st.bw > 0) {
      const idx = loopStill({ kind: "ring", w: st.w + 2 * st.bw, h: st.h + 2 * st.bw, r: st.r + st.bw, bw: st.bw, color: st.bc });
      chains.push(`[${cur}][${idx}:v]overlay=${st.x - st.bw}:${st.y - st.bw}:shortest=1:format=auto[${tag}bd]`);
      cur = `${tag}bd`;
    }
    let layer = `[${pic}]scale=${sw}:${sh}:flags=bicubic,crop=${st.w}:${st.h}:${cropX}:${cropY}`;
    if (st.r > 0 && matte) {
      layer += `,format=yuva444p,geq=lum='lum(X,Y)':cb='cb(X,Y)':cr='cr(X,Y)':a='alpha(X,Y)*${roundedRectAlpha("W/2", "H/2", "W", "H", st.r)}'`;
    } else if (st.r > 0) {
      const idx = loopStill({ kind: "mask", w: st.w, h: st.h, r: st.r });
      layer += `,format=yuva420p[${tag}l];[${idx}:v]format=gray[${tag}m];[${tag}l][${tag}m]alphamerge`;
    }
    chains.push(`${layer}[${tag}p]`);
    chains.push(`[${cur}][${tag}p]overlay=${st.x}:${st.y}:shortest=1:format=auto[${out}]`);
    return out;
  };

  const background = (p, i) => {
    const bg = lay.background ?? {};
    const fit = `scale=${cw}:${ch}:force_original_aspect_ratio=increase,crop=${cw}:${ch},setsar=1`;
    if (bg.image) {
      files.add(bg.image);
      const idx = addInput("-loop", "1", "-i", bg.image);
      chains.push(`[${idx}:v]${fit},fps=${rateStr},trim=end_frame=${p.frames},setpts=PTS-STARTPTS[bg${i}]`);
    } else if (bg.video) {
      files.add(bg.video);
      const dur = probe(bg.video).duration || 1;
      const offset = (p.outStart / fps) % dur;
      const idx = addInput("-stream_loop", "-1", "-ss", String(s(offset)), "-i", bg.video);
      chains.push(`[${idx}:v]${fit},fps=${rateStr},trim=end_frame=${p.frames},setpts=PTS-STARTPTS[bg${i}]`);
    } else {
      const color = (bg.color ?? "#0D1B2A").replace("#", "0x");
      chains.push(`color=c=${color}:s=${cw}x${ch}:r=${rateStr},trim=end_frame=${p.frames},setpts=PTS-STARTPTS[bg${i}]`);
    }
    return `bg${i}`;
  };

  for (const [i, p] of batch.pieces.entries()) {
    const src = plan.sources[p.source];
    const startSec = p.srcStart / fps;
    const srcDur = (p.srcEnd - p.srcStart) / fps;
    const inIdx = opened(startSec, src.path);
    const info = probe(src.path);
    // "aspect": "keep" shows the whole recording (a 3024x1964 Mac screen is 1.54:1) as a card on the
    // background instead of cropping it to the canvas; the picture keeps the canvas height.
    const keep = src.aspect === "keep";
    const crop = keep ? (src.crop ?? [info.width, info.height, 0, 0]) : fitCrop(src.crop ?? [info.width, info.height, 0, 0], canvas);
    const pic = keep ? keptPicture(crop, canvas) : [cw, ch];
    const pieceStart = p.outStart / fps;
    const mid = pieceStart + p.frames / fps / 2;
    const zoom = zoomExpressions(plan.zooms ?? [], pieceStart, p.frames / fps, crop, pic, p.source, rateStr);
    if (zoom) warnings.push(...zoom.warnings);
    const screenPic = `crop=${crop[0]}:${crop[1]}:${crop[2]}:${crop[3]},${zoom ? zoom.filter : `scale=${pic[0]}:${pic[1]}:flags=lanczos`},setsar=1`;

    const camLayer = lay.camera;
    // The webcam is either a crop of this source's picture (OBS canvas) or its own file.
    const camFile = camLayer && !camLayer.source ? src.camera : null;
    const camOn = camLayer && (camLayer.source ? camLayer.source === p.source : Boolean(camFile));
    const camSeg = camOn ? segmentAt(segs.camera, mid) : null;
    const camVisible = camSeg && !(camSeg.state && camLayer.states[camSeg.state].hidden);
    const scrSeg = segmentAt(segs.screen, mid);

    let camCrop = camLayer?.crop;
    if (camVisible && camFile) {
      files.add(camFile.path);
      const camSec = Math.max(0, startSec + camFile.offset);
      const cIdx = opened(camSec, camFile.path);
      const ci = probe(camFile.path);
      camCrop = camCrop ?? [ci.width, ci.height, 0, 0];
      chains.push(`[${inIdx}:v]${timingFor(p, startSec)}[sr${i}]`);
      chains.push(`[${cIdx}:v]${timingFor(p, camSec)}[cr${i}]`);
    } else if (camVisible) chains.push(`[${inIdx}:v]${timingFor(p, startSec)},split=2[sr${i}][cr${i}]`);
    else chains.push(`[${inIdx}:v]${timingFor(p, startSec)}[sr${i}]`);
    chains.push(`[sr${i}]${screenPic}[sf${i}]`);

    // Screen layer.
    let cur;
    if (!keep && isPlainFull(lay.screen, scrSeg, canvas)) {
      cur = `sf${i}`;
    } else {
      cur = background(p, i);
      if (scrSeg.state) {
        const st = lay.screen.states[scrSeg.state];
        if (!st.hidden) cur = placeStatic(`sf${i}`, pic[0], pic[1], st, cur, `sc${i}`, `s${i}`);
        else chains.push(`[sf${i}]nullsink`);
      } else {
        const [a, b] = transitionEnds(lay.screen, scrSeg);
        const { p: pe, pg } = progressExprs(scrSeg, pieceStart);
        const d = dynamicLayer({ label: `sf${i}`, base: cur, out: `sc${i}`, srcW: pic[0], srcH: pic[1], a, b, p: pe, pg, useMatte: false, rate: rateStr });
        chains.push(...d.chains);
        cur = d.out;
      }
    }

    // Camera layer.
    if (camVisible) {
      const [ccw, cch, ccx, ccy] = camCrop;
      let pic = `[cr${i}]crop=${ccw}:${cch}:${ccx}:${ccy}${camLayer.mirror ? ",hflip" : ""}${camLayer.filter ? `,${camLayer.filter}` : ""}`;
      let useMatte = false;
      if (camFile && needsMatte(camLayer, camSeg)) {
        warnings.push("background removal is not supported for a separate camera file yet; blur it first with blur-bg");
      } else if (needsMatte(camLayer, camSeg)) {
        const m = matteFor(p.source, startSec, startSec + srcDur);
        if (m) {
          files.add(m.file);
          const mIdx = opened(startSec - m.start, m.file);
          chains.push(`[${mIdx}:v]${timingFor(p, startSec - m.start)},scale=${ccw}:${cch}:flags=bicubic,format=gray[mt${i}]`);
          pic += `,format=yuva420p[cp${i}];[cp${i}][mt${i}]alphamerge`;
          useMatte = true;
        } else {
          warnings.push(`no background-removal matte covers ${p.source} ${startSec.toFixed(2)}s; showing the full camera picture`);
        }
      }
      chains.push(`${pic}[cm${i}]`);
      if (camSeg.state) {
        const st = camLayer.states[camSeg.state];
        cur = placeStatic(`cm${i}`, ccw, cch, st, cur, `ca${i}`, `c${i}`, { matte: useMatte });
      } else {
        const [a, b] = transitionEnds(camLayer, camSeg);
        const { p: pe, pg } = progressExprs(camSeg, pieceStart);
        const d = dynamicLayer({ label: `cm${i}`, base: cur, out: `ca${i}`, srcW: ccw, srcH: cch, a, b, p: pe, pg, useMatte, rate: rateStr });
        chains.push(...d.chains);
        cur = d.out;
      }
    }
    // On the piece itself, so the mark starts and stops on the wait's own frames, whatever the batch holds.
    if (markWaits && isWait(plan.ranges[p.range])) {
      const m = waitMark(canvas);
      const idx = loopStill({ kind: "wait", w: m.w, h: m.h });
      chains.push(`[${cur}][${idx}:v]overlay=${m.x}:${m.y}:shortest=1:format=auto[wm${i}]`);
      cur = `wm${i}`;
    }
    chains.push(`[${cur}]format=yuv420p[p${i}]`);
    labels.push(`[p${i}]`);
  }

  let last = "base";
  chains.push(`${labels.join("")}concat=n=${labels.length}:v=1:a=0[base]`);

  const batchEnd = batch.outStart + batch.frames;
  const overlays = plan.overlays.filter((o) => o.start < batchEnd && o.start + o.frames > batch.outStart);
  overlays.forEach((o, j) => {
    const offsetSec = Math.max(0, (batch.outStart - o.start) / fps);
    const delaySec = Math.max(0, (o.start - batch.outStart) / fps);
    const visible = Math.min(o.start + o.frames, batchEnd) - Math.max(o.start, batch.outStart);
    // A picture is one frame long, so it is held for as long as it is shown; a clip runs from where this batch finds it.
    const from = STILL.test(o.file) ? ["-loop", "1", "-framerate", rateStr] : ["-ss", String(s(offsetSec))];
    const idx = addInput(...from, "-t", String(s(visible / fps + 0.5)), "-i", o.file);
    files.add(o.file);
    const endSec = delaySec + visible / fps;
    chains.push(`[${idx}:v]fps=${rateStr},setpts=PTS-STARTPTS+${s(delaySec)}/TB[o${j}]`);
    chains.push(`[${last}][o${j}]overlay=${o.x ?? 0}:${o.y ?? 0}:eof_action=pass:enable='between(t,${s(delaySec)},${s(endSec)})'[ov${j}]`);
    last = `ov${j}`;
  });
  if (captions) {
    // The filter opens these two by itself, so they are not inputs and no allowlist holds them: both are
    // files the engine wrote, and the words in the first are held to being words (`drawn` in captions.mjs).
    chains.push(`[${last}]ass=f=${filterPath(captions.file)}:fontsdir=${filterPath(captions.fonts)}[cap]`);
    last = "cap";
  }
  chains.push(`[${last}]format=yuv420p[vout]`);

  return { inputs, graph: chains.join(";"), warnings, overlays, files: [...files] };
}

/** ffmpeg arguments that write one still PNG (mask, border plate, shadow or wait mark) for a steady layout. Pure. */
export function stillArgs(spec, file) {
  const { w, h, r } = spec;
  if (spec.kind === "mask") {
    return ["-f", "lavfi", "-i", `color=black:s=${w}x${h}`, "-vf", `format=gray,geq=lum='255*${roundedRectAlpha("W/2", "H/2", "W", "H", r)}'`, "-frames:v", "1", file];
  }
  if (spec.kind === "ring") {
    // A border ring: the outer rounded rect minus the picture's own, so nothing shows through a fading layer.
    const color = spec.color.replace("#", "0x");
    const inner = roundedRectAlpha("W/2", "H/2", `W-${2 * spec.bw}`, `H-${2 * spec.bw}`, Math.max(0, r - spec.bw));
    return ["-f", "lavfi", "-i", `color=c=${color}:s=${w}x${h}`, "-vf", `format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='255*${roundedRectAlpha("W/2", "H/2", "W", "H", r)}*(1-${inner})'`, "-frames:v", "1", file];
  }
  if (spec.kind === "wait") {
    // Two white triangles on a dark tab, drawn four times as large and scaled down so the edges are
    // smooth: the ffmpeg inside Duct has no drawtext and no fonts, so the sign is geometry.
    const k = 4;
    const [W, H] = [w * k, h * k];
    const [tw, th] = [0.36 * H, 0.5 * H];
    const x0 = (W - 2 * tw) / 2;
    const tri = (x) => `gte(X,${s(x)})*lte(X-${s(x)},${s(tw)}*(1-abs(Y-${s(H / 2)})/${s(th / 2)}))`;
    const sign = `min(1,${tri(x0)}+${tri(x0 + tw)})`;
    const tab = roundedRectAlpha("W/2", "H/2", "W", "H", 0.3 * H);
    const graph = `format=rgba,geq=r='255*${sign}':g='255*${sign}':b='255*${sign}':a='255*max(${sign},0.55*${tab})',scale=${w}:${h}:flags=area`;
    return ["-f", "lavfi", "-i", `color=c=black:s=${W}x${H}`, "-vf", graph, "-frames:v", "1", file];
  }
  if (spec.kind === "shadow") {
    const pw = w + 2 * spec.pad;
    const ph = h + 2 * spec.pad;
    // A spec says its own blur and offset only where the shadow is not the usual size.
    const { blur = SHADOW.blur, dy = SHADOW.dy } = spec;
    return ["-f", "lavfi", "-i", `color=c=black:s=${pw}x${ph}`, "-vf", `format=rgba,geq=r=0:g=0:b=0:a='255*${shadowAlpha("W/2", "H/2", w, h, r, blur, dy)}'`, "-frames:v", "1", file];
  }
  throw new Error(`Unknown still kind ${spec.kind}`);
}

function ensureStill(work, spec) {
  const file = path.join(work, `still-${spec.kind}-${hash(spec)}.png`);
  madeWhole(file, (tmp) => run(stillArgs(spec, tmp)));
  return file;
}

/**
 * The captions that show during one batch, as a file in the render's own caption folder, or null where
 * none does. A batch is rendered from its own zero, so the file's clock starts where the batch does.
 * `id` is what it says: the folder is new for every render, so a finished batch is kept by this and not
 * by the file's path (`renderBatch`).
 */
function batchCaptions(plan, batch, captions) {
  if (!captions) return null;
  const text = ass(captions.cues, plan.canvas, { fromMs: (batch.outStart / plan.fps) * 1000, toMs: ((batch.outStart + batch.frames) / plan.fps) * 1000 });
  if (!text) return null;
  const id = hash(text);
  const file = path.join(captions.dir, `cap-${id}.ass`);
  writeFileSync(file, text);
  return { file, fonts: captions.fonts, id };
}

function renderBatch(plan, batch, { work, encoder, segments, mattes, markWaits, captions, log }) {
  const drawn = batchCaptions(plan, batch, captions);
  const { inputs, graph, warnings, files } = batchGraph(plan, batch, {
    segments,
    markWaits,
    captions: drawn,
    still: (spec) => ensureStill(work, spec),
    matteFor: (source, a, b) => mattes.find((m) => m.source === source && m.start <= a + 1e-6 && m.end >= b - 1e-6) ?? null,
  });
  const key = hash({
    v: 3,
    encoder,
    fps: plan.fps,
    canvas: plan.canvas,
    // The graph names the caption file where this render keeps it, which is a new place every time. What
    // the file says stands in for it here, so a changed word re-renders the batches it shows in and a
    // second render of the same words reuses them all.
    graph: drawn ? graph.replace(filterPath(drawn.file), drawn.id).replace(filterPath(drawn.fonts), "") : graph,
    files: [...new Set([...batch.pieces.map((p) => plan.sources[p.source].path), ...files])].map(signature),
  });
  const out = path.join(work, `v${String(batch.index).padStart(4, "0")}-${key}.mp4`);
  const t0 = Date.now();
  const made = madeWhole(out, (tmp) => {
    run([...inputs, ...filterGraphArgs(graph, `${tmp}.graph.txt`), "-map", "[vout]", "-frames:v", String(batch.frames), "-an", ...encoderArgs(encoder), "-r", `${plan.rate.num}/${plan.rate.den}`, tmp]);
    rmSync(`${tmp}.graph.txt`, { force: true });
  });
  log(made ? `batch ${batch.index + 1}: ${(batch.frames / plan.fps).toFixed(1)}s rendered in ${((Date.now() - t0) / 1000).toFixed(1)}s` : `batch ${batch.index + 1}: cached`);
  return { file: out, warnings, cached: !made };
}

/**
 * ffmpeg's arguments for everything that is heard in one source, as long as its picture and on its
 * clock: the recording's own sound, and the voice where a take keeps it in a file beside. What a render
 * cuts, and what the page plays while somebody edits, so the two can only sound the same. Where both
 * are there, the computer's sound dips under the voice, so loud music on the screen cannot cover it.
 */
export function soundOf(src, info) {
  const { voice } = src;
  const length = ["-t", String(s(info.duration))];
  if (!voice) {
    if (!info.audioStreams) return ["-f", "lavfi", "-i", `anullsrc=r=${AUDIO_RATE}:cl=stereo`, ...length];
    return ["-i", src.path, "-map", `0:a:${src.audioStream ?? 0}`, "-vn"];
  }
  const spoken = `[1:a:0]${onVideoClock(voice.offset, info.duration)},aformat=sample_rates=${AUDIO_RATE}:channel_layouts=stereo`;
  // Both at half, so two loud tracks cannot clip where they meet; mastering sets the level afterwards.
  // The key is taken before the halving, so a quiet voice has the most room to cross the threshold.
  const graph = info.audioStreams
    ? `${spoken},asplit=2[said][key];[said]volume=0.5[voice];[key]${DUCK_KEY}[keyn];` +
      `[0:a:${src.audioStream ?? 0}]aformat=sample_rates=${AUDIO_RATE}:channel_layouts=stereo,volume=0.5[own];` +
      `[own][keyn]${DUCK}[under];[voice][under]amix=inputs=2:normalize=0:duration=longest[a]`
    : `${spoken},volume=0.5[a]`;
  return ["-i", src.path, "-i", voice.path, "-filter_complex", graph, "-map", "[a]", ...length];
}

function extractAudio(plan, sourceId, work) {
  const src = plan.sources[sourceId];
  const { voice } = src;
  const info = probe(src.path);
  const sound = soundOf(src, info);
  // How the source is mixed is part of the key, so a change to the mix is heard on the next render
  // instead of an old extract being cut again.
  const key = hash({ sound, sig: signature(src.path), ...(voice ? { voice: signature(voice.path) } : {}) });
  const out = path.join(work, `src-${sourceId}-${key}.flac`);
  madeWhole(out, (tmp) => run([...sound, "-ac", "2", "-ar", String(AUDIO_RATE), "-c:a", "flac", tmp]));
  return out;
}

/** atempo only takes 0.5–100 per instance; chain for anything outside. */
export function atempoChain(speed) {
  if (speed === 1) return "";
  const parts = [];
  let r = speed;
  while (r < 0.5) {
    parts.push("atempo=0.5");
    r /= 0.5;
  }
  while (r > 100) {
    parts.push("atempo=100");
    r /= 100;
  }
  parts.push(`atempo=${s(r)}`);
  return `${parts.join(",")},`;
}

// Every apad states its length (whole_dur): an open-ended apad after amix never ends in ffmpeg 9, even
// with atrim behind it, and wrote a 350 GB WAV.
//
// And no graph below trims. In ffmpeg 9 a piece that an atrim ends, behind two amixes with an atrim after
// them, can end the whole mix with it: a third of random cuts came out silent after their first piece
// (2026-12-10, 0.10.0). So an input is read to its length (-t before -i), a piece is silent past its own
// end because it has faded out, and -t on the output is where the sound stops.

/** Ranges [from, to) laid on a track that starts at output time t0 (s); each piece fades across its joins. Pure. */
function voiceChains(plan, flacBySource, from, to, t0, inputs) {
  const { fps } = plan;
  const xf = (plan.crossfadeMs ?? 30) / 1000;
  const n = plan.ranges.length;
  const chains = [];
  const labels = [];
  for (let i = from; i < to; i++) {
    const r = plan.ranges[i];
    const dur = r.frames / fps;
    const isLast = i === n - 1;
    const tail = isLast ? 0 : xf;
    const srcSpan = (dur + tail) * r.speed;
    inputs.push("-ss", String(s(r.srcStart / fps)), "-t", String(s(srcSpan + 0.25)), "-i", flacBySource[r.source]);
    const idx = inputs.filter((x) => x === "-i").length - 1;
    let c = `[${idx}:a]asetpts=PTS-STARTPTS,${atempoChain(r.speed)}apad=whole_dur=${s(dur + tail)}${r.mute ? ",volume=0" : ""}`;
    if (i > 0) c += `,afade=t=in:d=${s(xf)}`;
    if (!isLast) c += `,afade=t=out:st=${s(dur)}:d=${s(xf)}`;
    c += `,adelay=${Math.round((r.outStart / fps - t0) * 1000)}:all=1[r${i}]`;
    chains.push(c);
    labels.push(`[r${i}]`);
  }
  return { chains, labels };
}

/** Ranges per pre-mixed voice group. Mixing every piece at once costs pieces × timeline length (a 300-cut episode stalls). */
export const VOICE_GROUP = 24;

/** The voice in groups of VOICE_GROUP ranges: [{ from, to, t0, dur }]. Pure. */
export function voiceGroups(plan) {
  const { fps } = plan;
  const xf = (plan.crossfadeMs ?? 30) / 1000;
  const n = plan.ranges.length;
  const groups = [];
  for (let from = 0; from < n; from += VOICE_GROUP) {
    const to = Math.min(n, from + VOICE_GROUP);
    const last = plan.ranges[to - 1];
    const t0 = plan.ranges[from].outStart / fps;
    groups.push({ from, to, t0, dur: (last.outStart + last.frames) / fps + (to === n ? 0 : xf) - t0 });
  }
  return groups;
}

/** One voice group's ffmpeg inputs and graph (output label [g]). Pure. */
export function voiceGroupGraph(plan, flacBySource, g) {
  const inputs = [];
  const { chains, labels } = voiceChains(plan, flacBySource, g.from, g.to, g.t0, inputs);
  chains.push(`${labels.join("")}amix=inputs=${labels.length}:normalize=0:duration=longest,apad=whole_dur=${s(g.dur)}[g]`);
  return { inputs, graph: chains.join(";") };
}

/**
 * Audio filter graph for the whole timeline. Pure apart from the input file list it is given. With
 * `voiceParts` ([{ file, start }], pre-mixed groups) the voice is laid from those instead of from every range.
 */
export function audioGraph(plan, flacBySource, voiceParts = null) {
  const { fps } = plan;
  const total = s(plan.totalFrames / fps);
  const inputs = [];
  let chains = [];
  let voice = [];
  if (voiceParts) {
    voiceParts.forEach((p, k) => {
      inputs.push("-i", p.file);
      const idx = inputs.filter((x) => x === "-i").length - 1;
      chains.push(`[${idx}:a]adelay=${Math.round(p.start * 1000)}:all=1[p${k}]`);
      voice.push(`[p${k}]`);
    });
  } else {
    ({ chains, labels: voice } = voiceChains(plan, flacBySource, 0, plan.ranges.length, 0, inputs));
  }
  const vf = plan.voiceFilters ? `,${plan.voiceFilters}` : "";
  chains.push(`${voice.join("")}amix=inputs=${voice.length}:normalize=0:duration=longest,apad=whole_dur=${total}${vf}[voice]`);

  const beds = [];
  const fx = [];
  plan.audio.forEach((a, j) => {
    const dur = a.frames / fps;
    inputs.push("-t", String(s(dur)), "-i", a.file);
    const idx = inputs.filter((x) => x === "-i").length - 1;
    let c = `[${idx}:a]aresample=${AUDIO_RATE},aformat=channel_layouts=stereo,asetpts=PTS-STARTPTS,volume=${a.gainDb}dB`;
    if (a.fadeIn) c += `,afade=t=in:d=${s(a.fadeIn)}`;
    if (a.fadeOut) c += `,afade=t=out:st=${s(Math.max(0, dur - a.fadeOut))}:d=${s(a.fadeOut)}`;
    c += `,adelay=${Math.round((a.start / fps) * 1000)}:all=1[a${j}]`;
    chains.push(c);
    (a.duck ? beds : fx).push(`[a${j}]`);
  });

  const mix = ["[vmain]"];
  if (beds.length) {
    chains.push(`[voice]asplit=2[vmain][vkey]`);
    const bed = beds.length === 1 ? beds[0] : "[beds]";
    if (beds.length > 1) chains.push(`${beds.join("")}amix=inputs=${beds.length}:normalize=0[beds]`);
    chains.push(`[vkey]${DUCK_KEY},apad=whole_dur=${total}[vkeyp]`);
    chains.push(`${bed}apad=whole_dur=${total}[bedp]`);
    chains.push(`[bedp][vkeyp]${DUCK}[ducked]`);
    mix.push("[ducked]");
  } else {
    chains.push(`[voice]anull[vmain]`);
  }
  mix.push(...fx);
  chains.push(`${mix.join("")}amix=inputs=${mix.length}:normalize=0:duration=first[mix]`);
  return { inputs, graph: chains.join(";") };
}

/** Two-pass loudnorm (linear) plus a safety limiter. Returns measured LUFS. */
export function masterAudio(input, output, { i = -14, tp = -1.5 } = {}) {
  const target = `I=${i}:TP=${tp}:LRA=11`;
  const log1 = runForLog(["-i", input, "-af", `loudnorm=${target}:print_format=json`, "-f", "null", "-"]);
  const m = JSON.parse(log1.slice(log1.lastIndexOf("{"), log1.lastIndexOf("}") + 1));
  // Nothing to bring to a level: a screen recording with the mic off, or a generated clip with no sound.
  // loudnorm measures silence as -inf and then refuses its own number.
  if (!Number.isFinite(Number(m.input_i))) {
    run(["-i", input, "-ar", String(AUDIO_RATE), "-c:a", "pcm_s16le", output]);
    return { lufs: null, peak: null };
  }
  const measured = `measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}`;
  const limit = Math.pow(10, (tp - 0.5) / 20).toFixed(3);
  run(["-i", input, "-af", `loudnorm=${target}:${measured}:linear=true,aresample=${AUDIO_RATE},alimiter=limit=${limit}:level=false`, "-ar", String(AUDIO_RATE), "-c:a", "pcm_s16le", output]);
  const log2 = runForLog(["-i", output, "-af", "ebur128=peak=true", "-f", "null", "-"]);
  const summary = log2.slice(log2.lastIndexOf("Summary:"));
  return {
    lufs: Number(summary.match(/I:\s+(-?[\d.]+) LUFS/)?.[1]),
    peak: Number(summary.match(/Peak:\s+(-?[\d.]+) dBFS/)?.[1]),
  };
}

/**
 * Render a timeline plan to `out`. Returns a summary. `markWaits` draws `waitMark` on every wait.
 * `captions` is `{ cues, dir, fonts }`: the cues of the whole video (lib/captions.mjs), a folder nobody
 * else writes to for each batch's caption file, and the folder that holds the font they are drawn in.
 * Left out, nothing is drawn.
 */
export function render(plan, { out, work = `${out}.parts`, encoder, batchSec = 60, markWaits = false, captions = null, log = console.log, progress = () => {} } = {}) {
  mkdirSync(work, { recursive: true });
  mkdirSync(path.dirname(out), { recursive: true });
  const t0 = Date.now();
  const segments = planLayout(plan);
  const mattes = ensureMattes(plan, segments, { work, log });
  // A layout transition gets an ffmpeg process of its own: inside one graph, the pieces after a transition
  // (its per-frame scale and geq masks) showed a frozen screen until the batch ended (Ep 0004 draft 1).
  const transitionEdges = [];
  for (const layer of [segments.screen, segments.camera]) {
    for (const sg of layer ?? []) if (!sg.state) transitionEdges.push(Math.round(sg.t0 * plan.fps), Math.round(sg.t1 * plan.fps));
  }
  const batches = planBatches(plan, batchSec, segments.boundaries, transitionEdges);
  log(`${batches.length} video batch(es), ${(plan.totalFrames / plan.fps).toFixed(1)}s at ${plan.fps.toFixed(3)} fps, ${plan.canvas.join("x")}`);
  const warnings = new Set();
  const files = [];
  let rendered = 0;
  // `progress` is told where the render is, in output frames, so a caller can draw a bar that moves with
  // the video's length rather than with the number of batches (which differ in size).
  let framesDone = 0;
  progress({ stage: "video", done: 0, total: plan.totalFrames });
  for (const b of batches) {
    const r = renderBatch(plan, b, { work, encoder, segments, mattes, markWaits, captions, log });
    r.warnings.forEach((w) => warnings.add(w));
    files.push(r.file);
    if (!r.cached) rendered++;
    framesDone += b.frames;
    progress({ stage: "video", done: framesDone, total: plan.totalFrames });
  }
  progress({ stage: "audio" });
  const list = path.join(work, "batches.txt");
  writeFileSync(list, files.map((f) => `file '${path.resolve(f).replace(/'/g, "'\\''")}'`).join("\n") + "\n");

  const flac = {};
  for (const id of new Set(plan.ranges.map((r) => r.source))) flac[id] = extractAudio(plan, id, work);
  let voiceParts = null;
  if (plan.ranges.length > VOICE_GROUP) {
    voiceParts = voiceGroups(plan).map((g) => {
      const vg = voiceGroupGraph(plan, flac, g);
      const file = path.join(work, `voice-${hash({ graph: vg.graph, inputs: vg.inputs, files: Object.values(flac).map(signature) })}.wav`);
      madeWhole(file, (tmp) => {
        run([...vg.inputs, ...filterGraphArgs(vg.graph, `${tmp}.graph.txt`), "-map", "[g]", "-t", String(s(g.dur)), "-ar", String(AUDIO_RATE), "-c:a", "pcm_s16le", tmp]);
        rmSync(`${tmp}.graph.txt`, { force: true });
      });
      return { file, start: g.t0 };
    });
    log(`voice: ${voiceParts.length} group(s) of up to ${VOICE_GROUP} ranges`);
  }
  const ag = audioGraph(plan, flac, voiceParts);
  const audioKey = hash({ graph: ag.graph, inputs: ag.inputs, files: [...Object.values(flac), ...plan.audio.map((a) => a.file)].map(signature), loudness: plan.loudness });
  const mixed = path.join(work, `mix-${audioKey}.wav`);
  const mastered = path.join(work, `master-${audioKey}.wav`);
  let loudness = null;
  const made = madeWhole(mastered, (tmp) => {
    run([...ag.inputs, ...filterGraphArgs(ag.graph, path.join(work, "audio.graph.txt")), "-map", "[mix]", "-t", String(s(plan.totalFrames / plan.fps)), "-ar", String(AUDIO_RATE), "-c:a", "pcm_s16le", mixed]);
    // A video that goes quiet part way looks finished, so nobody would know until somebody had watched it.
    const heard = probe(mixed).duration;
    if (heard < plan.totalFrames / plan.fps - 0.1) throw new Error(`the sound ended after ${heard.toFixed(1)}s of a ${(plan.totalFrames / plan.fps).toFixed(1)}s video`);
    loudness = masterAudio(mixed, tmp, plan.loudness);
  });
  if (!made) log("audio: cached");
  else log(loudness.lufs === null ? "there is no sound to master" : `audio mastered: ${loudness.lufs} LUFS, true peak ${loudness.peak} dBTP`);
  const total = plan.totalFrames / plan.fps;
  progress({ stage: "join" });
  run(["-f", "concat", "-safe", "0", "-i", list, "-i", mastered, "-map", "0:v", "-map", "1:a", "-c:v", "copy",
    // Stream-copied concat drops the per-batch BT.709 tags; write them into the bitstream so players and YouTube agree on colour.
    ...(encoder === "youtube" ? ["-bsf:v", "h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1:video_full_range_flag=0"] : []),
    "-c:a", "aac", "-b:a", encoder === "youtube" ? "384k" : "192k", "-t", String(s(total)), "-movflags", "+faststart", out]);
  warnings.forEach((w) => log(`warning: ${w}`));
  const elapsed = (Date.now() - t0) / 1000;
  log(`${out}: ${total.toFixed(1)}s, ${rendered}/${batches.length} batch(es) rendered, ${elapsed.toFixed(1)}s wall`);
  return { out, batches: batches.length, rendered, seconds: total, elapsed, loudness, warnings: [...warnings] };
}
