// Looks: a style fitted to whatever recording it is given, for a video made in Duct.
//
// A style (lib/style.mjs) is one channel's look at that channel's size: `sky-card` as it stands crops any
// screen that is not 16:9, mirrors the camera, opens with the camera filling a third of the picture and
// renders 1440p at 60 frames a second whatever was recorded. A look keeps what the style looks like and
// drops those habits:
//   - the picture is 1920x1080 for a recording up to 1080 lines tall and the style's own size above
//     that, and every pixel number of the style (rects, radii, borders, shadows) scales with it;
//   - the screen's card is the largest rect of the recording's own shape inside the style's card,
//     centred, so nothing of the screen is cropped;
//   - the camera starts and stays in the style's `talk` state, as recorded (no mirror, no filter), and
//     a recording without a camera has none;
//   - the frame rate is the plan's, so a look says nothing about it.
//
// Only the ids in `LOOKS` are offered. `plain` is a style (the channel's navy), not a look: in Duct
// "Plain" is no style at all, which is the render as it always was.
//
// `probe` lists the looks a recording can have with where everything sits (`listLooks`), the page
// draws its preview from that list and holds no numbers of its own, and `render` draws the one the plan
// names from the same `lookFor`. A look is data only: nothing here is taken from a request but the name.
import { normalizeState, shadowOf, staticPlacement } from "./layout.mjs";
import { keptPicture } from "./render.mjs";
import { loadStyle } from "./style.mjs";
import { ASSETS } from "../styles/assets.gen.mjs";

/** The styles offered as looks, in the order they are listed. */
export const LOOKS = ["sky-card"];
/** The picture for a recording up to this tall. A taller one gets the style's own size. */
const SMALL_CANVAS = [1920, 1080];
const even = (n) => 2 * Math.round(n / 2);

/**
 * The largest rect of a picture's own shape inside `frame` ([x, y, w, h]), centred, on even numbers:
 * one the renderer's cover (`staticPlacement`) fills without cropping a pixel. A height rounded up can
 * be a hair taller than the shape, and the cover would then crop the sides, so the next width down is
 * tried; one fits within a few steps. Null for a shape too thin to draw. Pure.
 */
export function fitInside([fx, fy, fw, fh], [picW, picH]) {
  for (let w = 2 * Math.floor(Math.min(fw, (fh * picW) / picH) / 2); w >= 2; w -= 2) {
    const h = even((w * picH) / picW);
    if (h < 2 || h > fh) continue;
    const { sw, sh } = staticPlacement(picW, picH, { w, h, zoom: 1, fx: 0.5, fy: 0.5 });
    if (sw === w && sh === h) return [even(fx + (fw - w) / 2), even(fy + (fh - h) / 2), w, h];
  }
  return null;
}

/** A state of the style at `k` times its size. A shadow that is not full size says how large it is (layout.mjs). Pure. */
function scaled(st, k) {
  return {
    ...st,
    rect: st.rect.map((n) => Math.round(n * k)),
    ...(st.radius !== undefined && { radius: Math.round(st.radius * k) }),
    ...(st.border && { border: { ...st.border, width: Math.round(st.border.width * k) } }),
    ...(st.shadow && { shadow: k === 1 ? true : k }),
  };
}

/**
 * The look `id` fitted to one recording: `{ name, canvas, screen, camera?, still }`, which lays under a
 * plan like any style (`applyStyle`). `still` is the picture its background is made from, by its name
 * in styles/assets/. `camera` says whether the recording has a camera of its own. Null where the look
 * cannot be drawn: an id that is not a look, a recording that is sound only, or one taller than wide.
 */
export function lookFor(id, { width, height, camera = false }) {
  if (!LOOKS.includes(id) || !(width > 0 && height > 0) || width < height) return null;
  const style = loadStyle(id);
  const canvas = height <= SMALL_CANVAS[1] ? SMALL_CANVAS : style.canvas;
  const k = canvas[0] / style.canvas[0];
  const main = style.screen.states.main;
  const rect = fitInside(main.rect.map((n) => n * k), keptPicture([width, height], canvas));
  if (!rect) return null;
  return {
    name: id,
    canvas: [...canvas],
    screen: { states: { main: { ...scaled(main, k), rect } }, initial: "main" },
    ...(camera && { camera: { states: { talk: scaled(style.camera.states.talk, k) }, initial: "talk" } }),
    still: style.background.from.split("/").pop(),
  };
}

/** The picture a look's background is made from, as the bytes of its file. */
export function lookStill(look) {
  return Buffer.from(ASSETS[look.still], "base64");
}

/** Where one layer sits, in the picture's pixels, as the page is told. Pure. */
function placed(st, canvas) {
  const n = normalizeState(st, canvas);
  const { dy, blur } = shadowOf(n);
  return { rect: [n.x, n.y, n.w, n.h], radius: n.r, ...(n.shadow && { shadow: { y: dy, blur } }) };
}

/**
 * The looks one recording can have, as `probe` lists them: each
 * `{ id, canvas: [w, h], screen: { rect, radius, shadow? }, camera?: { rect, shape, radius, shadow? }, background: { image } }`,
 * every number in the canvas's pixels and `image` a JPEG as base64url (no slash in it, like a thumbnail).
 * Empty for a recording no look fits.
 */
export function listLooks(recording) {
  return LOOKS.map((id) => lookFor(id, recording)).filter(Boolean).map((look) => {
    const talk = look.camera?.states.talk;
    return {
      id: look.name,
      canvas: look.canvas,
      screen: placed(look.screen.states.main, look.canvas),
      ...(talk && { camera: { ...placed(talk, look.canvas), shape: talk.shape } }),
      background: { image: lookStill(look).toString("base64url") },
    };
  });
}
