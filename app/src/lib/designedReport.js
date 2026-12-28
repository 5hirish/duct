/**
 * A report the agent designed for one question (backend
 * agents/artifacts/runtime.py, the BuildReport tool).
 *
 * A shipped artifact's layout comes from this build of the app. A designed
 * one has no build, so its row carries the layout and the data schema
 * (`meta.layout`, `meta.schema`), both written by Duct from the sections the
 * agent named, never by the model. Everything else is the same as any run:
 * ArtifactView holds the run to the schema before drawing it and draws only
 * the blocks in its catalogue, and with no pages of its own (`blocks: {}`)
 * nothing in a designed report runs as code.
 *
 * Or the agent wrote the report as a page (#791): the row carries a
 * manifest of the format's `static` kind and the page (`meta.manifest`,
 * `meta.page`) in place of a layout. It is held to the same rules as a
 * shipped static artifact (`validateManifest`, `checkBundle`: one page,
 * nothing loaded from outside) before it is drawn, and drawn by the same
 * host, in the sandbox own blocks run in.
 *
 * Or the agent built an app (#795): the row carries a `react` manifest and
 * the source (`meta.app`: `{ entry, files }`), which the host builds into a
 * page when it draws it (lib/reactApp.js) and draws the same way.
 *
 * Either may be a piece somebody designed, not an analysis
 * (`meta.artboard`, lib/artboards.js): the agent writes no bridge into a
 * designed page, so Duct's is added here, after the page has been checked.
 */

import { ARTBOARD_BRIDGE, artboardOf } from "./artboards.js";
import { checkBundle, validateManifest } from "./artifactFormat.js";

export const RUNTIME_ARTIFACT_ID = "duct/artifacts/runtime";

/** Source ids a refresh has nothing to read again for: a file somebody
 *  attached once, a page on the web. The backend keeps the same two
 *  (`ONE_OFF_SOURCES` in agents/artifacts/runtime.py) and refuses the
 *  schedule; a test there reads this line. */
export const ONE_OFF_SOURCES = ["file", "web"];

/** Whether fresh numbers could ever come for this report. One that names no
 *  source is given the benefit of the doubt. A designed piece has no
 *  numbers to read again. */
export function canRefresh(row) {
  if (artboardOf(row)) return false;
  const sources = row?.structured_json?.sources;
  const read = (Array.isArray(sources) ? sources : []).filter((s) => s?.status === "read").map((s) => s.id);
  return !read.length || read.some((id) => !ONE_OFF_SOURCES.includes(id));
}

/** The tallest a page may make its frame, in pixels: a page that reports a
 *  runaway height (one that grows with its own frame) stops here. */
export const MAX_PAGE_HEIGHT = 20_000;

/** The frame height for the height a page reported. */
export const pageHeight = (reported) => Math.min(MAX_PAGE_HEIGHT, Math.max(1, Math.ceil(Number(reported) || 0)));

/** A report written as a page, as an artifact of the `static` kind, or null.
 *  `broken` names the first rule it breaks, for the host to refuse it by. */
function pageArtifact(row) {
  const { manifest, page, schema } = row.meta;
  if (!manifest || typeof manifest !== "object" || !schema || typeof schema !== "object") return null;
  const entry = manifest.app?.entry || "page.html";
  const files = {
    "artifact.json": JSON.stringify(manifest),
    [entry]: page,
    ...(manifest.app?.data ? { [manifest.app.data]: JSON.stringify(schema) } : {}),
  };
  const problems = [...validateManifest(manifest), ...checkBundle(manifest, files)];
  if (manifest.app?.kind !== "static" || manifest.stage) problems.unshift("/app: a page report is a static app with no stage");
  return { manifest, layout: null, schema, blocks: { [entry]: artboardOf(row) ? page + ARTBOARD_BRIDGE : page }, broken: problems[0] || "" };
}

/** An app the agent built, as an artifact of the `react` kind, or null. Its
 *  page is built from its source when it is drawn (host/AppView.jsx), and the
 *  folder is held to `checkBundle` then; here, the manifest and the files. */
function appArtifact(row) {
  const { manifest, app, schema } = row.meta;
  if (!manifest || typeof manifest !== "object" || !schema || typeof schema !== "object") return null;
  const files = app && typeof app.files === "object" && app.files ? app.files : {};
  const problems = [...validateManifest(manifest)];
  if (manifest.app?.kind !== "react" || manifest.stage) problems.unshift("/app: an app is a react app with no stage");
  if (!Object.keys(files).length || !(app.entry in files)) problems.push("/app: no entry among its files");
  // `rowId` is the version being drawn, what its calls name, and `projectId`
  // whose posts and apps this page may open for it (host/AppView.jsx).
  return { manifest, layout: null, schema, app: { entry: app?.entry, files }, blocks: {}, broken: problems[0] || "", rowId: typeof row.id === "string" ? row.id : "", projectId: typeof row.project_id === "string" ? row.project_id : "" };
}

/** The artifact a stored designed report is drawn as, or null when the row
 *  does not carry one. */
export function designedArtifact(row) {
  if (row?.meta?.app && typeof row.meta.app === "object") return appArtifact(row);
  if (typeof row?.meta?.page === "string" && row.meta.page) return pageArtifact(row);
  const layout = row?.meta?.layout;
  const schema = row?.meta?.schema;
  if (!Array.isArray(layout?.components) || !schema || typeof schema !== "object") return null;
  const title = row?.title || "Report";
  return { manifest: { id: RUNTIME_ARTIFACT_ID, title, version: row?.meta?.artifact_version || "1.0.0" }, layout, schema, blocks: {} };
}
