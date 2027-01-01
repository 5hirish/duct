#!/usr/bin/env node
// Turns the apps that ship with Duct (src/shipped-apps/<key>/) into data.
//
// Each folder holds an app's React source, flat, and an app.json with its
// title, icon, manifest and the run it opens on. This reads every folder,
// holds each app to the rules an app is stored under (lib/shippedApps.js
// `shippedProblems`, and Sucrase, so a file that does not compile never
// ships), and writes the same apps to two checked-in files:
//
//   backend/service/app_host/_shipped.py   what the backend stores as each
//                                          project's copy of the app
//   src/lib/shippedApps.gen.js             the same, for /preview, the
//                                          fixtures and the tests
//
// The output depends only on the files: keys sorted, apps sorted, no dates.
//
// `--check` builds in memory and fails when either checked-in file differs
// (check:parity), the way `build-frame-kit.mjs --check` does.

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { transform } from "sucrase";
import { compileApp } from "../src/lib/reactApp.js";
import { SHIPPED_ENTRY, SHIPPED_MANIFEST, shippedModule, shippedProblems, shippedPython } from "../src/lib/shippedApps.js";

const APP = join(dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE = join(APP, "src", "shipped-apps");
const PYTHON = join(APP, "..", "backend", "service", "app_host", "_shipped.py");
const MODULE = join(APP, "src", "lib", "shippedApps.gen.js");
const CHECK = process.argv.includes("--check");

/** One app's folder as the data both files hold. */
function readApp(key) {
  const folder = join(SOURCE, key);
  const described = JSON.parse(readFileSync(join(folder, SHIPPED_MANIFEST), "utf8"));
  const names = readdirSync(folder).filter((name) => name !== SHIPPED_MANIFEST && !name.startsWith(".")).sort();
  const files = Object.fromEntries(names.map((name) => [name, readFileSync(join(folder, name), "utf8")]));
  return { ...described, app: { entry: SHIPPED_ENTRY, files } };
}

// A folder a tool left beside the apps (an editor's or an agent's dot-folder) is not an app, as a dot-file in one is not its source.
const keys = readdirSync(SOURCE).filter((name) => !name.startsWith(".") && statSync(join(SOURCE, name)).isDirectory()).sort();
const apps = keys.map(readApp);

const problems = apps.flatMap((app, i) => [
  ...(app.key === keys[i] ? [] : [`${keys[i]}: ${SHIPPED_MANIFEST} says its key is ${JSON.stringify(app.key)}; the folder's name is the key`]),
  ...shippedProblems(app),
  ...compileApp(app.app, transform).problems.map((problem) => `${keys[i]}/${problem}`),
]);
if (problems.length) {
  console.error(`shipped apps: ${problems.length} problem${problems.length === 1 ? "" : "s"}\n${problems.map((line) => `  ${line}`).join("\n")}`);
  process.exit(1);
}

const outputs = [[PYTHON, shippedPython(apps)], [MODULE, shippedModule(apps)]];
const stale = outputs.filter(([path, text]) => !existsSync(path) || readFileSync(path, "utf8") !== text);
const sizes = apps.map((app) => `${app.key} (${Object.keys(app.app.files).length} files, ${Object.values(app.app.files).join("").length} characters)`).join(", ");

if (CHECK) {
  if (stale.length) {
    console.error(`shipped apps: ${stale.map(([path]) => path.replace(`${join(APP, "..")}/`, "")).join(" and ")} out of date. Run \`npm --prefix app run shipped-apps:build\` and commit the result.`);
    process.exit(1);
  }
  console.log(`shipped apps OK: ${sizes}`);
} else {
  for (const [path, text] of stale) writeFileSync(path, text);
  console.log(`shipped apps: ${sizes} ${stale.length ? "written" : "unchanged"}`);
}
