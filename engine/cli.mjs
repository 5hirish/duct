#!/usr/bin/env node
// ffmpeg-only editing engine: cut list + cues in, finished MP4 out. No vendor services.
//
//   node engine/cli.mjs timeline <edit.json> [--out timeline.otio] [--style name]
//   node engine/cli.mjs render <edit.json|timeline.otio> --out final.mp4 [--encoder hw|hw-h264|x264|draft|youtube] [--batch-sec 60] [--work dir] [--style name]
//   node engine/cli.mjs drift <still.jpg> --out loop.mp4   (a style's slow background loop)
//   node engine/cli.mjs align <media> --transcript <t.json> [--out t.aligned.json] [--precision compressed|full]
//   node engine/cli.mjs cut <cuts.json> --edit <edit.json>
//   node engine/cli.mjs cursor <screen.mp4> --telemetry <x.cursor.json> --out <file> [--scale 1]
//   node engine/cli.mjs blur-bg <camera clip> --out <file> [--sigma 18]
//   node engine/cli.mjs retime <edit.json> --source <id> [--out cut.transcript.json]
//   node engine/cli.mjs gaps <media> [--range a:b] [--gap 250] [--window 10] [--json]
//   node engine/cli.mjs sheet <video> --at 1.5,12,40 --out sheet.jpg [--cols 3] [--width 640]
//
// Formats and rules: engine/README.md. The edit.json schema is documented in lib/timeline.mjs.
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CHANNEL_FIXES, applyCaptionFixes, captionFixes } from "./lib/caption-fixes.mjs";
import { chapterLines, cutMarkdown, keptIntervals, loudness, removedWords, shortPieces, shortenGaps, subtractTrims } from "./lib/cut.mjs";
import { FFMPEG, probe, run, workingRate } from "./lib/ffmpeg.mjs";
import { bakeCursor } from "./lib/cursor.mjs";
import { blurBackground } from "./lib/matte.mjs";
import { render } from "./lib/render.mjs";
import { probeSpeech } from "./lib/speech.mjs";
import { applyStyle, driftLoop, ensureStyleAssets } from "./lib/style.mjs";
import { buildTimeline, layoutRanges, loadJson, mapSourceTime, readTimeline, retimeCaptions } from "./lib/timeline.mjs";

const USAGE = `Usage:
  timeline <edit.json> [--out timeline.otio] [--style name]
  render <edit.json|timeline.otio> --out final.mp4 [--encoder hw|hw-h264|x264|draft|youtube] [--batch-sec 60] [--work dir] [--style name]
  drift <still.jpg> --out loop.mp4       (a style's slow background loop)
  align <media> --transcript <t.json> [--out file] [--precision compressed|full] [--model-dir dir]
                                                     (real word edges, same word indices; ALIGN_PYTHON picks the Python)
  cursor <screen.mp4> --telemetry <x.cursor.json> --out <file> [--scale 1]   (draw the pointer from the recording's cursor data)
  cut <cuts.json> --edit <edit.json>     (writes ranges into edit.json, cut.md and chapters.txt beside cuts.json)
  blur-bg <camera clip> --out <file> [--sigma 18]   (blur behind the person; MATTE_PYTHON picks the Python)
  retime <edit.json> --source <id> [--out file]
  gaps <media> [--range a:b] [--gap 250] [--window 10] [--json]
  sheet <video> --at 1.5,12,40 --out sheet.jpg [--cols 3] [--width 640]`;

function parseArgs(argv) {
  const pos = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next == null || next.startsWith("--")) flags[key] = true;
      else flags[key] = argv[++i];
    } else pos.push(a);
  }
  return { pos, flags };
}

function timelineFrom(file, style = null) {
  if (file.endsWith(".otio")) {
    if (style) throw new Error("--style needs an edit.json, not a timeline.otio");
    return { timeline: loadJson(file), warnings: [] };
  }
  const edit = ensureStyleAssets(applyStyle(loadJson(file), style));
  return buildTimeline(edit, { name: path.basename(path.dirname(path.resolve(file))) });
}

const [cmd, ...rest] = process.argv.slice(2);
const { pos, flags } = parseArgs(rest);

try {
  switch (cmd) {
    case "timeline": {
      if (!pos[0]) throw new Error(USAGE);
      const { timeline, warnings } = timelineFrom(pos[0], flags.style ?? null);
      const out = flags.out ?? path.join(path.dirname(pos[0]), "timeline.otio");
      writeFileSync(out, JSON.stringify(timeline, null, 2) + "\n");
      const plan = readTimeline(timeline);
      warnings.forEach((w) => console.warn(`warning: ${w}`));
      console.log(
        `${out}: ${plan.ranges.length} range(s), ${(plan.totalFrames / plan.fps).toFixed(2)}s, ${plan.overlays.length} overlay(s), ${plan.audio.length} audio item(s), ${plan.zooms.length} zoom(s)`,
      );
      break;
    }
    case "render": {
      if (!pos[0] || !flags.out) throw new Error(USAGE);
      const { timeline, warnings } = timelineFrom(pos[0], flags.style ?? null);
      warnings.forEach((w) => console.warn(`warning: ${w}`));
      render(readTimeline(timeline), {
        out: flags.out,
        work: flags.work,
        encoder: flags.encoder,
        batchSec: flags["batch-sec"] ? Number(flags["batch-sec"]) : 60,
      });
      break;
    }
    case "drift": {
      if (!pos[0] || !flags.out) throw new Error(USAGE);
      driftLoop(pos[0], flags.out);
      console.log(`${flags.out}: drift loop from ${pos[0]}`);
      break;
    }
    case "cursor": {
      if (!pos[0] || !flags.telemetry || !flags.out) throw new Error(USAGE);
      bakeCursor(pos[0], flags.telemetry, flags.out, { scale: flags.scale ? Number(flags.scale) : 1 });
      break;
    }
    case "align": {
      if (!pos[0] || !flags.transcript) throw new Error(USAGE);
      const out = flags.out ?? String(flags.transcript).replace(/(\.transcript)?\.json$/, ".aligned.json");
      const py = process.env.ALIGN_PYTHON || ".venv/bin/python";
      const script = path.join(path.dirname(fileURLToPath(import.meta.url)), "align", "align.py");
      const args = ["-I", script, "--media", pos[0], "--transcript", flags.transcript, "--out", out, "--ffmpeg", FFMPEG];
      if (flags.precision) args.push("--precision", String(flags.precision));
      if (flags["model-dir"]) args.push("--model-dir", String(flags["model-dir"]));
      const res = spawnSync(py, args, {
        stdio: ["ignore", "inherit", "pipe"],
        encoding: "utf8",
      });
      if (res.status !== 0) throw new Error(`align failed (${py}): ${(res.stderr || res.error?.message || "").trim().split("\n").slice(-3).join(" ")}`);
      break;
    }
    case "cut": {
      if (!pos[0] || !flags.edit) throw new Error(USAGE);
      const spec = loadJson(pos[0]);
      const edit = loadJson(flags.edit);
      const src = edit.sources[spec.source];
      if (!src?.transcript) throw new Error(`Source "${spec.source}" has no transcript`);
      // cut owns the ranges of a single-source talk edit; it will not overwrite hand-made ranges it cannot reproduce.
      const foreign = (edit.ranges ?? []).filter((r) => r.source !== spec.source || (r.speed ?? 1) !== 1 || r.note);
      if (foreign.length) throw new Error(`edit.json has ${foreign.length} range(s) cut cannot reproduce (another source, a speed or a note); move them out first`);
      const { captions } = loadJson(src.transcript);
      const why = removedWords(captions, spec);
      const fps = edit.fps ?? workingRate(probe(src.path).rate).value;
      const { env, threshold } = loudness(src.path, src.audioStream ?? 0);
      const shortened = shortenGaps(subtractTrims(keptIntervals(captions, why, env), spec.trims, env), env, threshold, spec.gaps);
      // Pieces under two frames cannot be cut cleanly; drop them out loud and strike their words.
      const { keep, dropped } = shortPieces(shortened, captions, why, 2 / fps);
      for (const d of dropped) {
        d.words.forEach((i) => why.set(i, "short"));
        console.warn(`warning: dropped a ${((d.end - d.start) * 1000).toFixed(0)} ms piece at ${d.start.toFixed(2)}s${d.words.length ? ` ("${d.words.map((i) => captions[i].text).join(" ")}")` : ""}`);
      }
      const ranges = keep.map((r) => ({ source: spec.source, start: +r.start.toFixed(3), end: +r.end.toFixed(3) }));
      const laid = layoutRanges(ranges, fps);
      const outSec = laid.reduce((n, r) => n + r.frames, 0) / fps;
      const srcSec = captions.at(-1).endMs / 1000;
      const counts = {};
      for (const r of why.values()) counts[r] = (counts[r] ?? 0) + 1;
      const fmt = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
      const stats = `Source ${fmt(srcSec)} → cut ${fmt(outSec)} (${ranges.length} ranges). Words removed: ${Object.entries(counts).map(([k, v]) => `${v} ${k}`).join(", ")}.${spec.trims?.length ? ` Untranscribed sounds trimmed: ${spec.trims.length}.` : ""}`;
      // Everything is computed and validated before any file is written, so a failed run changes nothing.
      const chapters = spec.chapters?.length ? chapterLines(spec.chapters, captions, (t) => mapSourceTime(laid, fps, spec.source, t)) : null;
      const page = cutMarkdown(captions, why, { title: spec.title ?? "Cut", stats });
      const dir = path.dirname(pos[0]);
      writeFileSync(flags.edit, JSON.stringify({ ...edit, ranges }, null, 2) + "\n");
      writeFileSync(path.join(dir, "cut.md"), page);
      if (chapters) writeFileSync(path.join(dir, "chapters.txt"), chapters.join("\n") + "\n");
      console.log(stats);
      break;
    }
    case "blur-bg": {
      if (!pos[0] || !flags.out) throw new Error(USAGE);
      const sigma = flags.sigma === undefined ? 18 : Number(flags.sigma);
      if (!(sigma > 0)) throw new Error("--sigma needs a positive number (default 18)");
      blurBackground(pos[0], flags.out, { sigma });
      break;
    }
    case "retime": {
      if (!pos[0] || !flags.source) throw new Error(USAGE);
      const edit = loadJson(pos[0]);
      const { timeline } = buildTimeline(edit);
      const plan = readTimeline(timeline);
      const src = edit.sources[flags.source];
      if (!src?.transcript) throw new Error(`Source "${flags.source}" has no transcript`);
      const t = loadJson(src.transcript);
      const laid = layoutRanges(edit.ranges, plan.fps);
      // Display captions get the ASR fixes; word anchors keep indexing the untouched source transcript.
      const kept = retimeCaptions(t.captions, laid, plan.fps, flags.source);
      const captions = applyCaptionFixes(kept, captionFixes(edit.fixes, CHANNEL_FIXES));
      const out = flags.out ?? path.join(path.dirname(pos[0]), "cut.transcript.json");
      writeFileSync(
        out,
        JSON.stringify({ ...t, retimedFrom: src.transcript, durationSec: plan.totalFrames / plan.fps, text: captions.map((c) => c.text).join(" "), captions }, null, 2) + "\n",
      );
      console.log(`${out}: ${kept.length} of ${t.captions.length} words kept (${captions.length} captions after ASR fixes)`);
      break;
    }
    case "gaps": {
      if (!pos[0]) throw new Error(USAGE);
      const [from, to] = flags.range ? String(flags.range).split(":").map(Number) : [0, null];
      const r = probeSpeech(pos[0], { from, to, gapMs: Number(flags.gap ?? 250), windowMs: Number(flags.window ?? 10) });
      if (flags.json) {
        console.log(JSON.stringify(r, null, 2));
      } else {
        console.log(`floor ${r.floor.toFixed(1)} dBFS, peak ${r.peak.toFixed(1)}, threshold ${r.threshold.toFixed(1)}`);
        if (!r.speechFound) console.log("no speech found (no dynamic range)");
        else {
          console.log(`speech ${r.onset.toFixed(2)}s → ${r.decay.toFixed(2)}s, ${r.gaps.length} gap(s)`);
          for (const g of r.gaps) console.log(`  ${g.start.toFixed(2)}–${g.end.toFixed(2)}  (${(g.duration * 1000).toFixed(0)} ms)`);
        }
      }
      break;
    }
    case "sheet": {
      if (!pos[0] || !flags.at || !flags.out) throw new Error(USAGE);
      const times = String(flags.at).split(",").map(Number);
      const cols = Number(flags.cols ?? Math.min(3, times.length));
      const width = Number(flags.width ?? 640);
      const inputs = times.flatMap((t) => ["-ss", String(t), "-i", pos[0]]);
      const tiles = times.map((t, i) => `[${i}:v]scale=${width}:-2,drawtext=text='${t.toFixed(2)}s':x=10:y=10:fontsize=24:fontcolor=white:box=1:boxcolor=black@0.6[t${i}]`);
      const rows = Math.ceil(times.length / cols);
      const layout = times.map((_, i) => `${(i % cols) === 0 ? "0" : Array.from({ length: i % cols }, (_, k) => `w${k}`).join("+")}_${Math.floor(i / cols) === 0 ? "0" : Array.from({ length: Math.floor(i / cols) }, (_, k) => `h${k * cols}`).join("+")}`).join("|");
      const graph =
        times.length === 1
          ? tiles[0].replace(/\[t0\]$/, "[out]")
          : `${tiles.join(";")};${times.map((_, i) => `[t${i}]`).join("")}xstack=inputs=${times.length}:layout=${layout}:fill=black[out]`;
      run([...inputs, "-filter_complex", graph, "-map", "[out]", "-frames:v", "1", flags.out]);
      console.log(`${flags.out}: ${times.length} frame(s), ${cols}x${rows}`);
      break;
    }
    default:
      console.log(USAGE);
      process.exit(cmd ? 1 : 0);
  }
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
