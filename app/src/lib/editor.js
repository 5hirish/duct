/**
 * Editor Studio's cut list, as the page reads and edits it (issue #599).
 *
 * Pure: no shell, no network, no React. A word's index in the transcript is
 * its name everywhere (in a cut, in a chapter, in what the helper is sent),
 * so everything here works in indexes and never in times. Where a cut falls
 * in the recording is decided by the helper on the audio; the page never
 * places one, it only says which words go.
 *
 * A cut list is `{ level, cuts: [{ words: [first, last], text, why, off }],
 * chapters: [{ word, title }] }`. Every edit returns a new list.
 */

import { CutReason, EditorStatus } from "./editorEnums.js";
import { CAPTION_BAND, captionsOn } from "./editorCaptions.js";
import { PLAIN_LOOK, lookOf } from "./editorLooks.js";
import { planZooms } from "./editorZooms.js";

// A silence this long starts a new paragraph on screen: about where a person
// stopped to think. Long stretches without one break at the next sentence end.
const PARAGRAPH_GAP_MS = 1200;
const PARAGRAPH_WORDS = 60;
const PARAGRAPH_MAX_WORDS = 140;
const SENTENCE_END = /[.?!…]["')\]]?$/;

/** `seconds` as a person reads a length: `4:33`, `1:02:07`. */
export function clock(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

/** A recording's name without its folders or extension, for a first title. */
export function titleFromPath(path) {
  const name = String(path || "").split("/").pop() || "";
  // Separators become spaces, except a hyphen inside a date or a number.
  return name.replace(/\.[^.]+$/, "").replace(/_+|(?<!\d)-+|-+(?!\d)/g, " ").replace(/\s+/g, " ").trim();
}

// What a screen recorder calls a file it was not asked to name: Duct's own
// ("2026-12-09 at 23.18.57") and the one in macOS ("Screen Recording
// 2026-12-09 at 11.18.57 PM", with a narrow space before the PM).
const RECORDED_AT = /^(?:Screen Recording )?(\d{4})-(\d{2})-(\d{2}) at (\d{1,2})\.(\d{2})\.(\d{2})(?:\s(AM|PM))?$/;

/**
 * When a recording was made, where its title is only that: a `Date`, so the
 * screen can say it as a person would. Null for any name somebody chose.
 */
export function recordedAt(title) {
  const found = RECORDED_AT.exec(String(title || "").trim());
  if (!found) return null;
  const [, year, month, day, hour, minute, second, half] = found;
  const hours = half ? (Number(hour) % 12) + (half === "PM" ? 12 : 0) : Number(hour);
  const at = new Date(Number(year), Number(month) - 1, Number(day), hours, Number(minute), Number(second));
  // A date that does not exist rolls over into another: that is a name, not a date.
  return at.getMonth() === Number(month) - 1 && at.getDate() === Number(day) && at.getHours() === hours ? at : null;
}

/** The helper's `probe` result as the backend stores it: everything but the path. */
export function probeBody(probe) {
  return {
    seconds: probe.seconds,
    width: probe.width ?? null,
    height: probe.height ?? null,
    fps: probe.fps ?? null,
    audioStreams: probe.audioStreams ?? 0,
    bytes: probe.bytes ?? null,
  };
}

// ---------------------------------------------------------------------------
// The list of videos
// ---------------------------------------------------------------------------

/**
 * The video whose cut list is waiting for the person, newest first: the one
 * thing on the list page that needs them. Null when none does.
 */
export function waitingVideo(rows) {
  return (rows || []).find((row) => row.status === EditorStatus.PROPOSED && row.cuts) || null;
}

/**
 * A row's cuts by reason, largest first, as `[why, count]`. Reasons past
 * `limit` are left out: the card has room for a few numbers, and the review
 * screen has them all.
 */
export function topReasons(byReason, limit = 4) {
  const order = Object.values(CutReason);
  return Object.entries(byReason || {})
    .filter(([, count]) => count > 0)
    .sort((a, b) => b[1] - a[1] || order.indexOf(a[0]) - order.indexOf(b[0]))
    .slice(0, limit);
}

/**
 * The recordings in a folder that are not a video yet, newest first by the
 * date the shell gives (`stats[path].modified`). A shell that lists names
 * only gets latest name first: a screen recorder names its files by date, so
 * that is usually the same order. Duct's own renders are left out, and so is
 * the voice and the camera Duct's recorder writes beside a take
 * (`a.voice.mp4` and `a.camera.mov` beside `a.mp4`): they are part of that
 * take, not takes of their own.
 */
export function notEditedYet(files, rows, grantId, stats = {}) {
  const taken = new Set((rows || []).filter((row) => row.folder?.grant_id === grantId).map((row) => row.path));
  const changed = (file) => stats[file]?.modified || 0;
  return (files || [])
    .filter((file) => !taken.has(file) && !/\.((edited(-\d+)?|voice)\.mp4|camera\.mov)$/i.test(file))
    .sort((a, b) => changed(b) - changed(a) || b.localeCompare(a, undefined, { numeric: true }));
}

/**
 * The take that landed since the person last looked: the newest of the
 * shelf's recordings (`{ path, modified? }`) written after `since`
 * (milliseconds since 1970). Null when there is none, and always where the
 * shell gives no dates, because "new" then cannot be told. Whatever made the
 * file (a screen recorder, a phone, a camera's card) is the same to this.
 */
export function newTake(recordings, since) {
  if (!Number.isFinite(since)) return null;
  let newest = null;
  for (const recording of recordings || []) {
    const at = Number(recording?.modified);
    if (at > since && (!newest || at > newest.modified)) newest = recording;
  }
  return newest;
}

/** Whether a recording is sound only, by its name (`AUDIO_EXT` in `engine/lib/guard.mjs`). */
export function isAudioPath(path) {
  return /\.(mp3|wav|m4a|flac|aac|ogg)$/i.test(String(path || ""));
}

/** Whether two moments fall on the same day where the person is. */
export function sameDay(a, b) {
  const x = new Date(a);
  const y = new Date(b);
  return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate();
}

/**
 * Of the cuts Duct proposed in a list, the share the person left on, 0 to
 * 100. Null when Duct proposed none (a list of the person's own cuts).
 */
export function proposalsKept(cut) {
  const proposed = (cut?.cuts || []).filter((c) => c.why !== CutReason.YOURS);
  if (!proposed.length) return null;
  return Math.round((proposed.filter((c) => !c.off).length / proposed.length) * 100);
}

// ---------------------------------------------------------------------------
// Reading a list
// ---------------------------------------------------------------------------

/**
 * What a list would remove: how many cuts are on and off, the words that go,
 * the seconds of talking in them, and the cuts on by reason. The seconds are
 * the words' own time only; the pauses the helper also shortens are measured
 * on the audio and known after Apply.
 */
export function cutTotals(cut, words) {
  const totals = { on: 0, off: 0, words: 0, spokenSeconds: 0, byReason: {} };
  for (const c of cut?.cuts || []) {
    if (c.off) {
      totals.off += 1;
      continue;
    }
    const [first, last] = c.words;
    totals.on += 1;
    totals.words += last - first + 1;
    totals.byReason[c.why] = (totals.byReason[c.why] || 0) + 1;
    if (words?.[first] && words?.[last]) totals.spokenSeconds += Math.max(0, words[last].endMs - words[first].startMs) / 1000;
  }
  return totals;
}

/**
 * The transcript as paragraphs of runs, ready to draw. A run is a stretch of
 * kept words (`{ first, last }`) or one cut (`{ first, last, cut }`, where
 * `cut` is its index in the list). A paragraph never ends inside a cut, so a
 * cut is always one thing to click.
 */
export function paragraphs(words, cuts) {
  const count = words?.length || 0;
  const cutAt = new Array(count).fill(-1);
  (cuts || []).forEach((c, n) => {
    for (let i = Math.max(0, c.words[0]); i <= Math.min(count - 1, c.words[1]); i += 1) {
      if (cutAt[i] === -1) cutAt[i] = n;
    }
  });
  const out = [];
  let runs = [];
  let start = 0;
  const close = (end) => {
    if (runs.length) out.push({ first: start, last: end, startMs: words[start].startMs, runs });
    runs = [];
    start = end + 1;
  };
  for (let i = 0; i < count; i += 1) {
    const cut = cutAt[i];
    const run = runs[runs.length - 1];
    if (run && (run.cut ?? -1) === cut) run.last = i;
    else runs.push(cut === -1 ? { first: i, last: i } : { first: i, last: i, cut });
    if (i + 1 === count) break;
    if (cut !== -1 && cutAt[i + 1] === cut) continue;
    const length = i - start + 1;
    const gap = words[i + 1].startMs - words[i].endMs;
    const sentence = SENTENCE_END.test(String(words[i].text));
    if (gap >= PARAGRAPH_GAP_MS || (length >= PARAGRAPH_WORDS && sentence) || length >= PARAGRAPH_MAX_WORDS) close(i);
  }
  if (count) close(count - 1);
  return out;
}

/** A word apart from the punctuation around it: `"Tact."` is `["", "Tact", "."]`. */
export function splitWord(text) {
  const [, before, core, after] = /^([^\p{L}\p{N}]*)(.*?)([^\p{L}\p{N}]*)$/su.exec(String(text ?? ""));
  return [before, core, after];
}

/** The words spelled the way this one is, itself included, by place. */
export function sameWords(words, at) {
  const core = splitWord(words?.[at]?.text)[1].toLowerCase();
  if (!core) return [at];
  return words.flatMap((w, n) => (splitWord(w.text)[1].toLowerCase() === core ? [n] : []));
}

/**
 * What a corrected spelling changes, as the backend takes it: `[{ at, text }]`.
 * The punctuation stays with its word, so a name fixed everywhere does not
 * lose its full stops. Empty when nothing would change.
 */
export function wordFixes(words, at, spelling, everywhere) {
  const next = String(spelling ?? "").trim().replace(/\s+/g, " ");
  if (!next) return [];
  return (everywhere ? sameWords(words, at) : [at]).flatMap((n) => {
    const [before, , after] = splitWord(words[n].text);
    const text = before + next + after;
    return text === words[n].text ? [] : [{ at: n, text }];
  });
}

/** YouTube's own rule: three chapters or more, ten seconds each. A shorter video has none to show. */
const CHAPTERS_FROM_SECONDS = 30;

/** Whether this video is long enough to have chapters at all. */
export function hasChapters(video) {
  return (video?.probe?.seconds || 0) >= CHAPTERS_FROM_SECONDS;
}

/** The chapters worth showing for this video. */
export function chaptersOf(video) {
  return hasChapters(video) ? video?.cut?.chapters || [] : [];
}

/** Whether two lists cut the same words, whatever zooms they keep, whatever look they have, captions or none. */
export function sameCuts(a, b) {
  const words = (cut) => ({ ...editBody(cut), zooms: undefined, look: undefined, captions: undefined });
  return JSON.stringify(words(a)) === JSON.stringify(words(b));
}

/** What pressing Apply would put into the video, for the button to say. */
export const ApplyChange = Object.freeze({ CUTS: "cuts", ZOOMS: "zooms", LOOK: "look", CAPTIONS: "captions", BOTH: "both" });

/**
 * What changed between the list that was applied and the one on screen: its
 * cuts (or nothing was applied yet), only the zooms kept, only the look, only
 * whether the words are on the video, or more than one of those. A zoom that
 * was skipped changes nothing the video will be.
 */
export function applyChange(applied, cut) {
  if (!applied || !sameCuts(applied, cut)) return ApplyChange.CUTS;
  const kept = (list) => JSON.stringify((list.zooms || []).filter((z) => z.kept));
  const changed = [
    kept(applied) !== kept(cut) && ApplyChange.ZOOMS,
    lookOf(applied) !== lookOf(cut) && ApplyChange.LOOK,
    captionsOn(applied) !== captionsOn(cut) && ApplyChange.CAPTIONS,
  ].filter(Boolean);
  if (changed.length > 1) return ApplyChange.BOTH;
  return changed[0] || ApplyChange.ZOOMS;
}

/**
 * Whether two lists say the same thing to the backend (order aside). Plain,
 * said or left unsaid, is the same look, and captions said to be on are the
 * same as captions nobody mentioned.
 */
export function sameList(a, b) {
  // Said last, so a list that says captions are on reads the same as one that never mentioned them.
  const said = (cut) => JSON.stringify({ ...editBody({ ...cut, captions: undefined }), look: lookOf(cut), captions: captionsOn(cut) });
  return said(a) === said(b);
}

// ---------------------------------------------------------------------------
// Editing a list
// ---------------------------------------------------------------------------

/**
 * Switch a cut off, or back on. A cut the person made themselves is removed
 * instead: there is no suggestion left to come back to.
 */
export function toggleCut(cut, at) {
  const target = cut.cuts[at];
  if (!target) return cut;
  const cuts = target.why === CutReason.YOURS
    ? cut.cuts.filter((_, n) => n !== at)
    : cut.cuts.map((c, n) => (n === at ? { ...c, off: !c.off } : c));
  return { ...cut, cuts };
}

/**
 * Cut the words from `a` to `b` (either order). Any cut the new one touches
 * is folded into it: one still on widens it, one switched off is dropped,
 * because the person has now said those words go.
 */
export function addCut(cut, a, b, words) {
  let first = Math.min(a, b);
  let last = Math.max(a, b);
  const rest = [];
  for (const c of cut.cuts) {
    const touches = c.words[0] <= last && c.words[1] >= first;
    if (!touches) rest.push(c);
    else if (!c.off) {
      first = Math.min(first, c.words[0]);
      last = Math.max(last, c.words[1]);
    }
  }
  const text = (words || []).slice(first, last + 1).map((w) => w.text).join(" ");
  const cuts = [...rest, { words: [first, last], text, why: CutReason.YOURS, off: false }].sort((x, y) => x.words[0] - y.words[0]);
  return { ...cut, cuts };
}

// ---------------------------------------------------------------------------
// Chapters, and what a marked moment offers (#968)
// ---------------------------------------------------------------------------

/** The most a chapter's name runs to: `CHAPTER_TITLE_CHARS` where the backend places them. */
export const CHAPTER_TITLE_MAX = 60;
// How many of the words that follow name a chapter started by hand, until the person renames it.
const CHAPTER_TITLE_WORDS = 5;

/** Every word a cut that is on takes out, as a set of word numbers. */
function removedWords(cut) {
  const gone = new Set();
  for (const c of cut?.cuts || []) if (!c.off) for (let i = c.words[0]; i <= c.words[1]; i += 1) gone.add(i);
  return gone;
}

/**
 * A name for a chapter that starts at word `at`: the first few words kept from
 * there, as they were said, to the end of their sentence at most and without
 * the comma or full stop they end on. It is a start to rename from, and says
 * where the chapter is while it has no better name.
 */
export function chapterTitle(words, cut, at) {
  const gone = removedWords(cut);
  const said = [];
  for (let i = at; i < (words?.length || 0) && said.length < CHAPTER_TITLE_WORDS; i += 1) {
    if (gone.has(i)) continue;
    said.push(words[i].text);
    if (SENTENCE_END.test(words[i].text)) break;
  }
  const title = said.join(" ").replace(/[.,;:!?…]+$/, "").slice(0, CHAPTER_TITLE_MAX).trim();
  return title ? title[0].toUpperCase() + title.slice(1) : "";
}

// How far back a sentence's first word is looked for. A transcript with no full stops has no
// sentences to find, and a chapter must not jump a paragraph back for the lack of one.
const SENTENCE_REACH = 12;

/**
 * The first word of the sentence a chapter asked for at word `at` belongs to.
 * A mark is pressed a beat into what it marks, or on the last word before it,
 * and a chapter that starts in the middle of a sentence plays from the middle
 * of one. So: the next word when `at` ends its sentence, else the start of the
 * sentence `at` is in, when that is within reach; else `at` itself.
 */
function sentenceStart(words, at) {
  if (SENTENCE_END.test(words[at].text)) return at + 1 < words.length ? at + 1 : at;
  for (let i = at; i >= 0 && at - i <= SENTENCE_REACH; i -= 1) if (i === 0 || SENTENCE_END.test(words[i - 1].text)) return i;
  return at;
}

/**
 * The word a chapter asked for at word `at` starts on: the first word of its
 * sentence (`sentenceStart`), or the next word kept when a cut takes that out,
 * as the backend places one (`place_chapters`). -1 when nothing is kept from
 * there on.
 */
export function chapterWord(cut, at, words) {
  if (!(at >= 0 && at < (words?.length || 0))) return -1;
  const gone = removedWords(cut);
  for (let i = sentenceStart(words, at); i < words.length; i += 1) if (!gone.has(i)) return i;
  return -1;
}

/** Start a chapter at word `at`, or at the next word kept. One already there is left as it is. */
export function addChapter(cut, at, words) {
  const chapters = cut.chapters || [];
  const word = chapterWord(cut, at, words);
  const title = word === -1 ? "" : chapterTitle(words, cut, word);
  if (!title || chapters.some((c) => c.word === word)) return cut;
  return { ...cut, chapters: [...chapters, { word, title }].sort((a, b) => a.word - b.word) };
}

/** Give the chapter at word `at` another name. An empty one changes nothing: a chapter has a name. */
export function renameChapter(cut, at, title) {
  const name = String(title || "").replace(/\s+/g, " ").trim().slice(0, CHAPTER_TITLE_MAX).trim();
  if (!name) return cut;
  return { ...cut, chapters: (cut.chapters || []).map((c) => (c.word === at ? { ...c, title: name } : c)) };
}

/** Take the chapter at word `at` out of the list. */
export function removeChapter(cut, at) {
  return { ...cut, chapters: (cut.chapters || []).filter((c) => c.word !== at) };
}

/** The most marks a cut proposal is sent: the recorder's own cap, and `MAX_MARKS` in the backend. */
const MARKS_MAX = 200;

/** The moments marked while recording (seconds) as the backend takes them: whole milliseconds, in order. */
export function markTimes(moments) {
  return (moments || []).filter((at) => Number.isFinite(at) && at >= 0).map((at) => Math.round(at * 1000)).sort((a, b) => a - b).slice(0, MARKS_MAX);
}

/**
 * The words between the mark before and the mark at word `at`: `[first, last]`,
 * what "Cut back to the last mark" takes out, or null at the first mark. `flags`
 * is where each marked moment sits (`momentWords` in `lib/recordingPlayer.js`).
 * People mark the start of a try and mark again when they start over, so the
 * stretch between two marks is the try they gave up on.
 */
export function markStretch(flags, at) {
  let before = -1;
  for (const word of flags.keys()) if (word < at && word > before) before = word;
  return before === -1 ? null : [before, at - 1];
}

/** Which cut of the person's own takes out all of `[first, last]`, or -1: the stretch is already cut by them. */
export function stretchCut(cut, first, last) {
  return (cut?.cuts || []).findIndex((c) => c.why === CutReason.YOURS && !c.off && c.words[0] <= first && c.words[1] >= last);
}

/** Switch every suggestion with this reason off, or all back on. */
export function setReason(cut, why, off) {
  return { ...cut, cuts: cut.cuts.map((c) => (c.why === why ? { ...c, off } : c)) };
}

/**
 * What `PUT …/cut` takes: word numbers and reasons (the text is read from the
 * transcript there), the zooms the person decided on, when there are any
 * (`lib/editorZooms.js`), the look they chose (`lib/editorLooks.js`), and
 * whether the words are on the video, once they have said (`lib/editorCaptions.js`).
 * Any left out, the backend keeps what it has.
 */
export function editBody(cut) {
  return {
    level: cut.level,
    cuts: (cut.cuts || []).map((c) => ({ words: [c.words[0], c.words[1]], why: c.why, off: Boolean(c.off) })),
    chapters: (cut.chapters || []).map((c) => ({ word: c.word, title: c.title })),
    ...(cut.zooms ? { zooms: cut.zooms } : {}),
    ...(cut.look ? { look: cut.look } : {}),
    ...(typeof cut.captions === "boolean" ? { captions: cut.captions } : {}),
  };
}

// ---------------------------------------------------------------------------
// What the helper is sent, and what of its answer is kept
// ---------------------------------------------------------------------------

// What every helper takes of a word. Anything more is sent only to a helper
// that named it (`wordKeys`, from `helperWordKeys` in `lib/editorShell.js`):
// one from before a key refuses the whole request for it.
const WORD_BASICS = ["text", "startMs", "endMs"];

/**
 * A transcript's words as the helper on this computer takes them. A word
 * this computer placed also says where its sound ends (`soundEndMs`, #966),
 * which a helper that knows it places a cut's edge by.
 */
export function wordsFor(captions, wordKeys = []) {
  const taken = [...WORD_BASICS, ...wordKeys];
  const whole = (word) => Object.keys(word).every((key) => taken.includes(key));
  // The stored list itself where nothing has to go, which is every transcript nobody placed.
  if (captions.every(whole)) return captions;
  return captions.map((word) => (whole(word) ? word : Object.fromEntries(Object.entries(word).filter(([key]) => taken.includes(key)))));
}

/**
 * Whether this computer put the words on their real edges (#966): such a
 * word says where its sound ends. For the count alone. Words placed by the
 * one release before that key (desktop 0.13.0) read as not placed.
 */
export function wordsPlaced(video) {
  return Boolean(video?.transcript?.captions?.some((word) => word.soundEndMs != null));
}

/** The helper's `cut` job for the list on screen: the words and the backend's `spec`. */
export function cutRequest(video, { wordKeys = [] } = {}) {
  return { path: video.path, captions: wordsFor(video.transcript.captions, wordKeys), spec: video.spec };
}

/** A kept range as the backend and the render take it: a wait the helper kept keeps its speed and its silence. */
const keptRange = (r) => ({ start: r.start, end: r.end, ...(r.speed && r.speed !== 1 && { speed: r.speed }), ...(r.mute && { mute: true }) });

/**
 * The helper's `cut` result as Apply records it. `removed` (a line per word)
 * stays on the computer; the counts say the same in a few numbers, and
 * `counts.wait` how many waits play fast.
 */
export function compiledBody(result) {
  return {
    fps: result.fps,
    seconds: { source: result.seconds.source, cut: result.seconds.cut },
    ranges: result.ranges.map(keptRange),
    counts: result.counts || {},
    chapters: result.chapters ?? null,
    chapterProblem: result.chapterProblem ?? null,
    ...(result.kept?.length ? { kept: result.kept.map(([at, why]) => [at, why]) } : {}),
  };
}

// The slowest a wait plays (`WAITS.minSpeed` in engine/lib/cut.mjs). The
// render marks a muted piece this fast as a wait (`isWait` in
// engine/lib/render.mjs), and the page says the same.
const WAIT_SPEED = 4;

/** Whether a kept range, or a piece of the cut laid out, is a wait played fast and silent. */
export const isWait = (range) => Boolean(range?.mute && range.speed >= WAIT_SPEED);

/**
 * The waits the helper kept and plays fast (a page loading, an agent
 * answering): how many, how long they were and how long they play. All zero
 * for a list compiled by a helper from before waits.
 */
export function waitTotals(compiled) {
  const fast = (compiled?.ranges || []).filter(isWait);
  return {
    count: compiled?.counts?.wait || 0,
    seconds: fast.reduce((sum, r) => sum + r.end - r.start, 0),
    plays: fast.reduce((sum, r) => sum + (r.end - r.start) / r.speed, 0),
  };
}

/**
 * The list as it really cuts: a habit cut the helper left in, because cutting
 * it would clip the word beside it (`kept` in its `cut` answer), is shown as
 * not cut and marked `held`. The list itself is not changed; a press on it
 * still switches the person's own choice.
 */
export function heldCuts(cut, compiled) {
  const kept = new Set((compiled?.kept || []).map(([at]) => at));
  if (!cut || !kept.size) return cut;
  const held = (c) => !c.off && Array.from({ length: c.words[1] - c.words[0] + 1 }, (_, k) => c.words[0] + k).every((at) => kept.has(at));
  return { ...cut, cuts: cut.cuts.map((c) => (held(c) ? { ...c, off: true, held: true } : c)) };
}

/** Where the `n`th render of a recording goes: beside it, never on top of a file. */
export function renderOut(path, n = 1) {
  const dot = path.lastIndexOf(".");
  const slash = path.lastIndexOf("/");
  const base = dot > slash + 1 ? path.slice(0, dot) : path;
  return `${base}.edited${n > 1 ? `-${n}` : ""}.mp4`;
}

/**
 * The helper's `render` job for the list that was applied: the kept pieces of
 * one recording, its kept zooms, and its look by name. The helper fits the
 * look to the recording itself; Plain names none, which is the plan as it
 * always was.
 *
 * With `captions`, the recording's words go too, and the helper writes the
 * kept ones beside the video as a caption file (issue #965). With `draw` as
 * well, it draws them on the video, unless the applied list has them off.
 * Each only where the helper said it can (`helperWritesCaptions`, and
 * `captionWords` over `helperCaptions` for drawing, which also needs a font
 * that writes these words): an older one refuses a key it does not know.
 */
export function renderRequest(video, out, { captions = false, draw = false, wordKeys = [] } = {}) {
  const { compiled } = video.applied;
  const zooms = planZooms(video.applied.cut, { source: "a", width: video.probe?.width, height: video.probe?.height });
  const look = lookOf(video.applied.cut);
  const words = captions && video.transcript?.captions?.length > 0;
  return {
    edit: {
      ...(look !== PLAIN_LOOK ? { style: look } : {}),
      fps: compiled.fps,
      sources: { a: { path: video.path } },
      ranges: compiled.ranges.map((r) => ({ source: "a", ...keptRange(r) })),
      ...(zooms.length ? { zooms } : {}),
    },
    out,
    ...(words ? { captions: wordsFor(video.transcript.captions, wordKeys) } : {}),
    ...(words && draw && captionsOn(video.applied.cut) ? { captionStyle: CAPTION_BAND } : {}),
  };
}

/** What a render's answer says became of the captions, as `editor_video_rendered` counts it. */
export function captionsOf(result) {
  if (result?.captions?.style) return "burned";
  return result?.captions?.srt || result?.captions?.vtt ? "file" : "off";
}

/** The caption file a render wrote beside the video, as a path inside the folder; null where it wrote none. */
export function captionFileOf(result) {
  const srt = result?.captions?.srt;
  return typeof srt === "string" && srt ? srt : null;
}

/**
 * The caption file on a render's record, when it is the one the helper writes for that video: the
 * video's own name with `.srt` (`guardCaptionOutput` in the engine). Null for any other path. The
 * record is written by any member of the project and read on the computer of whoever publishes, so
 * a path it names is not a file to read and send out on that person's click. The backend holds new
 * records to the same rule.
 */
export function captionFileOn(render) {
  const { out, srt } = render || {};
  if (typeof out !== "string" || typeof srt !== "string") return null;
  const name = out.slice(out.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  // A name that only starts with a dot has no extension to lose.
  const stem = dot > 0 ? out.slice(0, out.length - (name.length - dot)) : out;
  return srt === `${stem}.srt` ? srt : null;
}

/** Whether the file on record was rendered from the list that is applied now. */
export function renderIsCurrent(video) {
  return Boolean(video?.render?.out && video.applied && video.render.list_id === video.applied.list_id);
}

/** Whether the list on screen is the one that was applied. */
export function appliedIsCurrent(video) {
  return Boolean(video?.applied && video.list_id && video.applied.list_id === video.list_id);
}

// ---------------------------------------------------------------------------
// Publishing
// ---------------------------------------------------------------------------

/** What a platform takes in a title, a description and a tag list (YouTube's). */
export const PUBLISH_LIMITS = Object.freeze({ title: 100, description: 5000, tag: 100, tags: 30 });
// The largest caption file that goes out with a video (`MAX_CAPTION_BYTES` in
// backend/routes/editor.py). An hour of talk is about a tenth of it.
export const CAPTION_FILE_MAX_BYTES = 1024 * 1024;
// Where a platform holds a channel that has not verified a phone number to a
// length (15 minutes on YouTube). A platform with no entry gets no such note.
export const UNVERIFIED_SECONDS = Object.freeze({ youtube: 15 * 60 });
// Where a platform shows a custom thumbnail only on a channel that has
// verified a phone number; elsewhere the video goes up with a frame the
// platform picks (YouTube, per Zernio's YouTube media docs).
export const VERIFIED_THUMBNAIL = Object.freeze(["youtube"]);

// The share of the video each offered thumbnail is taken at, after the first.
const STILL_SPREAD = [0.1, 0.3, 0.5, 0.7, 0.9];

/**
 * The moments, in seconds, the publish card offers as the video's thumbnail.
 * The first is the frame its picture already shows (the helper's glance, a
 * little way in: `glance` in `engine/helper.mjs`), so nothing changes until
 * the person picks another; the rest are spread across the video in order.
 * Six at most, the helper's `STILLS_MAX`, and never two a second apart.
 */
export function stillMoments(seconds) {
  const length = Math.max(0, Number(seconds) || 0);
  const round = (s) => Math.round(s * 10) / 10;
  const out = [round(Math.min(10, length * 0.2))];
  for (const share of STILL_SPREAD) {
    const at = round(length * share);
    if (out.every((s) => Math.abs(s - at) >= 1)) out.push(at);
  }
  return out;
}

/**
 * Whether a frame of this video is wide enough to be its thumbnail. YouTube
 * takes one 640 pixels wide at least, and the helper's still is 640 on its
 * long side, so a video taller than it is wide is left to the platform's own
 * pick. A video of unknown size is offered one.
 */
export function thumbnailFits(video) {
  const { width, height } = video?.probe || {};
  return !(width > 0 && height > 0) || width >= height;
}

/** A still's picture as the publish request carries it: the JPEG as base64, or null for anything else. */
export function thumbnailBody(image) {
  const prefix = "data:image/jpeg;base64,";
  return typeof image === "string" && image.startsWith(prefix) ? image.slice(prefix.length) : null;
}

/**
 * What goes out with the file: the kit's first title (the video's own name
 * until a kit is written), the description with the chapters under it the way
 * "Copy with chapters" pastes it, and the tags. Cut to what a platform takes,
 * because a title one character over is a refused post after a long upload.
 */
export function publishCard(video) {
  const kit = video?.kit || {};
  const chapters = video?.applied?.compiled?.chapters || [];
  const description = [String(kit.description || "").trim(), chapters.join("\n")].filter(Boolean).join("\n\n");
  return {
    title: String(kit.titles?.[0] || video?.title || "").trim().slice(0, PUBLISH_LIMITS.title),
    description: description.slice(0, PUBLISH_LIMITS.description),
    tags: (kit.tags || []).map((tag) => String(tag).trim().slice(0, PUBLISH_LIMITS.tag)).filter(Boolean).slice(0, PUBLISH_LIMITS.tags),
  };
}

/** Why `destination` cannot take this render: `"too_long"`, or null when it can. */
export function destinationProblem(video, destination) {
  const seconds = Number(video?.render?.seconds) || 0;
  if (destination?.max_seconds && seconds > destination.max_seconds) return "too_long";
  return null;
}

/** Whether the publish on record is of the file that is current now. */
export function publishIsCurrent(video) {
  return Boolean(video?.publish && renderIsCurrent(video) && video.publish.list_id === video.render.list_id);
}

/**
 * About what this recording will cost on the person's own keys, in dollars:
 * the transcript (unless it is there already) and the cut list. `speech` is
 * `speechReady()`'s answer. Null where any part of it is not known, because
 * half a price is a wrong one.
 */
export function expectedCost(speech, seconds, { transcribed = false } = {}) {
  const { transcribe, cuts } = speech?.usd_per_minute || {};
  const steps = transcribed ? [cuts] : [transcribe, cuts];
  if (!(seconds > 0) || !steps.every(Number.isFinite)) return null;
  return steps.reduce((sum, usd) => sum + usd, 0) * (seconds / 60);
}

/** A job's progress as a share from 0 to 100, or null when the helper has not said. */
export function percent(progress) {
  const total = Number(progress?.total) || 0;
  if (total <= 0) return null;
  return Math.max(0, Math.min(100, Math.round(((Number(progress.done) || 0) / total) * 100)));
}
