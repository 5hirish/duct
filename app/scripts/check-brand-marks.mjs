// Every brand mark the app draws came from its owner, and says where.
//
// On 2026-09-29 fifteen marks turned out to be hand-drawn stand-ins (a
// magnifier for Apple Search Ads, an ellipse knot for OpenAI). They were
// replaced, and nothing stopped the next one: by 2026-12-24 Gemini's mark was
// a superseded shape in a colour Google never used, and Anthropic's was filled
// with Claude's orange. A drawn or recoloured mark is a trademark problem and
// reads as a copy, and no review catches it by eye.
//
// So `brand-marks.json` records, for each file in `public/icons/` and each
// inline `*Mark` in `components/connections/logos.jsx`: the owner, the source
// it was taken from, how (`via`), the day it was last compared with that
// source (`checked`, or the commit that vouched for it), and a fingerprint.
// This fails when a mark has no record, a record has no mark, or a mark
// changed without its record. Replacing one is then a deliberate act: fetch
// the owner's file, compare, and write the new fingerprint with its source.
//
// The canvas draws the same marks: a board takes one from here (uploaded to
// the canvas's asset store by `design/tools/assets.mjs`), never from memory.
//
// Run: node scripts/check-brand-marks.mjs   (--print shows the fingerprints)

import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const APP = join(dirname(fileURLToPath(import.meta.url)), "..");
const ICONS = join(APP, "public/icons");
const LOGOS = join(APP, "src/components/connections/logos.jsx");
// Duct's own mark, and the one generic glyph: a server the reader brings is
// not a brand, so it borrows nobody's.
const OWN_FILES = new Set(["icon.svg"]);
const GENERIC_MARKS = new Set(["EndpointMark"]);
// How a mark may arrive. A redrawing is not on the list.
const VIA = new Set(["owner", "simple-icons", "lobe-icons", "octicons"]);

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const records = JSON.parse(readFileSync(join(APP, "brand-marks.json"), "utf8"));

/** The path data of every inline mark, in source order: what the eye sees. */
function inlineMarks() {
  const source = readFileSync(LOGOS, "utf8");
  const found = {};
  for (const [, name, body] of source.matchAll(/export function (\w+Mark)\(\)([\s\S]*?)\n}\n/g)) {
    if (GENERIC_MARKS.has(name)) continue;
    found[name] = sha([...body.matchAll(/\sd="([^"]+)"/g)].map((m) => m[1]).join("\n"));
  }
  return found;
}

const actual = {
  files: Object.fromEntries(
    readdirSync(ICONS)
      .filter((name) => !OWN_FILES.has(name))
      .sort()
      .map((name) => [name, sha(readFileSync(join(ICONS, name)))]),
  ),
  inline: inlineMarks(),
};

if (process.argv.includes("--print")) {
  console.log(JSON.stringify(actual, null, 2));
  process.exit(0);
}

const problems = [];
for (const kind of ["files", "inline"]) {
  const have = actual[kind];
  const recorded = records[kind] || {};
  for (const [name, fingerprint] of Object.entries(have)) {
    const record = recorded[name];
    if (!record) {
      problems.push(`${name}: no record. Add its owner and source to brand-marks.json.`);
      continue;
    }
    if (!record.owner || !record.source) problems.push(`${name}: its record names no owner or no source.`);
    if (!VIA.has(record.via)) problems.push(`${name}: via "${record.via}" is not one of ${[...VIA].join(", ")}.`);
    if (!record.checked && !record.vouched) problems.push(`${name}: neither compared with its source nor vouched for by a commit.`);
    if (record.sha256 !== fingerprint) {
      problems.push(`${name}: changed since it was recorded. Compare it with ${record.source} and update its record.`);
    }
  }
  for (const name of Object.keys(recorded)) {
    if (!(name in have)) problems.push(`${name}: recorded, but the app no longer draws it. Remove the record.`);
  }
}

if (problems.length) {
  console.error(`check:brand — ${problems.length} problem(s):\n  ${problems.join("\n  ")}`);
  process.exit(1);
}
const total = Object.keys(actual.files).length + Object.keys(actual.inline).length;
console.log(`check:brand — ${total} brand marks, each with an owner and a source.`);
