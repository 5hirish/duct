// A caption file from the words of a cut: the kept words, on the finished video's clock, in lines a
// person can read, as SubRip (.srt) and WebVTT (.vtt).
//
// The words arrive already on the output's clock (`retimeCaptions` in lib/timeline.mjs), so nothing
// here knows about a cut. What is decided here is where one caption ends and the next begins, and the
// numbers come from the two guides subtitlers follow (Netflix's English timed-text style guide and the
// BBC's subtitle guidelines), which agree: two lines at most, about 42 characters a line, on screen
// long enough to read and never much longer than a sentence takes to say.
//
// The same cues can be drawn on the video (`ass`, for ffmpeg's filter of that name). There is one style,
// `band`: white words on a dark band, because a recording of a screen is as often a white page as a
// dark one and words with only an edge read badly on white.
//
// Pure: no file is opened here. The helper writes what `srt`, `vtt` and `ass` return.

import { writes } from "./font.mjs";

/** The formats written beside a render, as file endings. `probe` lists them so a page knows to send the words. */
export const CAPTION_FORMATS = ["srt", "vtt"];

export const CUE = {
  lineChars: 42, // the longest line both guides allow
  lines: 2,
  maxSec: 7, // the longest a caption stays up
  minSec: 5 / 6, // the shortest: twenty frames at 24 a second, below which a caption is a flicker
  pauseSec: 1.5, // a silence this long ends the caption: words are not held over a pause they were not said in
  breathSec: 0.7, // a sentence followed by this much silence ends its caption, however short it is
  sentenceChars: 21, // a sentence that ends past half a line ends its caption; a shorter one may share
};

const SENTENCE_END = /[.?!…]["')\]]?$/;
const CLAUSE_END = /[,;:.?!…]["')\]]?$/;

const charsOf = (words) => words.reduce((n, w) => n + w.text.length + 1, -1);

/**
 * Where a caption that has run out of room is better ended: after the last comma or full stop in it,
 * when that leaves at least half a line behind. "…a higher one, and you decide whether to" reads as
 * "…a higher one," with the rest starting the next caption. -1 when the words have no such place.
 */
function clauseBreak(words) {
  for (let j = words.length - 2; j >= 0; j--) {
    if (CLAUSE_END.test(words[j].text)) return charsOf(words.slice(0, j + 1)) >= CUE.sentenceChars ? j : -1;
  }
  return -1;
}

/** A word's text as one caption-safe run: whatever white space it came with becomes single spaces. */
const tidy = (text) => String(text).replace(/\s+/g, " ").trim();

/** The text broken into at most two lines, as even as the words allow, each within `lineChars` where it can be. */
export function breakLines(text, limit = CUE.lineChars) {
  if (text.length <= limit) return [text];
  const words = text.split(" ");
  let best = null;
  for (let i = 1; i < words.length; i++) {
    const first = words.slice(0, i).join(" ");
    const second = words.slice(i).join(" ");
    // Both lines inside the limit beats either one over it; then the evenest pair wins.
    const over = Math.max(0, first.length - limit) + Math.max(0, second.length - limit);
    const score = over * 1000 + Math.abs(first.length - second.length);
    if (!best || score < best.score) best = { score, lines: [first, second] };
  }
  return best ? best.lines : [text];
}

/**
 * Words ({ text, startMs, endMs }, on the output's clock, in order) as caption cues
 * ({ startMs, endMs, lines }).
 *
 * A caption ends at the end of a sentence, at a pause, when a third line would be needed, or when it
 * has been up as long as one may be; one that runs out of room ends at its last comma where it has one. It starts on its first word, to the millisecond, and stays to the
 * end of its last word or the shortest time a caption may show, whichever is later, but never into the
 * next one. `totalMs` is the video's length: no caption outlasts it.
 */
export function cuesFrom(words, { totalMs = Infinity } = {}) {
  const groups = [];
  let group = null;
  const room = CUE.lineChars * CUE.lines;
  for (let i = 0; i < words.length; i++) {
    const text = tidy(words[i].text);
    if (!text) continue;
    const word = { text, startMs: words[i].startMs, endMs: Math.max(words[i].endMs, words[i].startMs) };
    if (group) {
      const last = group.words.at(-1);
      const full = group.chars + 1 + text.length > room;
      const long = word.endMs - group.words[0].startMs > CUE.maxSec * 1000;
      const quiet = word.startMs - last.endMs;
      const paused = quiet >= CUE.pauseSec * 1000;
      const said = SENTENCE_END.test(last.text) && (group.chars >= CUE.sentenceChars || quiet >= CUE.breathSec * 1000);
      if (paused || said) {
        groups.push(group);
        group = null;
      } else if (full || long) {
        const at = clauseBreak(group.words);
        const rest = at === -1 ? [] : group.words.slice(at + 1);
        // The words after the comma start the next caption, unless this word would then not fit with them.
        const carried = rest.length && charsOf(rest) + 1 + text.length <= room;
        groups.push(carried ? { words: group.words.slice(0, at + 1), chars: charsOf(group.words.slice(0, at + 1)) } : group);
        group = carried ? { words: rest, chars: charsOf(rest) } : null;
      }
    }
    if (!group) group = { words: [], chars: -1 };
    group.words.push(word);
    group.chars += 1 + text.length;
  }
  if (group) groups.push(group);

  return groups.map((g, k) => {
    const startMs = Math.round(g.words[0].startMs);
    const spoken = Math.round(g.words.at(-1).endMs);
    const next = k + 1 < groups.length ? Math.round(groups[k + 1].words[0].startMs) : totalMs;
    const wanted = Math.max(spoken, startMs + Math.round(CUE.minSec * 1000));
    // Never into the next caption or past the video; a caption still shows for a millisecond at least.
    const endMs = Math.max(startMs + 1, Math.min(wanted, next, totalMs));
    return { startMs, endMs, lines: breakLines(g.words.map((w) => w.text).join(" ")) };
  });
}

function clock(ms, separator) {
  const whole = Math.max(0, Math.round(ms));
  const pad = (n, width = 2) => String(n).padStart(width, "0");
  return `${pad(Math.floor(whole / 3600000))}:${pad(Math.floor(whole / 60000) % 60)}:${pad(Math.floor(whole / 1000) % 60)}${separator}${pad(whole % 1000, 3)}`;
}

/** The cues as a SubRip file. An arrow in the words would read as a time line, so it loses a dash. */
export function srt(cues) {
  return cues.map((c, i) => `${i + 1}\n${clock(c.startMs, ",")} --> ${clock(c.endMs, ",")}\n${c.lines.map((l) => l.replaceAll("-->", "->")).join("\n")}\n`).join("\n");
}

/** The cues as a WebVTT file. `&`, `<` and `>` are markup there, so they are written as text. */
export function vtt(cues) {
  const plain = (line) => line.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  return `WEBVTT\n\n${cues.map((c) => `${clock(c.startMs, ".")} --> ${clock(c.endMs, ".")}\n${c.lines.map(plain).join("\n")}\n`).join("\n")}`;
}

// ---------------------------------------------------------------------------------------------------
// On the video
// ---------------------------------------------------------------------------------------------------

/** The styles a caption can be drawn in on the video. `probe` lists them where this ffmpeg can draw. */
export const CAPTION_STYLES = ["band"];

/** The font captions are drawn in: its file among the helper's assets, and the name libass finds it by. */
export const CAPTION_FONT = { file: "Inter-SemiBold.ttf", family: "Inter SemiBold" };

// A character that is part of a word: a letter, a digit or an accent. A variation selector is filed with
// the accents and is not one: it only picks how the sign before it looks.
const OF_A_WORD = /[\p{L}\p{N}\p{M}]/u;
const LOOK_ONLY = /\p{Variation_Selector}/u;

/**
 * The words as the font can draw them, or null when it cannot write them at all.
 *
 * `letters` is what the font has a shape for (`lettersOf` in lib/font.mjs). libass draws anything else as
 * an empty box, so a recording in a script the font lacks (Japanese, Hindi, Arabic) would get a band of
 * boxes. One letter, digit or accent the font lacks is enough for null: a sentence with a word missing
 * is not a caption. A sign it lacks (an emoji) is only left out, and a word that was nothing else goes
 * with it. The caption files are written from the words as they came and lose nothing. The page holds
 * the same rule (`drawnWords` in app/src/lib/editorCaptions.js), so it offers what will be drawn.
 */
export function drawnWords(words, letters) {
  const out = [];
  for (const word of words) {
    let text = "";
    for (const sign of String(word.text)) {
      if (/\s/.test(sign) || writes(letters, sign.codePointAt(0))) text += sign;
      else if (OF_A_WORD.test(sign) && !LOOK_ONLY.test(sign)) return null;
    }
    if (text.trim()) out.push(text === word.text ? word : { ...word, text });
  }
  return out;
}

// How wide a letter is on average, as a share of the style's Fontsize, with room to spare: ordinary
// sentences in this font measure 0.42. (libass sizes a font by its line, ascender to descender, which
// for Inter is 1.21 of what CSS calls the font size; the page's preview divides by that.)
const CHAR_WIDTH = 0.5;

/**
 * Where a caption sits and how large it is on a picture of this size, in its pixels. Everything is a
 * share of the picture, so a caption is the same size on a 720p video as on a 4K one: the words are
 * 5.6% of the height, smaller where a full line would not fit between the side margins (a picture
 * narrower than 7:5), and the band's edge is 6% of the height from the bottom. The page draws its preview from the same numbers
 * (`captionBand` in app/src/lib/editorCaptions.js).
 */
export function captionBand([width, height]) {
  const side = Math.round(width * 0.08);
  const size = Math.max(8, Math.round(Math.min(height * 0.056, (width - 2 * side) / (CUE.lineChars * CHAR_WIDTH))));
  return { size, side, bottom: Math.round(height * 0.06), pad: Math.round(size * 0.3) };
}

function assClock(ms) {
  const cs = Math.max(0, Math.round(ms / 10));
  const pad = (n) => String(n).padStart(2, "0");
  return `${Math.floor(cs / 360000)}:${pad(Math.floor(cs / 6000) % 60)}:${pad(Math.floor(cs / 100) % 60)}.${pad(cs % 100)}`;
}

/**
 * A line as libass will draw it and nothing else. A brace opens a block of commands there and a
 * backslash starts one (a font, a drawing, a position), and the words came from a page: they are shown
 * as a bracket and a slash, so a word can only ever be a word. A line break would end the line of the
 * file it is written on and start one of its own, so there is none.
 */
const drawn = (line) => line.replace(/\s+/g, " ").replaceAll("{", "(").replaceAll("}", ")").replaceAll("\\", "/");

/**
 * The cues between `fromMs` and `toMs` of the video as an .ass file whose clock starts at `fromMs`:
 * a render draws a video in batches, each from its own zero. Null when no cue falls inside.
 *
 * The band is libass's own box behind a whole caption (BorderStyle 4), whose padding is the style's
 * Shadow number; its Outline number would thicken the letters. Its corners are square: libass has no
 * rounded box. The lines are the cues' own; libass may only break one that would run off the picture
 * (WrapStyle 0), which a line of capitals could.
 */
export function ass(cues, [width, height], { fromMs = 0, toMs = Infinity } = {}) {
  const shown = cues.filter((c) => c.endMs > fromMs && c.startMs < toMs);
  if (!shown.length) return null;
  const { size, side, bottom, pad } = captionBand([width, height]);
  // &HAABBGGRR, where AA is how see-through: white words, and a band of #141414 three quarters solid.
  const style = `Style: band,${CAPTION_FONT.family},${size},&H00FFFFFF,&H00FFFFFF,&H00000000,&H40141414,0,0,0,0,100,100,0,0,4,0,${pad},2,${side},${side},${bottom},1`;
  const events = shown.map((c) => `Dialogue: 0,${assClock(Math.max(c.startMs, fromMs) - fromMs)},${assClock(Math.min(c.endMs, toMs) - fromMs)},band,,0,0,0,,${c.lines.map(drawn).join("\\N")}`);
  return [
    "[Script Info]",
    "ScriptType: v4.00+",
    `PlayResX: ${width}`,
    `PlayResY: ${height}`,
    "WrapStyle: 0",
    "ScaledBorderAndShadow: yes",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    style,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ...events,
    "",
  ].join("\n");
}

/** The text of one format, by its file ending. */
export const captionText = { srt, vtt };
