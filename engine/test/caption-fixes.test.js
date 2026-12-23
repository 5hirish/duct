import { expect, test } from "bun:test";
import { CHANNEL_FIXES, applyCaptionFixes, captionFixes } from "../lib/caption-fixes.mjs";

const channel = captionFixes({}, CHANNEL_FIXES);

const w = (...texts) => texts.map((text, i) => ({ text, startMs: i * 100, endMs: i * 100 + 80, timestampMs: i * 100 + 80 }));
const texts = (words) => words.map((x) => x.text);

test("the channel's fixes correct its known ASR errors, ignoring case and punctuation", () => {
  const out = applyCaptionFixes(w("stick", "with", "the", "Asian", "mode,", "right?"), channel);
  expect(texts(out)).toEqual(["stick", "with", "the", "Agent mode,", "right?"]);
  expect(texts(applyCaptionFixes(w("just", "ask", "Chat", "GBD."), channel)).slice(2)).toEqual(["ChatGPT."]);
  expect(texts(applyCaptionFixes(w("Cloud", "Code", "does"), channel))).toEqual(["Claude Code", "does"]);
  expect(texts(applyCaptionFixes(w("on", "github"), channel))).toEqual(["on", "GitHub"]);
});

test("nobody else's captions get the channel's fixes unless they are asked for", () => {
  const input = w("Cloud", "Code", "on", "github");
  expect(applyCaptionFixes(input)).toEqual(input);
  expect(applyCaptionFixes(input, captionFixes())).toEqual(input);
});

test("a merged word spans the matched words' time and keeps the first word's other fields", () => {
  const [, merged] = applyCaptionFixes(w("a", "USB", "C", "port"), channel);
  expect(merged).toEqual({ text: "USB-C", startMs: 100, endMs: 280, timestampMs: 280 });
});

test("unmatched words pass through untouched, so plain 'cloud' stays", () => {
  const input = w("the", "cloud", "is", "fine");
  expect(applyCaptionFixes(input)).toEqual(input);
});

test("per-cut overrides add context fixes and win over the defaults", () => {
  const fixes = captionFixes({ "cursor cloud": "Cursor, Claude", "cloud code": "cloud-code" }, CHANNEL_FIXES);
  expect(texts(applyCaptionFixes(w("like", "cursor", "cloud."), fixes))).toEqual(["like", "Cursor, Claude."]);
  expect(texts(applyCaptionFixes(w("cloud", "code"), fixes))).toEqual(["cloud-code"]);
});

test("a fix that ends in punctuation keeps its own instead of the word's", () => {
  const fixes = captionFixes({ "don't commit": "don't come at me." });
  expect(texts(applyCaptionFixes(w("Don't", "commit!"), fixes))).toEqual(["don't come at me."]);
});
