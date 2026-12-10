// Format: tech demo. A screen recording (in one or more parts) talked over, assembled into edit.json.
//
// What the format adds on top of each part's `edit cut` ranges, all of it driven by the episode's data
// and the style's kit (engine/lib/style.mjs), so the same episode renders in any style:
// - Parts joined in order; a zoom-cut join between two parts (hold the last click zoom to the cut, open
//   the next part zoomed on the same thing and ease out), with the style's join sound.
// - Long waits (an agent thinking, a page loading) played sped up and muted under the style's
//   fast-forward cue, with its fast-forward sounds.
// - Each part's zooms (at clicks, from the recorder's click track or written by hand), minus any that
//   start inside a wait.
// - An optional verbal-tic supercut with the style's word-count cue and sting, and the camera on "gag".
// - Music beds from the style's playlist, back to back with crossfades, stopped for every gag.
//
// Cue clips are HyperFrames compositions rendered with --alpha through hyperframes/tools/motion.mjs, which
// needs Chrome: run the episode's assemble script outside the sandbox the first time a cue changes.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { layoutRanges } from "../lib/timeline.mjs";
import { loadStyle } from "../lib/style.mjs";

const read = (p) => JSON.parse(readFileSync(p, "utf8"));
const r3 = (x) => +x.toFixed(3);

/** Render a cue composition with variables to `out`, unless the same variables already made it. */
export function renderCue(composition, variables, out) {
  const stamp = `${out}.vars.json`;
  const key = JSON.stringify({ composition, variables });
  if (existsSync(out) && existsSync(stamp) && readFileSync(stamp, "utf8") === key) return out;
  mkdirSync(path.dirname(out), { recursive: true });
  const res = spawnSync(
    "npm",
    ["--prefix", "hyperframes", "run", "-s", "render", "--", composition, "--alpha", "--format", "mov", "--variables", JSON.stringify(variables), "--out", path.resolve(out)],
    { stdio: "inherit" },
  );
  if (res.status !== 0) throw new Error(`${composition}: cue render failed (needs Chrome; run outside the sandbox)`);
  writeFileSync(stamp, key);
  return out;
}

/**
 * Build the edit. `ep`:
 *   title, style ("sky-card"), out (cue folder, e.g. "out/0004/cues"), fixes (on top of the parts'),
 *   parts:   [{ id, cut: "public/0004/part1/edit.json", source: { path, crop, aspect, audioStream, transcript, camera },
 *              screen: { width, height }, zooms }],                 (zooms: a list, or a JSON file of one, in
 *                                                                   lib/timeline.mjs's shape with `at.t` in source seconds)
 *   waits:   [{ source, start, end, caption }]                     (source seconds, cut out by the part's cuts.json)
 *   join:    { from, near, cutAt, to, focus: [fx, fy], scale }    (the zoom-cut between two parts)
 *   supercut:{ file, word, count, line1, line2, under: { source, t } }   (clips: [{ source, start, end, at }], total)
 *   layout:  [{ at, camera: "talk" | "hero" | ..., ease }]         (beats by role; the format adds "gag")
 */
export function techDemo(ep) {
  const style = loadStyle(ep.style);
  const FPS = style.fps ?? 60;
  const ffCue = style.cues?.fastForward;
  const ffFrames = Math.round((ffCue?.seconds ?? 4) * FPS);

  // Parts, in order, with each wait played sped up just before the first range after it.
  const ranges = [];
  const firstOf = {};
  const fixes = {};
  const waits = (ep.waits ?? []).map((w) => ({ ...w }));
  for (const part of ep.parts) {
    const cut = read(part.cut);
    Object.assign(fixes, cut.fixes);
    for (const r of cut.ranges) {
      for (const w of waits) {
        if (!w.placed && w.source === part.id && r.start >= w.end - 0.5) {
          const span = Math.round(w.end * FPS) - Math.round(w.start * FPS);
          w.index = ranges.length;
          ranges.push({ source: part.id, start: w.start, end: w.end, speed: span / ffFrames, mute: true, note: "wait (fast-forward)" });
          w.placed = true;
        }
      }
      firstOf[part.id] ??= ranges.length;
      ranges.push({ ...r, source: part.id });
    }
  }
  const unplaced = waits.filter((w) => !w.placed);
  if (unplaced.length) throw new Error(`Wait(s) with no range after them: ${unplaced.map((w) => `${w.source} ${w.start}`).join(", ")}`);

  // The supercut, then a muted stretch under its end card (the overlay covers the whole frame).
  const sc = ep.supercut ? read(ep.supercut.file) : null;
  const lastTalk = ranges.length;
  if (sc) {
    for (const c of sc.clips) ranges.push({ source: c.source, start: c.start, end: c.end, note: `${ep.supercut.word} (${c.source} #${c.word})` });
    const card = (style.cues?.wordCount?.seconds ?? 14.2) - sc.total;
    const u = ep.supercut.under;
    ranges.push({ source: u.source, start: u.t, end: u.t + card, mute: true, note: "under the end card" });
  }

  const laid = layoutRanges(ranges, FPS);
  const outSec = (i) => laid[i].outStart / FPS;
  const endSec = (i) => (laid[i].outStart + laid[i].frames) / FPS;
  const ffIdx = waits.map((w) => w.index).sort((a, b) => a - b);
  const superStart = sc ? outSec(lastTalk) : endSec(laid.length - 1);

  // Music: the playlist back to back, crossfaded, stopped for each fast-forward and the supercut.
  const music = [];
  const m = style.music;
  if (m?.playlist?.length) {
    let track = 0;
    const fill = (from, to) => {
      let t = from;
      while (to - t > m.crossfade) {
        const { file, dur: len } = m.playlist[track++ % m.playlist.length];
        const dur = Math.min(len, to - t);
        music.push({ file, at: { sec: r3(t) }, dur: r3(dur), gainDb: m.gainDb, role: "music", duck: true, fadeIn: t === from ? m.fadeIn : m.crossfade, fadeOut: m.crossfade });
        t += dur - m.crossfade;
      }
    };
    let t = 0;
    for (const i of ffIdx) {
      fill(t, outSec(i));
      t = endSec(i);
    }
    fill(t, superStart);
  }

  // Zooms: each part's own, minus those inside a wait; then the join.
  const inWait = (z) => waits.some((w) => z.at.source === w.source && z.at.t > w.start - 1 && z.at.t < w.end + 1);
  const zoomsOf = (p) => (typeof p.zooms === "string" ? read(p.zooms) : p.zooms ?? []).map((z) => ({ ...z, at: { ...z.at, source: p.id } }));
  const zooms = ep.parts.flatMap(zoomsOf).filter((z) => !inWait(z));
  let joinAt = null;
  if (ep.join) {
    const j = ep.join;
    const held = zooms.find((z) => z.at.source === j.from && Math.abs(z.at.t - j.near) < 0.3);
    if (held) Object.assign(held, { dur: r3(j.cutAt - (held.at.t - (held.lead ?? 0)) + 0.6), only: j.from, note: `${held.note} (held to the join)` });
    joinAt = outSec(firstOf[j.to]);
    const { width: W, height: H } = ep.parts.find((p) => p.id === j.to).screen;
    const w = Math.round(W / j.scale);
    const h = Math.round(H / j.scale);
    const [fx, fy] = [j.focus[0] * W, j.focus[1] * H];
    zooms.push({ at: { sec: r3(joinAt - 0.45) }, dur: 0.9, ramp: 0.45, max: j.scale, only: j.to, rect: [Math.round(fx - W / j.scale / 2), Math.round(fy - H / j.scale / 2), w, h], note: "join: ease out of the post" });
  }

  // Cues and sounds.
  const overlays = [];
  const audio = [...music];
  ffIdx.forEach((i, k) => {
    const w = waits.find((x) => x.index === i);
    const vars = { speed: `×${Math.round(ranges[i].speed)}`, elapsed: Math.round(w.end - w.start), caption: w.caption };
    overlays.push({ file: renderCue(ffCue.composition, vars, `${ep.out}/ff-${k + 1}.mov`), at: { sec: outSec(i) } });
  });
  for (const s of style.sfx?.fastForward ?? []) for (const i of ffIdx) audio.push({ file: s.file, at: { sec: outSec(i) }, gainDb: s.gainDb, role: "sfx" });
  if (joinAt != null && style.sfx?.join) audio.push({ file: style.sfx.join.file, at: { sec: joinAt - (style.sfx.join.lead ?? 0) }, gainDb: style.sfx.join.gainDb, role: "sfx" });
  if (sc) {
    const s = ep.supercut;
    const vars = { word: s.word, count: s.count, line1: s.line1, line2: s.line2, hits: sc.clips.map((c) => c.at).join(","), total: sc.total };
    overlays.push({ file: renderCue(style.cues.wordCount.composition, vars, `${ep.out}/word-count.mov`), at: { sec: superStart } });
    if (style.sfx?.sting) audio.push({ file: style.sfx.sting.file, at: { sec: superStart + sc.total + (style.sfx.sting.delay ?? 0) }, gainDb: style.sfx.sting.gainDb, role: "sfx" });
  }

  const edit = {
    title: ep.title,
    style: ep.style,
    sources: Object.fromEntries(ep.parts.map((p) => [p.id, p.source])),
    ranges,
    zooms,
    layout: [...(ep.layout ?? []), ...(sc ? [{ at: { sec: superStart }, camera: "gag", ease: 0.4 }] : [])],
    overlays,
    audio,
    fixes: { ...fixes, ...ep.fixes },
  };
  const total = endSec(laid.length - 1);
  const mmss = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
  const summary = `${ranges.length} ranges, ${zooms.length} zooms, ${mmss(total)}; ${ep.join ? `${ep.join.to} at ${mmss(joinAt)}, ` : ""}waits at ${ffIdx.map((i) => mmss(outSec(i))).join(", ") || "none"}${sc ? `, supercut at ${mmss(superStart)}` : ""}; ${music.length} music beds; style ${ep.style}`;
  return { edit, summary };
}
