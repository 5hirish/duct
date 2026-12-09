// The three people Duct is for, as boards on the design canvas.
//
// docs/personas/ is the source: who each person is, what hurts, their words,
// the moments that decide whether they stay, and a role-play brief. A design
// is judged against one of them, so the canvas carries them on a page of its
// own, beside the screens, for a person and for an agent designing there.
// Rendered from the Markdown, never retyped: edit the doc, run this again.
//
//   node design/tools/personas.mjs [--from <live canvas.json>] [--canvas-url <url>]
//
// Writes OUT/personas/project/: one board per persona plus an overview (the
// README's table and how to use them), and, with --from, that canvas.json
// with the 📚 Personas page put in (every other page, board and note kept).
// Publish the boards and canvas.json to the canvas with the Artifact tool.
// layout.mjs keeps the page: it owns only the cover and the workspace pages.

import { createRequire } from "node:module";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const req = createRequire(import.meta.url);
const { marked } = req(req.resolve("marked", { paths: [join(REPO, "app")] }));
const { chromium } = req(req.resolve("playwright", { paths: [process.env.PLAYWRIGHT_FROM || join(REPO, "site")] }));

const OUT = resolve(process.env.OUT || join(tmpdir(), "duct-design"));
const PROJECT = join(OUT, "personas", "project");
const args = process.argv.slice(2);
const opt = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : null);
const CANVAS_URL = opt("--canvas-url") || "https://claude.ai/artifact/BBDispmr2B1UYoNR3E9aCK";
const SOURCE = "docs/personas";
const GITHUB = "https://github.com/5hirish/duct/blob/main";

const PAGE = { id: "personas", name: "📚 Personas · who every design is for" };
const WIDTH = 1200;
const GAP_X = 80;
// Overview first, then the three in the README's order.
const BOARDS = [
  { file: "README.md", board: "personas.dc.html", title: "Who Duct is for: the three, side by side", overview: true },
  { file: "solo-founder.md", board: "persona-solo.dc.html", title: "Priya, the solo founder (solo)" },
  { file: "small-team.md", board: "persona-team.dc.html", title: "The Northside team (team)" },
  { file: "marketer.md", board: "persona-marketer.dc.html", title: "Sam, the marketer (marketer)" },
];
const boardFor = Object.fromEntries(BOARDS.map((b) => [b.file, b.board]));

rmSync(PROJECT, { recursive: true, force: true });
mkdirSync(PROJECT, { recursive: true });

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: WIDTH, height: 900 } });
const boards = {};
let x = 0;
for (const b of BOARDS) {
  const md = readFileSync(join(REPO, SOURCE, b.file), "utf8");
  const body = render(b.overview ? overview(md) : md);
  const updated = md.match(/\*\*Updated:\*\*\s*([\d-]+)/)?.[1] || "";
  // Measured, not guessed: a board's frame is the page's own height.
  await page.setContent(board(b, body, updated, 0).replace('<script src="./support.js"></script>', ""));
  await page.evaluate(() => document.fonts.ready);
  const h = Math.ceil(await page.evaluate(() => document.querySelector("article").getBoundingClientRect().height));
  writeFileSync(join(PROJECT, b.board), board(b, body, updated, h));
  boards[b.board] = { x, y: 0, w: WIDTH, h, title: b.title, page: PAGE.id };
  x += WIDTH + GAP_X;
}
await browser.close();

const notes = {
  "personas-how": {
    x: 0, y: -340, w: 560, fill: "orange", page: PAGE.id,
    text: "Every design names one of these three: put solo, team or marketer in its board's title. Before you call a design done, walk it as that person (each page ends with a role-play brief). Rendered from docs/personas/ by design/tools/personas.mjs: change the doc, not the board.",
  },
};

if (opt("--from")) {
  const canvas = JSON.parse(readFileSync(opt("--from"), "utf8"));
  const mine = new Set(Object.keys(boards));
  for (const [p, b] of Object.entries(canvas.boards || {})) if (b.page === PAGE.id && !mine.has(p)) delete canvas.boards[p];
  canvas.boards = { ...canvas.boards, ...boards };
  canvas.order = [...(canvas.order || []).filter((p) => !mine.has(p)), ...mine];
  canvas.notes = { ...Object.fromEntries(Object.entries(canvas.notes || {}).filter(([id]) => !id.startsWith("personas-"))), ...notes };
  // The first reference page, after the cover, the workspaces and the tickets
  // (layout.mjs keeps reference pages last, in their order).
  const pages = (canvas.pages || []).filter((p) => p.id !== PAGE.id);
  const firstRef = pages.findIndex((p) => /^(🌐|📐|🧱|📚|🗄)/.test(p.name));
  pages.splice(firstRef < 0 ? pages.length : firstRef, 0, PAGE);
  canvas.pages = pages;
  writeFileSync(join(PROJECT, "canvas.json"), JSON.stringify(canvas, null, 1));
}
console.log(`personas: ${BOARDS.length} boards → ${PROJECT}${opt("--from") ? " (+ canvas.json)" : ""}`);

// --- helpers --------------------------------------------------------------------------

// The README, cut to what a designer reaches for: the lead, the table and how
// to use them. Where the evidence comes from stays in the doc, a link away.
function overview(md) {
  const end = md.indexOf("## Where the evidence comes from");
  return (end > 0 ? md.slice(0, end) : md) + `\nThe evidence behind every pain, and how to rerun the research: [docs/personas/README.md](${GITHUB}/${SOURCE}/README.md).\n`;
}

function render(md) {
  const html = marked.parse(md.replace(/^\*\*Author:\*\*.*\n/m, ""), { gfm: true });
  return html
    // A persona's page links to the others: on the canvas, to their boards.
    .replace(/href="([\w-]+\.md)"/g, (m, f) =>
      boardFor[f] ? `href="${CANVAS_URL}#artboard-${boardFor[f].replace(/\.dc\.html$/, "")}" target="_top"` : `href="${GITHUB}/${SOURCE}/${f}" target="_blank"`)
    .replace(/href="(\.\.\/[^"]+)"/g, (m, rel) => `href="${GITHUB}/${join(SOURCE, rel)}" target="_blank"`)
    .replace(/href="(https?:[^"]+)"(?! target)/g, 'href="$1" target="_blank"')
    // A board is a template: text that looks like one of its holes must stay text.
    .replace(/\{\{/g, "&#123;&#123;");
}

function board(b, body, updated, h) {
  const stamp = `From ${SOURCE}/${b.file}${updated ? `, updated ${updated}` : ""}`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${esc(b.title)}</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
<link href="https://fonts.googleapis.com/css2?family=DM+Sans:opsz,wght@9..40,400..700&amp;display=swap" rel="stylesheet">
<style>
body{margin:0}
.p{font-family:'DM Sans',ui-sans-serif,system-ui,sans-serif;color:#29241f;font-size:16px;line-height:1.55}
.p h1{margin:0 0 20px;font-size:40px;line-height:1.1;font-weight:700;letter-spacing:-0.015em}
.p h2{margin:40px 0 12px;font-size:22px;line-height:1.25;font-weight:700}
.p p{margin:0 0 14px;max-width:880px;color:#3d372f}
.p p:first-of-type strong{color:#29241f}
.p blockquote{margin:20px 0 24px;padding:18px 24px;border-radius:12px;background:#f3ece2;font-size:19px;line-height:1.5}
.p blockquote p{margin:0;color:#29241f}
.p table{width:100%;border-collapse:collapse;margin:8px 0 20px;font-size:14.5px;line-height:1.45}
.p th,.p td{text-align:left;vertical-align:top;padding:10px 14px 10px 0;border-bottom:1px solid #e6ded3}
.p th{font-size:13px;font-weight:600;color:#6f665c}
.p td strong{font-weight:600}
.p ol,.p ul{margin:0 0 16px;padding-left:22px;max-width:880px}
.p li{margin:0 0 8px}
.p pre{margin:8px 0 0;padding:20px 22px;border-radius:12px;background:#29241f;color:#f6f1ea;white-space:pre-wrap;font:14px/1.6 ui-monospace,SFMono-Regular,Menlo,monospace}
.p code{font:0.92em ui-monospace,SFMono-Regular,Menlo,monospace;background:#f0e9df;padding:1px 5px;border-radius:5px}
.p pre code{background:none;padding:0;font:inherit}
.p a{color:#b4541c}
.p a:hover{color:#8a3d12}
</style>
</helmet>
<article class="p" style="width: ${WIDTH}px; min-height: ${h}px; box-sizing: border-box; padding: 64px 72px 56px; background: #faf8f5">
<p style="margin: 0 0 16px; font-size: 13px; font-weight: 600; letter-spacing: 0.02em; color: #b4541c">Duct · ${b.overview ? "personas" : "persona"}</p>
${body}
<p style="margin: 32px 0 0; font-size: 13px; color: #6f665c">${esc(stamp)} · rendered by design/tools/personas.mjs</p>
</article>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"$preview":{"width":${WIDTH},"height":${h}}}'>
class Component extends DCLogic {
renderVals() { return {}; }
}
</script>
</body>
</html>
`;
}

function esc(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
