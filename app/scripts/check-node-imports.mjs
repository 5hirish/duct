#!/usr/bin/env node
// Do the app modules that scripts/ imports still load in plain Node?
//
// The app is built by Next, which resolves `./module` with no extension and
// runs Lingui's macros. Node does neither. A module under src/ that a script
// imports therefore has a rule the build never enforces: every import in it,
// and in what it imports, ends in its extension, and none of them holds copy.
//
// Breaking it is silent. #982 had lib/appPins.js import a module with a
// macro; scripts/check-frame.mjs loads appPins through lib/appHost.js, so the
// check that draws a stored app stopped at its first line, and the canvas
// eval reads a check that cannot start as "nothing to measure here". Every
// other check stayed green.
//
// This loads each of those modules the way a script does, and names the one
// that does not. No browser and no dev server: it runs in `check:parity`.

import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SCRIPTS = dirname(fileURLToPath(import.meta.url));
const APP_SOURCE = /from\s+"(\.\.\/src\/[^"]+)"/g;

const wanted = new Map();
for (const name of readdirSync(SCRIPTS).filter((file) => file.endsWith(".mjs"))) {
  for (const [, path] of readFileSync(join(SCRIPTS, name), "utf8").matchAll(APP_SOURCE)) {
    const file = resolve(SCRIPTS, path);
    wanted.set(file, [...(wanted.get(file) || []), name]);
  }
}

const failures = [];
for (const [file, scripts] of wanted) {
  try {
    await import(pathToFileURL(file).href);
  } catch (error) {
    failures.push(`${file.slice(resolve(SCRIPTS, "..").length + 1)} (for ${scripts.join(", ")}): ${String(error.message).split("\n")[0]}`);
  }
}

if (failures.length) {
  console.error("These modules no longer load in plain Node, so the scripts that import them cannot start:");
  for (const line of failures) console.error(`  ${line}`);
  console.error("Give every import its extension, and keep Lingui macros out of what a script loads.");
  process.exit(1);
}
console.log(`node imports OK: ${wanted.size} app modules load as scripts/ loads them`);
