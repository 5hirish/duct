/**
 * The SEO page's free score, read: what the backend's twelve checks add up
 * to on screen. The backend sends codes and facts (`agents/audit/quick_check.py`);
 * this module turns them into the counts, groups and headline code the page
 * draws, and carries no words, so it runs under plain Node in the tests.
 */

export const CheckStatus = Object.freeze({
  PASS: "pass",
  WARN: "warn",
  FAIL: "fail",
  PENDING: "pending",
  UNKNOWN: "unknown",
});

/** The four questions, in the order the page asks them. */
export const CheckGroup = Object.freeze({
  FOUND: "found",
  UNDERSTOOD: "understood",
  FAST: "fast",
  SHARED: "shared",
});
export const GROUP_ORDER = Object.freeze([CheckGroup.FOUND, CheckGroup.UNDERSTOOD, CheckGroup.FAST, CheckGroup.SHARED]);

/** `score_band` values, from `agents/audit/scoring.py`'s BANDS. */
export const ScoreBand = Object.freeze({
  HEALTHY: "healthy",
  GOOD: "good",
  NEEDS_WORK: "needs_work",
  CRITICAL: "critical",
});

// A warning is half a pass: the backend's POINTS, mirrored for the group bars.
const POINTS = { [CheckStatus.PASS]: 1, [CheckStatus.WARN]: 0.5, [CheckStatus.FAIL]: 0 };
// A group at or above this share of its points reads as passing; at or above
// the second, as worth a look.
const GROUP_PASS_SHARE = 0.85;
const GROUP_WARN_SHARE = 0.5;

const answered = (check) => check.status in POINTS;

/** Pass, warn and fail counts over the checks that have answered. */
export function tally(checks = []) {
  const counts = { pass: 0, warn: 0, fail: 0, answered: 0, total: checks.length };
  for (const check of checks) {
    if (!answered(check)) continue;
    counts[check.status] += 1;
    counts.answered += 1;
  }
  return counts;
}

/**
 * One row per question, in page order: its checks, how many pass, and the
 * share of its points (0–1, null while none has answered) with the tone the
 * bar takes from it.
 */
export function groupChecks(checks = []) {
  return GROUP_ORDER.map((id) => {
    const own = checks.filter((check) => check.group === id);
    const scored = own.filter(answered);
    const share = scored.length ? scored.reduce((sum, c) => sum + POINTS[c.status], 0) / scored.length : null;
    const tone =
      share == null ? CheckStatus.PENDING
      : share >= GROUP_PASS_SHARE ? CheckStatus.PASS
      : share >= GROUP_WARN_SHARE ? CheckStatus.WARN
      : CheckStatus.FAIL;
    return {
      id,
      checks: own,
      pass: own.filter((c) => c.status === CheckStatus.PASS).length,
      total: own.length,
      share,
      tone,
    };
  });
}

/** The headline when checks only warned: nothing is broken, some of it could say more. */
export const HEADLINE_MINOR = "minor";

/**
 * What the headline says, as a code: `clean` when nothing failed or warned,
 * `minor` when checks only warned, otherwise the weakest question that has a
 * failure (lowest share, the earlier one on a tie, because a site nobody can
 * find has a bigger problem than a plain share card).
 *
 * A question's own headline says something is wrong ("can't quite read it
 * yet"), so it takes a failed check to earn it. A warning is a title that
 * could say more or a description one character long: on a site scoring 96
 * and badged Healthy, the alarm contradicted the number beside it.
 */
export function headlineCode(checks = []) {
  const { warn, fail } = tally(checks);
  if (!warn && !fail) return "clean";
  if (!fail) return HEADLINE_MINOR;
  let weakest = null;
  for (const group of groupChecks(checks)) {
    if (group.share == null) continue;
    if (!group.checks.some((check) => check.status === CheckStatus.FAIL)) continue;
    if (!weakest || group.share < weakest.share) weakest = group;
  }
  return weakest?.id || HEADLINE_MINOR;
}

/**
 * The checks worth fixing first: failures before warnings, each kept in the
 * order the backend sends, which is the order the page asks its questions.
 * No weights and no model: a rule a person can check against the full list.
 */
export function topFixes(checks = [], limit = 3) {
  const withStatus = (status) => checks.filter((check) => check.status === status);
  return [...withStatus(CheckStatus.FAIL), ...withStatus(CheckStatus.WARN)].slice(0, limit);
}

/**
 * The person's link as a search result shows it, from facts the checks
 * already carry: the title, and the description or the gap where one would
 * be. `ownLine` is a sentence of theirs that could fill that gap: the
 * prefetch's site card falls back to the share card's description when the
 * page has none, so a missing description with a sentence on the site card
 * means they wrote the line once already, for link previews.
 */
export function linkFacts(checks = [], site = {}) {
  const by = (id) => checks.find((check) => check.id === id);
  const title = by("title");
  const description = by("description");
  const written = description?.facts?.text || "";
  const missing = description?.status === CheckStatus.FAIL && !written;
  return {
    title: {
      text: title?.facts?.text || site?.title || "",
      status: title?.status || null,
      bound: title?.facts?.bound || null,
      length: title?.facts?.length ?? 0,
    },
    description: {
      text: written,
      status: description?.status || null,
      bound: description?.facts?.bound || null,
      length: description?.facts?.length ?? 0,
      missing,
    },
    ownLine: missing ? (site?.description || "").trim() : "",
  };
}

/** How many pages the sitemap lists, or null while the crawl is still reading it. */
export function pagesListed(checks = []) {
  const sitemap = checks.find((check) => check.id === "sitemap");
  if (!sitemap || sitemap.status === CheckStatus.PENDING || sitemap.status === CheckStatus.UNKNOWN) return null;
  return sitemap.facts?.pages ?? 0;
}

/** The address as people say it: "acme.com", not "https://www.acme.com/". */
export function siteHost(url = "") {
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return url;
  }
}
