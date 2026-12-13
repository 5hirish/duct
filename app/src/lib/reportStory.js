/**
 * The rules behind a catalogue report that reads as a story (#791): the
 * fold, the one source line, a line's emphasis, the headline verdict. Plain
 * functions, so the blocks stay drawing and these are tested without a DOM.
 */

/** The items on show and the ones behind the fold. `fold` is the layout's
 *  number; a list with none (a shipped report) shows everything. */
export function foldItems(items, fold, open = false) {
  const list = Array.isArray(items) ? items : [];
  const n = Number.isInteger(fold) && fold > 0 ? fold : list.length;
  if (open || list.length <= n) return { shown: list, hidden: 0 };
  return { shown: list.slice(0, n), hidden: list.length - n };
}

/** The one source every item names, or "" when they differ or one has none:
 *  six cards each saying "Google Analytics 4" is one line said six times. */
export function sharedSource(items) {
  const list = Array.isArray(items) ? items : [];
  const first = list[0]?.source;
  if (!first || list.length < 2) return "";
  return list.every((item) => item?.source === first) ? first : "";
}

const DAY = 86_400_000;
const time = (date) => Date.parse(`${date}T00:00:00Z`);

/**
 * A line's emphasis: each point's place across (by its date, so an uneven
 * series is drawn as it happened), the highlighted point, and each event
 * mark. The stretch from the first mark onward is the one drawn in the
 * accent: the change the title names, after the event that caused it.
 */
export function chartEmphasis(points, { highlight = "", marks = [] } = {}, x = "date") {
  const list = Array.isArray(points) ? points : [];
  const times = list.map((p) => time(p?.[x]));
  const first = times[0];
  const span = (times[times.length - 1] - first) || DAY;
  const at = (t) => Math.min(1, Math.max(0, (t - first) / span));
  const xs = times.map((t, i) => (Number.isFinite(t) ? at(t) : list.length > 1 ? i / (list.length - 1) : 0));
  const last = list.length - 1;
  let hi = -1;
  if (highlight === "last") hi = last;
  else if (highlight) hi = list.findIndex((p) => p?.[x] === highlight);
  const placed = (Array.isArray(marks) ? marks : [])
    .map((m) => ({ ...m, at: at(time(m?.date)) }))
    .filter((m) => Number.isFinite(m.at) && m.label);
  // The accent starts at the last point on or before the first mark, so the
  // drop it explains is drawn whole.
  let from = -1;
  if (placed.length) {
    const t = Math.min(...placed.map((m) => m.at));
    from = Math.max(0, xs.findLastIndex((v) => v <= t + 1e-9));
  }
  return { xs, highlight: hi, marks: placed, from, emphasised: hi >= 0 || placed.length > 0 };
}

/** Whether a verdict is short enough to set in display type. Its limit is
 *  the backend's VERDICT_MAX_WORDS; an older, longer one keeps body type. */
export const SHORT_VERDICT_WORDS = 15;
export function isShortVerdict(text) {
  return typeof text === "string" && text.trim().split(/\s+/).filter(Boolean).length <= SHORT_VERDICT_WORDS;
}
