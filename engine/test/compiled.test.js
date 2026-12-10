import { afterAll, beforeAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { countFrames, hasFfmpeg, run } from "../lib/ffmpeg.mjs";
import { PROTOCOL } from "../helper.mjs";

// The helper ships as one compiled file, and a compiled file is not the source tree: there is no
// styles folder beside it and no lib/ to read from. The first attempt to compile the engine rendered
// fine until a style was named. So the thing that ships is built here and made to do a styled render.
const ffmpeg = hasFfmpeg();
let dir;
let bin;
let root;

function helper(args, request = "") {
  const res = spawnSync(bin, args, { input: request, encoding: "utf8" });
  const events = res.stdout.trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
  return { status: res.status, events, last: events.at(-1) };
}

beforeAll(() => {
  dir = realpathSync(mkdtempSync(path.join(tmpdir(), "helper-bin-")));
  bin = path.join(dir, process.platform === "win32" ? "duct-engine.exe" : "duct-engine");
  const build = spawnSync(process.execPath, ["build", "--compile", path.join(import.meta.dir, "..", "helper.mjs"), "--outfile", bin], { encoding: "utf8" });
  if (build.status !== 0) throw new Error(`bun build --compile failed: ${build.stderr}`);
  root = path.join(dir, "folder");
  mkdirSync(path.join(root, "raw"), { recursive: true });
  if (ffmpeg) run(["-f", "lavfi", "-i", "testsrc2=d=2:s=640x360:r=30", "-f", "lavfi", "-i", "sine=f=440:d=2", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", path.join(root, "raw", "screen.mp4")]);
}, 120_000);
afterAll(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

test("the compiled helper answers with one JSON object per line", () => {
  const { status, events } = helper(["version"]);
  expect(status).toBe(0);
  expect(events).toHaveLength(1);
  expect(events[0].result.protocol).toBe(PROTOCOL);
});

test.skipIf(!ffmpeg)("the compiled helper renders with a built-in style and refuses what the source refuses", () => {
  const edit = { style: "plain", fps: 30, canvas: [640, 360], sources: { a: { path: "raw/screen.mp4" } }, ranges: [{ source: "a", start: 0, end: 1 }] };
  const ok = helper(["render", "--root", root], JSON.stringify({ edit, out: "final.mp4", encoder: "draft" }));
  expect(ok.last).toMatchObject({ event: "done", result: { out: "final.mp4" } });
  expect(ok.status).toBe(0);
  expect(countFrames(path.join(root, "final.mp4"))).toBe(30);
  expect(ok.events.some((e) => e.event === "progress" && e.stage === "video" && e.done === 30)).toBe(true);

  const no = helper(["render", "--root", root], JSON.stringify({ edit: { ...edit, voiceFilters: "anull" }, out: "no.mp4" }));
  expect(no.status).toBe(1);
  expect(no.last).toMatchObject({ event: "error", code: "refused", where: "edit.voiceFilters" });
}, 120_000);
