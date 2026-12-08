#!/usr/bin/env node
// The render helper: the only door from the desktop shell into the engine.
//
// The author's command line (cli.mjs) trusts whoever types it. This does not. The shell starts it for
// one job, says which folder the person attached (`--root`, from the shell's own grant, never from the
// page), and writes one JSON request to stdin. The helper answers on stdout, one JSON object per line:
//
//   {"event":"progress","stage":"video","done":1800,"total":7200}     as it goes
//   {"event":"log","message":"batch 2: 60.0s rendered in 41.3s"}
//   {"event":"done","result":{ ... }}                                 last line of a job that worked
//   {"event":"error","code":"refused","where":"edit.camera.filter","message":"..."}   and exit 1
//
// Jobs:
//   version                          what this helper is and what it can do
//   probe   { path }                 a recording's length, size, frame rate and audio streams
//   audio   { path, stream? }        the recording's voice as small MP3 pieces, for speech-to-text
//   render  { edit, out, encoder? }  the edit plan to a video file
//
// Three rules hold for every job, and lib/guard.mjs is where they are kept:
//   - it reads and writes only inside the attached folder (its own working files go in `.duct/` there);
//   - it takes a plan, never ffmpeg arguments, and refuses any key it does not know;
//   - it never replaces a file: a render goes to a name that is not taken yet.
//
// It cannot be cancelled from inside: ffmpeg runs to the end of each step before this program hears
// anything. The shell cancels by ending the helper's whole process group, and the next render picks up
// from the batches that finished (they are cached by content).
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, renameSync, rmSync, statSync, writeSync } from "node:fs";
import path from "node:path";
import { ENCODERS, PlanError, VIDEO_EXT, AUDIO_EXT, existingFile, guardEdit, guardOutput, resolveRoot, workDir } from "./lib/guard.mjs";
import { hasFfmpeg, parseRate, probe, run, setSafeInputs } from "./lib/ffmpeg.mjs";
import { render } from "./lib/render.mjs";
import { applyStyle, loadStyle, lookFiles, withAssets } from "./lib/style.mjs";
import { buildTimeline, readTimeline } from "./lib/timeline.mjs";
import { planChunks } from "./transcribe/openrouter-stt.mjs";

/** The request and answer shapes this helper speaks. The shell refuses a helper whose number it does not know. */
export const PROTOCOL = 1;
export const JOBS = ["version", "probe", "audio", "render"];

const hash = (value) => createHash("sha1").update(JSON.stringify(value)).digest("hex").slice(0, 16);
const relative = (root, file) => path.relative(root, file).split(path.sep).join("/");

function fields(req, where, allowed) {
  if (req === null || typeof req !== "object" || Array.isArray(req)) throw new PlanError(where, "must be an object");
  for (const k of Object.keys(req)) if (!allowed.includes(k)) throw new PlanError(`${where}.${k}`, "is not a key the helper knows");
  return req;
}

function probeJob(req, { root }) {
  fields(req, "request", ["path"]);
  const file = existingFile(root, req.path, "path", [...VIDEO_EXT, ...AUDIO_EXT]);
  const info = probe(file);
  return {
    path: relative(root, file),
    seconds: info.duration,
    width: info.width,
    height: info.height,
    fps: info.rate ? Number(parseRate(info.rate).value.toFixed(3)) : null,
    audioStreams: info.audioStreams,
    bytes: statSync(file).size,
  };
}

// Speech-to-text takes at most five minutes and 25 MB a request, so the voice goes out in pieces that
// overlap by a second and a half (a word cut at an edge is whole in the neighbour). 16 kHz mono at
// 48 kbit/s is what the transcripts behind the cut list were made from; a five-minute piece is 1.8 MB.
function audioJob(req, { root, emit }) {
  fields(req, "request", ["path", "stream"]);
  const file = existingFile(root, req.path, "path", [...VIDEO_EXT, ...AUDIO_EXT]);
  const stream = req.stream ?? 0;
  if (!Number.isInteger(stream) || stream < 0 || stream > 31) throw new PlanError("stream", "must be a whole number from 0 to 31");
  const info = probe(file);
  if (stream >= info.audioStreams) throw new PlanError("stream", `the recording has ${info.audioStreams} audio stream(s)`, "no_audio");
  const st = statSync(file);
  const dir = workDir(root, "audio", hash([file, st.size, Math.round(st.mtimeMs), stream]));
  const chunks = planChunks(info.duration);
  const out = [];
  for (const c of chunks) {
    const target = path.join(dir, `piece-${String(c.index).padStart(3, "0")}.mp3`);
    let made = true;
    try {
      lstatSync(target);
    } catch {
      made = false;
    }
    if (!made) {
      const tmp = `${target}.part.mp3`;
      run(["-ss", String(c.start), "-t", String(c.duration), "-i", file, "-map", `0:a:${stream}`, "-vn", "-ar", "16000", "-ac", "1", "-c:a", "libmp3lame", "-b:a", "48k", tmp]);
      renameSync(tmp, target);
    }
    out.push({ index: c.index, file: relative(root, target), start: c.start, seconds: c.duration, ownStart: c.ownStart, ownEnd: c.ownEnd, last: c.last });
    emit({ event: "progress", stage: "audio", done: c.index + 1, total: chunks.length });
  }
  return { path: relative(root, file), seconds: info.duration, pieces: out };
}

function renderJob(req, { root, assets, emit }) {
  fields(req, "request", ["edit", "out", "encoder"]);
  const encoder = req.encoder ?? (process.platform === "darwin" ? "hw" : "x264");
  if (!ENCODERS.includes(encoder)) throw new PlanError("encoder", `must be one of ${ENCODERS.join(", ")}`);
  let edit = guardEdit(req.edit, { root });
  const hasCamera = Boolean(edit.camera || edit.webcam || Object.values(edit.sources).some((s) => s.camera));

  // The style is ours, not the plan's: the plan only names it. Its library files come from the asset
  // folder the shell points at; a look that needs one that is not there is refused before any work.
  if (edit.style) {
    let style = loadStyle(edit.style);
    const needs = lookFiles(style);
    if (needs.length && !assets) throw new PlanError("edit.style", `"${edit.style}" needs files that are not on this computer yet`, "no_assets");
    if (assets) style = withAssets(style, assets);
    for (const f of lookFiles(style)) {
      try {
        if (!statSync(f).isFile()) throw new Error("not a file");
      } catch {
        throw new PlanError("edit.style", `"${edit.style}" needs files that are not on this computer yet`, "no_assets");
      }
    }
    // The author keeps a still and builds the moving background from it; the helper is handed the built one.
    if (style.background?.from) delete style.background.from;
    // Every style places a talking head. A recording without one keeps the rest of the look.
    if (!hasCamera) delete style.camera;
    edit = applyStyle({ ...edit, style });
  }

  if (edit.camera && !Object.keys(edit.camera.states ?? {}).length) throw new PlanError("edit.camera.states", "a camera needs at least one state, its own or its style's");
  // Last of the checks, because it makes the output's folder: a refused plan leaves nothing behind.
  const out = guardOutput(root, req.out);
  const { timeline, warnings } = buildTimeline(edit, { name: path.basename(out, path.extname(out)) });
  const plan = readTimeline(timeline);
  // One working folder per set of recordings, so a second render of the same recording reuses every
  // batch the first one finished, whatever the two outputs are called.
  const work = workDir(root, "render", hash(Object.values(edit.sources).map((s) => s.path).sort()));
  const tmp = path.join(work, `out-${hash([out, Date.now()])}${path.extname(out)}`);
  let summary;
  try {
    summary = render(plan, {
      out: tmp,
      work,
      encoder,
      log: (message) => emit({ event: "log", message }),
      progress: (p) => emit({ event: "progress", ...p }),
    });
    // Looked at again here, because a render takes minutes and the name could have been taken meanwhile.
    guardOutput(root, req.out);
    renameSync(tmp, out);
  } finally {
    rmSync(tmp, { force: true });
  }
  return {
    out: relative(root, out),
    seconds: summary.seconds,
    batches: summary.batches,
    rendered: summary.rendered,
    elapsed: summary.elapsed,
    loudness: summary.loudness,
    warnings: [...warnings, ...summary.warnings],
  };
}

function parseFlags(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const m = /^--(root|assets)$/.exec(argv[i]);
    if (!m || argv[i + 1] === undefined) throw new PlanError("arguments", `unexpected ${argv[i]}`, "bad_request");
    flags[m[1]] = argv[++i];
  }
  return flags;
}

/**
 * Run one job. `argv` is [job, ...flags], `stdin` the request text, `emit` receives each event.
 * Returns the exit code. Never throws: every failure is an `error` event.
 */
export function runJob(argv, stdin, emit) {
  try {
    const [job, ...rest] = argv;
    if (!JOBS.includes(job)) throw new PlanError("job", `must be one of ${JOBS.join(", ")}`, "bad_request");
    if (job === "version") {
      emit({ event: "done", result: { protocol: PROTOCOL, jobs: JOBS, encoders: ENCODERS, ffmpeg: hasFfmpeg() } });
      return 0;
    }
    const flags = parseFlags(rest);
    if (!hasFfmpeg()) throw new PlanError("ffmpeg", "ffmpeg is not installed where the helper can find it", "no_ffmpeg");
    const root = resolveRoot(flags.root);
    const assets = flags.assets === undefined ? null : resolveRoot(flags.assets);
    let req;
    try {
      req = JSON.parse(stdin);
    } catch {
      throw new PlanError("request", "is not JSON", "bad_request");
    }
    setSafeInputs(true);
    const ctx = { root, assets, emit };
    const result = job === "probe" ? probeJob(req, ctx) : job === "audio" ? audioJob(req, ctx) : renderJob(req, ctx);
    emit({ event: "done", result });
    return 0;
  } catch (err) {
    if (err instanceof PlanError) emit({ event: "error", code: err.code, where: err.where, message: err.message });
    else emit({ event: "error", code: "failed", where: null, message: String(err?.message ?? err).slice(-4000) });
    return 1;
  } finally {
    setSafeInputs(false);
  }
}

/** One line on stdout, written before the next step starts (ffmpeg blocks this program for minutes). */
function writeLine(event) {
  const line = Buffer.from(`${JSON.stringify(event)}\n`);
  for (let at = 0; at < line.length; ) {
    try {
      at += writeSync(1, line, at);
    } catch (err) {
      if (err.code !== "EAGAIN") throw err;
    }
  }
}

if (import.meta.main ?? process.argv[1]?.endsWith("helper.mjs")) {
  const argv = process.argv.slice(2);
  const stdin = argv[0] === "version" ? "" : readFileSync(0, "utf8");
  process.exitCode = runJob(argv, stdin, writeLine);
}
