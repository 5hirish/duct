/**
 * Looks (issue #905): how a video is framed. What sits behind the screen, the
 * card the screen is on, where the camera goes.
 *
 * Pure: no shell, no network, no React. The helper is the one place a look is
 * defined: `probe` lists the looks it can draw on this recording, each fitted
 * to it (`listLooks` in `engine/lib/look.mjs`), as `{ id, canvas: [w, h],
 * screen: { rect, radius, shadow? }, camera?: { rect, shape, radius, shadow? },
 * background: { image } }` in the picture's pixels. The page draws its preview
 * from that list and holds no layout numbers of its own, so the player cannot
 * drift from the render. `__tests__/editorLooks.test.js` holds the drawing to
 * the engine's own list.
 *
 * The page keeps only the choice, in the cut list as `look` (an id). Plain is
 * no look at all: the video as it rendered before there were looks. An older
 * desktop app lists none, and there nothing offers one.
 */

/** The video as recorded. Not a look the helper lists: the choice of none. */
export const PLAIN_LOOK = "plain";

const isSize = (n) => Number.isFinite(n) && n > 0;
const isRect = (r) => Array.isArray(r) && r.length === 4 && r.every(Number.isFinite) && isSize(r[2]) && isSize(r[3]);
const isPlaced = (part) => Boolean(part) && isRect(part.rect);

/**
 * The looks in a `probe` answer that can be drawn: the helper's list, less
 * anything that is not a look as this page knows one. Empty for an older
 * helper, which says nothing of looks.
 */
export function readLooks(found) {
  if (!Array.isArray(found)) return [];
  return found.filter((look) =>
    typeof look?.id === "string" && look.id !== PLAIN_LOOK
    && Array.isArray(look.canvas) && look.canvas.length === 2 && look.canvas.every(isSize)
    && isPlaced(look.screen) && (look.camera == null || isPlaced(look.camera)),
  );
}

/** What the Look tab offers: Plain first, then every look the helper listed. */
export function lookRows(listed) {
  return [{ id: PLAIN_LOOK }, ...(listed || [])];
}

/** The look a cut list asks for, by id: Plain where it asks for none. */
export function lookOf(cut) {
  return cut?.look || PLAIN_LOOK;
}

/** The list with this look. Every edit returns a new list. */
export function setLook(cut, id) {
  return { ...cut, look: id || PLAIN_LOOK };
}

/** The listed look a cut list asks for, or null: Plain, or a look this helper does not draw. */
export function chosenLook(listed, cut) {
  return (listed || []).find((look) => look.id === lookOf(cut)) || null;
}

/**
 * A look's name and its one line, from the words this app has (`LOOK_WORDS`
 * in `components/editor/copy.js`). A look newer than the app is called by its id.
 */
export function lookWords(id, words) {
  return words[id] || { name: id, says: null };
}

// A length as hundredths of the picture: a percentage of its box, or `cqw` of the picture as a container.
const hundredths = (share) => Number((share * 100).toFixed(3));
const percent = (share) => `${hundredths(share)}%`;

/**
 * A listed look as CSS, every length a share of the picture so it draws the
 * same at any size: `{ ratio, image, screen, camera }`. `screen` and `camera`
 * are styles for a box placed in the picture (`camera` null without one), and
 * `image` the background as a `data:` URL. A shadow is in `cqw`, so the
 * picture has to be a container.
 */
export function lookGeometry(look) {
  const [width, height] = look.canvas;
  const box = ({ rect: [x, y, w, h], radius = 0, shadow }) => ({
    left: percent(x / width),
    top: percent(y / height),
    width: percent(w / width),
    height: percent(h / height),
    // Two radii, because a percentage is of the box's own width one way and its height the other.
    borderRadius: `${percent(radius / w)} / ${percent(radius / h)}`,
    ...(shadow && { boxShadow: `0 ${hundredths(shadow.y / width)}cqw ${hundredths(shadow.blur / width)}cqw rgb(0 0 0 / 0.3)` }),
  });
  const image = look.background?.image;
  return {
    ratio: width / height,
    // The helper sends base64url (no slash for the shell's path scrub to find); a `data:` URL takes plain base64.
    image: image ? `data:image/jpeg;base64,${image.replace(/-/g, "+").replace(/_/g, "/")}${"=".repeat((4 - (image.length % 4)) % 4)}` : null,
    screen: box(look.screen),
    camera: look.camera ? box(look.camera) : null,
  };
}
