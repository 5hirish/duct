/**
 * Playing a recording that is on this computer (#701): what to play, asked of
 * the desktop shell, and where a player is in it, worked out here.
 *
 * The page cannot open a file in someone's folder. The shell answers with
 * addresses it serves itself, only to this window and only while the folder
 * is attached, and the player plays those: nothing is uploaded and no file is
 * read into the page. A take made by Duct's own recorder is up to three files
 * (the screen, the voice, the camera) that began a moment apart, and the
 * answer says how far.
 *
 * Gated on the shell's `playRecordings` capability. A browser and an older
 * shell have no player, and their screens are laid out without one.
 *
 * The arithmetic below is in seconds of the recording. Cuts and words are
 * indexes everywhere else (`lib/editor.js`); here they become moments, taken
 * from the words' own times. Render places a cut on the audio more finely, so
 * what "Skip the cuts" plays is close to the finished video and not equal to it.
 */

import { JobCode } from "./editorShell.js";
import { getShellInfo } from "./shell.js";

function tauri(command, args) {
  return window.__TAURI__.core.invoke(command, args);
}

/** Whether this window plays a recording: the desktop app, once its shell says so. */
export async function playerSupported(shellInfo = getShellInfo) {
  try {
    const info = await shellInfo();
    return Boolean(info?.capabilities?.playRecordings);
  } catch {
    return false;
  }
}

const playable = (track) => typeof track?.url === "string" && track.url.length > 0;

/**
 * What to play for a recording: `{ media }` with `video: { url }` and, for a
 * take from Duct's recorder, `voice` and `camera` (`{ url, startsAfterMs }`),
 * the camera also with `off` when it was switched off while recording (the
 * stretches of the video it was off for, `[[from, to]]` in seconds);
 * `{ code }` (a `JobCode`) when it cannot be opened; null where there is no
 * player to show at all.
 */
export async function openRecording(grantId, path, { invoke = tauri, supported = playerSupported } = {}) {
  if (!grantId || !path || !(await supported())) return null;
  let opened;
  try {
    opened = await invoke("recording_open", { grantId, path });
  } catch {
    return { code: JobCode.FAILED };
  }
  if (!opened?.ok || !playable(opened.video)) {
    return { code: [JobCode.NOT_FOUND, JobCode.REVOKED].includes(opened?.code) ? opened.code : JobCode.FAILED };
  }
  const media = { video: { url: opened.video.url } };
  for (const track of ["voice", "camera"]) {
    if (playable(opened[track])) media[track] = { url: opened[track].url, startsAfterMs: Number(opened[track].startsAfterMs) || 0 };
  }
  const off = stretchesOff(opened.camera?.off);
  if (media.camera && off.length) media.camera.off = off;
  return { media };
}

/** The stretches that are plainly a from and a later to, in seconds; anything else in the list is passed over. */
function stretchesOff(list) {
  if (!Array.isArray(list)) return [];
  return list
    .filter((pair) => Array.isArray(pair) && pair.length === 2 && pair.every(Number.isFinite) && pair[0] >= 0 && pair[1] > pair[0])
    .map(([from, to]) => [from / 1000, to / 1000]);
}

/**
 * Whether a take's camera was switched off at this moment of the recording.
 * Its file is one file, the picture standing still through such a stretch, so
 * the player hides it there, as the render does.
 */
export function cameraOffAt(camera, seconds) {
  return (camera?.off || []).some(([from, to]) => seconds >= from && seconds < to);
}

// ---------------------------------------------------------------------------
// Where the cuts and the words are, in seconds
// ---------------------------------------------------------------------------

// Two cuts this close play as one: nothing that can be heard is between them.
const JOINED = 0.08;
// A word stays lit over the breath after it, so the light does not flicker.
const WORD_TAIL = 0.25;

/** A cut list on the recording's clock, in order: `{ start, end, why, off }`. */
export function cutSpans(cut, words) {
  return (cut?.cuts || [])
    .map((c) => ({ start: words?.[c.words[0]]?.startMs / 1000, end: words?.[c.words[1]]?.endMs / 1000, why: c.why, off: Boolean(c.off) }))
    .filter((span) => span.end > span.start)
    .sort((a, b) => a.start - b.start);
}

/**
 * The cuts a bar of this length marks: the ones switched on, held inside it.
 * A recording replaced by a shorter one of the same name has cuts past its
 * end, and a mark there would be drawn over whatever is beside the bar.
 */
export function marksOn(spans, length) {
  return spans.filter((span) => !span.off && span.start < length).map((span) => (span.end > length ? { ...span, end: length } : span));
}

/**
 * The moments a bar of this length can show: the ones inside it. A recording
 * replaced by a shorter one of the same name has moments past its end.
 */
export function momentsOn(moments, length) {
  return (moments || []).filter((at) => at >= 0 && at < length);
}

/**
 * Where each marked moment sits in the transcript: the word being said then,
 * or the next one when it fell in a silence. `Map(word index → seconds)`, the
 * earliest moment where two land on one word; a moment after the last word
 * has no word to sit on.
 */
export function momentWords(moments, words) {
  const at = new Map();
  for (const moment of moments || []) {
    let word = wordAt(words, moment);
    if (word === -1) word = (words || []).findIndex((w) => w.startMs >= moment * 1000);
    if (word !== -1 && !at.has(word)) at.set(word, moment);
  }
  return at;
}

/** Where to go on from when the cuts are skipped: past every cut that `at` is in, or `at` itself. */
export function pastCuts(spans, at) {
  let to = at;
  for (const span of spans) {
    if (span.off || span.end <= to) continue;
    if (span.start > to + (to === at ? 0 : JOINED)) break;
    to = span.end;
  }
  return to;
}

/** The cut at a moment, for naming it: one `slack` seconds away still counts, because a filler is narrower than a pointer. */
export function cutAt(spans, at, slack = 0) {
  let nearest = null;
  let gap = Infinity;
  for (const span of spans) {
    if (span.off) continue;
    const away = Math.max(span.start - at, at - span.end, 0);
    if (away <= slack && away < gap) {
      nearest = span;
      gap = away;
    }
  }
  return nearest;
}

/** The word being said at a moment, as its index; -1 in a silence. */
export function wordAt(words, at) {
  const ms = at * 1000;
  let low = 0;
  let high = (words?.length || 0) - 1;
  let found = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (words[middle].startMs <= ms) {
      found = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return found >= 0 && ms < words[found].endMs + WORD_TAIL * 1000 ? found : -1;
}

/**
 * Where the player is, shared without a render: a transcript of an hour is
 * thousands of words, and the moment changes sixty times a second. The player
 * publishes; whoever follows along listens; `playFrom` goes the other way.
 */
export function createPlayhead() {
  const listeners = new Set();
  let play = null;
  return {
    at: 0,
    publish(at) {
      this.at = at;
      for (const listener of listeners) listener(at);
    },
    listen(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    /** The player says how to play from a moment; the answer takes it back. */
    drive(how) {
      play = how;
      return () => {
        if (play === how) play = null;
      };
    },
    playFrom(at) {
      play?.(at);
    },
  };
}
