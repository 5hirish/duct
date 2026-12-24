// A take made by Duct's own recorder is a video and the files beside it: the voice alone, the camera
// alone, and `<name>.take.json`, which says which files those are and how far apart they began
// (`take_notes` in desktop/src-tauri/src/recorder/mod.rs writes it).
//
//   { "version": 1, "video": "a.mp4",
//     "voice":  { "file": "a.voice.mp4",  "startsAfterMs": 78 },
//     "camera": { "file": "a.camera.mov", "startsAfterMs": -412 },
//     "clicks": [{ "ms": 1250, "x": 812, "y": 403 }, ...],
//     "marks": [42000, 118500] }
//
// `clicks` are milliseconds into the video and the video's own pixels; they are where zooms are suggested
// (lib/zooms.mjs). No list means clicks were not listened for. `marks` are the moments the person marked
// while recording, in milliseconds into the video: places to come back to, which change nothing by
// themselves. No list means none were made.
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
const PIXELS = 20_000;

/**
 * What was recorded beside `video` (absolute, inside `root`): `{ voice?, camera?, clicks?, marks?, warnings }`,
 * each track `{ path, offset }`. `offset` is what to add to a time in the video to get the same moment in
 * that file, in seconds, which is how a source's `camera.offset` counts. `clicks` is `[{ sec, x, y }]`,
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
    }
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

/** The marks that are plainly a time, in seconds, earliest first and each once; anything else is passed over. */
function marksOf(list) {
  const seconds = list.slice(0, MAX_MARKS).filter((ms) => Number.isFinite(ms) && ms >= 0).map((ms) => ms / 1000);
  return [...new Set(seconds)].sort((a, b) => a - b);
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
