/**
 * What a frame on the canvas holds (components/canvas/CanvasBoard.jsx).
 *
 * A frame is a stored document of the session, and how it is drawn follows
 * from its stored type alone: a run of an artifact is drawn by that
 * artifact's layout, an HTML brief in a sandboxed frame, Markdown as text.
 * Anything else is sniffed from its bytes once they are loaded.
 */

// backend service/artifact_store.py ARTIFACT_RUN_JSON
const RUN_TYPE = "application/vnd.duct.artifact-run+json";

export const FrameFormat = Object.freeze({
  RUN: "run",
  HTML: "html",
  MARKDOWN: "markdown",
  OTHER: "",
});

export function frameFormat(doc) {
  const type = (doc?.content_type || "").toLowerCase();
  if (type === RUN_TYPE) return FrameFormat.RUN;
  if (type.includes("html")) return FrameFormat.HTML;
  if (type.includes("markdown")) return FrameFormat.MARKDOWN;
  return FrameFormat.OTHER;
}

/**
 * Whether the stored documents already show the brief this session just
 * wrote. The board draws stored frames from the thread's document list; the
 * live brief is in memory the moment its closing tag lands, and the list
 * hears of it a round trip later, or never when there is no project to list
 * by. Until a stored brief of at least that version is in the list, the
 * board draws the one in memory.
 */
export function liveCovered(docs, live) {
  if (!live) return true;
  return (docs || []).some((doc) => frameFormat(doc) !== FrameFormat.RUN && (doc.version || 0) >= (live.version || 0));
}
