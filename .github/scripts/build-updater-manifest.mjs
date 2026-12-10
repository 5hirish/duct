#!/usr/bin/env node
/**
 * Assemble the `latest.json` that `tauri-plugin-updater` polls.
 *
 * Tauri's bundler emits, per platform, an update archive and a detached
 * minisign `.sig` beside it — but never the manifest tying them together, since
 * only the release step knows the final download URLs. This walks the downloaded
 * CI artifacts, matches each archive to its signature, and writes the manifest.
 *
 * Usage:
 *   node build-updater-manifest.mjs --version 0.3.0 --artifacts artifacts \
 *     --repo owner/name --out latest.json
 *
 * `minimum_macos` is the oldest macOS this release opens on, read from the same
 * `minimumSystemVersion` the bundle is built with. The updater knows nothing of
 * it and would replace a working app with one macOS refuses to start, so the
 * shell reads it and stays quiet there. Shells before 0.10.0 do not look; for
 * them the web app's update prompt asks first (`app/src/lib/updater.js`).
 *
 * Platform keys are Tauri's own (`darwin-aarch64`, `windows-x86_64`, …). A
 * platform missing from the manifest simply gets no update offered, which is
 * the right failure mode: better than pointing an installed app at an archive
 * that isn't there.
 */

import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

function arg(name, fallback = null) {
  const i = process.argv.indexOf(`--${name}`);
  if (i === -1 || i === process.argv.length - 1) {
    if (fallback !== null) return fallback;
    throw new Error(`missing required --${name}`);
  }
  return process.argv[i + 1];
}

const version = arg("version");
const artifactsDir = arg("artifacts");
const repo = arg("repo");
const out = arg("out", "latest.json");
const config = JSON.parse(readFileSync(new URL("../../desktop/src-tauri/tauri.conf.json", import.meta.url), "utf8"));
const minimumMacos = config.bundle?.macOS?.minimumSystemVersion;
if (!minimumMacos) throw new Error("tauri.conf.json names no bundle.macOS.minimumSystemVersion");

/** Every file under the artifacts tree, recursively. */
function walk(dir) {
  const found = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) found.push(...walk(path));
    else found.push(path);
  }
  return found;
}

/**
 * Which Tauri platform keys an update archive serves.
 *
 * Keyed on the bundle extension rather than the artifact directory name, so it
 * keeps working if the CI job names change.
 *
 * macOS returns *two* keys from one archive: the build is universal2, so the
 * same tarball is the right answer for both arches. The updater matches on an
 * exact platform key and has no notion of a fat binary, so listing only
 * `darwin-aarch64` would leave every Intel install polling forever and never
 * being offered anything — silently, which is the worst version of that bug.
 * This was genuinely arm64-only while the bundle carried a frozen CPython tree
 * (universal2 meant ~600 MB); dropping the sidecar is what made it affordable.
 */
function platformsFor(file) {
  if (file.endsWith(".app.tar.gz")) return ["darwin-aarch64", "darwin-x86_64"];
  // Tauri signs the NSIS installer directly now; older versions zipped it
  // first. Both are the same update, so accept either.
  if (file.endsWith(".nsis.zip") || file.endsWith("-setup.exe")) return ["windows-x86_64"];
  // Linux ships two AppImages, one per arch, and Tauri puts the arch in the
  // name. Checked before the catch-all: with both mapped to `linux-x86_64`, the
  // second one walked would overwrite the first, and every x86 install would be
  // offered an ARM binary it cannot start.
  if (file.endsWith("_aarch64.AppImage")) return ["linux-aarch64"];
  if (file.endsWith(".AppImage")) return ["linux-x86_64"];
  return [];
}

const files = walk(artifactsDir);
const platforms = {};

for (const file of files) {
  const keys = platformsFor(file);
  if (keys.length === 0) continue;

  const sigPath = `${file}.sig`;
  if (!files.includes(sigPath)) {
    // An unsigned archive means TAURI_SIGNING_PRIVATE_KEY was missing from the
    // build. Publishing it would hand installed apps an update they must reject.
    console.error(`skipping ${file}: no signature beside it`);
    continue;
  }

  const name = file.split("/").pop();
  const entry = {
    signature: readFileSync(sigPath, "utf8").trim(),
    url: `https://github.com/${repo}/releases/download/desktop-v${version}/${encodeURIComponent(name)}`,
  };
  for (const key of keys) platforms[key] = entry;
}

if (Object.keys(platforms).length === 0) {
  console.error("no signed update artifacts found — refusing to write an empty manifest");
  process.exit(1);
}

writeFileSync(
  out,
  `${JSON.stringify(
    {
      version,
      notes: `Duct Desktop ${version}`,
      pub_date: new Date().toISOString(),
      minimum_macos: minimumMacos,
      platforms,
    },
    null,
    2,
  )}\n`,
);

console.error(`wrote ${out} for: ${Object.keys(platforms).join(", ")}`);
