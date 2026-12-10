// A growth report stored before its template became an artifact (#646),
// as a run of that artifact.
//
// Until #645 and #646 the insights agent wrote a growth report as blocks and
// their rows together (backend/agents/insights/report.py, now deleted), and
// the app had a second renderer for it. Those rows are still stored, and
// every one must still open. Rather than keep the old renderer, this reads a
// stored report into the run its template's artifact draws, so there is one
// renderer for growth reports (ArtifactView).
//
// It reads, it does not repair. A block is found by the id the old template
// gave it; its numbers are read as numbers ("3.2%" is 0.032); anything the
// new run has no place for is left out. The result is then held to the
// artifact's own schema like any run, and a part that still does not fit is
// dropped whole rather than drawn wrong. A report whose core (window,
// verdict, headline numbers) does not fit returns null, and the caller says
// so instead of guessing.
//
// Plain module: no React and no words, so it runs under vitest.

import { ARTIFACTS } from "../artifacts/index.gen.js";
import { validate } from "./artifactFormat.js";

/** Which artifact each old template is now. A report with no template was a Growth overview. */
export const TEMPLATE_ARTIFACT = Object.freeze({
  seo: "duct/artifacts/search-growth",
  growth_overview: "duct/artifacts/growth-overview",
  social: "duct/artifacts/social-posts",
  product: "duct/artifacts/product-growth",
});
const DEFAULT_TEMPLATE = "growth_overview";

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** "1,240" → 1240, "3.2%" → 3.2, 7 → 7; anything else is null. */
function num(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  const n = Number(value.replace(/[,\s%]/g, ""));
  return value.trim() !== "" && Number.isFinite(n) ? n : null;
}

/** A rate as a fraction: "3.2%" and 3.2 are 0.032, 0.032 stays. */
function fraction(value) {
  const n = num(value);
  if (n === null) return null;
  const percent = (typeof value === "string" && value.includes("%")) || n > 1;
  // Rounded: 4.1 / 100 is 0.040999… in floating point.
  return Math.round((percent ? n / 100 : n) * 1e6) / 1e6;
}

const text = (value, max) => (typeof value === "string" && value.trim() ? value.trim().slice(0, max) : undefined);
const clean = (obj) => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined && v !== null && v !== ""));

function blocksOf(report) {
  const byId = {};
  for (const block of Array.isArray(report?.blocks) ? report.blocks : []) {
    if (block && typeof block === "object" && block.block_id && !byId[block.block_id]) byId[block.block_id] = block;
  }
  return byId;
}

const kpi = (k) => clean({ label: text(k?.label, 80), value: text(String(k?.value ?? ""), 48), delta: text(k?.delta, 96), tone: ["good", "bad", "neutral"].includes(k?.tone) ? k.tone : undefined, source: text(k?.source, 160) });
const kpis = (block) => (Array.isArray(block?.kpis) ? block.kpis.map(kpi).filter((k) => k.label && k.value).slice(0, 6) : []);

function series(block) {
  if (!block) return null;
  const x = block.x_field || "date";
  const y = block.y_field;
  const points = (Array.isArray(block.rows) ? block.rows : [])
    .map((r) => ({ date: String(r?.[x] ?? ""), value: num(r?.[y]) }))
    .filter((p) => DATE.test(p.date) && p.value !== null && p.value >= 0)
    .slice(0, 120);
  if (points.length < 2) return null;
  return clean({ unit: text(block.y_unit || y, 48) || "", points, note: text(block.insight_note, 640), source: text(block.source, 160) });
}

function ranking(block) {
  if (!block) return null;
  const x = block.x_field;
  const y = block.y_field;
  const items = (Array.isArray(block.rows) ? block.rows : [])
    .map((r) => clean({ label: text(String(r?.[x] ?? ""), 240), value: num(r?.[y]), sub: text(r?.platform, 80) }))
    .filter((i) => i.label && typeof i.value === "number" && i.value >= 0)
    .slice(0, 10);
  if (items.length === 0) return null;
  return clean({ unit: text(block.y_unit, 48), items, note: text(block.insight_note, 640), source: text(block.source, 160) });
}

function rows(block, read) {
  if (!block) return null;
  const out = (Array.isArray(block.rows) ? block.rows : []).map((r) => read(r || {}, block)).filter(Boolean).slice(0, 25);
  if (out.length === 0) return null;
  return clean({ rows: out, note: text(block.insight_note, 640), source: text(block.source, 160) });
}

const searchRow = (key) => (r, b) => {
  const name = text(String(r[key] ?? r[b.x_field] ?? ""), 400);
  const clicks = num(r.clicks);
  if (!name || clicks === null) return null;
  return clean({ [key]: name, clicks, impressions: num(r.impressions), ctr: fraction(r.ctr), position: num(r.position ?? r.avg_position) });
};

const PARTS = {
  seo: (b) => ({
    clicks: series(b.clicks || b.traffic),
    queries: rows(b.queries, searchRow("query")),
    pages: rows(b.pages, searchRow("page")),
    rankings: rows(b.rankings, (r, blk) => {
      const keyword = text(String(r.keyword ?? r.query ?? r[blk.x_field] ?? ""), 400);
      return keyword ? clean({ keyword, position: num(r.position), volume: num(r.volume ?? r.search_volume) }) : null;
    }),
  }),
  growth_overview: (b) => ({
    traffic: series(b.traffic),
    channels: ranking(b.channels),
    search: rows(b.queries, (r, blk) => searchRow("item")({ ...r, item: r.query ?? r.page ?? r[blk.x_field] }, blk)),
    posts: ranking(b.posts),
    product: kpis(b.product).length ? clean({ items: kpis(b.product), note: text(b.product.insight_note, 640), source: text(b.product.source, 160) }) : null,
  }),
  social: (b) => ({ posts: ranking(b.posts), platforms: ranking(b.platforms), referrals: series(b.referrals) }),
  product: (b) => ({
    funnel: ranking(b.funnel),
    events: series(b.events),
    friction: rows(b.friction, (r, blk) => {
      const page = text(String(r.page ?? r.url ?? r[blk.x_field] ?? ""), 400);
      const pick = (re) => Object.keys(r).find((k) => re.test(k));
      const rage = pick(/rage/i);
      const dead = pick(/dead/i);
      return page ? clean({ page, sessions: num(r.sessions), rage: rage ? fraction(r[rage]) : null, dead: dead ? fraction(r[dead]) : null }) : null;
    }),
    experiments: rows(b.experiments, (r, blk) => {
      const experiment = text(String(r.experiment ?? r.name ?? r[blk.x_field] ?? ""), 400);
      return experiment ? clean({ experiment, status: text(r.status, 40), exposed: num(r.exposed ?? r.users ?? r.exposure), result: text(typeof r.result === "string" ? r.result : undefined, 240) }) : null;
    }),
  }),
};

function core(report, byId) {
  const signals = (byId.signals?.signals || [])
    .map((s) => clean({ kind: ["win", "risk", "watch"].includes(s?.kind) ? s.kind : "watch", title: text(s?.title, 320), impact: text(s?.impact, 640), action: text(s?.action, 640), source: text(s?.source, 160) }))
    .filter((s) => s.title)
    .slice(0, 8);
  const actions = (byId.actions?.actions || [])
    .map((a) => clean({ title: text(a?.title, 320), detail: text(a?.detail, 960), size: text(a?.size, 160), effort: text(a?.effort, 160), check: text(a?.check, 320) }))
    .filter((a) => a.title)
    .slice(0, 8);
  const sources = (Array.isArray(report.sources) ? report.sources : [])
    .filter((s) => s?.id)
    .map((s) => clean({ id: String(s.id), label: text(s.label, 200), status: ["read", "failed", "skipped", "empty"].includes(s.status) ? s.status : "read", window: text(s.window, 80), note: text(s.note, 480) }));
  return clean({
    title: text(report.title, 240) || "Growth report",
    window: { from: String(report.date_from || ""), to: String(report.date_to || "") },
    connected: sources.filter((s) => s.status === "read").map((s) => s.id),
    verdict: text(report.verdict, 640),
    summary: text(report.summary, 1800),
    takeaway: text(report.takeaway, 480),
    headline: kpis(byId.headline),
    signals,
    actions,
    sources,
    could_not_check: (Array.isArray(report.could_not_check) ? report.could_not_check : []).map((g) => text(String(g), 400)).filter(Boolean).slice(0, 8),
    method_note: text(report.method_note, 1800),
  });
}

/**
 * The run a stored growth report becomes, and the artifact that draws it:
 * `{ artifactId, run, dropped }`, or null when its core does not fit.
 * `dropped` names each part that was in the report and could not be drawn.
 */
export function runFromLegacyReport(report, template) {
  if (!report || typeof report !== "object") return null;
  const key = TEMPLATE_ARTIFACT[template] ? template : DEFAULT_TEMPLATE;
  const artifactId = TEMPLATE_ARTIFACT[key];
  const schema = ARTIFACTS[artifactId]?.schema;
  if (!schema) return null;
  const byId = blocksOf(report);
  const run = { ...core(report, byId), ...PARTS[key](byId) };
  if (!Array.isArray(run.could_not_check)) run.could_not_check = [];
  const dropped = [];
  // A part that does not fit is dropped whole, one at a time, until the run
  // fits or what is left wrong is the core, which nothing can drop.
  for (let i = 0; i < 20; i += 1) {
    const problems = validate(schema, run);
    if (problems.length === 0) return { artifactId, run, dropped };
    const part = problems[0].split("/")[1]?.split(":")[0]?.trim();
    const optional = part && !(schema.required || []).includes(part) && part in run;
    if (!optional) return null;
    if (Array.isArray(run[part])) run[part] = [];
    else run[part] = null;
    dropped.push(part);
  }
  return null;
}
