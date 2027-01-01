// What a plan that came from outside this computer may say.
//
// The engine was written for its author, so an edit.json could carry anything ffmpeg understands:
// a filter chain for the voice, a shell command for background removal, a path anywhere on the disk.
// That is fine in the author's hands and wrong once the plan comes from a hosted page through the
// desktop shell, where a render is a way for a web page to run a program on someone's files.
//
// `guardEdit` is the gate. It does not look for bad things; it copies out what it knows and refuses
// the rest:
//   - every key is named here, and one that is not is refused (so `voiceFilters`, `camera.filter`,
//     `camera.matte` and `removeBg` never reach ffmpeg, and neither does a key added tomorrow);
//   - every number is a finite number in a range, because the renderer writes numbers straight into
//     filter graphs and a string in a number's place would be read as more graph;
//   - a colour is `#RRGGBB`, an id is a short plain word, a style is one of the built-in names;
//   - every file is named relative to the folder the person attached, must exist, must still be
//     inside that folder once symlinks are followed, and must have a media extension.
//
// What comes back is a new object with absolute paths, safe to hand to `buildTimeline`. The shell's
// own guard (desktop/src-tauri/src/folders/guard.rs) spells paths the same way; this one exists
// because only the engine knows which strings in a plan are paths.
import { existsSync, lstatSync, mkdirSync, realpathSync, statSync } from "node:fs";
import path from "node:path";

/** A plan the helper will not run. `where` is the key that was wrong; `code` is for the shell. */
export class PlanError extends Error {
  constructor(where, message, code = "bad_plan") {
    super(where ? `${where}: ${message}` : message);
    this.name = "PlanError";
    this.where = where;
    this.code = code;
  }
}

export const VIDEO_EXT = [".mp4", ".mov", ".m4v", ".mkv", ".webm"];
export const AUDIO_EXT = [".mp3", ".wav", ".m4a", ".flac", ".aac", ".ogg"];
export const IMAGE_EXT = [".png", ".jpg", ".jpeg", ".webp"];
export const STYLE_NAMES = ["plain", "sky-card"];
export const ENCODERS = ["hw", "hw-h264", "x264", "draft", "youtube"];
const OUTPUT_EXT = [".mp4", ".mov"];

// Keys the engine accepts from its author and the helper refuses, with the reason a person can read.
const REFUSED = {
  voiceFilters: "free ffmpeg text is not accepted from a plan",
  filter: "free ffmpeg text is not accepted from a plan",
  matte: "background removal is not available in the helper yet",
  removeBg: "background removal is not available in the helper yet",
};

const LIMITS = { sources: 32, ranges: 5000, states: 32, keys: 2000, zooms: 2000, items: 2000, pathPoints: 2000, text: 500, words: 200000, cuts: 20000, chapters: 100 };
// Why a word went. The first six are what a cut list may say; the engine adds "trim" (outside from/to) and "short".
export const CUT_REASONS = ["filler", "retake", "clarity", "tic", "awkward", "early-goodbye", "yours"];
// An OpenRouter key as the page hands it over: printable, no spaces, so it cannot break out of a header.
const API_KEY = /^[A-Za-z0-9_.\-]{20,400}$/;
const ID = /^[A-Za-z0-9_-]{1,40}$/;
const HEX = /^#[0-9A-Fa-f]{6}$/;
const RATE = /^[1-9]\d{0,5}(\/[1-9]\d{0,5})?$/;

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

function obj(v, where, allowed) {
  if (!isObj(v)) throw new PlanError(where, "must be an object");
  for (const k of Object.keys(v)) {
    if (allowed.includes(k)) continue;
    throw new PlanError(`${where}.${k}`, REFUSED[k] ?? "is not a key the helper knows", REFUSED[k] ? "refused" : "bad_plan");
  }
  return v;
}

function num(v, where, { min = -1e7, max = 1e7, int = false } = {}) {
  if (typeof v !== "number" || !Number.isFinite(v)) throw new PlanError(where, "must be a number");
  if (int && !Number.isInteger(v)) throw new PlanError(where, "must be a whole number");
  if (v < min || v > max) throw new PlanError(where, `must be between ${min} and ${max}`);
  return v;
}

const opt = (v, fn, ...rest) => (v === undefined ? undefined : fn(v, ...rest));
const bool = (v, where) => {
  if (typeof v !== "boolean") throw new PlanError(where, "must be true or false");
  return v;
};
const id = (v, where) => {
  // `v in {}` keeps out the names every object already answers to ("constructor", "__proto__"): states
  // and sources are looked up by name, and one of those would be found without having been defined.
  if (typeof v !== "string" || !ID.test(v) || v in {}) throw new PlanError(where, "must be a short name of letters, digits, - and _");
  return v;
};
const oneOf = (v, where, values) => {
  if (!values.includes(v)) throw new PlanError(where, `must be one of ${values.join(", ")}`);
  return v;
};
const text = (v, where) => {
  if (typeof v !== "string" || v.length > LIMITS.text) throw new PlanError(where, `must be text of at most ${LIMITS.text} characters`);
  return v;
};
const colour = (v, where) => {
  if (typeof v !== "string" || !HEX.test(v)) throw new PlanError(where, "must be a colour like #0D1B2A");
  return v;
};

function list(v, where, max, each) {
  if (!Array.isArray(v)) throw new PlanError(where, "must be a list");
  if (v.length > max) throw new PlanError(where, `has more than ${max} entries`);
  return v.map((x, i) => each(x, `${where}[${i}]`));
}

function tuple(v, where, n, spec) {
  if (!Array.isArray(v) || v.length !== n) throw new PlanError(where, `must be a list of ${n} numbers`);
  return v.map((x, i) => num(x, `${where}[${i}]`, spec));
}

/** Drop keys whose value is undefined, so the copy has only what the plan said. */
const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

// --- a transcript and its cut list ---------------------------------------------------------------

/**
 * What a word may say of itself beyond its text and its two times. `probe` lists these, and a page sends
 * one only to a helper that listed it: a helper from before it refuses a key it does not know.
 * `soundEndMs` is where the word's last sound was heard, from an aligner; `endMs` often runs into the
 * pause after it, and a paced cut places its edge by the sound (`heardUntil` in lib/cut.mjs).
 */
export const WORD_KEYS = ["soundEndMs"];

/** A transcript's words, as { text, startMs, endMs, soundEndMs? }, in order. The index of a word is its name everywhere. */
export function guardCaptions(raw, where = "captions") {
  const words = list(raw, where, LIMITS.words, (w, at) => {
    obj(w, at, ["text", "startMs", "endMs", ...WORD_KEYS]);
    const word = text(w.text, `${at}.text`);
    if (!word.trim()) throw new PlanError(`${at}.text`, "is empty");
    const startMs = num(w.startMs, `${at}.startMs`, { min: 0, max: 1e9 });
    const endMs = num(w.endMs, `${at}.endMs`, { min: startMs, max: 1e9 });
    // A sound cannot end outside its word: one that says so was not measured on this word.
    const soundEndMs = w.soundEndMs === undefined ? undefined : num(w.soundEndMs, `${at}.soundEndMs`, { min: startMs, max: endMs });
    return clean({ text: word, startMs, endMs, soundEndMs });
  });
  if (!words.length) throw new PlanError(where, "has no words");
  return words;
}

/** A cut list against a transcript of `count` words: every index inside it, every reason one we know. */
export function guardCutSpec(raw, count, where = "spec") {
  obj(raw, where, ["from", "to", "fillers", "gaps", "cuts", "trims", "chapters"]);
  const word = (v, at) => num(v, at, { min: 0, max: count - 1, int: true });
  const gaps = raw.gaps === undefined ? undefined : obj(raw.gaps, `${where}.gaps`, ["maxSec", "leadSec", "tailSec"]);
  return clean({
    from: opt(raw.from, word, `${where}.from`),
    to: opt(raw.to, word, `${where}.to`),
    fillers: opt(raw.fillers, bool, `${where}.fillers`),
    gaps: gaps && clean({
      maxSec: opt(gaps.maxSec, num, `${where}.gaps.maxSec`, { min: 0.1, max: 60 }),
      leadSec: opt(gaps.leadSec, num, `${where}.gaps.leadSec`, { min: 0, max: 5 }),
      tailSec: opt(gaps.tailSec, num, `${where}.gaps.tailSec`, { min: 0, max: 5 }),
    }),
    cuts: opt(raw.cuts, list, `${where}.cuts`, LIMITS.cuts, (c, at) => {
      obj(c, at, ["words", "text", "why"]);
      if (!Array.isArray(c.words) || c.words.length !== 2) throw new PlanError(`${at}.words`, "must be the first and last word, as two numbers");
      const [a, b] = c.words.map((v, i) => word(v, `${at}.words[${i}]`));
      if (a > b) throw new PlanError(`${at}.words`, "starts after it ends");
      // Long on purpose: a cut's text is every word it removes, and an aside can run to a paragraph.
      if (typeof c.text !== "string" || c.text.length > 20000) throw new PlanError(`${at}.text`, "must be the words being cut");
      return { words: [a, b], text: c.text, why: oneOf(c.why ?? "clarity", `${at}.why`, CUT_REASONS) };
    }),
    trims: opt(raw.trims, list, `${where}.trims`, LIMITS.cuts, (t, at) => {
      obj(t, at, ["sec", "text", "why"]);
      const sec = tuple(t.sec, `${at}.sec`, 2, { min: 0, max: 1e6 });
      if (sec[1] <= sec[0]) throw new PlanError(`${at}.sec`, "ends before it starts");
      return { sec, text: text(t.text ?? "", `${at}.text`), why: oneOf(t.why ?? "filler", `${at}.why`, CUT_REASONS) };
    }),
    chapters: opt(raw.chapters, list, `${where}.chapters`, LIMITS.chapters, (c, at) => {
      obj(c, at, ["word", "title"]);
      const title = text(c.title, `${at}.title`).trim();
      if (!title || title.length > 100 || /[\r\n<>]/.test(title)) throw new PlanError(`${at}.title`, "must be one line of at most 100 characters, without < or >");
      return { word: word(c.word, `${at}.word`), title };
    }),
  });
}

/** The key a request carries for the speech model. Checked for shape only; it is never written anywhere. */
export function guardApiKey(v, where = "key") {
  if (typeof v !== "string" || !API_KEY.test(v)) throw new PlanError(where, "is not an API key", "bad_key");
  return v;
}

// --- paths ---------------------------------------------------------------------------------------

/** The attached folder as it is on disk, symlinks resolved. */
export function resolveRoot(root) {
  if (typeof root !== "string" || !path.isAbsolute(root)) throw new PlanError("root", "must be an absolute folder path", "bad_root");
  let real;
  try {
    real = realpathSync(root);
  } catch {
    throw new PlanError("root", "that folder is not there", "bad_root");
  }
  if (!statSync(real).isDirectory()) throw new PlanError("root", "is not a folder", "bad_root");
  return real;
}

/** A relative path as clean parts. Refuses anything that could name a place outside by its spelling alone. */
export function cleanRelative(rel, where = "path") {
  if (typeof rel !== "string" || !rel || rel.length > 1024) throw new PlanError(where, "must be a path inside the attached folder", "outside_folder");
  if (rel.includes("\0") || rel.includes("\\")) throw new PlanError(where, "must be a path inside the attached folder", "outside_folder");
  const parts = [];
  for (const part of rel.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === ".." || part.includes(":")) throw new PlanError(where, "must be a path inside the attached folder", "outside_folder");
    parts.push(part);
  }
  if (rel.startsWith("/") || !parts.length) throw new PlanError(where, "must be a path inside the attached folder", "outside_folder");
  return parts;
}

const within = (root, p) => p === root || p.startsWith(root + path.sep);

function extensionOf(file, where, exts) {
  const ext = path.extname(file).toLowerCase();
  if (!exts.includes(ext)) throw new PlanError(where, `must be one of ${exts.join(", ")}`, "bad_type");
  return ext;
}

/** An existing file inside the folder, symlinks followed, with one of the given extensions. Absolute path. */
export function existingFile(root, rel, where, exts) {
  const parts = cleanRelative(rel, where);
  extensionOf(rel, where, exts);
  let real;
  try {
    real = realpathSync(path.join(root, ...parts));
  } catch {
    throw new PlanError(where, `no file at ${rel}`, "not_found");
  }
  if (!within(root, real)) throw new PlanError(where, "must be a path inside the attached folder", "outside_folder");
  if (!statSync(real).isFile()) throw new PlanError(where, `${rel} is not a file`, "not_found");
  // A link named .mp4 can point at any kind of file; the real name must be media too.
  extensionOf(real, where, exts);
  return real;
}

/**
 * Where a new file goes: inside the folder, in a directory that is really inside it (links followed,
 * missing directories made one at a time), and not on top of anything that is already there.
 */
export function newFile(root, rel, where, exts) {
  const parts = cleanRelative(rel, where);
  extensionOf(rel, where, exts);
  const name = parts.pop();
  let dir = root;
  for (const part of parts) {
    const next = path.join(dir, part);
    let st = null;
    try {
      st = lstatSync(next);
    } catch {
      mkdirSync(next);
      dir = next;
      continue;
    }
    if (st.isSymbolicLink()) {
      const real = realpathSync(next);
      if (!within(root, real) || !statSync(real).isDirectory()) throw new PlanError(where, "must be a path inside the attached folder", "outside_folder");
      dir = real;
    } else if (st.isDirectory()) dir = next;
    else throw new PlanError(where, `${part} is a file, not a folder`, "exists");
  }
  const target = path.join(dir, name);
  let taken = true;
  try {
    lstatSync(target);
  } catch {
    taken = false;
  }
  if (taken) throw new PlanError(where, `${rel} is already there; the helper never replaces a file`, "exists");
  return target;
}

// --- the edit ------------------------------------------------------------------------------------

function anchor(v, where, sourceIds) {
  obj(v, where, ["sec", "source", "t", "word", "offset"]);
  if (v.sec !== undefined) {
    if (v.source !== undefined || v.t !== undefined || v.word !== undefined) throw new PlanError(where, "is either { sec } or { source, t | word }");
    return { sec: num(v.sec, `${where}.sec`, { min: 0, max: 1e6 }) };
  }
  const source = oneOf(v.source, `${where}.source`, sourceIds);
  if ((v.t === undefined) === (v.word === undefined)) throw new PlanError(where, "needs exactly one of t or word");
  return clean({
    source,
    t: opt(v.t, num, `${where}.t`, { min: 0, max: 1e6 }),
    word: opt(v.word, num, `${where}.word`, { min: 0, max: 1e7, int: true }),
    offset: opt(v.offset, num, `${where}.offset`, { min: -600, max: 600 }),
  });
}

const RECT = { min: -20000, max: 20000 };
const crop = (v, where) => {
  const [w, h, x, y] = tuple(v, where, 4, { min: 0, max: 20000, int: true });
  if (w < 2 || h < 2) throw new PlanError(where, "width and height must be at least 2");
  return [w, h, x, y];
};
const rect = (v, where) => {
  const r = tuple(v, where, 4, RECT);
  if (r[2] < 2 || r[3] < 2) throw new PlanError(where, "width and height must be at least 2");
  return r;
};

function state(v, where) {
  obj(v, where, ["rect", "shape", "radius", "shadow", "border", "zoom", "focus", "hidden"]);
  let border;
  if (v.border !== undefined) {
    obj(v.border, `${where}.border`, ["width", "color"]);
    border = clean({ width: num(v.border.width, `${where}.border.width`, { min: 0, max: 200 }), color: opt(v.border.color, colour, `${where}.border.color`) });
  }
  return clean({
    rect: opt(v.rect, rect, `${where}.rect`),
    shape: opt(v.shape, oneOf, `${where}.shape`, ["circle", "rounded", "rect"]),
    radius: opt(v.radius, num, `${where}.radius`, { min: 0, max: 10000 }),
    shadow: opt(v.shadow, bool, `${where}.shadow`),
    border,
    zoom: opt(v.zoom, num, `${where}.zoom`, { min: 1, max: 8 }),
    focus: opt(v.focus, tuple, `${where}.focus`, 2, { min: 0, max: 1 }),
    hidden: opt(v.hidden, bool, `${where}.hidden`),
  });
}

function states(v, where) {
  if (!isObj(v)) throw new PlanError(where, "must be an object");
  const names = Object.keys(v);
  if (names.length > LIMITS.states) throw new PlanError(where, `has more than ${LIMITS.states} states`);
  return Object.fromEntries(names.map((name) => [id(name, `${where}.${name}`), state(v[name], `${where}.${name}`)]));
}

function layer(v, where, sourceIds, camera) {
  obj(v, where, camera ? ["source", "crop", "mirror", "states", "initial"] : ["states", "initial"]);
  return clean({
    source: camera ? opt(v.source, oneOf, `${where}.source`, sourceIds) : undefined,
    crop: camera ? opt(v.crop, crop, `${where}.crop`) : undefined,
    mirror: camera ? opt(v.mirror, bool, `${where}.mirror`) : undefined,
    states: opt(v.states, states, `${where}.states`),
    initial: opt(v.initial, id, `${where}.initial`),
  });
}

function background(v, where, root) {
  obj(v, where, ["color", "image", "video", "from"]);
  const kinds = ["color", "image", "video"].filter((k) => v[k] !== undefined);
  if (kinds.length !== 1) throw new PlanError(where, "is exactly one of color, image or video");
  if (v.color !== undefined) return { color: colour(v.color, `${where}.color`) };
  if (v.image !== undefined) return { image: existingFile(root, v.image, `${where}.image`, IMAGE_EXT) };
  // `from` (a still to build the loop from) is the author's convenience; a plan names a video that exists.
  if (v.from !== undefined) throw new PlanError(`${where}.from`, "is not a key the helper knows");
  return { video: existingFile(root, v.video, `${where}.video`, VIDEO_EXT) };
}

function source(v, where, root) {
  obj(v, where, ["path", "crop", "aspect", "audioStream", "transcript", "camera"]);
  let camera;
  if (typeof v.camera === "string") camera = { path: existingFile(root, v.camera, `${where}.camera`, VIDEO_EXT) };
  else if (v.camera !== undefined) {
    obj(v.camera, `${where}.camera`, ["path", "offset"]);
    camera = clean({
      path: existingFile(root, v.camera.path, `${where}.camera.path`, VIDEO_EXT),
      offset: opt(v.camera.offset, num, `${where}.camera.offset`, { min: -600, max: 600 }),
    });
  }
  return clean({
    path: existingFile(root, v.path, `${where}.path`, [...VIDEO_EXT, ...AUDIO_EXT]),
    crop: opt(v.crop, crop, `${where}.crop`),
    aspect: opt(v.aspect, oneOf, `${where}.aspect`, ["keep"]),
    audioStream: opt(v.audioStream, num, `${where}.audioStream`, { min: 0, max: 31, int: true }),
    transcript: opt(v.transcript, (p, w) => existingFile(root, p, w, [".json"]), `${where}.transcript`),
    camera,
  });
}

/**
 * A plan from outside, checked and copied. `root` is the attached folder (already resolved with
 * `resolveRoot`). Returns an edit with absolute paths that holds nothing this file did not name.
 */
export function guardEdit(raw, { root }) {
  const where = "edit";
  obj(raw, where, [
    "style", "fps", "canvas", "crossfadeMs", "sources", "ranges", "camera", "screen", "background", "layout",
    "webcam", "zooms", "overlays", "audio", "loudness", "fixes",
  ]);

  if (!isObj(raw.sources)) throw new PlanError(`${where}.sources`, "must be an object");
  const sourceIds = Object.keys(raw.sources);
  if (!sourceIds.length || sourceIds.length > LIMITS.sources) throw new PlanError(`${where}.sources`, `needs between 1 and ${LIMITS.sources} sources`);
  const sources = Object.fromEntries(sourceIds.map((sid) => [id(sid, `${where}.sources.${sid}`), source(raw.sources[sid], `${where}.sources.${sid}`, root)]));

  const ranges = list(raw.ranges, `${where}.ranges`, LIMITS.ranges, (r, w) => {
    obj(r, w, ["source", "start", "end", "speed", "note", "mute"]);
    const start = num(r.start, `${w}.start`, { min: 0, max: 1e6 });
    const end = num(r.end, `${w}.end`, { min: 0, max: 1e6 });
    if (end <= start) throw new PlanError(w, "end must be after start");
    return clean({
      source: oneOf(r.source, `${w}.source`, sourceIds),
      start,
      end,
      speed: opt(r.speed, num, `${w}.speed`, { min: 0.1, max: 100 }),
      note: opt(r.note, text, `${w}.note`),
      mute: opt(r.mute, bool, `${w}.mute`),
    });
  });
  if (!ranges.length) throw new PlanError(`${where}.ranges`, "needs at least one range");

  let fps;
  if (raw.fps !== undefined) {
    if (typeof raw.fps === "number") fps = num(raw.fps, `${where}.fps`, { min: 1, max: 240 });
    else if (typeof raw.fps === "string" && RATE.test(raw.fps)) fps = raw.fps;
    else throw new PlanError(`${where}.fps`, 'must be a frame rate like 30 or "30000/1001"');
  }

  let webcam;
  if (raw.webcam !== undefined) {
    obj(raw.webcam, `${where}.webcam`, ["source", "crop", "rect", "shape"]);
    webcam = clean({
      source: oneOf(raw.webcam.source, `${where}.webcam.source`, sourceIds),
      crop: crop(raw.webcam.crop, `${where}.webcam.crop`),
      rect: rect(raw.webcam.rect, `${where}.webcam.rect`),
      shape: opt(raw.webcam.shape, oneOf, `${where}.webcam.shape`, ["circle", "rounded", "rect"]),
    });
  }

  let loudness;
  if (raw.loudness !== undefined) {
    obj(raw.loudness, `${where}.loudness`, ["i", "tp"]);
    loudness = clean({
      i: opt(raw.loudness.i, num, `${where}.loudness.i`, { min: -40, max: -5 }),
      tp: opt(raw.loudness.tp, num, `${where}.loudness.tp`, { min: -9, max: 0 }),
    });
  }

  let fixes;
  if (raw.fixes !== undefined) {
    if (!isObj(raw.fixes) || Object.keys(raw.fixes).length > LIMITS.items) throw new PlanError(`${where}.fixes`, "must be an object of text to text");
    fixes = Object.fromEntries(Object.entries(raw.fixes).map(([k, v]) => [text(k, `${where}.fixes`), text(v, `${where}.fixes.${k}`)]));
  }

  return clean({
    style: opt(raw.style, oneOf, `${where}.style`, STYLE_NAMES),
    fps,
    canvas: opt(raw.canvas, tuple, `${where}.canvas`, 2, { min: 16, max: 8192, int: true }),
    crossfadeMs: opt(raw.crossfadeMs, num, `${where}.crossfadeMs`, { min: 0, max: 1000 }),
    sources,
    ranges,
    camera: opt(raw.camera, layer, `${where}.camera`, sourceIds, true),
    screen: opt(raw.screen, layer, `${where}.screen`, sourceIds, false),
    background: opt(raw.background, background, `${where}.background`, root),
    layout: opt(raw.layout, list, `${where}.layout`, LIMITS.keys, (k, w) => {
      obj(k, w, ["at", "camera", "screen", "ease"]);
      return clean({
        at: anchor(k.at, `${w}.at`, sourceIds),
        camera: opt(k.camera, id, `${w}.camera`),
        screen: opt(k.screen, id, `${w}.screen`),
        ease: opt(k.ease, num, `${w}.ease`, { min: 0, max: 30 }),
      });
    }),
    webcam,
    zooms: opt(raw.zooms, list, `${where}.zooms`, LIMITS.zooms, (z, w) => {
      obj(z, w, ["at", "dur", "rect", "ramp", "max", "only", "lead", "path"]);
      return clean({
        at: anchor(z.at, `${w}.at`, sourceIds),
        dur: num(z.dur, `${w}.dur`, { min: 0.05, max: 3600 }),
        rect: rect(z.rect, `${w}.rect`),
        ramp: opt(z.ramp, num, `${w}.ramp`, { min: 0, max: 30 }),
        max: opt(z.max, num, `${w}.max`, { min: 1, max: 8 }),
        only: opt(z.only, oneOf, `${w}.only`, sourceIds),
        lead: opt(z.lead, num, `${w}.lead`, { min: 0, max: 30 }),
        path: opt(z.path, list, `${w}.path`, LIMITS.pathPoints, (p, pw) => tuple(p, pw, 3, RECT)),
      });
    }),
    overlays: opt(raw.overlays, list, `${where}.overlays`, LIMITS.items, (o, w) => {
      obj(o, w, ["file", "at", "dur", "x", "y"]);
      return clean({
        file: existingFile(root, o.file, `${w}.file`, [...VIDEO_EXT, ...IMAGE_EXT]),
        at: anchor(o.at, `${w}.at`, sourceIds),
        dur: opt(o.dur, num, `${w}.dur`, { min: 0.01, max: 36000 }),
        x: opt(o.x, num, `${w}.x`, RECT),
        y: opt(o.y, num, `${w}.y`, RECT),
      });
    }),
    audio: opt(raw.audio, list, `${where}.audio`, LIMITS.items, (a, w) => {
      obj(a, w, ["file", "at", "dur", "gainDb", "role", "duck", "fadeIn", "fadeOut"]);
      return clean({
        file: existingFile(root, a.file, `${w}.file`, AUDIO_EXT),
        at: anchor(a.at, `${w}.at`, sourceIds),
        dur: opt(a.dur, num, `${w}.dur`, { min: 0.01, max: 36000 }),
        gainDb: opt(a.gainDb, num, `${w}.gainDb`, { min: -80, max: 24 }),
        role: opt(a.role, oneOf, `${w}.role`, ["sfx", "music"]),
        duck: opt(a.duck, bool, `${w}.duck`),
        fadeIn: opt(a.fadeIn, num, `${w}.fadeIn`, { min: 0, max: 600 }),
        fadeOut: opt(a.fadeOut, num, `${w}.fadeOut`, { min: 0, max: 600 }),
      });
    }),
    loudness,
    fixes,
  });
}

/** Where the render goes: a new .mp4 or .mov inside the folder, never on top of a file. */
export function guardOutput(root, rel) {
  return newFile(root, rel, "out", OUTPUT_EXT);
}

/**
 * Where a render's caption file goes: beside the video and under its name, with the format's ending.
 * A new file like the video itself, so a caption file a person already has there is never replaced.
 */
export function guardCaptionOutput(root, rel, format) {
  const ext = path.extname(rel);
  return newFile(root, `${ext ? rel.slice(0, -ext.length) : rel}.${format}`, "out", [`.${format}`]);
}

/** The helper's own working folder inside the attached one, made if missing and checked like any path. */
export function workDir(root, ...parts) {
  let dir = root;
  for (const part of [".duct", ...parts]) {
    if (!ID.test(part) && part !== ".duct") throw new PlanError("work", "bad working folder name");
    dir = path.join(dir, part);
    if (!existsSync(dir)) mkdirSync(dir);
    const real = realpathSync(dir);
    if (!within(root, real) || !statSync(real).isDirectory()) throw new PlanError("work", "the .duct folder points outside the attached folder", "outside_folder");
    dir = real;
  }
  return dir;
}
