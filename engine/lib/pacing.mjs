// Pacing: how a cut sounds at its pauses and its joins (issue #925). One flat rule for every pause is right
// for a Short and wrong for anything longer: two long videos cut that way went out with every pause
// flattened to a third of a second and one join in five with no silence in it, and a viewer called the cuts
// drastic. So unless a list asks for a tight cut:
//
//   - a pause after a sentence is a beat and is left longer than one inside a sentence (`gapPolicy`);
//   - a join keeps the take's own silence: what sits beside it (`breatheJoins`), then a slice of a pause from
//     the stretch that was removed (`borrowBreaths`), which is the dialogue editor's fix for a retake cut out
//     of running speech;
//   - a habit word with no silence to join on stays in (`cutIntervals`): cut out of running speech it leaves
//     a scar, and a habit heard is better than one.
//
// No request key asks for any of this, because a helper already installed refuses a key it does not know.
// The level a person picked arrives as the `gaps` it always did, and that is read here (`pacingFor`).
//
// This is the cut step of the channel the engine came from, without what Duct's lists cannot say yet: a
// beat written down by hand, spans played out of order, and the checks that fail a cut. Those checks lean on
// an aligner's score for each word, which the helper does not have.
import { keptIntervals } from "./cut.mjs";
import { speechMap } from "./speech.mjs";

const WIN = 0.01; // the loudness envelope's window, in seconds
const W = (t) => Math.round(t / WIN);

/** A list whose pauses may not reach this long wants a tight cut (Heavy, a Short): it is cut as it always was. */
export const TIGHT_UNDER_SEC = 0.5;
/** What a pause after a sentence gets beyond one inside a sentence. */
const SENTENCE_MORE = { maxSec: 0.3, leadSec: 0.1, tailSec: 0.15 };
/** Silence wanted across a join: `airSec` inside a sentence, `sentenceAirSec` after one. Under `minAirSec` a habit stays in. */
const JOIN = Object.freeze({ minAirSec: 0.1, airSec: 0.15, sentenceAirSec: 0.4 });

/**
 * The pacing a cut list's `gaps` ask for: `{ gaps: { clause, sentence }, join }`, or null for a tight cut,
 * which gets one flat rule and nothing else. Pure.
 */
export function pacingFor(gaps = {}) {
  const clause = { maxSec: 0.5, leadSec: 0.2, tailSec: 0.15, ...gaps };
  if (clause.maxSec < TIGHT_UNDER_SEC) return null;
  const sentence = { maxSec: clause.maxSec + SENTENCE_MORE.maxSec, leadSec: clause.leadSec + SENTENCE_MORE.leadSec, tailSec: clause.tailSec + SENTENCE_MORE.tailSec };
  return { gaps: { clause, sentence }, join: JOIN };
}

export const isSentenceEnd = (text) => /[.?!…]["'”’)\]]*$/.test(text.trim());

/**
 * Finds the last kept word that starts at or before a source instant (-1 if none): the word a silence follows.
 * By start, not by middle or end: a word's end runs into the pause after it. Pure.
 */
export function wordFinder(captions, why) {
  const kept = [];
  captions.forEach((c, i) => {
    if (!why.has(i)) kept.push(i);
  });
  const startOf = (i) => captions[i].startMs / 1000;
  return (t) => {
    let lo = 0;
    let hi = kept.length - 1;
    let found = -1;
    while (lo <= hi) {
      const m = (lo + hi) >> 1;
      if (startOf(kept[m]) <= t) {
        found = kept[m];
        lo = m + 1;
      } else hi = m - 1;
    }
    return found;
  };
}

const GUARD = 6; // windows kept clear of the speech a silence runs up to: a soft onset or tail sits under the threshold
const voicedAt = (env, threshold) => {
  const map = speechMap(env, threshold);
  return (w) => map[w] === 1;
};

/** Unvoiced 10 ms windows at the end and the start of an interval. */
function trailing(iv, voiced) {
  let n = 0;
  for (let w = W(iv.end) - 1; w >= W(iv.start) && !voiced(w); w--) n++;
  return n;
}
function leading(iv, voiced) {
  let n = 0;
  for (let w = W(iv.start); w < W(iv.end) && !voiced(w); w++) n++;
  return n;
}

/** Seconds of silence across each join: the quiet end of one piece plus the quiet start of the next. Pure. */
export function joinAir(intervals, env, threshold) {
  const voiced = voicedAt(env, threshold);
  return intervals.slice(0, -1).map((iv, k) => (trailing(iv, voiced) + leading(intervals[k + 1], voiced)) * WIN);
}

/**
 * Give each join the silence it should have, from the take itself: where a join has less than `targetFor(k)`
 * seconds, its two pieces grow into the unvoiced audio that sits right beside them (never into speech, never
 * into another kept piece). The piece after a join also takes `leadInFor(k)` seconds of the pause before its own
 * first word, and an out-point steps back from the removed word's soft onset. A join with no silence beside it
 * is left as it is. Returns new intervals. Pure.
 */
export function breatheJoins(intervals, env, threshold, targetFor, leadInFor = () => 0) {
  const voiced = voicedAt(env, threshold);
  const out = intervals.map((iv) => ({ ...iv }));
  for (let k = 0; k < out.length - 1; k++) {
    const a = out[k];
    const b = out[k + 1];
    const stopF = W(b.start); // the next kept piece, which `a` may not run into
    const stopB = W(a.end);
    // The out-point sits right before the removed word: step back from its soft onset when there is room to.
    if (trailing(a, voiced) >= GUARD + 10) a.end -= GUARD * WIN; // and still leave 0.1 s of it
    // The next piece brings its own lead-in (the pause before its first word, the breath in it), so when the
    // whole pause is later capped, what is kept before that word is its own silence and not the far side's.
    const quiet = (lo, hi) => {
      for (let w = lo; w <= hi; w++) if (voiced(w)) return false;
      return true;
    };
    let own = W(leadInFor(k)) - leading(b, voiced);
    for (let w = W(b.start) - 1; own > 0 && w - GUARD >= stopB && quiet(w - GUARD, w); w--, own--) b.start -= WIN;
    const need = W(targetFor(k)) - trailing(a, voiced) - leading(b, voiced);
    if (need <= 0) continue;
    // Stop short of the speech the silence runs up to (GUARD): the removed word's soft onset, the one before's tail.
    let availF = 0;
    for (let w = W(a.end); w < stopF && !voiced(w); w++) availF++;
    if (W(a.end) + availF < stopF) availF = Math.max(0, availF - GUARD);
    let availB = 0;
    for (let w = W(b.start) - 1; w >= stopB && !voiced(w); w--) availB++;
    if (W(b.start) - 1 - availB >= stopB) availB = Math.max(0, availB - GUARD);
    // The two pieces face the same removed stretch, so they share its silence.
    const shared = Math.max(0, W(b.start) - W(a.end));
    let takeB = Math.min(availB, Math.ceil(need / 2), shared);
    const takeF = Math.min(availF, need - takeB, shared - takeB);
    takeB = Math.min(availB, need - takeF, shared - takeF);
    a.end += takeF * WIN;
    b.start -= takeB * WIN;
  }
  return out;
}

/**
 * Where a join is still short of its silence and the removed stretch between its two pieces holds a pause, put a
 * slice of that pause into the join: room tone from the same second of the take. The slice is its own interval,
 * marked `breath`, and sits between the two pieces in the recording, so the pieces stay in order. Returns new
 * intervals. Pure.
 */
export function borrowBreaths(intervals, env, threshold, targetFor, minSliceSec = 0.06) {
  const voiced = voicedAt(env, threshold);
  const out = [];
  intervals.forEach((a, k) => {
    out.push(a);
    const b = intervals[k + 1];
    if (!b) return;
    const need = W(targetFor(k)) - trailing(a, voiced) - leading(b, voiced);
    if (need < W(minSliceSec)) return;
    // The pause nearest to either piece that is long enough (the picture then barely moves); else the longest.
    let best = null;
    const score = (r) => (r.n >= need ? 1e6 - Math.min(r.from - W(a.end), W(b.start) - (r.from + r.n)) : r.n);
    for (let w = W(a.end); w < W(b.start); ) {
      if (voiced(w)) {
        w++;
        continue;
      }
      let e = w;
      while (e < W(b.start) && !voiced(e)) e++;
      const run = { from: w, n: e - w };
      if (!best || score(run) > score(best)) best = run;
      w = e;
    }
    if (!best || best.n < W(minSliceSec)) return;
    // Inside that pause, the quietest slice: a breath taken whole or not at all, never half of one.
    const n = Math.min(best.n, need);
    const margin = best.n >= n + 2 * GUARD ? GUARD : 0;
    let from = best.from + margin;
    let quietest = Infinity;
    for (let f = best.from + margin; f + n <= best.from + best.n - margin; f++) {
      let sum = 0;
      for (let w = f; w < f + n; w++) sum += env[w] ?? -100;
      if (sum < quietest) [quietest, from] = [sum, f];
    }
    out.push({ start: from * WIN, end: (from + n) * WIN, breath: true });
  });
  return out;
}

/**
 * The kept intervals under a pacing (`pacingFor`). Joins get their silence back (`breatheJoins`); then a join
 * still under `minAirSec` whose removed words were all `optional` (habits: `habitWords` in cut.mjs) is undone,
 * and those words stay. Joins still short borrow a pause from what was removed (`borrowBreaths`). Returns the
 * intervals, the removed-word map as it ended up, and the words left in. Pure.
 */
export function cutIntervals(captions, why, optional, env, threshold, pacing) {
  const { join } = pacing;
  const speech = speechMap(env, threshold);
  const target = (iv) => (k) => (isSentenceEnd(captions[iv[k].words[1]].text) ? join.sentenceAirSec : join.airSec);
  const leadIn = (iv) => (k) => (isSentenceEnd(captions[iv[k].words[1]].text) ? pacing.gaps.sentence : pacing.gaps.clause).tailSec;
  const breathe = (map) => {
    const iv = keptIntervals(captions, map, env, speech);
    return breatheJoins(iv, env, threshold, target(iv), leadIn(iv));
  };
  let intervals = breathe(why);
  const air = joinAir(intervals, env, threshold);
  const next = new Map(why);
  const kept = [];
  for (let k = 0; k < intervals.length - 1; k++) {
    if (air[k] >= join.minAirSec - 1e-9) continue;
    const a = intervals[k].words[1] + 1;
    const b = intervals[k + 1].words[0] - 1;
    let all = b >= a;
    for (let i = a; i <= b; i++) all &&= optional.has(i);
    if (!all) continue;
    for (let i = a; i <= b; i++) {
      next.delete(i);
      kept.push(i);
    }
  }
  if (kept.length) intervals = breathe(next);
  return { intervals: borrowBreaths(intervals, env, threshold, target(intervals)), why: next, kept };
}

/**
 * The pause rule for one silence, by what was said before it: the end of a sentence, or the middle of one. For
 * `shortenGaps`, which passes the source instant the silence starts at. Pure.
 */
export function gapPolicy(pacing, captions, why) {
  const wordBefore = wordFinder(captions, why);
  return (t) => {
    const i = wordBefore(t);
    return i >= 0 && isSentenceEnd(captions[i].text) ? pacing.gaps.sentence : pacing.gaps.clause;
  };
}
