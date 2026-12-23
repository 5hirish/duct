#!/usr/bin/env node
// Lays a capture out as the Duct canvas: the folder the canvas is published
// from. Reads what capture.mjs wrote to OUT and writes OUT/canvas/project/:
//
//   canvas.json                 pages, boards, notes; merged into the live one
//   Cover.dc.html               the first page: every page, by status
//   <id>.dc.html                a screen's editable board, on its workspace's page
//   Built-<id>.dc.html          the same screen at every size and theme, under it
//   asbuilt/*.webp, img/*, duct-app.css   what those boards show and link
//
// The canvas is organised like a Figma file: a cover, then one page per
// workspace that matches the app today (🟢), one page per open ticket that
// is designed and not built (🔵), designs in review (🟡), and reference
// pages. A workspace page reads top to bottom: one numbered row per
// situation at 1440, then the same screens at every size. When a ticket
// ships, its screens get captured here and its page turns 🟢: it stays, with
// its comments, as the record of why the screen looks the way it does.
//
// The canvas serves duct-app.css but none of the pictures or fonts: assets.mjs
// runs next and moves them onto the canvas's asset store.
//
//   node design/tools/layout.mjs [--from live-canvas.json] [--ds <design system url> [--ds-version <v>]] [--canvas-url <url>]
//
// --from keeps everything a person added on the canvas (notes, their own
// boards and pages, such as a ticket's): only the pages, boards and notes this
// tool owns are replaced. --ds records the design system the canvas uses, so
// its Theme menu reads Duct's tokens; --ds-version is the version its publish
// returned, which the canvas shows as the one its tokens were copied from.
// --canvas-url is where the cover's links point.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { HEADER, SIDEBAR, carriesSidebar } from "./shell.mjs";
import { themeCss } from "./tokens.mjs";

const OUT = resolve(process.env.OUT || join(tmpdir(), "duct-design"));
const PROJECT = join(OUT, "canvas", "project");
const args = process.argv.slice(2);
const opt = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : null);
const CANVAS_URL = opt("--canvas-url") || "https://claude.ai/artifact/BBDispmr2B1UYoNR3E9aCK";
const { SCREENS, VARIANTS } = await import("./screens.mjs");
const manifest = JSON.parse(readFileSync(join(OUT, "screens.json"), "utf8"));
const day = new Date(manifest.capturedAt || Date.now()).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
const commit = manifest.commit ? ` (${manifest.commit})` : "";

rmSync(PROJECT, { recursive: true, force: true });
mkdirSync(join(PROJECT, "asbuilt"), { recursive: true });
mkdirSync(join(PROJECT, "img"), { recursive: true });

// --- the workspace pages ------------------------------------------------------------
// Each page is one workspace of the app, its rows the situations in it. A
// screen missing here still lands on its group's page, in a last row, so a new
// screen is never dropped: add it to the row it belongs in.
const SHIPPED = "🟢";
const PAGES = [
  { id: "front-door", name: "Front door", group: "Front door", rows: [
    ["Sign in, invitations and agent consent", ["front-door", "invite", "authorize", "desktop-auth"]],
    ["A shared report, opened by a stranger", ["shared-report", "shared-report-report", "shared-report-gone"]],
    ["Start: audit a site", ["start", "start-found", "start-ai", "start-ai-rejected", "start-score"]],
  ] },
  { id: "home", name: "Home & Insights", group: "Work", rows: [
    ["The desk, and the command palette", ["home", "palette", "nav-sheet"]],
    ["Insights workspace: a brief", ["insights-session", "insights-focus"]],
  ] },
  { id: "canvas", name: "Canvas", rows: [
    ["A blank tab, and a session with its board", ["canvas", "canvas-session"]],
    ["Starting", ["state-canvas-start", "state-canvas-tabs", "state-canvas-from-content-studio", "state-canvas-board-empty"]],
    ["The board: arrange, connect, comment, jump", ["state-canvas-desk", "state-canvas-board-family", "state-canvas-comments", "state-canvas-frame-links"]],
    ["While Duct works, and when it fails", ["state-canvas-board-draft-page", "state-canvas-board-draft-app", "state-canvas-board-draft-fixing", "state-canvas-offline-recovery"]],
    ["What lands on the board", ["state-canvas-board-pieces", "state-canvas-board-plan", "state-canvas-board-posts", "state-canvas-board-media", "state-canvas-board-files", "state-canvas-board-videos"]],
    ["One thing, opened", ["state-designed-report-story", "state-designed-report-app", "state-designed-report-app-consent", "state-designed-report-tables", "state-brief-markdown", "state-doc-editor", "state-doc-editor-library"]],
    ["Shared by a public link", ["state-share-sheet", "state-share-sheet-blocked", "state-share-sheet-live"]],
  ] },
  { id: "seo-audit", name: "SEO Audit", rows: [
    ["The free score", ["seo-audit", "seo-audit-score"]],
    ["The report, and sharing it", ["audit-workspace", "audit-share"]],
  ] },
  { id: "changes", name: "Changes & Scheduled", rows: [
    ["Changes that wait for a yes", ["changes", "change-set"]],
    ["Scheduled", ["scheduled"]],
  ] },
  { id: "toolbox", name: "Toolbox", rows: [
    ["Your tools, and connecting one", ["toolbox", "toolbox-oauth", "toolbox-key", "toolbox-mcp"]],
  ] },
  { id: "content-studio", name: "Content Studio", group: "Content Studio", rows: [
    ["The tabs", ["content", "content-posts", "content-analytics", "content-discover", "content-library", "content-brand", "content-accounts"]],
    ["Sheets and dialogs", ["feed-sheet", "publish-post", "clone-tiktok", "format-sheet"]],
  ] },
  { id: "content-workspace", name: "Content workspace", rows: [
    ["A plan, and changes to it", ["plan-session", "plan-session-change", "plan-session-change-saved", "content-plan"]],
    ["A post, and a posted one", ["content-session", "post-view"]],
  ] },
  { id: "editor-studio", name: "Editor Studio", rows: [
    ["Your videos, a new one, and recording in Duct", ["editor-built", "editor-built-new", "editor-built-record"]],
    ["Review the cuts, then publish", ["editor-built-cut", "editor-built-publish"]],
    ["In a browser: get the desktop app", ["editor-built-web"]],
  ] },
  { id: "library", name: "Library", group: "Library", rows: [
    ["Documents", ["documents", "document"]],
    ["Activity and memory", ["activity", "memory", "project-memory"]],
  ] },
  { id: "settings", name: "Settings", group: "Settings", rows: [
    ["You: profile, models, your AI agent", ["profile", "models", "models-chatgpt-go", "agents"]],
    ["Projects and their members", ["projects", "delete-project", "project", "members"]],
    ["Usage", ["usage"]],
  ] },
];

// --- canvas geometry (canvas px) -------------------------------------------------
const GAP_X = 80; // between frames in a row
const GAP_Y = 120; // between rows
const TITLE_ROOM = 300; // a row's title1 note sits this far above it
const COVER_HEIGHT = 1120; // room for two columns of pages
const BUILT_PER_ROW = 2; // a screen at eight sizes is ~5,500px across
// How big each picture is drawn in an "Every size" board: a phone 1:1, a
// tablet or laptop at half, a wide screen at 960 across so a 4K shot does
// not take a row to itself.
const shown = (v) => (v.width > 2000 ? 960 / v.width : v.width >= 640 ? 0.5 : 1);
const PHONE_MAX = 2400; // tallest a picture is drawn: a long phone page is cut, not a strip

const boards = {};
const order = [];
const notes = {};
const owned = new Set(); // board paths this tool writes, to replace on --from
const byId = Object.fromEntries(SCREENS.map((s) => [s.id, s]));

const placed = new Set(PAGES.flatMap((p) => p.rows.flatMap(([, ids]) => ids)));
for (const id of placed) if (!byId[id]) throw new Error(`layout.mjs names a screen screens.mjs does not have: ${id}`);
for (const s of SCREENS.filter((s) => !placed.has(s.id))) {
  const page = PAGES.find((p) => p.group === s.group);
  if (!page) throw new Error(`no page for ${s.id} (group ${s.group}): add it to a row in PAGES`);
  let more = page.rows.find(([title]) => title === "Not placed yet");
  if (!more) page.rows.push((more = ["Not placed yet", []]));
  more[1].push(s.id);
  console.warn(`! ${s.id} is not in PAGES: put on ${page.name}, in a last row`);
}

let count = 0;
const ends = {}; // where each workspace page's own rows end
for (const page of PAGES) {
  let y = 0;
  let right = 0;
  let n = 0;
  // The editable boards, a row per situation.
  for (const [title, ids] of page.rows) {
    const row = ids.filter((id) => manifest.screens[id]?.board);
    if (!row.length) continue;
    n += 1;
    let x = 0;
    let tallest = 0;
    for (const id of row) {
      const s = byId[id];
      const b = manifest.screens[id].board;
      const path = `${id}.dc.html`;
      copyFileSync(join(OUT, "boards", path), join(PROJECT, path));
      boards[path] = { x, y, w: b.width, h: b.height, title: `${s.title}  (${s.route})`, page: page.id, expand: "fill", is_interactive: true };
      order.push(path);
      owned.add(path);
      x += b.width + GAP_X;
      tallest = Math.max(tallest, b.height);
    }
    notes[`ws-${page.id}-${n}`] = { x: 0, y: y - TITLE_ROOM, text: `${n} · ${title}`, kind: "title1", maxW: x - GAP_X, page: page.id };
    right = Math.max(right, x);
    y += tallest + GAP_Y + TITLE_ROOM;
  }
  // The same screens at every size, under them.
  const shots = page.rows.flatMap(([, ids]) => ids).filter((id) => Object.keys(manifest.screens[id]?.shots || {}).length > 1);
  if (shots.length) {
    n += 1;
    const titleY = y - TITLE_ROOM;
    let rowWidth = 0;
    for (let i = 0; i < shots.length; i += BUILT_PER_ROW) {
      let x = 0;
      let tallest = 0;
      for (const id of shots.slice(i, i + BUILT_PER_ROW)) {
        const s = byId[id];
        const { html, w, h } = builtBoard(s, manifest.screens[id]);
        const path = `Built-${id}.dc.html`;
        writeFileSync(join(PROJECT, path), html);
        boards[path] = { x, y, w, h, title: `Every size · ${s.title}`, page: page.id };
        order.push(path);
        owned.add(path);
        x += w + GAP_X;
        tallest = Math.max(tallest, h);
        count += 1;
      }
      rowWidth = Math.max(rowWidth, x - GAP_X);
      y += tallest + GAP_Y;
    }
    notes[`ws-${page.id}-${n}`] = { x: 0, y: titleY, text: `${n} · Every size: phone, tablet, desktop app, laptop light and dark, 4K`, kind: "title1", maxW: rowWidth, page: page.id };
    right = Math.max(right, rowWidth + GAP_X);
  }
  ends[page.id] = { y: y + TITLE_ROOM, n };
  notes[`ws-${page.id}-what`] = {
    x: right, y: 0, w: 520, fill: "blue", page: page.id,
    text:
      `Matches the app: captured from main${commit} on ${day}, against the README's story (Solo, a budgeting app, ` +
      "the week of 8–14 Sep 2026) with no live backend.\n\n" +
      "The numbered rows are editable boards: the app's own markup at 1440, light, linking its own stylesheet. " +
      "Press Play to click through; the sidebar moves between boards. The last row is pictures of the same screens at " +
      "every size and in dark.\n\n" +
      "Design the next version on a copy beside the original, or on a ticket's own page. A refresh replaces the " +
      "originals, never a copy.\n\nRefresh: design/README.md in the repo.",
  };
}

for (const f of readdirSync(join(OUT, "asbuilt"))) if (f.endsWith(".webp")) copyFileSync(join(OUT, "asbuilt", f), join(PROJECT, "asbuilt", f));
for (const f of readdirSync(join(OUT, "boards/img"))) copyFileSync(join(OUT, "boards/img", f), join(PROJECT, "img", f));
copyFileSync(join(OUT, "boards", "duct-app.css"), join(PROJECT, "duct-app.css"));

// The app's frame: every board imports one sidebar and one top bar (shell.mjs)
// rather than carrying a copy, so no board can drift from the app's. A board
// that still carries one means shell.mjs has not run on this capture.
const copies = readdirSync(join(OUT, "boards")).filter((f) => f.endsWith(".dc.html") && f !== `${SIDEBAR}.dc.html` && carriesSidebar(readFileSync(join(OUT, "boards", f), "utf8")));
if (copies.length) {
  throw new Error(`${copies.length} board(s) carry their own sidebar (${copies.slice(0, 3).join(", ")}…): run\n` +
    `  node design/tools/shell.mjs ${join(OUT, "boards")} --proposed-from <the live canvas's ${SIDEBAR}.dc.html>`);
}
// On the Components page, above the parts library.mjs draws there.
const FRAME = [
  [`${SIDEBAR}.dc.html`, `The app's sidebar · import as "${SIDEBAR}"`, 768, 900],
  [`${HEADER}.dc.html`, `The app's top bar · import as "${HEADER}"`, 1184, 56],
];
{
  const y = -(TITLE_ROOM + GAP_Y + 900);
  let x = 0;
  for (const [path, title, w, h] of FRAME) {
    if (!existsSync(join(OUT, "boards", path))) continue;
    copyFileSync(join(OUT, "boards", path), join(PROJECT, path));
    boards[path] = { x, y, w, h, title, page: "components" };
    order.push(path);
    owned.add(path);
    x += w + GAP_X;
  }
  notes["ws-frame-title"] = { x: 0, y: y - TITLE_ROOM, text: "The app's frame, in every board", kind: "title1", maxW: x - GAP_X, page: "components" };
  notes["ws-frame-how"] = {
    x, y, w: 560, fill: "orange", page: "components",
    text: "Every app board imports this sidebar and this top bar instead of carrying a copy, so a change here shows on every board, and a refresh rebuilds both from the app.\n\n" +
      `<dc-import name="${SIDEBAR}" active="Content Studio"></dc-import>\n` +
      `<dc-import name="${HEADER}" section="Content Studio" section-href="content.dc.html" page="The 12% rule"></dc-import>\n\n` +
      "A design that needs a nav item the app doesn't have yet names it in proposed=\"Editor Studio\" on its own boards; the item lives on the sidebar, hidden everywhere else. " +
      "Never paste a sidebar or top bar into a board: a copy stops following the app the day it is pasted.",
  };
}
// The theme every board links after it, from the code: library.mjs's Foundations page shows it.
writeFileSync(join(PROJECT, "duct-theme.css"), themeCss());

// --- canvas.json, merged into the live one ------------------------------------------------
const from = opt("--from");
const live = from && existsSync(from) ? JSON.parse(readFileSync(from, "utf8")) : null;
const canvas = live || {
  v: 3,
  createdOnFiles: { v: 1, at: new Date().toISOString().replace(/\.\d+Z$/, "Z") },
  title: "Duct Prototype",
  notes: {},
  designSystems: [],
};
const ds = opt("--ds");
if (ds) {
  canvas.designSystems = (canvas.designSystems || []).filter((d) => d.namespace !== "duct");
  canvas.designSystems.push({ title: "Duct Design System", namespace: "duct", artifact: ds, version: opt("--ds-version"), copiedAt: new Date().toISOString() });
}

// Pages: the cover and the workspaces are this tool's; every other page (a
// ticket's, the site's) is a person's and stays, reference pages last.
// "core" and "built" were this tool's two pages before workspaces had their own.
const OWNED_PAGES = new Set(["cover", "core", "built", ...PAGES.map((p) => p.id)]);
const theirs = (canvas.pages || []).filter((p) => !OWNED_PAGES.has(p.id));
const reference = (p) => /^(🌐|📐|🧱|📚|🗄|🎨|🧩)/.test(p.name);
canvas.pages = [
  { id: "cover", name: "📌 Cover" },
  ...PAGES.map((p) => ({ id: p.id, name: `${SHIPPED} ${p.name}` })),
  ...theirs.filter((p) => !reference(p) && p.name.startsWith(SHIPPED)),
  ...theirs.filter((p) => !reference(p) && !p.name.startsWith(SHIPPED)),
  ...theirs.filter(reference),
];
// The frame's boards sit on the Components page, which library.mjs fills.
if (!canvas.pages.some((p) => p.id === "components")) canvas.pages.push({ id: "components", name: "🧩 Components · import them, don't redraw them" });
canvas.launch = { view: "canvas", page: "cover" };

const keptBoards = Object.fromEntries(Object.entries(canvas.boards || {}).filter(([p, b]) => !isOwned(p, b)));
// A person's board left on a page that is gone (the old "core") is kept, on a page of its own.
const known = new Set(canvas.pages.map((p) => p.id));
const stray = Object.values(keptBoards).filter((b) => !known.has(b.page));
if (stray.length) {
  canvas.pages.push({ id: "unsorted", name: "🗄 Unsorted · boards whose page went" });
  for (const b of stray) b.page = "unsorted";
  console.warn(`! ${stray.length} board(s) on a page that is gone: moved to 🗄 Unsorted`);
}
// A person's boards on a workspace page (a moment the capture cannot reach, a
// copy being designed) go in one last row under the page's own, in the order
// they were in, so a refresh that grows the page never lands on them.
for (const page of PAGES) {
  const extra = Object.entries(keptBoards).filter(([, b]) => b.page === page.id).sort(([, a], [, b]) => a.y - b.y || a.x - b.x);
  if (!extra.length) continue;
  const { y, n } = ends[page.id];
  let x = 0;
  for (const [, b] of extra) {
    b.x = x;
    b.y = y;
    x += b.w + GAP_X;
  }
  notes[`ws-${page.id}-drawn`] = { x: 0, y: y - TITLE_ROOM, text: `${n + 1} · Drawn beside the app: moments a capture cannot reach, and copies being designed`, kind: "title1", maxW: x - GAP_X, page: page.id };
}
const keptNotes = Object.fromEntries(
  Object.entries(canvas.notes || {}).filter(([id, n]) => !isOwnedNote(id) && (known.has(n.page) || n.page === "unsorted")),
);

// The cover lists every page with its status and how many boards it holds.
const allBoards = { ...boards, ...keptBoards };
boards["Cover.dc.html"] = { x: 0, y: 0, w: 1440, h: COVER_HEIGHT, title: "Start here", page: "cover" };
owned.add("Cover.dc.html");
writeFileSync(join(PROJECT, "Cover.dc.html"), coverBoard(canvas.pages, allBoards, canvas.designSystems?.find((d) => d.namespace === "duct")?.artifact));

canvas.boards = { ...boards, ...keptBoards };
canvas.order = ["Cover.dc.html", ...order, ...(canvas.order || []).filter((p) => keptBoards[p])];
canvas.notes = { ...keptNotes, ...notes };
writeFileSync(join(PROJECT, "canvas.json"), JSON.stringify(canvas, null, 1));
console.log(`canvas: ${PAGES.length} workspace pages, ${order.length} boards (${order.length - count} editable, ${count} at every size) → ${PROJECT}`);

// --- helpers --------------------------------------------------------------------------

function isOwned(path, b) {
  if (owned.has(path)) return true;
  // A screen dropped from screens.mjs leaves its old board behind otherwise.
  return /^Built-/.test(path) || path === "Cover.dc.html" || SCREENS.some((s) => `${s.id}.dc.html` === path);
}

function isOwnedNote(id) {
  // ws-* and cover are this tool's; coreWhat, builtHow and the group titles
  // were, when the canvas had one "core" and one "built" page.
  return /^ws-|^cover/.test(id) || /^(coreWhat|builtHow)$/.test(id) ||
    /^(core|built)-(front-door|work|content-studio|library|settings)$/.test(id);
}

function coverBoard(pages, all, dsUrl) {
  const STATUS = [
    ["🟢", "Shipped: matches the app", "#2f8f4e", false],
    ["record", "Shipped tickets: the designs behind them", "#2f8f4e", false],
    ["🔵", "Tickets, designed and not built: one page each", "#3567c8", false],
    ["🟡", "In review", "#c98a12", false],
    ["ref", "Reference", "#7a7168", true],
  ];
  const statusOf = (p) => {
    const status = STATUS.find(([e]) => p.name.startsWith(e))?.[0] || "ref";
    return status === SHIPPED && !OWNED_PAGES.has(p.id) ? "record" : status;
  };
  const boardsOn = (id) => Object.values(all).filter((b) => b.page === id).length;
  const label = (p) => p.name.replace(/^\S+\s/, "");
  const link = (href, name, note) =>
    `<li style="border-bottom: 1px solid #ece6dd"><a href="${esc(href)}" target="_top" style="display: flex; align-items: baseline; justify-content: space-between; gap: 12px; padding: 10px 0; font-size: 16px; font-weight: 500; color: #29241f; text-decoration: none"><span>${esc(name)}</span><span style="font-size: 13px; font-weight: 400; color: #6f665c; white-space: nowrap">${esc(note)}</span></a></li>`;
  const groups = STATUS.map(([e, title, color, square]) => {
    const list = pages.filter((p) => p.id !== "cover" && statusOf(p) === e);
    const items = list.map((p) => link(`${CANVAS_URL}#page-${p.id}`, label(p), `${boardsOn(p.id)} boards`));
    if (e === "ref" && dsUrl) items.push(link(dsUrl, "Design system: tokens, components, brand book", "its own canvas"));
    if (!items.length) return "";
    return `<section style="display: flex; flex-direction: column; gap: 10px; break-inside: avoid; margin-bottom: 28px">
<h2 style="margin: 0; display: flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 600; color: #6f665c"><span style="width: 9px; height: 9px; flex: none; border-radius: ${square ? "2px" : "50%"}; background: ${color}"></span>${esc(title)}</h2>
<ul style="margin: 0; padding: 0; list-style: none; border-top: 1px solid #ece6dd">
${items.join("\n")}
</ul>
</section>`;
  }).join("\n");
  const legend = STATUS.map(([, title, color, square]) =>
    `<span style="display: inline-flex; align-items: center; gap: 8px"><span style="width: 9px; height: 9px; border-radius: ${square ? "2px" : "50%"}; background: ${color}"></span>${esc(title.split(":")[0].split(",")[0])}</span>`).join("");
  const step = (k, text) =>
    `<li style="display: flex; gap: 14px"><span style="width: 26px; flex: none; font-size: 13px; font-weight: 600; color: #b4541c; padding-top: 2px">${k}</span><span>${text}</span></li>`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Duct design canvas: start here</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
<link href="https://fonts.googleapis.com/css2?family=DM+Sans:opsz,wght@9..40,400..700&amp;display=swap" rel="stylesheet">
<style>
body{margin:0}
a:hover span:first-child{color:#b4541c}
</style>
</helmet>
<div style="width: 1440px; height: ${COVER_HEIGHT}px; box-sizing: border-box; padding: 72px 80px; display: grid; grid-template-columns: 500px 1fr; gap: 88px; background: #faf8f5; color: #29241f; font-family: 'DM Sans', ui-sans-serif, system-ui, sans-serif">
<div style="display: flex; flex-direction: column; gap: 36px">
<div style="display: flex; flex-direction: column; gap: 14px">
<span style="font-size: 13px; font-weight: 600; color: #b4541c; letter-spacing: 0.02em">Duct · design canvas</span>
<h1 style="margin: 0; font-size: 54px; line-height: 1.04; font-weight: 700; letter-spacing: -0.02em">The app as built, and what comes next</h1>
<p style="margin: 0; font-size: 18px; line-height: 1.55; color: #4a433b">One page per workspace. A green page matches the app today, captured from main${esc(commit)} on ${esc(day)}. A blue page is one ticket's design, not built yet: when it ships, its screens are captured onto their green page, and the ticket's page turns green and stays as the record.</p>
</div>
<div style="display: flex; flex-direction: column; gap: 12px">
<h2 style="margin: 0; font-size: 13px; font-weight: 600; color: #6f665c">How to read a page</h2>
<ul style="margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 10px; font-size: 16px; line-height: 1.5; color: #4a433b">
${step("1", "One numbered row per situation, its title above it, left to right.")}
${step("▶", "The boards are the app's own markup: press Play and click through.")}
${step("↓", "The last row is the same screens at every size, phone to 4K, and in dark.")}
${step("+", `Design on a copy beside the original, or on a ticket's page, from the <a href="${esc(CANVAS_URL)}#page-components" target="_top" style="color: #b4541c">Components</a>. A refresh replaces originals only.`)}
${step("◐", `The look is one file, drawn on <a href="${esc(CANVAS_URL)}#page-foundations" target="_top" style="color: #b4541c">Foundations</a>: change a colour in it and every board follows.`)}
${step("☺", `Every design is for one of three people: <a href="${esc(CANVAS_URL)}#page-personas" target="_top" style="color: #b4541c">Personas</a>. Name them in the board's title.`)}
</ul>
</div>
<div style="margin-top: auto; display: flex; flex-wrap: wrap; gap: 8px 20px; font-size: 13px; color: #6f665c">${legend}<span>Updated ${esc(day)}</span></div>
</div>
<nav aria-label="Pages" style="columns: 2; column-gap: 48px">
${groups}
</nav>
</div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"$preview":{"width":1440,"height":${COVER_HEIGHT}}}'>
class Component extends DCLogic {
renderVals() { return {}; }
}
</script>
</body>
</html>
`;
}

function builtBoard(screen, entry) {
  const PAD = 48;
  const GAP = 40;
  // Smallest to widest, so a row reads as the screen growing.
  const figures = [...VARIANTS].sort((a, b) => a.width - b.width || (a.theme === "dark") - (b.theme === "dark")).filter((v) => entry.shots[v.id]).map((v) => {
    const shot = entry.shots[v.id];
    const k = shown(v);
    const w = Math.round(shot.width * k);
    const h = Math.min(Math.round(shot.height * k), PHONE_MAX);
    return { v, shot, w, h };
  });
  const width = PAD * 2 + figures.reduce((a, f) => a + f.w, 0) + GAP * (figures.length - 1);
  const tallest = Math.max(...figures.map((f) => f.h));
  const height = PAD * 2 + 110 + tallest + 64;
  const route = screen.route;
  const fig = (f) => `<figure style="margin: 0; width: ${f.w}px; display: flex; flex-direction: column; gap: 10px">
<img src="asbuilt/${f.shot.file}" alt="As built: ${esc(screen.title)}, ${esc(f.v.label)}" style="width: ${f.w}px; height: ${f.h}px; display: block; object-fit: cover; object-position: top; border-radius: ${f.v.width < 640 ? 28 : 10}px; box-shadow: 0 0 0 1px rgba(40,30,20,0.14), 0 12px 32px rgba(40,30,20,0.10)">
<figcaption style="font-size: 17px; line-height: 1.3; color: #3b342c"><span style="font-weight: 600">${esc(f.v.label)}</span>${f.shot.cut ? `<br><span style="font-size: 13px; color: #6f665c">cut at ${f.shot.height}px; the page runs on</span>` : ""}</figcaption>
</figure>`;
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>As built: ${esc(screen.title)}</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
<link href="https://fonts.googleapis.com/css2?family=DM+Sans:opsz,wght@9..40,400..700&amp;display=swap" rel="stylesheet">
<style>
body{margin:0}
</style>
</helmet>
<div style="width: ${width}px; height: ${height}px; box-sizing: border-box; padding: ${PAD}px; background: #f6f3ee; font-family: 'DM Sans', ui-sans-serif, system-ui, sans-serif; color: #29241f; display: flex; flex-direction: column; gap: 0">
<header style="height: 110px; display: flex; flex-direction: column; gap: 6px">
<h1 style="margin: 0; font-size: 44px; font-weight: 700; letter-spacing: -0.02em">${esc(screen.title)}</h1>
<p style="margin: 0; font-size: 18px; color: #6f665c">As built · ${esc(route)} · rendered from the app on main${esc(commit)}, ${esc(day)}</p>
</header>
<div style="display: flex; flex-direction: row; gap: ${GAP}px; align-items: flex-start">
${figures.map(fig).join("\n")}
</div>
</div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"$preview":{"width":${width},"height":${height}}}'>
class Component extends DCLogic {
renderVals() { return {}; }
}
</script>
</body>
</html>
`;
  return { html, w: width, h: height };
}

function esc(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
}
