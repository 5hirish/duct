#!/usr/bin/env node
/* Copy site/ to a folder with every shared partial already inside its page, which is what is deployed.
 *
 *   node scripts/inline_site_partials.mjs <out>
 *
 * In the source, a page names its header and footer (`<div data-duct-partial="/partials/nav-home.html">`) and
 * assets/duct-partials.js fetches them, so the site works from any static server with no build. Shipped that way,
 * every page painted without its header and the header arrived a moment later: a flash on every click. The e2e
 * tests run on this copy too, so they see what visitors see. */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SITE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "site");
// not part of the website, or not a page
const SKIP = new Set(["node_modules", "tests", "test-results", "playwright-report", "i18n"]);
const OPEN = /<div data-duct-partial="([^"]+)">/;

// the end of the <div> that starts at `at`: a placeholder may hold fallback links in divs of their own
function endOfDiv(html, at) {
  const tag = /<(\/?)div\b[^>]*>/g;
  tag.lastIndex = at;
  for (let depth = 0, m; (m = tag.exec(html)); ) {
    depth += m[1] ? -1 : 1;
    if (depth === 0) return tag.lastIndex;
  }
  throw new Error("a data-duct-partial <div> is never closed");
}

export function inline(html, read) {
  for (let m; (m = OPEN.exec(html)); ) {
    html = html.slice(0, m.index) + read(m[1]).trim() + html.slice(endOfDiv(html, m.index));
  }
  return html;
}

const out = process.argv[2] && path.resolve(process.argv[2]);
if (!out) {
  console.error("usage: node scripts/inline_site_partials.mjs <out>");
  process.exit(2);
}
if (out === SITE || SITE.startsWith(out + path.sep)) {
  console.error(`refusing to write over ${SITE}`);
  process.exit(2);
}
fs.cpSync(SITE, out, { recursive: true, filter: (from) => !SKIP.has(path.relative(SITE, from)) });

let pages = 0;
for (const file of fs.readdirSync(out, { recursive: true })) {
  if (!file.endsWith(".html")) continue;
  const at = path.join(out, file), html = fs.readFileSync(at, "utf8");
  // a partial that is missing throws here, and stops the deploy
  const done = inline(html, (url) => fs.readFileSync(path.join(SITE, url), "utf8"));
  if (done !== html) { fs.writeFileSync(at, done); pages++; }
}
console.log(`wrote ${out}: ${pages} pages with their header and footer inside`);
