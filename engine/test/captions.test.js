import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { CAPTION_FONT, CUE, ass, breakLines, captionBand, cuesFrom, drawnWords, srt, vtt } from "../lib/captions.mjs";
import { filterPath } from "../lib/ffmpeg.mjs";
import { lettersOf, writes } from "../lib/font.mjs";

/** What the font captions are drawn in can write, read from the file the helper carries. */
const LETTERS = lettersOf(readFileSync(new URL(`../styles/assets/${CAPTION_FONT.file}`, import.meta.url)));

/** Words said one after another, each `ms` long with `gap` between, from `at`. */
function said(text, { at = 0, ms = 300, gap = 50 } = {}) {
  let t = at;
  return text.split(" ").map((word) => {
    const w = { text: word, startMs: t, endMs: t + ms };
    t += ms + gap;
    return w;
  });
}

test("a caption is two lines at most, each within the line limit, and no word is lost or moved", () => {
  const words = said("So this is the tax pot and every time an invoice is paid Solo moves a slice of it here so you never have to think about it again at the end of the year");
  const cues = cuesFrom(words);
  expect(cues.length).toBeGreaterThan(1);
  for (const cue of cues) {
    expect(cue.lines.length).toBeLessThanOrEqual(CUE.lines);
    for (const line of cue.lines) expect(line.length).toBeLessThanOrEqual(CUE.lineChars);
  }
  expect(cues.flatMap((c) => c.lines).join(" ")).toBe(words.map((w) => w.text).join(" "));
});

test("a caption starts on its first word and never runs into the next one or past the video", () => {
  const words = [...said("You pick the slice once."), ...said("It follows your income from then on.", { at: 2400 })];
  // The last word ends at 4.8 s; the video is 4.5 s long.
  const cues = cuesFrom(words, { totalMs: 4500 });
  expect(cues.map((c) => c.lines.join(" "))).toEqual(["You pick the slice once.", "It follows your income from then on."]);
  expect(cues[0].startMs).toBe(0);
  expect(cues[1].startMs).toBe(2400);
  expect(cues[0].endMs).toBeLessThanOrEqual(cues[1].startMs);
  expect(cues[1].endMs).toBe(4500);
  for (const cue of cues) expect(cue.endMs).toBeGreaterThan(cue.startMs);
});

test("a sentence ends its caption, a short one shares, and a pause ends one mid-sentence", () => {
  // "Yes." is under half a line, so it shares a caption with what follows rather than flickering alone.
  expect(cuesFrom(said("Yes. That is the whole idea of the pot.")).map((c) => c.lines.join(" "))).toEqual(["Yes. That is the whole idea of the pot."]);
  // Words either side of a long silence are never one caption: it would sit over the silence.
  const paused = [...said("And then"), ...said("it just works", { at: 700 + CUE.pauseSec * 1000 })];
  expect(cuesFrom(paused).map((c) => c.lines.join(" "))).toEqual(["And then", "it just works"]);
});

test("a caption out of room ends at its last comma, and a short sentence before a breath stands alone", () => {
  const cues = cuesFrom(said("If you had a strong quarter, Solo suggests a higher one, and you decide whether to take it."));
  expect(cues.map((c) => c.lines.join(" "))).toEqual(["If you had a strong quarter, Solo suggests a higher one,", "and you decide whether to take it."]);
  // No comma to end on: the caption is cut where the room ends, and nothing is lost.
  const run = said("one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen");
  expect(cuesFrom(run).flatMap((c) => c.lines).join(" ")).toBe(run.map((w) => w.text).join(" "));
  // "Take it." is short enough to share a caption, but a breath after it means the next thought is new.
  const breath = [...said("Take it."), ...said("That is the tax pot.", { at: 650 + CUE.breathSec * 1000 })];
  expect(cuesFrom(breath).map((c) => c.lines.join(" "))).toEqual(["Take it.", "That is the tax pot."]);
});

test("a single word stays up long enough to read, and a long talk is never one caption", () => {
  const [only] = cuesFrom([{ text: "Done.", startMs: 1000, endMs: 1100 }]);
  expect(only.endMs - only.startMs).toBe(Math.round(CUE.minSec * 1000));
  // Slow speech with no full stop: the time a caption may stay up ends it before the characters do.
  const slow = said("one two three four five six seven eight nine ten", { ms: 900, gap: 300 });
  for (const cue of cuesFrom(slow)) expect(cue.endMs - cue.startMs).toBeLessThanOrEqual(CUE.maxSec * 1000);
});

test("lines break as evenly as the words allow", () => {
  expect(breakLines("short enough")).toEqual(["short enough"]);
  const [first, second] = breakLines("every time an invoice is paid Solo moves a slice of it here");
  expect(Math.abs(first.length - second.length)).toBeLessThan(12);
  // One word longer than a line cannot be broken: it is kept whole rather than cut.
  expect(breakLines("a".repeat(60))).toEqual(["a".repeat(60)]);
});

test("SubRip and WebVTT say the same cues, each in its own clock and its own safe text", () => {
  const cues = [
    { startMs: 0, endMs: 1500, lines: ["Tom & Jerry <3"] },
    { startMs: 3723004, endMs: 3725500, lines: ["a --> b", "second line"] },
  ];
  expect(srt(cues)).toBe("1\n00:00:00,000 --> 00:00:01,500\nTom & Jerry <3\n\n2\n01:02:03,004 --> 01:02:05,500\na -> b\nsecond line\n");
  expect(vtt(cues)).toBe("WEBVTT\n\n00:00:00.000 --> 00:00:01.500\nTom &amp; Jerry &lt;3\n\n01:02:03.004 --> 01:02:05.500\na --&gt; b\nsecond line\n");
});

test("a word that came with a line break cannot end a caption early", () => {
  const [cue] = cuesFrom([{ text: "two\n\nlines", startMs: 0, endMs: 400 }]);
  expect(cue.lines).toEqual(["two lines"]);
  expect(srt([cue]).split("\n\n").length).toBe(1);
  expect(cuesFrom([{ text: "   ", startMs: 0, endMs: 400 }])).toEqual([]);
});

test("a caption on the video is the same share of any picture, and smaller only where a line would not fit", () => {
  expect(captionBand([1920, 1080])).toEqual({ size: 60, side: 154, bottom: 65, pad: 18 });
  expect(captionBand([3840, 2160]).size).toBe(121);
  // A screen recording is often 16:10, and its captions are full size too.
  expect(captionBand([2560, 1600]).size).toBe(Math.round(1600 * 0.056));
  // A square picture has no room for a full line at that size, so the words shrink rather than run off it.
  const square = captionBand([1080, 1080]);
  expect(square.size).toBeLessThan(Math.round(1080 * 0.056));
  expect(CUE.lineChars * 0.5 * square.size).toBeLessThanOrEqual(1080 - 2 * square.side);
});

test("the file ffmpeg draws from has one style, the cues on the batch's own clock, and words that are only words", () => {
  const cues = [
    { startMs: 500, endMs: 2500, lines: ["Hello {\\fnArial}there", "second\\Nline"] },
    { startMs: 59000, endMs: 62000, lines: ["across two batches"] },
    { startMs: 130000, endMs: 131000, lines: ["much later"] },
  ];
  const first = ass(cues, [1920, 1080], { fromMs: 0, toMs: 60000 });
  expect(first).toContain("PlayResX: 1920\nPlayResY: 1080");
  expect(first).toContain(`Style: band,${CAPTION_FONT.family},60,`);
  // A brace would open a block of commands and a backslash start one: a word cannot choose a font or draw.
  expect(first).toContain("Dialogue: 0,0:00:00.50,0:00:02.50,band,,0,0,0,,Hello (/fnArial)there\\Nsecond/Nline");
  // The caption that runs past the batch's end stops with it here, and goes on from zero in the next.
  expect(first).toContain("Dialogue: 0,0:00:59.00,0:01:00.00,band,,0,0,0,,across two batches");
  const second = ass(cues, [1920, 1080], { fromMs: 60000, toMs: 120000 });
  expect(second.split("\n").filter((line) => line.startsWith("Dialogue:"))).toEqual(["Dialogue: 0,0:00:00.00,0:00:02.00,band,,0,0,0,,across two batches"]);
  // A batch nothing is said in has no file, so its picture is the one it had without captions.
  expect(ass(cues, [1920, 1080], { fromMs: 62000, toMs: 120000 })).toBeNull();
  // Nothing a word says can add a line to the file: every line is one of ours.
  const kinds = first.split("\n").filter(Boolean).map((line) => line.split(/[:\]]/)[0]);
  expect(new Set(kinds)).toEqual(new Set(["[Script Info", "ScriptType", "PlayResX", "PlayResY", "WrapStyle", "ScaledBorderAndShadow", "[V4+ Styles", "Format", "Style", "[Events", "Dialogue"]));
});

test("the caption font says which letters it can write, and they are the ones it has", () => {
  // Ranges in order with a gap between each two, so a page can look one up without sorting them.
  expect(LETTERS.length).toBeGreaterThan(0);
  for (let i = 0; i < LETTERS.length; i++) {
    expect(LETTERS[i][0]).toBeLessThanOrEqual(LETTERS[i][1]);
    if (i) expect(LETTERS[i][0]).toBeGreaterThan(LETTERS[i - 1][1] + 1);
  }
  const all = (text) => [...text].map((sign) => writes(LETTERS, sign.codePointAt(0)));
  // Latin with its accents, Greek and Cyrillic, and the signs a speech model writes.
  expect(all("Zürich, Việt Nam: Ελλάδα и Привет! ♪ 50 % → 3 €")).not.toContain(false);
  // Japanese, Chinese, Korean, Hindi, Arabic, Hebrew, Thai and an emoji: no shape for any.
  expect(all("こ世한अعשก😀")).not.toContain(true);
  // A file with no table of letters writes nothing, which draws nothing.
  expect(lettersOf(Buffer.alloc(64))).toEqual([]);
});

test("words are drawn only when the font can write every letter of them, and a sign it lacks is left out", () => {
  const words = said("Zürich is 40 % cheaper, ♪ they said.");
  // Nothing to change: the same words, not copies of them.
  const same = drawnWords(words, LETTERS);
  expect(same).toEqual(words);
  expect(same.every((word, i) => word === words[i])).toBe(true);

  // An emoji is a sign: it goes, a word that was nothing else goes with it, and the times stay.
  const signs = drawnWords([{ text: "Great👍", startMs: 0, endMs: 400 }, { text: "🎉", startMs: 400, endMs: 600 }, { text: "❤️", startMs: 600, endMs: 900 }, { text: "work.", startMs: 900, endMs: 1300 }], LETTERS);
  expect(signs).toEqual([{ text: "Great", startMs: 0, endMs: 400 }, { text: "❤", startMs: 600, endMs: 900 }, { text: "work.", startMs: 900, endMs: 1300 }]);

  // One word in a script the font lacks, and nothing is drawn: a caption with a word missing is wrong.
  for (const word of ["こんにちは", "世界。", "안녕하세요", "नमस्ते", "مرحبا", "שלום", "สวัสดี", "٣"]) {
    expect(drawnWords([...words, { text: word, startMs: 9000, endMs: 9400 }], LETTERS)).toBeNull();
  }
  // A font that could not be read can write no word. No words is nothing to refuse.
  expect(drawnWords(words, [])).toBeNull();
  expect(drawnWords([], LETTERS)).toEqual([]);
});

test("a path goes into a filter graph whole, whatever a person called their folder", () => {
  expect(filterPath("/Users/maya/takes/cap.ass")).toBe("'/Users/maya/takes/cap.ass'");
  expect(filterPath("/Users/maya/Q4: Maya's cut [final]/cap.ass")).toBe("'/Users/maya/Q4\\: Maya\\'\\''s cut [final]/cap.ass'");
  expect(filterPath("C:\\Users\\maya\\cap.ass")).toBe("'C\\:\\\\Users\\\\maya\\\\cap.ass'");
});
