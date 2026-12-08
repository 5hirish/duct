import { expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { applyStyle, deepMerge, loadStyle, STYLES_DIR } from "../lib/style.mjs";

const style = {
  name: "test",
  fps: 60,
  canvas: [2560, 1440],
  camera: { mirror: true, states: { hero: { rect: [0, 0, 900, 900] }, talk: { rect: [1960, 836, 560, 560] } }, initial: "hero" },
  loudness: { i: -14, tp: -1.5 },
  music: { playlist: [{ file: "bed.mp3", dur: 100 }] },
};

test("deepMerge merges objects key by key and replaces arrays", () => {
  expect(deepMerge({ a: { b: 1, c: 2 }, d: [1, 2] }, { a: { c: 3 }, d: [9] })).toEqual({ a: { b: 1, c: 3 }, d: [9] });
  expect(deepMerge({ a: 1 }, { a: undefined })).toEqual({ a: 1 });
});

test("a named style lays its look under the edit, and the edit wins", () => {
  const out = applyStyle({ style, fps: 30, camera: { states: { talk: { rect: [10, 10, 100, 100] } } }, ranges: [] });
  expect(out.fps).toBe(30);
  expect(out.canvas).toEqual([2560, 1440]);
  expect(out.camera.mirror).toBe(true);
  expect(out.camera.states.hero.rect).toEqual([0, 0, 900, 900]);
  expect(out.camera.states.talk.rect).toEqual([10, 10, 100, 100]);
  expect(out.music).toBeUndefined(); // kit keys are the format's, not the renderer's
  expect(out.style).toBe("test");
});

test("a swapped style replaces the edit's own look", () => {
  const out = applyStyle({ fps: 30, ranges: [] }, style);
  expect(out.fps).toBe(60);
  expect(applyStyle({ fps: 30 })).toEqual({ fps: 30 }); // no style, no change
});

test("every style defines the roles formats use", () => {
  for (const f of readdirSync(STYLES_DIR).filter((f) => f.endsWith(".json"))) {
    const s = loadStyle(f.replace(/\.json$/, ""));
    expect(s.name).toBe(f.replace(/\.json$/, ""));
    for (const role of ["hero", "talk", "gag"]) expect(s.camera.states[role]).toBeDefined();
    expect(s.screen.states.main).toBeDefined();
    expect(s.camera.states[s.camera.initial]).toBeDefined();
  }
  expect(() => loadStyle("no-such-style")).toThrow(/Unknown style/);
});
