// Home's report row: which three reports it shows, and what each one's
// button does. Issue #619.
//
// A new project's Home used to open on a setup checklist and a "connect a
// source" card while the audit the person had just watched being written was
// nowhere on the page. Home now opens on three reports instead: the audit
// first, because it is the one that exists on day one, then two of the
// insights report templates (backend/agents/insights/report_templates.py),
// chosen by the project's North Star. Each says what it needs and carries
// its own connect ask, so the page asks for a source exactly where the
// source would be used.
//
// Plain module, no imports and no words, like lib/desk.js: `npm test` runs it
// under Node, and the components own the sentences, keyed by the codes here.

/** The report templates Home offers, as the backend names them. */
export const TEMPLATE_IDS = ["growth_overview", "seo", "social", "product"];

/** Both slots when the project has no North Star, or one Home does not know. */
const DEFAULT_PAIR = ["growth_overview", "seo"];

// For each North Star (backend/service/project_config.py NORTH_STAR_OPTIONS),
// the templates that answer it, best first. Three each, so the third can stand
// in when one of the first two cannot be built and it can. Revenue has no
// template of its own yet; growth overview reads Ads and signups beside it.
const TEMPLATES_FOR_GOAL = {
  "Weekly active users": ["product", "growth_overview", "seo"],
  "Monthly active customers": ["product", "growth_overview", "seo"],
  "Qualified leads": ["seo", "growth_overview", "social"],
  "Pipeline created": ["seo", "growth_overview", "social"],
  "Net new revenue": ["growth_overview", "seo", "product"],
  "Retention rate": ["product", "growth_overview", "social"],
  Bookings: ["seo", "growth_overview", "social"],
};

/** The North Star values Home asks about: every one with templates. */
export const GOALS = Object.keys(TEMPLATES_FOR_GOAL);

/**
 * Whether the project can build this template now: one of the sources it
 * reads is connected and ready. `state` is one `getAnalyticsReport` answer.
 */
export function canBuild(state) {
  return Boolean(state?.sources?.some((s) => s?.status === "ready"));
}

/**
 * The two templates for a goal, in the order they are shown.
 *
 * The goal's own order, except that a template the project can build now
 * goes ahead of one it cannot: of three candidates, the first two that can
 * be built, then the best of the rest. `states` maps template id to its
 * `getAnalyticsReport` answer; a template with no answer counts as not
 * buildable, never as missing.
 */
export function pickTemplates(goal, states = {}) {
  const candidates = TEMPLATES_FOR_GOAL[goal] || [...DEFAULT_PAIR, "product"];
  const ready = candidates.filter((id) => canBuild(states[id]) || states[id]?.report);
  const rest = candidates.filter((id) => !ready.includes(id));
  return [...ready, ...rest].slice(0, 2);
}

/**
 * What a report tile's button does, as a code.
 *
 *   open     a report exists; the button opens it
 *   writing  a run is writing it now; nothing to press
 *   build    a source is ready and nothing is written yet
 *   connect  nothing it reads is connected; `connect` names what to connect
 *   unknown  the template did not answer, so nothing is known about it
 *
 * A report that exists is opened even while a newer one is being written,
 * because the old one is still worth reading. A template that did not answer
 * is not one with nothing connected: asking a person with five sources to
 * "connect a source" because a read failed would be a false instruction.
 */
export function tileAction(state) {
  if (!state) return { code: "unknown" };
  if (state?.report?.artifact_id) return { code: "open", artifactId: state.report.artifact_id };
  if (state?.generating) return { code: "writing" };
  if (canBuild(state)) return { code: "build" };
  return { code: "connect", connect: firstToConnect(state) };
}

/**
 * The one source to ask for: the template's first that is not ready, in the
 * template's own order, which puts the source that fills the most blocks
 * first. Empty when the answer lists no sources at all.
 */
function firstToConnect(state) {
  const sources = Array.isArray(state?.sources) ? state.sources : [];
  const want = state?.template?.sources || sources.map((s) => s.id);
  const byId = Object.fromEntries(sources.map((s) => [s.id, s]));
  return want.find((id) => byId[id] && byId[id].status !== "ready") || want[0] || "";
}

/**
 * What a written report's tile draws, from the report itself, as numbers.
 *
 * The first time series becomes a line and the first headline number its
 * label; a report with no series shows the number alone. Null when the report
 * has neither, and the tile falls back to its example picture.
 */
export function coverFrom(report) {
  const blocks = Array.isArray(report?.blocks) ? report.blocks : [];
  // A run of a growth artifact (#645, #646) has no blocks: its headline is
  // a named field in all four, and its series is the first part that carries
  // `points` (clicks, traffic, referrals, events), in the run's own order.
  const run = !Array.isArray(report?.blocks) && Array.isArray(report?.headline);
  const kpi = run ? report.headline[0] || null : blocks.find((b) => b?.block_type === "kpi_strip")?.kpis?.[0] || null;
  const values = run
    ? (Object.values(report).find((part) => Array.isArray(part?.points))?.points || []).map((p) => Number(p?.value)).filter((n) => Number.isFinite(n))
    : seriesValues(blocks.find((b) => b?.block_type === "time_series"));
  if (!kpi && values.length < 2) return null;
  return {
    value: kpi ? String(kpi.value ?? "") : "",
    label: kpi ? String(kpi.label ?? "") : "",
    delta: kpi ? String(kpi.delta ?? "") : "",
    tone: kpi?.tone === "good" || kpi?.tone === "bad" ? kpi.tone : "neutral",
    values: values.length >= 2 ? values : [],
  };
}

function seriesValues(block) {
  const y = block?.y_field;
  if (!y || !Array.isArray(block.rows)) return [];
  return block.rows
    .map((row) => Number(typeof row?.[y] === "string" ? row[y].replace(/[,\s%]/g, "") : row?.[y]))
    .filter((n) => Number.isFinite(n));
}

/**
 * The audit tile's numbers, from the stored report's metadata
 * (backend/service/artifact_store.py `_report_meta`). Null without an audit.
 */
export function auditSummary(artifact) {
  if (!artifact?.id) return null;
  const meta = artifact.meta || {};
  const score = Number(meta.overall_score);
  const findings = Number(meta.findings);
  return {
    artifactId: artifact.id,
    score: Number.isFinite(score) ? Math.max(0, Math.min(100, Math.round(score))) : null,
    findings: Number.isFinite(findings) ? findings : null,
    createdAt: artifact.created_at || "",
  };
}

/** Points for a line through `values` in a `width` by `height` box. */
export function sparkPath(values, width = 300, height = 72, pad = 6) {
  if (!Array.isArray(values) || values.length < 2) return "";
  const max = Math.max(...values);
  const min = Math.min(...values);
  const span = max - min || 1;
  return values
    .map((v, i) => {
      const x = (i / (values.length - 1)) * width;
      const y = height - pad - ((v - min) / span) * (height - pad * 2);
      return `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(" ");
}
