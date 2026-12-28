import { expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { LOOKS, lookFor } from "../lib/look.mjs";
import { applyStyle, BUILT_IN, deepMerge, loadStyle, lookFiles, withAssets } from "../lib/style.mjs";
import { ASSETS } from "../styles/assets.gen.mjs";

const STYLES_DIR = path.join(import.meta.dir, "..", "styles");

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

test("every style file is built in, so a compiled engine has it", () => {
  const files = readdirSync(STYLES_DIR).filter((f) => f.endsWith(".json")).map((f) => f.replace(/\.json$/, ""));
  expect(Object.keys(BUILT_IN).sort()).toEqual(files.sort());
  // A caller gets its own copy: changing it must not change the style for the next render.
  loadStyle("plain").fps = 1;
  expect(loadStyle("plain").fps).toBe(60);
});

test("every picture and font the helper draws with is inside the program, the same bytes as its file", () => {
  // A compiled helper has no styles/assets folder beside it, so it carries the pictures as a module.
  const dir = path.join(STYLES_DIR, "assets");
  const files = readdirSync(dir).filter((f) => /\.(jpe?g|png|ttf)$/i.test(f)).sort();
  const same = Object.keys(ASSETS).sort().join() === files.join() && files.every((f) => readFileSync(path.join(dir, f)).toString("base64") === ASSETS[f]);
  if (!same) throw new Error("styles/assets.gen.mjs is not what styles/assets/ holds: run `npm --prefix engine run assets` and commit the result");
  for (const id of LOOKS) expect(ASSETS[lookFor(id, { width: 1920, height: 1080 }).still]).toBeDefined();
});

test("a style's library files are pointed into the asset folder, and nothing else moves", () => {
  const s = withAssets(loadStyle("sky-card"), "/opt/duct/assets");
  expect(s.background.video).toBe(path.join("/opt/duct/assets", "backgrounds", "sky-drift.mp4"));
  expect(s.sfx.join.file).toBe(path.join("/opt/duct/assets", "sfx", "whoosh.wav"));
  expect(s.music.playlist[0].file).toBe(path.join("/opt/duct/assets", "music", "holizna-windows-down.mp3"));
  expect(s.camera).toEqual(loadStyle("sky-card").camera);
  expect(lookFiles(loadStyle("sky-card"))).toEqual(["public/library/backgrounds/sky.jpg"]);
  expect(lookFiles(loadStyle("plain"))).toEqual([]);
});

test("every style defines the roles formats use", () => {
  for (const name of Object.keys(BUILT_IN)) {
    const s = loadStyle(name);
    expect(s.name).toBe(name);
    for (const role of ["hero", "talk", "gag"]) expect(s.camera.states[role]).toBeDefined();
    expect(s.screen.states.main).toBeDefined();
    expect(s.camera.states[s.camera.initial]).toBeDefined();
  }
  expect(() => loadStyle("no-such-style")).toThrow(/Unknown style/);
});
