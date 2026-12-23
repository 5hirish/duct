/**
 * The edited video's own clock (issue #604): which pieces of the recording are
 * kept, and where each one lands once the rest is gone. Pure arithmetic in
 * seconds; `lib/cutPlayer.js` plays it and `useLiveCut` keeps it up to date.
 *
 * `layOut` puts the pieces on the render's frame grid, exactly as the engine
 * does (`layoutRanges` in `engine/lib/timeline.mjs`; the test runs both), so a
 * moment here is the same moment in the finished file. A wait the helper kept
 * plays fast: its piece has a `speed`, and lasts that many times less.
 */

import { cutSpans } from "./recordingPlayer.js";

// Shorter than two frames there is nothing to see or hear.
const SHORTEST = 0.07;
const DEFAULT_FPS = 30;
// How far a join may be from the word it was made for (the search windows in `engine/lib/cut.mjs`).
const JOIN_SLACK = 0.2;

/**
 * The kept ranges (`[{ start, end, speed?, mute? }]`) end to end: `[{ start, end, at, lasts, speed, mute }]`,
 * `at` where each begins in the cut and `lasts` how long it plays there.
 */
export function layOut(ranges, fps = DEFAULT_FPS) {
  const rate = fps > 0 ? fps : DEFAULT_FPS;
  const laid = [];
  let frames = 0;
  for (const range of ranges || []) {
    const first = Math.round(range.start * rate);
    const last = Math.round(range.end * rate);
    if (last <= first) continue;
    const speed = range.speed > 0 ? range.speed : 1;
    const played = Math.round((last - first) / speed);
    laid.push({ start: first / rate, end: last / rate, at: frames / rate, lasts: played / rate, speed, mute: Boolean(range.mute) });
    frames += played;
  }
  return laid;
}

/** How long the cut is. */
export function cutLength(laid) {
  const last = laid[laid.length - 1];
  return last ? last.at + last.lasts : 0;
}

/** The last piece for which `before` holds, by halves: a long recording has hundreds, asked for at every frame. */
function lastWhere(laid, before) {
  let low = 0;
  let high = laid.length - 1;
  let found = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (before(laid[middle])) {
      found = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return found;
}

/** The piece playing at a moment of the cut, as its index. -1 when nothing is kept. */
export function pieceAt(laid, moment) {
  return laid.length ? Math.max(0, lastWhere(laid, (piece) => piece.at <= moment)) : -1;
}

/** A moment of the cut as a moment of the recording. */
export function toRecording(laid, moment) {
  const piece = laid[pieceAt(laid, moment)];
  return piece ? Math.min(piece.end, piece.start + Math.max(0, moment - piece.at) * piece.speed) : 0;
}

/** A moment of the recording as one of the cut. One that was cut out is where the next kept piece begins. */
export function toCut(laid, moment) {
  const n = lastWhere(laid, (piece) => piece.start <= moment);
  const piece = laid[n];
  if (piece && moment < piece.end) return piece.at + (moment - piece.start) / piece.speed;
  return laid[n + 1]?.at ?? cutLength(laid);
}

// ---------------------------------------------------------------------------
// The kept pieces while the exact ones are being worked out
// ---------------------------------------------------------------------------

function without(ranges, span) {
  return ranges.flatMap((range) => {
    if (range.end <= span.start || range.start >= span.end) return [range];
    return [{ ...range, end: Math.min(range.end, span.start) }, { ...range, start: Math.max(range.start, span.end) }].filter((piece) => piece.end - piece.start >= SHORTEST);
  });
}

// What is put back runs up to its neighbours: the helper's join sat a little off the words' own times.
function withBack(ranges, span) {
  const near = ranges.filter((range) => range.end >= span.start - JOIN_SLACK && range.start <= span.end + JOIN_SLACK);
  const back = near.reduce((whole, range) => ({ start: Math.min(whole.start, range.start), end: Math.max(whole.end, range.end) }), { start: span.start, end: span.end });
  return [...ranges.filter((range) => !near.includes(range)), back].sort((x, y) => x.start - y.start);
}

/** What a cut list leaves of a recording, by the words' own times: long pauses are still in it. */
export function keptByWords(cut, words, seconds) {
  return cutSpans(cut, words).reduce((ranges, span) => (span.off ? ranges : without(ranges, span)), seconds > 0 ? [{ start: 0, end: seconds }] : []);
}

/**
 * The ranges of the list `was`, changed into those of the list `now`: a cut
 * newly made is taken out, one taken back is put in again. The joins of every
 * other cut stay where the helper put them, so a click is heard at once and
 * the exact answer, a second later, moves only the cut that was clicked.
 */
export function afterEdit(ranges, was, now, words) {
  const on = (cut) => new Map(cutSpans(cut, words).filter((span) => !span.off).map((span) => [`${span.start}-${span.end}`, span]));
  const before = on(was);
  const after = on(now);
  // A wait keeps its speed. What `withBack` joins is a plain piece until the helper answers, a moment later.
  let out = ranges.map((range) => ({ ...range }));
  for (const [key, span] of before) if (!after.has(key)) out = withBack(out, span);
  // After what came back, so a cut widened into its neighbour still cuts all of it.
  for (const [, span] of after) out = without(out, span);
  return out;
}

/** Whether the helper's `spec` was made from the list on screen, and not from the one before the last click. */
export function specIsCurrent(cut, spec) {
  const key = (cuts) => (cuts || []).map((c) => `${c.words[0]}-${c.words[1]}`).join();
  return Boolean(spec) && key(spec.cuts) === key((cut?.cuts || []).filter((c) => !c.off));
}
