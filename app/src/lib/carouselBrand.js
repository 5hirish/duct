// A brand's version of the carousel template: the template, with the brand's
// own colours and headline typeface.
//
// A project keeps its version in its brand settings (`content_brand.carousel`):
// the template it is a version of, by range, and the values it sets. The
// version brings no code: the values are held to the template's own schema
// (lib/artifactFormat.js `fromTemplate`), and one that fails is not used, so
// the post is drawn as the template draws it. That is also what happens
// when the template moves past the version's range: nothing breaks, the
// brand's look just waits to be saved again.
//
// The person chooses two things they already have, their primary and
// secondary colour, and a typeface. The ink on each is worked out here, so no
// choice can make a slide unreadable.
//
// Plain module: `npm test` runs it under Node.

import { fromTemplate } from "./artifactFormat.js";

/** Where a project's version lives in its `content_brand`. */
export const BRAND_KEY = "carousel";
export const HEADLINES = ["sans", "serif"];

const WHITE = "#ffffff";
// True black: with anything lighter the middle greys fall under 4.5:1 both ways.
const BLACK = "#000000";

/** A colour as "#rrggbb", lower case, or "" when it is not a hex colour. */
export function hex(value) {
  const s = String(value || "").trim().replace(/^#/, "").toLowerCase();
  if (/^[0-9a-f]{3}$/.test(s)) return `#${[...s].map((c) => c + c).join("")}`;
  return /^[0-9a-f]{6}$/.test(s) ? `#${s}` : "";
}

function luminance(colour) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(colour.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The WCAG contrast ratio of two "#rrggbb" colours, 1 to 21. */
export function contrast(a, b) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

/**
 * The ink that reads on a ground: white or black, whichever contrasts
 * more. One of the two always clears 4.5:1, so a brand colour never makes
 * words unreadable.
 */
export const inkOn = (ground) => (contrast(ground, WHITE) >= contrast(ground, BLACK) ? WHITE : BLACK);

/**
 * The values a brand's version sets, from what the person chose: the primary
 * colour is the ground of text slides, the secondary the accent behind pill
 * captions, each with the ink that reads on it. A colour left empty leaves
 * the template's own.
 */
export function brandValues({ primary, secondary, headline } = {}) {
  const values = {};
  const ground = hex(primary);
  const accent = hex(secondary);
  if (ground) Object.assign(values, { ground, ink: inkOn(ground) });
  if (accent) Object.assign(values, { accent, accentInk: inkOn(accent) });
  if (headline === "serif") values.headline = "serif";
  return values;
}

/** What a project saves: the template by range, the version it was saved against, its values. */
export function brandToSave(artifact, chosen) {
  const [major] = artifact.manifest.version.split(".");
  return { template: `${artifact.manifest.id}@^${major}`, locked: artifact.manifest.version, values: brandValues(chosen) };
}

/**
 * A project's saved version (`content_brand.carousel`), drawn with one
 * template from the app's bundle: `{ values, errors }`. With no version saved
 * there are no values and no errors. With errors (another template, a
 * version outside the range, a value the template's schema refuses) there
 * are no values either: the template's own look is drawn.
 */
export function brandVersion(saved, artifact) {
  if (!saved || typeof saved !== "object" || typeof saved.template !== "string") return { values: {}, errors: [] };
  const version = {
    id: "brand/artifacts/carousel",
    version: "1.0.0",
    title: artifact.manifest.title,
    description: artifact.manifest.description,
    template: { ref: saved.template },
  };
  const values = saved.values && typeof saved.values === "object" ? saved.values : {};
  let errors;
  try {
    ({ errors } = fromTemplate({ version, template: artifact.manifest, values, valuesSchema: artifact.values }));
  } catch {
    errors = ["the saved version is not in a shape this app can read"];
  }
  return errors.length ? { values: {}, errors } : { values, errors: [] };
}
