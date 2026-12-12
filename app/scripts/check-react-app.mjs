#!/usr/bin/env node
// Does a stored app build? Reads one artifact row (JSON) on stdin and builds
// it the way the app does when it draws it (lib/reactApp.js, host/AppView):
// compile each file with Sucrase, write the page that links the kit, hold
// the folder to `checkBundle` with the kit's addresses its only way out. Prints "ok" and the page's size, or the first problem and
// exits 1.
//
// For the canvas eval (backend/tests/eval/cases/canvas.py), which checks the
// app the agent stored, and for a person with a row in hand:
//   node scripts/check-react-app.mjs < row.json

import { transform } from "sucrase";
import { checkBundle } from "../src/lib/artifactFormat.js";
import { appFolder, compileApp, documentFor, kitSources } from "../src/lib/reactApp.js";

// Any origin will do: the page names the kit's files on it, and the check
// allows exactly those.
const ORIGIN = "https://getduct.ai";

let input = "";
for await (const chunk of process.stdin) input += chunk;
const row = JSON.parse(input);
const { manifest, app, schema } = row.meta || {};
if (manifest?.app?.kind !== "react" || !app?.files) {
  console.log("not an app: the row carries no react manifest and source");
  process.exit(1);
}
const { modules, problems } = compileApp(app, transform);
if (problems.length) {
  console.log(problems[0]);
  process.exit(1);
}
const page = documentFor({ modules, entry: app.entry, kit: { origin: ORIGIN }, title: manifest.title });
const broken = checkBundle(manifest, appFolder({ manifest, app, schema, page }), { allow: kitSources(ORIGIN) });
if (broken.length) {
  console.log(broken[0]);
  process.exit(1);
}
console.log(`ok: ${Object.keys(app.files).length} files, a page of ${page.length} characters`);
