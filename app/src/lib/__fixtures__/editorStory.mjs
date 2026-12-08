// Editor Studio's part of the Solo story (see solo-story.mjs): Maya recorded
// a one-minute walkthrough of the tax pot and is cutting it in Duct.
//
// One take, written the way a person talks to a screen recorder: an "um"
// here, a phrase started twice, a habit word, a goodbye said before the last
// point. The cut list below is derived from the marks in the take, so the
// words a cut names are always the words at its place, which is the rule the
// backend holds a real list to (agents/editor/cuts.py).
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
  render: { out: "takes/tax-pot-walkthrough.edited.mp4", seconds: KEPT_SECONDS, list_id: LIST_ID },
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
