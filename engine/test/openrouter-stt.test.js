import { expect, test } from "bun:test";
import { ownedWords, planChunks } from "../transcribe/openrouter-stt.mjs";

test("chunks cover the whole file and overlap their neighbours", () => {
  const chunks = planChunks(700, 300, 1.5);
  expect(chunks.map((c) => [c.ownStart, c.ownEnd, c.last])).toEqual([
    [0, 300, false],
    [300, 600, false],
    [600, 700, true],
  ]);
  expect(chunks[0]).toMatchObject({ start: 0, duration: 301.5 });
  expect(chunks[1]).toMatchObject({ start: 298.5, duration: 303 });
  expect(chunks[2]).toMatchObject({ start: 598.5, duration: 101.5 });
});

test("a word split across a boundary is kept exactly once, from the chunk that heard it whole", () => {
  const [first, second] = planChunks(600, 300, 1.5);
  // "boundary" is spoken 299.8–300.4 s. Both chunks hear it, but its midpoint (300.1) is in chunk 2.
  const fromFirst = ownedWords(first, [
    { word: "before", start: 298.0, end: 298.5 },
    { word: "boundary", start: 299.8, end: 300.4 },
  ]);
  const fromSecond = ownedWords(second, [
    { word: "boundary", start: 1.3, end: 1.9 }, // 299.8–300.4 absolute
    { word: "after", start: 2.5, end: 3.0 },
  ]);
  expect([...fromFirst, ...fromSecond].map((w) => w.word)).toEqual(["before", "boundary", "after"]);
  expect(fromSecond[0]).toMatchObject({ start: 299.8, end: 300.4 });
});

test("the last chunk keeps words that end exactly at the end of the file", () => {
  const chunks = planChunks(10, 300, 1.5);
  expect(ownedWords(chunks[0], [{ word: "end", start: 9.9, end: 10.1 }]).map((w) => w.word)).toEqual(["end"]);
});
