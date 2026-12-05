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
 */

export const RUNTIME_ARTIFACT_ID = "duct/artifacts/runtime";

/** The artifact a stored designed report is drawn as, or null when the row
 *  does not carry one. */
export function designedArtifact(row) {
  const layout = row?.meta?.layout;
  const schema = row?.meta?.schema;
  if (!Array.isArray(layout?.components) || !schema || typeof schema !== "object") return null;
  const title = row?.title || "Report";
  return { manifest: { id: RUNTIME_ARTIFACT_ID, title, version: row?.meta?.artifact_version || "1.0.0" }, layout, schema, blocks: {} };
}
