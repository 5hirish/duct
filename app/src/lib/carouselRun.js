// A post's slides as a run of its carousel template (src/artifacts/carousel).
//
// Content Studio's agent writes structured slides (backend
// agents/content/schema.py `Slide`). A post drawn by a carousel template is
// previewed and rendered from those slides mapped onto the template's data
// contract, here, once, for the post's preview and for the render the agent
// asks for. The agent's slides do not change: a post made before templates
// keeps the old slide engine, and so does one holding a slide the agent laid
// out itself, which the template cannot draw.
//
// Plain module: `npm test` runs it under Node.

import { satisfies } from "./artifactFormat.js";

// The old engine's caption style keys, as the template names them.
const CAPTION = { hook: "hook", "cap-stroke": "stroke", "cap-pill": "pill", "cap-raw": "raw", "cap-whisper": "whisper" };
// The before-and-after marks, in the old engine's words: the template holds
// none of its own. A cell with no marker takes the engine's default by place.
const MARK_TEXT = { dont: "✕ DON'T", do: "✓ DO" };
const MARK_BY_PLACE = ["dont", "do"];
const MIME_BY_EXT = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", svg: "image/svg+xml" };
// What the template's contract allows (its data.schema.json): longer words
// would break the contract and the slide would not be drawn at all.
const MAX = { headline: 400, subtext: 600, label: 120, pending: 600 };

/**
 * Whether a carousel template draws this post's slides, rather than the old
 * slide engine. The backend's agents/content/publishing.py
 * `drawn_by_template` says the same. `slides` defaults to the post's own; a
 * view showing an earlier version of a slide passes what it shows.
 */
export function drawnByTemplate(post, slides = post?.slides) {
  if (!post?.carousel_template || post.post_type === "video" || post.post_type === "text") return false;
  const list = Array.isArray(slides) ? slides : [];
  return list.length > 0 && !list.some((s) => s?.kind === "design");
}

/**
 * The template a post names, from the app's bundle (`ARTIFACTS`), or null
 * when this app has no version of it in the post's range. The post then
 * stays on the old engine: an older app shows it as it always did.
 */
export function templateFor(post, artifacts) {
  const [id, range = ""] = String(post?.carousel_template || "").split("@");
  const found = artifacts?.[id];
  if (!found?.page || !satisfies(found.manifest.version, range)) return null;
  return found;
}

/** The picture urls one slide shows, its own and its cells', once each. */
export function slidePictureUrls(slide) {
  const cells = Array.isArray(slide?.items) ? slide.items : [];
  const urls = [slide?.image_url, ...cells.map((c) => c?.image_url)].filter((u) => typeof u === "string" && u);
  return [...new Set(urls)];
}

// "\n" typed as two characters by a model is a line break it meant, and so is
// a <br>, as the old engine reads them (schema.literal_line_breaks,
// templates.py). Drawn as it stands, the tag was on the slide.
const said = (text, max) => String(text || "").replace(/(?:\\r)?\\n|<br\s*\/?>/gi, "\n").slice(0, max);

function mimeOf(url) {
  const data = /^data:(image\/[a-z0-9.+-]+)[;,]/i.exec(url);
  if (data) return data[1].toLowerCase();
  const ext = /\.([a-z0-9]+)(?:[?#].*)?$/i.exec(url)?.[1]?.toLowerCase();
  return MIME_BY_EXT[ext] || "image/png";
}

// A picture just made, painted from its inline copy before the stored one
// loads (ContentWorkspace's `_preview_uri`). Only a picture: anything else in
// that field is never used.
const inline = (holder) => (typeof holder?._preview_uri === "string" && holder._preview_uri.startsWith("data:image/") ? holder._preview_uri : "");

// A picture as the run names it: an MCP resource link, by its stored url.
// The run never carries the picture itself: the host hands it over by url
// (`inlinePictures`, or the pictures route).
function picture(holder, name) {
  const url = holder?.image_url || inline(holder);
  if (!url) return undefined;
  return { type: "resource_link", uri: url, name: String(name || "picture"), mimeType: mimeOf(url) };
}

/**
 * The pictures a post's slides hold inline, by the url the run names them
 * by: the host's media for them until the stored copies are fetched.
 */
export function inlinePictures(slides) {
  const out = {};
  for (const slide of Array.isArray(slides) ? slides : []) {
    for (const holder of [slide, ...(Array.isArray(slide?.items) ? slide.items : [])]) {
      if (holder?.image_url && inline(holder)) out[holder.image_url] = inline(holder);
    }
  }
  return out;
}

function withWords(out, fields) {
  for (const [key, value] of Object.entries(fields)) {
    const text = said(value, MAX[key]);
    if (text.trim()) out[key] = text;
  }
  return out;
}

function cellOf(item, place, ba, slideId) {
  const cell = withWords({}, { label: item?.label, pending: item?.image_prompt });
  const media = picture(item, `${slideId}#${place}`);
  if (media) cell.media = media;
  if (ba) {
    const tone = item?.marker || MARK_BY_PLACE[place];
    if (MARK_TEXT[tone]) cell.mark = { tone, text: MARK_TEXT[tone] };
  }
  return cell;
}

/** One stored slide as the template draws it. */
export function slideToRun(slide) {
  const id = String(slide?.slide_id || "");
  const cells = Array.isArray(slide?.items) ? slide.items : [];
  // A collage or a before-and-after with no cells is drawn as a photo, as
  // the old engine draws it.
  let kind = ["text", "collage", "before-after", "editorial"].includes(slide?.kind) ? slide.kind : "photo";
  if ((kind === "collage" || kind === "before-after") && cells.length === 0) kind = "photo";
  const out = { kind, ...(id ? { id: id.slice(0, 60) } : {}) };
  withWords(out, { headline: slide?.headline, subtext: slide?.subtext });
  if (kind === "photo") out.caption = CAPTION[slide?.caption_style] || "stroke";
  if (kind === "photo" || kind === "editorial") {
    const media = picture(slide, id);
    if (media) out.media = media;
    withWords(out, { pending: slide?.image_prompt });
  }
  if (kind === "collage" || kind === "before-after") {
    const ba = kind === "before-after";
    out.cells = cells.slice(0, ba ? 2 : 4).map((item, place) => cellOf(item, place, ba, id));
  }
  return out;
}

/** A post's slides as one run of its carousel template. */
export function carouselRun(slides) {
  return { slides: (Array.isArray(slides) ? slides : []).slice(0, 20).map(slideToRun) };
}
