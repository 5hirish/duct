import { PlanStatus } from "./contentEnums";
import { FILE_KIND } from "./filePreview";

/**
 * What a frame on the canvas holds (components/canvas/CanvasBoard.jsx).
 *
 * A frame is a stored document of the session, and how it is drawn follows
 * from its stored type alone: a run of an artifact is drawn by that
 * artifact's layout, the SEO audit's report by the site-health artifact, an
 * HTML brief in a sandboxed frame, Markdown as text.
 * A file (kind `file`: one attached or written for the board) is shown as
 * itself, whatever its type (lib/filePreview.js). Anything else is sniffed
 * from its bytes once they are loaded.
 */

// backend service/artifact_store.py ARTIFACT_RUN_JSON
const RUN_TYPE = "application/vnd.duct.artifact-run+json";
// backend service/artifact_store.py DUCT_REPORT_JSON: the SEO audit's report
// as its data, which the site-audit skill stores for a canvas chat
// (backend agents/audit/v1/canvas.py). The list's row says only the type;
// the data is on the row itself (structured_json.structured_data).
const AUDIT_TYPE = "application/vnd.duct.report+json";

export const FrameFormat = Object.freeze({
  RUN: "run",
  AUDIT: "audit",
  HTML: "html",
  MARKDOWN: "markdown",
  FILE: "file",
  OTHER: "",
});

export function frameFormat(doc) {
  if (doc?.kind === FILE_KIND) return FrameFormat.FILE;
  const type = (doc?.content_type || "").toLowerCase();
  if (type === RUN_TYPE) return FrameFormat.RUN;
  if (type === AUDIT_TYPE) return FrameFormat.AUDIT;
  if (type.includes("html")) return FrameFormat.HTML;
  if (type.includes("markdown")) return FrameFormat.MARKDOWN;
  return FrameFormat.OTHER;
}

// A report, an audit or a file is not the brief, whatever its version: an
// audit at version 2 beside a brief just written would otherwise hide it.
const NOT_A_BRIEF = new Set([FrameFormat.RUN, FrameFormat.AUDIT, FrameFormat.FILE]);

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
  return (docs || []).some((doc) => !NOT_A_BRIEF.has(frameFormat(doc)) && (doc.version || 0) >= (live.version || 0));
}

// What a canvas chat keeps beside its transcript (AgentConversation.meta):
// backend agents/content/plan_proposal.py and agents/content/v1/writer.py.
const HELD_PLAN_KEY = "plan_proposal";
const BOARD_POSTS_KEY = "board_posts";
const BOARD_MEDIA_KEY = "board_media";

/** The plan still waiting for the person's answer, as the board draws one, or null. */
export function heldPlan(meta) {
  const held = meta?.[HELD_PLAN_KEY];
  return held?.proposal_id ? { type: "plan", id: null, status: PlanStatus.PROPOSED, ...held } : null;
}

/** The posts this chat put on its board, newest first. */
export function boardPostIds(meta) {
  return [...(meta?.[BOARD_POSTS_KEY] || [])].reverse();
}

/** And its pictures and clips that are for no post, newest first. */
export function boardMediaIds(meta) {
  return [...(meta?.[BOARD_MEDIA_KEY] || [])].reverse();
}
