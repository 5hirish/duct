// Captions on the video (issue #965), as the page shows them before a render.
//
// The helper draws the words on the finished video (`engine/lib/captions.mjs`).
// A person decides whether it does while looking at the edit, so the player
// shows the same captions over the picture: the same words, broken into the
// same lines, up for the same moments. The rules here are the engine's, kept
// to it by `__tests__/editorCaptions.test.js`, which runs both on one take.
//
// Only the timing differs in kind: the engine moves the words onto the
// finished video's frames, and this moves them onto the pieces the player is
// playing (`layOut` in `lib/cutTimeline.js`), which is the same clock.

/** The style a caption is drawn in on the video. The helper lists the ones it has (`captionStyles`). */
export const CAPTION_BAND = "band";

/** The engine's numbers (`CUE` there): two lines of 42 characters, up for 7 seconds at most. */
export const CUE = { lineChars: 42, lines: 2, maxSec: 7, minSec: 5 / 6, pauseSec: 1.5, breathSec: 0.7, sentenceChars: 21 };

const SENTENCE_END = /[.?!…]["')\]]?$/;
const CLAUSE_END = /[,;:.?!…]["')\]]?$/;

const tidy = (text) => String(text).replace(/\s+/g, " ").trim();
const charsOf = (words) => words.reduce((n, w) => n + w.text.length + 1, -1);

/** Whether a list draws the words on the video: yes, until the person switches them off. */
export function captionsOn(cut) {
  return cut?.captions !== false;
}

/** The list with captions on the video, or off it. */
export function setCaptions(cut, on) {
  return { ...cut, captions: Boolean(on) };
}

/** The text in at most two lines, as even as the words allow (`breakLines` in the engine). */
export function breakLines(text, limit = CUE.lineChars) {
  if (text.length <= limit) return [text];
  const words = text.split(" ");
  let best = null;
  for (let i = 1; i < words.length; i += 1) {
    const first = words.slice(0, i).join(" ");
    const second = words.slice(i).join(" ");
    const over = Math.max(0, first.length - limit) + Math.max(0, second.length - limit);
    const score = over * 1000 + Math.abs(first.length - second.length);
    if (!best || score < best.score) best = { score, lines: [first, second] };
  }
  return best ? best.lines : [text];
}

function clauseBreak(words) {
  for (let j = words.length - 2; j >= 0; j -= 1) {
    if (CLAUSE_END.test(words[j].text)) return charsOf(words.slice(0, j + 1)) >= CUE.sentenceChars ? j : -1;
  }
  return -1;
}

/**
 * Words (`{ text, startMs, endMs }`, in order, on the clock they will be shown
 * on) as cues `{ startMs, endMs, lines }` (`cuesFrom` in the engine): a caption
 * ends at a sentence, at a pause, or at its last comma when it runs out of
 * room, and never runs into the next one or past `totalMs`.
 */
export function cuesFrom(words, { totalMs = Infinity } = {}) {
  const groups = [];
  let group = null;
  const room = CUE.lineChars * CUE.lines;
  for (const said of words || []) {
    const text = tidy(said.text);
    if (!text) continue;
    const word = { text, startMs: said.startMs, endMs: Math.max(said.endMs, said.startMs) };
    if (group) {
      const last = group.words.at(-1);
      const full = group.chars + 1 + text.length > room;
      const long = word.endMs - group.words[0].startMs > CUE.maxSec * 1000;
      const quiet = word.startMs - last.endMs;
      const paused = quiet >= CUE.pauseSec * 1000;
      const ended = SENTENCE_END.test(last.text) && (group.chars >= CUE.sentenceChars || quiet >= CUE.breathSec * 1000);
      if (paused || ended) {
        groups.push(group);
        group = null;
      } else if (full || long) {
        const at = clauseBreak(group.words);
        const rest = at === -1 ? [] : group.words.slice(at + 1);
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
    return { startMs, endMs: Math.max(startMs + 1, Math.min(wanted, next, totalMs)), lines: breakLines(g.words.map((w) => w.text).join(" ")) };
  });
}

/**
 * The recording's words on the clock of the pieces being played (`laid`, from
 * `layOut`): a word whose middle was cut is gone, and one in a piece that
 * plays fast is where it is heard (`retimeCaptions` in the engine).
 */
export function onTheCut(words, laid) {
  const out = [];
  for (const piece of laid || []) {
    for (const word of words || []) {
      const middle = (word.startMs + word.endMs) / 2000;
      if (middle < piece.start || middle >= piece.end) continue;
      const at = (ms) => Math.round((piece.at + (Math.min(Math.max(ms / 1000, piece.start), piece.end) - piece.start) / piece.speed) * 1000);
      out.push({ text: word.text, startMs: at(word.startMs), endMs: at(word.endMs) });
    }
  }
  return out.sort((a, b) => a.startMs - b.startMs);
}

/** The captions of what is being played: the recording's words, and the pieces of it that are kept. */
export function cuesOn(words, laid) {
  const last = laid?.at(-1);
  return cuesFrom(onTheCut(words, laid), { totalMs: last ? Math.round((last.at + last.lasts) * 1000) : 0 });
}

/** The caption up at a moment (seconds) of what is being played, or null between two. */
export function cueAt(cues, moment) {
  const ms = moment * 1000;
  return (cues || []).find((cue) => ms >= cue.startMs && ms < cue.endMs) || null;
}
