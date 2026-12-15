/**
 * The way from a word in the chat to the frame it is about.
 *
 * The canvas agent links a frame where it names one, or where a figure or a
 * decision came from it: `[Next month's ad budget](duct://frames/<id>)`. Like
 * a picture's `duct://assets/<id>` (lib/mediaAssets.js) it holds an id and
 * never an address, so text a model wrote can move this person's board and
 * nothing else. The chat draws it as a button (workspace/FrameLink.jsx).
 */

const UUID = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
const FRAME_URI = new RegExp(`^duct://frames/(${UUID})$`);
const FRAME_LINK = new RegExp(`\\[([^\\]\\n]+)\\]\\(duct://frames/${UUID}\\)`, "gi");

/** The frame a `duct://frames/<id>` address names, or "". */
export function frameIdOf(uri) {
  return FRAME_URI.exec(String(uri || "").trim().toLowerCase())?.[1] || "";
}

/** The board's key for that frame (its group), or "" when the board has no
 *  such document. An id is a frame's or one of its versions'. */
export function frameKeyOf(docs, id) {
  const doc = (docs || []).find((d) => d.group_id === id || d.id === id);
  return doc ? doc.group_id || doc.id : "";
}

/** `text` as it reads away from the board (copied, quoted): titles, no links. */
export function withoutFrameLinks(text) {
  return String(text || "").replace(FRAME_LINK, "$1");
}
