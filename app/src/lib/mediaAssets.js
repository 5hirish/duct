/**
 * Pictures and clips by their id, wherever one is shown for itself: a frame on
 * the canvas's board, a report's Media section, a picture in a brief.
 *
 * Each holds the id (`duct://assets/<id>` in Markdown) and never an address.
 * The app asks the API for the file, as a member of its project, so text a
 * model wrote cannot make a person's browser fetch anything from elsewhere.
 * That is the rule HTML briefs already live under (lib/framePolicy.js).
 */

import { getAsset } from "./contentApi";

const ASSET_URI = /^duct:\/\/assets\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/;

/** The asset a `duct://assets/<id>` address names, or "". */
export function assetIdOf(uri) {
  return ASSET_URI.exec(String(uri || "").trim().toLowerCase())?.[1] || "";
}

export const isClip = (asset) => String(asset?.mime_type || "").startsWith("video/");

/** What a picture or clip is called: the name the agent gave it, else what it was made from. */
export function mediaTitle(asset) {
  return asset?.params?.title || asset?.prompt || "";
}

/** Width over height as CSS takes it ("16 / 9"), or "" when it is not known. */
export function mediaRatio(asset) {
  const ratio = String(asset?.params?.aspect_ratio || "");
  return /^\d+:\d+$/.test(ratio) ? ratio.replace(":", " / ") : "";
}

// An asset never changes under its id (a changed picture is a new one), so it
// is asked for once a page. A failure is forgotten, so the next look tries again.
const asked = new Map();

/** The asset called `id`, from the API. */
export function loadAsset(id) {
  if (!asked.has(id)) {
    asked.set(id, getAsset(id).catch((err) => {
      asked.delete(id);
      throw err;
    }));
  }
  return asked.get(id);
}

/** `media`, newest first, after one MEDIA_ADDED: a new frame on top, or in
 *  place of the one it was made from. */
export function addMedia(media, { media: made, replaces }) {
  if (!made?.id || media.some((m) => m.id === made.id)) return media;
  return media.some((m) => m.id === replaces)
    ? media.map((m) => (m.id === replaces ? made : m))
    : [made, ...media];
}
