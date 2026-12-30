// Editor Studio's part of the Solo story (see solo-story.mjs): Maya recorded
// a one-minute walkthrough of the tax pot and is cutting it in Duct.
//
// One take, written the way a person talks to a screen recorder: an "um"
// here, a phrase started twice, a habit word, a goodbye said before the last
// point. The cut list below is derived from the marks in the take, so the
// words a cut names are always the words at its place, which is the rule the
// backend holds a real list to (agents/tools/video/cuts.py).
//
// Used by the /preview scenes and by scripts/shots/routes/editor.mjs (the
// mock backend's answers). Nothing here is real.

// A plain string is kept speech. `[text, why]` is a cut Duct proposed;
// `[text, why, "off"]` is one Maya switched off; `{ pause }` is a silence in
// milliseconds before the next word.
const TAKE = [
  "Hi, I'm Maya from Solo.", ["Um,", "filler"], "today I want to show you",
  ["how you can,", "retake"], "how a freelancer sets tax aside without thinking about it.",
  { pause: 1500 },
  "So this is the tax pot.", ["Basically,", "tic"], "every time an invoice is paid, Solo moves a slice of it here.",
  ["Uh,", "filler"], "you pick the slice once.", ["You pick it, you set it once,", "clarity"],
  "and it follows your income from then on.",
  { pause: 1800 },
  "Let me pay an invoice so you can see it.", ["Um,", "filler"], "here is one for twelve hundred euros.",
  ["I click, I'm going to", "retake"], "I mark it as paid,", ["right?", "tic", "off"],
  "and three hundred goes straight to the pot.", "The rest lands in what you can actually spend.",
  { pause: 1600 },
  ["OK, thanks for watching.", "early-goodbye"],
  "One more thing before you go.", ["Actually,", "tic"], "the slice is not fixed.",
  "If you had a strong quarter, Solo suggests a higher one,", ["and, and", "awkward"], "and you decide whether to take it.",
  { pause: 1400 },
  "That is the tax pot.", ["Uh,", "filler"], "it is in every plan, including the free one.",
  "Thanks for watching, and I will see you in the next one.",
];

const WORD_MS = 290;
const GAP_MS = 70;

function build(take) {
  const words = [];
  const cuts = [];
  let at = 400;
  for (const piece of take) {
    if (piece.pause) {
      at += piece.pause;
      continue;
    }
    const [text, why, off] = Array.isArray(piece) ? piece : [piece];
    const first = words.length;
    for (const word of text.split(" ")) {
      words.push({ text: word, startMs: at, endMs: at + WORD_MS });
      at += WORD_MS + GAP_MS;
    }
    if (why) cuts.push({ words: [first, words.length - 1], text, why, off: off === "off" });
  }
  return { words, cuts, seconds: Math.round(at / 100) / 10 + 0.6 };
}

const { words: WORDS, cuts: CUTS, seconds: SECONDS } = build(TAKE);
const wordAt = (phrase) => {
  const first = phrase.split(" ")[0];
  return WORDS.findIndex((w, i) => w.text === first && WORDS.slice(i, i + phrase.split(" ").length).map((x) => x.text).join(" ") === phrase);
};

const CHAPTERS = [
  { word: 0, title: "What the tax pot is" },
  { word: wordAt("Let me pay"), title: "Paying an invoice" },
  { word: wordAt("One more thing"), title: "When the slice changes" },
];

const FOLDER = Object.freeze({ grant_id: "grant-recordings", name: "Solo recordings" });
const uuid = (n) => `ed170000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const LIST_ID = "5010ed17c0ffee00";
const KEPT_SECONDS = 57.8;

const base = (n, extra) => ({
  id: uuid(n),
  project_id: "solo",
  folder: FOLDER,
  probe: { seconds: SECONDS, width: 2560, height: 1440, fps: 30, audioStreams: 1, bytes: 412_000_000 },
  words: WORDS.length,
  render: null,
  created_at: "2026-09-12T15:02:00+00:00",
  updated_at: "2026-09-12T15:20:00+00:00",
  transcript: { model: "nvidia/parakeet-tdt-0.6b-v3", seconds: SECONDS, captions: WORDS },
  cut: null,
  spec: null,
  list_id: null,
  applied: null,
  kit: null,
  ...extra,
});

const CUT = Object.freeze({ level: "medium", cuts: CUTS, chapters: CHAPTERS, notes: {} });
const COMPILED = Object.freeze({
  fps: 30,
  seconds: { source: SECONDS, cut: KEPT_SECONDS },
  ranges: [{ start: 0.31, end: 2.42 }, { start: 3.05, end: KEPT_SECONDS }],
  counts: { filler: 4, retake: 8, tic: 2, clarity: 7, awkward: 2, "early-goodbye": 4 },
  chapters: ["0:00 What the tax pot is", "0:19 Paying an invoice", "0:36 When the slice changes"],
  chapterProblem: null,
});

/** Cuts proposed, waiting for Maya: the review screen. */
export const EDITOR_PROPOSED = Object.freeze(base(1, {
  title: "Tax pot walkthrough",
  status: "proposed",
  path: "takes/tax-pot-walkthrough.mov",
  cut: CUT,
  spec: { fillers: false, gaps: { maxSec: 0.5, leadSec: 0.2, tailSec: 0.15 }, cuts: CUTS.filter((c) => !c.off), chapters: CHAPTERS },
  list_id: LIST_ID,
}));

/** The same list applied and rendered, with its kit: the publish screen. */
export const EDITOR_RENDERED = Object.freeze({
  ...EDITOR_PROPOSED,
  status: "rendered",
  applied: { cut: CUT, list_id: LIST_ID, compiled: COMPILED },
  render: { out: "takes/tax-pot-walkthrough.edited.mp4", seconds: KEPT_SECONDS, list_id: LIST_ID, srt: "takes/tax-pot-walkthrough.edited.srt" },
  kit: {
    titles: [
      "Set tax aside automatically as a freelancer",
      "The tax pot: never get caught by a tax bill again",
      "How Solo saves for tax every time you get paid",
    ],
    description:
      "I show how the tax pot in Solo sets money aside for tax every time an invoice is paid. You pick the slice once and it follows your income from then on.\n\nI pay a twelve hundred euro invoice so you can see three hundred go straight to the pot, and what happens to the slice after a strong quarter.\n\nThe tax pot is in every plan, including the free one.",
    tags: ["freelancer taxes", "save for tax", "budgeting for freelancers", "tax pot", "solo app"],
  },
});

/**
 * Where the rendered video can go. "Relay" is an invented scheduler: which
 * real one carries a long video is the backend's answer, never the page's.
 */
const CHANNEL = Object.freeze({
  link_id: "5d0c1c1e-0000-4000-8000-000000000001",
  platform: "youtube",
  platform_label: "YouTube",
  username: "@solo-app",
  publisher: "relay",
  publisher_label: "Relay",
});
export const EDITOR_OUTLETS = Object.freeze({
  destinations: [{ ...CHANNEL, max_bytes: 5 * 1024 ** 3, max_seconds: 12 * 3600, thumbnail: true, captions: true }],
  carriers: ["Relay"],
  connected: ["Relay"],
});
export const EDITOR_OUTLETS_TWO = Object.freeze({
  ...EDITOR_OUTLETS,
  destinations: [...EDITOR_OUTLETS.destinations, { ...CHANNEL, link_id: "5d0c1c1e-0000-4000-8000-000000000002", username: "@solo-app-clips", max_bytes: 5 * 1024 ** 3, max_seconds: 12 * 3600, thumbnail: true, captions: true }],
});
export const EDITOR_OUTLETS_SHORT = Object.freeze({ ...EDITOR_OUTLETS, destinations: [{ ...CHANNEL, max_bytes: 500 * 1024 ** 2, max_seconds: 30, thumbnail: true, captions: true }] });
/** A scheduler that carries the video and has no place for its caption file. */
export const EDITOR_OUTLETS_NO_CAPTIONS = Object.freeze({ ...EDITOR_OUTLETS, destinations: [{ ...EDITOR_OUTLETS.destinations[0], captions: false }] });
export const EDITOR_NO_SCHEDULER = Object.freeze({ destinations: [], carriers: ["Relay"], connected: [] });
export const EDITOR_NO_CHANNEL = Object.freeze({ destinations: [], carriers: ["Relay"], connected: ["Relay", "Postline"] });

const published = (state, extra = {}) => Object.freeze({
  ...EDITOR_RENDERED,
  publish: { ...CHANNEL, state, list_id: LIST_ID, bytes: 61_400_000, title: EDITOR_RENDERED.kit.titles[0], visibility: "unlisted", post_id: "post_1", url: "", reason: "", at: "2026-09-14T10:02:00+00:00", ...extra },
});
/** The same video on its way, up (with the views read back two hours ago), and refused by the scheduler. */
export const EDITOR_GOING_UP = published("publishing");
export const EDITOR_PUBLISHED = published("published", {
  url: "https://youtu.be/example",
  captions: "en",
  views: 1284,
  views_read_at: new Date(Date.now() - 2 * 3600_000).toISOString(),
});
export const EDITOR_PUBLISH_FAILED = published("failed", { reason: "The YouTube account needs reconnecting." });

/** A take from Duct's own recorder, under the name it gives a file: the page opened right after Stop. */
export const EDITOR_TAKE = Object.freeze(base(3, {
  title: "2026-09-12 at 14.02.11",
  status: "new",
  path: "2026-09-12 at 14.02.11.mp4",
  words: 0,
  transcript: null,
}));

/**
 * What the shell would answer for it: the screen, and the camera in a file of
 * its own that began first. Both are drawn (Solo's screen, and Maya), and are
 * as long as the story's words so the transcript can follow along.
 */
export const EDITOR_TAKE_MEDIA = Object.freeze({
  video: { url: "/art/preview-take.mp4" },
  camera: { url: "/art/preview-take.camera.mp4", startsAfterMs: -400 },
});

/**
 * Where Maya clicked while she recorded the walkthrough, in the recording's
 * pixels, and the zooms the helper suggests from them (`probe` on a take;
 * `suggestZooms` in engine/lib/zooms.mjs made these from those clicks).
 */
export const EDITOR_TAKE_CLICKS = Object.freeze({
  clicks: [[12.5, 640, 420], [13.4, 660, 430], [28.6, 1700, 600], [30, 1720, 610], [34.5, 2200, 640], [36.6, 2210, 650], [47.9, 400, 300], [54.5, 1280, 900], [55.8, 1300, 920], [63, 1500, 200]].map(([sec, x, y]) => ({ sec, x, y })),
  zooms: [
    { start: 11.9, end: 15.9, click: 12.5, x: 640, y: 420, clicks: 2 },
    { start: 28, end: 32.5, click: 28.6, x: 1700, y: 600, clicks: 2 },
    { start: 33.9, end: 39.1, click: 34.5, x: 2200, y: 640, clicks: 2 },
    { start: 47.3, end: 50.4, click: 47.9, x: 400, y: 300, clicks: 1 },
    { start: 53.9, end: 58.3, click: 54.5, x: 1280, y: 900, clicks: 2 },
    { start: 62.4, end: 65.5, click: 63, x: 1500, y: 200, clicks: 1 },
  ],
});

/** The review screen once Maya kept the zoom on the invoice and skipped the one on her sign-off. */
export const EDITOR_ZOOMING = Object.freeze({
  ...EDITOR_PROPOSED,
  cut: {
    ...EDITOR_PROPOSED.cut,
    zooms: [[1, true], [5, false]].map(([n, kept]) => {
      const { clicks: _clicks, ...zoom } = EDITOR_TAKE_CLICKS.zooms[n];
      return { ...zoom, depth: 1.5, kept };
    }),
  },
});

/**
 * The looks the helper lists for the walkthrough (`probe`'s `looks`): what
 * `listLooks` in engine/lib/look.mjs answers for a 2560x1440 recording with a
 * camera, which `__tests__/editorLooks.test.js` holds it to. The background's
 * picture is left out here; a scene loads a small copy of the engine's still
 * from `EDITOR_SKY_URL` and puts it in, as the helper would.
 */
/**
 * What the helper answers for a take in which three moments were marked
 * with the bar's flag (issue #914): one mid-sentence, one inside a phrase
 * Duct proposes to cut, one in a pause.
 */
export const EDITOR_TAKE_MOMENTS = Object.freeze({ clicks: null, zooms: null, looks: [], moments: [9.4, 21.2, 48.6] });

export const EDITOR_TAKE_LOOKS = Object.freeze([
  {
    id: "sky-card",
    canvas: [2560, 1440],
    screen: { rect: [230, 150, 2034, 1144], radius: 30, shadow: { y: 14, blur: 24 } },
    camera: { rect: [1960, 836, 560, 560], shape: "rounded", radius: 120, shadow: { y: 14, blur: 24 } },
    background: {},
  },
]);
export const EDITOR_SKY_URL = "/art/preview-sky.jpg";

/**
 * The rendered walkthrough, its zoom on the invoice kept and applied, once
 * Maya picked Sky card on the Look tab: chosen, and not applied yet.
 */
export const EDITOR_LOOKING = Object.freeze({
  ...EDITOR_RENDERED,
  applied: { ...EDITOR_RENDERED.applied, cut: EDITOR_ZOOMING.cut },
  cut: { ...EDITOR_ZOOMING.cut, look: "sky-card" },
  list_id: "5010ed17100c0000",
});

/** Added a minute ago, nothing heard yet. */
export const EDITOR_NEW = Object.freeze(base(2, {
  title: "September changelog",
  status: "new",
  path: "takes/september-changelog.mp4",
  probe: { seconds: 412.6, width: 1920, height: 1080, fps: 30, audioStreams: 1, bytes: 188_000_000 },
  words: 0,
  transcript: null,
  created_at: "2026-09-14T08:55:00+00:00",
  updated_at: "2026-09-14T08:55:00+00:00",
}));

/**
 * A row of the list is a video without its words, with its cut list in a few
 * numbers (`_summary` in routes/editor.py).
 */
export function editorSummary(video) {
  const { transcript, cut, spec, list_id, applied, kit, ...row } = video;
  return { ...row, cuts: cut ? cutCounts(cut, transcript.captions) : null, kept_seconds: applied?.compiled?.seconds?.cut ?? null };
}

// `_cut_counts` in routes/editor.py, kept here in plain script so the capture
// tools can load this file without the app's modules.
function cutCounts(cut, words) {
  const on = cut.cuts.filter((c) => !c.off);
  const by_reason = {};
  let ms = 0;
  for (const c of on) {
    by_reason[c.why] = (by_reason[c.why] || 0) + 1;
    ms += words[c.words[1]].endMs - words[c.words[0]].startMs;
  }
  return { on: on.length, by_reason, spoken_seconds: Math.round(ms / 100) / 10 };
}

/** What is in the attached folder, as the shell lists it. */
export const EDITOR_FOLDER = FOLDER;
export const EDITOR_RECORDINGS = Object.freeze([
  "takes/onboarding-retake.mov",
  "takes/pricing-page-tour.mov",
  "takes/september-changelog.mp4",
  "takes/tax-pot-walkthrough.mov",
  "voiceover/pricing-page.m4a",
]);

// What each recording is at a glance: its length and size, how long ago it
// was made, and the frame the helper would take from it. `frame` is a drawing
// of Solo's own screen, written here as SVG so nothing binary sits in the
// tree; a voiceover has none. Minutes ago, not a date, so the newest one is
// always "today" whenever the scene is opened.
const LOOKS = Object.freeze({
  "takes/onboarding-retake.mov": { seconds: 184.2, width: 2560, height: 1440, size: 96_400_000, minutesAgo: 25, frame: { accent: "#2f7d5b", rows: [70, 52, 61], side: true } },
  "takes/pricing-page-tour.mov": { seconds: 251.7, width: 2560, height: 1440, size: 131_800_000, minutesAgo: 26 * 60, frame: { accent: "#3d5fc4", rows: [34, 34, 34], side: false } },
  "takes/september-changelog.mp4": { seconds: 412.6, width: 1920, height: 1080, size: 188_000_000, minutesAgo: 35, frame: { accent: "#b8612a", rows: [80, 64, 72, 40], side: true } },
  "takes/tax-pot-walkthrough.mov": { seconds: SECONDS, width: 2560, height: 1440, size: 412_000_000, minutesAgo: 2 * 24 * 60, frame: { accent: "#2f7d5b", rows: [58, 30], side: true, pot: true } },
  // The rendered file of the tax pot walkthrough: the same screen, shorter.
  "takes/tax-pot-walkthrough.edited.mp4": { seconds: KEPT_SECONDS, width: 2560, height: 1440, size: 61_400_000, minutesAgo: 30, frame: { accent: "#2f7d5b", rows: [58, 30], side: true, pot: true } },
  "voiceover/pricing-page.m4a": { seconds: 96.4, width: null, height: null, size: 1_900_000, minutesAgo: 5 * 24 * 60, frame: null },
});

// A 480 by 270 frame of Solo: a sidebar or a top bar, a title, a few rows of
// figures, and the tax pot's ring where the take is about it.
function frameSvg({ accent, rows, side, pot }) {
  const left = side ? 96 : 24;
  const bars = rows
    .map((width, n) => `<rect x="${left + 20}" y="${88 + n * 36}" width="${Math.round((width / 100) * (pot ? 190 : 300))}" height="20" rx="4" fill="${n === 0 ? accent : "#d9dde3"}"/>`)
    .join("");
  const chrome = side
    ? `<rect width="96" height="270" fill="#1d2430"/><rect x="16" y="20" width="40" height="10" rx="3" fill="${accent}"/>${[56, 78, 100, 122].map((y) => `<rect x="16" y="${y}" width="58" height="8" rx="3" fill="#3a4556"/>`).join("")}`
    : `<rect width="480" height="40" fill="#1d2430"/><rect x="24" y="15" width="48" height="10" rx="3" fill="${accent}"/>`;
  const ring = pot
    ? `<circle cx="392" cy="150" r="52" fill="none" stroke="#d9dde3" stroke-width="16"/><circle cx="392" cy="150" r="52" fill="none" stroke="${accent}" stroke-width="16" stroke-dasharray="82 245" transform="rotate(-90 392 150)"/>`
    : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="270" viewBox="0 0 480 270"><rect width="480" height="270" fill="#f5f6f8"/>${chrome}<rect x="${left + 20}" y="${side ? 28 : 56}" width="150" height="16" rx="4" fill="#1d2430"/>${bars}${ring}</svg>`;
}

/** A recording's frame as a `data:` URL, or null for a voiceover. */
export function editorFrame(path) {
  const frame = LOOKS[path]?.frame;
  return frame ? `data:image/svg+xml,${encodeURIComponent(frameSvg(frame))}` : null;
}

// The rendered tax pot walkthrough at the moments the publish card offers as
// its thumbnail: the first is the frame its picture shows, the rest the same
// screen as the walkthrough moves through it.
const STILLS = Object.freeze([
  { accent: "#2f7d5b", rows: [58, 30], side: true, pot: true },
  { accent: "#2f7d5b", rows: [70, 52, 61], side: true },
  { accent: "#2f7d5b", rows: [40, 82], side: true, pot: true },
  { accent: "#2f7d5b", rows: [34, 34, 34], side: false },
  { accent: "#2f7d5b", rows: [80, 64, 72, 40], side: true },
  { accent: "#2f7d5b", rows: [58, 30, 46], side: true, pot: true },
]);

/** What `takeStills` finds for the rendered file at the `n`th moment asked for, as a `data:` URL. */
export function editorStill(n) {
  return `data:image/svg+xml,${encodeURIComponent(frameSvg(STILLS[n % STILLS.length]))}`;
}

/** What `glanceRecordings` finds for a recording in the folder. */
export function editorGlance(path) {
  const look = LOOKS[path];
  return look ? { seconds: look.seconds, width: look.width, height: look.height, image: editorFrame(path) } : { image: null };
}

/** The folder's listing with sizes and dates, as `listRecordings` gives it. */
export function editorStats(now = Date.now()) {
  return Object.fromEntries(Object.entries(LOOKS).map(([path, look]) => [path, { size: look.size, modified: now - look.minutesAgo * 60_000 }]));
}

/** The same for the stand-in shell of the capture tools, which works dates out in the page. */
export const EDITOR_LOOKS = Object.freeze(
  Object.fromEntries(Object.entries(LOOKS).map(([path, { frame, ...look }]) => [path, { ...look, frame: frame ? frameSvg(frame) : null }])),
);

/** A frame of a recording made on a phone, taller than it is wide, as a `data:` URL. */
export const EDITOR_TALL_FRAME = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="270" height="480" viewBox="0 0 270 480"><rect width="270" height="480" fill="#1d2430"/><rect x="24" y="40" width="150" height="18" rx="4" fill="#f5f6f8"/><circle cx="135" cy="230" r="70" fill="none" stroke="#3a4556" stroke-width="20"/><circle cx="135" cy="230" r="70" fill="none" stroke="#2f7d5b" stroke-width="20" stroke-dasharray="110 330" transform="rotate(-90 135 230)"/><rect x="24" y="360" width="222" height="44" rx="10" fill="#2f7d5b"/></svg>',
)}`;
