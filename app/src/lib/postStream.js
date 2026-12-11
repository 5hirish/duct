/**
 * A post as an agent's stream delivers it, for every screen that shows one
 * being made: Content Studio's workspace and the canvas's board. The payload
 * with its first paint, and the two pictures the agent asks this browser for
 * (a slide as it composes, a clip's first two seconds).
 */

import {
  getSessionClip,
  getSlideRenderDoc,
  getSlideRun,
  mediaUrl,
  postOpeningStills,
  postSlideRender,
} from "./contentApi";
import { mediaLinks } from "./artifactFormat";
import { brandVersion } from "./carouselBrand";
import { carouselRun, templateFor } from "./carouselRun";
import { captureClipStills } from "./clipCapture";
import { captureSlideDocToPng } from "./slideCapture";

// ---------------------------------------------------------------------------
// The payload
// ---------------------------------------------------------------------------

/** The slide the pane should be on: the one that just changed (`_focus`, PostViewport). */
export function focusSlide(post, slideId) {
  return { ...post, _focus: { slide_id: slideId, at: Date.now() } };
}

/**
 * Draw one POST_DRAFT_UPDATED. `update` takes a function of the post as it is
 * shown now, like a state setter, because a fresh picture is drawn twice: its
 * inline preview at once, so the slide paints without a CDN round trip, then
 * the stored picture when the browser has it.
 */
export function drawPostEvent(event, update) {
  const preview = event.inline_preview;
  const post = { type: "post", ...event.payload };
  const base = preview?.slide_id ? focusSlide(post, preview.slide_id) : post;
  if (!preview?.data_uri) {
    update(() => base);
    return;
  }
  update(() => applyPreview(base, preview.slide_id, preview.item_index, preview.data_uri));
  const realUrl = findSlideImage(base, preview.slide_id, preview.item_index);
  if (realUrl && typeof window !== "undefined") {
    const img = new window.Image();
    const drop = () => update((prev) => applyPreview(prev, preview.slide_id, preview.item_index, null));
    img.onload = drop;
    img.onerror = drop;
    img.src = mediaUrl(realUrl);
  }
}

/** `posts`, newest first, with the one called `id` redrawn by `draw` (a
 *  function of the post as shown, or of null for one not on the list yet). */
export function changePost(posts, id, draw) {
  const at = posts.findIndex((post) => String(post.id) === String(id));
  const next = draw(at < 0 ? null : posts[at]);
  if (!next) return posts;
  return at < 0 ? [next, ...posts] : posts.map((post, i) => (i === at ? next : post));
}

/** The real (CDN) image_url for a slide or one of its cells, from a post payload. */
function findSlideImage(payload, slideId, itemIndex) {
  const slide = (payload?.slides || []).find((s) => String(s.slide_id) === String(slideId));
  if (!slide) return null;
  if (itemIndex == null) return slide.image_url || null;
  return slide.items?.[itemIndex]?.image_url || null;
}

/** Set (or clear, when uri is null) the transient _preview_uri on a slide/cell —
 * the instant-paint inline data URI. Returns a new payload; leaves image_url
 * (the saved value) untouched. */
function applyPreview(payload, slideId, itemIndex, uri) {
  if (!payload?.slides) return payload;
  const apply = (obj) => {
    const next = { ...obj };
    if (uri) next._preview_uri = uri;
    else delete next._preview_uri;
    return next;
  };
  const slides = payload.slides.map((s) => {
    if (String(s.slide_id) !== String(slideId)) return s;
    if (itemIndex == null) return apply(s);
    const items = (s.items || []).map((it, i) => (i === itemIndex ? apply(it) : it));
    return { ...s, items };
  });
  return { ...payload, slides };
}

// ---------------------------------------------------------------------------
// What the agent asks this browser to look at
// ---------------------------------------------------------------------------

/**
 * One slide drawn by its post's carousel template, for the agent's
 * render_slide: `{ png, sizes }`, the first of the template's frames as the
 * main render and the rest by size. Null when the old engine draws the post,
 * or this app has no version of its template: the caller then asks for the
 * engine's doc. The template, and the code that draws stills, load only here:
 * most sessions never render a slide.
 */
async function renderWithTemplate(sessionId, event) {
  const found = await getSlideRun(sessionId, event.post_id, event.slide_id);
  if (!found?.drawn_by_template) return null;
  const [{ ARTIFACTS }, { captureSizes }] = await Promise.all([import("@/artifacts/index.gen"), import("@/lib/stageCapture")]);
  const artifact = templateFor({ carousel_template: found.template }, ARTIFACTS);
  if (!artifact) return null;
  const run = carouselRun([found.slide]);
  const media = found.pictures || {};
  // A picture the server could not read would be drawn as "not made yet",
  // saved, and published that way. Better the render fails: the agent is
  // told, and the slide keeps no render until it can be drawn whole.
  const unread = mediaLinks(run).filter((link) => !link.uri.startsWith("data:") && !media[link.uri]);
  if (unread.length) throw new Error(`${unread.length} picture(s) could not be read`);
  const [main, ...rest] = await captureSizes({
    artifact,
    run,
    media,
    // The project's own version of the template, when it keeps one.
    values: brandVersion(found.brand, artifact).values,
    sizes: artifact.manifest.stage.sizes,
  });
  return { png: main.frames[0].png, sizes: Object.fromEntries(rest.map((set) => [set.stage.size, set.frames[0].png])) };
}

/**
 * The agent asked to SEE a composed slide: draw it in the browser and POST
 * the PNG back. A post drawn by a carousel template is drawn by it at every
 * frame it has (9:16 for the agent and most platforms, 4:5 for Instagram);
 * any other post by the old engine's self-contained doc, at 9:16. On any
 * failure we POST an empty result so the agent's render_slide tool fails fast.
 */
export async function answerSlideRender(event, sessionId) {
  if (!sessionId) return;
  let png = "";
  let sizes = {};
  try {
    const drawn = await renderWithTemplate(sessionId, event);
    if (drawn) {
      ({ png, sizes } = drawn);
    } else {
      const { html } = await getSlideRenderDoc(sessionId, event.post_id, event.slide_id);
      png = await captureSlideDocToPng(html);
    }
  } catch {
    png = "";
    sizes = {};
  }
  try {
    await postSlideRender(sessionId, { render_id: event.render_id, image_base64: png, sizes });
  } catch {
    /* the tool will time out and degrade gracefully */
  }
}

/**
 * The agent asked to SEE a video's first two seconds: read the clip through
 * the API, sample it at the seconds asked for, and POST the stills back. On
 * any failure we POST none, so see_opening says the opening went unseen.
 */
export async function answerOpeningStills(event, sessionId) {
  if (!sessionId) return;
  let frames = [];
  try {
    const blob = await getSessionClip(sessionId, event.post_id);
    frames = await captureClipStills(blob, event.seconds || []);
  } catch {
    frames = [];
  }
  try {
    await postOpeningStills(sessionId, { render_id: event.render_id, frames });
  } catch {
    /* the tool will time out and degrade gracefully */
  }
}
