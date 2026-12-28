// A take made by Duct's own recorder is a video and the files beside it: the voice alone, the camera
// alone, and `<name>.take.json`, which says which files those are and how far apart they began
// (`take_notes` in desktop/src-tauri/src/recorder/mod.rs writes it).
//
//   { "version": 1, "video": "a.mp4",
//     "voice":  { "file": "a.voice.mp4",  "startsAfterMs": 78,
//                 "then": [{ "file": "a.voice-2.mp4", "startsAfterMs": 31250 }] },
//     "camera": { "file": "a.camera.mov", "startsAfterMs": -412, "off": [[95000, 131400]] },
//     "clicks": [{ "ms": 1250, "x": 812, "y": 403 }, ...],
//     "marks": [42000, 118500],
//     "pauses": [61200],
//     "soundOff": [[30100, 48900]] }
//
// `clicks` are milliseconds into the video and the video's own pixels; they are where zooms are suggested
// (lib/zooms.mjs). No list means clicks were not listened for. `marks` are the moments the person marked
// while recording, in milliseconds into the video: places to come back to, which change nothing by
// themselves. No list means none were made. `pauses` are where the take was paused, in milliseconds into
// the video. The recorder has already joined the stretches into the one video, with the pause in none of
// its files, so nothing here reads them: they are written down for whoever wants to know where two
// stretches meet. `soundOff` is the same kind of note: the stretches the computer's sound was switched off
// for while recording, from and to. The video is silent there and holds nothing of what played.
// A voice has more than one file when the mic was muted while recording: muting ends a file and unmuting
// begins the next (`then`, in the order they were begun), so what was said meanwhile is in none of them.
// The helper lays them on the first one's clock, with silence where the mic was muted, and everything
// after that hears one voice (`joinedVoice`).
// A camera has `off` when it was switched off while recording: the stretches of the video it was off
// for, from and to, in milliseconds. Its file is still one file, with the picture standing still through
// them, so the render hides the camera there (`cameraOff` in lib/timeline.mjs).
// A plan still names one recording, the video. The helper looks here for the rest, so a take is cut
// with its voice and its camera without the page knowing they are separate files.
//
// The take file is a file in someone's folder, so it is read like a plan, not like our own data: it
// names files by name only, beside the video, and each one goes through the same guard as any path.
// A take file that cannot be read is no take file: the video is still a video.
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { VIDEO_EXT, existingFile } from "./guard.mjs";

/** The take file's format this engine reads. A newer one is left alone rather than half understood. */
const VERSION = 1;
// A click is about 30 bytes, so this is hours of clicking.
const MAX_BYTES = 4 * 1024 * 1024;
const MAX_GAP_MS = 600_000;
// MAX_CLICKS in the recorder: past it the file was not written by Duct, and the rest is not read.
const MAX_CLICKS = 10_000;
// MAX_MARKS in the recorder, held the same way.
const MAX_MARKS = 200;
// MAX_VOICE_FILES in the recorder, less the first; and no take is a day long.
const MAX_VOICE_THEN = 99;
const MAX_TAKE_MS = 24 * 3600 * 1000;
// More switches than a take has parts: past it the file was not written by Duct.
const MAX_OFF = 200;
const PIXELS = 20_000;

/**
 * What was recorded beside `video` (absolute, inside `root`): `{ voice?, camera?, clicks?, marks?, warnings }`,
 * each track `{ path, offset }`. `offset` is what to add to a time in the video to get the same moment in
 * that file, in seconds, which is how a source's `camera.offset` counts. A camera that was switched off also
 * has `off`, `[[from, to]]` in seconds of the video, earliest first. A voice that was muted also has
 * `then`, its later files, each `{ path, offset }` and each beginning after the one before. `clicks` is `[{ sec, x, y }]`,
 * only the ones that are plainly a time and a place. `marks` is seconds into the video, earliest first.
 */
export function readTake(root, video) {
  const take = { warnings: [] };
  const beside = (name) => path.relative(root, path.join(path.dirname(video), name)).split(path.sep).join("/");
  let notes;
  try {
    const file = existingFile(root, beside(`${path.basename(video, path.extname(video))}.take.json`), "take", [".json"]);
    if (statSync(file).size > MAX_BYTES) return take;
    notes = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return take;
  }
  if (notes?.version !== VERSION || notes.video !== path.basename(video)) return take;
  if (Array.isArray(notes.clicks)) take.clicks = clicksOf(notes.clicks);
  if (Array.isArray(notes.marks)) take.marks = marksOf(notes.marks);
  for (const track of ["voice", "camera"]) {
    const said = notes[track];
    if (!said) continue;
    const { file, startsAfterMs } = said;
    const plain = typeof file === "string" && file === path.basename(file) && !file.includes("\\");
    if (!plain || !Number.isFinite(startsAfterMs) || Math.abs(startsAfterMs) > MAX_GAP_MS) {
      take.warnings.push(`the take file's ${track} could not be read, so it was left out`);
      continue;
    }
    try {
      // `|| 0` because a file that began with the video would otherwise be off by minus zero.
      take[track] = { path: existingFile(root, beside(file), `take.${track}`, VIDEO_EXT), offset: -startsAfterMs / 1000 || 0 };
    } catch {
      take.warnings.push(`the ${track} recorded with this video is not beside it any more, so it was left out`);
      continue;
    }
    if (track === "camera" && Array.isArray(said.off)) {
      const off = offOf(said.off);
      if (off.length) take.camera.off = off;
    }
    if (track !== "voice" || !Array.isArray(said.then)) continue;
    // The voice's later files, read like the first: by name, beside the video, each after the one before.
    const then = [];
    let after = startsAfterMs;
    for (const piece of said.then.slice(0, MAX_VOICE_THEN)) {
      const named = typeof piece?.file === "string" && piece.file === path.basename(piece.file) && !piece.file.includes("\\");
      if (!named || !Number.isFinite(piece.startsAfterMs) || piece.startsAfterMs <= after || piece.startsAfterMs > MAX_TAKE_MS) {
        take.warnings.push("a later part of the take's voice could not be read, so it was left out");
        continue;
      }
      try {
        then.push({ path: existingFile(root, beside(piece.file), "take.voice", VIDEO_EXT), offset: -piece.startsAfterMs / 1000 });
        after = piece.startsAfterMs;
      } catch {
        take.warnings.push("a later part of the voice recorded with this video is not beside it any more, so it was left out");
      }
    }
    if (then.length) take.voice.then = then;
  }
  return take;
}

/** The clicks that are plainly a time and a place, in seconds; anything else in the list is passed over. */
function clicksOf(list) {
  const place = (n) => Number.isFinite(n) && n >= 0 && n <= PIXELS;
  return list
    .slice(0, MAX_CLICKS)
    .filter((c) => c && Number.isFinite(c.ms) && c.ms >= 0 && place(c.x) && place(c.y))
    .map((c) => ({ sec: c.ms / 1000, x: c.x, y: c.y }));
}

/** The stretches that are plainly a from and a later to, in seconds, earliest first; anything else is passed over. */
function offOf(list) {
  const time = (ms) => Number.isFinite(ms) && ms >= 0 && ms <= MAX_TAKE_MS;
  return list
    .slice(0, MAX_OFF)
    .filter((pair) => Array.isArray(pair) && pair.length === 2 && time(pair[0]) && time(pair[1]) && pair[1] > pair[0])
    .map(([from, to]) => [from / 1000, to / 1000])
    .sort((a, b) => a[0] - b[0]);
}

/** The marks that are plainly a time, in seconds, earliest first and each once; anything else is passed over. */
function marksOf(list) {
  const seconds = list.slice(0, MAX_MARKS).filter((ms) => Number.isFinite(ms) && ms >= 0).map((ms) => ms / 1000);
  return [...new Set(seconds)].sort((a, b) => a - b);
}

/**
 * ffmpeg's arguments for a voice kept in several files as one sound on the first file's clock: each later
 * file where it began, and silence where the mic was muted. `pieces` is `[{ path, offset }]`, the first
 * one first. Pure.
 */
export function joinedVoice(pieces) {
  const [first] = pieces;
  const laid = pieces.map((piece, k) => {
    const delayMs = Math.round((first.offset - piece.offset) * 1000);
    return `[${k}:a:0]aformat=sample_rates=48000:channel_layouts=stereo${delayMs > 0 ? `,adelay=${delayMs}:all=1` : ""}[v${k}]`;
  });
  const mix = `${pieces.map((_, k) => `[v${k}]`).join("")}amix=inputs=${pieces.length}:normalize=0:duration=longest[a]`;
  return [...pieces.flatMap((piece) => ["-i", piece.path]), "-filter_complex", `${laid.join(";")};${mix}`, "-map", "[a]"];
}

/** Filters that put a file's sound on the video's clock: starting with it and `seconds` long. Pure. */
export function onVideoClock(offset, seconds) {
  const shift = offset > 0 ? `atrim=start=${offset.toFixed(3)},asetpts=PTS-STARTPTS` : `adelay=${Math.round(-offset * 1000)}:all=1`;
  return `${shift},apad=whole_dur=${seconds.toFixed(3)},atrim=end=${seconds.toFixed(3)}`;
}

/**
 * Where a camera sits when nobody has placed it: a circle in the bottom right corner, a quarter of the
 * picture's height across. Sized from the canvas, because a take is as big as the screen it was made on.
 */
export function cornerCamera([width, height]) {
  const side = 2 * Math.round(Math.min(width, height) / 8);
  const margin = Math.round(Math.min(width, height) * 0.035);
  return {
    states: {
      corner: { rect: [width - side - margin, height - side - margin, side, side], shape: "circle", border: { width: Math.max(2, Math.round(side / 60)), color: "#FFFFFF" }, shadow: true },
    },
  };
}
