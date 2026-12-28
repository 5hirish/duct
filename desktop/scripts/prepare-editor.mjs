#!/usr/bin/env node
// Gather the three programs the video editor runs, where `tauri build` takes
// them from (tauri.editor.conf.json, or tauri.editor-linux.conf.json on Linux).
//
//   engine/ffmpeg/build.sh aarch64-apple-darwin desktop/src-tauri/binaries
//   node desktop/scripts/prepare-editor.mjs aarch64-apple-darwin
//
// ffmpeg is compiled first, by its own script, because it takes minutes and is
// cached between builds. This compiles the engine, checks that ffmpeg is there
// and, for `universal-apple-darwin`, joins the Intel and Apple chip halves of
// each program: Tauri wants all three names for a universal build.
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const out = join(repo, "desktop", "src-tauri", "binaries");
const UNIVERSAL = "universal-apple-darwin";
const MAC = ["aarch64-apple-darwin", "x86_64-apple-darwin"];

// Bun's name for each target. `baseline` leaves out the instructions a PC from
// before 2013, and many cheap laptops since, does not have: the normal build
// stops on those with no message.
const BUN = {
  "aarch64-apple-darwin": "bun-darwin-arm64",
  "x86_64-apple-darwin": "bun-darwin-x64",
  "x86_64-unknown-linux-gnu": "bun-linux-x64-baseline",
  "aarch64-unknown-linux-gnu": "bun-linux-arm64",
  "x86_64-pc-windows-msvc": "bun-windows-x64-baseline",
};

function fail(message) {
  console.error(message);
  process.exit(1);
}

function run(program, args) {
  // In `out`: Bun leaves its scratch file in the folder it was started from.
  const res = spawnSync(program, args, { cwd: out, stdio: "inherit" });
  if (res.status !== 0) fail(`${program} ${args[0]} did not work${res.error ? `: ${res.error.message}` : ""}`);
}

const file = (name, target) => join(out, `${name}-${target}${target.includes("windows") ? ".exe" : ""}`);

const wanted = process.argv[2];
const targets = wanted === UNIVERSAL ? MAC : [wanted];
if (!targets.every((t) => BUN[t])) fail(`usage: prepare-editor.mjs <${[...Object.keys(BUN), UNIVERSAL].join(" | ")}>`);

mkdirSync(join(out, "licenses"), { recursive: true });
copyFileSync(join(repo, "engine", "ffmpeg", "NOTICE.txt"), join(out, "licenses", "NOTICE.txt"));
// The font the engine carries for captions; its licence asks to travel with it.
copyFileSync(join(repo, "engine", "styles", "assets", "Inter-LICENSE.txt"), join(out, "licenses", "inter-OFL-1.1.txt"));
for (const target of targets) {
  for (const name of ["duct-ffmpeg", "duct-ffprobe"]) {
    if (!existsSync(file(name, target))) fail(`${file(name, target)} is not there: run engine/ffmpeg/build.sh ${target} ${out} first`);
  }
  run("bun", ["build", "--compile", `--target=${BUN[target]}`, join(repo, "engine", "helper.mjs"), "--outfile", file("duct-engine", target)]);
}
if (wanted === UNIVERSAL) {
  for (const name of ["duct-engine", "duct-ffmpeg", "duct-ffprobe"]) {
    run("lipo", ["-create", ...MAC.map((t) => file(name, t)), "-output", file(name, UNIVERSAL)]);
  }
}
if (wanted.includes("linux")) {
  // The Linux packages copy plain files, whose names cannot depend on the chip.
  for (const name of ["duct-engine", "duct-ffmpeg", "duct-ffprobe"]) copyFileSync(file(name, wanted), join(out, name));
}
console.log(`the editor's programs for ${wanted} are in ${out}`);
