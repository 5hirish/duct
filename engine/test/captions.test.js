import { expect, test } from "bun:test";
import { CUE, breakLines, cuesFrom, srt, vtt } from "../lib/captions.mjs";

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
