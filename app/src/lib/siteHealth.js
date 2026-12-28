// The audit report's data, reshaped into the run the site-health artifact
// draws (src/artifacts/site-health). Issue #630.
//
// The audit agent stores `StructuredAuditData` (backend/agents/audit/schema.py).
// The report used to draw that shape directly, which is why it showed every
// problem three times: once per list the data happens to hold it in. The
// artifact is drawn from a run built around the reader instead, "what do I do
// next": the score, the fixes in order, and everything else behind a door.
// This is that reshaping, and it is the whole of what ties the artifact to
// the audit: when the audit can write a run itself, this file goes.
//
// It runs on every stored audit, old ones included, so every field it reads
// may be missing. What it returns is held to the artifact's own schema
// (data.schema.json) before anything is drawn.
//
// Plain module, no imports and no words, like lib/desk.js: `npm test` runs it
// under Node, and the components own the sentences, keyed by the codes here.

/** The audit grades impact on four steps; a reader needs three. */
const IMPACT = { critical: "high", high: "high", medium: "medium", low: "low" };
const EFFORT = new Set(["low", "medium", "high"]);
const BANDS = new Set(["healthy", "good", "needs_work", "critical"]);
// How long a task in the longer plan takes, as the audit grades it.
const TAKES = new Set(["under_1hr", "2_to_4hrs", "1_to_3_days", "1_to_2_wks", "ongoing"]);

/** How many affected pages a finding lists before "and N more". */
export const MAX_URLS = 8;
/** The fixes a report leads with. The audit ranks more; five is a week's work. */
export const MAX_FIXES = 5;

function host(url) {
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return String(url || "");
  }
}

const count = (n) => (Number.isInteger(n) && n >= 0 ? n : 0);

function finding(f) {
  const urls = Array.isArray(f.affected_urls) ? f.affected_urls : [];
  return {
    id: String(f.id || ""),
    severity: f.severity === "opportunity" ? "opening" : f.severity === "warn" ? "warning" : "problem",
    title: String(f.title || ""),
    description: String(f.description || ""),
    recommendation: String(f.recommendation || ""),
    impact: IMPACT[f.impact] || "medium",
    effort: EFFORT.has(f.effort) ? f.effort : "medium",
    urls: urls.slice(0, MAX_URLS).map((u) => ({ url: String(u?.url || ""), value: String(u?.issue_value || "") })),
    more_urls: Math.max(0, urls.length - MAX_URLS),
  };
}

/**
 * One run of the site-health artifact, from one stored audit.
 *
 * A fix is a priority the audit ranked, joined to the finding it points at
 * for its impact, effort and recommendation. A priority whose finding is
 * gone (an older report, or a model that renamed an id) keeps its own words
 * and takes the middle of both scales, so a card is never dropped for it.
 */
export function runFromAudit(audit) {
  // A category with no id cannot be named or drawn; an old or broken report
  // loses that one area, not the whole page.
  const categories = (Array.isArray(audit?.categories) ? audit.categories : []).filter((c) => c && c.id);
  const byId = {};
  for (const c of categories) {
    for (const f of c.findings || []) byId[f.id] = { ...f, area: c.id };
  }
  const areas = categories.map((c) => ({
    id: String(c.id || ""),
    label: String(c.label || c.id || ""),
    score: Math.max(0, Math.min(100, Math.round(Number(c.score) || 0))),
    problems: count(c.fail_count),
    warnings: count(c.warn_count),
    openings: count(c.opp_count),
    // What passed is not a finding to act on; it is counted under "working".
    findings: (c.findings || []).filter((f) => f.severity !== "pass").map(finding),
  }));
  // A priority with no words of its own and no finding to borrow them from
  // is not a card anyone can act on, so it is left out before the five are
  // counted and numbered.
  const priorities = [...(Array.isArray(audit?.top_priorities) ? audit.top_priorities : [])]
    .filter((p) => p && (p.title || byId[p.finding_id]?.title))
    .sort((a, b) => (a.rank || 0) - (b.rank || 0))
    .slice(0, MAX_FIXES);
  const fixes = priorities.map((p, i) => {
    const f = byId[p.finding_id];
    return {
      id: String(p.finding_id || `priority-${i + 1}`),
      rank: i + 1,
      title: String(p.title || f?.title || ""),
      why: String(p.why_it_matters || f?.description || ""),
      how: String(f?.recommendation || ""),
      impact: f ? IMPACT[f.impact] || "medium" : p.severity === "fail" ? "high" : "medium",
      effort: f && EFFORT.has(f.effort) ? f.effort : "medium",
      pages: count(p.affected_url_count ?? f?.affected_urls?.length),
      area: String(p.category_id || f?.area || ""),
    };
  });
  return {
    site: host(audit?.url),
    run: {
      at: String(audit?.generated_at || "").slice(0, 10),
      pages_read: count(audit?.pages_crawled),
      pages_listed: count(audit?.total_sitemap_urls),
    },
    connected: [],
    score: {
      value: Math.max(0, Math.min(100, Math.round(Number(audit?.overall_score) || 0))),
      band: BANDS.has(audit?.score_band) ? audit.score_band : "needs_work",
      verdict: String(audit?.headline || ""),
    },
    signals: (Array.isArray(audit?.key_signals) ? audit.key_signals : []).slice(0, 3).map(String),
    areas,
    fixes,
    wins: (Array.isArray(audit?.wins) ? audit.wins : []).map(String),
    // The rest of what the audit wrote, kept for the doors: its reading of
    // the site, what the crawl measured, and the plan past the five fixes.
    story: String(audit?.strategic_narrative || ""),
    crawl: audit?.crawl_summary
      ? {
          ttfb_ms: count(Math.round(Number(audit.crawl_summary.avg_ttfb_ms) || 0)),
          redirects: count(audit.crawl_summary.pages_with_redirects),
          noindex: count(audit.crawl_summary.pages_noindex),
          missing_titles: count(audit.crawl_summary.pages_missing_title),
          missing_h1: count(audit.crawl_summary.pages_missing_h1),
        }
      : null,
    plan: (Array.isArray(audit?.roadmap) ? audit.roadmap : []).map((phase) => ({
      label: String(phase?.label || ""),
      theme: String(phase?.theme || ""),
      tasks: (phase?.tasks || []).map((t) => ({
        task: String(t?.task || ""),
        takes: TAKES.has(t?.effort_estimate) ? t.effort_estimate : "ongoing",
      })),
    })),
  };
}

/** How many findings a run holds, across every area. */
export const findingCount = (run) => run.areas.reduce((n, a) => n + a.findings.length, 0);

// What every "Draft the fix" asks for, whichever chat it goes to.
const FIX_ASK = "Tell me exactly what to change and on which pages, then propose the change for my approval. Only this fix.";

/**
 * What "Draft the fix" asks the audit agent, on the person's behalf. It quotes the
 * fix in the report's own words, so the agent works on that one and says
 * what it would change before changing anything.
 */
export function fixAsk(fix) {
  const how = fix.how ? ` The audit recommended: ${fix.how}` : "";
  return `Help me with fix ${fix.rank} from the audit: "${fix.title}".${how} ${FIX_ASK}`;
}

/**
 * The same ask on the canvas: the fix by its number, and none of its words.
 *
 * The canvas agent holds the person's accounts, and there an address in a
 * message the person sent is one it may open (backend
 * agents/core/web_reach.py). A fix's title and advice were written from pages
 * a stranger wrote, so quoted in the person's message they would turn an
 * address planted on such a page into one the person "gave". The agent reads
 * the fix from the report on its board instead (the site-audit skill).
 */
export function boardFixAsk(fix) {
  const rank = Math.trunc(Number(fix?.rank)) || 1;
  return `Help me with fix ${rank} from the site audit on the board. ${FIX_ASK}`;
}

/** A kickoff a resumed audit chat sends once: the prefix marks it as free text. */
export const ASK_PREFIX = "ask:";
