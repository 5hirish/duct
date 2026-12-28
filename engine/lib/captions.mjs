// A caption file from the words of a cut: the kept words, on the finished video's clock, in lines a
// person can read, as SubRip (.srt) and WebVTT (.vtt).
//
// The words arrive already on the output's clock (`retimeCaptions` in lib/timeline.mjs), so nothing
// here knows about a cut. What is decided here is where one caption ends and the next begins, and the
// numbers come from the two guides subtitlers follow (Netflix's English timed-text style guide and the
// BBC's subtitle guidelines), which agree: two lines at most, about 42 characters a line, on screen
// long enough to read and never much longer than a sentence takes to say.
//
// Pure: no file is opened here. The helper writes what `srt` and `vtt` return.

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

/** The text of one format, by its file ending. */
export const captionText = { srt, vtt };
