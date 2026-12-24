// Transcript cut list → edit.json ranges: the rough-cut step (Descript's "edit for clarity", "remove
// filler words", "remove retakes", "shorten word gaps"), as data an agent writes and a person reviews.
//
// cuts.json (word indices into the source transcript's captions, inclusive):
// {
//   "source": "rec",                                   // the edit.json source this cuts
//   "from": 2, "to": 3273,                             // first and last word kept (head and tail trim)
//   "fillers": true,                                   // drop standalone um / uh / erm / hmm
//   "gaps": { "maxSec": 0.5, "leadSec": 0.2, "tailSec": 0.15 },   // any silence over maxSec becomes lead + tail
//                                                      // (in Duct's helper a wait of 5 s or more plays fast instead: WAITS)
//                                                      // (and unless maxSec is under half a second, Duct's helper paces
//                                                      // the cut: a longer pause after a sentence, silence kept in
//                                                      // every join. lib/pacing.mjs)
//   "cuts": [ { "words": [303, 307], "text": "compare it with uh and", "why": "retake" } ],   // text is required
//   "trims": [ { "sec": [108.52, 108.81], "text": "uh", "why": "filler" } ],   // sounds the transcript never had
//   "chapters": [ { "word": 2, "title": "The viral claim" } ]
// }
//
// Word boundaries come from the ASR, cut points from the audio: every join is moved to the quietest
// 10 ms near the word boundary, and silences are measured on the waveform (ASR word ends run on through
// pauses), so a cut never slices a phoneme and a "gap" is a real gap.
import { execFileSync } from "node:child_process";
import { FFMPEG, guardInputs } from "./ffmpeg.mjs";
import { envelopeOf, percentile } from "./speech.mjs";

const RATE = 16000;
const WIN_MS = 10;
export const FILLER = /^(u+m+|u+h+|uhm+|e+r+m+|h+m+|m+h*m+|a+h+)[.,?!…]*$/i;

/** Whole-file loudness envelope (dBFS per 10 ms) and the voiced threshold, as speech.mjs sets it. */
export function loudness(path, audioStream = 0) {
  const raw = execFileSync(FFMPEG, guardInputs(["-v", "error", "-i", path, "-map", `0:a:${audioStream}`, "-ac", "1", "-ar", String(RATE), "-f", "s16le", "-"]), {
    maxBuffer: 2 * 1024 * 1024 * 1024,
  });
  const pcm = new Int16Array(raw.buffer, raw.byteOffset, Math.floor(raw.length / 2));
  const env = envelopeOf(pcm, (RATE * WIN_MS) / 1000);
  const floor = percentile(env, 0.1);
  const peak = env.reduce((hi, v) => (v > hi ? v : hi), -100);
  return { env, threshold: Math.min(floor + 12, floor + (peak - floor) * 0.35) };
}

/** Which words go, and why. Pure. */
export function removedWords(captions, spec) {
  const why = new Map();
  const from = spec.from ?? 0;
  const to = spec.to ?? captions.length - 1;
  for (let i = 0; i < captions.length; i++) {
    if (i < from || i > to) why.set(i, "trim");
    else if (spec.fillers !== false && FILLER.test(captions[i].text.trim())) why.set(i, "filler");
  }
  // `text` pins each cut to the words the agent read, so a stale index fails loudly instead of cutting the wrong words.
  const norm = (t) =>
    t.normalize("NFKD").toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[^\p{L}\p{N}' ]/gu, "").replace(/\s+/g, " ").trim();
  for (const c of spec.cuts ?? []) {
    const [a, b] = c.words ?? [];
    const ok = (i) => Number.isInteger(i) && i >= 0 && i < captions.length;
    if (!ok(a) || !ok(b)) throw new Error(`cut ${a}–${b}: word indices must be integers in 0–${captions.length - 1}`);
    if (a > b) throw new Error(`cut ${a}–${b}: start after end`);
    const actual = captions.slice(a, b + 1).map((w) => w.text).join(" ");
    if (c.text == null) throw new Error(`cut ${a}–${b}: missing "text" (the transcript has "${actual}")`);
    if (norm(c.text) !== norm(actual)) throw new Error(`cut ${a}–${b}: expected "${c.text}", transcript has "${actual}"`);
    for (let i = a; i <= b; i++) why.set(i, c.why ?? "clarity");
  }
  return why;
}

/** The quietest window in [t+lo, t+hi], in seconds. Pure. */
export function quietest(env, t, lo, hi) {
  const a = Math.max(0, Math.floor(((t + lo) * 1000) / WIN_MS));
  const b = Math.min(env.length - 1, Math.ceil(((t + hi) * 1000) / WIN_MS));
  let best = a;
  for (let i = a; i <= b; i++) if (env[i] < env[best]) best = i;
  return (best * WIN_MS) / 1000;
}

/**
 * Kept source intervals from the kept words, each join snapped to the quietest point near the boundary. Pure.
 * The search windows never reach into a removed word (in-points start after the removed word before them,
 * out-points end where the removed word after them begins), and intervals never overlap or run past the audio.
 * With `speech` (`speechMap` in speech.mjs) each edge is placed by sound instead: see `soundEdge`.
 */
export function keptIntervals(captions, why, env, speech = null) {
  const out = [];
  const audioEnd = (env.length * WIN_MS) / 1000;
  let run = null;
  for (let i = 0; i <= captions.length; i++) {
    const kept = i < captions.length && !why.has(i);
    if (kept && !run) run = { first: i, last: i };
    else if (kept) run.last = i;
    else if (run) {
      const first = captions[run.first];
      const last = captions[run.last];
      const prev = captions[run.first - 1]; // removed (or trimmed) word just before this run
      const next = captions[run.last + 1]; // removed word just after it
      const t0 = first.startMs / 1000;
      const inLo = Math.max(-0.2, prev ? prev.endMs / 1000 - t0 : -0.2);
      let start = inLo <= 0.03 ? quietestIn(env, t0 + inLo, t0 + 0.03) : t0;
      if (speech && prev) start = soundEdge(env, speech, heardUntil(prev), t0 + 0.03, 0.2) ?? start;
      let end;
      if (next) {
        const t1 = next.startMs / 1000;
        const outLo = Math.max(t1 - 0.15, last.startMs / 1000);
        end = (speech && soundEdge(env, speech, heardUntil(last), t1, 0.15)) ?? quietestIn(env, outLo, t1);
      } else {
        end = Math.min(last.endMs / 1000 + 0.4, audioEnd);
      }
      const prevEnd = out.length ? out[out.length - 1].end : 0;
      if (start < prevEnd) start = prevEnd;
      if (end > start) out.push({ start, end, words: [run.first, run.last] });
      run = null;
    }
  }
  return out;
}

/** Where a word's last letter was heard: an aligner's `soundEndMs` where there is one (`endMs` runs into the pause). */
const heardUntil = (word) => (word.soundEndMs ?? word.endMs) / 1000;

/**
 * A cut edge between two words, placed by sound. A word's times sit a little inside its sound, so the real
 * boundary lies between where the first was last heard (`lo`) and where the second was first heard (`hi`).
 * If that stretch holds a silence, the edge goes in the last one, at its quietest 10 ms within `reach`
 * seconds of the second word (so an "um" timed late is still cut before its real start). With no silence
 * it goes at the deepest dip in the stretch. Null when the two words overlap, for the caller's own rule. Pure.
 */
export function soundEdge(env, speech, lo, hi, reach) {
  const a = Math.max(0, Math.round((lo * 1000) / WIN_MS));
  const b = Math.min(env.length, Math.round((hi * 1000) / WIN_MS));
  if (b - a < 2) return null;
  let run = null;
  for (let w = b - 1; w >= a; w--) {
    if (speech[w]) continue;
    let s = w;
    while (s > a && !speech[s - 1]) s--;
    if (w + 1 - s >= 3) {
      run = [s, w + 1];
      break;
    }
    w = s;
  }
  if (!run) return quietestIn(env, lo, hi);
  const sec = (w) => (w * WIN_MS) / 1000;
  return quietestIn(env, Math.max(sec(run[0]), sec(run[1]) - reach), Math.max(sec(run[0]), sec(run[1]) - 0.02));
}

// A habit said inside a tight phrase can only be cut by slicing a word beside it: cutting a single
// "actually" clipped "it" and "you" in Ep 0004. Only habits, and only this short, are put back. A retake,
// a clarity cut or the person's own cut goes whatever the join costs, because the sentence needs it or
// they asked for it.
const HABITS = new Set(["filler", "tic"]);
const HABIT_WORDS = 2;

/** The removed words that are habits (a filler, a tic): the ones a cut may leave in when cutting costs more. Pure. */
export function habitWords(why) {
  return new Set([...why].filter(([, reason]) => HABITS.has(reason)).map(([i]) => i));
}

/**
 * The words of short habit cuts (one or two words, each a filler or a tic) whose join would fall on voiced
 * audio, so cutting them clips the neighbouring word. The caller keeps them. `speech` as `keptIntervals`
 * takes it, so the joins looked at are the joins the cut will have. Pure.
 */
export function clippingHabits(captions, why, env, threshold, speech = null) {
  const joins = keptIntervals(captions, why, env, speech);
  const outAfter = new Map(joins.map((iv) => [iv.words[1], iv.end]));
  const inBefore = new Map(joins.map((iv) => [iv.words[0], iv.start]));
  // A join sits at the start of the quietest window its search found, so that window says whether it is quiet.
  const voiced = (t) => t !== undefined && (env[Math.round((t * 1000) / WIN_MS)] ?? -100) >= threshold;
  const keep = [];
  for (let a = 0; a < captions.length; a++) {
    if (!why.has(a)) continue;
    let b = a;
    while (why.has(b + 1)) b++;
    const run = Array.from({ length: b - a + 1 }, (_, k) => a + k);
    const habit = run.length <= HABIT_WORDS && run.every((i) => HABITS.has(why.get(i)));
    if (habit && (voiced(outAfter.get(a - 1)) || voiced(inBefore.get(b + 1)))) keep.push(...run);
    a = b;
  }
  return keep;
}

/**
 * Remove source-time spans the transcript has no words for (a filler the ASR never heard, found by
 * re-transcribing the cut). Each edge snaps to the quietest 10 ms within 40 ms outside the span, so a
 * trim never leaves half a syllable. Returns new intervals. Pure.
 */
export function subtractTrims(intervals, trims = [], env) {
  let out = intervals.map((iv) => ({ ...iv }));
  for (const t of trims) {
    const [a0, b0] = t.sec ?? [];
    if (!(a0 >= 0) || !(b0 > a0)) throw new Error(`trim ${JSON.stringify(t.sec)}: needs "sec": [start, end] in source seconds`);
    if (t.text == null) throw new Error(`trim ${a0}–${b0}: missing "text" (what is heard there)`);
    const a = quietestIn(env, a0 - 0.04, a0 + 0.01);
    const b = quietestIn(env, b0 - 0.01, b0 + 0.04);
    if (!out.some((iv) => iv.start < b && iv.end > a)) throw new Error(`trim ${a0}–${b0} ("${t.text}") is not inside kept audio`);
    out = without(out, a, b);
  }
  return out;
}

/** The intervals with the span a–b (seconds) taken out. Pure. */
function without(intervals, a, b) {
  return intervals.flatMap((iv) => {
    if (iv.end <= a || iv.start >= b) return [iv];
    const parts = [];
    if (iv.start < a) parts.push({ ...iv, end: a });
    if (iv.end > b) parts.push({ ...iv, start: b });
    return parts;
  });
}

// A sound the speech model left out (a cough, a throat clear, an "mm", a loud breath) sits in a pause
// between two words, where no cut list can name it. Taking out a word the model missed is far worse than
// leaving a cough in, so a sound is only one when no word could be:
//   - quiet for QUIET_SEC on both sides of it, inside the pause the transcript gives. Words in a phrase sit
//     closer than that, so a word the model dropped from a sentence never qualifies, and nor does a word
//     whose times are off by less than that (the join search trusts the times as far).
//   - loud for MIN_SEC to MAX_SEC. Shorter is a click or a tap (a mouse, a key, the desk), which in a screen
//     recording belongs to the picture, and cutting it costs a jump for nothing heard. Longer could be
//     words: a laugh, or a phrase the model dropped. A cough is about 0.3 s, a throat clear up to 0.6.
//   - the words either side heard where the transcript puts them, or its times cannot be trusted here.
// PAD_SEC of the quiet either side goes with it, for its soft start and end; at least QUIET_SEC - PAD_SEC
// of pause stays on each side, and shortenGaps then treats what is left as one pause.
const QUIET_SEC = 0.2;
const MIN_SEC = 0.05;
const MAX_SEC = 0.6;
const PAD_SEC = 0.1;

/**
 * Take out loud sounds the transcript has no word for, in the pause between two kept words, by the rules
 * above. Returns the new intervals and the spans taken out (source seconds), each edge on quiet audio. Pure.
 */
export function trimSounds(intervals, captions, why, env, threshold) {
  const win = (sec) => Math.round((sec * 1000) / WIN_MS);
  const [quiet, min, max, pad] = [QUIET_SEC, MIN_SEC, MAX_SEC, PAD_SEC].map(win);
  const voiced = (w) => (env[w] ?? -100) >= threshold;
  const heard = (c) => {
    const a = Math.floor(c.startMs / WIN_MS);
    const b = Math.ceil(c.endMs / WIN_MS);
    let n = 0;
    for (let w = a; w < b; w++) if (voiced(w)) n++;
    return n > 0 && n * 3 >= b - a;
  };
  const sounds = [];
  for (let i = 0; i + 1 < captions.length; i++) {
    if (why.has(i) || why.has(i + 1)) continue;
    const g0 = Math.ceil(captions[i].endMs / WIN_MS);
    const g1 = Math.floor(captions[i + 1].startMs / WIN_MS);
    if (g1 - g0 < 2 * quiet + min) continue;
    // Loud stretches in the pause, [first, end) in windows, joined across dips too short to part them.
    const loud = [];
    for (let w = g0; w < g1; w++) {
      if (!voiced(w)) continue;
      const last = loud.at(-1);
      if (last && w - last[1] < quiet) last[1] = w + 1;
      else loud.push([w, w + 1]);
    }
    const found = loud.filter(([f, e]) => f - g0 >= quiet && g1 - e >= quiet && e - f >= min && e - f <= max);
    if (!found.length || !heard(captions[i]) || !heard(captions[i + 1])) continue;
    for (const [f, e] of found) {
      const span = { start: ((f - pad) * WIN_MS) / 1000, end: ((e + pad) * WIN_MS) / 1000 };
      if (intervals.some((iv) => iv.start <= span.start && iv.end >= span.end)) sounds.push(span);
    }
  }
  return { intervals: sounds.reduce((out, s) => without(out, s.start, s.end), intervals), sounds };
}

/** The quietest window between two instants (seconds). Pure. */
function quietestIn(env, from, to) {
  return quietest(env, from, 0, Math.max(0, to - from));
}

/**
 * How Duct's helper plays a wait (#599). A silence this long is the screen doing something (a page
 * loading, an agent answering), not a person pausing, and shrinking it to a pause makes the screen jump.
 * So it stays, played fast and muted: its middle in about `targetSec` (the length Ep 0004's fast-forwards
 * were cut to), at a whole speed from `minSpeed` (slower does not read as fast-forward) to `maxSpeed`
 * (faster turns a typed line into a jump, and it is the fastest a browser plays a video, so the page's
 * preview keeps up). A wait of over a minute plays longer than that, which is honest about it.
 */
export const WAITS = Object.freeze({ minSec: 5, targetSec: 4, minSpeed: 4, maxSpeed: 16 });

/** The speed a wait whose fast part is `seconds` long plays at. Pure. */
export function waitSpeed(seconds, { targetSec, minSpeed, maxSpeed } = WAITS) {
  return Math.round(Math.min(maxSpeed, Math.max(minSpeed, seconds / targetSec)));
}

/**
 * Shorten every silence longer than maxSec to leadSec + tailSec, measured on the audio across the joined
 * intervals (a pause either side of a cut counts as one pause). Given `waits` (`WAITS`), a silence of
 * `waits.minSec` or more keeps its middle instead, as pieces with `speed` and `mute: true`. The author's
 * command line passes none: its own `cut` refuses to redo ranges with a speed. `limitFor(sourceSec)` may
 * give a silence a rule of its own, from the instant the speech before it stops (pacing.mjs: a pause after
 * a sentence), and `speech` (`speechMap`) replaces the bare threshold, so a click inside a pause does not
 * split it. Returns new intervals. Pure.
 */
export function shortenGaps(intervals, env, threshold, gaps = {}, waits = null, { limitFor = null, speech = null } = {}) {
  const win = [];
  for (const iv of intervals) {
    for (let w = Math.round((iv.start * 1000) / WIN_MS); w < Math.round((iv.end * 1000) / WIN_MS); w++) win.push(w);
  }
  const voiced = win.map((w) => (speech ? speech[w] === 1 : (env[w] ?? -100) >= threshold));
  const drop = new Uint8Array(win.length);
  // The speed of each window inside a wait, 0 outside one.
  const fast = new Float32Array(win.length);
  const windows = (sec) => Math.round((sec * 1000) / WIN_MS);
  const wait = waits ? windows(waits.minSec) : Infinity;
  for (let i = 0; i < win.length; ) {
    if (voiced[i]) {
      i++;
      continue;
    }
    let j = i;
    while (j < win.length && !voiced[j]) j++;
    // The rule may depend on what was said just before the silence, so it is asked for each one.
    const { maxSec = 0.5, leadSec = 0.2, tailSec = 0.15 } = (i > 0 && limitFor?.(((win[i - 1] + 1) * WIN_MS) / 1000)) || gaps;
    if (j - i > windows(maxSec) && i > 0 && j < win.length) {
      const [a, b] = [i + windows(leadSec), j - windows(tailSec)];
      // The lead and the tail stay at normal speed around a wait, as around any pause. A plan whose lead
      // and tail take up most of the silence leaves too little to play fast, so it is shortened instead.
      if (j - i >= wait && b - a >= wait / 2) fast.fill(waitSpeed(((b - a) * WIN_MS) / 1000, waits), a, b);
      else for (let k = a; k < b; k++) drop[k] = 1;
    }
    i = j;
  }
  const out = [];
  let cur = null;
  for (let i = 0; i < win.length; i++) {
    if (drop[i]) continue;
    if (cur && win[i] === cur.endW && fast[i] === cur.speed) cur.endW++;
    else {
      if (cur) out.push(cur);
      cur = { startW: win[i], endW: win[i] + 1, speed: fast[i] };
    }
  }
  if (cur) out.push(cur);
  return out.map((c) => {
    const piece = { start: (c.startW * WIN_MS) / 1000, end: (c.endW * WIN_MS) / 1000 };
    return c.speed ? { ...piece, speed: c.speed, mute: true } : piece;
  });
}

/**
 * Pieces too short to keep (under minSec, a frame or two) and the words whose midpoint falls inside them,
 * so the caller can drop them out loud and strike those words on the review page. Pure.
 */
export function shortPieces(intervals, captions, why, minSec) {
  const keep = [];
  const dropped = [];
  for (const r of intervals) {
    if (r.end - r.start >= minSec) {
      keep.push(r);
      continue;
    }
    const words = [];
    captions.forEach((c, i) => {
      const mid = (c.startMs + c.endMs) / 2000;
      if (!why.has(i) && mid >= r.start && mid < r.end) words.push(i);
    });
    dropped.push({ ...r, words });
  }
  return { keep, dropped };
}

/** The transcript as a review page: removed words struck through, each cut tagged with its reason. Pure. */
export function cutMarkdown(captions, why, { title = "Cut", stats = "" } = {}) {
  const lines = [`# ${title}`, "", stats, "", "Struck words are cut. Times are in the raw recording. Tags: *f* filler, *r* retake, *c* clarity, *t* trim, *s* too short to keep.", ""];
  const tag = { filler: "f", retake: "r", clarity: "c", trim: "t", short: "s" };
  const mmss = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, "0")}`;
  const para = [];
  let group = null;
  let paraStart = 0;
  let chars = 0;
  const flushGroup = () => {
    if (!group) return;
    const text = group.words.join(" ");
    para.push(group.reason ? `~~${text}~~<sup>${tag[group.reason] ?? group.reason}</sup>` : text);
    group = null;
  };
  const flushPara = () => {
    flushGroup();
    if (para.length) lines.push(`**${mmss(paraStart)}** ${para.join(" ")}`, "");
    para.length = 0;
    chars = 0;
  };
  for (let i = 0; i < captions.length; i++) {
    const reason = why.get(i);
    if (!para.length && !group) paraStart = captions[i].startMs;
    if (group && group.reason !== reason) flushGroup();
    if (!group) group = { reason, words: [] };
    group.words.push(captions[i].text);
    chars += captions[i].text.length + 1;
    if (/[.?!]$/.test(captions[i].text) && chars > 400) flushPara();
  }
  flushPara();
  return lines.join("\n");
}

/**
 * YouTube chapter lines ("m:ss Title") mapped through the cut. The first chapter is 0:00; each later one starts
 * at its word's first kept instant (the silence before it may have been shortened). Throws unless the result
 * meets YouTube's rules: at least 3 chapters, ascending, each at least 10 s. `toOut(sourceSec)` maps source
 * time to output time, or null when that instant was cut. Pure.
 */
export function chapterLines(chapters, captions, toOut) {
  const fmt = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
  const times = chapters.map((c, k) => {
    if (!Number.isInteger(c.word) || c.word < 0 || c.word >= captions.length) {
      throw new Error(`Chapter "${c.title}": word ${c.word} is outside the transcript (0–${captions.length - 1})`);
    }
    if (k === 0) return 0;
    const w = captions[c.word];
    let t = null;
    for (let s = w.startMs / 1000; t == null && s < w.endMs / 1000 + 1; s += 0.01) t = toOut(s);
    if (t == null) throw new Error(`Chapter "${c.title}" starts on a cut word (${c.word}: "${w.text}")`);
    return t;
  });
  if (chapters.length < 3) throw new Error(`YouTube needs at least 3 chapters (got ${chapters.length})`);
  for (let k = 1; k < times.length; k++) {
    if (times[k] - times[k - 1] < 10) {
      throw new Error(`Chapters "${chapters[k - 1].title}" (${fmt(times[k - 1])}) and "${chapters[k].title}" (${fmt(times[k])}) must be in order and at least 10 s apart`);
    }
  }
  return chapters.map((c, k) => `${fmt(times[k])} ${c.title}`);
}
