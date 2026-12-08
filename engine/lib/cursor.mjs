// Cursor bake: draw the mouse pointer into a screen recording from the recorder's cursor telemetry.
//
// Recordly records the screen without the system cursor and keeps the pointer as data next to the video
// (`<recording>.mp4.cursor.json`: { samples: [{ timeMs, cx, cy, interactionType, cursorType }] }, cx/cy as
// fractions of the frame). Its editor draws a large, smoothed cursor and a click spotlight at export. This
// does the same in one ffmpeg pass: the samples are spring-smoothed onto the output frame grid, written as
// `sendcmd` commands that move sprite overlays (arrow, I-beam, click spotlight), and the result replaces the
// raw recording as the edit's source. Sprites: engine/cursor/ (make_sprites.py).
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { probe, run } from "./ffmpeg.mjs";

const SPRITES = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "cursor");
const HIDE = -4000;
const s1 = (x) => Math.round(x);

/**
 * Cursor state per output frame: position (source px, spring-smoothed), sprite and click spotlight opacity.
 * Pure. `stiffness` in 1/s² (critically damped); 900 trails the hand by ~60 ms like Recordly's default.
 */
export function cursorTrack(samples, { width, height, fps = 60, duration, stiffness = 900, clickSec = 0.45 }) {
  const n = Math.round(duration * fps);
  const pts = samples.map((p) => ({ t: p.timeMs / 1000, x: p.cx * width, y: p.cy * height, type: p.cursorType, act: p.interactionType }));
  const clicks = pts.filter((p) => p.act === "click" || p.act === "double-click");
  const out = [];
  let j = 0;
  let x = pts[0]?.x ?? width / 2;
  let y = pts[0]?.y ?? height / 2;
  let vx = 0;
  let vy = 0;
  const damping = 2 * Math.sqrt(stiffness);
  const dt = 1 / fps;
  let k = 0;
  for (let f = 0; f < n; f++) {
    const t = f / fps;
    while (j + 1 < pts.length && pts[j + 1].t <= t) j++;
    const a = pts[j];
    const b = pts[j + 1] ?? a;
    const u = b.t > a.t ? Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t))) : 0;
    const tx = a.x + (b.x - a.x) * u;
    const ty = a.y + (b.y - a.y) * u;
    // Two half steps per frame keep the spring stable at 60 fps.
    for (let h = 0; h < 2; h++) {
      vx += (stiffness * (tx - x) - damping * vx) * (dt / 2);
      vy += (stiffness * (ty - y) - damping * vy) * (dt / 2);
      x += vx * (dt / 2);
      y += vy * (dt / 2);
    }
    while (k + 1 < clicks.length && clicks[k + 1].t <= t) k++;
    const c = clicks[k];
    const age = c && c.t <= t ? t - c.t : Infinity;
    const click = age < clickSec ? { x: c.x, y: c.y, alpha: 0.85 * (1 - age / clickSec) } : null;
    out.push({ x, y, type: a.type === "text" ? "text" : "arrow", click });
  }
  return out;
}

/** sendcmd script for the track: one line per frame where anything moved or changed. Pure. */
export function cursorCommands(track, sprites, fps = 60) {
  const lines = [];
  let prev = null;
  for (const [f, c] of track.entries()) {
    const t = (f / fps).toFixed(4);
    const ar = c.type === "arrow" ? sprites.arrow : null;
    const ib = c.type === "text" ? sprites.text : null;
    const cur = {
      arx: ar ? s1(c.x - ar.hotspot[0]) : HIDE,
      ary: ar ? s1(c.y - ar.hotspot[1]) : HIDE,
      ibx: ib ? s1(c.x - ib.hotspot[0]) : HIDE,
      iby: ib ? s1(c.y - ib.hotspot[1]) : HIDE,
      spx: c.click ? s1(c.click.x - sprites.click.hotspot[0]) : HIDE,
      spy: c.click ? s1(c.click.y - sprites.click.hotspot[1]) : HIDE,
      spa: c.click ? c.click.alpha.toFixed(3) : "0",
    };
    const cmds = [];
    const set = (key, target, opt) => {
      if (!prev || prev[key] !== cur[key]) cmds.push(`${target} ${opt} ${cur[key]}`);
    };
    set("arx", "overlay@ar", "x");
    set("ary", "overlay@ar", "y");
    set("ibx", "overlay@ib", "x");
    set("iby", "overlay@ib", "y");
    set("spx", "overlay@sp", "x");
    set("spy", "overlay@sp", "y");
    set("spa", "colorchannelmixer@sa", "aa");
    if (cmds.length) lines.push(`${t} ${cmds.join(", ")};`);
    prev = cur;
  }
  return lines.join("\n") + "\n";
}

/** Bake the cursor into `input` → `out` (same size, `fps`, audio copied). */
export function bakeCursor(input, telemetry, out, { fps = 60, scale = 1, log = console.log } = {}) {
  const info = probe(input);
  const sprites = JSON.parse(readFileSync(path.join(SPRITES, "sprites.json"), "utf8"));
  const sized = Object.fromEntries(
    Object.entries(sprites).map(([k, v]) => [k, { ...v, hotspot: v.hotspot.map((h) => h * scale), w: Math.round(v.w * scale), h: Math.round(v.h * scale) }]),
  );
  const { samples } = JSON.parse(readFileSync(telemetry, "utf8"));
  const track = cursorTrack(samples, { width: info.width, height: info.height, fps, duration: info.duration });
  const work = `${out}.parts`;
  mkdirSync(work, { recursive: true });
  const cmdFile = path.join(work, "cursor.cmd");
  writeFileSync(cmdFile, cursorCommands(track, sized, fps));
  const sprite = (k) => ["-loop", "1", "-framerate", String(fps), "-i", path.join(SPRITES, sprites[k].file)];
  const sc = (k) => (scale === 1 ? "" : `scale=${sized[k].w}:${sized[k].h},`);
  const graph = [
    `[0:v]fps=${fps},sendcmd=f='${cmdFile.replace(/'/g, "'\\''")}'[v0]`,
    `[3:v]${sc("click")}format=rgba,colorchannelmixer@sa=aa=0[spot]`,
    `[v0][spot]overlay@sp=x=${HIDE}:y=${HIDE}:shortest=1[v1]`,
    `[2:v]${sc("text")}format=rgba[ib]`,
    `[v1][ib]overlay@ib=x=${HIDE}:y=${HIDE}:shortest=1[v2]`,
    `[1:v]${sc("arrow")}format=rgba[ar]`,
    `[v2][ar]overlay@ar=x=${HIDE}:y=${HIDE}:shortest=1,format=yuv420p[v]`,
  ].join(";");
  const t0 = Date.now();
  run([
    "-y", "-i", input, ...sprite("arrow"), ...sprite("text"), ...sprite("click"),
    "-filter_complex", graph, "-map", "[v]", "-map", "0:a?",
    "-c:v", "libx264", "-preset", "faster", "-crf", "15", "-pix_fmt", "yuv420p", "-c:a", "copy", out,
  ]);
  log(`${out}: cursor baked (${track.length} frames, ${samples.length} samples) in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  return { frames: track.length };
}
