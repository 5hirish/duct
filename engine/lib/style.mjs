// Styles: the channel's look and sound, kept out of any one episode so an episode can swap it.
//
// A style (engine/styles/<name>.json) holds two kinds of keys:
// - Look keys, which the renderer reads: fps, canvas, crossfadeMs, background, screen, camera, loudness,
//   voiceFilters. `applyStyle` lays them under an edit.json that names the style ("style": "sky-card"),
//   so anything the edit sets itself wins, key by key.
// - Kit keys, which a format reads when it assembles an episode: music (the bed playlist), sfx (sounds by
//   role: fastForward, join, sting) and cues (which HyperFrames composition plays each gag).
//
// Formats and episodes refer to layout states by role, never by position, so any style that defines the
// same roles drops in: camera "hero" (big, the intro and the outro), "talk" (small, over the demo) and
// "gag" (centre, for a bit); screen "main".
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { run } from "./ffmpeg.mjs";

export const STYLES_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "styles");
const LOOK = ["fps", "canvas", "crossfadeMs", "background", "screen", "camera", "loudness", "voiceFilters"];
const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);

/** Objects merge key by key; arrays and values from `over` replace. Pure. */
export function deepMerge(base, over) {
  if (!isObj(base) || !isObj(over)) return over === undefined ? base : over;
  const out = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = deepMerge(base[k], v);
  return out;
}

/** A style by name (engine/styles/<name>.json) or by path. */
export function loadStyle(ref) {
  const file = /[/\\]|\.json$/.test(ref) ? ref : path.join(STYLES_DIR, `${ref}.json`);
  if (!existsSync(file)) throw new Error(`Unknown style "${ref}" (no ${file})`);
  return JSON.parse(readFileSync(file, "utf8"));
}

/** The edit with its style's look keys underneath it. `override` swaps the style (render --style). Pure apart from reading the style. */
export function applyStyle(edit, override = null) {
  const ref = override ?? edit.style;
  if (!ref) return edit;
  const style = typeof ref === "string" ? loadStyle(ref) : ref;
  const look = Object.fromEntries(LOOK.filter((k) => style[k] !== undefined).map((k) => [k, style[k]]));
  // On a swap, the new style's look replaces the edit's own look keys too: that is what a swap means.
  const merged = override ? deepMerge(edit, look) : deepMerge(look, edit);
  return { ...merged, style: style.name ?? ref };
}

/** A slow, seamless drift loop (20 s at 30 fps, blurred) from a still: how sky-drift.mp4 was made. */
export function driftLoop(image, out, { width = 2560, height = 1440, seconds = 20, blur = 5 } = {}) {
  mkdirSync(path.dirname(out), { recursive: true });
  const n = seconds * 30;
  const p = `2*PI*on/${n}`;
  run([
    "-y", "-loop", "1", "-framerate", "30", "-i", image,
    "-vf", `scale=${Math.round(width * 1.3)}:-2:flags=bicubic,zoompan=z='1.10+0.025*sin(${p})':x='iw/2-(iw/zoom/2)+70*sin(${p})':y='ih/2-(ih/zoom/2)+30*cos(${p})':d=1:s=${width}x${height}:fps=30,gblur=sigma=${blur},format=yuv420p`,
    "-frames:v", String(n), "-c:v", "libx264", "-preset", "slow", "-crf", "20", "-g", "60", out,
  ]);
}

/** Build anything the style's look needs that is generated rather than kept in git (the background loop). */
export function ensureStyleAssets(edit, log = console.log) {
  const bg = edit.background;
  if (bg?.video && bg.from && !existsSync(bg.video)) {
    log(`${bg.video}: missing, building the drift loop from ${bg.from}`);
    driftLoop(bg.from, bg.video, { width: edit.canvas?.[0], height: edit.canvas?.[1] });
  }
  const missing = [...(edit.audio ?? []).map((a) => a.file), ...(edit.overlays ?? []).map((o) => o.file)].filter((f) => f && !existsSync(f));
  if (missing.length) {
    throw new Error(`Missing media: ${[...new Set(missing)].join(", ")}. Library music is not in git: fetch it from the source in public/library/credits.json; cue clips come from the format's assemble step.`);
  }
  return edit;
}
