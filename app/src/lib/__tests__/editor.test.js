import { describe, expect, it } from "vitest";
import {
  ApplyChange,
  CHAPTER_TITLE_MAX,
  addChapter,
  addCut,
  chapterTitle,
  chapterWord,
  hasChapters,
  markStretch,
  markTimes,
  removeChapter,
  renameChapter,
  stretchCut,
  appliedIsCurrent,
  applyChange,
  chaptersOf,
  clock,
  compiledBody,
  cutRequest,
  heldCuts,
  cutTotals,
  destinationProblem,
  editBody,
  isAudioPath,
  isWait,
  newTake,
  notEditedYet,
  paragraphs,
  percent,
  proposalsKept,
  publishCard,
  publishIsCurrent,
  recordedAt,
  expectedCost,
  renderIsCurrent,
  renderOut,
  renderRequest,
  wordsFor,
  wordsPlaced,
  captionFileOf,
  captionFileOn,
  captionsOf,
  sameDay,
  sameList,
  sameWords,
  setReason,
  splitWord,
  stillMoments,
  thumbnailBody,
  thumbnailFits,
  titleFromPath,
  toggleCut,
  topReasons,
  waitingVideo,
  waitTotals,
  wordFixes,
} from "../editor.js";

// Ten words, half a second each, with a two-second silence after the fifth.
const words = "So um this is the thing. I mean it works.".split(" ").map((text, i) => {
  const startMs = i * 500 + (i >= 6 ? 2000 : 0);
  return { text, startMs, endMs: startMs + 400 };
});
const list = (cuts) => ({ level: "medium", cuts, chapters: [{ word: 0, title: "The thing" }], notes: {} });
const cut = (first, last, why = "clarity", off = false) => ({ words: [first, last], text: words.slice(first, last + 1).map((w) => w.text).join(" "), why, off });

describe("clock and names", () => {
  it("reads a length the way a player shows it", () => {
    expect(clock(0)).toBe("0:00");
    expect(clock(273.4)).toBe("4:33");
    expect(clock(3727)).toBe("1:02:07");
    expect(clock(undefined)).toBe("0:00");
  });

  it("makes a first title from the file's name", () => {
    expect(titleFromPath("takes/2026-12-01_launch-demo.mov")).toBe("2026-12-01 launch demo");
    expect(titleFromPath("tax-pot_walkthrough.final.mp4")).toBe("tax pot walkthrough.final");
    expect(titleFromPath("")).toBe("");
  });

  it("puts a render beside its recording, under a name of its own", () => {
    expect(renderOut("takes/demo.mov")).toBe("takes/demo.edited.mp4");
    expect(renderOut("demo.mov", 3)).toBe("demo.edited-3.mp4");
    expect(renderOut("takes.v2/demo")).toBe("takes.v2/demo.edited.mp4");
  });

  it("turns a job's progress into a share, and says nothing when there is no total", () => {
    expect(percent({ done: 31, total: 50 })).toBe(62);
    expect(percent({ done: 9, total: 3 })).toBe(100);
    expect(percent({ stage: "audio" })).toBeNull();
    expect(percent(null)).toBeNull();
  });
});

describe("the list of videos", () => {
  const rows = [
    { id: "c", status: "new", folder: { grant_id: "g" }, path: "takes/c.mov", cuts: null },
    { id: "b", status: "proposed", folder: { grant_id: "g" }, path: "takes/b.mov", cuts: { on: 3, by_reason: { filler: 2, retake: 1 } } },
    { id: "a", status: "proposed", folder: { grant_id: "other" }, path: "takes/a.mov", cuts: { on: 1, by_reason: { tic: 1 } } },
  ];

  it("features the newest video whose cuts are waiting, and none when nothing waits", () => {
    expect(waitingVideo(rows).id).toBe("b");
    expect(waitingVideo([rows[0]])).toBeNull();
    expect(waitingVideo(null)).toBeNull();
  });

  it("names the largest reasons first, and stops at what the card has room for", () => {
    const byReason = { tic: 2, filler: 9, retake: 2, clarity: 0, awkward: 1, yours: 1 };
    expect(topReasons(byReason, 3)).toEqual([["filler", 9], ["retake", 2], ["tic", 2]]);
    expect(topReasons(undefined)).toEqual([]);
  });

  it("lists the recordings that are not a video yet, latest name first, without Duct's own renders", () => {
    const files = ["takes/2026-12-01.mov", "takes/2026-12-08.mov", "takes/b.mov", "takes/b.edited.mp4", "takes/b.edited-2.mp4", "takes/a.mov"];
    expect(notEditedYet(files, rows, "g")).toEqual(["takes/a.mov", "takes/2026-12-08.mov", "takes/2026-12-01.mov"]);
  });

  it("leaves out the voice and the camera Duct's recorder saves beside a take, which are part of that take", () => {
    const files = ["recordings/2026-12-09 at 20.31.07.mp4", "recordings/2026-12-09 at 20.31.07.voice.mp4", "recordings/2026-12-09 at 20.31.07.camera.mov", "takes/voice.mp4", "takes/camera.mov"];
    expect(notEditedYet(files, rows, "g")).toEqual(["takes/voice.mp4", "takes/camera.mov", "recordings/2026-12-09 at 20.31.07.mp4"]);
  });

  it("puts the newest recording first where the shell says when each was made", () => {
    const files = ["takes/a.mov", "takes/e.mov", "takes/d.mov", "takes/undated.mov"];
    const stats = { "takes/a.mov": { modified: 300 }, "takes/e.mov": { modified: 100 }, "takes/d.mov": { modified: 200 } };
    expect(notEditedYet(files, rows, "g", stats)).toEqual(["takes/a.mov", "takes/d.mov", "takes/e.mov", "takes/undated.mov"]);
  });

  it("tells a voiceover from a video by its name, and whether two moments share a day", () => {
    expect(["voice.M4A", "takes/room.wav", "a.mp3"].every(isAudioPath)).toBe(true);
    expect(["demo.mov", "audio/clip.mp4", "m4a"].some(isAudioPath)).toBe(false);
    expect(sameDay(new Date(2026, 11, 8, 0, 1), new Date(2026, 11, 8, 23, 59))).toBe(true);
    expect(sameDay(new Date(2026, 11, 8, 23, 59), new Date(2026, 11, 9, 0, 1))).toBe(false);
    expect(sameDay(new Date(2025, 11, 8), new Date(2026, 11, 8))).toBe(false);
  });

  it("says how many of Duct's proposals the person kept, their own cuts aside", () => {
    const cuts = [{ why: "filler" }, { why: "retake", off: true }, { why: "tic" }, { why: "yours" }];
    expect(proposalsKept({ cuts })).toBe(67);
    expect(proposalsKept({ cuts: [{ why: "yours" }] })).toBeNull();
  });
});

describe("reading a cut list", () => {
  it("counts what is on, what is off, and the talking that goes", () => {
    const totals = cutTotals(list([cut(1, 1, "filler"), cut(6, 7, "tic"), cut(3, 4, "clarity", true)]), words);
    expect(totals).toMatchObject({ on: 2, off: 1, words: 3, byReason: { filler: 1, tic: 1 } });
    // "um" is 0.4s; "I mean" runs from 5.0s to 5.9s.
    expect(totals.spokenSeconds).toBeCloseTo(1.3, 5);
  });

  it("breaks the transcript at a long silence, never inside a cut", () => {
    const across = paragraphs(words, [cut(5, 6)]);
    expect(across).toHaveLength(1);
    expect(across[0].runs).toEqual([{ first: 0, last: 4 }, { first: 5, last: 6, cut: 0 }, { first: 7, last: 9 }]);

    const apart = paragraphs(words, [cut(1, 1, "filler")]);
    expect(apart.map((p) => [p.first, p.last])).toEqual([[0, 5], [6, 9]]);
    expect(apart[0].runs).toEqual([{ first: 0, last: 0 }, { first: 1, last: 1, cut: 0 }, { first: 2, last: 5 }]);
    expect(apart[1].startMs).toBe(words[6].startMs);
  });

  it("draws every word exactly once, whatever the cuts", () => {
    const drawn = paragraphs(words, [cut(0, 2), cut(2, 4), cut(9, 30)]).flatMap((p) => p.runs.flatMap((r) => Array.from({ length: r.last - r.first + 1 }, (_, k) => r.first + k)));
    expect(drawn).toEqual(words.map((_, i) => i));
    expect(paragraphs([], [])).toEqual([]);
  });
});

describe("chapters, and what a marked moment offers", () => {
  // "So um this is the thing. I mean it works." with "um" cut and "I mean" switched off.
  const start = list([cut(1, 1, "filler"), cut(6, 7, "clarity", true)]);

  it("names a chapter from the words kept after it, as they were said", () => {
    expect(chapterTitle(words, start, 2)).toBe("This is the thing");
    // A cut word is not in the name, and one switched off is: it stays in the video.
    expect(chapterTitle(words, start, 0)).toBe("So this is the thing");
    expect(chapterTitle(words, start, 6)).toBe("I mean it works");
    expect(chapterTitle(words, start, 99)).toBe("");
  });

  it("starts a chapter at the beginning of the sentence that was marked, on a word that is kept, once", () => {
    // Marked a beat in ("mean"), or on the last word before it ("thing."): the sentence starts on "I".
    expect(chapterWord(start, 7, words)).toBe(6);
    expect(chapterWord(start, 5, words)).toBe(6);
    expect(chapterWord(start, 6, words)).toBe(6);
    const added = addChapter(start, 7, words);
    expect(added.chapters).toEqual([{ word: 0, title: "The thing" }, { word: 6, title: "I mean it works" }]);
    expect(addChapter(added, 6, words)).toBe(added);
    // A sentence whose first word is cut starts on the next one kept, as the backend would move it.
    const opening = { ...list([cut(0, 1)]), chapters: [] };
    expect(chapterWord(opening, 3, words)).toBe(2);
    expect(addChapter(opening, 3, words).chapters).toEqual([{ word: 2, title: "This is the thing" }]);
    // The last word of the recording has no next sentence, and with everything from there cut there is nothing to start on.
    expect(chapterWord(start, 9, words)).toBe(9);
    const tail = list([cut(6, 9)]);
    expect(chapterWord(tail, 8, words)).toBe(-1);
    expect(addChapter(tail, 8, words)).toBe(tail);
    expect(chapterWord(start, 99, words)).toBe(-1);
    // No full stop within reach: the chapter stays on the word that was marked.
    const run = Array.from({ length: 40 }, (_, i) => ({ text: `w${i}`, startMs: i * 500, endMs: i * 500 + 400 }));
    expect(chapterWord({ cuts: [] }, 30, run)).toBe(30);
    expect(chapterWord({ cuts: [] }, 5, run)).toBe(0);
    expect(start.chapters).toHaveLength(1);
  });

  it("renames and removes a chapter by the word it starts on", () => {
    const two = addChapter(start, 7, words);
    expect(renameChapter(two, 6, "  Why   it works ").chapters[1]).toEqual({ word: 6, title: "Why it works" });
    expect(renameChapter(two, 6, "x".repeat(200)).chapters[1].title).toHaveLength(CHAPTER_TITLE_MAX);
    expect(renameChapter(two, 6, "   ")).toBe(two);
    expect(removeChapter(two, 0).chapters).toEqual([{ word: 6, title: "I mean it works" }]);
    expect(editBody(renameChapter(two, 6, "Why it works")).chapters).toEqual([{ word: 0, title: "The thing" }, { word: 6, title: "Why it works" }]);
  });

  it("finds the stretch between a mark and the one before it, and whether the person cut it", () => {
    // Flags on words 2, 6 and 9, wherever in the map they come.
    const flags = new Map([[6, 2.1], [2, 0.7], [9, 3.4]]);
    expect(markStretch(flags, 2)).toBeNull();
    expect(markStretch(flags, 6)).toEqual([2, 5]);
    expect(markStretch(flags, 9)).toEqual([6, 8]);
    // Cutting it is the person's own cut, so it is found and undone like one.
    const cutBack = addCut(start, 2, 5, words);
    expect(stretchCut(start, 2, 5)).toBe(-1);
    expect(stretchCut(cutBack, 2, 5)).toBe(1);
    expect(toggleCut(cutBack, stretchCut(cutBack, 2, 5)).cuts.some((c) => c.why === "yours")).toBe(false);
    // A suggestion over the same words is Duct's, not theirs.
    expect(stretchCut(list([cut(2, 5, "retake")]), 2, 5)).toBe(-1);
  });

  it("sends the marked moments as whole milliseconds, in order, the recorder's 200 at most", () => {
    expect(markTimes([42, 1.4996, 0])).toEqual([0, 1500, 42000]);
    expect(markTimes([3, -1, NaN, Infinity])).toEqual([3000]);
    expect(markTimes(undefined)).toEqual([]);
    expect(markTimes(Array.from({ length: 250 }, (_, i) => i))).toHaveLength(200);
  });

  it("shows chapters only for a video long enough to have them", () => {
    expect(hasChapters({ probe: { seconds: 29 } })).toBe(false);
    expect(hasChapters({ probe: { seconds: 30 } })).toBe(true);
  });
});

describe("editing a cut list", () => {
  it("switches a suggestion off and on, and removes a cut the person made", () => {
    const start = list([cut(1, 1, "filler"), cut(6, 7, "yours")]);
    const off = toggleCut(start, 0);
    expect(off.cuts[0].off).toBe(true);
    expect(toggleCut(off, 0).cuts[0].off).toBe(false);
    expect(toggleCut(start, 1).cuts).toEqual([start.cuts[0]]);
    expect(start.cuts[0].off).toBe(false);
    expect(toggleCut(start, 9)).toBe(start);
  });

  it("adds the person's own cut, in either direction, with the words it removes", () => {
    const added = addCut(list([cut(1, 1, "filler")]), 8, 6, words);
    expect(added.cuts.map((c) => [c.words, c.why])).toEqual([[[1, 1], "filler"], [[6, 8], "yours"]]);
    expect(added.cuts[1].text).toBe("I mean it");
  });

  it("folds the cuts a new one touches into it", () => {
    // Words 2-5 selected: the cut at 1 is beside it and stays; the one on at
    // 5-6 widens it; the one switched off at 3 is the person changing their mind.
    const added = addCut(list([cut(1, 1, "filler"), cut(3, 3, "tic", true), cut(5, 6, "clarity")]), 2, 5, words);
    expect(added.cuts.map((c) => [c.words, c.why, c.off])).toEqual([[[1, 1], "filler", false], [[2, 6], "yours", false]]);
  });

  it("switches a whole reason off", () => {
    const quiet = setReason(list([cut(1, 1, "filler"), cut(6, 7, "tic")]), "filler", true);
    expect(quiet.cuts.map((c) => c.off)).toEqual([true, false]);
  });

  it("sends word numbers and reasons only", () => {
    const body = editBody(list([cut(1, 1, "filler", true)]));
    expect(body).toEqual({ level: "medium", cuts: [{ words: [1, 1], why: "filler", off: true }], chapters: [{ word: 0, title: "The thing" }] });
    expect(sameList(list([cut(1, 1)]), { ...list([cut(1, 1)]), notes: { moved: 2 } })).toBe(true);
    expect(sameList(list([cut(1, 1)]), list([cut(1, 1, "clarity", true)]))).toBe(false);
  });

  it("sends the look once one is chosen, and Plain by name so the backend takes the look out", () => {
    const plain = list([cut(1, 1)]);
    expect(editBody(plain)).not.toHaveProperty("look");
    expect(editBody({ ...plain, look: "sky-card" }).look).toBe("sky-card");
    expect(editBody({ ...plain, look: "plain" }).look).toBe("plain");
    // Plain said and Plain left unsaid are one list; a look is another.
    expect(sameList(plain, { ...plain, look: "plain" })).toBe(true);
    expect(sameList(plain, { ...plain, look: "sky-card" })).toBe(false);
    // Captions start on, so saying so changes nothing; off is another list, and it is sent as said.
    expect(sameList(plain, { ...plain, captions: true })).toBe(true);
    expect(sameList(plain, { ...plain, captions: false })).toBe(false);
    expect(editBody(plain)).not.toHaveProperty("captions");
    expect(editBody({ ...plain, captions: false }).captions).toBe(false);
    expect(editBody({ ...plain, captions: true }).captions).toBe(true);
  });

  it("says what Apply would put into the video: cuts, only zooms, only the look, or both", () => {
    const zoom = { start: 4, end: 9, click: 5, x: 10, y: 10, depth: 1.5 };
    const applied = { ...list([cut(1, 1)]), zooms: [{ ...zoom, kept: true }] };
    expect(applyChange(null, applied)).toBe(ApplyChange.CUTS);
    expect(applyChange(applied, list([cut(1, 1, "filler", true)]))).toBe(ApplyChange.CUTS);
    expect(applyChange(applied, { ...applied, zooms: [] })).toBe(ApplyChange.ZOOMS);
    expect(applyChange(applied, { ...applied, look: "sky-card" })).toBe(ApplyChange.LOOK);
    expect(applyChange({ ...applied, look: "sky-card" }, { ...applied, look: "plain" })).toBe(ApplyChange.LOOK);
    expect(applyChange(applied, { ...applied, zooms: [], look: "sky-card" })).toBe(ApplyChange.BOTH);
    // Captions off is a change of its own; back on, or said to be on, is none.
    expect(applyChange(applied, { ...applied, captions: false })).toBe(ApplyChange.CAPTIONS);
    expect(applyChange({ ...applied, captions: false }, applied)).toBe(ApplyChange.CAPTIONS);
    expect(applyChange(applied, { ...applied, captions: false, look: "sky-card" })).toBe(ApplyChange.BOTH);
    expect(applyChange(applied, { ...applied, captions: true })).toBe(ApplyChange.ZOOMS);
    // A cut changed too is still a cut to apply, whatever else moved.
    expect(applyChange(applied, { ...list([]), look: "sky-card" })).toBe(ApplyChange.CUTS);
    // A zoom that was only skipped changes nothing the video will be.
    expect(applyChange(applied, { ...applied, zooms: [...applied.zooms, { ...zoom, click: 40, kept: false }], look: "sky-card" })).toBe(ApplyChange.LOOK);
  });
});

describe("the helper's jobs", () => {
  const compiled = { fps: 30, seconds: { source: 1122, cut: 849 }, ranges: [{ start: 0, end: 4.2 }, { start: 5, end: 9 }], counts: { filler: 3 }, chapters: null, chapterProblem: null };

  it("keeps the ranges and the counts of a compile, and leaves the per-word list behind", () => {
    const body = compiledBody({ ...compiled, path: "demo.mov", removed: [[1, "filler"]], trims: 0 });
    expect(body).toEqual(compiled);
  });

  it("keeps the habit words the helper left in, and shows their cuts as the video has them", () => {
    expect(compiledBody({ ...compiled, kept: [] })).toEqual(compiled);
    const body = compiledBody({ ...compiled, kept: [[4, "clips"]] });
    expect(body.kept).toEqual([[4, "clips"]]);
    const cut = { level: "medium", cuts: [{ words: [4, 4], why: "tic", off: false }, { words: [6, 7], why: "filler", off: false }, { words: [9, 9], why: "tic", off: true }], chapters: [] };
    const shown = heldCuts(cut, { ...body, kept: [[4, "clips"], [6, "clips"], [9, "clips"]] });
    expect(shown.cuts.map((c) => [c.off, Boolean(c.held)])).toEqual([[true, true], [false, false], [true, false]]);
    expect(heldCuts(cut, compiled)).toBe(cut);
  });

  it("renders the kept pieces of the one recording", () => {
    const video = { path: "takes/demo.mov", applied: { list_id: "a".repeat(16), compiled } };
    expect(renderRequest(video, "takes/demo.edited.mp4")).toEqual({
      edit: {
        fps: 30,
        sources: { a: { path: "takes/demo.mov" } },
        ranges: [{ source: "a", start: 0, end: 4.2 }, { source: "a", start: 5, end: 9 }],
      },
      out: "takes/demo.edited.mp4",
    });
  });

  it("sends where a word's sound ends only to a helper that takes it, and counts a transcript that has any as placed", () => {
    const heard = { text: "Hi.", startMs: 0, endMs: 400, soundEndMs: 310 };
    const plain = { text: "there.", startMs: 400, endMs: 900 };
    const video = { path: "takes/demo.mov", spec: { cuts: [] }, transcript: { captions: [heard, plain] }, applied: { list_id: "a".repeat(16), compiled } };
    // A helper from before the key refuses the whole request for it: it gets the words as they always were.
    expect(cutRequest(video).captions).toEqual([{ text: "Hi.", startMs: 0, endMs: 400 }, plain]);
    expect(renderRequest(video, "o.mp4", { captions: true }).captions).toEqual([{ text: "Hi.", startMs: 0, endMs: 400 }, plain]);
    // One that named the key gets the words as they are stored.
    expect(cutRequest(video, { wordKeys: ["soundEndMs"] })).toEqual({ path: "takes/demo.mov", captions: [heard, plain], spec: { cuts: [] } });
    expect(renderRequest(video, "o.mp4", { captions: true, wordKeys: ["soundEndMs"] }).captions).toEqual([heard, plain]);
    // A key nobody knows yet is never sent, whatever the helper says it takes.
    expect(wordsFor([{ ...plain, later: 1 }], ["soundEndMs"])).toEqual([plain]);
    expect([wordsPlaced(video), wordsPlaced({ transcript: { captions: [plain] } }), wordsPlaced({}), wordsPlaced(null)]).toEqual([true, false, false, false]);
  });

  it("sends the words with a render only where the helper writes captions, and says what became of them", () => {
    const captions = [{ text: "Hi.", startMs: 0, endMs: 400 }];
    const video = { path: "takes/demo.mov", transcript: { captions }, applied: { list_id: "a".repeat(16), compiled } };
    expect(renderRequest(video, "o.mp4", { captions: true }).captions).toBe(captions);
    // An older helper refuses a key it does not know, so by default the request is the one it always was.
    expect(renderRequest(video, "o.mp4")).not.toHaveProperty("captions");
    expect(renderRequest({ ...video, transcript: { captions: [] } }, "o.mp4", { captions: true })).not.toHaveProperty("captions");
    expect(renderRequest({ ...video, transcript: undefined }, "o.mp4", { captions: true })).not.toHaveProperty("captions");
    expect(captionsOf({ out: "o.mp4", captions: { srt: "o.srt", vtt: "o.vtt", cues: 3 } })).toBe("file");
    expect(captionsOf({ out: "o.mp4", captions: { srt: "o.srt", vtt: "o.vtt", cues: 3, style: "band" } })).toBe("burned");
    for (const result of [{ out: "o.mp4" }, { out: "o.mp4", captions: null }, { out: "o.mp4", captions: { cues: 0 } }, undefined]) expect(captionsOf(result)).toBe("off");
    // Where the caption file is, for the record: only one the helper said it wrote.
    expect(captionFileOf({ out: "o.mp4", captions: { srt: "takes/o.srt", vtt: "takes/o.vtt", cues: 3 } })).toBe("takes/o.srt");
    for (const result of [{ out: "o.mp4" }, { captions: { vtt: "o.vtt" } }, { captions: { srt: 3 } }, { captions: { style: "band" } }, undefined]) expect(captionFileOf(result)).toBe(null);
  });

  it("reads a render's caption file only under the video's own name", () => {
    expect(captionFileOn({ out: "takes/demo.edited.mp4", srt: "takes/demo.edited.srt" })).toBe("takes/demo.edited.srt");
    expect(captionFileOn({ out: "demo.mov", srt: "demo.srt" })).toBe("demo.srt");
    expect(captionFileOn({ out: "takes/.hidden", srt: "takes/.hidden.srt" })).toBe("takes/.hidden.srt");
    // Any member writes the record, and it is read on the computer of whoever publishes: no other file.
    for (const srt of ["takes/other.srt", "clients/acme/call.srt", "takes/demo.edited.mp4.srt", "takes/demo.srt", "../demo.edited.srt", "", 7, undefined]) {
      expect(captionFileOn({ out: "takes/demo.edited.mp4", srt })).toBe(null);
    }
    expect(captionFileOn({ srt: "demo.srt" })).toBe(null);
    expect(captionFileOn(null)).toBe(null);
  });

  it("asks for the words on the video where the helper can draw them, unless the applied list has them off", () => {
    const captions = [{ text: "Hi.", startMs: 0, endMs: 400 }];
    const cut = { level: "medium", cuts: [], chapters: [] };
    const video = (more = {}) => ({ path: "takes/demo.mov", transcript: { captions }, applied: { list_id: "a".repeat(16), cut: { ...cut, ...more }, compiled } });
    // Captions start on: a list that says nothing of them has them.
    expect(renderRequest(video(), "o.mp4", { captions: true, draw: true })).toMatchObject({ captions, captionStyle: "band" });
    expect(renderRequest(video({ captions: true }), "o.mp4", { captions: true, draw: true }).captionStyle).toBe("band");
    // Switched off, the caption file is still asked for, and nothing is drawn.
    const off = renderRequest(video({ captions: false }), "o.mp4", { captions: true, draw: true });
    expect(off.captions).toBe(captions);
    expect(off).not.toHaveProperty("captionStyle");
    // A helper that cannot draw is never asked to, and neither is one that was not sent the words.
    expect(renderRequest(video(), "o.mp4", { captions: true })).not.toHaveProperty("captionStyle");
    expect(renderRequest(video(), "o.mp4", { draw: true })).toEqual(renderRequest(video(), "o.mp4"));
    // The list on screen is not the one rendered until it is applied.
    expect(renderRequest({ ...video(), cut: { ...cut, captions: false } }, "o.mp4", { captions: true, draw: true }).captionStyle).toBe("band");
  });

  it("names the applied list's look as the plan's style, and names none for Plain", () => {
    const cut = { level: "medium", cuts: [], chapters: [] };
    const video = (look) => ({ path: "takes/demo.mov", applied: { list_id: "a".repeat(16), cut: { ...cut, ...look }, compiled } });
    expect(renderRequest(video({ look: "sky-card" }), "o.mp4").edit.style).toBe("sky-card");
    // The frame rate stays the cut's own: the helper fits the look to the recording, and the page says only its name.
    expect(renderRequest(video({ look: "sky-card" }), "o.mp4").edit.fps).toBe(30);
    expect(renderRequest(video({ look: "plain" }), "o.mp4").edit).not.toHaveProperty("style");
    expect(renderRequest(video({}), "o.mp4")).toEqual(renderRequest({ path: "takes/demo.mov", applied: { compiled } }, "o.mp4"));
    // The look on screen is not the one rendered until it is applied.
    expect(renderRequest({ ...video({}), cut: { ...cut, look: "sky-card" } }, "o.mp4").edit).not.toHaveProperty("style");
  });

  it("keeps a wait fast and silent from the helper's answer to the render, and says what it comes to", () => {
    const waits = { ...compiled, ranges: [{ start: 0, end: 4.2 }, { start: 4.2, end: 52.2, speed: 12, mute: true }, { start: 52.2, end: 60 }], counts: { filler: 3, wait: 1 } };
    const body = compiledBody(waits);
    expect(body.ranges).toEqual(waits.ranges);
    expect(body.counts.wait).toBe(1);
    const video = { path: "takes/demo.mov", applied: { list_id: "a".repeat(16), compiled: body } };
    expect(renderRequest(video, "out.mp4").edit.ranges[1]).toEqual({ source: "a", start: 4.2, end: 52.2, speed: 12, mute: true });
    expect(waitTotals(body)).toEqual({ count: 1, seconds: 48, plays: 4 });
    // The render's rule for its mark: muted, and at least as fast as the slowest wait.
    expect([isWait(waits.ranges[1]), isWait({ start: 0, end: 9, speed: 2, mute: true }), isWait(waits.ranges[0]), isWait(undefined)]).toEqual([true, false, false, false]);
    // A list compiled before waits, or nothing compiled yet.
    expect(waitTotals(compiled)).toEqual({ count: 0, seconds: 0, plays: 0 });
    expect(waitTotals(null)).toEqual({ count: 0, seconds: 0, plays: 0 });
  });

  it("knows a render or an apply made from an older list", () => {
    const applied = { list_id: "a".repeat(16), compiled };
    expect(appliedIsCurrent({ applied, list_id: "a".repeat(16) })).toBe(true);
    expect(appliedIsCurrent({ applied, list_id: "b".repeat(16) })).toBe(false);
    expect(appliedIsCurrent({ list_id: "b".repeat(16) })).toBe(false);
    expect(renderIsCurrent({ applied, render: { out: "x.mp4", list_id: "a".repeat(16) } })).toBe(true);
    expect(renderIsCurrent({ applied, render: { out: "x.mp4", list_id: "c".repeat(16) } })).toBe(false);
    // A word the file shows was respelled since: it is of no list (#999).
    expect(renderIsCurrent({ applied, render: { out: "x.mp4", list_id: null } })).toBe(false);
    expect(renderIsCurrent({ applied })).toBe(false);
  });
});

describe("what goes out with the file", () => {
  const applied = { list_id: "a".repeat(16), compiled: { chapters: ["0:00 The hook", "1:10 The fix", "4:02 What it did"] } };
  const kit = { titles: ["Why the hook decides the video", "Another title"], description: "What we changed.\n", tags: ["retention", " hooks ", ""] };

  it("is the kit's first title, the description with the chapters under it, and the tags", () => {
    expect(publishCard({ title: "ep 5", kit, applied })).toEqual({
      title: "Why the hook decides the video",
      description: "What we changed.\n\n0:00 The hook\n1:10 The fix\n4:02 What it did",
      tags: ["retention", "hooks"],
    });
  });

  it("goes out under the video's own name until a kit is written", () => {
    expect(publishCard({ title: "  Episode five  ", applied: { compiled: {} } })).toEqual({ title: "Episode five", description: "", tags: [] });
    expect(publishCard(null).title).toBe("");
  });

  it("is cut to what a platform takes, so a long upload is not refused for one character", () => {
    const long = publishCard({ kit: { titles: ["t".repeat(140)], description: "d".repeat(6000), tags: Array.from({ length: 40 }, (_, i) => `tag ${i} ${"x".repeat(120)}`) } });
    expect(long.title).toHaveLength(100);
    expect(long.description).toHaveLength(5000);
    expect(long.tags).toHaveLength(30);
    expect(long.tags.every((tag) => tag.length <= 100)).toBe(true);
  });

  it("knows a render too long for an account before the file is sent", () => {
    const video = { render: { seconds: 601 } };
    expect(destinationProblem(video, { max_seconds: 600 })).toBe("too_long");
    expect(destinationProblem(video, { max_seconds: 43200 })).toBeNull();
    expect(destinationProblem(video, {})).toBeNull();
  });

  it("a publish on record is current only for the file that is current", () => {
    const render = { out: "x.mp4", list_id: applied.list_id };
    expect(publishIsCurrent({ applied, render, publish: { list_id: applied.list_id } })).toBe(true);
    expect(publishIsCurrent({ applied, render, publish: { list_id: "b".repeat(16) } })).toBe(false);
    expect(publishIsCurrent({ applied, render: { out: "x.mp4", list_id: "c".repeat(16) }, publish: { list_id: "c".repeat(16) } })).toBe(false);
    expect(publishIsCurrent({ applied, render })).toBe(false);
  });
});

describe("the frames a thumbnail can be", () => {
  it("start with the frame the video's picture shows, then spread across it", () => {
    expect(stillMoments(540.2)).toEqual([10, 54, 162.1, 270.1, 378.1, 486.2]);
  });

  it("are never two a second apart, however short the video", () => {
    expect(stillMoments(20)).toEqual([4, 2, 6, 10, 14, 18]);
    expect(stillMoments(3)).toEqual([0.6, 2.1]);
    expect(stillMoments(0)).toEqual([0]);
  });

  it("are offered only where a frame is as wide as YouTube's smallest thumbnail", () => {
    expect(thumbnailFits({ probe: { width: 1920, height: 1080 } })).toBe(true);
    expect(thumbnailFits({ probe: { width: 1080, height: 1080 } })).toBe(true);
    expect(thumbnailFits({ probe: { width: 1080, height: 1920 } })).toBe(false);
    expect(thumbnailFits({ probe: {} })).toBe(true);
  });

  it("go out as the JPEG alone, and a picture that is not one goes out as nothing", () => {
    expect(thumbnailBody("data:image/jpeg;base64,/9j/AA==")).toBe("/9j/AA==");
    expect(thumbnailBody("data:image/svg+xml,%3Csvg%3E")).toBeNull();
    expect(thumbnailBody(undefined)).toBeNull();
  });
});

describe("the take that landed since the person last looked", () => {
  const shelf = [
    { path: "old.mov", modified: 900 },
    { path: "phone/IMG_0042.MOV", modified: 3000 },
    { path: "screen.mp4", modified: 2000 },
  ];

  it("is the newest written after then, whatever made it", () => {
    expect(newTake(shelf, 1000)?.path).toBe("phone/IMG_0042.MOV");
    expect(newTake(shelf, 3000)).toBeNull();
  });

  it("is never guessed: no time to go by, or no dates from the shell", () => {
    expect(newTake(shelf, undefined)).toBeNull();
    expect(newTake([{ path: "a.mov" }], 0)).toBeNull();
    expect(newTake(null, 0)).toBeNull();
  });
});

describe("recordedAt", () => {
  const at = (...args) => new Date(...args).getTime();

  it("reads the name Duct's recorder and the one in macOS give a file", () => {
    expect(recordedAt("2026-12-09 at 23.18.57").getTime()).toBe(at(2026, 11, 9, 23, 18, 57));
    expect(recordedAt("Screen Recording 2026-12-08 at 14.02.11").getTime()).toBe(at(2026, 11, 8, 14, 2, 11));
    // macOS puts a narrow space before the half of the day.
    expect(recordedAt("Screen Recording 2026-12-08 at 2.02.11\u202fPM").getTime()).toBe(at(2026, 11, 8, 14, 2, 11));
    expect(recordedAt("Screen Recording 2026-12-08 at 12.02.11\u202fAM").getTime()).toBe(at(2026, 11, 8, 0, 2, 11));
  });

  it("reads it from the file's own path, as a title is made", () => {
    expect(recordedAt(titleFromPath("takes/2026-12-09 at 23.18.57.mp4")).getTime()).toBe(at(2026, 11, 9, 23, 18, 57));
  });

  it("leaves a name somebody chose, and a date that does not exist, alone", () => {
    for (const title of ["Tax pot walkthrough", "Launch 2026-12-09 at 23.18.57", "2026-02-31 at 10.00.00", "2026-12-09 at 25.00.00", "", null]) {
      expect(recordedAt(title)).toBe(null);
    }
  });
});

describe("a word spelled right", () => {
  const said = ["Open", "\u201CTact,", "then", "tact.", "Tactful", "It\u2019s"].map((text) => ({ text, startMs: 0, endMs: 1 }));

  it("keeps the punctuation where it was, in one place or all of them", () => {
    expect(splitWord("\u201CTact,")).toEqual(["\u201C", "Tact", ","]);
    expect(splitWord("It\u2019s")).toEqual(["", "It\u2019s", ""]);
    expect(splitWord("\u2026")).toEqual(["\u2026", "", ""]);
    expect(sameWords(said, 1)).toEqual([1, 3]);
    expect(wordFixes(said, 1, " Duct ", false)).toEqual([{ at: 1, text: "\u201CDuct," }]);
    expect(wordFixes(said, 1, "Duct", true)).toEqual([{ at: 1, text: "\u201CDuct," }, { at: 3, text: "Duct." }]);
  });

  it("changes nothing for an empty spelling or the same one", () => {
    expect(wordFixes(said, 1, "  ", true)).toEqual([]);
    expect(wordFixes(said, 0, "Open", false)).toEqual([]);
  });

  it("shows chapters only where YouTube would", () => {
    const cut = { chapters: [{ word: 0, title: "One" }] };
    expect(chaptersOf({ probe: { seconds: 11 }, cut })).toEqual([]);
    expect(chaptersOf({ probe: { seconds: 70 }, cut })).toHaveLength(1);
  });
});

describe("what it will cost", () => {
  const speech = { usd_per_minute: { transcribe: 0.0015, cuts: 0.01 } };

  it("is both steps for a new recording, and the cut list alone once it is transcribed", () => {
    expect(expectedCost(speech, 600)).toBeCloseTo(0.115);
    expect(expectedCost(speech, 600, { transcribed: true })).toBeCloseTo(0.1);
  });

  it("is nothing at all when any part is not known: half a price is a wrong one", () => {
    expect(expectedCost({ usd_per_minute: { transcribe: null, cuts: 0.01 } }, 600)).toBe(null);
    expect(expectedCost({ usd_per_minute: { transcribe: null, cuts: 0.01 } }, 600, { transcribed: true })).toBeCloseTo(0.1);
    expect(expectedCost(speech, undefined)).toBe(null);
    // A backend from before prices, and no answer yet.
    expect(expectedCost({ provider: "xai" }, 600)).toBe(null);
    expect(expectedCost(null, 600)).toBe(null);
  });
});
