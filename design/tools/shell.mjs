#!/usr/bin/env node
// The app's frame, once. Every app screen sits in the same sidebar and top bar,
// and each board used to carry its own copy of both. Copies drift: on
// 2026-12-05 the canvas held four different sidebars, twenty Editor Studio
// boards sat on one frozen copy, and a design drawn on a stale copy is a design
// of an app that no longer exists. So the frame is two parts beside the boards,
// and every board imports them:
//
//   app-sidebar.dc.html  the sidebar. `active` names the item that is lit;
//                        `proposed` lists nav items a ticket's design adds
//                        before the app has them ("Editor Studio").
//   app-header.dc.html   the top bar. `section`, `subsection` and `page` are its
//                        breadcrumb trail; each section takes a `-href` board.
//
// Both are cut from a board capture.mjs has just written, so every refresh
// rebuilds them from the app and a board keeps only what is its own.
//
//   node design/tools/shell.mjs <dir> [--out <dir>] [--proposed-from <app-sidebar.dc.html>]
//
// rewrites each board in <dir> that still carries its own copy (in place, or
// into --out with the parts). capture.mjs runs it on its boards; run it on a
// download of the live canvas to convert boards people drew. A copy that is
// not the app's any more is reported as stale and replaced: that is the point.
// --proposed-from keeps the proposed nav items of the live canvas's sidebar.
//
// expand() renders a board's imports as plain markup, for board-check, which
// renders boards without the canvas's runtime.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { SCREENS } from "./screens.mjs";

export const SIDEBAR = "app-sidebar";
export const HEADER = "app-header";
const SCREEN_BOARDS = new Set(SCREENS.map((s) => `${s.id}.dc.html`));

// An opening tag, quotes respected: a class like [&>svg] may hold a ">".
const ATTRS = `(?:[^>"']|"[^"]*"|'[^']*')*`;
const TAG = new RegExp(`<(/?)([a-zA-Z][\\w-]*)${ATTRS}>`, "g");
const SIDEBAR_OPEN = new RegExp(`<div\\b${ATTRS}\\sdata-slot="sidebar"${ATTRS}>`);
// The class names it: a lookahead, as the name sits inside a quoted value.
const HEADER_OPEN = new RegExp(`<header\\b(?=[^>]*\\bapp-header\\b)${ATTRS}>`);
const MENU_BUTTON = new RegExp(`<(?:a|button)\\b${ATTRS}\\sdata-sidebar="menu-button"${ATTRS}>`, "g");
// The part's own root: the fonts and ink a board's root gives everything in
// it, so the part also renders alone on its own board. display: contents keeps
// it out of the layout inside a board, where its classes are the board's own.
const WRAP_OPEN = /^<div class="[^"]*" style="display: contents" data-shell="frame">/;

/** Does this board still carry its own copy of the sidebar? */
export const carriesSidebar = (html) => SIDEBAR_OPEN.test(html);

// --- reading markup ----------------------------------------------------------------------

// The element whose opening tag starts at `start`, through its closing tag.
function elementAt(html, start) {
  TAG.lastIndex = start;
  const first = TAG.exec(html);
  const name = first[2].toLowerCase();
  let depth = 0;
  for (let m = first; m; m = TAG.exec(html)) {
    if (m[2].toLowerCase() !== name) continue;
    depth += m[1] ? -1 : 1;
    if (depth === 0) return { start, end: m.index + m[0].length, html: html.slice(start, m.index + m[0].length) };
  }
  return null;
}

function find(html, open) {
  const m = open.exec(html);
  return m ? elementAt(html, m.index) : null;
}

// Top-level children of an element's content.
function children(el) {
  const open = /^<[^>]*>/.exec(el.html)[0].length;
  const inner = el.html.slice(open, el.html.lastIndexOf("</"));
  const out = [];
  for (let i = inner.indexOf("<"); i >= 0 && i < inner.length; i = inner.indexOf("<", i)) {
    const child = elementAt(inner, i);
    if (!child) break;
    out.push(child.html);
    i = child.end;
  }
  return out;
}

// What a nav item says: its first plain <span>, its count badge aside.
function labelAfter(html, at) {
  return /<span(?:\s[^>]*)?>([^<]+)<\/span>/.exec(html.slice(at))?.[1].trim() ?? "";
}

function menuItems(sidebar) {
  return [...sidebar.matchAll(MENU_BUTTON)].map((m) => ({
    tag: m[0],
    index: m.index,
    label: labelAfter(sidebar, m.index + m[0].length),
    active: /\sdata-active="true"/.test(m[0]),
  }));
}

// The <li> holding the nav item whose button starts at `index`.
function itemLi(sidebar, index) {
  const start = sidebar.lastIndexOf('<li data-slot="sidebar-menu-item"', index);
  return start >= 0 ? elementAt(sidebar, start) : null;
}

const keyOf = (label) => label.toLowerCase().replace(/[^a-z0-9]+(.)?/g, (_, c) => (c ? c.toUpperCase() : "")).replace(/^[^a-z]+/, "") || "item";
const attr = (s) => String(s).replace(/&(?!(?:amp|lt|gt|quot|#\d+|#x[0-9a-f]+);)/gi, "&amp;").replace(/"/g, "&quot;");
// Radix numbers its ids per render, and hides what sits behind an open dialog
// from screen readers; neither shows, so neither makes a copy differ.
const RADIX_HIDDEN = /\sdata-aria-hidden="true" aria-hidden="true"/g;
const norm = (s) => s.replace(/\s(?:id|aria-controls)="radix-[^"]*"/g, "").replace(RADIX_HIDDEN, "");

// --- the header's parts ------------------------------------------------------------------

// A top bar this part can stand for: the sidebar's toggle, an optional
// breadcrumb trail of up to two sections and a page, and search. Anything else
// in it (a page's own controls) is that board's, and the copy stays.
function readHeader(header) {
  const container = elementAt(header, /^<header[^>]*>/.exec(header)[0].length);
  if (!container) return null;
  const kids = children(container);
  const role = (k) => (/data-slot="sidebar-trigger"/.test(k) ? "trigger"
    : /data-slot="breadcrumb"/.test(k) ? "trail"
      : /aria-keyshortcuts=/.test(k) ? "search"
        : /^<div[^>]*aria-hidden="true"[^>]*><\/div>$/.test(k) ? "rule" : "other");
  const roles = kids.map(role);
  if (roles.includes("other") || roles.filter((r) => r === "trail").length > 1) return null;
  const trailAt = roles.indexOf("trail");
  const crumbs = { section: "", sectionHref: "", subsection: "", subsectionHref: "", page: "" };
  if (trailAt >= 0) {
    // Only a trail the part can redraw whole: plain links, each with its
    // separator, then the page. A back link with an icon, or two pages in a
    // row, is that board's own, and replacing it would lose it.
    const items = children(elementAt(kids[trailAt], /^<nav[^>]*>/.exec(kids[trailAt])[0].length));
    const kind = (i) => (/^<li[^>]*><a\b[^>]*data-slot="breadcrumb-link"[^>]*>[^<]*<\/a><\/li>$/.test(i) ? "L"
      : /^<li[^>]*data-slot="breadcrumb-separator"/.test(i) ? "S"
        : /^<li[^>]*><span\b[^>]*data-slot="breadcrumb-page"[^>]*>[^<]*<\/span><\/li>$/.test(i) ? "P" : "?");
    if (!/^(?:LS){0,2}P?$/.test(items.map(kind).join(""))) return null;
    const links = items.filter((i) => kind(i) === "L");
    const page = items.find((i) => kind(i) === "P");
    links.forEach((li, n) => {
      const k = n === 0 ? "section" : "subsection";
      crumbs[k] = />([^<]*)<\/a>/.exec(li)[1];
      crumbs[`${k}Href`] = /\shref="([^"]*)"/.exec(li)?.[1] ?? "";
    });
    if (page) crumbs.page = />([^<]*)<\/span><\/li>$/.exec(page)[1];
  }
  return { container, kids, roles, crumbs, trailAt };
}

// The top bar as a template, from a board whose bar has a trail (so the trail's
// markup is the app's own) and the frame around it.
function headerTemplate(header) {
  header = header.replace(RADIX_HIDDEN, "");
  const h = readHeader(header);
  if (!h || h.trailAt < 0) return null;
  const trail = h.kids[h.trailAt];
  const navOpen = /^<nav[^>]*>/.exec(trail)[0];
  const ol = elementAt(trail, navOpen.length);
  const olOpen = /^<ol[^>]*>/.exec(ol.html)[0];
  const items = children(ol);
  const link = items.find((i) => /data-slot="breadcrumb-link"/.test(i));
  const sep = items.find((i) => /data-slot="breadcrumb-separator"/.test(i));
  const page = items.find((i) => /data-slot="breadcrumb-page"/.test(i));
  if (!link || !sep || !page) return null;
  const linkAs = (k) => link.replace(/\shref="[^"]*"/, ` href="{{${k}Href}}"`).replace(/>[^<]*<\/a>/, `>{{${k}}}</a>`);
  const pageLi = page.replace(/>[^<]*<\/span><\/li>$/, ">{{page}}</span></li>");
  const rule = h.roles[h.trailAt - 1] === "rule" ? h.kids[h.trailAt - 1] : "";
  const when = (v, body) => `<sc-if value="{{${v}}}" hint-placeholder-val="{{ false }}">${body}</sc-if>`;
  const trailT = when("hasTrail", `${rule}${navOpen}${olOpen}${when("hasSection", linkAs("section") + sep)}${when("hasSubsection", linkAs("subsection") + sep)}${when("hasPage", pageLi)}</ol></nav>`);
  const kept = h.kids.filter((_, i) => i !== h.trailAt && !(rule && i === h.trailAt - 1));
  const at = h.kids.slice(0, h.trailAt).filter((k) => k !== rule).length;
  kept.splice(at, 0, trailT);
  const containerOpen = /^<div[^>]*>/.exec(h.container.html)[0];
  const headerOpen = /^<header[^>]*>/.exec(header)[0];
  return `${headerOpen}${containerOpen}${kept.join("")}</div></header>`;
}

const HEADER_LOGIC = `const p = (k) => this.props[k] ?? "";
const v = { section: p("section"), sectionHref: p("sectionHref") || "#", subsection: p("subsection"), subsectionHref: p("subsectionHref") || "#", page: p("page") };
return { ...v, hasSection: !!v.section, hasSubsection: !!v.subsection, hasPage: !!v.page, hasTrail: !!(v.section || v.subsection || v.page) };`;

// --- the sidebar's parts -----------------------------------------------------------------

// The sidebar as a template: no item lit, each item lit by its `on.<key>`, and
// each proposed item in place, shown by its `p.<key>`.
function sidebarTemplate(sidebar, proposed) {
  let t = sidebar.replace(/\sdata-active="true"/g, "").replace(RADIX_HIDDEN, "");
  const items = menuItems(t);
  const nav = items.map((i) => i.label);
  // Proposed items go after the item they followed, latest insertion first so
  // earlier offsets hold; one whose neighbour is gone goes last.
  const lis = items.map((i) => itemLi(t, i.index));
  for (const [label, { li, after }] of Object.entries(proposed).reverse()) {
    const n = nav.lastIndexOf(after);
    const anchor = lis[n >= 0 ? n : lis.length - 1];
    const block = `<sc-if value="{{p.${keyOf(label)}}}" hint-placeholder-val="{{ false }}">${li.replace(/\sdata-active="true"/g, "")}</sc-if>`;
    t = t.slice(0, anchor.end) + block + t.slice(anchor.end);
  }
  // Every item, proposed ones included, lit by its key.
  t = t.replace(MENU_BUTTON, (tag, index) => {
    const key = keyOf(labelAfter(t, index + tag.length));
    return /\sdata-size="[^"]*"/.test(tag)
      ? tag.replace(/(\sdata-size="[^"]*")/, `$1 data-active="{{on.${key}}}"`)
      : tag.replace(/>$/, ` data-active="{{on.${key}}}">`);
  });
  return { template: t, nav: [...nav, ...Object.keys(proposed)] };
}

function sidebarLogic(nav, proposed) {
  const keys = Object.fromEntries(nav.map((l) => [l, keyOf(l)]));
  return `const NAV = ${JSON.stringify(keys)};
const PROPOSED = ${JSON.stringify(Object.keys(proposed))};
const active = this.props.active ?? ${JSON.stringify(nav[0] || "")};
const wanted = String(this.props.proposed ?? "").split(",").map((s) => s.trim());
const on = {};
const p = {};
for (const [label, key] of Object.entries(NAV)) on[key] = label === active ? "true" : undefined;
for (const label of PROPOSED) p[NAV[label]] = wanted.includes(label);
return { on, p };`;
}

// The proposed items a sidebar part holds: each <sc-if> around a nav item, and
// the app's item it follows.
const PROPOSED_BLOCK = /<sc-if value="\{\{p\.\w+\}\}"[^>]*>([\s\S]*?)<\/sc-if>/g;
export function proposedOf(partHtml) {
  const t = templateOf(partHtml);
  const out = {};
  for (const m of t.matchAll(PROPOSED_BLOCK)) {
    const li = m[1];
    const btn = new RegExp(MENU_BUTTON.source).exec(li);
    if (!btn || !li.startsWith("<li")) continue;
    const before = menuItems(t.slice(0, m.index).replace(PROPOSED_BLOCK, "")).map((i) => i.label);
    out[labelAfter(li, btn.index + btn[0].length)] = { li: li.replace(/\sdata-active="\{\{on\.\w+\}\}"/g, ""), after: before.pop() || "" };
  }
  return out;
}

// --- the part files ---------------------------------------------------------------------

function partDocument({ title, fonts, template, logic, props, width, height, note }) {
  const meta = JSON.stringify({ ...props, $preview: { width, height } }).replace(/&/g, "&amp;").replace(/'/g, "&#39;");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${title}</title>
<script src="./support.js"></script>
<link rel="stylesheet" href="duct-app.css">
<link rel="stylesheet" href="duct-theme.css">
</head>
<body>
<x-dc>
<helmet>
<style>
body{margin:0}
</style>
</helmet>
<div class="${fonts} font-sans text-foreground antialiased" style="display: contents" data-shell="frame">${template}</div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='${meta}'>
// ${note} Generated by design/tools/shell.mjs from the app as captured: a refresh rewrites it.
class Component extends DCLogic {
renderVals() {
${logic}
}
}
</script>
</body>
</html>
`;
}

function templateOf(doc) {
  const body = /<\/helmet>([\s\S]*?)<\/x-dc>/.exec(doc)?.[1].trim() ?? "";
  const wrap = WRAP_OPEN.exec(body);
  return wrap ? body.slice(wrap[0].length, body.lastIndexOf("</div>")) : body;
}

// --- rendering an import without the runtime -------------------------------------------

const camel = (k) => k.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
function attrsOf(s) {
  return Object.fromEntries([...s.matchAll(/([\w:-]+)="([^"]*)"/g)].map(([, k, v]) => [k, v]));
}
const lookup = (vals, path) => path.split(".").reduce((o, k) => (o == null ? undefined : o[k]), vals);

// What a part's logic returns, worked out here rather than by running the
// part's script: a part on the live canvas is other people's text, and only
// its data (the NAV and PROPOSED lists) is read from it. Null for a part this
// file did not write.
function valsOf(doc, props) {
  const title = /<title>([^<]*)<\/title>/.exec(doc)?.[1] || "";
  if (title.includes(`import as ${HEADER}`)) {
    const p = (k) => props[k] ?? "";
    const v = { section: p("section"), sectionHref: p("sectionHref") || "#", subsection: p("subsection"), subsectionHref: p("subsectionHref") || "#", page: p("page") };
    return { ...v, hasSection: !!v.section, hasSubsection: !!v.subsection, hasPage: !!v.page, hasTrail: !!(v.section || v.subsection || v.page) };
  }
  if (title.includes(`import as ${SIDEBAR}`)) {
    const json = (name) => JSON.parse(new RegExp(`const ${name} = (.*);`).exec(doc)?.[1] || "null");
    const nav = json("NAV") || {};
    const wanted = String(props.proposed ?? "").split(",").map((s) => s.trim());
    const active = props.active ?? Object.keys(nav)[0];
    const on = {};
    const p = {};
    for (const [label, key] of Object.entries(nav)) on[key] = label === active ? "true" : undefined;
    for (const label of json("PROPOSED") || []) p[nav[label]] = wanted.includes(label);
    return { on, p };
  }
  return null;
}

// A part's markup with its holes filled: what the runtime draws, for the
// subset these parts use (holes, <sc-if>). Values stay as written in the
// board's attributes, entities and all, so the result reads like the copy did.
export function renderPart(doc, props, { inner = false } = {}) {
  const vals = valsOf(doc, props);
  if (!vals) return null;
  let out = inner ? templateOf(doc) : /<\/helmet>([\s\S]*?)<\/x-dc>/.exec(doc)[1].trim();
  for (let prev; prev !== out;) {
    prev = out;
    out = out.replace(/<sc-if value="\{\{\s*([\w.]+)\s*\}\}"[^>]*>((?:(?!<sc-if\b)[\s\S])*?)<\/sc-if>/g, (_, path, inside) => (lookup(vals, path) ? inside : ""));
  }
  out = out.replace(/\s([\w:-]+)="\{\{\s*([\w.]+)\s*\}\}"/g, (_, k, path) => {
    const v = lookup(vals, path);
    return v == null || v === false ? "" : ` ${k}="${v}"`;
  });
  return out.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, path) => lookup(vals, path) ?? "");
}

// Every import of a part in `dir` replaced by what it draws, inside the block
// the runtime mounts it in.
export function expand(html, dir) {
  return html.replace(/<dc-import\b([^>]*)><\/dc-import>/g, (m, raw) => {
    const a = attrsOf(raw);
    const file = join(dir, `${a.name}.dc.html`);
    if (!a.name || !existsSync(file)) return m;
    const props = Object.fromEntries(Object.entries(a).filter(([k]) => !["name", "style", "hint-size"].includes(k)).map(([k, v]) => [camel(k), v]));
    const drawn = renderPart(readFileSync(file, "utf8"), props);
    return drawn == null ? m : `<div class="sc-host">${drawn}</div>`;
  });
}

// --- converting boards -------------------------------------------------------------------

// The runtime mounts a part in a plain block <div class="sc-host"> and keeps
// only sizing from a style on the import, so none is given: a block box around
// the sidebar or the bar lays out as they did (checked against the runtime at
// 390, 1100 and 1440).
const importTag = (name, props) =>
  `<dc-import name="${name}"${Object.entries(props).map(([k, v]) => ` ${k}="${attr(v)}"`).join("")}></dc-import>`;

export function shellify(dir, { out = dir, proposedFrom = null, log = console.log } = {}) {
  const files = readdirSync(dir).filter((f) => f.endsWith(".dc.html") && ![SIDEBAR, HEADER].includes(f.replace(/\.dc\.html$/, "")));
  const boards = Object.fromEntries(files.map((f) => [f, readFileSync(join(dir, f), "utf8")]));
  const withSidebar = files.filter((f) => SIDEBAR_OPEN.test(boards[f]));
  if (!withSidebar.length) {
    log(`shell: no board in ${dir} carries its own sidebar`);
    return { converted: 0 };
  }

  // The app's frame comes from the boards capture.mjs wrote: theirs have no
  // proposed items and their sidebar is the app's. A live download holds the
  // current part instead; its own boards are converted against that.
  const livePart = existsSync(join(dir, `${SIDEBAR}.dc.html`)) ? readFileSync(join(dir, `${SIDEBAR}.dc.html`), "utf8") : null;
  const liveHeader = existsSync(join(dir, `${HEADER}.dc.html`)) ? readFileSync(join(dir, `${HEADER}.dc.html`), "utf8") : null;
  // A board named after a screen is a capture (layout.mjs's rule too); any
  // other board is a person's.
  const captured = withSidebar.filter((f) => SCREEN_BOARDS.has(f));
  const fonts = (file) => (/<div class="([^"]*)"/.exec(boards[file].split("</helmet>")[1])?.[1] || "").split(/\s+/).filter((c) => c.endsWith("__variable")).join(" ");

  const proposed = proposedFrom ? proposedOf(readFileSync(proposedFrom, "utf8")) : livePart ? proposedOf(livePart) : {};
  if (!proposedFrom && !livePart) log(`  no ${SIDEBAR}.dc.html given: pass the live canvas's with --proposed-from, or the nav items its designs propose are dropped`);
  let sidebarDoc = livePart;
  const reference = captured.find((f) => f === "home.dc.html") || captured[0];
  // The app's own nav: the reference board's, or, converting against a part
  // already on the canvas, that part's items less the proposed ones.
  let appNav = [];
  if (reference) {
    appNav = menuItems(find(boards[reference], SIDEBAR_OPEN).html).map((i) => i.label);
    for (const label of Object.keys(proposed)) {
      if (appNav.includes(label)) {
        log(`  ${label} is in the app now: no longer a proposed item`);
        delete proposed[label];
      }
    }
  } else if (livePart) {
    appNav = Object.keys(JSON.parse(/const NAV = (.*);/.exec(livePart)?.[1] || "{}")).filter((l) => !proposed[l]);
  }

  // Items a person's board shows that the app does not: proposed, kept on the
  // part, shown on that board. Only a part rebuilt here can take a new one.
  const reports = [];
  const plan = {};
  for (const f of withSidebar) {
    const sb = find(boards[f], SIDEBAR_OPEN);
    const items = menuItems(sb.html);
    const nav = items.map((i) => i.label);
    const extra = nav.filter((l) => !appNav.includes(l));
    const unknown = extra.filter((l) => !proposed[l]);
    if (unknown.length && !reference) {
      reports.push(`✗ ${f}: proposes ${unknown.join(", ")}, which the part lacks; kept its copy (convert it with a fresh capture beside it)`);
      continue;
    }
    for (const label of unknown) {
      const i = items.findIndex((x) => x.label === label);
      proposed[label] = { li: itemLi(sb.html, items[i].index).html, after: nav.slice(0, i).filter((l) => appNav.includes(l)).pop() || "" };
      log(`  + proposed nav item "${label}", from ${f}`);
    }
    plan[f] = { sb, active: items.find((i) => i.active)?.label ?? "", proposed: extra };
  }

  if (reference) {
    const sb = find(boards[reference], SIDEBAR_OPEN).html;
    const { template, nav } = sidebarTemplate(sb, proposed);
    sidebarDoc = partDocument({
      title: "Duct · the app's sidebar (import as app-sidebar)",
      fonts: fonts(reference),
      template,
      logic: sidebarLogic(nav, proposed),
      props: {
        active: { editor: "enum", options: nav, default: nav[0] },
        proposed: { editor: "text", default: "" },
      },
      // The sidebar shows from the md breakpoint (768px) up, so its own board is that wide.
      width: 768,
      height: 900,
      note: "The app's sidebar, one copy for every board. active: the lit item. proposed: nav items a design adds that the app does not have yet, comma-separated.",
    });
  }
  if (!sidebarDoc) {
    log(`✗ no captured board to cut the sidebar from, and no ${SIDEBAR}.dc.html in ${dir}`);
    return { converted: 0 };
  }

  let headerDoc = liveHeader;
  const trailBoard = captured.find((f) => {
    const h = find(boards[f], HEADER_OPEN);
    return h && headerTemplate(h.html);
  });
  if (trailBoard) {
    headerDoc = partDocument({
      title: "Duct · the app's top bar (import as app-header)",
      fonts: fonts(trailBoard),
      template: headerTemplate(find(boards[trailBoard], HEADER_OPEN).html),
      logic: HEADER_LOGIC,
      props: {
        section: { editor: "text", default: "" },
        sectionHref: { editor: "text", default: "" },
        subsection: { editor: "text", default: "" },
        subsectionHref: { editor: "text", default: "" },
        page: { editor: "text", default: "" },
      },
      width: 1184,
      height: 56,
      note: "The app's top bar: the sidebar toggle, a breadcrumb trail and search. section and subsection link to a board (their -href); page is where you are.",
    });
  }

  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, `${SIDEBAR}.dc.html`), sidebarDoc);
  if (headerDoc) writeFileSync(join(out, `${HEADER}.dc.html`), headerDoc);
  const parts = { [SIDEBAR]: sidebarDoc, [HEADER]: headerDoc };

  let converted = 0;
  let headers = 0;
  for (const f of Object.keys(plan)) {
    let html = boards[f];
    const { sb, active, proposed: extra } = plan[f];
    const props = { active, proposed: extra.join(", ") };
    const drawn = renderPart(parts[SIDEBAR], props, { inner: true });
    const notes = [];
    if (norm(drawn) !== norm(sb.html)) notes.push(captured.includes(f) ? "sidebar differs from the part" : "stale sidebar replaced by the app's");
    // A captured board must come back exactly; anything else would be a bug
    // here, so its copy stays and the line says so.
    if (captured.includes(f) && notes.length) {
      reports.push(`✗ ${f}: its sidebar is not the part's; kept its copy`);
      continue;
    }
    html = html.slice(0, sb.start) + importTag(SIDEBAR, props) + html.slice(sb.end);

    const header = find(html, HEADER_OPEN);
    const read = header && readHeader(header.html);
    if (header && read && headerDoc) {
      const hp = Object.fromEntries(Object.entries(read.crumbs).filter(([, v]) => v).map(([k, v]) => [k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`), v]));
      const drawnHeader = renderPart(headerDoc, read.crumbs, { inner: true });
      if (norm(drawnHeader) !== norm(header.html)) {
        if (captured.includes(f)) {
          reports.push(`! ${f}: its top bar is not the part's; kept its copy`);
        } else {
          notes.push("stale top bar replaced by the app's");
          html = html.slice(0, header.start) + importTag(HEADER, hp) + html.slice(header.end);
        }
      } else {
        html = html.slice(0, header.start) + importTag(HEADER, hp) + html.slice(header.end);
      }
    } else if (header) {
      reports.push(`! ${f}: its top bar has a trail or controls of its own; kept its copy`);
    }
    writeFileSync(join(out, f), html);
    converted += 1;
    if (html.includes(`<dc-import name="${HEADER}"`)) headers += 1;
    if (notes.length) reports.push(`~ ${f}: ${notes.join("; ")}`);
  }
  for (const r of reports) log(r);
  log(`shell: ${converted} of ${withSidebar.length} boards import ${SIDEBAR}, ${headers} import ${HEADER}; ${Object.keys(proposed).length} proposed nav item(s) → ${out}`);
  return { converted, proposed: Object.keys(proposed), reports };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const opt = (k) => (args.includes(k) ? args.splice(args.indexOf(k), 2)[1] : null);
  const out = opt("--out");
  const proposedFrom = opt("--proposed-from");
  const dir = args[0];
  if (!dir) {
    console.error("usage: shell.mjs <dir of boards> [--out <dir>] [--proposed-from <app-sidebar.dc.html>]");
    process.exit(2);
  }
  const r = shellify(resolve(dir), { out: out ? resolve(out) : resolve(dir), proposedFrom });
  process.exit(r.reports?.some((l) => l.startsWith("✗")) ? 1 : 0);
}
