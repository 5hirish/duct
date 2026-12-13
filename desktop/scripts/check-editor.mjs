#!/usr/bin/env node
// Prove that the editor inside a finished app works: run the three programs
// from where the installer put them and render a video with them.
//
//   node desktop/scripts/check-editor.mjs <folder-with-duct-engine>
//
// Each packager changes the files it packs (signing, joining two chips'
// halves, rewriting library paths), and a program it broke still looks fine
// from outside. So this looks at the packed copy, with an empty environment:
// nothing installed on the build machine can stand in for a missing part.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const dir = resolve(process.argv[2] ?? ".");
const exe = process.platform === "win32" ? ".exe" : "";
const program = (name) => join(dir, `${name}${exe}`);
const ENGINE = program("duct-engine");
const FFMPEG = program("duct-ffmpeg");
const FFPROBE = program("duct-ffprobe");

function fail(message) {
  console.error(`editor check: ${message}`);
  process.exit(1);
}

// What the shell gives the helper (`command` in src/editor/helper.rs), without the PATH.
const env = { FFMPEG_BIN: FFMPEG, FFPROBE_BIN: FFPROBE };
for (const key of ["HOME", "TMPDIR", "TEMP", "TMP", "SystemRoot", "USERPROFILE"]) if (process.env[key]) env[key] = process.env[key];

function start(file, args, input) {
  const res = spawnSync(file, args, { env, input, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (res.error) fail(`${file} did not start: ${res.error.message}`);
  return res;
}

/** The helper's last line, which is the job's answer. */
function job(args, request = "") {
  const res = start(ENGINE, args, request && JSON.stringify(request));
  const last = (res.stdout || "").trim().split("\n").at(-1);
  let event;
  try {
    event = JSON.parse(last);
  } catch {
    fail(`duct-engine ${args[0]} answered ${JSON.stringify(last)} (exit ${res.status}, ${res.signal ?? "no signal"}): ${res.stderr}`);
  }
  if (event.event !== "done") fail(`duct-engine ${args[0]} failed: ${last}`);
  return event.result;
}

for (const name of ["duct-engine", "duct-ffmpeg", "duct-ffprobe"]) console.log(`${name}  ${Math.round(statSync(program(name)).size / 1024 ** 2)} MB`);

// A library from the build machine is a program that does not start on anyone else's.
const system = {
  darwin: { list: ["otool", "-L"], ours: /^\s+(?!\/usr\/lib\/|\/System\/Library\/)(\S+) \(/gm },
  linux: { list: ["ldd"], ours: /^\s+(?!statically linked|linux-vdso|\/lib|(?:lib(?:c|m|mvec|z|dl|pthread|rt)\.so))(\S+)/gm },
}[process.platform];
if (system) {
  const [tool, ...args] = system.list;
  for (const file of [FFMPEG, FFPROBE]) {
    const listed = spawnSync(tool, [...args, file], { encoding: "utf8" });
    if (listed.status !== 0) fail(`${tool} could not read ${file}: ${listed.stderr}`);
    // otool heads each half of a universal program with the file's own path, unindented.
    const foreign = [...listed.stdout.matchAll(system.ours)].map((m) => m[1]);
    if (foreign.length) fail(`${file} needs ${foreign.join(", ")}, which is not on every computer`);
  }
}

const info = job(["version"]);
if (!info.ffmpeg) fail("duct-engine could not start its ffmpeg");

const root = realpathSync(mkdtempSync(join(tmpdir(), "duct-editor-")));
try {
  mkdirSync(join(root, "raw"));
  const clip = start(FFMPEG, [
    "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=d=4:s=640x360:r=30", "-f", "lavfi", "-i", "sine=f=440:d=4",
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", join(root, "raw", "take.mp4"),
  ]);
  if (clip.status !== 0) fail(`duct-ffmpeg could not make a test clip (exit ${clip.status}, ${clip.signal ?? "no signal"}): ${clip.stderr}`);

  // MP3 is what the speech model is sent, and the one job that needs LAME.
  job(["audio", "--root", root], { path: "raw/take.mp4" });
  const edit = { style: "plain", fps: 30, canvas: [640, 360], sources: { a: { path: "raw/take.mp4" } }, ranges: [{ source: "a", start: 0, end: 1 }, { source: "a", start: 2, end: 3 }] };
  // Apple's encoder is not asked for: a build machine is virtual and may have none.
  for (const encoder of ["draft", "youtube"]) {
    const { seconds } = job(["render", "--root", root], { edit, out: `${encoder}.mp4`, encoder });
    const made = job(["probe", "--root", root], { path: `${encoder}.mp4` });
    if (Math.abs(seconds - 2) > 0.1 || made.width !== 640 || made.audioStreams !== 1) fail(`the ${encoder} render came out wrong: ${JSON.stringify({ seconds, made })}`);
  }
  console.log("editor check: transcription audio and two renders, all with what is in the app");
} finally {
  rmSync(root, { recursive: true, force: true });
}
