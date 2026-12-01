/**
 * PROTOTYPE: the SEO audit as an artifact, in the format under discussion.
 *
 * One artifact is four things, and this file holds one of each:
 *
 *   MANIFEST     who made it, what it may read, how it refreshes.
 *   LAYOUT       the view: a flat list of blocks, each bound to the data by a
 *                JSON Pointer (`{ "@path": "/fixes" }`). A block is either
 *                one of Duct's (drawn by the app) or the artifact's own (an
 *                HTML file that runs in a sandboxed frame).
 *   OWN_BLOCKS   the artifact's own blocks: `blocks/*.html`.
 *   a run        the data one run produced. A refresh writes a new run and
 *                nothing else, so two runs can be compared in code.
 *
 * The rule under test: the data is the contract and the view is free. No
 * number is written into a block; every one comes from the run.
 *
 * Second pass (1 Dec 2026): the first layout had nine blocks and read as a
 * shorter report. This one is built around a single question, "what do I do
 * next and what do I get for it": one overview, five actions, one proof row,
 * and everything else behind a door. The impact and effort grid, the four
 * numbers, the table and the nine tiles are gone from the page; their data
 * is still in the run.
 *
 * The first run is Solo's audit from the story (solo-story.mjs AUDIT_REPORT),
 * reshaped. The second is invented: the same site a week later, with Search
 * Console connected and two fixes shipped. Nothing in the backend reads this.
 */

import { AUDIT_REPORT } from "./solo-story.mjs";

const GSC = "duct/connector/gsc";

export const MANIFEST = {
  $schema: "https://getduct.ai/schemas/artifact/v1.json",
  id: "duct/artifacts/site-health",
  version: "1.4.0",
  title: "Site health for search",
  description:
    "What is holding a site back in search, what it costs in clicks, and the order to fix it. " +
    "Use when someone asks what to fix first, why search traffic is flat, or wants an audit they can act on.",
  author: { name: "Duct", handle: "duct" },
  license: "MIT",
  goals: ["Qualified leads", "Bookings", "more organic signups"],
  icons: [{ src: "icons/icon.svg", sizes: "any", type: "image/svg+xml" }],
  // Where it may be shown. "window" (its own window, or a phone's home
  // screen) is a value the format already has; this artifact does not ask.
  display: ["tile", "page"],
  app: {
    kind: "layout",
    entry: "report.json",
    data: "data.schema.json",
    blocks: ["blocks/health-wheel.html", "blocks/gain-bar.html"],
  },
  permissions: {
    connectors: {
      required: [],
      optional: [{ ref: GSC, adds: "Clicks per page, so each fix shows what it is worth." }],
    },
    model: false,
    actions: false,
  },
  skills: [
    { ref: "duct/skills/crawl-and-grade@^2" },
    { ref: "duct/skills/search-impact@^1", when: [GSC] },
    { ref: "duct/skills/fix-plan@^1" },
  ],
  state: true,
  refresh: { manual: true, suggestAfter: "P7D", schedule: null, compare: "previous" },
  sample: "sample.json",
  cost: "medium",
};

export const LAYOUT = {
  version: "1.0",
  catalogId: "https://getduct.ai/catalogs/report/v1/catalog.json",
  components: [
    { id: "root", component: "Column", children: ["overview", "actions", "proof", "details"] },

    {
      id: "overview",
      component: "Overview",
      score: { "@path": "/score" },
      value: { "@path": "/value" },
      changes: { "@path": "/changes" },
      wheel: "wheel",
      bar: "gains",
      worth: "clicks a month, if you ship the five fixes below",
      empty: "Connect Search Console to see what each fix is worth in clicks.",
    },
    {
      id: "wheel",
      component: "Own",
      src: "blocks/health-wheel.html",
      label: "Nine areas of the site, each filled to its score, weakest first",
      data: { areas: { "@path": "/areas" } },
    },
    {
      id: "gains",
      component: "Own",
      src: "blocks/gain-bar.html",
      label: "The clicks each of the five fixes would win back, side by side",
      data: { fixes: { "@path": "/fixes" } },
    },

    { id: "actions", component: "ActionCards", title: "Do these next", items: { "@path": "/fixes" } },

    { id: "proof", component: "Row", children: ["trend", "done"], weights: [3, 2], needs: [GSC] },
    {
      id: "trend",
      component: "Chart",
      title: "Is it working?",
      data: { "@path": "/cost/clicks_by_day" },
      mark: { "@path": "/cost/shipped" },
      note: { "@path": "/cost/trend_note" },
      spec: {
        mark: "line",
        encoding: {
          x: { field: "date", type: "temporal" },
          y: { field: "clicks", type: "quantitative" },
        },
      },
      needs: [GSC],
    },
    {
      id: "done",
      component: "DoneList",
      title: "Done since last time",
      items: { "@path": "/changes/fixed" },
      fresh: { "@path": "/changes/new" },
      when: { "@path": "/changes" },
    },

    {
      id: "details",
      component: "Details",
      findings: { "@path": "/findings" },
      areas: { "@path": "/areas" },
      pages: { "@path": "/cost/worst_pages" },
      wins: { "@path": "/wins" },
    },
  ],
};

// --- The artifact's own blocks ------------------------------------------------
//
// Each is a whole page with no library in it, and the file is used exactly
// as written: nothing is pasted into it. It talks to its host in MCP Apps
// messages (JSON-RPC 2.0 over postMessage, spec 2026-01-26; the names are
// lib/artifactFormat.js UI). It asks to initialise, is given the host's
// context (the theme as the spec's style variables), says it is ready, and
// is then sent the run's data as a tool result. So the same file runs in a
// frame here, in a window of its own, or in any other MCP Apps host. Two
// things the spec has no word for ride under Duct's prefix: the artifact's
// two accent colours, in the result's `_meta`, and what the pointer is on,
// as a notification. It can request nothing: the host's frame policy is
// written in first, which is also why a library would have to be pasted
// into the file rather than loaded.
//
// The motion is CSS keyframes on plain SVG, never script-driven: the picture
// is finished the moment it is drawn, it stands still under reduced motion,
// and the same markup moves wherever it is pasted (the canvas board holds
// these as live SVG, not as pictures). MOTION is that stylesheet.
//
// Written without template literals, so nothing here is read as a `${}`.

export const MOTION = [
  "@keyframes dh-sweep{from{stroke-dasharray:0 100}}",
  "@keyframes dh-grow{from{transform:scaleX(0)}}",
  "@keyframes dh-rise{from{opacity:0;transform:translateY(4px)}}",
  "@keyframes dh-fade{from{opacity:0}}",
  ".dh-sweep{animation:dh-sweep 1s cubic-bezier(.2,.7,.2,1) both}",
  ".dh-grow{transform-box:fill-box;transform-origin:left center;animation:dh-grow .55s cubic-bezier(.2,.7,.2,1) both}",
  ".dh-rise{animation:dh-rise .4s ease-out both}",
  ".dh-reveal{transform-box:fill-box;transform-origin:left center;animation:dh-grow 1.4s cubic-bezier(.4,0,.2,1) both}",
  ".dh-fade{animation:dh-fade .6s ease-out both}",
  "@media (prefers-reduced-motion: reduce){.dh-sweep,.dh-grow,.dh-rise,.dh-reveal,.dh-fade{animation:none}}",
].join("\n");

const PAGE_HEAD = [
  '<!doctype html><html><head><meta charset="utf-8"><style>',
  "html,body{margin:0;height:100%;background:transparent;overflow:hidden}",
  "svg{display:block;width:100%;height:100%;font:500 11px system-ui,-apple-system,'Segoe UI',sans-serif}",
  ".hit{cursor:pointer;outline:none}.hit:focus-visible{opacity:.75}",
  MOTION,
  '</style></head><body><svg id="s"></svg><script>',
  "const NS = 'http://www.w3.org/2000/svg', svg = document.getElementById('s');",
  "let DATA = null, META = null, CTX = {}, T = {}, seen = '', nextId = 1; const waiting = {};",
  "const el = (name, attrs, parent, text) => { const n = document.createElementNS(NS, name); for (const k in attrs) n.setAttribute(k, attrs[k]); if (text != null) n.textContent = text; (parent || svg).appendChild(n); return n; };",
  "const send = (m) => parent.postMessage(Object.assign({ jsonrpc: '2.0' }, m), '*');",
  "const request = (method, params) => new Promise((done) => { const id = nextId++; waiting[id] = done; send({ id: id, method: method, params: params }); });",
  "const say = (id) => send({ method: 'ai.getduct/notifications/pick', params: { id: id } });",
  "const hit = (g, id) => { g.addEventListener('pointerenter', () => say(id)); g.addEventListener('pointerleave', () => say(null)); g.addEventListener('focus', () => say(id)); g.addEventListener('blur', () => say(null)); };",
  // The host's colours are the spec's style variables; the two accents are the artifact's.
  "function colours() { const v = (CTX.styles && CTX.styles.variables) || {}, own = (META && META['ai.getduct/theme']) || {}; T = { ink: v['--color-text-primary'], mute: v['--color-text-secondary'], line: v['--color-border-primary'], card: v['--color-background-primary'], good: v['--color-text-success'], primary: own.primary, onPrimary: own.onPrimary, secondary: own.secondary }; }",
].join("\n");

const PAGE_FOOT = [
  // Drawn once there is data and a size, and again when either changes: a
  // frame below the fold has no size until it is scrolled to.
  "function go(force) { if (!DATA || !svg.clientWidth) return; const k = svg.clientWidth + 'x' + svg.clientHeight; if (!force && k === seen) return; seen = k; colours(); draw(); send({ method: 'ui/notifications/size-changed', params: { width: svg.clientWidth, height: svg.clientHeight } }); }",
  "addEventListener('message', (e) => {",
  "  if (e.source !== parent) return; const m = e.data; if (!m || m.jsonrpc !== '2.0') return;",
  "  if (m.method === undefined) { const done = waiting[m.id]; if (done) { delete waiting[m.id]; done(m.result); } return; }",
  "  if (m.method === 'ui/notifications/tool-result') { DATA = m.params.structuredContent; META = m.params._meta; go(true); }",
  "  else if (m.method === 'ui/notifications/host-context-changed') { Object.assign(CTX, m.params); go(true); }",
  "  else if (m.method === 'ui/resource-teardown') send({ id: m.id, result: {} });",
  "});",
  "request('ui/initialize', { appCapabilities: { availableDisplayModes: ['inline'] } }).then((r) => { CTX = (r && r.hostContext) || {}; send({ method: 'ui/notifications/initialized' }); });",
  "new ResizeObserver(() => go(false)).observe(svg);",
  "</script></body></html>",
].join("\n");

// A wheel of nine arcs, weakest first from the top, each filled to its score
// and named beside it. Below 380px there is no room for names: the wheel
// stands alone and the host's caption carries the weakest area.
const HEALTH_WHEEL = [
  PAGE_HEAD,
  "const tone = (s) => s < 60 ? [T.primary, 1] : s < 85 ? [T.ink, 0.38] : [T.secondary, 1];",
  "function draw() {",
  "  const areas = DATA.areas.slice().sort((a, b) => a.score - b.score);",
  "  const wide = svg.clientWidth >= 380, W = wide ? 460 : 240, H = wide ? 300 : 240, cx = W / 2, cy = H / 2, r = wide ? 94 : 100;",
  "  svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H); svg.textContent = '';",
  "  const pt = (rad, deg) => { const a = (deg - 90) * Math.PI / 180; return [cx + rad * Math.cos(a), cy + rad * Math.sin(a)]; };",
  "  const arc = (rad, from, to) => { const p = pt(rad, from), q = pt(rad, to); return 'M' + p[0].toFixed(2) + ' ' + p[1].toFixed(2) + ' A' + rad + ' ' + rad + ' 0 0 1 ' + q[0].toFixed(2) + ' ' + q[1].toFixed(2); };",
  "  const span = 360 / areas.length, gap = 6;",
  "  areas.forEach((a, i) => {",
  "    const from = i * span + gap / 2, to = (i + 1) * span - gap / 2, c = tone(a.score);",
  "    const g = el('g', { class: 'hit', tabindex: 0, role: 'img', 'aria-label': a.label + ', ' + a.score + ' out of 100' });",
  "    el('path', { d: arc(r, from, to), fill: 'none', stroke: T.line, 'stroke-width': 18, 'stroke-linecap': 'round' }, g);",
  "    el('path', { class: 'dh-sweep', style: 'animation-delay:' + (i * 70) + 'ms', d: arc(r, from, to), fill: 'none', stroke: c[0], 'stroke-opacity': c[1], 'stroke-width': 18, 'stroke-linecap': 'round', pathLength: 100, 'stroke-dasharray': a.score + ' 100' }, g);",
  "    if (wide) {",
  "      const mid = (from + to) / 2, p = pt(r + 24, mid), side = Math.abs(p[0] - cx) < 26 ? 'middle' : p[0] > cx ? 'start' : 'end';",
  "      const t = el('text', { class: 'dh-fade', style: 'animation-delay:' + (300 + i * 70) + 'ms', x: p[0].toFixed(1), y: (p[1] + 4 + (side === 'middle' ? (p[1] < cy ? -4 : 6) : 0)).toFixed(1), 'text-anchor': side, fill: T.mute }, g);",
  "      el('tspan', {}, t, a.label + ' '); el('tspan', { fill: T.ink, 'font-weight': 700 }, t, a.score);",
  "      if (typeof a.was === 'number') el('tspan', { fill: T.good, 'font-weight': 600 }, t, ' +' + (a.score - a.was));",
  "    }",
  "    hit(g, a.id);",
  "  });",
  "}",
  PAGE_FOOT,
].join("\n");

// One bar, cut into the five fixes by the clicks each would win back. With
// no click data there is nothing to size them by: five equal empty slots,
// which is the picture of what connecting would fill.
const GAIN_BAR = [
  PAGE_HEAD,
  "function draw() {",
  "  const W = svg.clientWidth, H = svg.clientHeight, fixes = DATA.fixes, gap = 3, bar = 30;",
  "  svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H); svg.textContent = '';",
  "  const known = fixes.every((f) => typeof f.gain === 'number'), total = known ? fixes.reduce((n, f) => n + f.gain, 0) : fixes.length;",
  "  let x = 0;",
  "  fixes.forEach((f, i) => {",
  "    const w = ((known ? f.gain : 1) / total) * (W - gap * (fixes.length - 1));",
  "    const g = el('g', { class: 'hit', tabindex: 0, role: 'img', 'aria-label': f.rank + '. ' + f.title + (known ? ', plus ' + f.gain + ' clicks a month' : '') });",
  "    el('title', {}, g, f.title);",
  "    if (known) {",
  "      el('rect', { class: 'dh-grow', style: 'animation-delay:' + (i * 110) + 'ms', x: x.toFixed(1), y: 0, width: w.toFixed(1), height: bar, rx: 7, fill: T.primary }, g);",
  "      el('text', { class: 'dh-fade', style: 'animation-delay:' + (250 + i * 110) + 'ms', x: (x + 11).toFixed(1), y: bar / 2 + 4, fill: T.onPrimary, 'font-weight': 700 }, g, f.rank);",
  "      el('text', { class: 'dh-rise', style: 'animation-delay:' + (350 + i * 110) + 'ms', x: (x + 2).toFixed(1), y: bar + 17, fill: T.ink, 'font-weight': 600, 'font-size': 12 }, g, '+' + f.gain);",
  "    } else {",
  "      el('rect', { x: (x + 0.75).toFixed(1), y: 0.75, width: (w - 1.5).toFixed(1), height: bar - 1.5, rx: 7, fill: 'transparent', stroke: T.mute, 'stroke-opacity': 0.5, 'stroke-dasharray': '4 4', 'stroke-width': 1.5 }, g);",
  "      el('text', { x: (x + 11).toFixed(1), y: bar / 2 + 4, fill: T.mute, 'font-weight': 700 }, g, f.rank);",
  "    }",
  "    hit(g, f.id);",
  "    x += w + gap;",
  "  });",
  "}",
  PAGE_FOOT,
].join("\n");

export const OWN_BLOCKS = {
  "blocks/health-wheel.html": HEALTH_WHEEL,
  "blocks/gain-bar.html": GAIN_BAR,
};

// --- Runs ---------------------------------------------------------------------

const AREA_NAMES = {
  on_page_seo: "On-page",
  technical_foundation: "Technical",
  blog_content_strategy: "Content",
  internal_linking: "Internal links",
  eeat_signals: "Trust signals",
  geo_aio: "AI search",
  structured_data: "Structured data",
  open_graph_social: "Social previews",
  off_page_authority: "Authority",
};

const IMPACT = { critical: "high", high: "high", medium: "medium", low: "low" };

const areas = AUDIT_REPORT.categories.map((c) => ({
  id: c.id,
  label: AREA_NAMES[c.id] || c.label,
  score: c.score,
  problems: c.fail_count,
  warnings: c.warn_count,
  openings: c.opp_count,
}));

// What each fix takes, in words, and what Search Console says it is worth
// once connected (invented).
const FIX_FACTS = {
  "invoicing-pricing-wall": { takes: "About an hour", gain: 180 },
  "sitemap-404": { takes: "Under an hour", gain: 40 },
  "tax-calendar-deep": { takes: "A few hours", gain: 120 },
  "gap-quarterly-estimate": { takes: "A few days", gain: 310 },
  "no-author": { takes: "A few hours", gain: 60 },
  "title-brand-only": { takes: "About an hour", gain: 95 },
  "noindex-guide": { takes: "Minutes", gain: 70 },
};

const byId = Object.fromEntries(
  AUDIT_REPORT.categories.flatMap((c) => c.findings.map((f) => [f.id, { ...f, area: AREA_NAMES[c.id] }])),
);
const PRIORITY = Object.fromEntries(AUDIT_REPORT.top_priorities.map((p) => [p.finding_id, p]));
const OTHER_TITLES = {
  "title-brand-only": "Retitle the three posts named after the brand",
  "noindex-guide": "Drop the noindex on the VAT guide",
};

function fix(id, rank, why, gains) {
  const f = byId[id];
  return {
    id,
    rank,
    title: PRIORITY[id]?.title || OTHER_TITLES[id] || f.title,
    why,
    impact: IMPACT[f.impact],
    effort: f.effort,
    takes: FIX_FACTS[id].takes,
    pages: (f.affected_urls || []).length,
    area: f.area,
    gain: gains ? FIX_FACTS[id].gain : null,
  };
}

function findings(order, done = []) {
  return AUDIT_REPORT.categories.flatMap((c) =>
    c.findings
      .filter((f) => f.severity !== "pass")
      .map((f) => ({
        id: f.id,
        title: f.title,
        impact: IMPACT[f.impact],
        effort: f.effort,
        rank: order.indexOf(f.id) + 1 || null,
        done: done.includes(f.id),
      })),
  );
}

const FIRST_ORDER = AUDIT_REPORT.top_priorities.map((p) => p.finding_id);

/** Day one: the audit onboarding wrote, nothing connected. */
export const FIRST_RUN = {
  site: "solobudget.app",
  run: { at: "2026-09-14", pages_read: AUDIT_REPORT.pages_crawled, pages_listed: AUDIT_REPORT.total_sitemap_urls },
  connected: [],
  score: {
    value: AUDIT_REPORT.overall_score,
    previous: null,
    band: "Needs work",
    verdict: "Your invoicing pages win the clicks and lose the trial at one paragraph.",
  },
  value: null,
  areas,
  fixes: AUDIT_REPORT.top_priorities.map((p) => fix(p.finding_id, p.rank, p.why_it_matters, false)),
  findings: findings(FIRST_ORDER),
  cost: null,
  wins: AUDIT_REPORT.wins,
  changes: null,
};

// A week on. Two fixes shipped on 16 Sep, Search Console connected, one
// warning new. Clicks to the pages that had a problem, by day; the dips are
// the weekends and it ends on a Monday.
const CLICKS = [41, 44, 39, 47, 30, 28, 45, 46, 49, 43, 48, 33, 31, 50, 47, 52, 51, 53, 36, 34, 55, 57, 60, 62, 65, 45, 43, 65];
const SECOND_ORDER = ["invoicing-pricing-wall", "gap-quarterly-estimate", "title-brand-only", "noindex-guide", "no-author"];
const SHIPPED = ["sitemap-404", "tax-calendar-deep"];
const bump = { technical_foundation: [64, 0], internal_linking: [91, 0], on_page_seo: [55, 2] };

/** A week later: refreshed, Search Console connected, two fixes done. */
export const SECOND_RUN = {
  site: "solobudget.app",
  run: { at: "2026-09-21", pages_read: 41, pages_listed: 41 },
  connected: [GSC],
  score: {
    value: 74,
    previous: 68,
    band: "Getting there",
    verdict: "Two fixes in and clicks are up 19%. One paragraph still loses the trials.",
  },
  value: { recoverable: 715, at_risk: 1240, recovered: 96 },
  areas: areas.map((a) => (bump[a.id] ? { ...a, score: bump[a.id][0], problems: bump[a.id][1], was: a.score } : a)),
  fixes: [
    fix("invoicing-pricing-wall", 1, "1,240 clicks a month land on three pages, and 44% leave at one dense paragraph about prices.", true),
    fix("gap-quarterly-estimate", 2, "2,900 searches a month and no page of yours answers them.", true),
    fix("title-brand-only", 3, "Three posts show only the brand name in search results.", true),
    fix("noindex-guide", 4, "One tag hides the VAT guide from search.", true),
    fix("no-author", 5, "No guide says who wrote it. The competitors' do.", true),
  ],
  findings: findings(SECOND_ORDER, SHIPPED),
  cost: {
    clicks_by_day: CLICKS.map((clicks, i) => ({ date: `2026-${i < 7 ? "08" : "09"}-${String(i < 7 ? 25 + i : i - 6).padStart(2, "0")}`, clicks })),
    shipped: { date: "2026-09-16", label: "Two fixes shipped" },
    trend_note: "Clicks to the pages that had a problem. Up 19% in the five days since, against the five before.",
    worst_pages: [
      { page: "/invoicing", problem: "Pricing paragraph", clicks: 612, at_risk: 269 },
      { page: "/invoice-template", problem: "Pricing paragraph", clicks: 388, at_risk: 159 },
      { page: "/late-payment-letter", problem: "Pricing paragraph", clicks: 240, at_risk: 94 },
      { page: "/blog/solo-update-march", problem: "Brand-only title", clicks: 31, at_risk: 95 },
      { page: "/guides/vat-for-freelancers", problem: "Hidden from search", clicks: 0, at_risk: 70 },
    ],
  },
  wins: [
    "Every template passes Core Web Vitals",
    "Article schema on every guide, SoftwareApplication on pricing",
    "The tax calendar ranks on page one for two target terms",
    "The sitemap is clean: 41 pages listed, 41 found",
  ],
  changes: {
    since: "2026-09-14",
    score_from: 68,
    fixed: [
      { id: "sitemap-404", title: "Removed the three sitemap entries that 404", effect: "No sitemap errors left in Search Console" },
      { id: "tax-calendar-deep", title: "Linked the tax calendar from every invoicing page", effect: "+96 clicks to the calendar this week" },
    ],
    new: [{ id: "orphan-calendar-pdf", title: "The new calendar PDF has no page linking to it" }],
  },
};

// --- The run's contract ---------------------------------------------------------
//
// `data.schema.json`: what the last skill must return, and so what a refresh
// is allowed to write. Both runs above are checked against it in
// lib/__tests__/artifactFormat.test.js.

const AREA = {
  type: "object",
  required: ["id", "label", "score"],
  properties: {
    id: { type: "string" },
    label: { type: "string" },
    score: { type: "integer" },
    was: { type: "integer" },
    problems: { type: "integer" },
    warnings: { type: "integer" },
    openings: { type: "integer" },
  },
};

const FIX = {
  type: "object",
  required: ["id", "rank", "title", "why", "impact", "effort", "takes", "gain"],
  properties: {
    id: { type: "string" },
    rank: { type: "integer" },
    title: { type: "string" },
    why: { type: "string" },
    impact: { enum: ["high", "medium", "low"] },
    effort: { enum: ["low", "medium", "high"] },
    takes: { type: "string" },
    pages: { type: "integer" },
    area: { type: "string" },
    // Clicks a month the fix would win back; null until a source can say.
    gain: { type: ["integer", "null"] },
  },
};

export const DATA_SCHEMA = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://getduct.ai/artifacts/duct/site-health/data.schema.json",
  type: "object",
  required: ["site", "run", "connected", "score", "value", "areas", "fixes", "findings", "cost", "wins", "changes"],
  properties: {
    site: { type: "string" },
    run: {
      type: "object",
      required: ["at", "pages_read"],
      properties: { at: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" }, pages_read: { type: "integer" }, pages_listed: { type: "integer" } },
    },
    connected: { type: "array", items: { type: "string" } },
    score: {
      type: "object",
      required: ["value", "previous", "band", "verdict"],
      properties: {
        value: { type: "integer" },
        previous: { type: ["integer", "null"] },
        band: { type: "string" },
        verdict: { type: "string", maxLength: 120 },
      },
    },
    value: {
      type: ["object", "null"],
      required: ["recoverable", "at_risk", "recovered"],
      properties: { recoverable: { type: "integer" }, at_risk: { type: "integer" }, recovered: { type: "integer" } },
    },
    areas: { type: "array", minItems: 1, items: AREA },
    fixes: { type: "array", minItems: 1, maxItems: 5, items: FIX },
    findings: {
      type: "array",
      items: {
        type: "object",
        required: ["id", "title", "impact", "effort"],
        properties: {
          id: { type: "string" },
          title: { type: "string" },
          impact: { enum: ["high", "medium", "low"] },
          effort: { enum: ["low", "medium", "high"] },
          rank: { type: ["integer", "null"] },
          done: { type: "boolean" },
        },
      },
    },
    cost: {
      type: ["object", "null"],
      required: ["clicks_by_day", "worst_pages"],
      properties: {
        clicks_by_day: {
          type: "array",
          items: { type: "object", required: ["date", "clicks"], properties: { date: { type: "string" }, clicks: { type: "integer" } } },
        },
        shipped: { type: "object", required: ["date", "label"], properties: { date: { type: "string" }, label: { type: "string" } } },
        trend_note: { type: "string" },
        worst_pages: {
          type: "array",
          items: {
            type: "object",
            required: ["page", "problem", "clicks", "at_risk"],
            properties: { page: { type: "string" }, problem: { type: "string" }, clicks: { type: "integer" }, at_risk: { type: "integer" } },
          },
        },
      },
    },
    wins: { type: "array", items: { type: "string" } },
    changes: {
      type: ["object", "null"],
      required: ["since", "score_from", "fixed", "new"],
      properties: {
        since: { type: "string" },
        score_from: { type: "integer" },
        fixed: {
          type: "array",
          items: { type: "object", required: ["id", "title", "effect"], properties: { id: { type: "string" }, title: { type: "string" }, effect: { type: "string" } } },
        },
        new: { type: "array", items: { type: "object", required: ["id", "title"], properties: { id: { type: "string" }, title: { type: "string" } } } },
      },
    },
  },
};

// The wheel, small: three arcs of an open ring.
const ICON = [
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none" stroke-width="9" stroke-linecap="round">',
  '<path d="M32 10a22 22 0 0 1 19 11" stroke="#C2410C"/>',
  '<path d="M54 32a22 22 0 0 1-22 22" stroke="#78716C"/>',
  '<path d="M21 51A22 22 0 0 1 21 13" stroke="#0F766E"/>',
  "</svg>",
].join("");

/**
 * The artifact as the one folder it is: every file by its path. This is what
 * saving, publishing and (later) installing move around, and what
 * `checkBundle` holds to "nothing points outside".
 */
export const BUNDLE = {
  "artifact.json": JSON.stringify(MANIFEST, null, 2),
  "report.json": JSON.stringify(LAYOUT, null, 2),
  "data.schema.json": JSON.stringify(DATA_SCHEMA, null, 2),
  "blocks/health-wheel.html": HEALTH_WHEEL,
  "blocks/gain-bar.html": GAIN_BAR,
  "icons/icon.svg": ICON,
  "sample.json": JSON.stringify(FIRST_RUN, null, 2),
};
