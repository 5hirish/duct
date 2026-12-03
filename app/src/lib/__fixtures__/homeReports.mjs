/**
 * Home's report row in the situations it has to survive, as `loadHomeReports`
 * answers them (lib/deskApi.js) beside the desk payload the same moment
 * holds. For /preview. Invented names and numbers, like every fixture here;
 * the shapes are routes/content_reports.py's and routes/artifacts.py's.
 */
import { GROWTH_REPORT, REPORT_SOURCES, REPORT_TEMPLATES } from "./growthReport.mjs";

const DAY = 86_400_000;
const iso = (now, days) => new Date(now - days * DAY).toISOString();

export const HOME_PROJECT = {
  id: "preview",
  name: "Brightloom",
  autonomyLevel: "ask",
  company: { name: "Brightloom", industry: "SaaS & Software", business_model: "B2B" },
  targets: { north_star_metric: "" },
};

/** The North Star choices the Project page offers a B2B SaaS project. */
export const HOME_CONFIG = {
  north_star_metric_options: [
    "Weekly active users", "Monthly active customers", "Qualified leads", "Pipeline created",
    "Net new revenue", "Retention rate", "Custom",
  ].map((value) => ({ value, label: value })),
};

export const HOME_AUDIT = {
  created_at: new Date(Date.now() - 0.01 * DAY).toISOString(),
  id: "audit-1", group_id: "audit-g", slug: "seo-audit", version: 1, project_id: "preview",
  agent_type: "audit_seo", kind: "report", content_type: "application/vnd.duct.report+json",
  title: "SEO audit · brightloom.co", has_content: true, pinned: false,
  meta: { url: "https://brightloom.co", report_mode: "template", overall_score: 62, score_band: "fair", findings: 9 },
};

/** One template's answer: which sources are ready, and what is written. */
function templateState(id, { ready = [], report = null, generating = false, error = null } = {}) {
  const template = REPORT_TEMPLATES.find((t) => t.id === id);
  const sources = REPORT_SOURCES.filter((s) => template.sources.includes(s.id)).map((s) => ({
    ...s,
    status: ready.includes(s.id) ? "ready" : "not_connected",
    detail: ready.includes(s.id) ? s.detail : "",
  }));
  return { template, templates: REPORT_TEMPLATES, sources, report, generating, started_at: generating ? new Date().toISOString() : null, run_sources: [], error, ttl_hours: 24 };
}

const written = (template, now) => ({
  artifact_id: `report-${template}`, group_id: `report-g-${template}`, version: 1, title: GROWTH_REPORT.title,
  generated_at: iso(now, 0.1), stale: false, stale_after: iso(now, -0.9), template, report: GROWTH_REPORT,
});

const finding = (now, over) => ({
  kind: "conclusion", body: "", status: "proposed", confidence: "medium", importance: 6,
  recorded_at: iso(now, 0.01), valid_to: null, superseded_by: null, entity_key: "", attribute: "", period: "",
  value: {}, source_refs: [{ artifact_id: "audit-1", slug: "seo-audit", version: 1, section: "Technical" }],
  ...over,
});

/** What the audit leaves in memory: two problems and three notes. */
export function auditFindings(now) {
  return [
    finding(now, { id: "f1", kind: "incident", importance: 8, title: "Twelve product pages share one meta description, so Google rewrites their snippets" }),
    finding(now, { id: "f2", kind: "incident", importance: 7, title: "The blog is blocked by robots.txt and none of its 40 posts can rank" }),
    finding(now, { id: "f3", title: "The homepage targets 'workflow tool', a term the site never uses again" }),
    finding(now, { id: "f4", title: "Pricing and comparison pages have no internal links from the blog" }),
    finding(now, { id: "f5", kind: "watch", importance: 5, title: "Mobile pages take 3.8 seconds to show their largest image" }),
  ];
}

const auditActivity = (now) => [
  { id: "a1", category: "artifact", action: "artifact.created", summary: "Created artifact “SEO audit · brightloom.co” (report)", source: "agent", agent_type: "audit_seo", created_at: iso(now, 0.01) },
];

/** The situations: the desk payload, the report row's answer, and the goal. */
export const HOME_SCENARIOS = [
  {
    id: "after-audit",
    title: "Right after the audit, nothing connected",
    expect: "Your audit is ready; the audit opens; both other reports are grey examples asking for Search Console, read only. No connect card, no 'Reconnect'.",
    build: (now) => ({
      desk: { memories: auditFindings(now), conversations: [], artifacts: [], activity: auditActivity(now), changeSets: [], sourceCount: 0 },
      reports: { audit: HOME_AUDIT, states: Object.fromEntries(REPORT_TEMPLATES.map((t) => [t.id, templateState(t.id)])) },
      goal: "",
    }),
  },
  {
    id: "connected",
    title: "Search Console and Analytics connected, leads picked",
    expect: "Search growth is written and opens; Growth overview offers Build it.",
    build: (now) => ({
      desk: { memories: auditFindings(now), conversations: [], artifacts: [], activity: auditActivity(now), changeSets: [], sourceCount: 2 },
      reports: {
        audit: HOME_AUDIT,
        states: {
          seo: templateState("seo", { ready: ["gsc", "ga4"], report: written("seo", now) }),
          growth_overview: templateState("growth_overview", { ready: ["gsc", "ga4"] }),
          social: templateState("social", { ready: ["ga4"] }),
          product: templateState("product", { ready: ["ga4"] }),
        },
      },
      goal: "Qualified leads",
    }),
  },
  {
    id: "writing",
    title: "A report being written",
    expect: "The written report keeps its picture; the one being written shows a sweep and says so, with no button.",
    build: (now) => ({
      desk: { memories: auditFindings(now), conversations: [], artifacts: [], activity: auditActivity(now), changeSets: [], sourceCount: 2 },
      reports: {
        audit: HOME_AUDIT,
        states: {
          seo: templateState("seo", { ready: ["gsc", "ga4"], report: written("seo", now) }),
          growth_overview: templateState("growth_overview", { ready: ["gsc", "ga4"], generating: true }),
        },
      },
      goal: "Qualified leads",
    }),
  },
  {
    id: "no-audit",
    title: "Model skipped: no audit yet",
    expect: "Start with a report; the audit tile offers to run it; the checklist is gone.",
    build: () => ({
      desk: { memories: [], conversations: [], artifacts: [], activity: [], changeSets: [], sourceCount: 0 },
      reports: { audit: null, states: Object.fromEntries(REPORT_TEMPLATES.map((t) => [t.id, templateState(t.id)])) },
      goal: "",
    }),
  },
];

export function homeScenario(id, { now = Date.now() } = {}) {
  const s = HOME_SCENARIOS.find((x) => x.id === id);
  if (!s) throw new Error(`no home scenario "${id}"`);
  return s.build(now);
}
