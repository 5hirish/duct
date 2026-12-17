/**
 * The page an app the agent built is drawn as (lib/reactApp.js), built in the
 * browser from its source: linked to the kit for a frame on the board
 * (components/artifacts/host/AppView.jsx), or with the kit written in for a
 * page drawn alone (lib/pieceCamera.js).
 */

import { checkBundle } from "./artifactFormat";
import { FRAME_KIT } from "./frameKit.gen";
import { appStyles } from "./frameStyles";
import { appBuildKey, appFolder, compileApp, createAppBuildCache, documentFor, kitSources } from "./reactApp";

// A file of the kit's, on this origin, read once per page load and checked by
// its hash.
const read = new Map();
function kitFile(name) {
  if (!read.has(name)) {
    const { path, integrity } = FRAME_KIT[name];
    const text = fetch(path, { integrity }).then((r) => {
      if (!r.ok) throw new Error(`the kit's ${name} did not load (${r.status})`);
      return r.text();
    });
    text.catch(() => read.delete(name));
    read.set(name, text);
  }
  return read.get(name);
}

let tailwind = null;
/** The theme an app's own Tailwind classes compile against. */
function kitTailwind() {
  tailwind ||= kitFile("tailwind").then(JSON.parse);
  tailwind.catch(() => (tailwind = null));
  return tailwind;
}

/** The compiler and Tailwind load with the first app drawn, never with the screen. */
async function compiled(app) {
  const [{ transform }, { compile }, theme] = await Promise.all([import("sucrase"), import("tailwindcss"), kitTailwind()]);
  const { modules, problems } = compileApp(app, transform);
  if (problems.length) return { problem: problems[0] };
  return { modules, css: await appStyles(Object.values(app.files || {}), { compile, tailwind: theme }) };
}

const compiledApps = createAppBuildCache();

/**
 * An app's page for a frame on the board: `{ page }` or `{ problem }`. Results
 * are cached by content hash so switching tabs or opening focused view is
 * instant.
 */
export function buildApp({ manifest, app, schema }, strings) {
  const origin = window.location.origin;
  const key = appBuildKey({ manifest, app, schema, strings, origin });
  return compiledApps.get(key, async () => {
    const { modules, css, problem } = await compiled(app);
    if (problem) return { problem };
    const page = documentFor({ modules, entry: app.entry, kit: { origin }, css, title: manifest.title, strings });
    const broken = checkBundle(manifest, appFolder({ manifest, app, schema, page }), { allow: kitSources(origin) });
    return broken.length ? { problem: broken[0] } : { page };
  });
}

/** The same page with the kit written into it, for a frame that may load
 *  nothing at all. Throws what is wrong with the app. */
export async function appPageAlone({ manifest, app, schema }) {
  const [built, parts] = await Promise.all([buildApp({ manifest, app, schema }, {}), compiled(app)]);
  if (built.problem) throw new Error(built.problem);
  const [core, charts, css] = await Promise.all(["core", "charts", "css"].map(kitFile));
  return documentFor({ modules: parts.modules, entry: app.entry, kit: { texts: { core, charts, css } }, css: parts.css, title: manifest.title });
}
