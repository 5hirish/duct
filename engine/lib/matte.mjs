// Background removal for the camera layer. A matte is a greyscale video (white = keep) covering only the
// stretches of source time where a camera state with `removeBg` is on screen, so a 50-minute episode
// mattes seconds or minutes, not the whole recording. Mattes are cached by source, span and backend.
//
// Backends (camera.matte.backend):
//   "mediapipe" (default)  MediaPipe selfie segmentation (Apache-2.0), runs locally on the CPU.
//                          Needs Python with `pip install -r engine/matte/requirements.txt`.
//   "chromakey"            ffmpeg chroma key for a green/blue screen: { "color": "0x00FF00", "similarity": 0.15, "blend": 0.05 }
//   "command"              any tool: { "command": "my-matte {input} {start} {duration} {crop} {out}" }
//                          It must write a greyscale video of the cropped camera for that span.
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, renameSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FFMPEG, FFPROBE, probe, probeArgs, run } from "./ffmpeg.mjs";
import { needsMatte } from "./layout.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MATTE_DIR = path.resolve(HERE, "..", "matte");
/** Longest side of the matte; it is scaled back up to the camera crop (mattes are soft, so this is plenty). */
const MATTE_SIZE = 512;

/** Source-time spans that need a matte, padded and merged. Pure. */
export function matteSpans(plan, segments, pad = 0.5) {
  const cam = plan.layout?.camera;
  if (!cam) return [];
  const fps = plan.fps;
  const spans = [];
  for (const sg of segments.camera) {
    if (!needsMatte(cam, sg)) continue;
    for (const r of plan.ranges) {
      if (r.source !== cam.source) continue;
      const o0 = r.outStart / fps;
      const o1 = (r.outStart + r.frames) / fps;
      const a = Math.max(o0, sg.t0);
      const b = Math.min(o1, sg.t1);
      if (b <= a) continue;
      const toSrc = (t) => r.srcStart / fps + (t - o0) * r.speed;
      spans.push({ source: r.source, start: Math.max(0, toSrc(a) - pad), end: toSrc(b) + pad });
    }
  }
  spans.sort((x, y) => (x.source === y.source ? x.start - y.start : x.source < y.source ? -1 : 1));
  const merged = [];
  for (const sp of spans) {
    const last = merged[merged.length - 1];
    if (last && last.source === sp.source && sp.start <= last.end) last.end = Math.max(last.end, sp.end);
    else merged.push({ ...sp });
  }
  return merged.map((m) => ({ ...m, start: Number(m.start.toFixed(3)), end: Number(m.end.toFixed(3)) }));
}

function matteSize(cropW, cropH) {
  const k = Math.min(1, MATTE_SIZE / Math.max(cropW, cropH));
  return [Math.max(2, Math.round((cropW * k) / 2) * 2), Math.max(2, Math.round((cropH * k) / 2) * 2)];
}

function runBackend(cfg, { input, start, duration, crop, out }) {
  const [cw, ch, cx, cy] = crop;
  const [mw, mh] = matteSize(cw, ch);
  const backend = cfg.backend ?? "mediapipe";
  if (backend === "chromakey") {
    run([
      "-ss", String(start), "-t", String(duration), "-i", input,
      "-vf", `crop=${cw}:${ch}:${cx}:${cy},scale=${mw}:${mh},chromakey=color=${cfg.color ?? "0x00FF00"}:similarity=${cfg.similarity ?? 0.15}:blend=${cfg.blend ?? 0.05},format=yuva420p,alphaextract`,
      "-an", "-c:v", "ffv1", out,
    ]);
    return;
  }
  if (backend === "mediapipe") {
    const py = process.env.MATTE_PYTHON || "python3";
    const res = spawnSync(
      py,
      [
        path.join(MATTE_DIR, "mediapipe_matte.py"),
        "--input", input, "--start", String(start), "--duration", String(duration),
        "--crop", `${cw}:${ch}:${cx}:${cy}`, "--size", `${mw}:${mh}`, "--out", out,
        "--model", cfg.model ?? path.join(MATTE_DIR, "models", "selfie_segmenter.tflite"),
        "--ffmpeg", FFMPEG,
      ],
      { encoding: "utf8", stdio: ["ignore", "inherit", "pipe"] },
    );
    if (res.status !== 0) {
      throw new Error(
        `MediaPipe matte failed (${res.status}). Install it with: ${py} -m pip install -r engine/matte/requirements.txt\n${(res.stderr || "").slice(-1500)}`,
      );
    }
    return;
  }
  if (backend === "command") {
    if (!cfg.command) throw new Error('matte backend "command" needs a "command" template');
    const cmd = cfg.command
      .replaceAll("{input}", JSON.stringify(input))
      .replaceAll("{start}", String(start))
      .replaceAll("{duration}", String(duration))
      .replaceAll("{crop}", `${cw}:${ch}:${cx}:${cy}`)
      .replaceAll("{out}", JSON.stringify(out));
    const res = spawnSync(cmd, { shell: true, stdio: "inherit" });
    if (res.status !== 0) throw new Error(`matte command failed (${res.status}): ${cmd}`);
    return;
  }
  throw new Error(`Unknown matte backend "${backend}" (mediapipe | chromakey | command)`);
}

/** Make sure every needed matte exists; returns [{ source, start, end, file }]. */
export function ensureMattes(plan, segments, { work, log = console.log }) {
  const cam = plan.layout?.camera;
  const spans = matteSpans(plan, segments);
  if (!spans.length) return [];
  const cfg = cam.matte ?? { backend: "mediapipe" };
  return spans.map((sp) => {
    const src = plan.sources[sp.source];
    const info = probe(src.path);
    const end = Math.min(sp.end, info.duration || sp.end);
    const st = statSync(src.path);
    const key = createHash("sha1")
      .update(JSON.stringify({ src: [path.resolve(src.path), st.size, Math.round(st.mtimeMs)], start: sp.start, end, crop: cam.crop, cfg }))
      .digest("hex")
      .slice(0, 16);
    const file = path.join(work, `matte-${sp.source}-${key}.mkv`);
    if (!existsSync(file)) {
      const t0 = Date.now();
      const tmp = `${file}.part.mkv`;
      rmSync(tmp, { force: true });
      runBackend(cfg, { input: src.path, start: sp.start, duration: Number((end - sp.start).toFixed(3)), crop: cam.crop, out: tmp });
      renameSync(tmp, file);
      log(`matte ${sp.source} ${sp.start.toFixed(1)}–${end.toFixed(1)}s (${cfg.backend ?? "mediapipe"}) in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    }
    return { source: sp.source, start: sp.start, end, file };
  });
}

/**
 * The frame rate to make a camera clip constant at. Webcam and screen-recorder files are often variable frame
 * rate, where r_frame_rate is a timebase (1000/1) or 0/0; the average rate is the real one. Falls back to 30.
 */
export function cfrRate(input) {
  const outp = execFileSync(FFPROBE, probeArgs(["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=avg_frame_rate,r_frame_rate", "-of", "json"], input), { encoding: "utf8" });
  const st = JSON.parse(outp).streams?.[0] ?? {};
  for (const r of [st.avg_frame_rate, st.r_frame_rate]) {
    const [n, d] = String(r ?? "0/0").split("/").map(Number);
    const v = d ? n / d : 0;
    if (v >= 1 && v <= 120) return Number(v.toFixed(3));
  }
  return 30;
}

/**
 * Blur everything behind the person in a camera clip (Zoom-style background blur) and write a new clip of
 * the same length, for tools that composite the camera themselves (a screen recorder's project, say).
 * The clip is first made constant-frame-rate so the matte and the picture stay frame-aligned.
 */
export function blurBackground(input, out, { sigma = 18, encoder = ["-c:v", "libx264", "-preset", "medium", "-crf", "16"], cfg = { backend: "mediapipe" }, log = console.log } = {}) {
  const info = probe(input);
  if (!info.width) throw new Error(`${input}: no video stream`);
  const work = `${out}.parts`;
  rmSync(work, { recursive: true, force: true });
  const cfr = path.join(work, "cfr.mkv");
  const matte = path.join(work, "matte.mkv");
  mkdirSync(work, { recursive: true });
  const t0 = Date.now();
  const fps = cfrRate(input);
  run(["-y", "-i", input, "-map", "0:v:0", "-vf", `fps=${fps}`, "-c:v", "libx264", "-preset", "fast", "-crf", "12", "-pix_fmt", "yuv420p", cfr]);
  const dur = probe(cfr).duration;
  runBackend(cfg, { input: cfr, start: 0, duration: dur, crop: [info.width, info.height, 0, 0], out: matte });
  log(`matte ${dur.toFixed(1)}s in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  const graph =
    `[0:v]split[fg0][bg0];[bg0]gblur=sigma=${sigma}[bg];` +
    `[1:v]scale=${info.width}:${info.height}:flags=bicubic,format=gray[m];` +
    `[fg0][m]alphamerge[fg];[bg][fg]overlay=format=auto,format=yuv420p[v]`;
  run(["-y", "-i", cfr, "-i", matte, "-i", input, "-filter_complex", graph, "-map", "[v]", "-map", "2:a?", ...encoder, "-c:a", "copy", out]);
  rmSync(work, { recursive: true, force: true });
  log(`${out}: background blurred (sigma ${sigma}) in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}
