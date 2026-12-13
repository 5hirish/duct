import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { guardInputs } from "../lib/ffmpeg.mjs";
import { PlanError, cleanRelative, existingFile, guardEdit, guardOutput, workDir } from "../lib/guard.mjs";

// The guard reads names and the disk, never a file's contents, so empty files are enough here.
let root;
let outside;
beforeAll(() => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "guard-root-")));
  outside = realpathSync(mkdtempSync(path.join(tmpdir(), "guard-out-")));
  mkdirSync(path.join(root, "raw"));
  for (const f of ["raw/screen.mp4", "raw/cam.mov", "raw/bed.mp3", "raw/bg.png", "raw/words.json", "notes.txt"]) writeFileSync(path.join(root, f), "");
  writeFileSync(path.join(outside, "secret.mp4"), "");
  symlinkSync(path.join(outside, "secret.mp4"), path.join(root, "raw", "link.mp4"));
  symlinkSync(outside, path.join(root, "elsewhere"));
  symlinkSync(path.join(root, "notes.txt"), path.join(root, "raw", "notes.mp4"));
});
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(outside, { recursive: true, force: true });
});

const base = () => ({ sources: { a: { path: "raw/screen.mp4" } }, ranges: [{ source: "a", start: 0, end: 2 }] });
const refusal = (edit) => {
  try {
    guardEdit(edit, { root });
  } catch (err) {
    if (err instanceof PlanError) return { code: err.code, where: err.where };
    throw err;
  }
  return null;
};

test("a plain plan comes back with absolute paths and nothing it did not say", () => {
  const edit = guardEdit(
    {
      ...base(),
      fps: "30000/1001",
      canvas: [1920, 1080],
      sources: { a: { path: "raw/screen.mp4", crop: [1920, 1080, 0, 0], transcript: "raw/words.json", camera: { path: "raw/cam.mov", offset: 0.2 } } },
      camera: { mirror: true, states: { talk: { rect: [1500, 700, 300, 300], shape: "circle", border: { width: 6, color: "#FFBA08" } } } },
      background: { image: "raw/bg.png" },
      zooms: [{ at: { source: "a", t: 1 }, dur: 2, rect: [100, 100, 960, 540], path: [[0, 500, 300]] }],
      audio: [{ file: "raw/bed.mp3", at: { sec: 0 }, gainDb: -18, role: "music", duck: true }],
      layout: [{ at: { sec: 1 }, camera: "talk", ease: 0.5 }],
    },
    { root },
  );
  expect(edit.sources.a.path).toBe(path.join(root, "raw", "screen.mp4"));
  expect(edit.sources.a.camera).toEqual({ path: path.join(root, "raw", "cam.mov"), offset: 0.2 });
  expect(edit.sources.a.transcript).toBe(path.join(root, "raw", "words.json"));
  expect(edit.background).toEqual({ image: path.join(root, "raw", "bg.png") });
  expect(edit.audio[0].file).toBe(path.join(root, "raw", "bed.mp3"));
  expect(edit.fps).toBe("30000/1001");
  expect(Object.keys(edit).sort()).toEqual(["audio", "background", "camera", "canvas", "fps", "layout", "ranges", "sources", "zooms"]);
});

test("free ffmpeg text, a matte and background removal are refused by name", () => {
  expect(refusal({ ...base(), voiceFilters: "highpass=f=80" })).toEqual({ code: "refused", where: "edit.voiceFilters" });
  expect(refusal({ ...base(), camera: { filter: "eq=gamma=1.1", states: { t: {} } } })).toEqual({ code: "refused", where: "edit.camera.filter" });
  // The engine's "command" matte backend runs its text in a shell. No matte setting gets through at all.
  expect(refusal({ ...base(), camera: { matte: { backend: "command", command: "open -a Calculator" }, states: { t: {} } } })).toEqual({ code: "refused", where: "edit.camera.matte" });
  expect(refusal({ ...base(), camera: { states: { cut: { removeBg: true } } } })).toEqual({ code: "refused", where: "edit.camera.states.cut.removeBg" });
});

test("a key the helper does not know is refused, wherever it sits", () => {
  expect(refusal({ ...base(), shell: "rm -rf ~" })).toEqual({ code: "bad_plan", where: "edit.shell" });
  expect(refusal({ ...base(), sources: { a: { path: "raw/screen.mp4", format: "concat" } } })?.where).toBe("edit.sources.a.format");
  expect(refusal({ ...base(), ranges: [{ source: "a", start: 0, end: 1, filter: "x" }] })?.where).toBe("edit.ranges[0].filter");
  expect(refusal({ ...base(), background: { video: "raw/screen.mp4", from: "raw/bg.png" } })?.where).toBe("edit.background.from");
});

test("a string where a number goes is refused: the renderer writes numbers straight into filter graphs", () => {
  const audio = (extra) => ({ ...base(), audio: [{ file: "raw/bed.mp3", at: { sec: 0 }, ...extra }] });
  expect(refusal(audio({ gainDb: "0dB,amovie=/etc/passwd" }))?.where).toBe("edit.audio[0].gainDb");
  expect(refusal({ ...base(), ranges: [{ source: "a", start: 0, end: 1, speed: "2,movie=x" }] })?.where).toBe("edit.ranges[0].speed");
  expect(refusal({ ...base(), loudness: { i: "-14:print_format=json" } })?.where).toBe("edit.loudness.i");
  expect(refusal({ ...base(), sources: { a: { path: "raw/screen.mp4", audioStream: "0 -i /etc/passwd" } } })?.where).toBe("edit.sources.a.audioStream");
  expect(refusal({ ...base(), canvas: [1920, Number.NaN] })?.where).toBe("edit.canvas[1]");
  expect(refusal({ ...base(), fps: "30;movie=x" })?.where).toBe("edit.fps");
  expect(refusal({ ...base(), background: { color: "red:s=1x1[x];movie=/etc/passwd" } })?.where).toBe("edit.background.color");
  expect(refusal({ ...base(), camera: { states: { t: { border: { width: 4, color: "#FFF" } } } } })?.where).toBe("edit.camera.states.t.border.color");
});

test("ids are short plain words, because a source id becomes part of a file name", () => {
  expect(refusal({ sources: { "../../x": { path: "raw/screen.mp4" } }, ranges: [{ source: "../../x", start: 0, end: 1 }] })?.where).toBe("edit.sources.../../x");
  expect(refusal({ ...base(), ranges: [{ source: "b", start: 0, end: 1 }] })?.where).toBe("edit.ranges[0].source");
  expect(refusal({ ...base(), layout: [{ at: { sec: 0 }, camera: "constructor" }] })?.where).toBe("edit.layout[0].camera");
  expect(refusal({ ...base(), screen: { states: JSON.parse('{"__proto__":{}}') } })?.where).toBe("edit.screen.states.__proto__");
  expect(refusal({ ...base(), zooms: [{ at: { source: "a", t: 1 }, dur: 1, rect: [0, 0, 100, 100], only: "zz" }] })?.where).toBe("edit.zooms[0].only");
});

test("a path cannot be spelled out of the folder", () => {
  for (const bad of ["../x.mp4", "raw/../../x.mp4", "/etc/passwd.mp4", "raw\\screen.mp4", "C:/x.mp4", "raw/a\0.mp4", "", "."]) {
    expect(() => cleanRelative(bad)).toThrow(PlanError);
  }
  expect(cleanRelative("raw//./screen.mp4")).toEqual(["raw", "screen.mp4"]);
  expect(refusal({ ...base(), sources: { a: { path: "../secret.mp4" } } })).toEqual({ code: "outside_folder", where: "edit.sources.a.path" });
});

test("a path is resolved on the disk: a link out of the folder is refused, and so is a link to the wrong kind of file", () => {
  expect(() => existingFile(root, "raw/link.mp4", "p", [".mp4"])).toThrow(/inside the attached folder/);
  expect(() => existingFile(root, "elsewhere/secret.mp4", "p", [".mp4"])).toThrow(/inside the attached folder/);
  expect(() => existingFile(root, "raw/notes.mp4", "p", [".mp4"])).toThrow(/must be one of/);
  expect(() => existingFile(root, "raw/missing.mp4", "p", [".mp4"])).toThrow(/no file/);
  expect(() => existingFile(root, "raw", "p", [".mp4"])).toThrow(PlanError);
  expect(() => existingFile(root, "notes.txt", "p", [".mp4"])).toThrow(/must be one of/);
  expect(existingFile(root, "raw/screen.mp4", "p", [".mp4"])).toBe(path.join(root, "raw", "screen.mp4"));
});

test("an output is a new video file inside the folder, and never replaces one", () => {
  expect(guardOutput(root, "renders/final.mp4")).toBe(path.join(root, "renders", "final.mp4"));
  expect(() => guardOutput(root, "raw/screen.mp4")).toThrow(/never replaces/);
  expect(() => guardOutput(root, "raw/link.mp4")).toThrow(/never replaces/);
  expect(() => guardOutput(root, "elsewhere/final.mp4")).toThrow(/inside the attached folder/);
  expect(() => guardOutput(root, "../final.mp4")).toThrow(PlanError);
  expect(() => guardOutput(root, "renders/final.sh")).toThrow(/must be one of/);
  expect(() => guardOutput(root, "notes.txt/final.mp4")).toThrow(/is a file/);
});

test("the working folder is inside the attached one, and a .duct that points away is refused", () => {
  expect(workDir(root, "render", "abc123")).toBe(path.join(root, ".duct", "render", "abc123"));
  expect(() => workDir(root, "..")).toThrow(PlanError);
  const other = realpathSync(mkdtempSync(path.join(tmpdir(), "guard-root2-")));
  symlinkSync(outside, path.join(other, ".duct"));
  expect(() => workDir(other, "render")).toThrow(/points outside/);
  rmSync(other, { recursive: true, force: true });
});

test("the allowlists go before every input the plan could name, and leave the engine's own alone", () => {
  const guarded = (args) => guardInputs(args, true).join(" ");
  const W = "-protocol_whitelist file -format_whitelist";
  expect(guarded(["-ss", "1", "-i", "a.mp4", "-c", "copy", "o.mp4"])).toStartWith(`-ss 1 ${W} mov,`);
  expect(guarded(["-f", "lavfi", "-i", "color=c=black", "-i", "a.mp4"])).toMatch(new RegExp(`^-f lavfi -i color=c=black ${W} mov,\\S+ -i a.mp4$`));
  expect(guarded(["-f", "concat", "-safe", "0", "-i", "list.txt", "-i", "m.wav"])).toMatch(new RegExp(`${W} concat,mov,\\S+ -i list.txt ${W} mov,\\S+ -i m.wav$`));
  expect(guardInputs(["-i", "a.mp4"], false)).toEqual(["-i", "a.mp4"]);
});
