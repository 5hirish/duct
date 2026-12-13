// An app's page built under Node, the way host/AppView builds it in the
// browser, for the scripts that check a stored app alone
// (check-react-app.mjs, check-frame.mjs). The one difference: the kit is
// written into the page (`{ texts }`), since no app origin serves it here.
// The kit's files are read from public/frame-kit, built first when missing.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { transform } from "sucrase";
import { compile } from "tailwindcss";
import { FRAME_KIT } from "../src/lib/frameKit.gen.js";
import { appStyles } from "../src/lib/frameStyles.js";
import { compileApp, documentFor } from "../src/lib/reactApp.js";

const APP = join(dirname(fileURLToPath(import.meta.url)), "..");
const local = (file) => join(APP, "public", file.path);

let texts = null;
/** The kit's files as text, by the names `documentFor` takes. */
export function kitTexts() {
  if (texts) return texts;
  if (![FRAME_KIT.core, FRAME_KIT.charts, FRAME_KIT.css, FRAME_KIT.tailwind].every((f) => existsSync(local(f)))) {
    execFileSync(process.execPath, [join(APP, "scripts", "build-frame-kit.mjs")], { stdio: "ignore" });
  }
  const read = (file) => readFileSync(local(file), "utf8");
  texts = { core: read(FRAME_KIT.core), charts: read(FRAME_KIT.charts), css: read(FRAME_KIT.css), tailwind: JSON.parse(read(FRAME_KIT.tailwind)) };
  return texts;
}

/**
 * The page for an app row's `meta.app`, with the kit inline: `{ page }` or
 * `{ problem }`. `strings` default to the blocks' English.
 */
export async function appPage(app, title = "") {
  const { modules, problems } = compileApp(app, transform);
  if (problems.length) return { problem: problems[0], modules };
  const kit = kitTexts();
  const css = await appStyles(Object.values(app.files || {}), { compile, tailwind: kit.tailwind });
  return { modules, page: documentFor({ modules, entry: app.entry, kit: { texts: kit }, css, title }) };
}
