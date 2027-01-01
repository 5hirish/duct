// The edit, as data. An agent (or a compiled cut.md / direction.md) writes `edit.json`; this module
// resolves it onto the output timeline and stores it as an OpenTimelineIO file (timeline.otio), the
// engine-neutral source of truth the renderer reads. OTIO is Apache-2.0 (Academy Software Foundation),
// so the same file opens in Kdenlive, DaVinci Resolve or any OTIO tool if a human ever needs to step in.
//
// edit.json (all times in seconds; paths relative to the repo root):
// {
//   "fps": 30,                                  // optional; default = the first source's rate, at 60 or under (`workingRate`)
//   "canvas": [1920, 1080],                     // optional; default = first source's (cropped) size
//   "crossfadeMs": 30,                          // audio crossfade at every join (Ep1 feedback: no clicks)
//   "sources": {
//     "obs": { "path": "public/0004/raw/obs.mp4", "crop": [2560, 1600, 0, 0], "audioStream": 0,
//              "transcript": "public/0004/transcript.json" },
//     "p1": { "path": "public/0004/raw/part1-screen.mp4",
//             "camera": { "path": "public/0004/raw/part1-cam.mp4", "offset": 0 } }   // webcam recorded as its
//   },                                          // own file: a camera layer with no `source` uses it
//                                               // "voice": { "path", "offset" } is a mic recorded as its own
//                                               // file (Duct's recorder), mixed with the recording's sound
//   "ranges": [ { "source": "obs", "start": 12.3, "end": 45.6, "speed": 1, "note": "intro" } ],
//                                               // "mute": true silences a range's voice (a sped-up wait)
//   "camera": { ... }, "screen": { ... }, "background": { ... }, "layout": [ ... ]
//                                               // talking head + screen frame management: lib/layout.mjs
//   "webcam": { "source": "obs", "crop": [1280, 720, 2560, 440], "rect": [1560, 700, 300, 300],
//               "shape": "circle" },        // shorthand for a single static camera state
//   "zooms": [ { "at": { "source": "obs", "word": 812 }, "dur": 4, "rect": [1200, 300, 960, 600] } ],
//                                               // rect in source pixels; "max": 2.4 allows upscaling past the
//                                               // source's pixels; "only": "obs" applies it to that source's pieces;
//                                               // "lead": 0.8 starts it that long before its anchor; "path":
//                                               // [[sec, x, y], ...] moves its focus (e.g. following the cursor)
//   "overlays": [ { "file": "out/0004/cues/c12.mov", "at": { "sec": 33.1 } } ],   // alpha clips
//   "audio": [ { "file": "public/library/sfx/pop.wav", "at": { "source": "obs", "t": 30.2 },
//                "gainDb": -6, "role": "sfx" },
//              { "file": "public/library/music/bed.mp3", "at": { "sec": 0 }, "dur": 60,
//                "gainDb": -18, "role": "music", "duck": true, "fadeIn": 1, "fadeOut": 2 } ],
//   "voiceFilters": "highpass=f=80",            // optional ffmpeg filter chain on the voice bus
//   "loudness": { "i": -14, "tp": -1.5 },
//   "fixes": { "cursor cloud": "Cursor, Claude" }  // optional caption fixes for `retime`; the author's
//                                               // CLI adds its channel's (engine/lib/caption-fixes.mjs)
// }
//
// Anchors (`at`): { "sec": n } is output time. { "source": id, "t": n } is source time, and
// { "source": id, "word": i } is the i-th caption word of that source's transcript. Source-time anchors
// are mapped through the cut, so re-cutting never moves a cue off its word; an anchor that lands in
// removed footage is dropped with a warning.
import { readFileSync } from "node:fs";
import { parseRate, probe, workingRate } from "./ffmpeg.mjs";
import { normalizeLayout } from "./layout.mjs";

const SHIP = "ship"; // our metadata namespace inside OTIO objects

export function loadJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

/** Snap the ranges to the output frame grid and lay them end to end. Pure; exported for tests. */
export function layoutRanges(ranges, fps) {
  let outFrame = 0;
  return ranges.map((r, index) => {
    const speed = r.speed ?? 1;
    if (!(speed > 0)) throw new Error(`Range ${index}: speed must be > 0`);
    const srcStart = Math.round(r.start * fps);
    const srcEnd = Math.round(r.end * fps);
    if (srcEnd <= srcStart) throw new Error(`Range ${index} (${r.start}–${r.end}s) is empty on the ${fps} fps grid`);
    const frames = Math.round((srcEnd - srcStart) / speed);
    const laid = { index, source: r.source, srcStart, srcEnd, speed, outStart: outFrame, frames, note: r.note, mute: Boolean(r.mute) };
    outFrame += frames;
    return laid;
  });
}

/**
 * The stretches of the output a take's camera was switched off for, as `[[from, to]]` in output seconds,
 * earliest first: each laid range's share of its source's `off` stretches (seconds of the source), with two
 * that meet made one. A stretch that was cut out is nowhere, and one a cut runs through is where what is
 * left of it plays. Pure.
 */
export function cameraOff(laid, fps, offBySource) {
  const out = [];
  for (const r of laid) {
    for (const [from, to] of offBySource[r.source] ?? []) {
      const a = Math.max(r.srcStart, Math.round(from * fps));
      const b = Math.min(r.srcEnd, Math.round(to * fps));
      if (b <= a) continue;
      const at = (f) => Math.min(r.outStart + r.frames, r.outStart + Math.round((f - r.srcStart) / r.speed)) / fps;
      const [start, end] = [at(a), at(b)];
      if (end <= start) continue;
      const last = out[out.length - 1];
      if (last && start <= last[1] + 1e-9) last[1] = Math.max(last[1], end);
      else out.push([start, end]);
    }
  }
  return out;
}

/** Output time (seconds) of a source instant, or null when that instant was cut. First occurrence wins. */
export function mapSourceTime(laid, fps, source, t) {
  const f = t * fps;
  for (const r of laid) {
    if (r.source !== source || f < r.srcStart || f >= r.srcEnd) continue;
    return (r.outStart + (f - r.srcStart) / r.speed) / fps;
  }
  return null;
}

/** Caption words ({ text, startMs, endMs, timestampMs }) moved onto the cut. Words whose midpoint was cut are dropped. */
export function retimeCaptions(captions, laid, fps, source) {
  const out = [];
  for (const r of laid) {
    if (r.source !== source) continue;
    const a = r.srcStart / fps;
    const b = r.srcEnd / fps;
    for (const c of captions) {
      const mid = (c.startMs + c.endMs) / 2000;
      if (mid < a || mid >= b) continue;
      const map = (sec) => (r.outStart + (Math.min(Math.max(sec, a), b) - a) * (fps / r.speed)) / fps;
      const startMs = Math.round(map(c.startMs / 1000) * 1000);
      const endMs = Math.round(map(c.endMs / 1000) * 1000);
      // Where its sound ends moves with it: left as it was, it would be a time on the recording's clock
      // beside two on the cut's.
      const heard = c.soundEndMs == null ? {} : { soundEndMs: Math.min(endMs, Math.max(startMs, Math.round(map(c.soundEndMs / 1000) * 1000))) };
      out.push({ ...c, startMs, endMs, ...heard, timestampMs: c.timestampMs == null ? null : Math.round((startMs + endMs) / 2) });
    }
  }
  return out.sort((x, y) => x.startMs - y.startMs);
}

function captionsOf(edit, source, cache) {
  if (cache.has(source)) return cache.get(source);
  const path = edit.sources[source]?.transcript;
  if (!path) throw new Error(`Anchor uses a word of "${source}", but that source has no "transcript"`);
  const caps = loadJson(path).captions;
  cache.set(source, caps);
  return caps;
}

/** Resolve an `at` anchor to output seconds (or null if it was cut). */
export function resolveAnchor(at, ctx) {
  if (at == null) throw new Error("Missing `at` anchor");
  if (typeof at.sec === "number") return at.sec;
  let t = at.t;
  if (typeof at.word === "number") {
    const word = captionsOf(ctx.edit, at.source, ctx.captions)[at.word];
    if (!word) throw new Error(`Word ${at.word} not found in the transcript of "${at.source}"`);
    t = word.startMs / 1000;
  }
  if (typeof t !== "number") throw new Error(`Bad anchor ${JSON.stringify(at)}`);
  return mapSourceTime(ctx.laid, ctx.fps, at.source, t + (at.offset ?? 0));
}

const rt = (value, rate) => ({ OTIO_SCHEMA: "RationalTime.1", rate, value });
const range = (start, dur, rate) => ({ OTIO_SCHEMA: "TimeRange.1", start_time: rt(start, rate), duration: rt(dur, rate) });
const item = (schema, name, sourceRange, extra = {}) => ({
  OTIO_SCHEMA: schema,
  name,
  source_range: sourceRange,
  effects: [],
  markers: [],
  metadata: {},
  enabled: true,
  ...extra,
});
const clip = (name, url, sourceRange, ship) =>
  item("Clip.2", name, sourceRange, {
    media_references: {
      DEFAULT_MEDIA: { OTIO_SCHEMA: "ExternalReference.1", name: "", target_url: url, available_range: null, metadata: {} },
    },
    active_media_reference_key: "DEFAULT_MEDIA",
    metadata: { [SHIP]: ship },
  });
const gap = (frames, rate) => item("Gap.1", "", range(0, frames, rate));
const track = (name, kind, children) => ({
  OTIO_SCHEMA: "Track.1",
  name,
  kind,
  children,
  source_range: null,
  effects: [],
  markers: [],
  metadata: {},
  enabled: true,
});

/** Lay timed items (output frames) onto as few tracks as possible without overlaps. */
function packTracks(items) {
  const tracks = [];
  for (const it of [...items].sort((a, b) => a.start - b.start)) {
    let t = tracks.find((tr) => tr.end <= it.start);
    if (!t) tracks.push((t = { end: 0, items: [] }));
    t.items.push(it);
    t.end = it.start + it.frames;
  }
  return tracks.map((t) => t.items);
}

function itemsToChildren(items, rate, toClip) {
  const children = [];
  let cursor = 0;
  for (const it of items) {
    if (it.start > cursor) children.push(gap(it.start - cursor, rate));
    children.push(toClip(it));
    cursor = it.start + it.frames;
  }
  return children;
}

/** The recording an edit opens on: what sets its size and frame rate when the edit does not. */
export const firstSource = (edit) => edit.sources[edit.ranges[0].source] ?? Object.values(edit.sources)[0];

/** The output's size: the edit's own, or its first recording's (cropped) picture. */
export function canvasOf(edit) {
  if (edit.canvas) return edit.canvas;
  const first = firstSource(edit);
  if (first.crop) return [first.crop[0], first.crop[1]];
  const info = probe(first.path);
  return [info.width, info.height];
}

/** edit.json → OTIO Timeline object with every anchor resolved to output frames. */
export function buildTimeline(edit, { name = "edit" } = {}) {
  const sourceIds = Object.keys(edit.sources ?? {});
  if (!sourceIds.length) throw new Error("edit.json has no sources");
  if (!edit.ranges?.length) throw new Error("edit.json has no ranges");
  // A rate the edit states is the author's own choice. One read from the recording is held to what Duct
  // works at (`workingRate`).
  const stated = edit.fps ?? null;
  const rate = stated === null ? workingRate(probe(firstSource(edit).path).rate) : parseRate(stated);
  const fps = rate.value;
  const canvas = canvasOf(edit);
  for (const r of edit.ranges) if (!edit.sources[r.source]) throw new Error(`Range uses unknown source "${r.source}"`);

  const laid = layoutRanges(edit.ranges, fps);
  const total = laid.reduce((n, r) => n + r.frames, 0);
  const ctx = { edit, laid, fps, captions: new Map() };
  const warnings = [];
  const resolve = (at, what) => {
    const sec = resolveAnchor(at, ctx);
    if (sec == null) warnings.push(`${what} anchored at ${JSON.stringify(at)} falls in cut footage; dropped`);
    return sec;
  };

  const base = laid.map((r) =>
    clip(
      `${r.source} ${(r.srcStart / fps).toFixed(2)}-${(r.srcEnd / fps).toFixed(2)}`,
      edit.sources[r.source].path,
      range(r.srcStart, r.frames, fps),
      { source: r.source, speed: r.speed, srcEnd: r.srcEnd, outStart: r.outStart, frames: r.frames, note: r.note ?? null, mute: r.mute || undefined },
    ),
  );
  // OTIO convention: source_range.duration is the clip's length on the timeline (output frames) and the
  // LinearTimeWarp says how fast it consumes media, so overlays line up in any OTIO tool.
  for (const [i, r] of laid.entries()) {
    if (r.speed !== 1) {
      base[i].effects.push({ OTIO_SCHEMA: "LinearTimeWarp.1", name: "", effect_name: "LinearTimeWarp", time_scalar: r.speed, metadata: {} });
    }
  }

  const overlays = [];
  for (const [i, o] of (edit.overlays ?? []).entries()) {
    const sec = resolve(o.at, `Overlay ${i} (${o.file})`);
    if (sec == null) continue;
    const dur = o.dur ?? probe(o.file).duration;
    const start = Math.round(sec * fps);
    const frames = Math.min(Math.round(dur * fps), total - start);
    if (frames <= 0) continue;
    overlays.push({ start, frames, file: o.file, x: o.x ?? 0, y: o.y ?? 0 });
  }

  const audio = [];
  for (const [i, a] of (edit.audio ?? []).entries()) {
    const sec = resolve(a.at, `Audio ${i} (${a.file})`);
    if (sec == null) continue;
    const dur = a.dur ?? probe(a.file).duration;
    const start = Math.round(sec * fps);
    const frames = Math.min(Math.round(dur * fps), total - start);
    if (frames <= 0) continue;
    audio.push({
      start,
      frames,
      file: a.file,
      role: a.role ?? "sfx",
      gainDb: a.gainDb ?? 0,
      duck: Boolean(a.duck),
      fadeIn: a.fadeIn ?? 0,
      fadeOut: a.fadeOut ?? 0,
    });
  }

  const zooms = [];
  for (const [i, z] of (edit.zooms ?? []).entries()) {
    const sec = resolve(z.at, `Zoom ${i}`);
    if (sec == null) continue;
    // `lead`: the zoom starts this long before its anchor (a click), so a ramp that began in cut footage still plays.
    zooms.push({ start: Math.max(0, sec - (z.lead ?? 0)), dur: z.dur, rect: z.rect, ramp: z.ramp ?? 0.5, ...(z.max ? { max: z.max } : {}), ...(z.only ? { only: z.only } : {}), ...(z.path ? { path: z.path } : {}) });
  }

  const layout = normalizeLayout(edit, canvas);
  if (layout.camera?.source && !edit.sources[layout.camera.source]) throw new Error(`camera.source "${layout.camera.source}" is not a source`);
  if (layout.camera && !layout.camera.source && !sourceIds.some((id) => edit.sources[id].camera))
    throw new Error("camera has no source and no source has a camera file");
  const layoutKeys = [];
  for (const [i, k] of (edit.layout ?? []).entries()) {
    const sec = resolve(k.at, `Layout key ${i}`);
    if (sec == null) continue;
    layoutKeys.push({ start: sec, ease: k.ease ?? 0.5, ...(k.camera ? { camera: k.camera } : {}), ...(k.screen ? { screen: k.screen } : {}) });
  }

  const sources = {};
  for (const id of sourceIds) {
    const s = edit.sources[id];
    const cam = typeof s.camera === "string" ? { path: s.camera } : (s.camera ?? null);
    sources[id] = { path: s.path, crop: s.crop ?? null, aspect: s.aspect ?? null, audioStream: s.audioStream ?? 0, camera: cam && { path: cam.path, offset: cam.offset ?? 0 }, voice: s.voice ? { path: s.voice.path, offset: s.voice.offset ?? 0 } : null };
  }
  // Where a take's camera was switched off while it recorded, the camera is hidden (`planLayout`).
  const hiddenCamera = cameraOff(laid, fps, Object.fromEntries(sourceIds.map((id) => [id, edit.sources[id].camera?.off ?? []])));

  const tracks = [track("V1 base", "Video", base)];
  packTracks(overlays).forEach((items, i) =>
    tracks.push(
      track(
        `V${i + 2} overlay`,
        "Video",
        itemsToChildren(items, fps, (o) => clip(o.file, o.file, range(0, o.frames, fps), { x: o.x, y: o.y })),
      ),
    ),
  );
  tracks.push(
    track(
      "A1 voice",
      "Audio",
      laid.map((r) =>
        clip(r.source, edit.sources[r.source].path, range(r.srcStart, r.frames, fps), {
          source: r.source,
          speed: r.speed,
          srcEnd: r.srcEnd,
        }),
      ),
    ),
  );
  packTracks(audio).forEach((items, i) =>
    tracks.push(
      track(
        `A${i + 2} ${items[0].role}`,
        "Audio",
        itemsToChildren(items, fps, (a) =>
          clip(a.file, a.file, range(0, a.frames, fps), {
            role: a.role,
            gainDb: a.gainDb,
            duck: a.duck,
            fadeIn: a.fadeIn,
            fadeOut: a.fadeOut,
          }),
        ),
      ),
    ),
  );

  const timeline = {
    OTIO_SCHEMA: "Timeline.1",
    name,
    global_start_time: null,
    metadata: {
      [SHIP]: {
        version: 1,
        fps: `${rate.num}/${rate.den}`,
        canvas,
        totalFrames: total,
        crossfadeMs: edit.crossfadeMs ?? 30,
        sources,
        layout,
        layoutKeys,
        ...(hiddenCamera.length ? { cameraOff: hiddenCamera } : {}),
        zooms,
        voiceFilters: edit.voiceFilters ?? null,
        loudness: { i: edit.loudness?.i ?? -14, tp: edit.loudness?.tp ?? -1.5 },
      },
    },
    tracks: { ...item("Stack.1", "tracks", null), children: tracks },
  };
  return { timeline, warnings };
}

/** OTIO Timeline (as written by buildTimeline) → the flat plan the renderer executes. */
export function readTimeline(timeline) {
  const ship = timeline.metadata?.[SHIP];
  if (!ship) throw new Error("Not a timeline written by the edit engine (missing metadata.ship)");
  const rate = parseRate(ship.fps);
  const fps = rate.value;
  const tracks = timeline.tracks.children;
  const baseTrack = tracks.find((t) => t.kind === "Video" && t.name.startsWith("V1"));
  if (!baseTrack) throw new Error("Timeline has no V1 base track");

  let outFrame = 0;
  const ranges = baseTrack.children.map((c, index) => {
    const m = c.metadata[SHIP];
    const srcStart = Math.round(c.source_range.start_time.value);
    const frames = Math.round(c.source_range.duration.value);
    const srcEnd = m.srcEnd ?? srcStart + Math.round(frames * m.speed);
    const r = { index, source: m.source, srcStart, srcEnd, speed: m.speed, outStart: outFrame, frames, mute: Boolean(m.mute) };
    outFrame += frames;
    return r;
  });

  const timed = (t) => {
    const out = [];
    let cursor = 0;
    for (const c of t.children) {
      const frames = Math.round(c.source_range.duration.value);
      if (c.OTIO_SCHEMA.startsWith("Clip")) {
        out.push({ start: cursor, frames, file: c.media_references.DEFAULT_MEDIA.target_url, ...c.metadata[SHIP] });
      }
      cursor += frames;
    }
    return out;
  };
  const overlays = tracks.filter((t) => t.kind === "Video" && !t.name.startsWith("V1")).flatMap(timed);
  const audio = tracks.filter((t) => t.kind === "Audio" && !t.name.startsWith("A1")).flatMap(timed);

  return {
    fps,
    rate,
    canvas: ship.canvas,
    totalFrames: outFrame,
    crossfadeMs: ship.crossfadeMs,
    sources: ship.sources,
    layout: ship.layout,
    layoutKeys: ship.layoutKeys ?? [],
    cameraOff: ship.cameraOff ?? [],
    zooms: ship.zooms,
    voiceFilters: ship.voiceFilters,
    loudness: ship.loudness,
    ranges,
    overlays: overlays.sort((a, b) => a.start - b.start),
    audio: audio.sort((a, b) => a.start - b.start),
  };
}
