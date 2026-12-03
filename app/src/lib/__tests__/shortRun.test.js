import { describe, expect, it } from "vitest";
import { madeByModel, stageOf, stageUnder, validate } from "../artifactFormat";
import { canCarryWords, shortRun, wordsOf } from "../shortRun";
import { ARTIFACTS } from "../../artifacts/index.gen";

const SHORT = ARTIFACTS["duct/artifacts/captioned-short"];
const TAKE = { asset_id: "t1", url: "https://media.duct.test/p1/video/t1.mp4", mime_type: "video/mp4", duration_seconds: 8, model: "veo-3" };
const POST = { hook_text: "  Your product photos\\nare costing you sales ", save_cta: "Save this for your next shoot" };

describe("a video post as a run of the captioned-short template", () => {
  it("puts the post's hook over the first seconds and its save line over the last", () => {
    const run = shortRun(wordsOf(POST), TAKE);
    expect(validate(SHORT.schema, run)).toEqual([]);
    expect(stageOf(SHORT.manifest, run).length).toBe(8);
    expect(run.hook).toEqual({ text: "Your product photos\nare costing you sales", until: 3 });
    expect(run.captions).toEqual([{ text: "Save this for your next shoot", from: 5.5, to: 8 }]);
    expect(stageUnder(SHORT.manifest, run)).toEqual([{ from: 0, to: 8, uri: TAKE.url, mimeType: "video/mp4" }]);
    // A clip a model made says so in the run.
    expect(madeByModel(run)).toBe(true);
    expect(madeByModel(shortRun(wordsOf(POST), { ...TAKE, model: "" }))).toBe(false);
  });

  it("gives a short clip its hook whole, and its closing line only where there is room", () => {
    const two = shortRun(wordsOf(POST), { ...TAKE, duration_seconds: 2 });
    expect(two.hook.until).toBe(2);
    expect(two.captions).toBeUndefined();
    const four = shortRun(wordsOf(POST), { ...TAKE, duration_seconds: 4 });
    expect(four.captions).toEqual([{ text: POST.save_cta, from: 3, to: 4 }]);
    expect(validate(SHORT.schema, two)).toEqual([]);
    // A closing line alone starts where it would with a hook before it.
    expect(shortRun({ hook: "", close: "Save this" }, TAKE).captions[0].from).toBe(5.5);
  });

  it("keeps the longest words inside the template's contract", () => {
    const run = shortRun(wordsOf({ hook_text: "h".repeat(900), save_cta: "s".repeat(900) }), TAKE);
    expect(validate(SHORT.schema, run)).toEqual([]);
  });

  it("draws nothing without a take of a known length, or without words", () => {
    expect(shortRun(wordsOf(POST), null)).toBeNull();
    expect(shortRun(wordsOf(POST), { ...TAKE, duration_seconds: null })).toBeNull();
    expect(shortRun(wordsOf({}), TAKE)).toBeNull();
    expect(canCarryWords(wordsOf(POST), TAKE)).toBe(true);
    expect(canCarryWords(wordsOf({}), TAKE)).toBe(false);
    // A take that already has its words on it is not given them twice.
    expect(canCarryWords(wordsOf(POST), { ...TAKE, words_on_screen: true })).toBe(false);
    expect(canCarryWords(wordsOf(POST), { ...TAKE, duration_seconds: 0 })).toBe(false);
  });
});
