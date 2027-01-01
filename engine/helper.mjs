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
//   probe   { path }                 a recording's length, size, frame rate and audio streams; for a take, its clicks, the zooms
//                                    they suggest and the moments marked in it; for a landscape video, the looks it can be given
//   thumbnail { paths }              up to twelve recordings at a glance: each one's length, size, date and a small picture
//   stills  { path, at }             up to six pictures of one video, at the seconds asked for
//   audio   { path, stream? }        the recording's voice as small MP3 pieces, for speech-to-text
//   listen  { path }                 everything heard in a recording as plain samples, for a page that plays the edit live
//   transcribe { path, stream?, key }   every word with its times, from the speech model on the person's own key
//   cut     { path, stream?, captions, spec }   a cut list to the ranges that are kept, placed on the real audio;
//                                    a long wait is kept too, played fast and muted. A word that says where
//                                    its sound ends (`soundEndMs`) has a paced cut's edge placed by it
//   render  { edit, out, encoder? }  the edit plan to a video file, a fast-forward mark on each wait, in the look it names
//   upload  { path, url, headers? }  a finished video, sent to the address a scheduler gave for it
//
// A recording made by Duct's own recorder keeps the voice and the camera in files of their own beside the
// video (lib/take.mjs). A request names the video only: `transcribe` and `cut` listen to the voice, and
// `render` puts both back, the camera in a corner unless the plan places it.
//
// Three rules hold for every job, and lib/guard.mjs is where they are kept:
//   - it reads and writes only inside the attached folder (its own working files go in `.duct/` there);
//   - it takes a plan, never ffmpeg arguments, and refuses any key it does not know;
//   - it never replaces a file: a render goes to a name that is not taken yet.
//
// Two jobs reach the network. `transcribe` sends the voice pieces to OpenRouter's speech endpoint, and
// nowhere else: the address is written here, never taken from a request, and the key is used for that
// call and not kept, not in a file, not in a log line, not in an error. `upload` sends one video to the
// address in its request, which is the one job where a request names where bytes go; lib/upload.mjs is
// what that address is held to, and the shell asks the person before a folder sends to a new one.
//
// It cannot be cancelled from inside: ffmpeg runs to the end of each step before this program hears
// anything. The shell cancels by ending the helper's whole process group, and the next render picks up
// from the batches that finished (they are cached by content).
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, utimesSync, writeFileSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { ENCODERS, PlanError, VIDEO_EXT, AUDIO_EXT, WORD_KEYS, existingFile, guardApiKey, guardCaptions, guardCaptionOutput, guardCutSpec, guardEdit, guardOutput, resolveRoot, workDir } from "./lib/guard.mjs";
import { WAITS, chapterLines, clippingHabits, habitWords, keptIntervals, loudness, removedWords, shortPieces, shortenGaps, subtractTrims, trimSounds } from "./lib/cut.mjs";
import { cutIntervals, gapPolicy, pacingFor } from "./lib/pacing.mjs";
import { speechMap } from "./lib/speech.mjs";
import { canDrawCaptions, hasFfmpeg, openAt, parseRate, picturesFrom, probe, run, setSafeInputs, workingRate } from "./lib/ffmpeg.mjs";
import { LOOKS, listLooks, lookFor, lookStill } from "./lib/look.mjs";
import { render, soundOf } from "./lib/render.mjs";
import { applyStyle, driftLoop, loadStyle, lookFiles, withAssets } from "./lib/style.mjs";
import { cornerCamera, joinedVoice, onVideoClock, readTake } from "./lib/take.mjs";
import { buildTimeline, canvasOf, firstSource, layoutRanges, mapSourceTime, readTimeline, retimeCaptions } from "./lib/timeline.mjs";
import { CAPTION_FONT, CAPTION_FORMATS, CAPTION_STYLES, captionText, cuesFrom, drawnWords } from "./lib/captions.mjs";
import { lettersOf } from "./lib/font.mjs";
import { ASSETS } from "./styles/assets.gen.mjs";
import { suggestZooms } from "./lib/zooms.mjs";
import { UPLOAD_EXT, guardUploadHeaders, guardUploadUrl, putFile } from "./lib/upload.mjs";
import { OPENROUTER_STT_DEFAULT_MODEL, ownedWords, planChunks, transcribeWithOpenRouter } from "./transcribe/openrouter-stt.mjs";

/** The request and answer shapes this helper speaks. The shell refuses a helper whose number it does not know. */
export const PROTOCOL = 1;
export const JOBS = ["version", "probe", "thumbnail", "stills", "audio", "listen", "transcribe", "cut", "render", "upload"];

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
  const take = readTake(root, file);
  const answer = {
    path: relative(root, file),
    seconds: info.duration,
    width: info.width,
    height: info.height,
    // The rate Duct works at, which a fast screen's take is above (`workingRate`), not the file's own.
    fps: info.rate ? Number(workingRate(info.rate).value.toFixed(3)) : null,
    // A take's voice is a track of it, wherever it is kept: with the computer's sound off it is the only one.
    audioStreams: info.audioStreams + (take.voice ? 1 : 0),
    bytes: statSync(file).size,
  };
  // Only Duct's recorder saves clicks, so only a take has these; a page that does not know them reads past.
  if (take.clicks && info.width) {
    const clicks = take.clicks.filter((c) => c.sec <= info.duration && c.x <= info.width && c.y <= info.height);
    answer.clicks = clicks.map((c) => ({ sec: Number(c.sec.toFixed(3)), x: Math.round(c.x), y: Math.round(c.y) }));
    answer.zooms = suggestZooms(clicks, { width: info.width, height: info.height, seconds: info.duration });
  }
  // The moments the person marked while they recorded, for the page to show them: only the ones this
  // video has. They change nothing here; no key asks for them, and an older helper says nothing of them.
  const marks = (take.marks ?? []).filter((sec) => sec <= info.duration);
  if (marks.length) answer.marks = marks.map((sec) => Number(sec.toFixed(3)));
  // The looks this recording can be given, each with where its parts sit and a small picture of its
  // background, so the page draws what `render` will. No key asks for them, and a page that does not
  // know them reads past; an older helper lists none, which is how a page knows not to offer any.
  const looks = listLooks({ width: info.width, height: info.height, camera: Boolean(take.camera) });
  if (looks.length) answer.looks = looks;
  // The caption files `render` writes beside a video when it is sent the words. A page sends them only
  // to a helper that says so here, because an older one refuses a key it does not know.
  answer.captions = CAPTION_FORMATS;
  // What a word may carry beyond its text and its times (lib/guard.mjs). A page sends such a key only to a
  // helper that names it here, for the same reason.
  answer.wordKeys = WORD_KEYS;
  // The styles it can draw those words in on the video itself: none where this ffmpeg was built without
  // the library that draws text, so a page offers captions on the video only where they will be there.
  // With them, the characters its font can write, as ranges of code points: a page offers captions on
  // the video only for words inside them, and `render` draws no others (`drawnWords`).
  if (canDrawCaptions()) {
    answer.captionStyles = CAPTION_STYLES;
    answer.captionLetters = captionLetters();
  }
  return answer;
}

// One picture out of a recording: the one that was on screen `sec` seconds in, which in a screen recording
// can be seconds older than `sec` (`openAt` in lib/ffmpeg.mjs). Asking ffmpeg for the first picture from
// `sec` on gave the screen's next change, and no picture at all once the screen stood still to the end.
// `STILL_CLOCK` is how finely "on screen then" is told: a picture half a millisecond late still counts.
const STILL_CLOCK = 1000;
const pictureAt = (sec, file, fit) =>
  [...openAt(sec.toFixed(3)), "-i", file, "-frames:v", "1", "-an", "-vf", `${picturesFrom({ rate: STILL_CLOCK, reach: (sec + 1).toFixed(3) })},${fit}`];

// A dozen is a shelf or a screen of tiles, and one job for all of them is one program started, not twelve.
// 480 pixels is a tile at twice its size on screen; a frame that still comes out heavier than the cap
// (it would be noise) is left out, so the answer stays a few hundred kilobytes at most.
export const THUMBNAIL_MAX = 12;
const THUMBNAIL_SIDE = 480;
const THUMBNAIL_MAX_BYTES = 96 * 1024;

// Recordings at a glance, for a page that has to show which is which before any is opened. One that
// is missing or cannot be read gets a code of its own and the rest still answer: a folder with one bad
// file is still a folder. The picture is a frame from a little way in (the first second of a screen
// recording is the desktop before anything happens), kept in `.duct/thumbs` under the file's size and
// date, so asking again costs a read. It travels as base64url, which has no slash in it: the shell
// takes the folder's path out of every string it passes on, and must find nothing to take here.
function thumbnailJob(req, { root, emit }) {
  fields(req, "request", ["paths"]);
  const paths = req.paths;
  if (!Array.isArray(paths) || paths.length < 1 || paths.length > THUMBNAIL_MAX || paths.some((p) => typeof p !== "string")) {
    throw new PlanError("paths", `must be 1 to ${THUMBNAIL_MAX} paths`);
  }
  const dir = workDir(root, "thumbs");
  return {
    items: paths.map((rel, i) => {
      const item = glance(root, dir, rel, `paths[${i}]`);
      emit({ event: "progress", stage: "thumbnail", done: i + 1, total: paths.length });
      return item;
    }),
  };
}

function glance(root, dir, rel, where) {
  let file;
  let info;
  try {
    file = existingFile(root, rel, where, [...VIDEO_EXT, ...AUDIO_EXT]);
    info = probe(file);
  } catch (err) {
    return { path: rel, code: err instanceof PlanError ? err.code : "unreadable" };
  }
  const st = statSync(file);
  const item = { path: relative(root, file), seconds: info.duration, width: info.width, height: info.height, bytes: st.size, modified: Math.round(st.mtimeMs), image: null };
  if (!info.width) return item; // a voiceover has a length and no picture
  const target = path.join(dir, `${hash([file, st.size, Math.round(st.mtimeMs), THUMBNAIL_SIDE])}.jpg`);
  try {
    if (!isPlainFile(target)) {
      const tmp = `${target}.part.jpg`;
      rmSync(tmp, { force: true });
      const at = Math.min(10, (info.duration || 0) * 0.2);
      const fit = `scale=${THUMBNAIL_SIDE}:${THUMBNAIL_SIDE}:force_original_aspect_ratio=decrease:force_divisible_by=2`;
      run([...pictureAt(at, file, fit), "-pix_fmt", "yuvj420p", "-q:v", "6", tmp]);
      renameSync(tmp, target);
    }
    const bytes = readFileSync(target);
    if (bytes.length > 0 && bytes.length <= THUMBNAIL_MAX_BYTES) item.image = bytes.toString("base64url");
  } catch {
    // A frame that will not decode leaves the tile its name and its length.
  }
  return item;
}

// One video looked at in several places, for an agent deciding where to cut. Larger than a tile, because
// what it has to tell apart (who is in the frame, where they stand, what the screen says) is lost at that
// size. Six of them fit the megabyte an answer may be; a busy frame is made again, rougher, to stay in its
// share. Nothing is kept: the moments asked for are different every time.
export const STILLS_MAX = 6;
const STILLS_SIDE = 640;
const STILLS_QUALITY = ["5", "14"];

function stillsJob(req, { root, emit }) {
  fields(req, "request", ["path", "at"]);
  const file = existingFile(root, req.path, "path", VIDEO_EXT);
  const { at } = req;
  if (!Array.isArray(at) || at.length < 1 || at.length > STILLS_MAX || at.some((t) => typeof t !== "number" || !Number.isFinite(t) || t < 0)) {
    throw new PlanError("at", `must be 1 to ${STILLS_MAX} times in seconds`);
  }
  const info = probe(file);
  if (!info.width) throw new PlanError("path", "has no picture in it", "bad_type");
  const dir = workDir(root, "stills");
  // The last frame starts one frame before the end, and asking past it gives no picture at all.
  const last = Math.max(0, (info.duration || 0) - 2 / (info.rate ? parseRate(info.rate).value : 30));
  const fit = `scale=${STILLS_SIDE}:${STILLS_SIDE}:force_original_aspect_ratio=decrease:force_divisible_by=2`;
  return {
    path: relative(root, file),
    seconds: info.duration,
    stills: at.map((asked, i) => {
      const sec = Math.min(asked, last);
      const tmp = path.join(dir, `${hash([file, sec, process.pid, Date.now(), i])}.jpg`);
      let image = null;
      try {
        for (const q of STILLS_QUALITY) {
          rmSync(tmp, { force: true });
          run([...pictureAt(sec, file, fit), "-pix_fmt", "yuvj420p", "-q:v", q, tmp]);
          const bytes = readFileSync(tmp);
          if (bytes.length > 0 && bytes.length <= THUMBNAIL_MAX_BYTES) image = bytes.toString("base64url");
          if (image) break;
        }
      } catch {
        // One moment that will not decode leaves the others.
      } finally {
        rmSync(tmp, { force: true });
      }
      emit({ event: "progress", stage: "stills", done: i + 1, total: at.length });
      return { sec: Number(sec.toFixed(3)), image };
    }),
  };
}

/** A file that is really there, and not a link put where the helper keeps its own. */
function isPlainFile(file) {
  try {
    return lstatSync(file).isFile();
  } catch {
    return false;
  }
}

// Speech-to-text takes at most five minutes and 25 MB a request, so the voice goes out in pieces that
// overlap by a second and a half (a word cut at an edge is whole in the neighbour). 16 kHz mono at
// 48 kbit/s is what the transcripts behind the cut list were made from; a five-minute piece is 1.8 MB.
function audioJob(req, { root, emit }) {
  fields(req, "request", ["path", "stream"]);
  const { file, spoken, stream, info } = voiceOf(req, root);
  const st = statSync(spoken);
  const dir = workDir(root, "audio", hash([spoken, st.size, Math.round(st.mtimeMs), stream]));
  sweepWork(root, "audio", dir);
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
      run(["-ss", String(c.start), "-t", String(c.duration), "-i", spoken, "-map", `0:a:${stream}`, "-vn", "-ar", "16000", "-ac", "1", "-c:a", "libmp3lame", "-b:a", "48k", tmp]);
      renameSync(tmp, target);
    }
    out.push({ index: c.index, file: relative(root, target), start: c.start, seconds: c.duration, ownStart: c.ownStart, ownEnd: c.ownEnd, last: c.last });
    emit({ event: "progress", stage: "audio", done: c.index + 1, total: chunks.length });
  }
  return { path: relative(root, file), seconds: info.duration, pieces: out };
}

// What the page plays while somebody edits: the sound a render would cut, as samples, so a kept range is
// a slice of the file and a join falls on the sample. 24 kHz mono is speech as a person hears it in a
// preview; 2.9 MB a minute. The shell reads a file out in pieces up to 200 MB, so past an hour the rate
// drops to keep a long recording under that.
const LISTEN_RATES = [24000, 16000, 8000];
const LISTEN_MAX_BYTES = 190 * 1024 * 1024;
// Left alone this long, a file here is made again the next time it is wanted.
// Working files nobody has used for two weeks are cleared the next time the same kind of job runs:
// rendered batches, voice pieces and lined-up voices are only there to make the next run faster, and a
// long recording otherwise leaves gigabytes in the attached folder for good.
const WORK_KEPT_MS = 14 * 24 * 3600 * 1000;

// Only names the helper makes are ever removed (a hash, with its .pcm or .flac and a .part while being
// written), and only from the literal `.duct/<kind>` folder: if `.duct` or the kind is a link, even one
// to somewhere else inside the attached folder, nothing is swept, so a planted link can never turn the
// sweep onto the person's own files.
const OWN_WORK = /^[0-9a-f]{16}(\.(pcm|flac))?(\.part(\.flac)?)?$/;

// How long a file a render is still writing can go without growing. What a stopped render left is older.
const STOPPED_AFTER_MS = 10 * 60 * 1000;
// A render's own unfinished files, by the names the engine gives them and no others: the video before it
// has its name, and a working file before it has its own (`madeWhole` in lib/ffmpeg.mjs), with the
// filter graph ffmpeg read to make it.
const UNFINISHED = /^(out-[0-9a-f]{16}\.(mp4|mov|m4v|mkv|webm|srt|vtt)|(still-[a-z]+|v\d{4,}|src-[A-Za-z0-9_-]{1,40}|voice|master|matte-[A-Za-z0-9_-]{1,40})-[0-9a-f]{16}\.(png|mp4|flac|wav|mkv)\.part\.(png|mp4|flac|wav|mkv)(\.graph\.txt)?)$/;

/**
 * Remove what a stopped render left unfinished in `work`. A render that is stopped is killed, so nothing
 * of its own clears them, and the folder is kept for as long as the recording is rendered again: the
 * video alone is the size of the finished file. Another render of the same recording may be at work in
 * the same folder, so only a file nothing has written to for a while goes.
 *
 * Only where the folder is really the helper's own. `workDir` lets `.duct` or a folder under it be a
 * link to somewhere else inside the attached folder, and a sweep through one would be deleting the
 * person's files by name.
 */
function sweepStopped(root, work) {
  if (realpathSync(work) !== path.join(realpathSync(root), ".duct", "render", path.basename(work))) return;
  for (const name of readdirSync(work)) {
    if (!UNFINISHED.test(name)) continue;
    const file = path.join(work, name);
    try {
      const st = lstatSync(file);
      if (st.isFile() && Date.now() - st.mtimeMs > STOPPED_AFTER_MS) rmSync(file, { force: true });
    } catch {
      // Gone already: another render finished it or cleared it.
    }
  }
}

/** Remove what in `root/.duct/<kind>` has not been used for WORK_KEPT_MS, except `keep`, and mark `keep` as used now. */
function sweepWork(root, kind, keep) {
  const dir = path.join(realpathSync(root), ".duct", kind);
  try {
    if (realpathSync(dir) !== dir || lstatSync(path.join(realpathSync(root), ".duct")).isSymbolicLink()) return;
  } catch {
    return;
  }
  for (const name of readdirSync(dir)) {
    const old = path.join(dir, name);
    if (old === keep || !OWN_WORK.test(name)) continue;
    let st;
    try {
      st = lstatSync(old);
    } catch {
      continue;
    }
    if (st.isSymbolicLink()) continue;
    if (Date.now() - st.mtimeMs > WORK_KEPT_MS) rmSync(old, { recursive: st.isDirectory(), force: true });
  }
  if (keep && existsSync(keep)) utimesSync(keep, new Date(), new Date());
}

function listenJob(req, { root }) {
  fields(req, "request", ["path"]);
  const file = existingFile(root, req.path, "path", [...VIDEO_EXT, ...AUDIO_EXT]);
  const info = probe(file);
  const { voice } = takeOf(root, file);
  if (!info.audioStreams && !voice) throw new PlanError("path", "the recording has no sound in it", "no_audio");
  const rate = LISTEN_RATES.find((hz) => info.duration * hz * 2 <= LISTEN_MAX_BYTES);
  if (!rate) throw new PlanError("path", "is too long to play while it is edited");
  const st = [file, ...(voice ? [voice.path] : [])].map((f) => statSync(f));
  const dir = workDir(root, "listen");
  // The mix itself is in the name, as it is for a render's extract, so a preview made before a change to
  // the mix is not played against a render made after it.
  const sound = soundOf({ path: file, voice }, info);
  const target = path.join(dir, `${hash([sound, rate, ...st.map((one) => [one.size, Math.round(one.mtimeMs)])])}.pcm`);
  sweepWork(root, "listen", target);
  if (!isPlainFile(target)) {
    const tmp = `${target}.part`;
    rmSync(tmp, { force: true });
    run([...sound, "-ac", "1", "-ar", String(rate), "-c:a", "pcm_s16le", "-f", "s16le", tmp]);
    renameSync(tmp, target);
  }
  return { path: relative(root, file), file: relative(root, target), rate, seconds: info.duration };
}

/**
 * The recording a request names, and where its voice is: `spoken` is the file to listen to and `stream`
 * the audio stream in it. That is the recording itself, or for a take with a voice of its own, that
 * voice on the video's clock, so every time read from it is a time in the video. A request that names
 * a stream means one in the recording.
 */
function voiceOf(req, root) {
  const file = existingFile(root, req.path, "path", [...VIDEO_EXT, ...AUDIO_EXT]);
  const stream = req.stream ?? 0;
  if (!Number.isInteger(stream) || stream < 0 || stream > 31) throw new PlanError("stream", "must be a whole number from 0 to 31");
  const info = probe(file);
  const { voice } = req.stream === undefined ? takeOf(root, file) : {};
  if (voice) return { file, spoken: lineUp(voice, info.duration, root), stream: 0, info };
  if (stream >= info.audioStreams) throw new PlanError("stream", `the recording has ${info.audioStreams} audio stream(s)`, "no_audio");
  return { file, spoken: file, stream, info };
}

/**
 * What was recorded beside a video, for a job that listens to it or renders it: a voice kept in several
 * files (the mic was muted in between, lib/take.mjs) is made one here, so everything after hears one voice.
 */
function takeOf(root, file) {
  const take = readTake(root, file);
  if (take.voice?.then) take.voice = oneVoice(take.voice, root);
  return take;
}

/**
 * A voice's files as one, on the first one's clock, made once and kept with the other working files. A file
 * with no sound in it (the mic was unmuted as the take was stopped) is passed over.
 */
function oneVoice(voice, root) {
  const pieces = [{ path: voice.path, offset: voice.offset }, ...voice.then].filter((piece, k) => k === 0 || probe(piece.path).audioStreams > 0);
  if (pieces.length === 1) return pieces[0];
  const made = pieces.map((piece) => {
    const st = statSync(piece.path);
    return [piece.path, st.size, Math.round(st.mtimeMs), piece.offset];
  });
  const target = path.join(workDir(root, "voice"), `${hash(["joined", made])}.flac`);
  // Swept like the rest, but never marked as used: the preview and the render name what they made by this
  // file's date, so touching it would make both again every time. Two weeks on it is simply made once more.
  sweepWork(root, "voice");
  if (!isPlainFile(target)) {
    const tmp = `${target}.part.flac`;
    rmSync(tmp, { force: true });
    run([...joinedVoice(pieces), "-vn", "-c:a", "flac", tmp]);
    renameSync(tmp, target);
  }
  return { path: target, offset: voice.offset };
}

/** A take's voice as a file that starts and ends with the video, made once. 16 kHz mono is what listens to it. */
function lineUp(voice, seconds, root) {
  if (!probe(voice.path).audioStreams) throw new PlanError("path", "the voice file has no sound in it", "no_audio");
  const st = statSync(voice.path);
  const target = path.join(workDir(root, "voice"), `${hash([voice.path, st.size, Math.round(st.mtimeMs), voice.offset, seconds])}.flac`);
  sweepWork(root, "voice", target);
  if (!isPlainFile(target)) {
    const tmp = `${target}.part.flac`;
    rmSync(tmp, { force: true });
    run(["-i", voice.path, "-map", "0:a:0", "-vn", "-af", onVideoClock(voice.offset, seconds), "-ac", "1", "-ar", "16000", "-c:a", "flac", tmp]);
    renameSync(tmp, target);
  }
  return target;
}

// What the speech model said no with, as a code the page can act on. The model's own words are not
// passed on: they are a stranger's text, and the person needs to know which of four things to fix.
function sttError(err) {
  const status = err?.status;
  if (status === 401 || status === 403) return new PlanError("key", "OpenRouter did not accept this key", "bad_key");
  if (status === 402) return new PlanError("key", "this OpenRouter account has no credit left", "no_credit");
  if (status === 429) return new PlanError("transcribe", "OpenRouter is rate limiting this key; try again in a minute", "rate_limited");
  if (status) return new PlanError("transcribe", `the speech model answered ${status}`, "stt_failed");
  if (/no word timings/.test(String(err?.message))) return new PlanError("transcribe", "the speech model heard no words in part of this recording", "no_speech");
  return new PlanError("transcribe", "could not reach OpenRouter", "offline");
}

// Each piece's words are kept beside the piece, so a run that stopped at piece seven of twelve starts
// again at piece seven. The speech model is paid by the minute and is the slow step.
async function transcribeJob(req, { root, emit }) {
  fields(req, "request", ["path", "stream", "key"]);
  const apiKey = guardApiKey(req.key);
  const { path: rel, seconds, pieces } = audioJob({ path: req.path, stream: req.stream }, { root, emit });
  const captions = [];
  for (const piece of pieces) {
    const audioPath = path.join(root, piece.file);
    const kept = audioPath.replace(/\.mp3$/, ".words.json");
    let words;
    try {
      words = JSON.parse(readFileSync(kept, "utf8"));
    } catch {
      try {
        ({ words } = await transcribeWithOpenRouter({ apiKey, model: OPENROUTER_STT_DEFAULT_MODEL, audioPath }));
      } catch (err) {
        throw sttError(err);
      }
      writeFileSync(`${kept}.part`, JSON.stringify(words));
      renameSync(`${kept}.part`, kept);
    }
    for (const w of ownedWords(piece, words)) captions.push({ text: w.word, startMs: Math.round(w.start * 1000), endMs: Math.round(w.end * 1000) });
    emit({ event: "progress", stage: "transcribe", done: piece.index + 1, total: pieces.length });
  }
  if (!captions.length) throw new PlanError("transcribe", "the speech model heard no words in this recording", "no_speech");
  return { path: rel, seconds, model: OPENROUTER_STT_DEFAULT_MODEL, captions };
}

// A cut list says which words go. Where the cut falls is decided on the audio: every join moves to the
// quietest 10 ms beside the word, and a silence is measured on the waveform, not on the transcript's
// timings. So the same list gives the same ranges every time, and the page never places a cut itself.
// One cut is not made: a tic or filler with no quiet join beside it stays in, because a habit heard is
// better than a word clipped, and the answer lists it in `kept`.
// Unless the list asks for a tight cut, the cut is also paced (lib/pacing.mjs): a pause after a sentence is
// left longer than one inside a sentence, and a join keeps the take's own silence, which may add a short
// range of pure pause between two others. The list's `gaps` say which, as they always have.
// It also takes out what the list cannot name: a cough or a throat clear the speech model never wrote
// down, alone in a pause between two kept words (`trimSounds` holds the rules), listed in `sounds`.
//
// A silence of five seconds or more is a wait, not a pause (WAITS in lib/cut.mjs): it stays, as ranges
// with `speed` and `mute: true`, and `counts.wait` says how many. That is this helper's own doing and
// no key in the request asks for it, because an older helper refuses a key it does not know; an older
// helper's answer simply has no wait in it.
function cutJob(req, { root }) {
  fields(req, "request", ["path", "stream", "captions", "spec"]);
  const { file, spoken, stream, info } = voiceOf(req, root);
  const captions = guardCaptions(req.captions);
  const spec = guardCutSpec(req.spec, captions.length);
  let why;
  try {
    why = removedWords(captions, spec);
  } catch (err) {
    // A cut whose text is not the words at its place: the list was made from another transcript.
    throw new PlanError("spec.cuts", err.message);
  }
  if (why.size >= captions.length) throw new PlanError("spec", "cuts every word");
  const fps = info.rate ? workingRate(info.rate).value : 30;
  const { env, threshold } = loudness(spoken, stream);
  const pacing = pacingFor(spec.gaps);
  const speech = pacing ? speechMap(env, threshold) : null;
  const kept = clippingHabits(captions, why, env, threshold, speech);
  for (const i of kept) why.delete(i);
  let joined;
  if (pacing) {
    // The joins get their silence, and a habit with none to join on stays in, like one that would clip.
    const paced = cutIntervals(captions, why, habitWords(why), env, threshold, pacing);
    joined = paced.intervals;
    why = paced.why;
    kept.push(...paced.kept);
    kept.sort((a, b) => a - b);
  } else joined = keptIntervals(captions, why, env);
  const { intervals, sounds } = trimSounds(subtractTrims(joined, spec.trims, env), captions, why, env, threshold);
  const shortened = pacing
    ? shortenGaps(intervals, env, threshold, pacing.gaps.clause, WAITS, { limitFor: gapPolicy(pacing, captions, why), speech })
    : shortenGaps(intervals, env, threshold, spec.gaps, WAITS);
  const { keep, dropped } = shortPieces(shortened, captions, why, 2 / fps);
  for (const d of dropped) d.words.forEach((i) => why.set(i, "short"));
  const ranges = keep.map((r) => ({ start: +r.start.toFixed(3), end: +r.end.toFixed(3), ...(r.speed && { speed: r.speed, mute: true }) }));
  const laid = layoutRanges(ranges.map((r) => ({ source: "a", ...r })), fps);
  const counts = {};
  for (const reason of why.values()) counts[reason] = (counts[reason] ?? 0) + 1;
  // A wait that runs across a join is two ranges side by side; it is still one wait.
  const waits = ranges.filter((r, k) => r.speed && !ranges[k - 1]?.speed).length;
  if (waits) counts.wait = waits;
  if (sounds.length) counts.sound = sounds.length;
  // Chapters are held to YouTube's rules (three or more, ten seconds each, none on a cut word). A list
  // that breaks one is still a good cut, so the reason comes back beside the ranges.
  let chapters = null;
  let chapterProblem = null;
  if (spec.chapters?.length) {
    try {
      chapters = chapterLines(spec.chapters, captions, (t) => mapSourceTime(laid, fps, "a", t));
    } catch (err) {
      chapterProblem = err.message;
    }
  }
  return {
    path: relative(root, file),
    fps: Number(fps.toFixed(3)),
    seconds: { source: info.duration, cut: Number((laid.reduce((n, r) => n + r.frames, 0) / fps).toFixed(3)) },
    ranges,
    removed: [...why.entries()].sort((a, b) => a[0] - b[0]),
    counts,
    kept: kept.map((i) => [i, "clips"]),
    trims: spec.trims?.length ?? 0,
    sounds: sounds.map((s) => ({ start: +s.start.toFixed(3), end: +s.end.toFixed(3) })),
    chapters,
    chapterProblem,
  };
}

// A build of a look's background that was stopped leaves its working files; one still running is minutes old.
const LOOK_BUILD_STALE_MS = 3600 * 1000;
const LOOK_BUILD_LEFT = /^(still-\d+\.(jpe?g|png)|drift-\d+\.part\.mp4)$/;

/**
 * A look's moving background, made once for a folder and a picture size: the still the helper carries,
 * written out and drifted (`driftLoop`). Kept in `.duct/looks` in a folder named for what it was made
 * from, so the next render of any recording here finds it, and cleared like other working files once
 * nobody has used it for two weeks.
 */
function lookBackground(root, look, emit) {
  const still = lookStill(look);
  const [width, height] = look.canvas;
  const dir = workDir(root, "looks", hash([still.toString("base64"), width, height]));
  sweepWork(root, "looks", dir);
  const loop = path.join(dir, "drift.mp4");
  if (isPlainFile(loop)) return loop;
  // Only what a stopped build leaves, by its own names, and only where the folder is really the helper's:
  // one that is a link could point at the person's own files.
  if (realpathSync(dir) === path.join(realpathSync(root), ".duct", "looks", path.basename(dir))) {
    for (const name of readdirSync(dir)) {
      if (!LOOK_BUILD_LEFT.test(name)) continue;
      const left = path.join(dir, name);
      let st;
      try {
        st = lstatSync(left);
      } catch {
        continue;
      }
      if (st.isFile() && Date.now() - st.mtimeMs > LOOK_BUILD_STALE_MS) rmSync(left, { force: true });
    }
  }
  // Names of this run's own, so two renders that start together each build one and neither writes into
  // the other's; the rename puts a whole file in place whichever finishes last.
  const from = path.join(dir, `still-${process.pid}${path.extname(look.still)}`);
  const tmp = path.join(dir, `drift-${process.pid}.part.mp4`);
  try {
    // Removed first, then made new: a link planted under either name is replaced, never written through.
    for (const file of [from, tmp]) rmSync(file, { force: true });
    writeFileSync(from, still, { flag: "wx" });
    emit({ event: "log", message: `building the background for "${look.name}" at ${width}x${height}, once for this folder` });
    driftLoop(from, tmp, { width, height });
    renameSync(tmp, loop);
  } finally {
    for (const file of [from, tmp]) rmSync(file, { force: true });
  }
  return loop;
}

function renderJob(req, { root, assets, emit }) {
  fields(req, "request", ["edit", "out", "encoder", "captions", "captionStyle"]);
  const words = req.captions === undefined ? null : guardCaptions(req.captions);
  // Captions on the video itself, in one of the styles `probe` listed. They are the words, so they need them.
  const drawn = req.captionStyle ?? null;
  if (drawn !== null) {
    if (!CAPTION_STYLES.includes(drawn)) throw new PlanError("captionStyle", `must be one of ${CAPTION_STYLES.join(", ")}`);
    if (!words) throw new PlanError("captionStyle", "needs the words, in captions");
    if (!canDrawCaptions()) throw new PlanError("captionStyle", "this ffmpeg cannot draw captions", "no_captions");
  }
  const encoder = req.encoder ?? (process.platform === "darwin" ? "hw" : "x264");
  if (!ENCODERS.includes(encoder)) throw new PlanError("encoder", `must be one of ${ENCODERS.join(", ")}`);
  let edit = guardEdit(req.edit, { root });
  // A plan's rate is the one `cut` answered. A cut kept from before that was held to `workingRate` may
  // still say 120, and no page states a rate of its own, so it is held here too.
  if (edit.fps !== undefined) {
    const held = workingRate(edit.fps);
    edit.fps = `${held.num}/${held.den}`;
  }
  // What was recorded beside each video. A camera the plan names itself is the plan's choice.
  const taken = [];
  for (const source of Object.values(edit.sources)) {
    const { voice, camera, warnings: left } = takeOf(root, source.path);
    if (voice && source.audioStream === undefined) source.voice = voice;
    if (camera && !source.camera) source.camera = camera;
    taken.push(...left);
  }
  const hasCamera = Boolean(edit.camera || edit.webcam || Object.values(edit.sources).some((s) => s.camera));

  // A look is a style fitted to this recording (lib/look.mjs): the first source's shape decides the
  // picture's size and the card, every source is shown whole, and a take's camera goes where the look
  // puts it. Its background is built further down, once the plan has passed every check.
  let look = null;
  if (LOOKS.includes(edit.style)) {
    const first = firstSource(edit);
    const info = probe(first.path);
    const [width, height] = first.crop ?? [info.width, info.height];
    look = lookFor(edit.style, { width, height, camera: Object.values(edit.sources).some((s) => s.camera) });
    if (!look) throw new PlanError("edit.style", `"${edit.style}" is for a video that is wider than it is tall`);
    for (const source of Object.values(edit.sources)) source.aspect ??= "keep";
    edit = applyStyle({ ...edit, style: look });
  } else if (edit.style) {
    // Any other style is ours too, not the plan's: the plan only names it. Its library files come from the
    // asset folder the shell points at; one that needs a file that is not there is refused before any work.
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

  if (!edit.camera && !edit.webcam && Object.values(edit.sources).some((s) => s.camera)) edit.camera = cornerCamera(canvasOf(edit));
  if (edit.camera && !Object.keys(edit.camera.states ?? {}).length) throw new PlanError("edit.camera.states", "a camera needs at least one state, its own or its style's");
  // Last of the checks, because it makes the output's folder: a refused plan leaves nothing behind.
  const out = guardOutput(root, req.out);
  // The caption files take the video's name, and a name that is taken is refused now, not after minutes
  // of rendering: the page then asks for the next name, as it does for a video that is already there.
  if (words) for (const format of CAPTION_FORMATS) guardCaptionOutput(root, req.out, format);
  if (look && !edit.background) edit.background = { video: lookBackground(root, look, emit) };
  const { timeline, warnings } = buildTimeline(edit, { name: path.basename(out, path.extname(out)) });
  const plan = readTimeline(timeline);
  // One working folder per set of recordings, so a second render of the same recording reuses every
  // batch the first one finished, whatever the two outputs are called.
  const work = workDir(root, "render", hash(Object.values(edit.sources).map((s) => s.path).sort()));
  sweepWork(root, "render", work);
  sweepStopped(root, work);
  const tmp = path.join(work, `out-${hash([out, Date.now()])}${path.extname(out)}`);
  // The words of the plan's first recording, moved onto the finished video's clock: a word whose middle
  // was cut is in no caption, and one inside a stretch that plays fast is where it is heard.
  const onVideo = (said) => cuesFrom(retimeCaptions(said, plan.ranges, plan.fps, plan.ranges[0].source), { totalMs: Math.round((plan.totalFrames / plan.fps) * 1000) });
  const cues = words ? onVideo(words) : [];
  // On the video, only what the font can write: a recording with a letter it lacks gets no captions
  // there at all, because the letter would be drawn as an empty box. The files still get every word.
  const written = drawn ? drawnWords(words, captionLetters()) : null;
  const drawnCues = written ? onVideo(written) : [];
  // What the caption filter opens by itself is kept out of the attached folder, for this render only.
  const drawing = drawnCues.length ? captionFolder() : null;
  let summary;
  let captions = null;
  try {
    summary = render(plan, {
      out: tmp,
      work,
      encoder,
      // A wait the cut sped up carries a fast-forward mark, so the viewer sees time was skipped. The
      // author's command line leaves it off: that format lays its own fast-forward cue over a wait.
      markWaits: true,
      ...(drawing && { captions: { cues: drawnCues, ...drawing } }),
      log: (message) => emit({ event: "log", message }),
      progress: (p) => emit({ event: "progress", ...p }),
    });
    // Looked at again here, because a render takes minutes and the name could have been taken meanwhile.
    guardOutput(root, req.out);
    renameSync(tmp, out);
    if (cues.length) captions = writeCaptions(root, req.out, tmp, cues);
    // Said only when it is true: the words are on the video. A caption file that could not be written
    // (its name was taken while the render ran) does not undo that.
    if (drawing) captions = { ...captions, style: drawn };
  } finally {
    rmSync(tmp, { force: true });
    if (drawing) rmSync(drawing.dir, { recursive: true, force: true });
  }
  return {
    out: relative(root, out),
    seconds: summary.seconds,
    batches: summary.batches,
    rendered: summary.rendered,
    elapsed: summary.elapsed,
    loudness: summary.loudness,
    ...(captions && { captions }),
    warnings: [...taken, ...warnings, ...summary.warnings],
  };
}

let letters = null;

/** The characters the caption font can write (`lib/font.mjs`), read once from the font the helper carries. */
function captionLetters() {
  letters ??= lettersOf(Buffer.from(ASSETS[CAPTION_FONT.file], "base64"));
  return letters;
}

// Where the caption filter's own two files are kept for one render: the caption file of each batch, and
// under `fonts` the one font the helper carries (styles/assets/). libass is built to look nowhere else,
// so a caption is drawn in this font on every computer or not at all.
//
// The filter opens both by itself, past the input allowlists, and libass opens every file in its font
// folder as a font. The attached folder may be one several people write to (a shared or synced one),
// where a check before the render could be undone during it. So neither file is kept there: each render
// gets a folder of its own among this computer's temporary files, which only this user can write to,
// made new and removed when the render ends.
const CAPTION_FOLDER = "duct-captions-";
// A render that is stopped is killed and removes nothing, so the next one removes what it left. A day is
// longer than any render: one running in another window keeps its folder.
const CAPTION_FOLDER_KEPT_MS = 24 * 60 * 60 * 1000;

function captionFolder() {
  const tmp = tmpdir();
  try {
    for (const name of readdirSync(tmp)) {
      if (!name.startsWith(CAPTION_FOLDER)) continue;
      const old = path.join(tmp, name);
      const st = lstatSync(old);
      // A real folder of this user's, never a link and never somebody else's on a computer they share.
      const ours = st.isDirectory() && (!process.getuid || st.uid === process.getuid());
      if (ours && Date.now() - st.mtimeMs > CAPTION_FOLDER_KEPT_MS) rmSync(old, { recursive: true, force: true });
    }
  } catch {
    // Tidying is not what the render is for: a folder that cannot be read or removed is left.
  }
  const dir = mkdtempSync(path.join(tmp, CAPTION_FOLDER));
  const fonts = path.join(dir, "fonts");
  mkdirSync(fonts);
  writeFileSync(path.join(fonts, CAPTION_FONT.file), Buffer.from(ASSETS[CAPTION_FONT.file], "base64"));
  return { dir, fonts };
}

// The caption files of a finished render, beside it and under its name. Each is written whole among the
// working files and then given its name, like the video, so a stop leaves no half of one for a player
// to open. The video is already there by now: a caption file that cannot be written (the name was taken
// while the render ran, the disk filled) is left out of the answer and the render still stands.
function writeCaptions(root, relOut, tmp, cues) {
  const made = {};
  for (const format of CAPTION_FORMATS) {
    const part = `${tmp.slice(0, -path.extname(tmp).length)}.${format}`;
    try {
      const file = guardCaptionOutput(root, relOut, format);
      writeFileSync(part, captionText[format](cues));
      renameSync(part, file);
      made[format] = relative(root, file);
    } catch {
      // Nothing to say: the answer lists the files that are there.
    } finally {
      rmSync(part, { force: true });
    }
  }
  return Object.keys(made).length ? { ...made, cues: cues.length } : null;
}

// A finished video goes to the scheduler that will post it, straight from this computer: Duct's servers
// never hold the file. The page brings the address from the scheduler's own answer; nothing of the
// answer's body comes back, only that it worked and how many bytes went.
async function uploadJob(req, { root, emit, transport }) {
  fields(req, "request", ["path", "url", "headers"]);
  const file = existingFile(root, req.path, "path", UPLOAD_EXT);
  const url = guardUploadUrl(req.url);
  const headers = guardUploadHeaders(req.headers);
  const { bytes } = await putFile({ file, url, headers, emit, ...transport });
  return { path: relative(root, file), bytes, host: url.hostname };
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
 * Resolves to the exit code. Never rejects: every failure is an `error` event. `transport` is for
 * tests: what `upload` reaches the network with (`putFile` in lib/upload.mjs lists them).
 */
export async function runJob(argv, stdin, emit, transport = {}) {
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
    const ctx = { root, assets, emit, transport };
    const handler = { probe: probeJob, thumbnail: thumbnailJob, stills: stillsJob, audio: audioJob, listen: listenJob, transcribe: transcribeJob, cut: cutJob, render: renderJob, upload: uploadJob }[job];
    const result = await handler(req, ctx);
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
  process.exitCode = await runJob(argv, stdin, writeLine);
}
