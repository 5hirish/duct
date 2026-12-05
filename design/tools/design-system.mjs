#!/usr/bin/env node
// The Duct Design System's files, from the code. Writes OUT/design-system/project/:
//
//   tokens.json                      every colour token in both themes, read from
//                                    app/src/app/styles (tokens.css, theme.css,
//                                    onboarding.css), plus type, spacing, radii
//   components/bundle.css            the app's stylesheet (capture.mjs's), minus
//                                    the token values tokens.json now owns
//   components/<Comp>/preview.html   the component as the app renders it in
//                                    /preview, as static markup
//   components/<Comp>/README.md      its rule, parsed from app/DESIGN.md's canon
//   assets/<Group>/*                 logos, mosaic panels, connector marks
//   assets.json                      those files' sizes and types, for the index
//
// The system's brand book (README.md), its cover and its index are kept in the
// artifact, not here: the book is condensed by hand from app/DESIGN.md, which
// stays the source when the two disagree.
//
//   node design/tools/capture.mjs            # first: it writes the stylesheet
//   node design/tools/design-system.mjs      # needs the app's dev server for /preview
//   node design/tools/design-system.mjs --blobs blobs.json   # after the uploads: point
//                                            # previews' images at the uploaded copies
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, extname, join, resolve } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { colorNames, tokens } from "./tokens.mjs";

const REPO = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const OUT = resolve(process.env.OUT || join(tmpdir(), "duct-design"));
const DS = join(OUT, "design-system", "project");
const APP = process.env.APP || "http://localhost:3003";
const args = process.argv.slice(2);
const blobsFile = args.includes("--blobs") ? args[args.indexOf("--blobs") + 1] : null;
const MIME = { ".svg": "image/svg+xml", ".webp": "image/webp", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif" };
const FONTS = "https://fonts.googleapis.com/css2?family=DM+Sans:ital,opsz,wght@0,9..40,100..1000;1,9..40,100..1000&family=JetBrains+Mono:ital,wght@0,100..800;1,100..800&display=swap";

if (blobsFile) {
  pointImagesAtUploads(JSON.parse(readFileSync(blobsFile, "utf8")));
  process.exit(0);
}

mkdirSync(join(DS, "components"), { recursive: true });

// --- tokens: tokens.mjs reads them from the code ---------------------------------------
writeFileSync(join(DS, "tokens.json"), JSON.stringify(tokens, null, 2));
console.log(`tokens: ${tokens.color.tokens.length} colours × 2 themes, ${tokens.type.groups.reduce((a, g) => a + g.styles.length, 0)} type styles`);

// --- bundle.css -----------------------------------------------------------------------
// One source for every value: a token tokens.json declares is taken out of the
// :root and .dark blocks here, so a value changed on the system's page wins.
const captured = join(OUT, "boards", "duct-app.css");
if (!existsSync(captured)) throw new Error(`no ${captured}: run capture.mjs first`);
const owned = new Set(colorNames);
const css = readFileSync(captured, "utf8")
  .replace(/^\/\*[\s\S]*?\*\/\n/, "")
  // The boards carry the app's font files; the system loads the same families
  // from Google Fonts (FONTS) and has no img/ folder to point a face at.
  .replace(/@font-face\s*\{[^}]*url\(["']?img\/[^}]*\}/g, "")
  // Nested too: the compiler repeats each block inside @supports (color: lab())
  // with lab() values, and those would win over the system's tokens.css.
  .replace(/(^|\n)([ \t]*)(:root|\.dark)\s*\{([^{}]*)\}/g, (m, lead, indent, sel, body) => {
    const kept = body.split(";").filter((d) => {
      const name = /^\s*--([A-Za-z0-9-]+)\s*:/.exec(d)?.[1];
      return !(name && owned.has(name));
    }).join(";");
    return `${lead}${indent}${sel} {${kept}}`;
  });
writeFileSync(join(DS, "components", "bundle.css"),
  `@import url("${FONTS}");\n/* Duct app stylesheet, captured by design/tools/capture.mjs; the token values live in tokens.json. */\n` +
  // The app hangs DM Sans and JetBrains Mono on next/font's class; the system's
  // families take those two variables instead (tokens.json type.families).
  `${css}\n`);

// --- assets ----------------------------------------------------------------------------
const ASSET_GROUPS = {
  Logos: [join(REPO, "app/src/app/icon.svg"), join(REPO, "app/src/app/apple-icon.svg")],
  Mosaic: readdirSync(join(REPO, "app/public/art/mosaic")).filter((f) => f.endsWith(".webp")).map((f) => join(REPO, "app/public/art/mosaic", f)),
  // icon.svg in there is Duct's own mark again, already under Logos.
  Connectors: readdirSync(join(REPO, "app/public/icons")).filter((f) => f.endsWith(".svg") && f !== "icon.svg").map((f) => join(REPO, "app/public/icons", f)),
};
const GROUP_README = {
  Logos: "# Logos\n\nThe app icon: a navy (`navy`) rounded square with a white Georgia \"d\" and the orange (`orange`) dot. `icon.svg` for every size, `apple-icon.svg` for the home screen. Fixed inks: never recolour them. The wordmark has no file: it is \"duct\" set lowercase in the `serif` family (`wordmark` style) followed by a dot in `orange`.\n",
  Mosaic: "# Mosaic\n\nThe threshold panels, the app's one illustration system: square Roman mosaics, generated from masters in the repository, never hand-edited. One per screen, where someone arrives, never below 240px, always `aria-hidden` with the real heading as text beside it. `fons` front door · `salve` first run · `nihil` empty · `otium` all caught up · `fractum` something broke · `cdiv` 404 · `cave-canem` 403.\n",
  Connectors: "# Connectors\n\nThe vendors' own marks, as the Toolbox, the desk and the activity rows show them: a mark on a tile tells where an item came from before it is read. Full colour as the vendor draws it; never recoloured, never a substitute for the vendor's name in text. Trademarks of their owners.\n",
  Images: "# Images\n\nPictures the component previews show.\n",
};
const assets = [];
for (const [group, files] of Object.entries(ASSET_GROUPS)) {
  mkdirSync(join(DS, "assets", group), { recursive: true });
  for (const f of files) {
    copyFileSync(f, join(DS, "assets", group, basename(f)));
    writeFileSync(join(DS, "assets", group, "README.md"), GROUP_README[group]);
    assets.push({ group, name: basename(f), path: `assets/${group}/${basename(f)}`, size: statSync(f).size, type: MIME[extname(f)] });
  }
}
writeFileSync(join(OUT, "design-system", "assets.json"), JSON.stringify(assets, null, 1));
console.log(`assets: ${assets.length} files in ${Object.keys(ASSET_GROUPS).length} groups`);

// --- components ----------------------------------------------------------------------------
const { COMPONENTS } = await import("./components.mjs");
const canon = parseCanon(readFileSync(join(REPO, "app/DESIGN.md"), "utf8"));
const req = createRequire(import.meta.url);
const { chromium } = req(req.resolve("playwright", { paths: [process.env.PLAYWRIGHT_FROM || join(REPO, "site")] }));
const browser = await chromium.launch({ headless: true });
const images = new Set();
try {
  const context = await browser.newContext({ viewport: { width: 760, height: 900 }, colorScheme: "light" });
  await context.route("**/*", (route) => {
    const u = new URL(route.request().url());
    if (u.pathname.startsWith("/ingest")) return route.abort();
    return ["localhost", "127.0.0.1"].includes(u.hostname) ? route.continue() : route.abort();
  });
  const page = await context.newPage();
  for (const c of COMPONENTS) {
    mkdirSync(join(DS, "components", c.name), { recursive: true });
    const rows = canon.filter((r) => c.canon?.includes(r.job));
    writeFileSync(join(DS, "components", c.name, "README.md"), readme(c, rows));
    if (!c.scene) continue;
    await page.goto(`${APP}/preview/frame?scene=${c.scene}&surface=inline&theme=light`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => window.__preview?.ready === true, null, { timeout: 30000 }).catch(() => {});
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(500);
    const snap = await page.evaluate(specimen);
    snap.images.forEach((src) => images.add(src));
    const html = snap.html.replace(/__IMG\[(.+?)\]__/g, (_, src) => `__ASSET[${basename(new URL(src).pathname)}]__`);
    const height = Math.min(Math.max(Math.ceil(snap.height) + 48, 80), 1200);
    writeFileSync(join(DS, "components", c.name, "preview.html"),
      `<!-- @dsCard group="${c.group}" height=${height} subtitle="${c.subtitle || ""}" -->
<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>${c.name} — preview</title></head>
<body class="bg-background font-sans text-foreground antialiased" style="margin: 0">
<div style="padding: 24px"><div style="position: relative">
${snap.html.includes("__IMG[") ? html : snap.html}
</div></div>
</body>
</html>
`);
    console.log(`✓ ${c.name} (${c.scene}) ${Math.round(snap.html.length / 1024)} KB`);
  }
} finally {
  await browser.close();
}
// Images a preview shows that are not already an asset: copied into Images.
for (const src of images) {
  const name = basename(new URL(src).pathname);
  if (assets.some((a) => a.name === name)) continue;
  mkdirSync(join(DS, "assets", "Images"), { recursive: true });
  const res = await fetch(src).catch(() => null);
  if (!res?.ok) continue;
  const buf = Buffer.from(await res.arrayBuffer());
  writeFileSync(join(DS, "assets", "Images", name), buf);
  assets.push({ group: "Images", name, path: `assets/Images/${name}`, size: buf.length, type: MIME[extname(name)] });
}
writeFileSync(join(OUT, "design-system", "assets.json"), JSON.stringify(assets, null, 1));

// --- helpers ---------------------------------------------------------------------------------

// Runs in the frame: the specimen as static markup. Radix portals (an open
// menu, popover or tooltip) live at the end of <body>; each is moved into the
// specimen at the place it was drawn, so the preview shows it open.
function specimen() {
  const host = document.querySelector("[data-preview-content]");
  const box = host.getBoundingClientRect();
  const clone = host.cloneNode(true);
  const portals = [...document.body.children].filter((el) =>
    el !== host && !el.contains(host) && el.matches("[data-radix-popper-content-wrapper], [role='dialog'], [role='alertdialog'], [data-slot$='-portal'], div[data-state='open']"));
  let bottom = host.scrollHeight;
  for (const p of portals) {
    const r = p.getBoundingClientRect();
    const c = p.cloneNode(true);
    c.setAttribute("style", `${c.getAttribute("style") || ""}; position: absolute; left: ${Math.round(r.left - box.left)}px; top: ${Math.round(r.top - box.top)}px; transform: none; width: ${Math.round(r.width)}px`);
    clone.appendChild(c);
    bottom = Math.max(bottom, r.bottom - box.top);
  }
  clone.querySelectorAll("script, style, link, noscript, template").forEach((n) => n.remove());
  const walker = document.createTreeWalker(clone, NodeFilter.SHOW_COMMENT);
  const dead = [];
  while (walker.nextNode()) dead.push(walker.currentNode);
  dead.forEach((n) => n.remove());
  const images = [];
  clone.querySelectorAll("img").forEach((img) => {
    let url = new URL(img.getAttribute("src"), location.href);
    if (url.pathname === "/_next/image" && url.searchParams.get("url")) url = new URL(url.searchParams.get("url"), location.href);
    if (url.protocol === "data:") return;
    images.push(url.href);
    img.setAttribute("src", `__IMG[${url.href}]__`);
    for (const a of ["srcset", "sizes", "loading", "decoding", "fetchpriority", "data-nimg"]) img.removeAttribute(a);
  });
  clone.querySelectorAll("*").forEach((el) => {
    for (const a of [...el.attributes]) if (/^on/i.test(a.name)) el.removeAttribute(a.name);
  });
  clone.querySelectorAll("a[href]").forEach((a) => a.setAttribute("href", "#"));
  return { html: clone.innerHTML.trim(), height: bottom, images };
}

function readme(c, rows) {
  const lines = [`# ${c.name}`, "", c.summary, ""];
  for (const r of rows) {
    const end = (t) => (/[.!?)`]$/.test(t) ? t : `${t}.`);
    lines.push(`**${r.job}.** ${end(r.canonical)}`, "");
    if (r.retire && r.retire !== "—") lines.push(`*Retire on touch:* ${end(r.retire)}`, "");
  }
  if (c.notes) lines.push(c.notes, "");
  lines.push(`**In the code:** ${c.source.map((s) => `\`${s}\``).join(", ")}.${c.scene ? ` Live, every variant: \`/preview\` → \`${c.scene}\`.` : ""}`, "");
  if (c.scene) lines.push("*The preview is a static rendition: the component's own markup, captured from the app's `/preview`, styled by the app's stylesheet.*", "");
  return lines.join("\n");
}

function parseCanon(markdown) {
  const SECTION = "## Canon — one pattern per job";
  const start = markdown.indexOf(SECTION);
  if (start === -1) return [];
  const rest = markdown.slice(start + SECTION.length);
  const end = rest.indexOf("\n---");
  const rows = [];
  for (const line of (end === -1 ? rest : rest.slice(0, end)).split("\n")) {
    const t = line.trim();
    if (!t.startsWith("|") || /^\|[\s|:-]+\|$/.test(t)) continue;
    const [job, canonical, retire] = t.slice(1, -1).split("|").map((s) => s.trim());
    if (job && job !== "Job") rows.push({ job, canonical, retire });
  }
  return rows;
}

function pointImagesAtUploads(blobs) {
  for (const name of readdirSync(join(DS, "components"))) {
    const f = join(DS, "components", name, "preview.html");
    if (!existsSync(f)) continue;
    const html = readFileSync(f, "utf8").replace(/__ASSET\[(.+?)\]__/g, (m, file) => (blobs[file] ? blobs[file] : m));
    writeFileSync(f, html);
  }
  console.log("previews point at the uploaded images");
}
