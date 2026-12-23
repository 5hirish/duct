// Zooms suggested from where the person clicked (issue #701). Duct's recorder saves every click in the take
// file (lib/take.mjs), and a click is the best guess at where a viewer should look: the part of the screen
// the person was working in. So each run of clicks becomes one suggested zoom that eases in just before the
// first click, follows the clicks while they move, and eases out a little after the last.
//
// A suggestion is only that. The page shows it dashed until the person keeps it, picks its depth, and the
// kept ones go to `render` as ordinary `zooms` in the plan (`zoomPlan` here is the one translation).
//
// Pure: no files, no ffmpeg. Times are seconds in the video, places are the video's own pixels.

/** How far in a zoom goes, as a share of the picture: the page offers these, and the middle one first. */
export const ZOOM_DEPTHS = [1.25, 1.5, 2];
export const ZOOM_DEPTH = 1.5;
// The zoom starts this long before its first click, so it has eased in (the render's ramp is half a
// second) by the moment the click lands, rather than chasing it.
export const ZOOM_LEAD = 0.6;
// How long a zoom stays after the last click: long enough to see what the click did.
const HOLD = 2.5;
// Clicks closer together than this are one piece of work, so one zoom that moves with them. Further apart,
// the person stopped to talk, and the picture should open out again.
const JOIN = 3;
// Two zooms closer than this would go out and straight back in, which reads as a bounce, so they become one.
const MIN_GAP = 1;
// A click this near the last one kept in a zoom's path is the same place: following it would only shake.
const STILL_SHARE = 0.04;
// The take file holds at most this many (MAX_CLICKS in desktop/src-tauri/src/recorder/mod.rs), and the
// plan's guard takes at most this many zooms, and this many points in one path.
const MAX_CLICKS = 10_000;
const MAX_ZOOMS = 2000;
const MAX_POINTS = 2000;

const round = (n, places = 3) => Number(n.toFixed(places));

/**
 * The suggested zooms for `clicks` (`[{ sec, x, y }]`, any order) in a video `width` x `height` and
 * `seconds` long: `[{ start, end, click, x, y, path?, clicks }]`. `click` is the first click's time, the
 * zoom's anchor; `x`, `y` where it first looks; `path`, when it moves, is `[[secondsFromStart, x, y], ...]`.
 */
export function suggestZooms(clicks, { width, height, seconds }) {
  if (!(width > 0 && height > 0 && seconds > 0)) return [];
  const sorted = clicks
    .filter((c) => c.sec >= 0 && c.sec <= seconds && c.x >= 0 && c.x <= width && c.y >= 0 && c.y <= height)
    .slice(0, MAX_CLICKS)
    .sort((a, b) => a.sec - b.sec);
  const runs = [];
  for (const c of sorted) {
    const run = runs.at(-1);
    if (run && c.sec - run.at(-1).sec <= JOIN) run.push(c);
    else runs.push([c]);
  }
  const zooms = [];
  for (const run of runs) {
    const start = Math.max(0, run[0].sec - ZOOM_LEAD);
    const end = Math.min(seconds, run.at(-1).sec + HOLD);
    const last = zooms.at(-1);
    if (last && start - last.end < MIN_GAP) {
      last.end = Math.max(last.end, end);
      last.clicks.push(...run);
    } else {
      zooms.push({ start, end, clicks: [...run] });
    }
  }
  return zooms.slice(0, MAX_ZOOMS).map((z) => {
    const still = STILL_SHARE * Math.max(width, height);
    const keys = [];
    for (const c of z.clicks) {
      const prev = keys.at(-1);
      if (!prev || Math.hypot(c.x - prev[1], c.y - prev[2]) > still) keys.push([round(c.sec - z.start), Math.round(c.x), Math.round(c.y)]);
    }
    const [, x, y] = keys[0];
    return {
      start: round(z.start),
      end: round(z.end),
      click: round(z.clicks[0].sec),
      x,
      y,
      ...(keys.length > 1 ? { path: keys.slice(0, MAX_POINTS) } : {}),
      clicks: z.clicks.length,
    };
  });
}

/**
 * One kept zoom as the plan's `zooms` entry, for source `source` of a `width` x `height` video: anchored on
 * its first click so a zoom whose ease-in began in cut footage still plays, and as deep as the person chose.
 * `max` lets it go past the source's own pixels, which the render would otherwise refuse: the person picked
 * the depth, and a screen recording is sharp enough at these.
 */
export function zoomPlan(zoom, { source, width, height, depth = ZOOM_DEPTH }) {
  const w = Math.round(width / depth);
  const h = Math.round(height / depth);
  const x = Math.min(Math.max(0, Math.round(zoom.x - w / 2)), width - w);
  const y = Math.min(Math.max(0, Math.round(zoom.y - h / 2)), height - h);
  return {
    at: { source, t: zoom.click },
    lead: round(zoom.click - zoom.start),
    dur: round(zoom.end - zoom.start),
    rect: [x, y, w, h],
    max: depth,
    ...(zoom.path ? { path: zoom.path } : {}),
  };
}
